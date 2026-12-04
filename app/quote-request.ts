/**
 * Deep Quote Request module: owns quote product rules, catalog snapshot
 * ingestion, item-patch reconciliation, pricing and line-hint derivation,
 * unified field and request validation, daily pre-invoice numbering, and
 * WhatsApp/text + printable pre-invoice serialization behind one seam.
 */
import { calculateRebarWeight } from "./catalog-behavior.mjs";
import {
  categoryCrediblePricedRows,
  isPricedRow,
} from "./catalog-pricing.mjs";
import { localizeCatalogValue } from "./catalog-presentation";
import type {
  CatalogCategory,
  CatalogRow,
  CatalogSnapshot,
  GroupCatalog,
} from "./catalog-types";
import type { ProductGroupId } from "./category-meta";
import {
  normalizePhone,
  validateFullName,
  validatePhone,
} from "./form-validation";
import {
  formatPersianNumber,
  parsePersianNumber,
  toAsciiDigits,
  toPersianDigits,
} from "./persian-numbers.mjs";

// ---------------------------------------------------------------------------
// Public domain metadata & types
// ---------------------------------------------------------------------------

export const quoteDisclaimer =
  "ثبت این درخواست به معنی ثبت سفارش، انعقاد قرارداد، تضمین موجودی یا قطعی‌شدن قیمت نیست. قیمت و شرایط نهایی پس از بررسی واحد فروش در پیش‌فاکتور دارای مدت اعتبار اعلام می‌شود.";

export const quoteUnits = ["تن", "کیلوگرم", "شاخه", "عدد"] as const;
export type QuoteUnit = (typeof quoteUnits)[number];

export function isQuoteUnit(value: unknown): value is QuoteUnit {
  return (
    typeof value === "string" &&
    (quoteUnits as readonly string[]).includes(value)
  );
}

/** How a branch count converts to kilograms. */
type BranchWeightFormula = "rebar-12m";

type QuoteProductCatalog = {
  group: ProductGroupId;
  /** The category whose credible per-kg rows price the estimate; defaults to the group's initial category. */
  categoryId?: string;
  /** Real rows a visitor may pick by name and price by the piece. */
  pieceSources?: readonly { categoryId: string; unit: string }[];
  branchWeight?: BranchWeightFormula;
};

type QuoteProductDefinition = {
  name: string;
  /** Absent for a product the catalog does not price. */
  catalog?: QuoteProductCatalog;
};

const quoteProducts = [
  {
    name: "میلگرد",
    catalog: { group: "rebar", categoryId: "ribbed", branchWeight: "rebar-12m" },
  },
  {
    name: "تیرآهن",
    catalog: {
      group: "beam",
      categoryId: "beam",
      pieceSources: [{ categoryId: "beam", unit: "شاخه" }],
    },
  },
  { name: "هاش", catalog: { group: "beam", categoryId: "hash" } },
  { name: "ورق فولادی", catalog: { group: "sheet" } },
  { name: "پروفیل و قوطی", catalog: { group: "profile" } },
  {
    name: "لوله فولادی",
    catalog: {
      group: "pipe",
      pieceSources: [
        { categoryId: "api-pipe", unit: "شاخه" },
        { categoryId: "gas-pipe", unit: "شاخه" },
        { categoryId: "seamless-pipe", unit: "شاخه" },
      ],
    },
  },
  { name: "نبشی", catalog: { group: "angle" } },
  { name: "ناودانی", catalog: { group: "channel" } },
  {
    name: "مفتول و سیم",
    catalog: {
      group: "wire",
      pieceSources: [
        { categoryId: "rib-lath", unit: "برگ" },
        { categoryId: "chicken-mesh", unit: "طاقه‌ای" },
        { categoryId: "chain-link-mesh", unit: "مترمربع" },
      ],
    },
  },
  { name: "سایر محصولات فولادی" },
] as const satisfies readonly QuoteProductDefinition[];

export type QuoteProductName = (typeof quoteProducts)[number]["name"];

/** Every product, in the order the quote form lists them. */
export const quoteProductNames: readonly QuoteProductName[] = quoteProducts.map(
  (product) => product.name,
);

export function isQuoteProduct(value: unknown): value is QuoteProductName {
  return (
    typeof value === "string" &&
    (quoteProductNames as readonly string[]).includes(value)
  );
}

const productDefinitions: readonly (QuoteProductDefinition & {
  name: QuoteProductName;
})[] = quoteProducts;

function definitionOf(product: QuoteProductName): QuoteProductDefinition {
  return productDefinitions.find((entry) => entry.name === product)!;
}

function quoteProductSupportsPieceUnits(
  product: QuoteProductName | "",
): boolean {
  if (!product) return true;
  const catalog = definitionOf(product).catalog;
  return (
    !catalog || Boolean(catalog.pieceSources?.length || catalog.branchWeight)
  );
}

/**
 * The product a price row in this catalog category hands to the quote form: a
 * product priced from exactly this category if there is one (beam/hash ->
 * هاش), otherwise the group's first product (rebar/simple -> میلگرد).
 */
export function quoteProductForCategory(
  groupId: ProductGroupId,
  categoryId: string,
): QuoteProductName | undefined {
  const inGroup = productDefinitions.filter(
    (entry) => entry.catalog?.group === groupId,
  );
  return (
    inGroup.find((entry) => entry.catalog?.categoryId === categoryId) ??
    inGroup[0]
  )?.name;
}

