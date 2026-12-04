import assert from "node:assert/strict";
import test from "node:test";
import { parsePersianNumber, rialToWords } from "../app/persian-numbers.mjs";
import {
  createQuoteRequest,
  isQuoteProduct,
  isQuoteUnit,
  quoteDisclaimer,
  quoteProductForCategory,
  quoteProductNames,
  quoteUnits,
} from "../app/quote-request.ts";
import { loadAllGroupCatalogs } from "../app/catalog-reader.ts";
import { catalogGroups } from "../app/catalog-taxonomy.mjs";
import {
  categoryCrediblePricedRows,
  categoryPricedRows,
  summarisePricedRows,
} from "../app/catalog-pricing.mjs";

const evaluateItem = (quoteRequest, item, status) =>
  quoteRequest.estimateItems([item], status).items[0];

const contact = {
  fullName: "کاربر آزمایشی",
  phone: "09121234567",
  destination: "تهران",
  notes: "",
};

function makeGroupCatalog(id, categories, { taxRate = null } = {}) {
  return {
    id,
    label: id,
    initialCategoryId: categories[0].id,
    fetchedAt: "2026-08-29T00:00:00.000Z",
    sourceName: "فولاد ایرانیان",
    sourceHome: "https://www.fooladiranian.com/",
    taxRate,
    categories: categories.map((category) => ({
      id: category.id,
      label: category.label ?? category.id,
      fetchedAt: category.fetchedAt,
      groupingLabel: "کارخانه",
      specificationLabel: "سایز",
      sourceTitle: category.label ?? category.id,
      sourceUrl: "https://example.test",
      summary: {
        date: "۱۴۰۵/۰۶/۰۷",
        min: 0,
        max: 0,
        average: 0,
        percent: 0,
        status: "same",
      },
      filters: { sizes: [], factories: ["کارخانه نمونه"] },
      factories: [
        {
          name: "کارخانه نمونه",
          updatedAt: 0,
          updatedDate: "۱۴۰۵/۰۶/۰۷",
          rows: category.rows,
        },
      ],
    })),
  };
}

function makeSnapshot(catalogs, { taxRate = null } = {}) {
  return {
    fetchedAt: "2026-08-29T00:00:00.000Z",
    sourceName: "فولاد ایرانیان",
    sourceHome: "https://www.fooladiranian.com/",
    taxRate,
    catalogs,
  };
}

function makeMemoryStorage() {
  const store = new Map();
  return {
    store,
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => {
      store.set(key, String(value));
    },
  };
}

const sampleSnapshot = makeSnapshot([
  makeGroupCatalog("rebar", [
    {
      id: "ribbed",
      rows: [{ id: 1, unit: "کیلوگرم", price: 60_000, size: "16", title: "میلگرد ۱۶" }],
    },
  ]),
  makeGroupCatalog("beam", [
    {
      id: "beam",
      rows: [
        { id: 10, unit: "کیلوگرم", price: 70_000, size: "14", title: "تیرآهن ۱۴" },
        { id: 14, unit: "شاخه", price: 5_500_000, size: "14", title: "تیرآهن — ۱۴" },
      ],
    },
  ]),
  makeGroupCatalog("pipe", [
    {
      id: "industrial-pipe",
      rows: [{ id: 20, unit: "کیلوگرم", price: 45_000, size: "2", title: "لوله ۲" }],
    },
  ]),
]);

function buildOneItemQuote(item, snapshot = sampleSnapshot) {
  const quoteRequest = createQuoteRequest(snapshot, {
    storage: makeMemoryStorage(),
  });
  const result = quoteRequest.evaluateRequest({
    contact,
    items: [item],
    acceptDisclaimer: true,
  });
  return {
    approximateTotal: result.items[0].approximateTotalToman,
    quote: result.document,
  };
}

test("a whole-number شاخه quantity priced by branch weight reconciles unit price x quantity with the total", () => {
  const item = {
    id: 1,
    product: "میلگرد",
    quantity: "7",
    unit: "شاخه",
    dimensions: "",
    rebarDiameterMm: "16",
    pieceOptionKey: "",
  };

  const { approximateTotal, quote } = buildOneItemQuote(item);
  assert.notEqual(approximateTotal, null);

  const [line] = quote.items;
  assert.notEqual(line.unitPriceRial, null);
  assert.notEqual(line.totalRial, null);
  assert.equal(line.unitPriceRial * 7, line.totalRial);
});

test("a quote linked to a catalog row uses that row or routes the item to sales", () => {
  const snapshot = makeSnapshot([
    makeGroupCatalog("rebar", [{
      id: "ribbed",
      rows: [
        { id: 1, unit: "کیلوگرم", price: 60_000, title: "میلگرد ۱۶" },
        { id: 2, unit: "کیلوگرم", price: null, title: "میلگرد ۱۴" },
        { id: 3, unit: "کیلوگرم", price: 80_000, title: "میلگرد ۱۲" },
      ],
    }]),
    sampleSnapshot.catalogs[1],
  ]);
  const quote = createQuoteRequest(snapshot);
  const item = { product: "میلگرد", categoryId: "ribbed", unit: "تن", quantity: "1" };
  assert.equal(evaluateItem(quote, item).approximateTotalToman, 70_000_000);
  assert.equal(evaluateItem(quote, { ...item, catalogRowId: 1 }).approximateTotalToman, 60_000_000);
  for (const catalogRowId of [2, 99]) {
    const line = evaluateItem(quote, { ...item, catalogRowId });
    assert.equal(line.approximateTotalToman, null);
    assert.equal(line.estimate.kind, "sales");
  }
  const branch = evaluateItem(quote, {
    product: "تیرآهن", categoryId: "beam", catalogRowId: 14, unit: "شاخه", quantity: "2",
  });
  assert.equal(branch.approximateTotalToman, 11_000_000);
  assert.equal(branch.effectiveUnit, "شاخه");
  const edited = quote.patchItem({ ...item, catalogRowId: 1 }, { dimensions: "میلگرد ۱۲" });
  assert.equal(edited.catalogRowId, undefined);
});

