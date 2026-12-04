import { validateMarketPriceData } from "../../app/market-price-validation.mjs";
import { parsePersianNumber } from "../../app/persian-numbers.mjs";

// Cloudflare Pages Function, served same-origin at /api/market-prices.
// Runs at *request* time (not build time), so it can genuinely refresh
// without a redeploy -- the piece the previous build-time-JSON approach
// could not provide. The browser never talks to tgju.org directly.

const UPSTREAM_URL = "https://call4.tgju.org/ajax.json";
const UPSTREAM_TIMEOUT_MS = 8_000;
const FRESH_MAX_AGE_SECONDS = 5 * 60;
// Short cooldown cached under freshKey when the source is unavailable so an
// upstream outage retries tgju.org at most once per minute per edge
// location instead of stalling every visitor for UPSTREAM_TIMEOUT_MS.
const FALLBACK_COOLDOWN_SECONDS = 60;
// Last-known-good fallback, served only when a live upstream fetch fails.
// Long-lived on purpose: this is the only thing standing between a tgju
// outage and an "unavailable" state, so it should outlast any reasonably
// short outage.
const FALLBACK_MAX_AGE_SECONDS = 24 * 60 * 60;
const FALLBACK_HEADER = "x-market-prices-fallback";
const UNAVAILABLE_HEADER = "x-market-prices-unavailable";
const JSON_CONTENT_TYPE = "application/json; charset=utf-8";

const ITEMS = [
  { id: "gold", key: "geram18", label: "طلای ۱۸ عیار", unit: "تومان / گرم" },
  { id: "usd", key: "price_dollar_rl", label: "دلار آمریکا", unit: "تومان" },
  { id: "tether", key: "crypto-tether-irr", label: "تتر", unit: "تومان" },
  { id: "eur", key: "price_eur", label: "یورو", unit: "تومان" },
];

function toIsoInstant(ts) {
  if (typeof ts !== "string") return null;
  // ts arrives as "YYYY-MM-DD HH:mm:ss" in Tehran local time with no offset.
  const local = ts.trim().replace(" ", "T");
  const parsed = new Date(`${local}Z`);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 19) !== local.slice(0, 19)) {
    return null;
  }
  return new Date(`${local}+03:30`).toISOString();
}

function toStatus(dt, percent) {
  if (percent === null) return "unverified";
  if (percent === 0) return "same";
  if (dt === "high") return "up";
  if (dt === "low") return "down";
  return "unverified";
}

function toNumber(raw) {
  if (typeof raw !== "string" && typeof raw !== "number") return null;
  return parsePersianNumber(raw);
}

async function fetchFromUpstream({ fetchImpl, now }) {
  const response = await fetchImpl(UPSTREAM_URL, {
    headers: {
      accept: "application/json,text/plain,*/*",
      "accept-language": "fa-IR,fa;q=0.9",
      "user-agent": "Bonyan-Foulad-Daria/1.0 (+https://fouladbonyan.com/)",
    },
    signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`tgju.org: HTTP ${response.status}`);
  }
  const body = await response.json();
  const current = body?.current;
  if (!current || typeof current !== "object") {
    throw new Error("ساختار داده tgju.org معتبر نیست.");
  }

  // tgju.org publishes rial figures; the rest of the site quotes toman
  // throughout, so every price is converted (rial / 10) here.
  const fetchedAt = new Date(now()).toISOString();
  const payload = {
    fetchedAt,
    sourceName: "tgju.org",
    sourceUrl: "https://www.tgju.org/",
    items: ITEMS.map(({ id, key, label, unit }) => {
      const entry = current[key];
      if (!entry) {
        throw new Error(`داده ${label} در پاسخ tgju.org پیدا نشد.`);
      }
      const rial = toNumber(entry.p);
      if (!rial || rial <= 0) {
        throw new Error(`قیمت ${label} معتبر نیست.`);
      }
      const percent = toNumber(entry.dp);
      return {
        id,
        label,
        unit,
        price: Math.round(rial / 10),
        status: toStatus(entry.dt, percent),
        percent: percent === null ? null : Math.abs(percent),
        updatedAt: toIsoInstant(entry.ts),
      };
    }),
  };

  // Never let a malformed or implausible upstream shape reach a client as
  // if it were a real price -- this is the same schema gate the previous
  // build-time script used, just running at request time now.
  validateMarketPriceData(payload);
  return payload;
}

