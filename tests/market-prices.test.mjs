import assert from "node:assert/strict";
import test from "node:test";
import { validateMarketPriceData } from "../app/market-price-validation.mjs";
import { isMarketPriceDataStale } from "../app/use-market-prices.ts";
import {
  createMarketPricesHandler,
  onRequestGet,
} from "../functions/api/market-prices.js";

const BASE_TIME = Date.parse("2026-08-05T12:00:00.000Z");
const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;

function createClock(initialMs = BASE_TIME) {
  let current = initialMs;
  return {
    now: () => current,
    advance(ms) {
      current += ms;
    },
  };
}

function parseMaxAgeMs(response) {
  const header = response.headers.get("cache-control") ?? "";
  const match = header.match(/max-age=(\d+)/i);
  return match ? Number(match[1]) * 1000 : 0;
}

function createMemoryCache({ now }) {
  const entries = new Map();
  return {
    entries,
    async match(key) {
      const url = typeof key === "string" ? key : key.url;
      const entry = entries.get(url);
      if (!entry) return undefined;
      if (entry.expiresAt <= now()) {
        entries.delete(url);
        return undefined;
      }
      return entry.response.clone();
    },
    async put(key, response) {
      const url = typeof key === "string" ? key : key.url;
      const ttlMs = parseMaxAgeMs(response);
      if (ttlMs <= 0) {
        entries.delete(url);
        return;
      }
      entries.set(url, {
        response: response.clone(),
        expiresAt: now() + ttlMs,
      });
    },
  };
}

function upstreamBody(overrides = {}) {
  return {
    current: {
      geram18: {
        p: "45,123,456",
        dp: "1.25",
        dt: "high",
        ts: "2026-08-05 15:25:00",
      },
      price_dollar_rl: {
        p: "600,000",
        dp: "-0.75",
        dt: "low",
        ts: "2026-08-05 15:26:00",
      },
      "crypto-tether-irr": {
        p: "601,500",
        dp: "0",
        dt: "",
        ts: "2026-02-31 16:00:00",
      },
      price_eur: {
        p: "650,000",
        dt: "high",
      },
      ...overrides,
    },
  };
}

function validPayload() {
  return {
    fetchedAt: "2026-08-05T12:00:00.000Z",
    sourceName: "tgju.org",
    sourceUrl: "https://www.tgju.org/",
    items: [
      {
        id: "gold",
        label: "طلای ۱۸ عیار",
        unit: "تومان / گرم",
        price: 4_512_346,
        status: "up",
        percent: 1.25,
        updatedAt: "2026-08-05T11:55:00.000Z",
      },
      {
        id: "usd",
        label: "دلار آمریکا",
        unit: "تومان",
        price: 60_000,
        status: "down",
        percent: 0.75,
        updatedAt: "2026-08-05T11:56:00.000Z",
      },
      {
        id: "tether",
        label: "تتر",
        unit: "تومان",
        price: 60_150,
        status: "same",
        percent: 0,
        updatedAt: "2026-08-05T12:00:00.000Z",
      },
      {
        id: "eur",
        label: "یورو",
        unit: "تومان",
        price: 65_000,
        status: "up",
        percent: 0.4,
        updatedAt: "2026-08-05T12:00:00.000Z",
      },
    ],
  };
}

async function callHandler(handler, url = "https://fouladbonyan.com/api/market-prices") {
  const pending = [];
  const response = await handler({
    request: new Request(url),
    waitUntil: (promise) => pending.push(promise),
  });
  await Promise.all(pending);
  return response;
}

test("validateMarketPriceData accepts a valid four-instrument payload", () => {
  const payload = validPayload();
  assert.strictEqual(validateMarketPriceData(payload), payload);
});