test("a whole-number شاخه quantity priced from a real catalog piece option reconciles unit price x quantity with the total", () => {
  const item = {
    id: 1,
    product: "تیرآهن",
    quantity: "4",
    unit: "شاخه",
    dimensions: "",
    rebarDiameterMm: "",
    pieceOptionKey: "beam:14",
  };

  const { approximateTotal, quote } = buildOneItemQuote(item);
  assert.notEqual(approximateTotal, null);

  const [line] = quote.items;
  assert.ok(
    Math.abs(line.unitPriceRial * 4 - line.totalRial) <= 1,
    `unit price (${line.unitPriceRial}) x 4 should reconcile with total (${line.totalRial})`,
  );
});

test("catalog snapshot ingestion extracts accurate baseline prices and distinct piece options", () => {
  const mockSnapshot = makeSnapshot(
    [
      makeGroupCatalog("rebar", [
        {
          id: "ribbed",
          rows: [
            { id: 1, unit: "کیلوگرم", price: 30_000, size: "14", title: "میلگرد ۱۴" },
            { id: 2, unit: "کیلوگرم", price: 32_000, size: "16", title: "میلگرد ۱۶" },
          ],
        },
      ]),
      makeGroupCatalog("beam", [
        {
          id: "beam",
          rows: [
            { id: 10, unit: "کیلوگرم", price: 40_000, size: "14", title: "تیرآهن ۱۴ کیلو" },
            { id: 11, unit: "شاخه", price: 6_000_000, size: "14", title: "تیرآهن ۱۴ شاخه سبک" },
            { id: 12, unit: "شاخه", price: 8_000_000, size: "14", title: "تیرآهن ۱۴ شاخه سنگین" },
          ],
        },
      ]),
    ],
    { taxRate: 0.1 },
  );

  const quoteRequest = createQuoteRequest(mockSnapshot, {
    storage: makeMemoryStorage(),
  });
  assert.equal(
    evaluateItem(quoteRequest, { product: "میلگرد" }).requiresRebarDiameter,
    true,
  );
  assert.equal(
    evaluateItem(quoteRequest, { product: "تیرآهن" }).requiresRebarDiameter,
    false,
  );

  const beamPieceOptions = evaluateItem(quoteRequest, {
    product: "تیرآهن",
  }).pieceOptions;
  assert.equal(beamPieceOptions.length, 2);
  assert.equal(beamPieceOptions[0].unit, "شاخه");
  assert.equal(beamPieceOptions[0].priceToman, 6_000_000);
  assert.equal(beamPieceOptions[1].priceToman, 8_000_000);
  assert.notEqual(
    beamPieceOptions[0].priceToman,
    7_000_000,
    "an exact option must never be a made-up average of distinct rows",
  );
  assert.match(beamPieceOptions[0].label, /سبک/);
  assert.match(beamPieceOptions[1].label, /سنگین/);

  // Evaluate rebar branch with diameter 14
  const rebarItem = evaluateItem(quoteRequest, {
    id: 1,
    product: "میلگرد",
    quantity: "10",
    unit: "شاخه",
    rebarDiameterMm: "14",
  });
  assert.ok(
    rebarItem.approximateTotalToman !== null &&
      rebarItem.approximateTotalToman > 0,
  );
  assert.ok(rebarItem.weightInKg !== null && rebarItem.weightInKg > 0);

  // Evaluate beam piece option
  const beamItem = evaluateItem(quoteRequest, {
    id: 2,
    product: "تیرآهن",
    quantity: "2",
    unit: "شاخه",
    pieceOptionKey: beamPieceOptions[0].key,
  });
  assert.equal(beamItem.approximateTotalToman, 12_000_000);
  assert.equal(beamItem.approximateTotalRial, 120_000_000);
});

test("missing or partial catalog prices handle unpriced products gracefully", () => {
  const quoteRequest = createQuoteRequest(null, {
    storage: makeMemoryStorage(),
  });
  const item = evaluateItem(quoteRequest, {
    id: 1,
    product: "ورق فولادی",
    quantity: "5",
    unit: "تن",
  });

  assert.equal(item.approximateTotalToman, null);
  assert.equal(item.approximateTotalRial, null);
  assert.equal(item.unitPriceRial, null);
  assert.equal(item.unitPriceTomanPerKg, null);
  assert.equal(item.pieceOptions.length, 0);

  const requestResult = quoteRequest.evaluateRequest({
    contact: {
      fullName: "تست",
      phone: "09121111111",
      destination: "تهران",
      notes: "",
    },
    items: [item],
    acceptDisclaimer: true,
  });

  assert.equal(requestResult.validation.isValid, true);
  assert.equal(requestResult.totals.hasAnyPriced, false);
  assert.equal(requestResult.totals.totalRial, 0);
  assert.match(requestResult.message, /محاسبه نشده/);
});

