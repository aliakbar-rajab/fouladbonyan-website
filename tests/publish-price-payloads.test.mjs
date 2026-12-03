import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import test from "node:test";
import { refreshAndPublishSnapshot } from "../scripts/lib/price-pipeline.mjs";
import { identifyPriceSnapshot, verifyPriceDeployment } from "../scripts/lib/price-publication.mjs";
import { loadFallbackSnapshot } from "../scripts/refresh-and-publish.mjs";

const execFileAsync = promisify(execFile);
const refreshCliPath = fileURLToPath(
  new URL("../scripts/refresh-and-publish.mjs", import.meta.url),
);

function fakeProductItem(index) {
  return {
    id: index + 1,
    title: `میلگرد ${index + 1}`,
    price: 100_000 + index,
    percent: 1,
    status: "same",
    updated_at: Math.floor(Date.now() / 1000),
    "meta-سایز": "12",
    "meta-استاندارد": "A1",
    "meta-گرید": "G1",
    "meta-طول شاخه": "12",
    "meta-حالت": "شاخه",
    "meta-وزن تقریبی": "10",
    "meta-محل تحویل": "کارخانه",
    "meta-واحد": "کیلوگرم",
    "meta-کارخانه": "کارخانه تست",
    "meta-ضخامت": "2",
    "meta-عرض": "1",
    "meta-طول": "6",
    "meta-رده": "40",
    "meta-چشمه": "5x5",
    "meta-ستون": "1",
  };
}

function fakeCatalogHtml() {
  const products = Array.from({ length: 120 }, (_, index) =>
    fakeProductItem(index),
  );
  const shopData = {
    title: "تست",
    products: [{ title: "کارخانه تست", productsitem: products }],
    price_compare: { date: "1404/01/01", percent: 1, status: "same" },
  };
  return `<script id="__NEXT_DATA__">${JSON.stringify({ props: { pageProps: { shopData } } })}</script>`;
}

const runRefresh = (ingestResponse) => {
  let seenRequest;
  const fetchImpl = async (url, init) => {
    if (url.endsWith("/ingest")) {
      seenRequest = { url, init };
      return ingestResponse();
    }
    return new Response(fakeCatalogHtml(), { status: 200 });
  };
  return {
    seenRequest: () => seenRequest,
    result: refreshAndPublishSnapshot({
      endpoint: "https://price.example",
      token: "test-worker-token",
      fetchImpl,
    }),
  };
};

test("production verification waits until the deployed marker matches the submitted snapshot", async () => {
  const expected = identifyPriceSnapshot({ fetchedAt: "now", catalogs: [1] });
  const older = identifyPriceSnapshot({ fetchedAt: "now", catalogs: [2] });
  let requests = 0;
  await verifyPriceDeployment({
    siteUrl: "https://site.example/",
    expected,
    intervalMs: 1,
    timeoutMs: 1_000,
    fetchImpl: async (url, init) => {
      assert.equal(new URL(url).pathname, "/price-snapshot.json");
      assert.equal(init.cache, "no-store");
      requests += 1;
      return Response.json(requests === 1 ? older : expected);
    },
  });
  assert.equal(requests, 2);
});

test("production verification fails when Pages continues to serve a different snapshot", async () => {
  const expected = identifyPriceSnapshot({ fetchedAt: "now", catalogs: [1] });
  const older = identifyPriceSnapshot({ fetchedAt: "old", catalogs: [2] });
  await assert.rejects(verifyPriceDeployment({
    siteUrl: "https://site.example/",
    expected,
    intervalMs: 5,
    timeoutMs: 30,
    fetchImpl: async () => Response.json(older),
  }), /Production never served.*a different snapshot/);
});

test("refresh-and-publish hides source work and posts one validated payload", async () => {
  const run = runRefresh(
    () => new Response(JSON.stringify({ ok: true }), { status: 200 }),
  );
  const result = await run.result;
  const request = run.seenRequest();

  assert.equal(result.publishResult.ok, true);
  assert.ok(result.snapshot.catalogs.length >= 8);
  assert.ok(result.diagnostics.freshCategories > 40);
  assert.equal(request.url, "https://price.example/ingest");
  assert.equal(request.init.method, "POST");
  assert.equal(request.init.headers.authorization, "Bearer test-worker-token");
  const payload = JSON.parse(request.init.body);
  assert.deepEqual(payload.snapshot, result.snapshot);
  assert.deepEqual(payload.diagnostics, result.diagnostics);
});

