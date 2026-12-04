import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { updateLocalPriceSnapshot } from "../scripts/lib/price-pipeline.mjs";

function fakeProductItem(index, titlePrefix = "میلگرد") {
  return {
    id: index + 1,
    title: `${titlePrefix} ${index + 1}`,
    price: 100_000 + index * 100,
    percent: 1,
    status: "same",
    updated_at: Math.floor(Date.now() / 1000),
    "meta-سایز": "12",
    "meta-استاندارد": "A1",
    "meta-گرید": "G1",
    "meta-طول شاخه": "12",
    "meta-حالت": "شاخه",
    "meta-وزن تقریبی": "10",
    "meta-محل تحویل": "کارخانه",
    "meta-واحد": "کیلوگرم",
    "meta-کارخانه": "کارخانه تست",
    "meta-ضخامت": "2",
    "meta-عرض": "1",
    "meta-طول": "6",
    "meta-رده": "40",
    "meta-چشمه": "5x5",
    "meta-ستون": "1",
  };
}

function fakeCatalogHtml({ length = 120, title = "تست", duplicateId = false, changeProducts, extraFactory } = {}) {
  const products = Array.from({ length }, (_, index) =>
    fakeProductItem(index, title),
  );
  if (duplicateId) products[1].id = products[0].id;
  changeProducts?.(products);
  const shopData = {
    title,
    products: [{ title: "کارخانه تست", productsitem: products }, ...(extraFactory ? [extraFactory] : [])],
    price_compare: { date: "1404/01/01", percent: 1, status: "same" },
  };
  const nextData = { props: { pageProps: { shopData } } };
  return `<html><body><script type="application/json" id="__NEXT_DATA__">${JSON.stringify(nextData)}</script></body></html>`;
}