test("validateField works without catalog prices — contact, disclaimer, and item rules stay unified", () => {
  const quoteRequest = createQuoteRequest();

  assert.ok(quoteRequest.validateField("fullName", "").length > 0);
  assert.ok(quoteRequest.validateField("fullName", "ع").length > 0);
  assert.equal(quoteRequest.validateField("fullName", "علی رضایی"), "");

  assert.ok(quoteRequest.validateField("phone", "").length > 0);
  assert.ok(quoteRequest.validateField("phone", "123").length > 0);
  assert.equal(quoteRequest.validateField("phone", "09121234567"), "");
  assert.equal(quoteRequest.validateField("phone", "۰۹۱۲۱۲۳۴۵۶۷"), "");
  assert.equal(quoteRequest.validateField("phone", "+989121234567"), "");
  assert.equal(quoteRequest.validateField("phone", "03132221111"), "");
  assert.equal(quoteRequest.validateField("phone", "۰۵۱-۳۸۴۰۱۲۳۴"), "");
  assert.equal(quoteRequest.validateField("phone", "+987132301234"), "");
  assert.equal(quoteRequest.validateField("phone", "00984133301234"), "");

  assert.ok(quoteRequest.validateField("destination", "").length > 0);
  assert.equal(quoteRequest.validateField("destination", "مشهد"), "");

  assert.ok(quoteRequest.validateField("acceptDisclaimer", false).length > 0);
  assert.equal(quoteRequest.validateField("acceptDisclaimer", true), "");

  assert.equal(
    quoteRequest.validateField("product", "", { itemIndex: 0 }),
    "نوع کالای ۱ را وارد کنید.",
  );
  assert.equal(
    quoteRequest.validateField("product", "میلگرد", { itemIndex: 0 }),
    "",
  );

  assert.equal(
    quoteRequest.validateField("quantity", "", { unit: "تن", itemIndex: 0 }),
    "مقدار تقریبی کالای ۱ را وارد کنید.",
  );
  assert.equal(
    quoteRequest.validateField("quantity", "0", { unit: "تن", itemIndex: 0 }),
    "مقدار تقریبی کالای ۱ باید عددی بزرگ‌تر از صفر باشد.",
  );
  assert.equal(
    quoteRequest.validateField("quantity", "-5", { unit: "تن", itemIndex: 0 }),
    "مقدار تقریبی کالای ۱ باید عددی بزرگ‌تر از صفر باشد.",
  );
  assert.equal(
    quoteRequest.validateField("quantity", "۲.۵", { unit: "تن", itemIndex: 0 }),
    "",
  );
  assert.equal(
    quoteRequest.validateField("quantity", "۲.۵", {
      unit: "شاخه",
      itemIndex: 0,
    }),
    "مقدار تقریبی کالای ۱ برای واحد شاخه باید عدد صحیح باشد.",
  );
  assert.equal(
    quoteRequest.validateField("quantity", "۲.۵", {
      unit: "عدد",
      itemIndex: 0,
    }),
    "مقدار تقریبی کالای ۱ برای واحد عدد باید عدد صحیح باشد.",
  );
  assert.equal(
    quoteRequest.validateField("quantity", "۱۰", {
      unit: "شاخه",
      itemIndex: 0,
    }),
    "",
  );

  // Field validation enforces the same unsupported-piece-unit rule as submit.
  const fieldError = quoteRequest.validateField("quantity", "3", {
    product: "ورق فولادی",
    unit: "شاخه",
    itemIndex: 0,
  });
  const submitResult = quoteRequest.evaluateRequest({
    contact,
    items: [
      {
        id: 1,
        product: "ورق فولادی",
        quantity: "3",
        unit: "شاخه",
        dimensions: "",
        rebarDiameterMm: "",
        pieceOptionKey: "",
      },
    ],
    acceptDisclaimer: true,
  });
  assert.match(fieldError, /واحد شاخه برای ورق فولادی پشتیبانی نمی‌شود/);
  assert.equal(submitResult.validation.isValid, false);
  assert.equal(submitResult.validation.errors["itemQuantity-1"], fieldError);
});

test("estimateItems computes accurate Toman, Rial, and line-estimate hints/rates for weight, rebar, and piece options", () => {
  const quoteRequest = createQuoteRequest(sampleSnapshot);

  // 1. Weight based (tonne -> 2 tonnes @ 45,000 toman/kg = 90,000,000 toman)
  const weightItem = evaluateItem(quoteRequest, {
    id: 1,
    product: "لوله فولادی",
    quantity: "2",
    unit: "تن",
    dimensions: "",
    rebarDiameterMm: "",
    pieceOptionKey: "",
  });
  assert.equal(weightItem.weightInKg, 2000);
  assert.equal(weightItem.approximateTotalToman, 90_000_000);
  assert.equal(weightItem.approximateTotalRial, 900_000_000);
  assert.equal(weightItem.unitPriceRial, 450_000_000);
  assert.deepEqual(weightItem.estimate, {
    kind: "priced",
    total: 90_000_000,
    rate: "هر کیلوگرم ۴۵٬۰۰۰ تومان",
  });

  // 2. Rebar branch weight (10 branches of rebar 16)
  const rebarItem = evaluateItem(quoteRequest, {
    id: 2,
    product: "میلگرد",
    quantity: "۱۰",
    unit: "شاخه",
    dimensions: "A3",
    rebarDiameterMm: "۱۶",
    pieceOptionKey: "",
  });
  assert.ok(rebarItem.weightInKg !== null && rebarItem.weightInKg > 0);
  assert.ok(
    rebarItem.approximateTotalToman !== null &&
      rebarItem.approximateTotalToman > 0,
  );
  assert.equal(
    rebarItem.approximateTotalRial,
    rebarItem.approximateTotalToman * 10,
  );
  assert.equal(rebarItem.estimate.kind, "priced");

  // 3. Piece option item (5 branches of beam 14 @ 5,500,000 toman = 27,500,000 toman)
  const beamItem = evaluateItem(quoteRequest, {
    id: 3,
    product: "تیرآهن",
    quantity: "5",
    unit: "شاخه",
    dimensions: "",
    rebarDiameterMm: "",
    pieceOptionKey: "beam:14",
  });
  assert.equal(beamItem.effectiveUnit, "شاخه");
  assert.equal(beamItem.approximateTotalToman, 27_500_000);
  assert.equal(beamItem.approximateTotalRial, 275_000_000);
  assert.equal(beamItem.unitPriceRial, 55_000_000);
  assert.deepEqual(beamItem.estimate, {
    kind: "priced",
    total: 27_500_000,
    rate: "هر شاخه ۵٬۵۰۰٬۰۰۰ تومان",
  });

  // 4. Line estimate states: loading, error, missing diameter, missing piece option, invalid quantity
  assert.deepEqual(
    evaluateItem(quoteRequest, { product: "میلگرد", quantity: "1" }, "loading")
      .estimate,
    { kind: "loading" },
  );
  assert.deepEqual(
    evaluateItem(quoteRequest, { product: "میلگرد", quantity: "1" }, "error")
      .estimate,
    { kind: "none" },
  );
  assert.deepEqual(
    evaluateItem(quoteRequest, {
      product: "میلگرد",
      quantity: "5",
      unit: "شاخه",
      rebarDiameterMm: "",
    }).estimate,
    {
      kind: "none",
      hint: "برای محاسبه قیمت بر اساس شاخه، قطر میلگرد را وارد کنید.",
    },
  );
  assert.deepEqual(
    evaluateItem(quoteRequest, {
      product: "تیرآهن",
      quantity: "2",
      unit: "شاخه",
      pieceOptionKey: "",
    }).estimate,
    {
      kind: "none",
      hint: "برای محاسبه قیمت، آیتم دقیق را از فهرست قیمت سایت انتخاب کنید.",
    },
  );
  assert.deepEqual(
    evaluateItem(quoteRequest, {
      product: "میلگرد",
      quantity: "0",
      unit: "تن",
    }).estimate,
    {
      kind: "none",
      hint: "برای مشاهده برآورد، مقدار معتبر بزرگ‌تر از صفر وارد کنید.",
    },
  );
});

