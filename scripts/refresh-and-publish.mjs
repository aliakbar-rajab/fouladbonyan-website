import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { siteConfig } from "../app/site-config.ts";
import { refreshAndPublishSnapshot } from "./lib/price-pipeline.mjs";
import { identifyPriceSnapshot, verifyPriceDeployment } from "./lib/price-publication.mjs";

const dataDir = resolve(import.meta.dirname, "..", "app", "data");
const defaultLocalSnapshotPath = resolve(dataDir, "catalog-prices.json");

export async function loadFallbackSnapshot({
  endpoint,
  fetchImpl = fetch,
  localSnapshotPath = defaultLocalSnapshotPath,
}) {
  // 1. Try to load from Cloudflare Worker (latest published snapshot)
  try {
    const response = await fetchImpl(
      new URL("/catalog-prices.json", endpoint.trim()).href,
      {
        signal: AbortSignal.timeout(10_000),
      },
    );
    if (response.ok) {
      return await response.json();
    }
  } catch {
    // Worker not reachable or not yet populated, continue to local disk fallback
  }

  // 2. Fall back to local committed seed data in repository
  try {
    const content = await readFile(localSnapshotPath, "utf8");
    return JSON.parse(content);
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
  if (publishResult.stage !== "deploy-hook-accepted" || publishResult.sha256 !== expected.sha256) {
    throw new Error("Price relay did not confirm the deploy hook for the submitted snapshot.");
  }
  console.log(`Cloudflare ذخیره داده‌های قیمت و درخواست بازسازی نسخه ${expected.fetchedAt} را تأیید کرد.`);

  await verifyPriceDeployment({ siteUrl: siteConfig.siteUrl, expected });
  console.log(`انتشار نسخه ${expected.fetchedAt} در سایت تأیید شد.`);
}