async function withTempOutput(run) {
  const dir = await mkdtemp(join(tmpdir(), "price-workflow-"));
  const outputPath = join(dir, "catalog-prices.json");
  try {
    await run(outputPath);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test("price pipeline exposes only its three complete workflows", async () => {
  const pipeline = await import("../scripts/lib/price-pipeline.mjs");
  assert.deepEqual(Object.keys(pipeline).sort(), [
    "pullPriceSnapshot",
    "refreshAndPublishSnapshot",
    "updateLocalPriceSnapshot",
  ]);
});

test("local refresh hides parsing and transient retry behind one workflow", async () => {
  await withTempOutput(async (outputPath) => {
    let calls = 0;
    const warnings = [];
    const fetchImpl = async () => {
      calls += 1;
      if (calls < 3) {
        return new Response("Service Unavailable", { status: 503 });
      }
      return new Response(fakeCatalogHtml(), { status: 200 });
    };

    const { snapshot, diagnostics } = await updateLocalPriceSnapshot({
      outputPath,
      fetchImpl,
      onWarning: (message) => warnings.push(message),
    });

    assert.ok(calls > snapshot.catalogs.length, "the transient source must retry");
    assert.equal(diagnostics.fallbackCategories, 0);
    assert.equal(warnings.length, 0);
    assert.deepEqual(JSON.parse(await readFile(outputPath, "utf8")), snapshot);
  });
});

test("local refresh preserves retry-after, malformed-source, and no-fallback failure behavior", async () => {
  await withTempOutput(async (outputPath) => {
    let targetUrl;
    const targetAttempts = [];
    const fetchImpl = async (url) => {
      targetUrl ??= url;
      if (url !== targetUrl) {
        return new Response(fakeCatalogHtml(), { status: 200 });
      }

      targetAttempts.push(Date.now());
      switch (targetAttempts.length) {
        case 1:
          return new Response("Rate limited", {
            status: 429,
            headers: { "retry-after": "1" },
          });
        case 2:
          return new Response("<html>بدون داده ساختاریافته</html>", {
            status: 200,
          });
        case 3:
          return new Response(
            '<script id="__NEXT_DATA__">{invalid json</script>',
            { status: 200 },
          );
        default:
          return new Response("Not Found", { status: 404 });
      }
    };

    await assert.rejects(
      updateLocalPriceSnapshot({ outputPath, fetchImpl }),
      /HTTP 404/,
    );
    assert.equal(targetAttempts.length, 4);
    assert.ok(
      targetAttempts[1] - targetAttempts[0] >= 900,
      "retry-after: 1 must delay the next attempt by about one second",
    );
    await assert.rejects(readFile(outputPath, "utf8"), /ENOENT/);
  });
});

test("a missing factory product list cannot replace a previously complete category", async (t) => {
  t.mock.method(globalThis, "setTimeout", (fn) => {
    queueMicrotask(fn);
    return 0;
  });
  t.mock.method(console, "warn", () => {});

  await withTempOutput(async (outputPath) => {
    let targetUrl;
    const extraFactory = { title: "Second factory", productsitem: [fakeProductItem(120)] };
    const { snapshot: initial } = await updateLocalPriceSnapshot({
      outputPath,
      fetchImpl: async (url) => {
        targetUrl ??= url;
        return new Response(fakeCatalogHtml({ extraFactory }));
      },
    });
    const { snapshot, diagnostics } = await updateLocalPriceSnapshot({
      outputPath,
      fetchImpl: async (url) => new Response(fakeCatalogHtml({
        extraFactory: url === targetUrl ? { title: extraFactory.title } : extraFactory,
      })),
    });
    const [before] = initial.catalogs[0].categories;
    const [after] = snapshot.catalogs[0].categories;
    assert.equal(diagnostics.fallbackCategories, 1);
    assert.equal(after.carriedForward, true);
    assert.equal(after.fetchedAt, before.fetchedAt);
    assert.deepEqual(after.factories, before.factories);
  });
});

test("local refresh isolates an invalid category and preserves its legacy retrieval time across runs", async (t) => {
  t.mock.method(globalThis, "setTimeout", (fn) => {
    queueMicrotask(fn);
    return 0;
  });
  t.mock.method(console, "warn", () => {});

  await withTempOutput(async (outputPath) => {
    const allOkFetch = async () =>
      new Response(fakeCatalogHtml(), { status: 200 });
    const { snapshot: initial } = await updateLocalPriceSnapshot({
      outputPath,
      fetchImpl: allOkFetch,
    });
    assert.ok(initial.catalogs.length >= 8);

    const priorFetchedAt = "2026-07-01T10:00:00.000Z";
    initial.fetchedAt = priorFetchedAt;
    for (const catalog of initial.catalogs) {
      for (const category of catalog.categories) delete category.fetchedAt;
    }
    await writeFile(outputPath, JSON.stringify(initial));
    const priorCategory = initial.catalogs[0].categories.find((category) => category.id === "simple");

    const partialFailureFetch = async (url) => {
      const decoded = decodeURIComponent(url);
      if (decoded.includes("میلگرد-ساده")) {
        return new Response(fakeCatalogHtml({ duplicateId: true }), { status: 200 });
      }
      return new Response(fakeCatalogHtml(), { status: 200 });
    };

    for (let run = 0; run < 2; run += 1) {
      const { snapshot, diagnostics } = await updateLocalPriceSnapshot({
        outputPath,
        fetchImpl: partialFailureFetch,
        onWarning: () => {},
      });
      assert.equal(diagnostics.fallbackCategories, 1);
      assert.match(diagnostics.warnings[0].error, /شناسه ردیف تکراری/);
      assert.deepEqual(snapshot.catalogs[0].categories.find((category) => category.id === "simple"), {
        ...priorCategory,
        fetchedAt: priorFetchedAt,
        carriedForward: true,
      });
      const fresh = snapshot.catalogs[0].categories.find((category) => category.id === "ribbed");
      assert.ok(Date.parse(fresh.fetchedAt) > Date.parse(priorFetchedAt));
      assert.ok(Date.parse(fresh.fetchedAt) <= Date.parse(snapshot.fetchedAt));
      assert.equal(fresh.carriedForward, undefined);
      assert.deepEqual(JSON.parse(await readFile(outputPath, "utf8")), snapshot);
    }
  });
});

test("local refresh carries categories with missing price data but accepts explicit unavailable prices", async (t) => {
  t.mock.method(globalThis, "setTimeout", (fn) => {
    queueMicrotask(fn);
    return 0;
  });
  t.mock.method(console, "warn", () => {});

  await withTempOutput(async (outputPath) => {
    const { snapshot: prior } = await updateLocalPriceSnapshot({
      outputPath,
      fetchImpl: async () => new Response(fakeCatalogHtml()),
    });

    const changes = new Map([
      ["میلگرد-ساده", (rows) => {
        for (const row of rows) delete row.price;
      }],
      ["میلگرد-آجدار", ([row]) => { delete row["meta-واحد"]; }],
      ["میلگرد-استیل", ([row]) => { row.price = ""; }],
      ["میلگرد-آلیاژی", (rows) => {
        for (const [index, row] of rows.entries()) {
          row.price = index % 2 === 0 ? 0 : null;
          delete row["meta-واحد"];
        }
      }],
    ]);

    const { snapshot, diagnostics } = await updateLocalPriceSnapshot({
      outputPath,
      fetchImpl: async (url) => {
        const slug = decodeURIComponent(new URL(url).pathname).split("/")[2];
        return new Response(fakeCatalogHtml({ changeProducts: changes.get(slug) }));
      },
      onWarning: () => {},
    });

    assert.equal(diagnostics.fallbackCategories, 3);
    assert.equal(diagnostics.freshCategories, diagnostics.totalCategories - 3);
    const categories = new Map(snapshot.catalogs[0].categories.map((category) => [category.id, category]));
    for (const category of prior.catalogs[0].categories.filter(({ id }) => id !== "alloy")) {
      assert.deepEqual(categories.get(category.id), { ...category, carriedForward: true });
    }
    const unavailable = categories.get("alloy");
    assert.equal(unavailable.carriedForward, undefined);
    assert.ok(unavailable.factories.flatMap(({ rows }) => rows).every(({ price }) => price === null));
  });
});

test("local refresh aborts without overwriting disk when all categories fail despite a fallback snapshot", async (t) => {
  await withTempOutput(async (outputPath) => {
    const allOkFetch = async () =>
      new Response(fakeCatalogHtml(), { status: 200 });
    await updateLocalPriceSnapshot({
      outputPath,
      fetchImpl: allOkFetch,
    });
    const priorRaw = await readFile(outputPath, "utf8");

    t.mock.method(globalThis, "setTimeout", (fn) => {
      queueMicrotask(fn);
      return 0;
    });
    t.mock.method(console, "warn", () => {});

    const warnings = [];
    await assert.rejects(
      updateLocalPriceSnapshot({
        outputPath,
        fetchImpl: async () => new Response("Upstream down", { status: 503 }),
        onWarning: (message) => warnings.push(message),
      }),
      /هیچ‌یک از.*انتشار داده‌های قدیمی متوقف شد/,
    );

    assert.ok(warnings.length > 40);
    assert.equal(await readFile(outputPath, "utf8"), priorRaw);
  });
});

test("local refresh strips embedded newlines/tabs and fixes upstream رکیلوگرم typo", async () => {
  await withTempOutput(async (outputPath) => {
    const fetchImpl = async () => {
      const products = Array.from({ length: 120 }, (_, index) => ({
        ...fakeProductItem(index, "میلگرد \n ۱۸"),
        "meta-واحد": "رکیلوگرم",
        "meta-کارخانه": "کارخانه\tتست\r\nاصلی",
      }));
      const shopData = {
        title: "تست\nتیتر",
        products: [{ title: "کارخانه\r\nاصلی", productsitem: products }],
        price_compare: { date: "1404/01/01", percent: 1, status: "same" },
      };
      const nextData = { props: { pageProps: { shopData } } };
      return new Response(
        `<html><body><script type="application/json" id="__NEXT_DATA__">${JSON.stringify(nextData)}</script></body></html>`,
        { status: 200 },
      );
    };

    const { snapshot } = await updateLocalPriceSnapshot({
      outputPath,
      fetchImpl,
    });
    const firstFactory = snapshot.catalogs[0].categories[0].factories[0];
    assert.equal(firstFactory.name, "کارخانه اصلی");
    assert.equal(firstFactory.rows[0].title, "میلگرد ۱۸ 1");
    assert.equal(firstFactory.rows[0].unit, "کیلوگرم");
    assert.equal(firstFactory.rows[0].factory, "کارخانه تست اصلی");
  });
});