test("a quote keeps the retrieval date of each priced reference, including its selected piece category", () => {
  const weightFetchedAt = "2026-08-27T00:00:00.000Z";
  const pieceFetchedAt = "2026-07-25T10:00:00.000Z";
  const snapshot = makeSnapshot([makeGroupCatalog("pipe", [
    {
      id: "industrial-pipe",
      fetchedAt: weightFetchedAt,
      rows: [{ id: 20, unit: "کیلوگرم", price: 45_000, size: "2", title: "لوله ۲" }],
    },
    {
      id: "api-pipe",
      fetchedAt: pieceFetchedAt,
      rows: [{ id: 30, unit: "شاخه", price: 55_000, size: "3", title: "لوله ۳" }],
    },
  ])]);
  const request = createQuoteRequest(snapshot, { storage: makeMemoryStorage() });
  const result = request.evaluateRequest({
    contact,
    acceptDisclaimer: true,
    items: [
      { id: 1, product: "لوله فولادی", quantity: "1", unit: "تن" },
      { id: 2, product: "لوله فولادی", quantity: "1", unit: "شاخه", pieceOptionKey: "api-pipe:30" },
      { id: 3, product: "سایر محصولات فولادی", quantity: "1", unit: "تن" },
    ],
  });
  const expected = [weightFetchedAt, pieceFetchedAt, null];
  assert.deepEqual(result.items.map((item) => item.priceFetchedAt), expected);
  assert.deepEqual(result.document.items.map((item) => item.priceFetchedAt), expected);
  assert.match(result.message, /تاریخ دریافت قیمت ۱۴۰۵\/۰۵\/۰۳/);
});

test("estimateItems aggregates multi-item totals and item counts", () => {
  const quoteRequest = createQuoteRequest(sampleSnapshot);
  const items = [
    {
      id: 1,
      product: "لوله فولادی",
      quantity: "1",
      unit: "تن",
      dimensions: "",
      rebarDiameterMm: "",
      pieceOptionKey: "",
    },
    {
      id: 2,
      product: "سایر محصولات فولادی",
      quantity: "100",
      unit: "کیلوگرم",
      dimensions: "سفارشی",
      rebarDiameterMm: "",
      pieceOptionKey: "",
    },
  ];

  const pricing = quoteRequest.estimateItems(items);
  assert.equal(pricing.totals.totalItemCount, 2);
  assert.equal(pricing.totals.pricedItemCount, 1);
  assert.equal(pricing.totals.hasAnyPriced, true);
  assert.equal(pricing.totals.totalToman, 45_000_000);
  assert.equal(pricing.totals.totalRial, 450_000_000);
});

test("patchItem reconciles product and unit invariants together in one place", () => {
  const quoteRequest = createQuoteRequest(sampleSnapshot);
  const beamByBranch = {
    id: 1,
    product: "تیرآهن",
    quantity: "2.5",
    unit: "شاخه",
    dimensions: "",
    rebarDiameterMm: "16",
    pieceOptionKey: "beam:14",
  };

  // Switching to a weight-only product resets diameter, pieceOptionKey, AND unit to تن.
  const switchedToSheet = quoteRequest.patchItem(beamByBranch, {
    product: "ورق فولادی",
  });
  assert.equal(switchedToSheet.unit, "تن");
  assert.equal(switchedToSheet.rebarDiameterMm, "");
  assert.equal(switchedToSheet.pieceOptionKey, "");

  const [pricedSheet] = quoteRequest.estimateItems([switchedToSheet]).items;
  assert.ok(pricedSheet.availableUnits.includes(pricedSheet.unit));
  assert.equal(
    quoteRequest.validateField("quantity", pricedSheet.quantity, {
      product: pricedSheet.product,
      unit: pricedSheet.unit,
    }),
    "",
  );

  // Switching between two piece-supporting products keeps the piece unit but clears stale diameter/pieceOptionKey.
  const switchedToRebar = quoteRequest.patchItem(beamByBranch, {
    product: "میلگرد",
  });
  assert.equal(switchedToRebar.unit, "شاخه");
  assert.equal(switchedToRebar.rebarDiameterMm, "");
  assert.equal(switchedToRebar.pieceOptionKey, "");

  // Changing unit clears pieceOptionKey while preserving rebarDiameterMm.
  const unitChanged = quoteRequest.patchItem(beamByBranch, { unit: "تن" });
  assert.equal(unitChanged.unit, "تن");
  assert.equal(unitChanged.pieceOptionKey, "");
  assert.equal(unitChanged.rebarDiameterMm, "16");

  // Patching a piece unit onto a weight-only product snaps back to تن.
  const invalidUnitPatch = quoteRequest.patchItem(switchedToSheet, {
    unit: "شاخه",
  });
  assert.equal(invalidUnitPatch.unit, "تن");

  // Unrelated edits never disturb coupled fields.
  const quantityChanged = quoteRequest.patchItem(beamByBranch, {
    quantity: "9",
  });
  assert.equal(quantityChanged.unit, "شاخه");
  assert.equal(quantityChanged.rebarDiameterMm, "16");
  assert.equal(quantityChanged.pieceOptionKey, "beam:14");
});

