import { readFile } from "node:fs/promises";
import { siteConfig } from "../app/site-config.ts";
import {
  assertCurrentBuildSnapshot,
  isProductionPagesBuild,
  PRICE_PUBLICATION_FILE,
  readPublishedRebarWeightChart,
} from "./lib/price-publication.mjs";
import { generateStaticSite } from "./lib/prerender-pipeline.mjs";

try {
  const isProduction = isProductionPagesBuild();
  const publishedRebarWeightChart = isProduction
    ? await readPublishedRebarWeightChart(siteConfig.siteUrl)
    : undefined;
  const { pageCount, sitemapCount } = await generateStaticSite({ publishedRebarWeightChart });
  if (isProduction) {
    const marker = new URL(`../dist/${PRICE_PUBLICATION_FILE}`, import.meta.url);
    const { sha256 } = JSON.parse(await readFile(marker, "utf8"));
    await assertCurrentBuildSnapshot({ endpoint: process.env.PRICE_DATA_ENDPOINT.trim(), sha256 });
  }
  console.log(
    `تولید و پیش‌رندر ${pageCount.toLocaleString("fa-IR")} صفحه ایستا و بروزرسانی sitemap با ${sitemapCount.toLocaleString("fa-IR")} آدرس با موفقیت انجام شد.`,
  );
} catch (error) {
  console.error("خطا در پیش‌رندر صفحات ایستا:", error);
  process.exit(1);
}