/** One piece unit option resolved from catalog prices. */
export type QuotePieceOptionChoice = {
  key: string;
  label: string;
  unit: string;
  priceToman: number;
  priceFetchedAt: string;
};

/** Raw input for one quote line item from the client form. */
export type RawQuoteItem = {
  id: number;
  product: QuoteProductName | "";
  categoryId?: string;
  catalogRowId?: number;
  quantity: string;
  unit: QuoteUnit;
  dimensions: string;
  rebarDiameterMm: string;
  pieceOptionKey: string;
};

/** Raw contact info submitted from the client form. */
export type RawQuoteContact = {
  fullName: string;
  phone: string;
  destination: string;
  notes: string;
};

/** Full raw form input structure. */
export type RawQuoteRequest = {
  contact: RawQuoteContact;
  items: RawQuoteItem[];
  acceptDisclaimer: boolean;
};

export type QuotePricingStatus = "loading" | "error" | "ready";

/**
 * What a line shows in its estimate column, and the one-line nudge under it
 * when the visitor still owes a field before it can be priced.
 */
export type QuoteLineEstimate =
  | { kind: "loading" }
  | { kind: "sales" }
  | { kind: "none"; hint?: string }
  | { kind: "priced"; total: number; rate?: string };

/** Presentation-ready item estimate consumed by the quote form. */
export type QuoteItemEstimate = {
  id: number;
  product: QuoteProductName | "";
  quantity: string;
  quantityNumeric: number | null;
  unit: QuoteUnit;
  effectiveUnit: string;
  dimensions: string;
  rebarDiameterMm: string;
  rebarDiameterNumeric: number | null;
  pieceOptionKey: string;
  pieceOption?: QuotePieceOptionChoice;
  approximateTotalToman: number | null;
  approximateTotalRial: number | null;
  unitPriceRial: number | null;
  weightInKg: number | null;
  requiresRebarDiameter: boolean;
  pieceOptions: QuotePieceOptionChoice[];
  availableUnits: QuoteUnit[];
  isPieceUnit: boolean;
  unitPriceTomanPerKg: number | null;
  priceFetchedAt: string | null;
  estimate: QuoteLineEstimate;
};

/** Aggregated pricing totals across all items. */
export type QuoteTotals = {
  totalToman: number;
  totalRial: number;
  pricedItemCount: number;
  totalItemCount: number;
  hasAnyPriced: boolean;
};

/** Validation results. */
export type QuoteValidationResult = {
  isValid: boolean;
  errors: Record<string, string>;
};

export type QuoteFieldValidationOptions = {
  product?: QuoteProductName | "";
  unit?: string;
  itemIndex?: number;
};

/** Final printable line item structure in GeneratedQuote. */
export type GeneratedQuoteItem = {
  product: QuoteProductName;
  quantity: string;
  unit: string;
  dimensions: string;
  unitPriceRial: number | null;
  totalRial: number | null;
  priceFetchedAt: string | null;
};

/** Final printable invoice document model. */
export type GeneratedQuote = {
  date: string;
  /**
   * «شماره پیش‌فاکتور», `YYYYMMDD-NNN` in Persian digits -- assigned on valid
   * request evaluation via the configured storage adapter, empty otherwise.
   */
  number: string;
  fullName: string;
  phone: string;
  destination: string;
  notes: string;
  items: GeneratedQuoteItem[];
  /** Sum of the priced rows («جمع کل»), before VAT. */
  totalRial: number;
  /** How many rows `totalRial` covers; the rest await the sales desk. */
  pricedItemCount: number;
  /** The price snapshot's VAT rate (0.1 = 10%), or null when it is unknown. */
  taxRate: number | null;
  /** «مالیات و عوارض»: `totalRial` at `taxRate`, rounded half-up to the rial. */
  taxRial: number;
  /** «مبلغ قابل پرداخت»: `totalRial` plus `taxRial`. */
  payableRial: number;
};

/** Complete evaluation output for a quote request. */
export type QuoteEvaluationResult = {
  input: {
    contact: RawQuoteContact;
    items: RawQuoteItem[];
    acceptDisclaimer: boolean;
  };
  validation: QuoteValidationResult;
  items: QuoteItemEstimate[];
  totals: QuoteTotals;
  message: string;
  document: GeneratedQuote;
};

/** Minimal storage contract for daily pre-invoice numbering. */
export type QuoteNumberStorage = Pick<Storage, "getItem" | "setItem">;

export type QuoteRequestSource =
  | CatalogSnapshot
  | GroupCatalog[]
  | null
  | undefined;

export type QuoteRequestOptions = {
  /** Storage backing the daily pre-invoice counter (defaults to browser localStorage). */
  storage?: QuoteNumberStorage;
  /** Clock used for document issue date and daily counter grouping. */
  now?: () => Date;
};