test("product unit capability is stable before and after asynchronous price load", () => {
  const emptyQuote = createQuoteRequest();
  const loadedQuote = createQuoteRequest(sampleSnapshot);
  const rawSheetByBranch = {
    id: 1,
    product: "ورق فولادی",
    quantity: "3",
    unit: "شاخه",
    dimensions: "",
    rebarDiameterMm: "",
    pieceOptionKey: "",
  };

  assert.deepEqual(
    emptyQuote.estimateItems([rawSheetByBranch]).items[0].availableUnits,
    ["تن", "کیلوگرم"],
  );
  assert.deepEqual(
    loadedQuote.estimateItems([rawSheetByBranch]).items[0].availableUnits,
    ["تن", "کیلوگرم"],
  );

  const weightOnlyProducts = quoteProductNames.filter(
    (product) =>
      !emptyQuote
        .estimateItems([{ product }])
        .items[0].availableUnits.includes("شاخه"),
  );
  assert.deepEqual(weightOnlyProducts, [
    "هاش",
    "ورق فولادی",
    "پروفیل و قوطی",
    "نبشی",
    "ناودانی",
  ]);
  assert.deepEqual(
    emptyQuote.estimateItems([{ product: "" }]).items[0].availableUnits,
    quoteUnits,
  );
});

test("evaluateRequest executes normalization, validation, pricing, Persian message, numbering, and printable document", () => {
  const storage = makeMemoryStorage();
  const fixedDate = new Date("2026-11-03T12:00:00Z"); // ۱۴۰۵/۰۸/۱۲
  const quoteRequest = createQuoteRequest(sampleSnapshot, {
    storage,
    now: () => fixedDate,
  });

  const validResult = quoteRequest.evaluateRequest({
    contact: {
      fullName: "  محمد محمدی  ",
      phone: " ۰۹۱۲۳۴۵۶۷۸۹ ",
      destination: " تبریز ",
      notes: "ارسال با تریلی",
    },
    items: [
      {
        id: 1,
        product: "تیرآهن",
        quantity: "۲",
        unit: "شاخه",
        dimensions: "سایز ۱۴",
        rebarDiameterMm: "",
        pieceOptionKey: "beam:14",
      },
    ],
    acceptDisclaimer: true,
  });

  assert.equal(validResult.validation.isValid, true);
  assert.equal(Object.keys(validResult.validation.errors).length, 0);
  assert.equal(validResult.input.contact.fullName, "محمد محمدی");
  assert.equal(validResult.input.contact.phone, "09123456789");
  assert.equal(validResult.totals.totalToman, 11_000_000);
  assert.equal(validResult.totals.totalRial, 110_000_000);

  assert.equal(validResult.document.fullName, "محمد محمدی");
  assert.equal(validResult.document.destination, "تبریز");
  assert.equal(validResult.document.number, "۱۴۰۵۰۸۱۲-۰۰۱");
  assert.equal(validResult.document.items.length, 1);
  assert.equal(validResult.document.items[0].product, "تیرآهن");
  assert.equal(validResult.document.items[0].unitPriceRial, 55_000_000);
  assert.equal(validResult.document.totalRial, 110_000_000);
  assert.equal(validResult.document.pricedItemCount, 1);
  assert.equal(validResult.document.taxRate, null);
  assert.equal(validResult.document.taxRial, 0);
  assert.equal(validResult.document.payableRial, 110_000_000);

  assert.match(validResult.message, /درخواست پیش‌فاکتور غیرقطعی/);
  assert.match(validResult.message, /نام: محمد محمدی/);
  assert.match(validResult.message, /شماره تماس: 09123456789/);
  assert.match(validResult.message, /تیرآهن/);
  assert.match(validResult.message, /جمع تقریبی:/);
  assert.match(validResult.message, /شهر مقصد: تبریز/);
  assert.match(validResult.message, new RegExp(quoteDisclaimer));

  // Invalid request reports all errors and must NOT assign or advance the quote number.
  const invalidResult = quoteRequest.evaluateRequest({
    contact: {
      fullName: "",
      phone: "123",
      destination: "",
      notes: "",
    },
    items: [
      {
        id: 1,
        product: "",
        quantity: "invalid",
        unit: "تن",
        dimensions: "",
        rebarDiameterMm: "",
        pieceOptionKey: "",
      },
    ],
    acceptDisclaimer: false,
  });

  assert.equal(invalidResult.validation.isValid, false);
  assert.equal(invalidResult.document.number, "");
  assert.ok(invalidResult.validation.errors.fullName);
  assert.ok(invalidResult.validation.errors.phone);
  assert.ok(invalidResult.validation.errors.destination);
  assert.ok(invalidResult.validation.errors.acceptDisclaimer);
  assert.ok(invalidResult.validation.errors["itemProduct-1"]);
  assert.ok(invalidResult.validation.errors["itemQuantity-1"]);

  // Next valid submission advances from 001 to 002 (invalid submission skipped).
  const secondValid = quoteRequest.evaluateRequest({
    contact,
    items: [
      {
        id: 1,
        product: "میلگرد",
        quantity: "1",
        unit: "تن",
        dimensions: "",
        rebarDiameterMm: "",
        pieceOptionKey: "",
      },
    ],
    acceptDisclaimer: true,
  });
  assert.equal(secondValid.document.number, "۱۴۰۵۰۸۱۲-۰۰۲");
});

test("pre-invoice VAT comes from the snapshot, rounds half-up in whole rials, and stays zero without a rate", () => {
  const taxedSnapshot = makeSnapshot(
    [
      makeGroupCatalog(
        "rebar",
        [
          {
            id: "ribbed",
            rows: [{ id: 1, unit: "کیلوگرم", price: 60_000, size: "16", title: "میلگرد ۱۶" }],
          },
        ],
        { taxRate: 0.1 },
      ),
    ],
    { taxRate: 0.1 },
  );

  const { document } = createQuoteRequest(taxedSnapshot, {
    storage: makeMemoryStorage(),
  }).evaluateRequest({
    contact,
    items: [
      {
        id: 1,
        product: "میلگرد",
        quantity: "2",
        unit: "تن",
        dimensions: "A3",
        rebarDiameterMm: "",
        pieceOptionKey: "",
      },
    ],
    acceptDisclaimer: true,
  });

  assert.equal(document.taxRate, 0.1);
  assert.equal(document.totalRial, 1_200_000_000);
  assert.equal(document.taxRial, 120_000_000);
  assert.equal(document.payableRial, 1_320_000_000);

  // Half-up rounding: 150 rial * 1% = 1.5 -> 2; 140 rial * 1% = 1.4 -> 1.
  const roundingCatalog = (pricePerKg, taxRate) =>
    makeSnapshot(
      [
        makeGroupCatalog(
          "rebar",
          [
            {
              id: "ribbed",
              rows: [{ id: 1, unit: "کیلوگرم", price: pricePerKg, size: "16", title: "میلگرد" }],
            },
          ],
          { taxRate },
        ),
      ],
      { taxRate },
    );

  const evalKg = (pricePerKg, taxRate) =>
    createQuoteRequest(roundingCatalog(pricePerKg, taxRate), {
      storage: makeMemoryStorage(),
    }).evaluateRequest({
      contact,
      items: [
        {
          id: 1,
          product: "میلگرد",
          quantity: "1",
          unit: "کیلوگرم",
          dimensions: "",
          rebarDiameterMm: "",
          pieceOptionKey: "",
        },
      ],
      acceptDisclaimer: true,
    }).document;

  assert.equal(evalKg(15, 0.01).taxRial, 2);
  assert.equal(evalKg(14, 0.01).taxRial, 1);
  assert.equal(evalKg(100, 0).taxRial, 0);
  assert.equal(evalKg(100, null).taxRial, 0);
});

