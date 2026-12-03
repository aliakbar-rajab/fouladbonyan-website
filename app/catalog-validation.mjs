/**
 * The Catalog snapshot contract: what a payload must be before it may replace
 * the stored snapshot (Worker ingest), be written to disk (fetch, pull) or be
 * built into the site (validate). There is one contract, not a family of
 * options: the expected catalogs and categories — ids, labels, order and
 * initial categories — are read from catalog-taxonomy.mjs here, rather than
 * being re-derived from the scrape config and passed in by each caller, which
 * made the "every expected category" half of the rule optional and dragged
 * build tooling into the Worker bundle.
 *
 * Everything this file imports is bundled into the price-refresh Worker;
 * tests/worker-deploy-paths.test.mjs keeps the Worker's deploy trigger in step
 * with that import closure.
 */
import { catalogGroups } from "./catalog-taxonomy.mjs";
import { isPricedRow, summarisePricedRows } from "./catalog-pricing.mjs";
import { MAX_RELIABLE_TREND_PERCENT } from "./catalog-trend.mjs";

const VALID_STATUSES = new Set(["up", "down", "same", "unverified"]);

export function isRecord(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isHttpsUrl(value) {
  return (
    typeof value === "string" &&
    value.startsWith("https://") &&
    URL.canParse(value)
  );
}

function assert(condition, message) {
  if (!condition) throw new Error(`داده قیمت نامعتبر است: ${message}`);
}

function validateTrend(status, percent, location) {
  assert(Number.isFinite(percent), `${location}.percent عدد معتبر نیست`);
  assert(VALID_STATUSES.has(status), `${location}.status معتبر نیست`);
  assert(
    Math.abs(percent) <= MAX_RELIABLE_TREND_PERCENT || status === "unverified",
    `${location} با نوسان غیرعادی باید برای بررسی علامت‌گذاری شود (unverified)`,
  );
}

function validateSummary(summary, location, rows) {
  assert(isRecord(summary), `${location}.summary وجود ندارد`);
  for (const field of ["min", "max", "average", "percent"]) {
    assert(
      Number.isFinite(summary[field]),
      `${location}.summary.${field} عدد معتبر نیست`,
    );
  }
  validateTrend(summary.status, summary.percent, `${location}.summary`);

  const pricedRows = rows.filter(isPricedRow);
  if (!pricedRows.length) {
    assert(
      summary.min === 0 && summary.max === 0 && summary.average === 0,
      `${location} بدون قیمت باید خلاصه صفر داشته باشد`,
    );
    return;
  }

  assert(summary.min > 0, `${location}.summary.min باید مثبت باشد`);
  assert(
    summary.max >= summary.min,
    `${location}.summary.max از min کمتر است`,
  );
  assert(
    summary.average >= summary.min && summary.average <= summary.max,
    `${location}.summary.average خارج از بازه است`,
  );

  // The summary must agree with the rows it summarises. Without this, a scraper
  // that rounds or rescales the numbers publishes prices that appear nowhere in
  // the table, and every check above still passes.
  const expected = summarisePricedRows(pricedRows);
  assert(
    summary.min === expected.min,
    `${location}.summary.min با ارزان‌ترین ردیف (${expected.min}) برابر نیست: ${summary.min}`,
  );
  assert(
    summary.max === expected.max,
    `${location}.summary.max با گران‌ترین ردیف (${expected.max}) برابر نیست: ${summary.max}`,
  );
  assert(
    Math.abs(summary.average - expected.average) <= 1,
    `${location}.summary.average با میانگین ردیف‌ها (${expected.average}) همخوان نیست: ${summary.average}`,
  );
}

export function validateCatalogCategory(category, location, snapshotFetchedAt) {
  assert(isRecord(category), `${location} شیء نیست`);
  for (const field of ["id", "label", "groupingLabel", "specificationLabel"]) {
    assert(
      typeof category[field] === "string" && category[field].trim(),
      `${location}.${field} خالی است`,
    );
  }
  if (category.fetchedAt !== undefined || category.carriedForward === true) {
    assert(
      typeof category.fetchedAt === "string" &&
        Number.isFinite(Date.parse(category.fetchedAt)) &&
        (snapshotFetchedAt === undefined ||
          Date.parse(category.fetchedAt) <= Date.parse(snapshotFetchedAt)),
      `${location}.fetchedAt معتبر نیست`,
    );
  }
  assert(
    category.carriedForward === undefined ||
      typeof category.carriedForward === "boolean",
    `${location}.carriedForward معتبر نیست`,
  );
  // sourceUrl is rendered straight into an href (unlike sourceHome, which
  // never reaches markup), so it gets the same scheme check as sourceHome
  // rather than just a non-empty-string check.
  assert(
    isHttpsUrl(category.sourceUrl),
    `${location}.sourceUrl معتبر نیست`,
  );
  assert(Array.isArray(category.factories), `${location}.factories آرایه نیست`);
  assert(category.factories.length > 0, `${location}.factories خالی است`);

  const factoryNames = new Set();
  const rowIds = new Set();
  const rows = [];
  category.factories.forEach((factory, factoryIndex) => {
    const factoryLocation = `${location}.factories[${factoryIndex}]`;
    assert(isRecord(factory), `${factoryLocation} شیء نیست`);
    assert(
      typeof factory.name === "string" &&
        factory.name.trim() &&
        !/[\r\n]/.test(factory.name),
      `${factoryLocation}.name خالی است یا خط جدید دارد`,
    );
    assert(
      !factoryNames.has(factory.name),
      `${location} گروه تکراری «${factory.name}» دارد`,
    );
    factoryNames.add(factory.name);
    assert(Array.isArray(factory.rows), `${factoryLocation}.rows آرایه نیست`);
    assert(factory.rows.length > 0, `${factoryLocation}.rows خالی است`);

    factory.rows.forEach((row, rowIndex) => {
      const rowLocation = `${factoryLocation}.rows[${rowIndex}]`;
      assert(isRecord(row), `${rowLocation} شیء نیست`);
      assert(
        Number.isSafeInteger(row.id) && row.id > 0,
        `${rowLocation}.id معتبر نیست`,
      );
      assert(
        !rowIds.has(row.id),
        `${location} شناسه ردیف تکراری ${row.id} دارد`,
      );
      rowIds.add(row.id);
      assert(
        typeof row.title === "string" &&
          row.title.trim() &&
          !/[\r\n]/.test(row.title),
        `${rowLocation}.title خالی است یا خط جدید دارد`,
      );
      for (const field of ["size", "unit", "factory"]) {
        assert(
          typeof row[field] === "string" && !/[\r\n]/.test(row[field]),
          `${rowLocation}.${field} رشته معتبر نیست یا خط جدید دارد`,
        );
      }
      assert(
        row.price === null ||
          (Number.isFinite(row.price) && Number(row.price) > 0),
        `${rowLocation}.price معتبر نیست`,
      );
      validateTrend(row.status, row.percent, rowLocation);
      assert(
        Number.isFinite(row.updatedAt) && row.updatedAt >= 0,
        `${rowLocation}.updatedAt معتبر نیست`,
      );
      rows.push(row);
    });
  });

  assert(isRecord(category.filters), `${location}.filters وجود ندارد`);
  assert(
    Array.isArray(category.filters.factories),
    `${location}.filters.factories آرایه نیست`,
  );
  assert(
    Array.isArray(category.filters.sizes),
    `${location}.filters.sizes آرایه نیست`,
  );
  const filterFactories = new Set(category.filters.factories);
  assert(
    factoryNames.size === filterFactories.size &&
      factoryNames.isSubsetOf(filterFactories),
    `${location}.filters.factories با گروه‌ها همخوان نیست`,
  );
  const rowSizes = new Set(rows.map((row) => row.size).filter(Boolean));
  const filterSizes = new Set(category.filters.sizes);
  assert(
    rowSizes.size === filterSizes.size &&
      rowSizes.isSubsetOf(filterSizes),
    `${location}.filters.sizes با ردیف‌ها همخوان نیست`,
  );
  validateSummary(category.summary, location, rows);
}

function validateEnvelope(payload, location) {
  assert(isRecord(payload), `${location} شیء نیست`);
  assert(
    typeof payload.fetchedAt === "string" &&
      Number.isFinite(Date.parse(payload.fetchedAt)),
    `${location}.fetchedAt معتبر نیست`,
  );
  assert(
    typeof payload.sourceName === "string" && payload.sourceName.trim(),
    `${location}.sourceName خالی است`,
  );
  assert(
    isHttpsUrl(payload.sourceHome),
    `${location}.sourceHome معتبر نیست`,
  );
  assert(
    Number.isFinite(payload.taxRate) &&
      payload.taxRate >= 0 &&
      payload.taxRate <= 1,
    `${location}.taxRate معتبر نیست`,
  );
}

function validateAgainstTaxonomy(payload) {
  assert(
    payload.catalogs.length === catalogGroups.length,
    "تعداد کاتالوگ‌ها با قرارداد منبع همخوان نیست",
  );
  catalogGroups.forEach((group, index) => {
    const actual = payload.catalogs[index];
    assert(actual.id === group.id, `کاتالوگ ${group.id} جابه‌جا شده است`);
    assert(
      actual.label === group.label,
      `برچسب کاتالوگ ${group.id} با قرارداد منبع همخوان نیست`,
    );
    assert(
      actual.initialCategoryId === group.initialCategoryId,
      `دسته آغازین کاتالوگ ${group.id} با قرارداد منبع همخوان نیست`,
    );
    assert(
      actual.categories.length === group.subcategories.length &&
        group.subcategories.every(
          (expected, categoryIndex) =>
            actual.categories[categoryIndex].id === expected.id &&
            actual.categories[categoryIndex].label === expected.label,
        ),
      `دسته‌های کاتالوگ ${group.id} با قرارداد منبع همخوان نیست`,
    );
  });
}

/**
 * Throws unless `payload` is a complete, publishable Catalog snapshot: every
 * catalog and category the taxonomy expects, in its order, each internally
 * consistent. Returns the payload unchanged.
 */
export function validateCatalogSnapshot(payload) {
  validateEnvelope(payload, "catalog");
  assert(Array.isArray(payload.catalogs), "catalog.catalogs آرایه نیست");
  assert(payload.catalogs.length > 0, "catalog.catalogs خالی است");
  const catalogIds = new Set();
  payload.catalogs.forEach((catalog, catalogIndex) => {
    const location = `catalog.catalogs[${catalogIndex}]`;
    assert(isRecord(catalog), `${location} شیء نیست`);
    assert(
      typeof catalog.id === "string" && catalog.id.trim(),
      `${location}.id خالی است`,
    );
    assert(!catalogIds.has(catalog.id), `شناسه کاتالوگ ${catalog.id} تکراری است`);
    catalogIds.add(catalog.id);
    assert(
      typeof catalog.label === "string" && catalog.label.trim(),
      `${location}.label خالی است`,
    );
    assert(
      typeof catalog.initialCategoryId === "string",
      `${location}.initialCategoryId معتبر نیست`,
    );
    assert(Array.isArray(catalog.categories), `${location}.categories آرایه نیست`);
    assert(catalog.categories.length > 0, `${location}.categories خالی است`);
    catalog.categories.forEach((category, categoryIndex) =>
      validateCatalogCategory(
        category,
        `${location}.categories[${categoryIndex}]`,
        payload.fetchedAt,
      ),
    );
  });
  validateAgainstTaxonomy(payload);
  return payload;
}