test("validateMarketPriceData rejects malformed envelopes, item counts, and item fields", () => {
  const mutate = (fn) => {
    const copy = structuredClone(validPayload());
    fn(copy);
    return copy;
  };

  const invalidCases = [
    null,
    [],
    "not an object",
    mutate((p) => { p.fetchedAt = "not-a-date"; }),
    mutate((p) => { p.sourceName = "   "; }),
    mutate((p) => { p.sourceUrl = "http://www.tgju.org/"; }),
    mutate((p) => { p.sourceUrl = "https://"; }),
    mutate((p) => { p.sourceUrl = "https://not a valid url"; }),
    mutate((p) => { p.items = "not-an-array"; }),
    mutate((p) => { p.items.pop(); }),
    mutate((p) => { p.items.push({ ...p.items[0], id: "extra" }); }),
    mutate((p) => { p.items.reverse(); }),
    mutate((p) => { p.items[0] = null; }),
    mutate((p) => { p.items[0].label = ""; }),
    mutate((p) => { p.items[0].unit = "  "; }),
    mutate((p) => { p.items[0].price = 0; }),
    mutate((p) => { p.items[0].price = -100; }),
    mutate((p) => { p.items[0].price = Number.NaN; }),
    mutate((p) => { delete p.items[0].price; }),
    mutate((p) => { p.items[0].status = "unknown"; }),
    mutate((p) => { p.items[0].percent = -1; }),
    mutate((p) => { p.items[0].percent = null; }),
    mutate((p) => { delete p.items[0].updatedAt; }),
    mutate((p) => { p.items[0].updatedAt = "bad-date"; }),
  ];

  for (const sample of invalidCases) {
    assert.throws(
      () => validateMarketPriceData(sample),
      /داده قیمت نامعتبر است/,
    );
  }
});

test("createMarketPricesHandler requires a cache adapter", () => {
  assert.throws(
    () => createMarketPricesHandler({}),
    /cache adapter/i,
  );
});

test("cache read failures still allow a live response or the usual unavailable response", async () => {
  for (const upstreamAvailable of [true, false]) {
    let fetchCalls = 0;
    const handler = createMarketPricesHandler({
      cache: {
        async match() { throw new Error("cache unavailable"); },
        async put() {},
      },
      now: () => BASE_TIME,
      fetch: async () => {
        fetchCalls += 1;
        return upstreamAvailable ? Response.json(upstreamBody()) : new Response(null, { status: 503 });
      },
    });

    const response = await callHandler(handler);
    assert.equal(response.status, upstreamAvailable ? 200 : 503);
    assert.equal(fetchCalls, 1);
  }
});

test("cold cache miss fetches, transforms, validates, and populates fresh + fallback caches", async () => {
  const clock = createClock();
  const cache = createMemoryCache(clock);
  let fetchCalls = 0;
  let capturedRequest = null;

  const handler = createMarketPricesHandler({
    cache,
    now: clock.now,
    fetch: async (url, init) => {
      fetchCalls += 1;
      capturedRequest = { url, init };
      return Response.json(upstreamBody());
    },
  });

  const response = await callHandler(handler);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "public, max-age=300");
  assert.equal(response.headers.get("x-market-prices-fallback"), null);
  assert.equal(fetchCalls, 1);
  assert.equal(capturedRequest.url, "https://call4.tgju.org/ajax.json");
  assert.ok(capturedRequest.init.signal instanceof AbortSignal);

  const body = await response.json();
  assert.equal(body.fetchedAt, "2026-08-05T12:00:00.000Z");
  assert.deepEqual(
    body.items.map(({ id, price, status, percent, updatedAt }) => ({
      id,
      price,
      status,
      percent,
      updatedAt,
    })),
    [
      {
        id: "gold",
        price: 4_512_346,
        status: "up",
        percent: 1.25,
        updatedAt: "2026-08-05T11:55:00.000Z",
      },
      {
        id: "usd",
        price: 60_000,
        status: "down",
        percent: 0.75,
        updatedAt: "2026-08-05T11:56:00.000Z",
      },
      {
        id: "tether",
        price: 60_150,
        status: "same",
        percent: 0,
        updatedAt: null,
      },
      {
        id: "eur",
        price: 65_000,
        status: "unverified",
        percent: null,
        updatedAt: null,
      },
    ],
  );

  // Warm hit within the 5-minute fresh window skips upstream entirely.
  clock.advance(4 * MINUTE_MS);
  const cachedResponse = await callHandler(handler);
  assert.equal(cachedResponse.status, 200);
  assert.equal(fetchCalls, 1);
  assert.deepEqual(await cachedResponse.json(), body);

  // Once the fresh entry expires, upstream is queried again and caches refresh.
  clock.advance(2 * MINUTE_MS);
  const refreshedResponse = await callHandler(handler);
  assert.equal(refreshedResponse.status, 200);
  assert.equal(fetchCalls, 2);
  assert.equal(
    (await refreshedResponse.json()).fetchedAt,
    "2026-08-05T12:06:00.000Z",
  );
});