test("pre-invoice numbers restart each Tehran day and recover from corrupt or throwing storage", () => {
  const storage = makeMemoryStorage();
  let currentDate = new Date("2026-11-03T12:00:00Z"); // ۱۴۰۵/۰۸/۱۲
  const quoteRequest = createQuoteRequest(sampleSnapshot, {
    storage,
    now: () => currentDate,
  });

  const validRequest = {
    contact,
    items: [
      {
        id: 1,
        product: "میلگرد",
        quantity: "1",
        unit: "تن",
        dimensions: "",
        rebarDiameterMm: "",
        pieceOptionKey: "",
      },
    ],
    acceptDisclaimer: true,
  };

  assert.equal(quoteRequest.evaluateRequest(validRequest).document.number, "۱۴۰۵۰۸۱۲-۰۰۱");
  assert.equal(quoteRequest.evaluateRequest(validRequest).document.number, "۱۴۰۵۰۸۱۲-۰۰۲");

  // Next day restarts the counter.
  currentDate = new Date("2026-11-04T12:00:00Z"); // ۱۴۰۵/۰۸/۱۳
  assert.equal(quoteRequest.evaluateRequest(validRequest).document.number, "۱۴۰۵۰۸۱۳-۰۰۱");

  // Corrupt storage restarts cleanly.
  storage.store.set("fouladbonyan.quoteNumber.v1", "{corrupt");
  assert.equal(quoteRequest.evaluateRequest(validRequest).document.number, "۱۴۰۵۰۸۱۳-۰۰۱");

  // Throwing storage (private browsing) still yields a valid number without throwing.
  const throwingQuote = createQuoteRequest(sampleSnapshot, {
    storage: {
      getItem() {
        throw new Error("SecurityError");
      },
      setItem() {
        throw new Error("QuotaExceededError");
      },
    },
    now: () => currentDate,
  });
  assert.equal(throwingQuote.evaluateRequest(validRequest).document.number, "۱۴۰۵۰۸۱۳-۰۰۱");
});

test("domain product and unit metadata arrays and type guards behave accurately", () => {
  assert.ok(quoteProductNames.includes("میلگرد"));
  assert.ok(quoteProductNames.includes("تیرآهن"));
  assert.ok(quoteUnits.includes("تن"));
  assert.ok(quoteUnits.includes("شاخه"));

  assert.equal(isQuoteProduct("میلگرد"), true);
  assert.equal(isQuoteProduct("ناشناخته"), false);
  assert.equal(isQuoteUnit("تن"), true);
  assert.equal(isQuoteUnit("متر"), false);
});

test("catalog-prefilled estimates use the selected category and sales unit", () => {
  const quote = createQuoteRequest([
    makeGroupCatalog("rebar", [
      { id: "ribbed", rows: [{ id: 1, unit: "کیلوگرم", price: 109_683 }] },
      { id: "stainless", rows: [{ id: 2, unit: "کیلوگرم", price: 1_728_000 }] },
      { id: "alloy", rows: [{ id: 3, unit: "کیلوگرم", price: null }] },
    ]),
    makeGroupCatalog("pipe", [
      { id: "scaffold-pipe", rows: [{ id: 1, unit: "کیلوگرم", price: 70_000 }] },
      { id: "api-pipe", rows: [{ id: 2, unit: "شاخه", price: 5_000_000, title: "لوله API" }] },
      { id: "gas-pipe", rows: [{ id: 3, unit: "شاخه", price: 6_000_000, title: "لوله گاز" }] },
    ]),
  ]);
  const stainless = {
    product: "میلگرد", categoryId: "stainless", quantity: "1", unit: "کیلوگرم",
  };
  assert.equal(evaluateItem(quote, stainless).approximateTotalToman, 1_728_000);
  assert.equal(
    evaluateItem(quote, quote.patchItem(stainless, { product: "میلگرد" })).approximateTotalToman,
    109_683,
  );
  for (const item of [
    { ...stainless, categoryId: "alloy" },
    { ...stainless, categoryId: "missing" },
    { ...stainless, unit: "شاخه", rebarDiameterMm: "16" },
    { ...stainless, product: "لوله فولادی", categoryId: "api-pipe" },
  ]) {
    const estimate = evaluateItem(quote, item);
    assert.equal(estimate.approximateTotalToman, null);
    assert.equal(estimate.estimate.kind, "sales");
  }
  const pipe = evaluateItem(quote, {
    product: "لوله فولادی", categoryId: "api-pipe", quantity: "2", unit: "شاخه",
    pieceOptionKey: "api-pipe:2",
  });
  assert.deepEqual(pipe.pieceOptions.map(({ key }) => key), ["api-pipe:2"]);
  assert.equal(pipe.approximateTotalToman, 10_000_000);
});