/** The single seam exposed to the quote form and tests. */
export type QuoteRequest = {
  /** Evaluate items into the presentation-ready shape and line hints the form renders. */
  estimateItems: (
    items: (Partial<RawQuoteItem> | null | undefined)[],
    status?: QuotePricingStatus,
  ) => {
    items: QuoteItemEstimate[];
    totals: QuoteTotals;
  };

  /**
   * Apply one edit to a raw item, reconciling every field that product or unit
   * changes couple together (clearing diameter/piece option, falling back from
   * unsupported piece units).
   */
  patchItem: (item: RawQuoteItem, patch: Partial<RawQuoteItem>) => RawQuoteItem;

  /** Validate one contact, consent, or item field using the same rules as full submit. */
  validateField: (
    field: string,
    value: unknown,
    options?: QuoteFieldValidationOptions,
  ) => string;

  /** Validate, price, number (when valid), and serialize a complete quote request. */
  evaluateRequest: (request: RawQuoteRequest) => QuoteEvaluationResult;
};

// ---------------------------------------------------------------------------
// Private snapshot ingestion
// ---------------------------------------------------------------------------

type ProductPricingBaseline = {
  unitPriceTomanPerKg: number | null;
  priceFetchedAt: string;
  pieceOptions: QuotePieceOptionChoice[];
  rowsById: ReadonlyMap<number, CatalogRow>;
  branchWeight?: BranchWeightFormula;
};

type QuotePricingBaselines = Partial<
  Record<QuoteProductName, Map<string, ProductPricingBaseline>>
>;

const averageToman = (prices: number[]) =>
  Math.round(prices.reduce((sum, price) => sum + price, 0) / prices.length);

/**
 * Credible per-kg prices — the exact same rows the catalog page averages into
 * its Displayed price summary, so pre-invoices and category pages stay aligned.
 */
function extractKilogramPrices(category: CatalogCategory): number[] {
  return categoryCrediblePricedRows(category)
    .filter((row) => row.unit === "کیلوگرم")
    .map((row) => row.price);
}

function extractPieceOptions(
  category: CatalogCategory | undefined,
  unit: string,
  catalogFetchedAt: string,
): QuotePieceOptionChoice[] {
  if (!category) return [];

  // Every priced row of this unit, matching what the catalog table displays.
  return category.factories
    .flatMap((factory) => factory.rows)
    .filter(
      (row): row is CatalogRow & { price: number } =>
        row.unit === unit && isPricedRow(row),
    )
    .map((row) => ({
      key: `${category.id}:${row.id}`,
      label: localizeCatalogValue(row.title),
      unit,
      priceToman: row.price,
      priceFetchedAt: category.fetchedAt ?? catalogFetchedAt,
    }));
}

function normalizeToGroupCatalogs(source: QuoteRequestSource): GroupCatalog[] {
  if (!source) return [];
  if (Array.isArray(source)) return source;
  if ("catalogs" in source && Array.isArray(source.catalogs)) {
    return source.catalogs;
  }
  return [];
}

function resolveTaxRate(source: QuoteRequestSource): number | null {
  if (!source) return null;
  if (Array.isArray(source)) {
    const rate = source[0]?.taxRate;
    return typeof rate === "number" ? rate : null;
  }
  const rate = source.taxRate ?? source.catalogs?.[0]?.taxRate;
  return typeof rate === "number" ? rate : null;
}

function extractPricingBaselines(
  source: QuoteRequestSource,
): QuotePricingBaselines {
  const catalogsList = normalizeToGroupCatalogs(source);
  const catalogs = new Map(
    catalogsList.map((catalog) => [catalog.id, catalog]),
  );
  const baselines: QuotePricingBaselines = {};

  for (const product of quoteProductNames) {
    const src = definitionOf(product).catalog;
    if (!src) continue;
    const catalog = catalogs.get(src.group);
    if (!catalog) continue;

    const catalogFetchedAt = Array.isArray(source)
      ? catalog.fetchedAt
      : source?.fetchedAt ?? catalog.fetchedAt;
    const categoryOf = (id: string) =>
      catalog.categories.find((category) => category.id === id);

    const defaultCategoryId = src.categoryId ?? catalog.initialCategoryId;
    const byCategory = new Map<string, ProductPricingBaseline>();
    baselines[product] = byCategory;
    const pieceOptions = (src.pieceSources ?? []).flatMap(({ categoryId, unit }) =>
      extractPieceOptions(categoryOf(categoryId), unit, catalogFetchedAt),
    );

    for (const category of catalog.categories) {
      const prices = extractKilogramPrices(category);
      const isDefault = category.id === defaultCategoryId;
      const baseline: ProductPricingBaseline = {
        unitPriceTomanPerKg: prices.length ? averageToman(prices) : null,
        priceFetchedAt: category.fetchedAt ?? catalogFetchedAt,
        pieceOptions: pieceOptions.filter(({ key }) => key.startsWith(`${category.id}:`)),
        rowsById: new Map(category.factories.flatMap((factory) =>
          factory.rows.map((row) => [row.id, row] as const),
        )),
        branchWeight: isDefault && prices.length ? src.branchWeight : undefined,
      };
      byCategory.set(category.id, baseline);
      if (isDefault && prices.length) {
        byCategory.set("", { ...baseline, pieceOptions });
      }
    }
  }

  return baselines;
}

// ---------------------------------------------------------------------------
// Private calculation & line-hint derivation
// ---------------------------------------------------------------------------

