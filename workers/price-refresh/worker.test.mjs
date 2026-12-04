import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import worker from "./worker.mjs";
import { CATALOG_KEY, replaceSnapshot, STATUS_KEY } from "./ingest.mjs";

function fakeKv(seed = {}) {
  const store = new Map(Object.entries(seed));
  return {
    store,
    async get(key) {
      return store.has(key) ? store.get(key) : null;
    },
    async put(key, value) {
      if (key === STATUS_KEY && store.has(key)) {
        throw new Error("KV rate limit: one write per status key per second");
      }
      store.set(key, value);
    },
  };
}

function fakeSnapshotBinding() {
  const values = new Map();
  const storage = { get: (key) => values.get(key), put: (key, value) => values.set(key, value) };
  return {
    getByName: () => ({
      read: () => storage.get(CATALOG_KEY),
      replace: (snapshot) => replaceSnapshot(storage, snapshot),
    }),
  };
}

const committedSnapshot = JSON.parse(
  await readFile(
    new URL("../../app/data/catalog-prices.json", import.meta.url),
    "utf8",
  ),
);

function buildValidPayload() {
  const snapshot = structuredClone(committedSnapshot);
  const totalCategories = snapshot.catalogs.reduce(
    (total, catalog) => total + catalog.categories.length,
    0,
  );
  return {
    snapshot,
    diagnostics: {
      totalCategories,
      freshCategories: totalCategories,
      fallbackCategories: 0,
      warnings: [],
    },
  };
}

test("GET /catalog-prices.json serves the stored canonical snapshot", async () => {
  const env = {
    PRICE_DATA: fakeKv({ [CATALOG_KEY]: '{"fetchedAt":"now","catalogs":[]}' }),
  };
  const response = await worker.fetch(
    new Request("https://price.example/catalog-prices.json"),
    env,
  );
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    fetchedAt: "now",
    catalogs: [],
  });
});

test("GET /catalog-snapshot.json serves the stored snapshot", async () => {
  const env = { PRICE_DATA: fakeKv({ [CATALOG_KEY]: '{"fetchedAt":"now","catalogs":[]}' }) };
  const response = await worker.fetch(new Request("https://price.example/catalog-snapshot.json"), env);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { fetchedAt: "now", catalogs: [] });
});

test("GET a dataset that has never been written returns 503", async () => {
  const env = { PRICE_DATA: fakeKv() };
  const response = await worker.fetch(new Request("https://price.example/catalog-prices.json"), env);
  assert.equal(response.status, 503);
});

test("production build endpoint refuses to use legacy KV snapshot", async () => {
  const env = {
    PRICE_DATA: fakeKv({ [CATALOG_KEY]: JSON.stringify(committedSnapshot) }),
    PRICE_SNAPSHOT: fakeSnapshotBinding(),
  };
  const response = await worker.fetch(new Request("https://price.example/build-catalog-prices.json"), env);
  assert.equal(response.status, 503);
  assert.equal(response.headers.get("cache-control"), "no-store");
});

test("GET /status echoes the last recorded refresh status", async () => {
  const env = {
    PRICE_DATA: fakeKv({ [STATUS_KEY]: JSON.stringify({ ok: true, at: "t" }) }),
  };
  const response = await worker.fetch(new Request("https://price.example/status"), env);
  assert.deepEqual(await response.json(), { ok: true, at: "t" });
});

test("unknown routes return 404", async () => {
  const env = { PRICE_DATA: fakeKv() };
  const response = await worker.fetch(new Request("https://price.example/nope"), env);
  assert.equal(response.status, 404);
});

test("POST /ingest without the bearer token is rejected", async () => {
  const env = { PRICE_DATA: fakeKv(), INGEST_TOKEN: "secret" };
  const response = await worker.fetch(
    new Request("https://price.example/ingest", { method: "POST", body: "{}" }),
    env,
  );
  assert.equal(response.status, 401);
});

test("POST /ingest without a configured token is always rejected, never open", async () => {
  const env = { PRICE_DATA: fakeKv() };
  const response = await worker.fetch(
    new Request("https://price.example/ingest", {
      method: "POST",
      headers: { authorization: "Bearer anything" },
      body: "{}",
    }),
    env,
  );
  assert.equal(response.status, 401);
});