test("refresh-and-publish reports the Worker's structured rejection", async () => {
  const run = runRefresh(
    () =>
      new Response(
        JSON.stringify({ ok: false, error: "میلگرد آجدار: HTTP 503" }),
        { status: 422 },
      ),
  );
  await assert.rejects(run.result, /HTTP 422.*میلگرد آجدار/);
});

test("refresh-and-publish reports a non-JSON Worker failure", async () => {
  const run = runRefresh(
    () => new Response("upstream 502", { status: 502 }),
  );
  await assert.rejects(run.result, /HTTP 502/);
});

test("refresh-and-publish normalizes a trailing slash in PRICE_DATA_ENDPOINT", async () => {
  let seenIngestUrl = null;
  const fetchImpl = async (url) => {
    if (url.endsWith("/ingest")) {
      seenIngestUrl = url;
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
    return new Response(fakeCatalogHtml(), { status: 200 });
  };

  await refreshAndPublishSnapshot({
    endpoint: "https://price.example/",
    token: "test-worker-token",
    fetchImpl,
  });

  assert.equal(seenIngestUrl, "https://price.example/ingest");
});

test("refresh-and-publish refuses to publish stale fallback data when all categories fail", async (t) => {
  const fallbackSnapshot = JSON.parse(
    await readFile(
      new URL("../app/data/catalog-prices.json", import.meta.url),
      "utf8",
    ),
  );

  t.mock.method(globalThis, "setTimeout", (fn) => {
    queueMicrotask(fn);
    return 0;
  });
  t.mock.method(console, "warn", () => {});

  let ingestCalled = false;
  const fetchImpl = async (url) => {
    if (url.endsWith("/ingest")) {
      ingestCalled = true;
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
    return new Response("Upstream down", { status: 503 });
  };

  await assert.rejects(
    refreshAndPublishSnapshot({
      endpoint: "https://price.example",
      token: "test-worker-token",
      fallbackSnapshot,
      fetchImpl,
      onWarning: () => {},
    }),
    /هیچ‌یک از.*انتشار داده‌های قدیمی متوقف شد/,
  );
  assert.equal(ingestCalled, false);
});

test("the relay reads its fallback from the strong Worker endpoint without caching", async () => {
  let seenUrl = null;
  const workerSnapshot = { fetchedAt: "2026-08-01T00:00:00.000Z", catalogs: [] };
  const result = await loadFallbackSnapshot({
    endpoint: "https://price.example/",
    fetchImpl: async (url, init) => {
      seenUrl = url;
      assert.equal(init.cache, "no-store");
      return new Response(JSON.stringify(workerSnapshot), { status: 200 });
    },
  });

  assert.equal(seenUrl, "https://price.example/build-catalog-prices.json");
  assert.deepEqual(result, workerSnapshot);
});

test("the relay only tries legacy storage or the seed when the Worker reports empty storage", async () => {
  const endpoint = "https://price.example";
  const paths = [];
  const failed = await loadFallbackSnapshot({
    endpoint,
    fetchImpl: async (url) => {
      paths.push(new URL(url).pathname);
      return Response.json({ error: "storage unavailable" }, { status: 503 });
    },
  });
  assert.equal(failed, null);
  assert.deepEqual(paths, ["/build-catalog-prices.json"]);

  paths.length = 0;
  const initial = await loadFallbackSnapshot({
    endpoint,
    fetchImpl: async (url) => {
      paths.push(new URL(url).pathname);
      return Response.json({ error: "not ready" }, { status: 503 });
    },
  });
  assert.ok(initial.catalogs.length > 0);
  assert.deepEqual(paths, ["/build-catalog-prices.json", "/catalog-prices.json"]);
});

test("refresh-and-publish CLI exits non-zero when required environment variables are missing", async () => {
  const env = { ...process.env };
  delete env.PRICE_DATA_ENDPOINT;
  delete env.PRICE_INGEST_TOKEN;

  await assert.rejects(
    execFileAsync(process.execPath, ["--import", "tsx", refreshCliPath], { env }),
    (error) => {
      assert.equal(error.code, 1);
      assert.match(error.stderr, /PRICE_DATA_ENDPOINT/);
      return true;
    },
  );
});
