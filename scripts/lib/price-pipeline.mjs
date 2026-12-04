import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import {
  BUILD_CATALOG_PATH,
  identifyPriceSnapshot,
  SNAPSHOT_HASH_HEADER,
  verifyPriceDeployment,
} from "./price-publication.mjs";
import {
  compareNumericSizeValues,
  sortFactoryRows,
} from "../../app/catalog-behavior.mjs";
import {
  toPersianDigits,
} from "../../app/persian-numbers.mjs";
import {
  validateCatalogCategory,
  validateCatalogSnapshot,
} from "../../app/catalog-validation.mjs";
import { summarisePricedRows } from "../../app/catalog-pricing.mjs";
import { normalizeCatalogTrend } from "../../app/catalog-trend.mjs";
import {
  allCatalogConfigs,
  productDetailKeys,
} from "../price-catalog-config.mjs";

/*
 * ===========================================================================
 * 1. SOURCE DEFINITIONS & NORMALIZATION
 * ===========================================================================
 */

const SOURCE_ENVELOPE = {
  sourceName: "فولاد ایرانیان",
  sourceHome: "https://www.fooladiranian.com/",
  taxRate: 0.1,
};

const SOURCE_ROOT = "https://www.fooladiranian.com/productlist/";

/** Build a source URL from a Persian slug. */
function sourceUrl(slug) {
  // encodeURIComponent leaves "-" alone (it is an unreserved character), so
  // the hyphens in these slugs need no restoring.
  return new URL(`${encodeURIComponent(slug)}/`, SOURCE_ROOT).href;
}

const persianDateFormatter = new Intl.DateTimeFormat("fa-IR-u-ca-persian", {
  year: "numeric",
  month: "numeric",
  day: "numeric",
  timeZone: "Asia/Tehran",
});