function cacheHeaders(maxAgeSeconds, extraHeaders) {
  return {
    "content-type": JSON_CONTENT_TYPE,
    "cache-control": `public, max-age=${maxAgeSeconds}`,
    ...extraHeaders,
  };
}

export function createMarketPricesHandler({
  cache,
  fetch: fetchImpl = (...args) => globalThis.fetch(...args),
  now = Date.now,
} = {}) {
  if (!cache) {
    throw new Error("createMarketPricesHandler requires a cache adapter");
  }

  const inFlight = new Map();

  async function readCache(key) {
    try {
      const hit = await cache.match(key);
      return hit && { body: await hit.text(), headers: hit.headers };
    } catch {
      return undefined;
    }
  }

  async function loadMarketPrices(origin) {
    // The v2 keys exclude older payloads with synthesized change and time data.
    const freshKey = new Request(`${origin}/api/market-prices?cache=fresh-v2`);
    const fallbackKey = new Request(`${origin}/api/market-prices?cache=fallback-v2`);

    const freshHit = await readCache(freshKey);
    if (freshHit) {
      const { headers: cachedHeaders } = freshHit;
      const headers = { "content-type": JSON_CONTENT_TYPE };
      for (const name of ["cache-control", "age", FALLBACK_HEADER, UNAVAILABLE_HEADER]) {
        const value = cachedHeaders.get(name);
        if (value !== null) headers[name] = value;
      }
      return { body: freshHit.body, headers };
    }

    let payload;
    try {
      payload = await fetchFromUpstream({ fetchImpl, now });
    } catch (error) {
      const fallbackHit = await readCache(fallbackKey);
      const body = fallbackHit?.body ??
        JSON.stringify({ error: "market prices unavailable", message: String(error?.message ?? error) });
      const headers = cacheHeaders(
        FALLBACK_COOLDOWN_SECONDS,
        { [fallbackHit ? FALLBACK_HEADER : UNAVAILABLE_HEADER]: "true" },
      );
      // The internal 200 makes the cooldown cacheable even when clients get a 503.
      await Promise.allSettled([cache.put(freshKey, new Response(body, { headers }))]);
      return { body, headers };
    }

    const body = JSON.stringify(payload);
    const headers = cacheHeaders(FRESH_MAX_AGE_SECONDS);
    await Promise.allSettled([
      cache.put(freshKey, new Response(body, { headers })),
      cache.put(fallbackKey, new Response(body, { headers: cacheHeaders(FALLBACK_MAX_AGE_SECONDS) })),
    ]);
    return { body, headers };
  }

  return async function handleMarketPrices({ request, waitUntil = () => {} }) {
    const origin = new URL(request.url).origin;
    let refresh = inFlight.get(origin);
    if (!refresh) {
      // Only share strings and headers across request contexts. Keep the
      // originating context alive if its client disconnects during refresh.
      refresh = loadMarketPrices(origin).finally(() => inFlight.delete(origin));
      inFlight.set(origin, refresh);
      waitUntil(refresh);
    }
    const { body, headers } = await refresh;
    if (headers[UNAVAILABLE_HEADER] === "true") {
      return new Response(body, {
        status: 503,
        headers: { "content-type": JSON_CONTENT_TYPE, "cache-control": "no-store" },
      });
    }
    if (headers[FALLBACK_HEADER] === "true") {
      return new Response(body, {
        headers: {
          "content-type": JSON_CONTENT_TYPE,
          "cache-control": "no-store",
          [FALLBACK_HEADER]: "true",
        },
      });
    }
    return new Response(body, { headers });
  };
}

// Pages Functions reuse this module within a Workers isolate.
export const onRequestGet = createMarketPricesHandler({
  cache: {
    match: (key) => caches.default.match(key),
    put: (key, response) => caches.default.put(key, response),
  },
});