test("every catalog category's quote action names a quote product priced from its own catalog", async () => {
  const catalogs = await loadAllGroupCatalogs();
  const byGroup = new Map(catalogs.map((catalog) => [catalog.id, catalog]));

  for (const group of catalogGroups) {
    const groupCatalog = byGroup.get(group.id);
    assert.ok(groupCatalog, `live catalog missing group ${group.id}`);
    const singleGroupQuote = createQuoteRequest([groupCatalog]);

    for (const { id: categoryId } of group.subcategories) {
      const product = quoteProductForCategory(group.id, categoryId);
      const where = `${group.id}/${categoryId}`;
      assert.ok(
        product && isQuoteProduct(product),
        `${where} hands off no quote product`,
      );
      const priced = evaluateItem(singleGroupQuote, {
        product,
        quantity: "1",
        unit: "تن",
      });
      assert.ok(
        priced.approximateTotalToman !== null &&
          priced.approximateTotalToman > 0,
        `${where} hands off ${product}, which did not price from its own catalog`,
      );
    }
  }

  // The one group with two products tells them apart by category id.
  assert.equal(quoteProductForCategory("beam", "beam"), "تیرآهن");
  assert.equal(quoteProductForCategory("beam", "hash"), "هاش");
  assert.equal(quoteProductForCategory("rebar", "simple"), "میلگرد");
});

test("every priced quote product and piece option resolves against the live taxonomy-backed catalogs", async () => {
  const catalogs = await loadAllGroupCatalogs();
  const knownCategories = new Set(
    catalogGroups.flatMap((group) => group.subcategories.map((c) => c.id)),
  );
  const quoteRequest = createQuoteRequest(catalogs);

  for (const product of quoteProductNames) {
    const priced = evaluateItem(quoteRequest, {
      product,
      quantity: "1",
      unit: "تن",
    });
    if (product === "سایر محصولات فولادی") {
      assert.equal(priced.approximateTotalToman, null);
      continue;
    }
    assert.ok(
      priced.approximateTotalToman !== null && priced.approximateTotalToman > 0,
      `${product}: expected a positive live tonne estimate`,
    );
    for (const option of priced.pieceOptions) {
      const [categoryId] = option.key.split(":");
      assert.ok(
        knownCategories.has(categoryId),
        `${product}: piece option references unknown category ${categoryId}`,
      );
    }
  }
});

test("parsePersianNumber parses Persian/Arabic decimal and thousands separators", () => {
  assert.equal(parsePersianNumber("۲/۵"), 2.5);
  assert.equal(parsePersianNumber("۲٫۵"), 2.5);
  assert.equal(parsePersianNumber("12.5"), 12.5);
  assert.equal(parsePersianNumber("۱,۰۰۰"), 1000);
  assert.equal(parsePersianNumber("۱٬۲۵۰"), 1250);
  assert.equal(parsePersianNumber("  ۱۰ "), 10);
  assert.equal(parsePersianNumber("۰"), 0);
  assert.equal(parsePersianNumber(""), null);
  assert.equal(parsePersianNumber("نامعتبر"), null);
});

/*
 * The pre-invoice and the category page it is reached from must price the same
 * rows the same way.
 */
test("a quote baseline is the average the catalog page shows for that category", async () => {
  const catalogs = await loadAllGroupCatalogs();
  const quoteRequest = createQuoteRequest(catalogs);

  const ribbed = catalogs
    .find((catalog) => catalog.id === "rebar")
    .categories.find((category) => category.id === "ribbed");

  const kilogramRows = categoryCrediblePricedRows(ribbed).filter(
    (row) => row.unit === "کیلوگرم",
  );
  assert.ok(kilogramRows.length > 0, "the fixture category must carry prices");

  const oneKg = evaluateItem(quoteRequest, {
    product: "میلگرد",
    quantity: "1",
    unit: "کیلوگرم",
  });
  assert.equal(
    oneKg.unitPriceTomanPerKg,
    summarisePricedRows(kilogramRows).average,
    "the quote must average the rows the page averages",
  );

  // And the excluded row is still a real, visible price in the table.
  assert.ok(
    categoryPricedRows(ribbed).length >= kilogramRows.length,
    "excluding a row from the average must not remove it from the catalog",
  );
});

