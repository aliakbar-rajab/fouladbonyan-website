import { ingestAll, CATALOG_KEY, STATUS_KEY } from "./ingest.mjs";

const JSON_HEADERS = { "content-type": "application/json; charset=utf-8" };
const DEPLOY_HOOK_TIMEOUT_MS = 15_000;
const BUILD_CATALOG_PATH = "/build-catalog-prices.json";

function json(payload, init = {}) {
  return new Response(JSON.stringify(payload), {
    headers: JSON_HEADERS,
    ...init,
  });
}

async function serveDataset(env, { forBuild = false, head = false } = {}) {
  const snapshot = await env.PRICE_SNAPSHOT?.getByName(CATALOG_KEY).read();
  const value = snapshot?.body ?? (forBuild ? null : await env.PRICE_DATA.get(CATALOG_KEY));
  const headers = {
    ...JSON_HEADERS,
    "cache-control": forBuild ? "no-store" : "public, max-age=60",
  };
  if (!value) {
    return new Response(head ? null : JSON.stringify({ error: "not ready" }), {
      status: 503,
      headers,
    });
  }
  if (forBuild) headers["x-price-snapshot-sha256"] = snapshot.sha256;
  return new Response(head ? null : value, { headers });
}

// Both paths serve the one stored snapshot; /catalog-snapshot.json is the
// older name, still linked from elsewhere.
const CATALOG_PATHS = [`/${CATALOG_KEY}.json`, "/catalog-snapshot.json"];

function isAuthorized(request, env) {
  const expected = env.INGEST_TOKEN ? `Bearer ${env.INGEST_TOKEN}` : null;
  return Boolean(expected) && request.headers.get("authorization") === expected;
}

// GET routes are public and read-only -- the same price data is already
// public on the site itself. The only write path is POST /ingest, called by
// the scheduled GitHub Actions relay (.github/workflows/price-refresh.yml),
// which is the only thing on Cloudflare's side able to reach
// fooladiranian.com's upstream. Cloudflare's own network cannot resolve or
// reach it at all (verified directly), so this Worker never fetches the
// upstream itself -- it only validates and stores what the relay sends.
export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === "GET" && url.pathname === "/status") {
      const status = (await env.PRICE_DATA.get(STATUS_KEY)) ?? JSON.stringify({ ok: null });
      return new Response(status, { headers: { ...JSON_HEADERS, "cache-control": "no-store" } });
    }

    if (request.method === "GET" && CATALOG_PATHS.includes(url.pathname)) {
      return serveDataset(env);
    }

    if (url.pathname === BUILD_CATALOG_PATH && ["GET", "HEAD"].includes(request.method)) {
      return serveDataset(env, { forBuild: true, head: request.method === "HEAD" });
    }

    if (request.method === "POST" && url.pathname === "/ingest") {
      if (!isAuthorized(request, env)) {
        return new Response("Unauthorized", { status: 401 });
      }
      let payloads;
      try {
        payloads = await request.json();
      } catch {
        return json({ ok: false, error: "بدنه JSON معتبر نیست." }, { status: 400 });
      }
      const at = new Date().toISOString();
      const deployHook = env.DEPLOY_HOOK_URL?.trim();
      let status;
      if (!deployHook) {
        status = { ok: false, stage: "deploy-hook", error: "DEPLOY_HOOK_URL is not configured" };
      } else {
        try {
          status = await ingestAll(env.PRICE_SNAPSHOT.getByName(CATALOG_KEY), payloads);
        } catch (error) {
          status = { ok: false, stage: "storage", error: String(error?.message ?? error) };
        }
      }

      if (status.ok) {
        const deployFailure = await fetch(deployHook, {
          method: "POST",
          signal: AbortSignal.timeout(DEPLOY_HOOK_TIMEOUT_MS),
        }).then(
          ({ ok, status }) => ok ? null : {
            error: `Deploy hook returned HTTP ${status}`,
            retryable: status === 408 || status === 429 || status >= 500,
          },
          (error) => ({
            error: error.name === "TimeoutError" ? "Deploy hook timed out" : "Deploy hook request failed",
            retryable: true,
          }),
        );
        status = deployFailure
          ? { ...status, ok: false, stage: "deploy-hook", ...deployFailure }
          : { ...status, stage: "deploy-hook-accepted" };
      }

      const finalStatus = { ...status, at, finishedAt: new Date().toISOString() };
      try {
        await env.PRICE_DATA.put(STATUS_KEY, JSON.stringify(finalStatus));
      } catch (error) {
        console.warn("Could not record price refresh status", error);
      }
      const httpStatus = status.ok ? 200 : status.stage === "validation" ? 422 : 502;
      return json(finalStatus, { status: httpStatus });
    }

    return new Response("Not found", { status: 404 });
  },
};
