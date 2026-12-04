import assert from "node:assert/strict";
import test from "node:test";
import {
  buildCatalogSearchGroupsAsync,
  evaluateCatalogSearch,
  filterProductGroups,
  normalizeSearchText,
} from "../app/catalog-search.ts";
import { mockCatalogs } from "./helpers/catalog-search-fixture.mjs";
const { productGroups } = await import("../app/category-meta.ts");

// Shaped like the rows the catalog search index produces.
const normalizationGroups = [
  {
    id: "rebar",
    label: "میلگرد",
    rows: [
      {
        product: "میلگرد 16 نیشابور آجدار A3",
        origin: "نیشابور",
        unit: "کیلوگرم",
        categoryId: "ribbed",
        factory: "نیشابور",
        size: "16",
        normalizedSearchText: "میلگرد آجدار میلگرد 16 نیشابور آجدار a3 16 a3 نیشابور",
      },
    ],
  },
  {
    id: "sheet",
    label: "ورق فولادی",
    rows: [
      {
        product: "ورق سیاه فولاد مبارکه ضخامت 2 میل رول 1000",
        origin: "فولاد مبارکه",
        unit: "کیلوگرم",
        categoryId: "black-sheet",
        factory: "فولاد مبارکه",
        size: "1",
        normalizedSearchText: "ورق سیاه ورق سیاه فولاد مبارکه ضخامت 2 میل رول 1000 st37",
      },
    ],
  },
];

// ---------------------------------------------------------------------------
// 1. NORMALIZATION & ROW FILTERING TESTS
// ---------------------------------------------------------------------------

test("Arabic Yeh and Kaf normalize for Persian search", () => {
  assert.equal(normalizeSearchText("  ميلگرد كلاف  "), "میلگرد کلاف");
});

test("search finds a row by Persian product text", () => {
  const result = filterProductGroups(normalizationGroups, "سیاه");
  assert.equal(result.length, 1);
  assert.equal(result[0].id, "sheet");
  assert.equal(
    result[0].rows[0].product,
    "ورق سیاه فولاد مبارکه ضخامت 2 میل رول 1000",
  );
});

test("search matches normalized Persian digits", () => {
  // Live rows store ASCII digits, so the normalization that matters is on the
  // query a Persian keyboard produces.
  const result = filterProductGroups(normalizationGroups, "میلگرد ۱۶");
  assert.equal(result.length, 1);
  assert.equal(result[0].id, "rebar");
  assert.equal(result[0].rows[0].size, "16");
});

test("empty search retains all groups", () => {
  assert.equal(filterProductGroups(normalizationGroups, "  ").length, 2);
});

// ---------------------------------------------------------------------------
// 2. PURE INDEXING & EVALUATION TESTS
// ---------------------------------------------------------------------------

test("the search builder indexes all rows, category IDs, and search text accurately", async () => {
  const searchGroups = await buildCatalogSearchGroupsAsync(productGroups, mockCatalogs);

  const rebarGroup = searchGroups.find((g) => g.id === "rebar");
  assert.ok(rebarGroup);
  assert.equal(rebarGroup.rows.length, 3);

  const firstRow = rebarGroup.rows[0];
  assert.equal(firstRow.id, 1);
  assert.equal(firstRow.product, "میلگرد آجدار ۱۴ نیشابور");
  assert.equal(firstRow.size, "14");
  assert.equal(firstRow.factory, "نیشابور");
  assert.equal(firstRow.categoryId, "ribbed");
  assert.match(firstRow.searchText, /میلگرد آجدار/);
  assert.match(firstRow.searchText, /نیشابور/);
  assert.match(firstRow.searchText, /2mm/);
});

test("evaluateCatalogSearch includes exactly the row identities that match Persian text", async () => {
  const searchGroups = await buildCatalogSearchGroupsAsync(productGroups, mockCatalogs);
  const result = evaluateCatalogSearch("نیشابور", searchGroups);

  assert.deepEqual(result.categories, [{
    groupId: "rebar",
    categoryId: "ribbed",
    label: "میلگرد آجدار",
    rowIds: new Set([1]),
  }]);
  assert.match(result.statusMessage, /۱ نتیجه برای «نیشابور» پیدا شد/);
});

