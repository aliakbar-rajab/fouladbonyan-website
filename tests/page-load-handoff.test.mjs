import assert from "node:assert/strict";
import test, { afterEach } from "node:test";
import { setupDomEnv } from "./helpers/dom-env.mjs";

setupDomEnv({ url: "https://example.test/" });

const {
  CATALOG_FILTER_HANDOFF_KEY,
  QUOTE_HANDOFF_KEY,
  onPrerenderActivate,
  resetCatalogFilterHandoffCache,
  resetQuoteHandoffCache,
  takeCatalogFilterHandoff,
  takeQuoteHandoff,
  writeCatalogFilterHandoff,
  writeQuoteHandoff,
} = await import("../app/page-load-handoff.ts");

afterEach(() => {
  window.sessionStorage.clear();
  resetQuoteHandoffCache();
  resetCatalogFilterHandoffCache();
  window.history.replaceState({}, "", "/");
});

test("quote handoff drains sessionStorage once per load and stays stable across StrictMode re-reads", () => {
  writeQuoteHandoff({ product: "میلگرد", dimensions: "میلگرد ۱۸" });

  assert.deepEqual(takeQuoteHandoff(), {
    product: "میلگرد",
    dimensions: "میلگرد ۱۸",
  });
  assert.equal(window.sessionStorage.getItem(QUOTE_HANDOFF_KEY), null);
  assert.deepEqual(takeQuoteHandoff(), {
    product: "میلگرد",
    dimensions: "میلگرد ۱۸",
  });
});

test("writing a new quote handoff invalidates the in-memory cache immediately", () => {
  writeQuoteHandoff({ product: "میلگرد", dimensions: "میلگرد ۱۴" });
  assert.deepEqual(takeQuoteHandoff(), {
    product: "میلگرد",
    dimensions: "میلگرد ۱۴",
  });

  writeQuoteHandoff({ product: "تیرآهن", dimensions: "IPE 18" });
  assert.deepEqual(takeQuoteHandoff(), {
    product: "تیرآهن",
    dimensions: "IPE 18",
  });
});

test("quote handoff normalizes whitespace, caps dimensions at 240 chars, and checks product names", () => {
  const longText = "  میلگرد\n\t۱۸  " + "x".repeat(260);
  window.history.replaceState(
    {},
    "",
    `/quote-process/?product=${encodeURIComponent("محصول نامعتبر")}&dimensions=${encodeURIComponent(longText)}`,
  );

  const fromUrl = takeQuoteHandoff();
  assert.ok(fromUrl);
  assert.equal(fromUrl.product, "");
  assert.equal(fromUrl.dimensions.length, 240);
  assert.ok(fromUrl.dimensions.startsWith("میلگرد ۱۸ x"));

  resetQuoteHandoffCache();
  window.history.replaceState(
    {},
    "",
    `/quote-process/?product=${encodeURIComponent("محصول نامعتبر")}&dimensions=${encodeURIComponent("   \n\t  ")}`,
  );
  assert.equal(takeQuoteHandoff(), null);
});

test("quote handoff gives sessionStorage precedence over legacy URL query params", () => {
  writeQuoteHandoff({ product: "نبشی", dimensions: "نبشی ۵" });
  window.history.replaceState(
    {},
    "",
    `/quote-process/?product=${encodeURIComponent("تیرآهن")}&dimensions=${encodeURIComponent("IPE 16")}`,
  );

  assert.deepEqual(takeQuoteHandoff(), {
    product: "نبشی",
    dimensions: "نبشی ۵",
  });
  // StrictMode second call still keeps sessionStorage precedence after drain.
  assert.deepEqual(takeQuoteHandoff(), {
    product: "نبشی",
    dimensions: "نبشی ۵",
  });
});

test("quote handoff ignores malformed sessionStorage payloads and falls back to URL query", () => {
  window.sessionStorage.setItem(QUOTE_HANDOFF_KEY, "{not-json");
  window.history.replaceState(
    {},
    "",
    `/quote-process/?product=${encodeURIComponent("تیرآهن")}&dimensions=${encodeURIComponent("IPE 20")}`,
  );

  assert.deepEqual(takeQuoteHandoff(), {
    product: "تیرآهن",
    dimensions: "IPE 20",
  });
});

