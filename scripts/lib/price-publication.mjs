import { createHash } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";

export const PRICE_PUBLICATION_FILE = "price-snapshot.json";
export const BUILD_CATALOG_PATH = "/build-catalog-prices.json";
export const SNAPSHOT_HASH_HEADER = "x-price-snapshot-sha256";

export function isProductionPagesBuild(env = process.env) {
  return env.CF_PAGES === "1" && env.CF_PAGES_BRANCH === "main";
}

export function identifyPriceSnapshot(snapshot) {
  return {
    fetchedAt: snapshot.fetchedAt,
    sha256: createHash("sha256").update(JSON.stringify(snapshot)).digest("hex"),
  };
}

export async function readPublishedRebarWeightChart(siteUrl) {
  try {
    const response = await fetch(new URL(`/${PRICE_PUBLICATION_FILE}`, siteUrl), {
      cache: "no-store",
      signal: AbortSignal.timeout(3_000),
    });
    if (!response.ok) return;
    const { rebarWeightChart } = await response.json();
    if (
      /^[a-f0-9]{64}$/.test(rebarWeightChart?.sha256) &&
      /^\d{4}-\d{2}-\d{2}$/.test(rebarWeightChart?.lastmod)
    ) {
      return rebarWeightChart;
    }
  } catch (error) {
    console.warn(`Could not read the deployed rebar weight guide date: ${error.message}`);
  }
}

export async function assertCurrentBuildSnapshot({ endpoint, sha256, fetchImpl = fetch }) {
  const response = await fetchImpl(new URL(BUILD_CATALOG_PATH, endpoint), {
    method: "HEAD",
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok || response.headers.get(SNAPSHOT_HASH_HEADER) !== sha256) {
    throw new Error(`Price snapshot changed or became unavailable during the build (HTTP ${response.status}).`);
  }
}

export async function verifyPriceDeployment({
  siteUrl,
  expected,
  fetchImpl = fetch,
  timeoutMs = 10 * 60_000,
  intervalMs = 15_000,
}) {
  const deadline = Date.now() + timeoutMs;
  const url = new URL(`/${PRICE_PUBLICATION_FILE}`, siteUrl);
  let lastResult = "no response";
  while (Date.now() < deadline) {
    url.searchParams.set("check", `${expected.sha256}-${Date.now()}`);
    try {
      const response = await fetchImpl(url.href, {
        cache: "no-store",
        signal: AbortSignal.timeout(Math.min(10_000, Math.max(1, deadline - Date.now()))),
      });
      lastResult = `HTTP ${response.status}`;
      if (response.ok) {
        const deployed = await response.json();
        if (deployed?.sha256 === expected.sha256 && deployed?.fetchedAt === expected.fetchedAt) {
          return;
        }
        lastResult = "a different snapshot";
      }
    } catch (error) {
      lastResult = error.message;
    }
    const remaining = deadline - Date.now();
    if (remaining > 0) await delay(Math.min(intervalMs, remaining));
  }

  throw new Error(`Production never served price snapshot ${expected.fetchedAt} (${expected.sha256}). Last check: ${lastResult}.`);
}