test("evaluateCatalogSearch preserves category order across product groups and counts every match", async () => {
  const searchGroups = await buildCatalogSearchGroupsAsync(productGroups, mockCatalogs);
  const result = evaluateCatalogSearch("کیلوگرم", searchGroups);
  assert.deepEqual(
    result.categories.map(({ groupId, categoryId, rowIds }) => [groupId, categoryId, [...rowIds]]),
    [["rebar", "ribbed", [1, 2]], ["rebar", "simple", [3]], ["beam", "beam", [4]]],
  );
  assert.match(result.statusMessage, /۴ نتیجه برای «کیلوگرم» پیدا شد/);
});

test("evaluateCatalogSearch normalizes Arabic Yeh/Kaf and Persian/Arabic digits", async () => {
  const searchGroups = await buildCatalogSearchGroupsAsync(productGroups, mockCatalogs);
  // Using Arabic Kaf (ك) and Arabic Yeh (ي) and ASCII digits:
  const result = evaluateCatalogSearch("كاشان 10", searchGroups);

  assert.equal(result.categories.length, 1);
  assert.equal(result.categories[0].categoryId, "simple");
  assert.deepEqual(result.categories[0].rowIds, new Set([3]));
});

test("search accepts reordered terms and matches numbers as whole tokens", async () => {
  const groups = await buildCatalogSearchGroupsAsync(productGroups, mockCatalogs);
  const results = evaluateCatalogSearch("۱۴ نیشابور میلگرد", groups);
  assert.deepEqual(results.categories.map(({ rowIds }) => [...rowIds]), [[1]]);

  const numericGroups = [{ rows: [
    { normalizedSearchText: "ورق 2" },
    { normalizedSearchText: "ورق 12" },
    { normalizedSearchText: "ورق 2.5" },
    { normalizedSearchText: "ورق st2" },
  ] }];
  assert.deepEqual(filterProductGroups(numericGroups, "۲ ورق"), [
    { rows: [numericGroups[0].rows[0]] },
  ]);
});

test("evaluateCatalogSearch handles queries with no matching products cleanly", async () => {
  const searchGroups = await buildCatalogSearchGroupsAsync(productGroups, mockCatalogs);
  const result = evaluateCatalogSearch("محصول_ناموجود_xyz", searchGroups);

  assert.equal(result.categories.length, 0);
  assert.match(result.statusMessage, /نتیجه‌ای برای «محصول_ناموجود_xyz» پیدا نشد/);
});

test("the search builder pre-computes normalizedSearchText and filterProductGroups reuses it", async () => {
  const searchGroups = await buildCatalogSearchGroupsAsync(productGroups, mockCatalogs);
  const rebarGroup = searchGroups.find((g) => g.id === "rebar");
  assert.ok(rebarGroup);
  for (const row of rebarGroup.rows) {
    assert.ok(row.normalizedSearchText.length > 0);
    assert.equal(row.normalizedSearchText, normalizeSearchText(row.normalizedSearchText));
  }

  // Mutating unnormalized fields while keeping normalizedSearchText proves
  // filterProductGroups matches against the pre-normalized string directly.
  const preNormalizedOnly = [
    {
      id: "rebar",
      label: "میلگرد",
      rows: [
        {
          product: "unmatched",
          origin: "unmatched",
          unit: "کیلوگرم",
          normalizedSearchText: "میلگرد کاشان 10",
        },
      ],
    },
  ];
  const matched = filterProductGroups(preNormalizedOnly, "كاشان ۱۰");
  assert.equal(matched.length, 1);
  assert.equal(matched[0].rows.length, 1);
});

test("the search builder yields via scheduler.yield when budget is exceeded without dropping rows", async (t) => {
  let fakeNow = 0;
  t.mock.method(performance, "now", () => {
    fakeNow += 30;
    return fakeNow;
  });

  let yieldCount = 0;
  const originalScheduler = globalThis.scheduler;
  Object.defineProperty(globalThis, "scheduler", {
    configurable: true,
    value: {
      yield: async () => {
        yieldCount += 1;
      },
    },
  });
  t.after(() => {
    if (originalScheduler === undefined) {
      delete globalThis.scheduler;
    } else {
      Object.defineProperty(globalThis, "scheduler", {
        configurable: true,
        value: originalScheduler,
      });
    }
  });

  const asyncGroups = await buildCatalogSearchGroupsAsync(
    productGroups,
    mockCatalogs,
  );
  assert.deepEqual(asyncGroups.flatMap((group) => group.rows.map((row) => row.id)), [1, 2, 3, 4]);
  assert.ok(yieldCount > 0, "expected buildCatalogSearchGroupsAsync to yield past 50ms budget");
});