test("catalog filter handoff enforces group/category match, invalidates on write, and falls back to URL query", () => {
  writeCatalogFilterHandoff({
    groupId: "rebar",
    categoryId: "ribbed",
    factory: "ذوب آهن",
  });

  assert.equal(takeCatalogFilterHandoff("beam", "beam"), null);
  assert.equal(window.sessionStorage.getItem(CATALOG_FILTER_HANDOFF_KEY), null);
  assert.equal(takeCatalogFilterHandoff("rebar", "simple"), null);
  assert.deepEqual(takeCatalogFilterHandoff("rebar", "ribbed"), {
    factory: "ذوب آهن",
  });

  // New write invalidates cache immediately and takes precedence over URL params.
  writeCatalogFilterHandoff({
    groupId: "rebar",
    categoryId: "ribbed",
    size: "16",
  });
  window.history.replaceState({}, "", "/rebar/ribbed/?factory=کویر&size=14");
  assert.deepEqual(takeCatalogFilterHandoff("rebar", "ribbed"), {
    size: "16",
  });

  // Without a matching stored handoff, URL query fallback applies and drops empty values.
  resetCatalogFilterHandoffCache();
  window.sessionStorage.clear();
  window.history.replaceState({}, "", "/rebar/ribbed/?factory=&size=18");
  assert.deepEqual(takeCatalogFilterHandoff("rebar", "ribbed"), {
    size: "18",
  });
});

test("handoffs degrade gracefully when sessionStorage throws", () => {
  const originalDescriptor = Object.getOwnPropertyDescriptor(
    window,
    "sessionStorage",
  );
  Object.defineProperty(window, "sessionStorage", {
    configurable: true,
    get() {
      throw new Error("SecurityError");
    },
  });

  try {
    assert.doesNotThrow(() =>
      writeQuoteHandoff({ product: "میلگرد", dimensions: "۱۶" }),
    );
    assert.doesNotThrow(() =>
      writeCatalogFilterHandoff({
        groupId: "rebar",
        categoryId: "ribbed",
        factory: "فایکو",
      }),
    );
    assert.equal(takeQuoteHandoff(), null);
    assert.equal(takeCatalogFilterHandoff("rebar", "ribbed"), null);
  } finally {
    if (originalDescriptor) {
      Object.defineProperty(window, "sessionStorage", originalDescriptor);
    }
  }
});

test("handoffs stay untouched while document.prerendering is true and activate on prerenderingchange", () => {
  let prerendering = true;
  Object.defineProperty(document, "prerendering", {
    configurable: true,
    get: () => prerendering,
  });

  try {
    writeCatalogFilterHandoff({
      groupId: "rebar",
      categoryId: "ribbed",
      factory: "ذوب آهن",
    });
    writeQuoteHandoff({ product: "میلگرد", dimensions: "میلگرد ۱۶" });

    assert.equal(takeCatalogFilterHandoff("rebar", "ribbed"), null);
    assert.equal(takeQuoteHandoff(), null);
    assert.ok(
      window.sessionStorage.getItem(CATALOG_FILTER_HANDOFF_KEY),
      "prerender read must not drain catalog filter handoff",
    );
    assert.ok(
      window.sessionStorage.getItem(QUOTE_HANDOFF_KEY),
      "prerender read must not drain quote handoff",
    );

    let activated = 0;
    let activatedFilter = null;
    let activatedQuote = null;
    const cancel = onPrerenderActivate(() => {
      activated += 1;
      activatedFilter = takeCatalogFilterHandoff("rebar", "ribbed");
      activatedQuote = takeQuoteHandoff();
    });

    prerendering = false;
    document.dispatchEvent(new window.Event("prerenderingchange"));
    document.dispatchEvent(new window.Event("prerenderingchange"));
    cancel();

    assert.equal(activated, 1, "onPrerenderActivate must fire once");
    assert.deepEqual(activatedFilter, { factory: "ذوب آهن" });
    assert.deepEqual(activatedQuote, {
      product: "میلگرد",
      dimensions: "میلگرد ۱۶",
    });
    assert.equal(window.sessionStorage.getItem(CATALOG_FILTER_HANDOFF_KEY), null);
    assert.equal(window.sessionStorage.getItem(QUOTE_HANDOFF_KEY), null);
  } finally {
    delete document.prerendering;
  }
});
