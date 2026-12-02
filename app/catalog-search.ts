import {
  productGroups,
  type ProductGroup,
  type ProductGroupId,
} from "./category-meta";
import {
  createRetryableLoader,
  initialCategoryIdOf,
  loadAllGroupCatalogs,
  type GroupCatalog,
} from "./catalog-reader";
import type { CatalogViewRequest } from "./catalog-types";
import { formatPersianNumber, toAsciiDigits } from "./persian-numbers.mjs";
import { isProductGroupId } from "./site-route";

// ---------------------------------------------------------------------------
// 1. SEARCH TEXT NORMALIZATION & FILTERING
// ---------------------------------------------------------------------------

export type SearchableProductRow = {
  product: string;
  origin: string;
  unit: string;
  categoryId?: string;
  factory?: string;
  size?: string;
  searchText?: string;
  normalizedSearchText?: string;
};

export type SearchableProductGroup<
  TRow extends SearchableProductRow = SearchableProductRow,
> = {
  id: string;
  label: string;
  rows: TRow[];
};

export function normalizeSearchText(value = ""): string {
  return toAsciiDigits(value)
    .trim()
    .toLocaleLowerCase("fa")
    .replace(/ي/g, "ی")
    .replace(/ك/g, "ک")
    .replace(/\s+/g, " ");
}

/**
 * Search all product groups and retain only groups containing matching rows.
 *
 * Generic in the group, because this only ever narrows the list it is given:
 * callers get back groups of the same shape they passed in.
 */
export function filterProductGroups<TGroup extends SearchableProductGroup>(
  groups: TGroup[],
  query: string,
): TGroup[] {
  const needle = normalizeSearchText(query);
  if (!needle) return groups;

  return groups
    .map((group) => ({
      ...group,
      rows: group.rows.filter((row) =>
        (
          row.normalizedSearchText ??
          normalizeSearchText(
            `${group.label} ${row.product} ${row.origin} ${row.unit} ${row.searchText ?? ""}`,
          )
        ).includes(needle),
      ),
    }))
    .filter((group) => group.rows.length > 0);
}

// ---------------------------------------------------------------------------
// 2. SEARCH INDEXING & PROJECTION
// ---------------------------------------------------------------------------

export type CatalogSearchRow = {
  product: string;
  origin: string;
  unit: string;
  categoryId: string;
  factory: string;
  size: string;
  searchText: string;
  normalizedSearchText: string;
};

export type CatalogSearchGroup = ProductGroup & {
  rows: CatalogSearchRow[];
};

const LONG_TASK_BUDGET_MS = 50;

type GroupCatalogCategory = GroupCatalog["categories"][number];
type GroupCatalogFactory = GroupCatalogCategory["factories"][number];
type GroupCatalogRow = GroupCatalogFactory["rows"][number];

function buildCatalogSearchRow(
  groupLabel: string,
  category: GroupCatalogCategory,
  factory: GroupCatalogFactory,
  row: GroupCatalogRow,
): CatalogSearchRow {
  const product = row.title;
  const origin = row.factory || factory.name || row.delivery || "—";
  const unit = row.unit || "—";
  const searchText = [
    category.label,
    category.sourceTitle,
    row.title,
    row.size,
    row.specification,
    row.standard,
    row.grade,
    row.branchLength,
    row.form,
    row.delivery,
    row.unit,
    row.factory,
    factory.name,
    ...(row.specifications ?? []).flatMap((item) => [
      item.label,
      item.value,
    ]),
  ]
    .filter(Boolean)
    .join(" ");

  return {
    product,
    origin,
    unit,
    categoryId: category.id,
    factory: factory.name,
    size: row.size,
    searchText,
    normalizedSearchText: normalizeSearchText(
      `${groupLabel} ${product} ${origin} ${unit} ${searchText}`,
    ),
  };
}