test("huge quantities, extreme rebar diameters, and monetary overflows never crash or lose precision", () => {
  const taxedSnapshot = makeSnapshot(
    [
      makeGroupCatalog(
        "rebar",
        [
          {
            id: "ribbed",
            rows: [{ id: 1, unit: "کیلوگرم", price: 60_000, size: "16", title: "میلگرد ۱۶" }],
          },
        ],
        { taxRate: 0.1 },
      ),
      makeGroupCatalog(
        "beam",
        [
          {
            id: "beam",
            rows: [
              { id: 10, unit: "کیلوگرم", price: 70_000, size: "14", title: "تیرآهن ۱۴" },
              { id: 14, unit: "شاخه", price: 5_500_000, size: "14", title: "تیرآهن — ۱۴" },
            ],
          },
        ],
        { taxRate: 0.1 },
      ),
    ],
    { taxRate: 0.1 },
  );

  const quoteRequest = createQuoteRequest(taxedSnapshot, {
    storage: makeMemoryStorage(),
  });

  // Quantity upper bounds per unit.
  assert.equal(quoteRequest.validateField("quantity", "1000000", { unit: "تن" }), "");
  assert.match(
    quoteRequest.validateField("quantity", "1000001", { unit: "تن" }),
    /نمی‌تواند بیشتر از/,
  );
  assert.match(
    quoteRequest.validateField("quantity", "1e305", { unit: "تن" }),
    /نمی‌تواند بیشتر از/,
  );
  assert.equal(
    quoteRequest.validateField("quantity", "1000000000", { unit: "کیلوگرم" }),
    "",
  );
  assert.match(
    quoteRequest.validateField("quantity", "1000000001", { unit: "کیلوگرم" }),
    /نمی‌تواند بیشتر از/,
  );
  assert.match(
    quoteRequest.validateField("quantity", "1000001", { unit: "شاخه" }),
    /نمی‌تواند بیشتر از/,
  );
  assert.match(
    quoteRequest.validateField("quantity", "1000001", { unit: "عدد" }),
    /نمی‌تواند بیشتر از/,
  );

  // Submitting 1e305 must not crash inside BigInt in quoteTaxRial.
  const hugeWeightResult = quoteRequest.evaluateRequest({
    contact,
    items: [
      {
        id: 1,
        product: "میلگرد",
        quantity: "1e305",
        unit: "تن",
        dimensions: "",
        rebarDiameterMm: "",
        pieceOptionKey: "",
      },
    ],
    acceptDisclaimer: true,
  });
  assert.equal(hugeWeightResult.validation.isValid, false);
  assert.match(hugeWeightResult.validation.errors["itemQuantity-1"], /نمی‌تواند بیشتر از/);
  assert.equal(hugeWeightResult.items[0].approximateTotalToman, null);
  assert.equal(hugeWeightResult.items[0].approximateTotalRial, null);
  assert.equal(hugeWeightResult.items[0].estimate.kind, "none");
  assert.equal(hugeWeightResult.totals.totalRial, 0);
  assert.equal(hugeWeightResult.document.taxRial, 0);
  assert.equal(hugeWeightResult.document.payableRial, 0);

  // Piece option with huge quantity also fails safely without throwing.
  const hugePieceResult = quoteRequest.evaluateRequest({
    contact,
    items: [
      {
        id: 1,
        product: "تیرآهن",
        quantity: "1e305",
        unit: "شاخه",
        dimensions: "",
        rebarDiameterMm: "",
        pieceOptionKey: "beam:14",
      },
    ],
    acceptDisclaimer: true,
  });
  assert.equal(hugePieceResult.validation.isValid, false);
  assert.equal(hugePieceResult.items[0].approximateTotalToman, null);
  assert.equal(hugePieceResult.document.payableRial, 0);

  // Huge rebar diameters must never produce Infinity or unsafe totals.
  for (const hugeDiameter of ["1e200", "1e10"]) {
    const rebarOverflow = quoteRequest.evaluateRequest({
      contact,
      items: [
        {
          id: 1,
          product: "میلگرد",
          quantity: "1",
          unit: "شاخه",
          dimensions: "",
          rebarDiameterMm: hugeDiameter,
          pieceOptionKey: "",
        },
      ],
      acceptDisclaimer: true,
    });
    assert.equal(rebarOverflow.items[0].approximateTotalToman, null);
    assert.equal(rebarOverflow.items[0].approximateTotalRial, null);
    assert.equal(rebarOverflow.document.payableRial, 0);
  }

  // Synthetic extreme prices: line overflow, multi-item sum overflow, and VAT payable overflow.
  const snapshotWithKgPrice = (pricePerKg, taxRate = 0.1) =>
    makeSnapshot(
      [
        makeGroupCatalog(
          "rebar",
          [
            {
              id: "ribbed",
              rows: [{ id: 1, unit: "کیلوگرم", price: pricePerKg, size: "16", title: "میلگرد" }],
            },
          ],
          { taxRate },
        ),
      ],
      { taxRate },
    );

  // Single-item price * weight exceeds MAX_SAFE_INTEGER in rial.
  const lineOverflowQuote = createQuoteRequest(snapshotWithKgPrice(1e13), {
    storage: makeMemoryStorage(),
  }).evaluateRequest({
    contact,
    items: [
      {
        id: 1,
        product: "میلگرد",
        quantity: "1",
        unit: "تن",
        dimensions: "",
        rebarDiameterMm: "",
        pieceOptionKey: "",
      },
    ],
    acceptDisclaimer: true,
  });
  assert.equal(lineOverflowQuote.items[0].approximateTotalRial, null);
  assert.equal(lineOverflowQuote.document.payableRial, 0);

  // Two items safe individually (5e15 rial each), but their sum (1e16 rial) exceeds MAX_SAFE_INTEGER.
  const sumOverflowQuote = createQuoteRequest(snapshotWithKgPrice(5e11), {
    storage: makeMemoryStorage(),
  }).evaluateRequest({
    contact,
    items: [
      {
        id: 1,
        product: "میلگرد",
        quantity: "1",
        unit: "تن",
        dimensions: "",
        rebarDiameterMm: "",
        pieceOptionKey: "",
      },
      {
        id: 2,
        product: "میلگرد",
        quantity: "1",
        unit: "تن",
        dimensions: "",
        rebarDiameterMm: "",
        pieceOptionKey: "",
      },
    ],
    acceptDisclaimer: true,
  });
  assert.equal(sumOverflowQuote.items[0].approximateTotalRial, 5e15);
  assert.equal(sumOverflowQuote.totals.hasAnyPriced, false);
  assert.equal(sumOverflowQuote.totals.totalRial, 0);
  assert.equal(sumOverflowQuote.document.payableRial, 0);

  // totalRial (8.5e15) is safe, but totalRial + 10% VAT (9.35e15) exceeds MAX_SAFE_INTEGER.
  const payableOverflowQuote = createQuoteRequest(snapshotWithKgPrice(8.5e11, 0.1), {
    storage: makeMemoryStorage(),
  }).evaluateRequest({
    contact,
    items: [
      {
        id: 1,
        product: "میلگرد",
        quantity: "1",
        unit: "تن",
        dimensions: "",
        rebarDiameterMm: "",
        pieceOptionKey: "",
      },
    ],
    acceptDisclaimer: true,
  });
  assert.equal(payableOverflowQuote.totals.totalRial, 8.5e15);
  assert.equal(payableOverflowQuote.document.pricedItemCount, 0);
  assert.equal(payableOverflowQuote.document.payableRial, 0);

  // Finite safe total >= 1e15 rial computes exact VAT and produces empty words rather than truncated words.
  const largeSafeQuote = createQuoteRequest(snapshotWithKgPrice(2e11, 0.1), {
    storage: makeMemoryStorage(),
  }).evaluateRequest({
    contact,
    items: [
      {
        id: 1,
        product: "میلگرد",
        quantity: "1",
        unit: "تن",
        dimensions: "",
        rebarDiameterMm: "",
        pieceOptionKey: "",
      },
    ],
    acceptDisclaimer: true,
  });
  assert.equal(largeSafeQuote.document.totalRial, 2e15);
  assert.equal(largeSafeQuote.document.taxRial, 2e14);
  assert.equal(largeSafeQuote.document.payableRial, 2.2e15);
  assert.equal(rialToWords(largeSafeQuote.document.payableRial), "");
});
