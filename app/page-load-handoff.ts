/**
 * Carries one-shot client state across a single page navigation via
 * sessionStorage -- price-row quote prefills to /quote-process/#quote-form and
 * MegaMenu factory/size quick-picks to catalog pages -- while absorbing legacy
 * URL query fallbacks, product checks, and input sanitization behind one seam.
 *
 * Why sessionStorage instead of URL query strings: putting form or filter
 * state in `<a href>` links minted 1,700+ crawlable parameterised variants
 * canonicalising back to the same page. Keeping state in sessionStorage lets
 * every link stay on its clean canonical URL.
 *
 * Why a page-load cache around a destructive read: React StrictMode invokes an
 * effect, tears it down (cancelling pending frames), and invokes it again; any
 * remount on the same document does the same. Draining sessionStorage on the
 * first read ensures a genuine reload starts clean, while holding the drained
 * value in memory keeps repeated reads within the same page load stable.
 * Writes invalidate that cache so same-registry flows and tests see fresh
 * writes immediately.
 */
import type { ProductGroupId } from "./category-meta";
import { isQuoteProduct, type QuoteProductName } from "./quote-request";

export const QUOTE_HANDOFF_KEY = "bonyan-foulad-daria-quote-handoff-v1";
export const CATALOG_FILTER_HANDOFF_KEY =
  "bonyan-foulad-daria-filter-handoff-v1";

const MAX_QUOTE_DIMENSIONS_LENGTH = 240;

export type QuoteHandoff = {
  /** "" when a stored or query value named something that is not a quote product. */
  product: QuoteProductName | "";
  dimensions: string;
};

export type CatalogFilterHandoff = {
  groupId: ProductGroupId;
  categoryId: string;
  factory?: string;
  size?: string;
};

export type CatalogFilterSelection = {
  factory?: string;
  size?: string;
};

type PrerenderableDocument = Document & { prerendering?: boolean };

function isPrerenderingDocument(): boolean {
  return (
    typeof document !== "undefined" &&
    Boolean((document as PrerenderableDocument).prerendering)
  );
}

/** True on an active browser document (false during SSR or prerendering). */
export function isDocumentActive(): boolean {
  return typeof window !== "undefined" && !isPrerenderingDocument();
}

/**
 * Defer a callback until a prerendered document activates so one-shot
 * sessionStorage handoffs written right before navigation are not missed.
 * Returns a cleanup function (no-op on active documents).
 */
export function onPrerenderActivate(callback: () => void): () => void {
  if (!isPrerenderingDocument()) return () => {};
  document.addEventListener("prerenderingchange", callback, { once: true });
  return () => {
    document.removeEventListener("prerenderingchange", callback);
  };
}

type PageLoadSlot<T> = {
  write: (value: T) => void;
  read: () => T | null;
  resetCache: () => void;
};

function createPageLoadSlot<T>(
  key: string,
  parse: (raw: string | null) => T | null,
): PageLoadSlot<T> {
  let pageLoadValue: T | null | undefined;

  const readAndClear = (): string | null => {
    try {
      const value = window.sessionStorage.getItem(key);
      window.sessionStorage.removeItem(key);
      return value;
    } catch {
      return null;
    }
  };

  return {
    write(value: T) {
      pageLoadValue = undefined;
      if (typeof window === "undefined") return;
      try {
        window.sessionStorage.setItem(key, JSON.stringify(value));
      } catch {
        // Storage unavailable (private browsing / blocked). Navigation still succeeds.
      }
    },
    read(): T | null {
      if (typeof window === "undefined" || isPrerenderingDocument()) return null;
      if (pageLoadValue !== undefined) return pageLoadValue;
      pageLoadValue = parse(readAndClear());
      return pageLoadValue;
    },
    resetCache() {
      pageLoadValue = undefined;
    },
  };
}