async function yieldToMain(): Promise<void> {
  const globalScheduler = (
    globalThis as { scheduler?: { yield?: () => Promise<void> } }
  ).scheduler;
  if (globalScheduler && typeof globalScheduler.yield === "function") {
    await globalScheduler.yield();
    return;
  }
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

/**
 * Project and index searchable rows from live group catalogs.
 */
export function buildCatalogSearchGroups(
  baseGroups: readonly ProductGroup[],
  catalogs: GroupCatalog[],
): CatalogSearchGroup[] {
  const categoriesByGroup = new Map(
    catalogs.map((catalog) => [catalog.id, catalog.categories]),
  );

  return baseGroups.map((group) => ({
    ...group,
    rows: (categoriesByGroup.get(group.id) ?? []).flatMap((category) =>
      category.factories.flatMap((factory) =>
        factory.rows.map((row) =>
          buildCatalogSearchRow(group.label, category, factory, row),
        ),
      ),
    ),
  }));
}

/**
 * Project and index searchable rows from live group catalogs without blocking
 * the main thread past the 50ms long-task budget.
 */
export async function buildCatalogSearchGroupsAsync(
  baseGroups: readonly ProductGroup[],
  catalogs: GroupCatalog[],
): Promise<CatalogSearchGroup[]> {
  const categoriesByGroup = new Map(
    catalogs.map((catalog) => [catalog.id, catalog.categories]),
  );
  const result: CatalogSearchGroup[] = [];
  let deadline = performance.now() + LONG_TASK_BUDGET_MS;

  for (const group of baseGroups) {
    const rows: CatalogSearchRow[] = [];
    for (const category of categoriesByGroup.get(group.id) ?? []) {
      for (const factory of category.factories) {
        for (const row of factory.rows) {
          rows.push(buildCatalogSearchRow(group.label, category, factory, row));
          if (performance.now() >= deadline) {
            await yieldToMain();
            deadline = performance.now() + LONG_TASK_BUDGET_MS;
          }
        }
      }
    }
    result.push({ ...group, rows });
  }

  return result;
}

export const loadCatalogSearchGroups = createRetryableLoader<CatalogSearchGroup[]>(
  () =>
    loadAllGroupCatalogs().then((catalogs) =>
      buildCatalogSearchGroupsAsync(productGroups, catalogs),
    ),
);

// ---------------------------------------------------------------------------
// 3. PURE DOMAIN EVALUATION
// ---------------------------------------------------------------------------

export type SearchExecutionResult = {
  matchedGroups: ProductGroup[];
  selectedGroupId: ProductGroupId;
  suggestedViewRequest?: Omit<CatalogViewRequest, "requestId">;
  statusMessage: string;
};

/**
 * Pure evaluation of a search query against indexed product groups.
 *
 * `query` is always non-empty: submitSearch answers an empty one by returning
 * the workspace to the view its route describes, which is a different answer
 * from "everything matched" and is not this function's to give.
 */
export function evaluateCatalogSearch(
  query: string,
  groups: CatalogSearchGroup[],
): SearchExecutionResult {
  const trimmed = query.trim();
  const results = filterProductGroups(groups, trimmed);

  if (!results.length) {
    return {
      matchedGroups: [],
      selectedGroupId: productGroups[0].id,
      statusMessage: `نتیجه‌ای برای «${trimmed}» پیدا نشد.`,
    };
  }

  const totalCount = results.reduce((sum, group) => sum + group.rows.length, 0);
  const firstGroup = results[0];
  const selectedGroupId = isProductGroupId(firstGroup.id)
    ? firstGroup.id
    : productGroups[0].id;
  const firstRow = firstGroup.rows[0];

  return {
    matchedGroups: results,
    selectedGroupId,
    suggestedViewRequest: firstRow
      ? {
          categoryId: firstRow.categoryId,
          factory: firstRow.factory,
          size: firstRow.size,
        }
      : {
          categoryId: initialCategoryIdOf(selectedGroupId),
        },
    statusMessage: `${formatPersianNumber(totalCount)} نتیجه برای «${trimmed}» پیدا شد.`,
  };
}