test("upstream failure serves cached fallback past fresh expiry and returns 503 once fallback expires", async () => {
  const clock = createClock();
  const cache = createMemoryCache(clock);
  let mode = "ok";
  let fetchCalls = 0;

  const handler = createMarketPricesHandler({
    cache,
    now: clock.now,
    fetch: async () => {
      fetchCalls += 1;
      if (mode === "ok") return Response.json(upstreamBody());
      if (mode === "http500") return new Response("boom", { status: 500 });
      if (mode === "malformed") return Response.json({ current: { geram18: { p: "0", dp: "0" } } });
      throw new Error("network unreachable");
    },
  });

  // Prime fresh + fallback caches.
  const initial = await callHandler(handler);
  assert.equal(initial.status, 200);
  assert.equal(fetchCalls, 1);
  const initialPayload = await initial.json();

  // Expire the 5-minute fresh cache; fallback (24h) still lives.
  clock.advance(10 * MINUTE_MS);

  for (const failureMode of ["http500", "malformed", "network"]) {
    const callsBefore = fetchCalls;
    mode = failureMode;
    const fallbackResponse = await callHandler(handler);
    assert.equal(fetchCalls, callsBefore + 1, `expected upstream attempt for ${failureMode}`);
    assert.equal(fallbackResponse.status, 200, `expected fallback for ${failureMode}`);
    assert.equal(fallbackResponse.headers.get("cache-control"), "no-store");
    assert.equal(fallbackResponse.headers.get("x-market-prices-fallback"), "true");
    assert.deepEqual(await fallbackResponse.json(), initialPayload);
    // Advance past the 60s fallback cooldown so the next failure mode probes upstream.
    clock.advance(61 * SECOND_MS);
  }

  // Expire the 24-hour fallback cache too -> 503 unavailable.
  clock.advance(25 * HOUR_MS);
  mode = "network";
  const unavailable = await callHandler(handler);
  assert.equal(unavailable.status, 503);
  assert.equal(unavailable.headers.get("cache-control"), "no-store");
  const errorBody = await unavailable.json();
  assert.equal(errorBody.error, "market prices unavailable");
  assert.match(errorBody.message, /network unreachable/);
});

test("upstream outage caches a 60s fallback cooldown under freshKey while preserving stale-data and cache headers", async () => {
  const clock = createClock();
  const cache = createMemoryCache(clock);
  let upstreamOk = true;
  let fetchCalls = 0;

  const handler = createMarketPricesHandler({
    cache,
    now: clock.now,
    fetch: async () => {
      fetchCalls += 1;
      if (!upstreamOk) {
        throw new Error("upstream timeout");
      }
      return Response.json(upstreamBody());
    },
  });

  // Prime fresh + fallback caches.
  const initial = await callHandler(handler);
  assert.equal(initial.status, 200);
  assert.equal(initial.headers.get("cache-control"), "public, max-age=300");
  assert.equal(initial.headers.get("x-market-prices-fallback"), null);
  assert.equal(fetchCalls, 1);
  const initialPayload = await initial.json();

  // Advance past fresh expiry and client stale threshold (20 min > 15 min).
  clock.advance(20 * MINUTE_MS);
  upstreamOk = false;

  // First visitor during outage probes upstream once and arms the 60s cooldown.
  const firstFallback = await callHandler(handler);
  assert.equal(fetchCalls, 2);
  assert.equal(firstFallback.status, 200);
  assert.equal(firstFallback.headers.get("cache-control"), "no-store");
  assert.equal(firstFallback.headers.get("x-market-prices-fallback"), "true");
  const firstFallbackPayload = await firstFallback.json();
  assert.deepEqual(firstFallbackPayload, initialPayload);
  assert.equal(isMarketPriceDataStale(firstFallbackPayload, clock.now()), true);
  assert.equal(cache.entries.size, 2);

  // Subsequent visitors within the 60s cooldown do not hammer upstream and
  // still receive no-store, the fallback header, and original timestamps.
  clock.advance(30 * SECOND_MS);
  const cooldownHit = await callHandler(handler);
  assert.equal(fetchCalls, 2);
  assert.equal(cooldownHit.status, 200);
  assert.equal(cooldownHit.headers.get("cache-control"), "no-store");
  assert.equal(cooldownHit.headers.get("x-market-prices-fallback"), "true");
  const cooldownPayload = await cooldownHit.json();
  assert.deepEqual(cooldownPayload, initialPayload);
  assert.equal(isMarketPriceDataStale(cooldownPayload, clock.now()), true);

  // Once the 60s cooldown expires while upstream is still down, probe once
  // more and re-arm the cooldown.
  clock.advance(31 * SECOND_MS);
  const retryWhileDown = await callHandler(handler);
  assert.equal(fetchCalls, 3);
  assert.equal(retryWhileDown.status, 200);
  assert.equal(retryWhileDown.headers.get("cache-control"), "no-store");
  assert.equal(retryWhileDown.headers.get("x-market-prices-fallback"), "true");
  assert.deepEqual(await retryWhileDown.json(), initialPayload);

  clock.advance(20 * SECOND_MS);
  const secondCooldownHit = await callHandler(handler);
  assert.equal(fetchCalls, 3);
  assert.equal(secondCooldownHit.headers.get("cache-control"), "no-store");
  assert.equal(secondCooldownHit.headers.get("x-market-prices-fallback"), "true");

  // Once the cooldown expires and upstream recovers, fresh caching resumes.
  clock.advance(41 * SECOND_MS);
  upstreamOk = true;
  const recovered = await callHandler(handler);
  assert.equal(fetchCalls, 4);
  assert.equal(recovered.status, 200);
  assert.equal(recovered.headers.get("cache-control"), "public, max-age=300");
  assert.equal(recovered.headers.get("x-market-prices-fallback"), null);
  const recoveredPayload = await recovered.json();
  assert.notEqual(recoveredPayload.fetchedAt, initialPayload.fetchedAt);

  // Warm hit within the 5-minute fresh window serves the recovered fresh cache.
  clock.advance(2 * MINUTE_MS);
  const warmFresh = await callHandler(handler);
  assert.equal(fetchCalls, 4);
  assert.equal(warmFresh.status, 200);
  assert.equal(warmFresh.headers.get("cache-control"), "public, max-age=300");
  assert.equal(warmFresh.headers.get("x-market-prices-fallback"), null);
  assert.deepEqual(await warmFresh.json(), recoveredPayload);
});