function locationSearchParams(): URLSearchParams | null {
  if (typeof window === "undefined") return null;
  return new URLSearchParams(window.location.search);
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

// ---------------------------------------------------------------------------
// Quote Prefill Handoff
// ---------------------------------------------------------------------------

function normalizeQuotePrefill(
  rawProduct: unknown,
  rawDimensions: unknown,
): QuoteHandoff | null {
  if (typeof rawProduct !== "string" || typeof rawDimensions !== "string") {
    return null;
  }
  const product = isQuoteProduct(rawProduct) ? rawProduct : "";
  const dimensions = rawDimensions
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim()
    .slice(0, MAX_QUOTE_DIMENSIONS_LENGTH);
  if (!product && !dimensions) return null;
  return { product, dimensions };
}

function parseQuoteHandoff(raw: string | null): QuoteHandoff | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return null;
    }
    const { product, dimensions } = parsed as Record<string, unknown>;
    return normalizeQuotePrefill(product, dimensions);
  } catch {
    return null;
  }
}

const quoteSlot = createPageLoadSlot<QuoteHandoff>(
  QUOTE_HANDOFF_KEY,
  parseQuoteHandoff,
);

/** Store a quote row prefill for the next page load. */
export function writeQuoteHandoff(handoff: QuoteHandoff): void {
  quoteSlot.write(handoff);
}

/**
 * Read the pending quote prefill from sessionStorage, falling back to legacy
 * `?product=&dimensions=` query params when no stored handoff is present.
 * Validates the product name and sanitizes dimensions.
 */
export function takeQuoteHandoff(): QuoteHandoff | null {
  if (isPrerenderingDocument()) return null;
  const stored = quoteSlot.read();
  if (stored) return stored;

  const params = locationSearchParams();
  if (!params) return null;
  return normalizeQuotePrefill(
    params.get("product") ?? "",
    params.get("dimensions") ?? "",
  );
}

/** Drop the cached quote handoff read so tests can exercise fresh page loads. */
export function resetQuoteHandoffCache(): void {
  quoteSlot.resetCache();
}

// ---------------------------------------------------------------------------
// Catalog Filter Handoff
// ---------------------------------------------------------------------------

function parseFilterHandoff(raw: string | null): CatalogFilterHandoff | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return null;
    }
    const { groupId, categoryId, factory, size } = parsed as Record<
      string,
      unknown
    >;
    if (typeof groupId !== "string" || typeof categoryId !== "string") {
      return null;
    }
    const nextFactory = nonEmptyString(factory);
    const nextSize = nonEmptyString(size);
    if (!nextFactory && !nextSize) return null;

    return {
      groupId: groupId as ProductGroupId,
      categoryId,
      ...(nextFactory ? { factory: nextFactory } : {}),
      ...(nextSize ? { size: nextSize } : {}),
    };
  } catch {
    return null;
  }
}

const catalogFilterSlot = createPageLoadSlot<CatalogFilterHandoff>(
  CATALOG_FILTER_HANDOFF_KEY,
  parseFilterHandoff,
);

/** Store a catalog factory or size filter selection for the next page load. */
export function writeCatalogFilterHandoff(
  handoff: CatalogFilterHandoff,
): void {
  catalogFilterSlot.write(handoff);
}

/**
 * Read the pending catalog filter selection from sessionStorage (when it
 * matches the active group and category), falling back to legacy
 * `?factory=&size=` query params when no matching stored handoff is present.
 */
export function takeCatalogFilterHandoff(
  groupId?: ProductGroupId,
  categoryId?: string,
): CatalogFilterSelection | null {
  if (isPrerenderingDocument()) return null;
  if (groupId) {
    const stored = catalogFilterSlot.read();
    if (
      stored &&
      stored.groupId === groupId &&
      (!categoryId || stored.categoryId === categoryId)
    ) {
      return {
        ...(stored.factory ? { factory: stored.factory } : {}),
        ...(stored.size ? { size: stored.size } : {}),
      };
    }
  }

  const params = locationSearchParams();
  if (!params) return null;
  const factory = nonEmptyString(params.get("factory"));
  const size = nonEmptyString(params.get("size"));
  if (!factory && !size) return null;

  return {
    ...(factory ? { factory } : {}),
    ...(size ? { size } : {}),
  };
}

/** Drop the cached filter handoff read so tests can exercise fresh page loads. */
export function resetCatalogFilterHandoffCache(): void {
  catalogFilterSlot.resetCache();
}