test("POST /ingest with a malformed JSON body is rejected without touching KV", async () => {
  const env = { PRICE_DATA: fakeKv(), INGEST_TOKEN: "secret" };
  const response = await worker.fetch(
    new Request("https://price.example/ingest", {
      method: "POST",
      headers: { authorization: "Bearer secret" },
      body: "not json",
    }),
    env,
  );
  assert.equal(response.status, 400);
  assert.equal(env.PRICE_DATA.store.size, 0);
});

test("POST /ingest with a valid payload stores it and calls the deploy hook with a timeout signal", async (t) => {
  const { snapshot, diagnostics } = buildValidPayload();
  const calledHooks = [];
  const env = {
    PRICE_DATA: fakeKv({ [CATALOG_KEY]: '{"fetchedAt":"old"}' }),
    PRICE_SNAPSHOT: fakeSnapshotBinding(),
    INGEST_TOKEN: "secret",
    DEPLOY_HOOK_URL: "https://deploy.example/hook",
  };
  const buildUrl = "https://price.example/build-catalog-prices.json";
  t.mock.method(globalThis, "fetch", async (input, init) => {
    const url = typeof input === "string" ? input : input.url;
    calledHooks.push({ url, init });
    const buildResponse = await worker.fetch(new Request(buildUrl), env);
    assert.equal(buildResponse.status, 200);
    assert.equal(buildResponse.headers.get("cache-control"), "no-store");
    assert.deepEqual(await buildResponse.json(), snapshot);
    assert.equal(env.PRICE_DATA.store.has(STATUS_KEY), false);
    return new Response("ok", { status: 200 });
  });

  const response = await worker.fetch(
    new Request("https://price.example/ingest", {
      method: "POST",
      headers: { authorization: "Bearer secret" },
      body: JSON.stringify({ snapshot, diagnostics }),
    }),
    env,
  );

  const status = await response.json();
  assert.equal(response.status, 200, JSON.stringify(status));
  assert.equal(status.stage, "deploy-hook-accepted");
  assert.deepEqual(JSON.parse(env.PRICE_DATA.store.get(STATUS_KEY)), status);
  const head = await worker.fetch(new Request(buildUrl, { method: "HEAD" }), env);
  assert.equal(head.headers.get("x-price-snapshot-sha256"), status.sha256);
  assert.equal(await head.text(), "");
  const alias = await worker.fetch(new Request("https://price.example/catalog-prices.json"), env);
  assert.deepEqual(await alias.json(), snapshot);
  assert.equal(calledHooks.length, 1);
  assert.equal(calledHooks[0].url, "https://deploy.example/hook");
  assert.equal(calledHooks[0].init.method, "POST");
  assert.ok(calledHooks[0].init.signal instanceof AbortSignal);
  assert.equal(calledHooks[0].init.signal.aborted, false);
});

test("POST /ingest still reports an accepted deploy when the status write fails", async (t) => {
  const previousStatus = '{"ok":null}';
  const env = {
    PRICE_DATA: fakeKv({ [STATUS_KEY]: previousStatus }),
    PRICE_SNAPSHOT: fakeSnapshotBinding(),
    INGEST_TOKEN: "secret",
    DEPLOY_HOOK_URL: "https://deploy.example/hook",
  };
  const hook = t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 202 }));
  t.mock.method(console, "warn", () => {});

  const response = await worker.fetch(new Request("https://price.example/ingest", {
    method: "POST",
    headers: { authorization: "Bearer secret" },
    body: JSON.stringify(buildValidPayload()),
  }), env);

  assert.equal(response.status, 200);
  assert.equal((await response.json()).stage, "deploy-hook-accepted");
  assert.equal(hook.mock.callCount(), 1);
  assert.equal(env.PRICE_DATA.store.get(STATUS_KEY), previousStatus);
});