/* Currency representation: rial per toman is a representation change, not VAT. */
const RIAL_PER_TOMAN = 10;
const REBAR_STANDARD_BRANCH_LENGTH_M = 12;
const MAX_SAFE_TOMAN = Math.floor(Number.MAX_SAFE_INTEGER / RIAL_PER_TOMAN);

const MAX_QUOTE_QUANTITY_BY_UNIT: Record<QuoteUnit, number> = {
  تن: 1_000_000,
  کیلوگرم: 1_000_000_000,
  شاخه: 1_000_000,
  عدد: 1_000_000,
};

function maxQuantityForUnit(unit: string): number {
  return isQuoteUnit(unit) ? MAX_QUOTE_QUANTITY_BY_UNIT[unit] : 1_000_000;
}

function isSafeNonNegativeInteger(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}

function isSafeToman(value: number): boolean {
  return isSafeNonNegativeInteger(value) && value <= MAX_SAFE_TOMAN;
}

const tomanToRial = (toman: number): number => toman * RIAL_PER_TOMAN;

const formatToman = (value: number): string =>
  `${formatPersianNumber(value)} تومان`;

const isPieceUnit = (unit: string): boolean =>
  unit === "شاخه" || unit === "عدد";

const itemIndexLabel = (index: number): string =>
  formatPersianNumber(index + 1);

function resolvePieceOption(
  pieceOptionKey: string,
  baseline: ProductPricingBaseline | undefined,
): QuotePieceOptionChoice | undefined {
  if (!pieceOptionKey || !baseline?.pieceOptions?.length) return undefined;
  return baseline.pieceOptions.find((option) => option.key === pieceOptionKey);
}

function deriveLineEstimate(
  priced: Omit<QuoteItemEstimate, "estimate">,
  pricingStatus: QuotePricingStatus,
  needsSales: boolean,
): QuoteLineEstimate {
  const { product, quantity, unit, approximateTotalToman, pieceOption } = priced;
  const byPiece = priced.isPieceUnit;

  if (pricingStatus === "loading") return { kind: "loading" };
  if (pricingStatus === "error" || !product) return { kind: "none" };
  if (needsSales) return { kind: "sales" };
  if (byPiece && priced.requiresRebarDiameter && !priced.rebarDiameterMm) {
    return {
      kind: "none",
      hint: `برای محاسبه قیمت بر اساس ${unit}، قطر میلگرد را وارد کنید.`,
    };
  }
  // `pieceOption` is resolved *from* `pieceOptionKey`, so the list is what says
  // whether a pick is still owed -- testing `pieceOption` never fires.
  if (byPiece && priced.pieceOptions.length > 0 && !priced.pieceOptionKey) {
    return {
      kind: "none",
      hint: "برای محاسبه قیمت، آیتم دقیق را از فهرست قیمت سایت انتخاب کنید.",
    };
  }
  if (!quantity.trim()) return { kind: "none" };
  if (approximateTotalToman === null) {
    const maxQuantity = maxQuantityForUnit(unit);
    if (
      priced.quantityNumeric !== null &&
      priced.quantityNumeric > maxQuantity
    ) {
      return {
        kind: "none",
        hint: `مقدار واردشده نمی‌تواند بیشتر از ${formatPersianNumber(maxQuantity)} ${unit} باشد.`,
      };
    }
    return {
      kind: "none",
      hint: "برای مشاهده برآورد، مقدار معتبر بزرگ‌تر از صفر وارد کنید.",
    };
  }

  const rate = pieceOption
    ? `هر ${pieceOption.unit} ${formatToman(pieceOption.priceToman)}`
    : priced.unitPriceTomanPerKg
      ? `هر کیلوگرم ${formatToman(priced.unitPriceTomanPerKg)}`
      : undefined;
  return { kind: "priced", total: approximateTotalToman, rate };
}

