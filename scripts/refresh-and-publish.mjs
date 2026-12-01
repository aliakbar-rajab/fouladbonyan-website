import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { refreshAndPublishSnapshot } from "./lib/price-pipeline.mjs";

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
  const { diagnostics, publishResult } = await refreshAndPublishSnapshot({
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

  console.log(
    `داده‌های قیمت با موفقیت به Cloudflare ارسال و منتشر شد: ${JSON.stringify(publishResult)}`,
  );
}