test("POST /ingest marks status failed when the deploy hook times out", async (t) => {
  const { snapshot, diagnostics } = buildValidPayload();
  t.mock.method(globalThis, "fetch", async (_input, init) => {
    assert.ok(init?.signal instanceof AbortSignal);
    throw new DOMException(
      "The operation was aborted due to timeout",
      "TimeoutError",
    );
  });
  const env = {
    PRICE_DATA: fakeKv(),
    PRICE_SNAPSHOT: fakeSnapshotBinding(),
    INGEST_TOKEN: "secret",
    DEPLOY_HOOK_URL: "https://deploy.example/hook",
  };

  const response = await worker.fetch(
    new Request("https://price.example/ingest", {
      method: "POST",
      headers: { authorization: "Bearer secret" },
      body: JSON.stringify({ snapshot, diagnostics }),
    }),
    env,
  );

  const body = await response.json();
  const storedStatus = JSON.parse(env.PRICE_DATA.store.get(STATUS_KEY));
  assert.equal(response.status, 502);
  assert.equal(body.ok, false);
  assert.equal(body.stage, "deploy-hook");
  assert.equal(body.stored, true);
  assert.equal(body.retryable, true);
  assert.match(body.error, /timed out/i);
  assert.equal(storedStatus.ok, false);
  assert.equal(storedStatus.stage, "deploy-hook");
});

test("POST /ingest reports a permanent deploy hook rejection", async (t) => {
  const { snapshot, diagnostics } = buildValidPayload();
  t.mock.method(globalThis, "fetch", async () =>
    new Response("deploy rejected", { status: 403 }),
  );
  const env = {
    PRICE_DATA: fakeKv(),
    PRICE_SNAPSHOT: fakeSnapshotBinding(),
    INGEST_TOKEN: "secret",
    DEPLOY_HOOK_URL: "https://deploy.example/hook",
  };

  const response = await worker.fetch(
    new Request("https://price.example/ingest", {
      method: "POST",
      headers: { authorization: "Bearer secret" },
      body: JSON.stringify({ snapshot, diagnostics }),
    }),
    env,
  );

  const body = await response.json();
  const storedStatus = JSON.parse(env.PRICE_DATA.store.get(STATUS_KEY));
  assert.equal(response.status, 502);
  assert.equal(body.ok, false);
  assert.equal(body.stage, "deploy-hook");
  assert.equal(body.stored, true);
  assert.equal(body.retryable, false);
  assert.equal(storedStatus.ok, false);
  assert.equal(storedStatus.stage, "deploy-hook");
});

test("POST /ingest reports a missing deploy hook as a configuration failure", async () => {
  const { snapshot, diagnostics } = buildValidPayload();
  const producerPayload = { snapshot, diagnostics };

  const env = { PRICE_DATA: fakeKv(), INGEST_TOKEN: "secret" };
  const response = await worker.fetch(
    new Request("https://price.example/ingest", {
      method: "POST",
      headers: { authorization: "Bearer secret" },
      body: JSON.stringify(producerPayload),
    }),
    env,
  );

  const body = await response.json();
  assert.equal(response.status, 502, JSON.stringify(body));
  assert.equal(body.ok, false);
  assert.match(body.error, /DEPLOY_HOOK_URL/);
  assert.equal(env.PRICE_DATA.store.has(CATALOG_KEY), false);
  assert.deepEqual(JSON.parse(env.PRICE_DATA.store.get(STATUS_KEY)), body);
});

test("POST /ingest with an invalid payload does not call the deploy hook", async (t) => {
  const calledUrls = [];
  t.mock.method(globalThis, "fetch", async (input) => {
    const url = typeof input === "string" ? input : input.url;
    calledUrls.push(url);
    return new Response("ok", { status: 200 });
  });
  const env = {
    PRICE_DATA: fakeKv(),
    PRICE_SNAPSHOT: fakeSnapshotBinding(),
    INGEST_TOKEN: "secret",
    DEPLOY_HOOK_URL: "https://deploy.example/hook",
  };

  const response = await worker.fetch(
    new Request("https://price.example/ingest", {
      method: "POST",
      headers: { authorization: "Bearer secret" },
      body: JSON.stringify({ invalid: true }),
    }),
    env,
  );

  assert.equal(response.status, 422);
  assert.equal(env.PRICE_DATA.store.has(CATALOG_KEY), false);
  assert.equal(calledUrls.includes("https://deploy.example/hook"), false);
});