function evaluateItemEstimate(
  raw: Partial<RawQuoteItem> | null | undefined,
  baselines: QuotePricingBaselines,
  pricingStatus: QuotePricingStatus,
): QuoteItemEstimate {
  const id = raw?.id ?? 1;
  const product: QuoteProductName | "" = raw?.product ?? "";
  const rawQuantity = String(raw?.quantity ?? "").trim();
  const rawDiameter = String(raw?.rebarDiameterMm ?? "").trim();
  const pieceOptionKey = String(raw?.pieceOptionKey ?? "").trim();
  const dimensions = String(raw?.dimensions ?? "").trim();

  const quantityNumeric = parsePersianNumber(rawQuantity);
  const rebarDiameterNumeric = parsePersianNumber(rawDiameter);

  const rawUnit = raw?.unit ?? "تن";
  const unit: QuoteUnit =
    rawUnit === "کیلوگرم" || rawUnit === "شاخه" || rawUnit === "عدد"
      ? rawUnit
      : "تن";

  const baseline = product ? baselines[product]?.get(raw?.categoryId ?? "") : undefined;
  const byPiece = isPieceUnit(unit);
  const catalogRowId = raw?.catalogRowId;
  const hasCatalogRow = catalogRowId !== undefined;
  const row = hasCatalogRow ? baseline?.rowsById.get(catalogRowId) : undefined;
  const rowPrice = row && isPricedRow(row) ? row.price : null;
  const pieceOptions = hasCatalogRow ? [] : baseline?.pieceOptions ?? [];
  let pieceOption: QuotePieceOptionChoice | undefined;
  if (byPiece && !hasCatalogRow) {
    pieceOption = resolvePieceOption(pieceOptionKey, baseline);
  } else if (baseline && row && rowPrice !== null &&
    row.unit !== "کیلوگرم" && row.unit !== "تن" &&
    unit === (row.unit === "شاخه" ? "شاخه" : "عدد")) {
    pieceOption = {
      key: `${raw?.categoryId}:${row.id}`,
      label: localizeCatalogValue(row.title),
      unit: row.unit,
      priceToman: rowPrice,
      priceFetchedAt: baseline.priceFetchedAt,
    };
  }
  const kgPrice = hasCatalogRow
    ? row?.unit === "کیلوگرم" ? rowPrice : null
    : baseline?.unitPriceTomanPerKg ?? null;
  const branchWeight = kgPrice !== null ? baseline?.branchWeight : undefined;
  const needsSales = (hasCatalogRow || Boolean(raw?.categoryId)) && (byPiece
    ? !branchWeight && !pieceOption && !pieceOptions.length
    : kgPrice === null);
  const effectiveUnit = pieceOption?.unit ?? unit;

  let approximateTotalToman: number | null = null;
  let weightInKg: number | null = null;

  if (
    baseline &&
    quantityNumeric !== null &&
    quantityNumeric > 0 &&
    (!byPiece || Number.isInteger(quantityNumeric)) &&
    quantityNumeric <= maxQuantityForUnit(unit)
  ) {
    if (pieceOption) {
      const candidateToman = Math.round(pieceOption.priceToman) * quantityNumeric;
      if (isSafeToman(candidateToman)) {
        approximateTotalToman = candidateToman;
      }
    } else if (!byPiece && kgPrice !== null) {
      const candidateWeight =
        unit === "تن" ? quantityNumeric * 1_000 : quantityNumeric;
      if (Number.isFinite(candidateWeight) && candidateWeight > 0) {
        const candidateToman = Math.round(
          kgPrice * candidateWeight,
        );
        if (isSafeToman(candidateToman)) {
          weightInKg = candidateWeight;
          approximateTotalToman = candidateToman;
        }
      }
    } else if (
      byPiece &&
      kgPrice !== null &&
      branchWeight === "rebar-12m" &&
      rebarDiameterNumeric !== null &&
      rebarDiameterNumeric > 0
    ) {
      const singleBranchWeight = calculateRebarWeight(
        rebarDiameterNumeric,
        REBAR_STANDARD_BRANCH_LENGTH_M,
        1,
      );
      if (singleBranchWeight) {
        const candidateToman = Math.round(kgPrice * singleBranchWeight) * quantityNumeric;
        if (isSafeToman(candidateToman)) {
          weightInKg = singleBranchWeight * quantityNumeric;
          approximateTotalToman = candidateToman;
        }
      }
    }
  }

  const approximateTotalRial =
    approximateTotalToman === null ? null : tomanToRial(approximateTotalToman);

  const rawUnitPriceRial =
    approximateTotalRial === null || !quantityNumeric
      ? null
      : Math.round(approximateTotalRial / quantityNumeric);
  const unitPriceRial =
    rawUnitPriceRial !== null && isSafeNonNegativeInteger(rawUnitPriceRial)
      ? rawUnitPriceRial
      : null;

  const rawUnitPriceTomanPerKg =
    weightInKg && approximateTotalToman !== null
      ? Math.round(approximateTotalToman / weightInKg)
      : null;
  const unitPriceTomanPerKg =
    rawUnitPriceTomanPerKg !== null &&
    isSafeNonNegativeInteger(rawUnitPriceTomanPerKg)
      ? rawUnitPriceTomanPerKg
      : null;

  const supportsPieceUnits = quoteProductSupportsPieceUnits(product);
  const baseEstimate: Omit<QuoteItemEstimate, "estimate"> = {
    id,
    product,
    quantity: rawQuantity,
    quantityNumeric,
    unit,
    effectiveUnit,
    dimensions,
    rebarDiameterMm: rawDiameter,
    rebarDiameterNumeric,
    pieceOptionKey,
    pieceOption,
    approximateTotalToman,
    approximateTotalRial,
    unitPriceRial,
    weightInKg,
    requiresRebarDiameter: Boolean(branchWeight),
    pieceOptions,
    availableUnits: supportsPieceUnits
      ? [...quoteUnits]
      : quoteUnits.filter((candidate) => !isPieceUnit(candidate)),
    isPieceUnit: byPiece,
    /*
     * Per-kilogram figure shown in the form's hint. Distinct from
     * `unitPriceRial`, which is per *order* unit (tonne or branch) for the
     * printed sheet's «مبلغ واحد» column.
     */
    unitPriceTomanPerKg,
    priceFetchedAt: approximateTotalToman === null
      ? null
      : pieceOption?.priceFetchedAt ?? baseline?.priceFetchedAt ?? null,
  };

  return {
    ...baseEstimate,
    estimate: deriveLineEstimate(baseEstimate, pricingStatus, needsSales),
  };
}