function cleanText(value) {
  if (value === undefined || value === null) return "";
  return String(value)
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function rawMetaValue(item, key) {
  return item[`meta-${key}`] ?? item.metas?.find((entry) => entry.title === key)?.value;
}

function metaValue(item, key) {
  return cleanText(rawMetaValue(item, key));
}

function formatPersianDate(unixTimestamp) {
  if (!unixTimestamp) return "";
  return persianDateFormatter
    .format(new Date(Number(unixTimestamp) * 1_000))
    .replace(/\p{Cf}/gu, "");
}

function resolveSource(groupId, raw) {
  return {
    groupId,
    id: raw.id,
    label: raw.label,
    slug: raw.slug,
    url: sourceUrl(raw.slug),
    minimumItems: raw.minimumItems,
    deriveSize: raw.deriveSize,
    deriveSpecification: raw.deriveSpecification,
    specificationKey:
      raw.specificationKey ??
      (raw.groupingLabel === "گرید" ? "گرید" : "ضخامت"),
    specificationLabel: raw.specificationLabel,
    groupingLabel: raw.groupingLabel ?? "کارخانه",
    detailKeys: raw.detailKeys ?? productDetailKeys,
  };
}

/**
 * Parse Next.js __NEXT_DATA__ from an HTML page into a structured category model.
 */
function parseCatalogPage(html, source) {
  const match = html.match(
    /<script\b[^>]*id=["']__NEXT_DATA__["'][^>]*>(.*?)<\/script>/s,
  );
  if (!match) {
    throw new Error(`داده ساختاریافته در صفحه ${source.label} پیدا نشد.`);
  }

  let nextData;
  try {
    nextData = JSON.parse(match[1]);
  } catch (error) {
    throw new Error(
      `تجزیه JSON ساختاریافته صفحه ${source.label} ناموفق بود: ${error.message}`,
      { cause: error },
    );
  }

  const shopData = nextData?.props?.pageProps?.shopData;
  if (!shopData?.products || !shopData?.price_compare) {
    throw new Error(`ساختار داده صفحه ${source.label} معتبر نیست.`);
  }

  const factories = shopData.products
    .map((factoryGroup) => {
      if (!Array.isArray(factoryGroup?.productsitem)) {
        throw new Error(`${source.label}: فهرست محصولات کارخانه ${factoryGroup?.title ?? ""} معتبر نیست.`);
      }
      const unsortedRows = factoryGroup.productsitem.map((item) => {
        const rawPrice = item.price;
        const price = typeof rawPrice === "number" ||
          (typeof rawPrice === "string" && rawPrice.trim())
          ? Number(rawPrice)
          : NaN;
        if (rawPrice !== null && (!Number.isFinite(price) || price < 0)) {
          throw new Error(`${source.label}: قیمت ردیف ${item.id} در منبع وجود ندارد یا معتبر نیست.`);
        }
        const rawUnit = rawMetaValue(item, "واحد");
        const unit = typeof rawUnit === "string" ? cleanText(rawUnit) : "";
        if (price > 0 && !unit) {
          throw new Error(`${source.label}: واحد ردیف قیمت‌دار ${item.id} در منبع وجود ندارد یا معتبر نیست.`);
        }
        const trend = normalizeCatalogTrend(item.status, item.percent);
        const size = cleanText(source.deriveSize?.(item) ?? metaValue(item, "سایز"));
        const specification = source.deriveSpecification
          ? cleanText(source.deriveSpecification({ item, size }))
          : source.specificationKey
            ? metaValue(item, source.specificationKey)
            : "";
        return {
        id: Number(item.id),
        title: cleanText(item.title),
        size,
        ...(source.specificationKey || source.deriveSpecification
          ? { specification }
          : {}),
        standard: metaValue(item, "استاندارد"),
        grade: metaValue(item, "گرید"),
        branchLength: metaValue(item, "طول شاخه") || metaValue(item, "طول"),
        form: metaValue(item, "حالت"),
        approximateWeight: metaValue(item, "وزن تقریبی"),
        delivery: metaValue(item, "محل تحویل"),
        unit: unit === "رکیلوگرم" ? "کیلوگرم" : unit,
        factory:
          metaValue(item, "کارخانه") ||
          cleanText(factoryGroup.title ?? item.factory ?? ""),
        ...(source.detailKeys
          ? {
              specifications: source.detailKeys
                .map((label) => ({ label, value: metaValue(item, label) }))
                .filter((entry) => entry.value),
            }
          : {}),
        price: price > 0 ? price : null,
        percent: trend.percent,
        status: trend.status,
        updatedAt: Number(item.updated_at) || 0,
        updatedDate: formatPersianDate(item.updated_at),
        };
      });

      const rows = sortFactoryRows(unsortedRows, {
        groupId: source.groupId,
        categoryId: source.id,
      });
      const latestUpdate = Math.max(0, ...rows.map((row) => row.updatedAt));
      return {
        name: cleanText(factoryGroup.title) || rows[0]?.factory || "سایر",
        updatedAt: latestUpdate,
        updatedDate: formatPersianDate(latestUpdate),
        rows,
      };
    })
    .filter((factory) => factory.rows.length);

  const rows = factories.flatMap((factory) => factory.rows);
  if (rows.length < (source.minimumItems ?? 1)) {
    throw new Error(
      `تعداد ردیف‌های ${source.label} کمتر از حد انتظار است (${rows.length}).`,
    );
  }

  const compare = shopData.price_compare;
  const summaryTrend = normalizeCatalogTrend(compare.status, compare.percent);
  return {
    id: source.id,
    label: source.label,
    groupingLabel: source.groupingLabel ?? "کارخانه",
    specificationLabel:
      source.specificationLabel ?? source.specificationKey ?? "استاندارد",
    sourceTitle: cleanText(shopData.title) || source.label,
    sourceUrl: source.url,
    summary: {
      date: toPersianDigits(String(compare.date ?? "")),
      ...summarisePricedRows(rows),
      percent: summaryTrend.percent,
      status: summaryTrend.status,
    },
    filters: {
      sizes: [...new Set(rows.map((row) => row.size).filter(Boolean))].sort(
        compareNumericSizeValues,
      ),
      factories: factories.map((factory) => factory.name),
    },
    factories,
  };
}

/*
 * ===========================================================================
 * 2. RESILIENT FETCHING & CATEGORY FAULT ISOLATION
 * ===========================================================================
 */

/*
 * Retry and concurrency shape of an upstream refresh. These are properties of
 * fooladiranian.com's tolerance, not of any caller, so they are constants
 * rather than options -- nothing has ever needed to run this fetch on a
 * different schedule.
 */
const REQUEST_TIMEOUT_MS = 25_000;
const FETCH_ATTEMPTS = 4;
const RETRY_BASE_DELAY_MS = 800;
const RETRY_MAX_DELAY_MS = 8_000;
const CONCURRENT_CATEGORIES = 4;

function sleep(delayMs) {
  return new Promise((resolve) => globalThis.setTimeout(resolve, delayMs));
}

async function fetchCategoryOnce(source, fetchImpl) {
  const response = await fetchImpl(source.url, {
    headers: {
      accept: "text/html,application/xhtml+xml",
      "accept-language": "fa-IR,fa;q=0.9",
      "user-agent": "Bonyan-Foulad-Daria/1.0 (+https://fouladbonyan.com/)",
    },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  if (!response.ok) {
    const error = new Error(`${source.label}: HTTP ${response.status}`);
    error.status = response.status;
    const retryAfterHeader = response.headers?.get?.("retry-after");
    if (retryAfterHeader) {
      const parsedSeconds = Number.parseInt(retryAfterHeader, 10);
      if (Number.isFinite(parsedSeconds) && parsedSeconds > 0) {
        error.retryAfterMs = parsedSeconds * 1000;
      }
    }
    throw error;
  }

  const html = await response.text();
  const fetchedAt = new Date().toISOString();
  const category = { ...parseCatalogPage(html, source), fetchedAt };
  validateCatalogCategory(category, source.id);
  return category;
}

async function fetchCategory(source, fetchImpl = fetch) {
  let lastError;
  for (let attempt = 1; attempt <= FETCH_ATTEMPTS; attempt += 1) {
    try {
      return await fetchCategoryOnce(source, fetchImpl);
    } catch (error) {
      lastError = error;
      if (attempt < FETCH_ATTEMPTS) {
        let delayMs = Math.min(
          RETRY_MAX_DELAY_MS,
          RETRY_BASE_DELAY_MS * 2 ** (attempt - 1) +
            Math.floor(Math.random() * 300),
        );
        if (error.retryAfterMs && error.retryAfterMs > 0) {
          delayMs = Math.min(
            RETRY_MAX_DELAY_MS,
            Math.max(delayMs, error.retryAfterMs),
          );
        }

        console.warn(
          `[تلاش مجدد ${attempt}/${FETCH_ATTEMPTS}] دریافت «${source.label}» با خطا مواجه شد (${error.message}). تلاش بعدی پس از ${delayMs}ms...`,
        );
        await sleep(delayMs);
      }
    }
  }
  throw lastError;
}

async function fetchCategoriesWithDiagnostics(sources, options = {}) {
  const {
    fallbackSnapshot,
    fetchImpl = fetch,
    onWarning = null,
  } = options;

  const fallbackCategories = Array.isArray(fallbackSnapshot?.catalogs)
    ? fallbackSnapshot.catalogs.flatMap((catalog) => catalog?.categories ?? [])
    : [];
  const fallbackMap = new Map(
    fallbackCategories.map((category) => [
      category?.id === "wire" ? "steel-wire" : category?.id,
      category?.id === "wire" ? { ...category, id: "steel-wire" } : category,
    ]),
  );

  const results = [];
  const warnings = [];

  for (
    let index = 0;
    index < sources.length;
    index += CONCURRENT_CATEGORIES
  ) {
    const batch = sources.slice(index, index + CONCURRENT_CATEGORIES);
    const batchResults = await Promise.all(
      batch.map(async (source) => {
        try {
          const category = await fetchCategory(source, fetchImpl);
          return { category, fresh: true };
        } catch (error) {
          const fallback = fallbackMap.get(source.id);
          if (fallback?.label === source.label) {
            const { fetchedAt = fallbackSnapshot.fetchedAt } = fallback;
            const category = {
              ...fallback,
              fetchedAt,
              carriedForward: true,
              summary: {
                ...fallback.summary,
                ...normalizeCatalogTrend(
                  fallback.summary?.status,
                  fallback.summary?.percent,
                ),
              },
              factories: fallback.factories?.map((factory) => ({
                ...factory,
                rows: factory.rows?.map((row) => ({
                  ...row,
                  ...normalizeCatalogTrend(row.status, row.percent),
                })),
              })),
            };
            validateCatalogCategory(
              category,
              source.id,
              fallbackSnapshot.fetchedAt,
            );
            const warningMsg = `[ایزوله‌سازی خطا] دریافت دسته «${source.label}» (${source.id}) پس از ${FETCH_ATTEMPTS} تلاش ناموفق بود (${error.message}). از داده‌های معتبر قبلی استفاده شد.`;
            warnings.push({
              sourceId: source.id,
              sourceLabel: source.label,
              error: error.message,
              message: warningMsg,
            });
            if (onWarning) {
              onWarning(warningMsg, { source, error });
            } else {
              console.warn(warningMsg);
            }
            return {
              category,
              fresh: false,
              fallback: true,
              error: error.message,
            };
          }
          throw error;
        }
      }),
    );
    results.push(...batchResults);
  }

  const categories = results.map(({ category }) => category);

  const diagnostics = {
    total: sources.length,
    freshCount: results.filter((r) => r.fresh).length,
    fallbackCount: results.filter((r) => r.fallback).length,
    warnings,
  };

  return { categories, diagnostics };
}

/*
 * ===========================================================================
 * 3. CANONICAL SNAPSHOT ASSEMBLY & SEMANTIC VALIDATION
 * ===========================================================================
 */

async function buildCatalogSnapshot(options = {}) {
  const {
    fallbackSnapshot,
    fetchImpl,
    onWarning,
  } = options;

  const catalogs = allCatalogConfigs.map((catalog) => ({
    id: catalog.id,
    label: catalog.label,
    initialCategoryId: catalog.initialCategoryId,
    sources: catalog.sources.map((raw) => resolveSource(catalog.id, raw)),
  }));

  const allSources = catalogs.flatMap((catalog) => catalog.sources);
  const { categories: fetched, diagnostics } =
    await fetchCategoriesWithDiagnostics(allSources, {
      fallbackSnapshot,
      fetchImpl,
      onWarning,
    });

  if (diagnostics.freshCount === 0) {
    throw new Error(
      `هیچ‌یک از ${diagnostics.total} دسته قیمت از منبع دریافت نشد؛ انتشار داده‌های قدیمی متوقف شد.`,
    );
  }

  const categoriesById = new Map(
    fetched.map((category) => [category.id, category]),
  );

  const snapshot = {
    fetchedAt: new Date().toISOString(),
    ...SOURCE_ENVELOPE,
    catalogs: catalogs.map((catalog) => ({
      id: catalog.id,
      label: catalog.label,
      initialCategoryId: catalog.initialCategoryId,
      categories: catalog.sources.map((item) => categoriesById.get(item.id)),
    })),
  };

  validateCatalogSnapshot(snapshot);

  const enrichedDiagnostics = {
    totalCategories: diagnostics.total,
    freshCategories: diagnostics.freshCount,
    fallbackCategories: diagnostics.fallbackCount,
    warnings: diagnostics.warnings ?? [],
  };

  return { snapshot, diagnostics: enrichedDiagnostics };
}

/*
 * ===========================================================================
 * 4. STORAGE ADAPTERS (CLOUDFLARE WORKER & LOCAL DISK)
 * ===========================================================================
 */

function endpointUrl(endpoint, pathname) {
  return new URL(pathname, endpoint.trim()).href;
}

async function writeFileAtomic(outputPath, content) {
  await mkdir(dirname(outputPath), { recursive: true });
  const temporaryPath = `${outputPath}.tmp`;
  await writeFile(temporaryPath, content);
  await rename(temporaryPath, outputPath);
}

/**
 * Post a fetched+validated payload set to Cloudflare Worker ingest endpoint.
 */
async function publishPayloads({
  endpoint,
  siteUrl,
  token,
  payloads,
  fetchImpl = fetch,
}) {
  const ingestUrl = endpointUrl(endpoint, "/ingest");
  const requestBody = JSON.stringify(payloads);
  const expected = identifyPriceSnapshot(payloads.snapshot);
  for (let attempt = 1; ; attempt += 1) {
    let response;
    let requestError;
    try {
      response = await fetchImpl(ingestUrl, {
        method: "POST",
        headers: {
          "content-type": "application/json; charset=utf-8",
          authorization: `Bearer ${token}`,
        },
        body: requestBody,
        signal: AbortSignal.timeout(30_000),
      });
    } catch (error) {
      requestError = error;
    }
    const result = await response?.json().catch(() => null);
    if (response?.ok && result?.ok === true) return result;

    const error = requestError ?? new Error(
      `Cloudflare این داده را نپذیرفت (HTTP ${response?.status}): ${result?.error ?? JSON.stringify(result)}`,
    );
    const ambiguous = !response || (!result?.stage && (response.ok || response.status >= 500));
    const retryableHookFailure = result?.stage === "deploy-hook" &&
      result.stored === true && result.retryable === true &&
      result.sha256 === expected.sha256 && result.fetchedAt === expected.fetchedAt;
    if (!URL.canParse(siteUrl) || !(ambiguous || retryableHookFailure)) throw error;

    // The request can fail after Pages has already queued the build.
    try {
      await verifyPriceDeployment({ siteUrl, expected, fetchImpl, timeoutMs: 120_000 });
      return { ok: true, stage: "public-snapshot-confirmed", ...expected };
    } catch {
      if (attempt === 2) throw error;
    }
  }
}

/**
 * High-level operation: Fetch, validate, and publish live prices to Cloudflare Worker.
 */
export async function refreshAndPublishSnapshot({
  endpoint,
  siteUrl,
  token,
  fallbackSnapshot = null,
  fetchImpl = fetch,
  onWarning = null,
}) {
  const { snapshot, diagnostics } = await buildCatalogSnapshot({
    fallbackSnapshot,
    fetchImpl,
    onWarning,
  });

  const publishResult = await publishPayloads({
    endpoint,
    siteUrl,
    token,
    payloads: { snapshot, diagnostics },
    fetchImpl,
  });

  return { snapshot, diagnostics, publishResult };
}

/**
 * High-level operation: Pull snapshot from Cloudflare Worker during build and save to disk.
 */
export async function pullPriceSnapshot({
  endpoint,
  outputPath,
  forPagesBuild = false,
  fetchImpl = fetch,
}) {
  try {
    const response = await fetchImpl(
      endpointUrl(endpoint, forPagesBuild ? BUILD_CATALOG_PATH : "/catalog-prices.json"),
      {
        cache: "no-store",
        signal: AbortSignal.timeout(15_000),
      },
    );
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    const data = await response.json();
    validateCatalogSnapshot(data);
    if (forPagesBuild && response.headers.get(SNAPSHOT_HASH_HEADER) !== identifyPriceSnapshot(data).sha256) {
      throw new Error("Cloudflare did not return the expected price snapshot digest.");
    }
    await writeFileAtomic(outputPath, `${JSON.stringify(data, null, 2)}\n`);
    return { ok: true, fetchedAt: data.fetchedAt };
  } catch (error) {
    return { ok: false, error: String(error?.message ?? error) };
  }
}

/**
 * High-level operation: Fetch live prices and update local snapshot file atomically.
 */
export async function updateLocalPriceSnapshot({
  outputPath,
  fetchImpl = fetch,
  onWarning = null,
}) {
  const fallbackSnapshot = await readFile(outputPath, "utf8")
    .then((data) => JSON.parse(data))
    .catch(() => null);

  const { snapshot, diagnostics } = await buildCatalogSnapshot({
    fallbackSnapshot,
    fetchImpl,
    onWarning,
  });

  await writeFileAtomic(outputPath, `${JSON.stringify(snapshot, null, 2)}\n`);

  return { snapshot, diagnostics };
}
