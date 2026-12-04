import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { siteConfig } from "../app/site-config.ts";
import { refreshAndPublishSnapshot } from "./lib/price-pipeline.mjs";
import {
  BUILD_CATALOG_PATH,
  identifyPriceSnapshot,
  verifyPriceDeployment,
} from "./lib/price-publication.mjs";

const dataDir = resolve(import.meta.dirname, "..", "app", "data");
const defaultLocalSnapshotPath = resolve(dataDir, "catalog-prices.json");

export async function loadFallbackSnapshot({
  endpoint,
  fetchImpl = fetch,
  localSnapshotPath = defaultLocalSnapshotPath,
}) {
  async function readWorkerSnapshot(path) {
    const response = await fetchImpl(
      new URL(path, endpoint.trim()).href,
      {
        cache: "no-store",
        signal: AbortSignal.timeout(10_000),
      },
    );
    if (response.ok) {
      const snapshot = await response.json();
      if (Array.isArray(snapshot?.catalogs)) return snapshot;
    }
    if (response.status === 503 && (await response.json())?.error === "not ready") {
      return null;
    }
    throw new Error(`Could not read the previous price snapshot (HTTP ${response.status}).`);
  }

  try {
    // Only bootstrap from legacy storage or the seed when the Worker explicitly
    // reports empty storage. A failed read must never roll a category back.
    return await readWorkerSnapshot(BUILD_CATALOG_PATH)
      ?? await readWorkerSnapshot("/catalog-prices.json")
      ?? JSON.parse(await readFile(localSnapshotPath, "utf8"));
  } catch {
    return null;
  }
}

function isDirectRun(metaUrl) {
  if (!process.argv[1]) return false;
  const entryPath = resolve(process.argv[1]);
  const currentPath = fileURLToPath(metaUrl);
  return process.platform === "win32"
    ? entryPath.toLowerCase() === currentPath.toLowerCase()
    : entryPath === currentPath;
}

if (isDirectRun(import.meta.url)) {
  const endpoint = process.env.PRICE_DATA_ENDPOINT?.trim();
  const token = process.env.PRICE_INGEST_TOKEN?.trim();

  if (!endpoint || !token) {
    console.error(
      "PRICE_DATA_ENDPOINT و PRICE_INGEST_TOKEN باید هر دو تنظیم شده باشند.",
    );
    process.exit(1);
  }

  const fallbackSnapshot = await loadFallbackSnapshot({ endpoint });

  console.log("در حال دریافت و اعتبارسنجی قیمت‌ها از منبع...");
  const { snapshot, diagnostics, publishResult } = await refreshAndPublishSnapshot({
    endpoint,
    siteUrl: siteConfig.siteUrl,
    token,
    fallbackSnapshot,
  });

  console.log(
    `آمار بروزرسانی: ${diagnostics.freshCategories.toLocaleString("fa-IR")} دسته جدید، ${diagnostics.fallbackCategories.toLocaleString("fa-IR")} دسته از نسخه پشتیبان معتبر.`,
  );

  if (diagnostics.warnings.length > 0) {
    console.warn("هشدارهای ایزوله‌سازی خطا در دسته‌ها:");
    diagnostics.warnings.forEach((w) => console.warn(` - ${w.message ?? w}`));
  }

  const expected = identifyPriceSnapshot(snapshot);
  const confirmedByMarker = publishResult.stage === "public-snapshot-confirmed";
  if ((!confirmedByMarker && publishResult.stage !== "deploy-hook-accepted") || publishResult.sha256 !== expected.sha256) {
    throw new Error("Price relay did not confirm publication for the submitted snapshot.");
  }
  if (!confirmedByMarker) {
    console.log(`Cloudflare ذخیره داده‌های قیمت و درخواست بازسازی نسخه ${expected.fetchedAt} را تأیید کرد.`);
    await verifyPriceDeployment({ siteUrl: siteConfig.siteUrl, expected });
  }
  console.log(`انتشار نسخه ${expected.fetchedAt} در سایت تأیید شد.`);
}