function aggregateQuoteTotals(items: QuoteItemEstimate[]): QuoteTotals {
  let totalToman = 0;
  let totalRial = 0;
  let pricedItemCount = 0;

  for (const item of items) {
    if (
      item.approximateTotalToman === null ||
      item.approximateTotalRial === null
    ) {
      continue;
    }
    const nextToman = totalToman + item.approximateTotalToman;
    const nextRial = totalRial + item.approximateTotalRial;
    if (!isSafeToman(nextToman) || !isSafeNonNegativeInteger(nextRial)) {
      return {
        totalToman: 0,
        totalRial: 0,
        pricedItemCount: 0,
        totalItemCount: items.length,
        hasAnyPriced: false,
      };
    }
    totalToman = nextToman;
    totalRial = nextRial;
    pricedItemCount += 1;
  }

  return {
    totalToman,
    totalRial,
    pricedItemCount,
    totalItemCount: items.length,
    hasAnyPriced: pricedItemCount > 0,
  };
}

// ---------------------------------------------------------------------------
// Private unified validation
// ---------------------------------------------------------------------------

const DISCLAIMER_ERROR =
  "برای آماده‌سازی درخواست باید متن غیرقطعی‌بودن درخواست را تأیید کنید.";

function validateDestination(value: string): string {
  return (value ?? "").trim() ? "" : "شهر مقصد را وارد کنید.";
}

function validateItemProduct(value: string, index: number): string {
  return value.trim() ? "" : `نوع کالای ${itemIndexLabel(index)} را وارد کنید.`;
}

function validateItemQuantity(
  quantityInput: string,
  unit: string,
  index: number = 0,
  product?: QuoteProductName | "",
): string {
  const label = `مقدار تقریبی کالای ${itemIndexLabel(index)}`;
  if (!quantityInput || !quantityInput.trim()) {
    return `${label} را وارد کنید.`;
  }
  const numeric = parsePersianNumber(quantityInput);
  if (numeric === null || numeric <= 0) {
    return `${label} باید عددی بزرگ‌تر از صفر باشد.`;
  }
  const maxQuantity = maxQuantityForUnit(unit);
  if (numeric > maxQuantity) {
    return `${label} نمی‌تواند بیشتر از ${formatPersianNumber(maxQuantity)} ${unit} باشد.`;
  }
  if (isPieceUnit(unit) && !Number.isInteger(numeric)) {
    return `${label} برای واحد ${unit} باید عدد صحیح باشد.`;
  }
  if (product && isPieceUnit(unit) && !quoteProductSupportsPieceUnits(product)) {
    return `واحد ${unit} برای ${product} پشتیبانی نمی‌شود؛ واحد وزنی را انتخاب کنید.`;
  }
  return "";
}

function normalizeQuoteContact(
  raw: Partial<RawQuoteContact> | null | undefined,
): RawQuoteContact {
  return {
    fullName: (raw?.fullName ?? "").trim(),
    phone: normalizePhone(raw?.phone ?? ""),
    destination: (raw?.destination ?? "").trim(),
    notes: (raw?.notes ?? "").trim(),
  };
}

function validateQuoteField(
  field: string,
  value: unknown,
  options?: QuoteFieldValidationOptions,
): string {
  const stringValue = typeof value === "string" ? value : String(value ?? "");
  const index = options?.itemIndex ?? 0;
  const unit = options?.unit ?? "تن";

  if (field === "fullName") {
    return validateFullName(stringValue);
  }
  if (field === "phone") {
    return validatePhone(stringValue);
  }
  if (field === "destination") {
    return validateDestination(stringValue);
  }
  if (field === "acceptDisclaimer") {
    return value ? "" : DISCLAIMER_ERROR;
  }
  if (field.startsWith("itemProduct-") || field === "product") {
    return validateItemProduct(stringValue, index);
  }
  if (field.startsWith("itemQuantity-") || field === "quantity") {
    return validateItemQuantity(stringValue, unit, index, options?.product);
  }
  return "";
}

function validateQuoteRequestInput(
  input: RawQuoteRequest,
): QuoteValidationResult {
  const errors: Record<string, string> = {};

  const nameError = validateFullName(input.contact?.fullName ?? "");
  if (nameError) errors.fullName = nameError;

  const phoneError = validatePhone(input.contact?.phone ?? "");
  if (phoneError) errors.phone = phoneError;

  const destinationError = validateDestination(input.contact?.destination ?? "");
  if (destinationError) errors.destination = destinationError;

  if (!input.acceptDisclaimer) {
    errors.acceptDisclaimer = DISCLAIMER_ERROR;
  }

  for (const [index, item] of (input.items ?? []).entries()) {
    const productError = validateItemProduct(item.product ?? "", index);
    if (productError) {
      errors[`itemProduct-${item.id}`] = productError;
    }
    const quantityError = validateItemQuantity(
      item.quantity ?? "",
      item.unit ?? "تن",
      index,
      item.product,
    );
    if (quantityError) {
      errors[`itemQuantity-${item.id}`] = quantityError;
    }
  }

  return {
    isValid: Object.keys(errors).length === 0,
    errors,
  };
}

// ---------------------------------------------------------------------------
// Private numbering & serialization
// ---------------------------------------------------------------------------

/*
 * «شماره پیش‌فاکتور» in the standalone invoice app's format: the issue date's
 * eight digits, a dash, and that day's sequence padded to three
 * (۱۴۰۵۰۸۱۲-۰۰۱). Persisted per-browser via the storage adapter.
 */