test("cold cache failure is cached briefly across handlers without caching an invalid price", async () => {
  const clock = createClock();
  const cache = createMemoryCache(clock);
  let fetchCalls = 0;
  let upstreamOk = false;
  const options = {
    cache,
    now: clock.now,
    fetch: async () => {
      fetchCalls += 1;
      const current = upstreamOk ? upstreamBody() : upstreamBody({ price_eur: { p: "-10" } });
      return Response.json(current);
    },
  };

  const response = await callHandler(createMarketPricesHandler(options));
  assert.equal(response.status, 503);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(cache.entries.size, 1);
  const errorBody = await response.json();
  assert.equal(errorBody.error, "market prices unavailable");

  clock.advance(30 * SECOND_MS);
  upstreamOk = true;
  const otherIsolate = createMarketPricesHandler(options);
  const cooldownHit = await callHandler(otherIsolate);
  assert.equal(fetchCalls, 1);
  assert.equal(cooldownHit.status, 503);
  assert.equal(cooldownHit.headers.get("cache-control"), "no-store");
  assert.deepEqual(await cooldownHit.json(), errorBody);

  clock.advance(31 * SECOND_MS);
  const recovered = await callHandler(otherIsolate);
  assert.equal(fetchCalls, 2);
  assert.equal(recovered.status, 200);
  assert.equal(cache.entries.size, 2);
});

test("concurrent Pages requests share one upstream refresh with independent bodies", async () => {
  const originalFetch = globalThis.fetch;
  const originalCaches = globalThis.caches;
  const clock = createClock();
  const memoryCache = createMemoryCache(clock);
  const upstream = Promise.withResolvers();
  let fetchCalls = 0;

  globalThis.caches = { default: memoryCache };
  globalThis.fetch = async () => {
    fetchCalls += 1;
    await upstream.promise;
    return Response.json(upstreamBody());
  };
  try {
    const calls = [callHandler(onRequestGet), callHandler(onRequestGet), callHandler(onRequestGet)];
    upstream.resolve();
    const responses = await Promise.all(calls);
    const payloads = await Promise.all(responses.map((response) => response.json()));
    assert.ok(responses.every((response) => response.status === 200));
    assert.deepEqual(payloads, [payloads[0], payloads[0], payloads[0]]);
    assert.equal(fetchCalls, 1);
    assert.equal(memoryCache.entries.size, 2);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalCaches === undefined) delete globalThis.caches;
    else globalThis.caches = originalCaches;
  }
});