const QUOTE_NUMBER_STORAGE_KEY = "fouladbonyan.quoteNumber.v1";

type CounterRecord = { day: string; n: number };

const browserLocalStorageAdapter: QuoteNumberStorage = {
  getItem(key) {
    if (typeof window === "undefined") return null;
    try {
      return window.localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  setItem(key, value) {
    if (typeof window === "undefined") return;
    try {
      window.localStorage.setItem(key, value);
    } catch {
      // Private mode or unavailable storage: the number is still valid, it just won't advance.
    }
  },
};

function readCounter(storage: QuoteNumberStorage): CounterRecord | null {
  try {
    const parsed: unknown = JSON.parse(
      storage.getItem(QUOTE_NUMBER_STORAGE_KEY) ?? "null",
    );
    if (
      parsed &&
      typeof parsed === "object" &&
      typeof (parsed as CounterRecord).day === "string" &&
      typeof (parsed as CounterRecord).n === "number"
    ) {
      return parsed as CounterRecord;
    }
  } catch {
    // Unavailable or corrupt storage just restarts the day's sequence.
  }
  return null;
}

function takeQuoteNumber(date: string, storage: QuoteNumberStorage): string {
  const day = toAsciiDigits(date).replace(/\D/g, "");
  if (day.length !== 8) return "";
  const previous = readCounter(storage);
  const n = previous?.day === day ? previous.n + 1 : 1;
  try {
    storage.setItem(QUOTE_NUMBER_STORAGE_KEY, JSON.stringify({ day, n }));
  } catch {
    // Private mode: the number is still valid, it just won't advance.
  }
  return toPersianDigits(`${day}-${String(n).padStart(3, "0")}`);
}

// Pinned to Tehran like every other formatter on the site: the date on a quote
// is the seller's business date, not the reader's.
const persianDateFormatter = new Intl.DateTimeFormat("fa-IR-u-ca-persian", {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  timeZone: "Asia/Tehran",
});

export const formatQuoteDate = (date: Date) => persianDateFormatter.format(date);

function priceLineDescription(priced: QuoteItemEstimate): string {
  const { approximateTotalToman, pieceOption, weightInKg } = priced;
  if (approximateTotalToman === null) {
    return " | قیمت تقریبی: نیازمند بررسی واحد فروش";
  }
  if (pieceOption) {
    return ` | قیمت تقریبی: ${formatToman(approximateTotalToman)} (بر اساس قیمت واقعی سایت برای این آیتم: ${formatToman(pieceOption.priceToman)} برای هر ${pieceOption.unit})`;
  }
  const kgPrice =
    weightInKg && weightInKg > 0
      ? Math.round(approximateTotalToman / weightInKg)
      : null;
  if (kgPrice !== null) {
    return ` | قیمت تقریبی: ${formatToman(approximateTotalToman)} (مبنای محاسبه: ${formatToman(kgPrice)} برای هر کیلوگرم)`;
  }
  return ` | قیمت تقریبی: ${formatToman(approximateTotalToman)}`;
}

function buildQuoteMessage(
  contact: RawQuoteContact,
  items: QuoteItemEstimate[],
  totals: QuoteTotals,
): string {
  return [
    "درخواست پیش‌فاکتور غیرقطعی",
    `نام: ${contact.fullName.trim()}`,
    `شماره تماس: ${contact.phone.trim()}`,
    "",
    `کالاهای درخواست (${formatPersianNumber(items.length)} کالا):`,
    ...items.map((priced, index) => {
      const date = priced.priceFetchedAt
        ? ` | تاریخ دریافت قیمت ${formatQuoteDate(new Date(priced.priceFetchedAt))}`
        : "";
      return `${formatPersianNumber(index + 1)}) ${priced.product.trim()} | ${priced.quantity.trim()} ${priced.effectiveUnit} | ابعاد/استاندارد: ${priced.dimensions.trim() || "اعلام نشده"}${priceLineDescription(priced)}${date}`;
    }),
    "",
    `جمع تقریبی: ${
      totals.hasAnyPriced ? formatToman(totals.totalToman) : "محاسبه نشده"
    }`,
    "قیمت‌های تقریبی بالا صرفاً اطلاع‌رسانی هستند و ممکن است همه کالاها را پوشش ندهند.",
    "",
    `شهر مقصد: ${contact.destination.trim()}`,
    `توضیحات: ${contact.notes.trim() || "ندارد"}`,
    "",
    quoteDisclaimer,
  ].join("\n");
}

/**
 * VAT on a rial amount, rounded half-up to the rial -- the standalone invoice
 * app's rule. Basis points in BigInt avoid floating-point error on large totals.
 * Returns null when the input or computed VAT exceeds safe integer bounds.
 */
function quoteTaxRial(
  totalRial: number,
  taxRate: number | null,
): number | null {
  if (taxRate === null || !Number.isFinite(taxRate) || taxRate <= 0) return 0;
  if (!Number.isFinite(totalRial) || totalRial <= 0) return 0;
  const roundedTotal = Math.round(totalRial);
  const basisPoints = Math.round(taxRate * 10_000);
  if (
    !Number.isSafeInteger(roundedTotal) ||
    !Number.isSafeInteger(basisPoints)
  ) {
    return null;
  }
  if (roundedTotal <= 0 || basisPoints <= 0) return 0;
  const product = BigInt(roundedTotal) * BigInt(basisPoints);
  const tax = Number((product + 5_000n) / 10_000n);
  return isSafeNonNegativeInteger(tax) ? tax : null;
}

function buildQuoteDocument(
  contact: RawQuoteContact,
  items: QuoteItemEstimate[],
  totals: QuoteTotals,
  taxRate: number | null,
  date: string,
  number: string,
): GeneratedQuote {
  const taxRial = quoteTaxRial(totals.totalRial, taxRate);
  const payableCandidate =
    taxRial === null ? Number.NaN : totals.totalRial + taxRial;
  const hasSafePayable =
    totals.hasAnyPriced &&
    taxRial !== null &&
    isSafeNonNegativeInteger(totals.totalRial) &&
    isSafeNonNegativeInteger(payableCandidate);

  return {
    date,
    number,
    fullName: contact.fullName.trim(),
    phone: contact.phone.trim(),
    destination: contact.destination.trim(),
    notes: contact.notes.trim(),
    items: items.map((priced) => ({
      product: priced.product as QuoteProductName,
      quantity: priced.quantity,
      unit: priced.effectiveUnit,
      dimensions: priced.dimensions,
      unitPriceRial: priced.unitPriceRial,
      totalRial: priced.approximateTotalRial,
      priceFetchedAt: priced.priceFetchedAt,
    })),
    totalRial: hasSafePayable ? totals.totalRial : 0,
    pricedItemCount: hasSafePayable ? totals.pricedItemCount : 0,
    taxRate,
    taxRial: hasSafePayable ? taxRial : 0,
    payableRial: hasSafePayable ? payableCandidate : 0,
  };
}

// ---------------------------------------------------------------------------
// Public factory
// ---------------------------------------------------------------------------

/**
 * Construct a QuoteRequest engine directly from a catalog snapshot or group
 * catalogs. Snapshot baseline extraction, tax rate, item-edit invariants,
 * line hints, validation, numbering, and serialization all stay behind this seam.
 */
export function createQuoteRequest(
  source?: QuoteRequestSource,
  options: QuoteRequestOptions = {},
): QuoteRequest {
  const baselines = extractPricingBaselines(source);
  const taxRate = resolveTaxRate(source);
  const storage = options.storage ?? browserLocalStorageAdapter;
  const now = options.now ?? (() => new Date());

  const estimateItems = (
    items: (Partial<RawQuoteItem> | null | undefined)[],
    status: QuotePricingStatus = "ready",
  ): { items: QuoteItemEstimate[]; totals: QuoteTotals } => {
    const estimatedItems = (items ?? []).map((item) =>
      evaluateItemEstimate(item, baselines, status),
    );
    return {
      items: estimatedItems,
      totals: aggregateQuoteTotals(estimatedItems),
    };
  };

  const patchItem = (
    item: RawQuoteItem,
    patch: Partial<RawQuoteItem>,
  ): RawQuoteItem => {
    const next: RawQuoteItem = {
      ...item,
      ...patch,
      ...("product" in patch
        ? {
            rebarDiameterMm: patch.rebarDiameterMm ?? "",
            pieceOptionKey: patch.pieceOptionKey ?? "",
            ...(item.categoryId || patch.categoryId ? { categoryId: patch.categoryId } : {}),
          }
        : {}),
      ...("unit" in patch
        ? {
            pieceOptionKey: patch.pieceOptionKey ?? "",
          }
        : {}),
    };

    if (patch.catalogRowId === undefined &&
      ("product" in patch || "categoryId" in patch || "dimensions" in patch)) {
      delete next.catalogRowId;
    }

    /*
     * A product that cannot be priced by the piece drops شاخه/عدد from its
     * unit list. Carrying an unsupported piece unit across the edit would
     * leave the <select> showing a unit it no longer offered while pricing
     * and validation kept treating the item as شاخه, so the unit falls back
     * to تن together with the edit.
     */
    if (
      ("product" in patch || "unit" in patch) &&
      isPieceUnit(next.unit) &&
      !quoteProductSupportsPieceUnits(next.product)
    ) {
      return { ...next, unit: "تن" };
    }
    return next;
  };

  const evaluateRequest = (request: RawQuoteRequest): QuoteEvaluationResult => {
    const normalizedContact = normalizeQuoteContact(request.contact);
    const validation = validateQuoteRequestInput({
      contact: normalizedContact,
      items: request.items,
      acceptDisclaimer: request.acceptDisclaimer,
    });
    const { items, totals } = estimateItems(request.items);
    const message = buildQuoteMessage(normalizedContact, items, totals);
    const date = formatQuoteDate(now());
    const number = validation.isValid ? takeQuoteNumber(date, storage) : "";
    const document = buildQuoteDocument(
      normalizedContact,
      items,
      totals,
      taxRate,
      date,
      number,
    );

    return {
      input: {
        contact: normalizedContact,
        items: request.items,
        acceptDisclaimer: request.acceptDisclaimer,
      },
      validation,
      items,
      totals,
      message,
      document,
    };
  };

  return {
    estimateItems,
    patchItem,
    validateField: validateQuoteField,
    evaluateRequest,
  };
}
