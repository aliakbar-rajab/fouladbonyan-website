import assert from "node:assert/strict";
import test, { afterEach } from "node:test";
import React from "react";
import { setupDomEnv } from "./helpers/dom-env.mjs";

// pretendToBeVisual supplies requestAnimationFrame, which the forms use to
// move focus.
setupDomEnv({ url: "https://example.test/", pretendToBeVisual: true });

const { act, cleanup, fireEvent, render, screen, waitFor, within } = await import(
  "@testing-library/react"
);
const userEvent = (await import("@testing-library/user-event")).default;
const { PriceCatalog } = await import("../app/CatalogPrices.tsx");
const { CategoryOverview } = await import("../app/CategoryOverview.tsx");
const { SteelPriceOverview } = await import("../app/SteelPriceOverview.tsx");
const { RebarWeightCalculator } = await import(
  "../app/RebarWeightCalculator.tsx"
);
const App = (await import("../app/App.tsx")).default;
const { Breadcrumb } = await import("../app/Breadcrumb.tsx");
const { buildOverviewSummaries, loadGroupCatalog, primeCatalogReader, resetCatalogReader } =
  await import("../app/catalog-reader.ts");
const { formatPersianNumber } = await import("../app/persian-numbers.mjs");

afterEach(cleanup);

const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

const row = (id, status, percent) => ({
  id,
  title: `محصول ${id}`,
  size: "16",
  standard: "A3",
  grade: "",
  branchLength: "12",
  form: "",
  approximateWeight: "20",
  delivery: "تهران",
  unit: "کیلوگرم",
  factory: "آزمایش",
  price: 60_000,
  percent,
  status,
  updatedAt: 1_700_000_000,
  updatedDate: "۱۴۰۲/۰۸/۲۳",
});

const category = (id, label, catalogRow) => ({
  id,
  label,
  groupingLabel: "کارخانه",
  specificationLabel: "استاندارد",
  sourceTitle: label,
  sourceUrl: "https://example.test/source",
  summary: {
    date: "امروز",
    min: 60_000,
    max: 60_000,
    average: 60_000,
    percent: catalogRow.percent,
    status: catalogRow.status,
  },
  filters: { sizes: ["16"], factories: ["آزمایش"] },
  factories: [
    {
      name: "آزمایش",
      updatedAt: 1_700_000_000,
      updatedDate: "۱۴۰۲/۰۸/۲۳",
      rows: [catalogRow],
    },
  ],
});

const catalog = {
  id: "rebar",
  label: "آزمایشی",
  initialCategoryId: "first",
  fetchedAt: "2026-07-27T10:00:00.000Z",
  sourceName: "منبع آزمایشی",
  sourceHome: "https://example.test/",
  taxRate: 0.1,
  categories: [
    category("first", "اول", row(1, "down", -2)),
    category("second", "دوم", row(2, "up", 3)),
  ],
};

const phoneHref = "tel:+982100000000";

for (const unit of ["شاخه", "برگ", "طاقه‌ای"]) {
  test(`the category range and every price statistic include the sales unit ${unit}`, () => {
    const data = category("first", "اول", { ...row(1, "same", 0), unit });
    const { container } = render(React.createElement(PriceCatalog, {
      catalog: { ...catalog, categories: [data] },
    }));

    const summary = container.querySelector(".rebar-summary");
    assert.ok(summary.querySelector("p:has(b)").textContent.includes(`تومان / ${unit}`));
    for (const stat of ["max", "min", "average"]) {
      assert.equal(summary.querySelector(`.is-${stat} small`).textContent, `تومان / ${unit}`);
    }
  });
}

test("the price summary dates its data and warns after a scheduled refresh is missed", (t) => {
  const fetchedAt = "2026-12-03T17:30:00Z"; // Thursday 21:00 in Tehran.
  const clock = t.mock.method(Date, "now", () => Date.parse("2026-12-04T10:00:00Z"));
  const props = { catalog: { ...catalog, fetchedAt } };
  const { container, rerender } = render(React.createElement(PriceCatalog, props));
  const summary = container.querySelector(".rebar-summary");
  assert.equal(summary.querySelector("time")?.dateTime, fetchedAt);
  assert.doesNotMatch(summary.textContent, /به‌روز نیستند|امروز/);

  clock.mock.mockImplementation(() => Date.parse("2026-12-05T03:30:00Z"));
  rerender(React.createElement(PriceCatalog, props));
  assert.match(summary.textContent, /قیمت‌ها به‌روز نیستند/);
});

test("the carried-forward category labels its own last retrieval time", () => {
  const fetchedAt = "2026-07-26T10:00:00.000Z";
  const data = { ...catalog.categories[0], fetchedAt, carriedForward: true };
  const { container } = render(React.createElement(PriceCatalog, {
    catalog: { ...catalog, categories: [data] },
  }));
  const summary = container.querySelector(".rebar-summary");
  assert.match(summary.textContent, /آخرین دریافت موفق/);
  assert.doesNotMatch(summary.textContent, /امروز/);
  assert.equal(summary.querySelector("time").dateTime, fetchedAt);
  assert.equal(container.querySelector(".price-source-card time").dateTime, fetchedAt);
});

test("category and home overviews identify carried-forward prices", () => {
  const fetchedAt = "2026-07-26T10:00:00.000Z";
  const data = { ...catalog.categories[0], fetchedAt, carriedForward: true };
  const snapshot = { ...catalog, catalogs: [{ ...catalog, categories: [data, catalog.categories[1]] }] };
  primeCatalogReader({ snapshot, overview: buildOverviewSummaries(snapshot) });
  try {
    const categoryOverview = render(React.createElement(CategoryOverview, { groupId: "rebar" }));
    const datedCells = categoryOverview.container.querySelectorAll(".overview-cell-price time");
    assert.equal(datedCells.length, 1);
    assert.equal(datedCells[0].dateTime, fetchedAt);
    assert.match(datedCells[0].parentElement.textContent, /آخرین دریافت موفق/);
    categoryOverview.unmount();

    const { container } = render(React.createElement(SteelPriceOverview));
    const markedRanges = [...container.querySelectorAll(".overview-cell-price")].filter(
      (cell) => cell.textContent.includes("از دریافت قبلی‌اند"),
    );
    assert.equal(markedRanges.length, 1);
  } finally {
    resetCatalogReader();
  }
});

/*
 * A category with more factory groups than the "show more" control keeps on
 * screen. Nine groups, one row each, so the row count is unambiguous.
 */
const wideCategory = () => {
  const names = Array.from({ length: 9 }, (_, index) => `کارخانه ${index + 1}`);
  return {
    ...category("wide", "پرتعداد", row(1, "up", 1)),
    id: "wide",
    filters: { sizes: ["16"], factories: names },
    factories: names.map((name, index) => ({
      name,
      updatedAt: 1_700_000_000,
      updatedDate: "۱۴۰۲/۰۸/۲۳",
      rows: [{ ...row(index + 1, "up", 1), factory: name }],
    })),
  };
};

const renderWide = () =>
  render(
    React.createElement(PriceCatalog, {
      catalog: {
        ...catalog,
        initialCategoryId: "wide",
        categories: [wideCategory()],
      },
      phoneHref,
    }),
  );

test("F14: every factory card and row renders visibly without collapsing mills behind display:none", async () => {
  const user = userEvent.setup({ document });
  renderWide();

  // All nine factory groups render visibly without .is-collapsed hiding.
  const cards = document.querySelectorAll(".factory-price-card");
  assert.equal(cards.length, 9);
  assert.equal(document.querySelectorAll("tbody tr.rebar-row-group").length, 9);
  assert.equal(document.querySelectorAll(".factory-price-card.is-collapsed").length, 0);

  // Quick mill filter bar exposes accessible buttons (never ?factory= links).
  const quickBar = document.querySelector(".mill-quick-bar");
  assert.ok(quickBar, "wide category should render a quick mill filter bar");
  assert.equal(quickBar.querySelectorAll("a").length, 0);

  const millTwoBtn = within(quickBar).getByRole("button", { name: "کارخانه 2" });
  await user.click(millTwoBtn);
  assert.equal(millTwoBtn.getAttribute("aria-pressed"), "true");
  assert.equal(document.querySelectorAll(".factory-price-card").length, 1);

  const allBtn = within(quickBar).getByRole("button", { name: /^همه/ });
  await user.click(allBtn);
  assert.equal(allBtn.getAttribute("aria-pressed"), "true");
  assert.equal(document.querySelectorAll(".factory-price-card").length, 9);
});

test("catalog category pages use truthful navigation-link semantics", () => {
  render(
    React.createElement(PriceCatalog, {
      catalog,
      phoneHref,
    }),
  );

  const navigation = screen.getByRole("navigation", { name: `نوع ${catalog.label}` });
  const links = within(navigation).getAllByRole("link");
  assert.equal(links[0].getAttribute("aria-current"), "page");
  assert.equal(links[1].getAttribute("aria-current"), null);
  assert.ok(links.every((link) => link.tabIndex === 0));
  assert.equal(navigation.querySelector('[role="tab"]'), null);
  assert.equal(navigation.querySelector("[aria-controls]"), null);
  assert.equal(screen.queryByRole("tabpanel"), null);

  for (const [index, link] of links.entries()) {
    assert.equal(
      link.getAttribute("href"),
      `/${catalog.id}/${catalog.categories[index].id}/`,
    );
  }
});

test("trend direction is textual and no fake chart is exposed", () => {
  render(
    React.createElement(PriceCatalog, {
      catalog,
      phoneHref,
    }),
  );

  const table = screen.getByRole("table");
  assert.match(within(table).getByText(/کاهش/).textContent, /کاهش/);
  assert.equal(within(table).queryByText("نمودار"), null);
  assert.equal(within(table).queryByLabelText("روند قیمت"), null);
});

test("catalog rows alternate between light and dark treatments", () => {
  const firstRow = row(1, "down", -2);
  const secondRow = row(2, "up", 3);
  const stripedCategory = category("striped", "راه‌راه", firstRow);
  stripedCategory.factories[0].rows = [firstRow, secondRow];

  render(
    React.createElement(PriceCatalog, {
      catalog: {
        ...catalog,
        initialCategoryId: "striped",
        categories: [stripedCategory],
      },
      phoneHref,
    }),
  );

  const rows = screen
    .getByRole("table")
    .querySelectorAll("tbody tr.rebar-row-group");
  assert.equal(rows.length, 2);
  assert.equal(rows[0].classList.contains("is-dark-row"), false);
  assert.equal(rows[1].classList.contains("is-dark-row"), true);
});

test("F4: a sub-one-percent move keeps its magnitude instead of showing zero", () => {
  const smallMove = row(3, "up", 0.14);
  render(
    React.createElement(PriceCatalog, {
      catalog: {
        ...catalog,
        initialCategoryId: "only",
        categories: [category("only", "آزمون", smallMove)],
      },
      phoneHref,
    }),
  );

  // Row-level نوسان cell: an upward arrow next to "۰٪" is self-contradictory.
  const changeCell = screen.getByRole("table").querySelector(".row-change");
  assert.match(changeCell.textContent, /افزایش ۰٫۱۴٪/);

  // Category-level stat card reads the same percent and must agree.
  assert.match(
    screen.getByText(/میزان نوسان روزانه/).closest("article").textContent,
    /افزایش ۰٫۱۴٪/,
  );
});

test("F4: a whole-number move is not padded with decimals", () => {
  render(
    React.createElement(PriceCatalog, {
      catalog: {
        ...catalog,
        initialCategoryId: "only",
        categories: [category("only", "آزمون", row(4, "down", -3))],
      },
      phoneHref,
    }),
  );

  const changeCell = screen.getByRole("table").querySelector(".row-change");
  assert.match(changeCell.textContent, /کاهش ۳٪/);
});

test("price movement cells apply normalized CSS tone classes rather than raw upstream status", () => {
  render(
    React.createElement(PriceCatalog, {
      catalog: {
        ...catalog,
        initialCategoryId: "only",
        categories: [category("only", "آزمون", row(5, "up", 155))],
      },
      phoneHref,
    }),
  );

  const changeCell = screen.getByRole("table").querySelector(".row-change");
  assert.equal(changeCell.classList.contains("is-unverified"), true);
  assert.equal(changeCell.classList.contains("is-up"), false);
  assert.equal(changeCell.textContent, "نیازمند بررسی");
});

test("F2: a search that is still loading does not report 'no products found'", async () => {
  render(React.createElement(App));
  await settle();

  const input = screen.getByRole("searchbox", { name: "جست‌وجوی محصول" });
  await act(async () => {
    fireEvent.change(input, { target: { value: "نیشابور" } });
  });

  // Submit and flush only the state that lands before submitSearch awaits the
  // catalog chunks. This is the in-flight window the user actually sees.
  act(() => {
    fireEvent.submit(input.closest("form"));
  });

  assert.match(
    document.body.textContent,
    /در حال جست‌وجوی «نیشابور»/,
    "the status region should say a search is running",
  );
  assert.doesNotMatch(
    document.body.textContent,
    /محصولی پیدا نشد/,
    "a search that has not resolved yet must not claim there are no products",
  );

  // Once the live catalogs land, the real result must be reported.
  await waitFor(() => {
    assert.match(document.body.textContent, /نتیجه برای «نیشابور» پیدا شد/);
  });
  assert.doesNotMatch(document.body.textContent, /محصولی پیدا نشد/);
});

test("catalog search makes every matching rebar category and row reachable", async () => {
  const { categories } = await loadGroupCatalog("rebar");
  const user = userEvent.setup({ document });
  const { container } = render(React.createElement(App));
  const input = screen.getByRole("searchbox", { name: "جست‌وجوی محصول" });
  await user.type(input, "میلگرد{Enter}");

  const results = await screen.findByRole("group", { name: "دسته‌های مطابق جست‌وجو" });
  assert.equal(within(results).getAllByRole("button").length, categories.length);
  const total = categories.flatMap((category) => category.factories.flatMap((factory) => factory.rows)).length;
  assert.match(container.querySelector(".search-status").textContent, new RegExp(formatPersianNumber(total)));

  for (const [index, category] of categories.entries()) {
    const rows = category.factories.flatMap((factory) => factory.rows);
    const button = within(results).getByRole("button", {
      name: `${category.label} (${formatPersianNumber(rows.length)})`,
    });
    if (index > 0) {
      button.focus();
      await user.keyboard("{Enter}");
      assert.equal(document.activeElement, button);
    }

    assert.equal(button.getAttribute("aria-pressed"), "true");
    const shownRows = [...container.querySelectorAll(".factory-price-list .rebar-row-group button")];
    assert.deepEqual(
      shownRows.map((row) => row.getAttribute("aria-label")).sort(),
      rows.map((row) => `جزئیات ${row.title}`).sort(),
    );
  }
});

test("calculator rejects fractional branch quantities on blur/submit and supports Persian & Arabic numerals", async () => {
  const user = userEvent.setup({ document });
  render(
    React.createElement(PriceCatalog, {
      catalog,
      phoneHref,
      sidebarExtra: React.createElement(RebarWeightCalculator),
    }),
  );

  await user.click(
    screen.getByRole("button", { name: /محاسبه وزن میلگرد/ }),
  );
  const diameter = screen.getByRole("textbox", { name: "قطر (میلی‌متر)" });
  const length = screen.getByRole("textbox", { name: "طول هر شاخه (متر)" });
  const quantity = screen.getByRole("textbox", { name: "تعداد شاخه" });

  assert.equal(diameter.getAttribute("type"), "text");
  assert.equal(diameter.getAttribute("inputmode"), "decimal");
  assert.equal(length.getAttribute("type"), "text");
  assert.equal(length.getAttribute("inputmode"), "decimal");
  assert.equal(quantity.getAttribute("type"), "text");
  assert.equal(quantity.getAttribute("inputmode"), "numeric");

  // Persian and Arabic numerals compute weight accurately inside <output>.
  const output = document.querySelector("#rebar-weight-calculator output");
  assert.ok(output, "calculator result should render in an <output> element");
  assert.equal(output.getAttribute("aria-live"), "polite");

  await user.clear(diameter);
  await user.type(diameter, "۱۶");
  await user.clear(length);
  await user.type(length, "١٢");
  await user.clear(quantity);
  await user.type(quantity, "۱۰");
  assert.match(output.textContent, /۱۸۹٫۶۳/);

  // Fractional Persian/Arabic branch count suppresses weight immediately,
  // waits for blur to show inline error (no premature keystroke alert).
  await user.clear(quantity);
  await user.type(quantity, "۱٫۵");
  assert.equal(quantity.getAttribute("aria-invalid"), "false");
  assert.equal(screen.queryByRole("alert"), null);
  assert.match(output.textContent, /—/);

  await user.tab();
  assert.equal(quantity.getAttribute("aria-invalid"), "true");
  assert.equal(screen.queryByRole("alert"), null, "errors must not flood role='alert'");
  const errorId = quantity.getAttribute("aria-describedby");
  assert.ok(errorId);
  assert.match(
    document.getElementById(errorId).textContent,
    /تعداد شاخه باید یک عدد صحیح مثبت باشد/,
  );

  // Fixing with an Arabic-Indic whole number clears the error on input.
  await user.clear(quantity);
  await user.type(quantity, "٢");
  assert.equal(quantity.getAttribute("aria-invalid"), "false");
  assert.equal(quantity.getAttribute("aria-describedby"), null);
  assert.match(output.textContent, /۳۷٫۹۳/);
});

test("calculator avoids premature errors while typing '0.5' and rejects invalid diameter and length on blur", async () => {
  const user = userEvent.setup({ document });
  render(
    React.createElement(PriceCatalog, {
      catalog,
      phoneHref,
      sidebarExtra: React.createElement(RebarWeightCalculator),
    }),
  );

  await user.click(
    screen.getByRole("button", { name: /محاسبه وزن میلگرد/ }),
  );
  const output = document.querySelector("#rebar-weight-calculator output");

  // Typing "0" on the way to "0.5" in length suppresses weight without yelling.
  const length = screen.getByRole("textbox", { name: "طول هر شاخه (متر)" });
  await user.clear(length);
  await user.type(length, "0");
  assert.equal(length.getAttribute("aria-invalid"), "false");
  assert.match(output.textContent, /—/);
  await user.type(length, ".5");
  assert.equal(length.getAttribute("aria-invalid"), "false");
  assert.doesNotMatch(output.textContent, /—/);

  // Leaving length at "٠" (Arabic zero) and blurring flags the error.
  await user.clear(length);
  await user.type(length, "٠");
  await user.tab();
  assert.equal(length.getAttribute("aria-invalid"), "true");
  const lengthErrorId = length.getAttribute("aria-describedby");
  assert.match(
    document.getElementById(lengthErrorId).textContent,
    /طول هر شاخه باید عددی بزرگ‌تر از صفر باشد/,
  );

  // A sub-one millimetre diameter (Persian decimal) is rejected on blur.
  const diameter = screen.getByRole("textbox", { name: "قطر (میلی‌متر)" });
  await user.clear(diameter);
  await user.type(diameter, "۰٫۵");
  await user.tab();
  assert.equal(diameter.getAttribute("aria-invalid"), "true");
  const diameterErrorId = diameter.getAttribute("aria-describedby");
  assert.match(
    document.getElementById(diameterErrorId).textContent,
    /قطر باید حداقل ۱ میلی‌متر باشد/,
  );
  assert.match(output.textContent, /—/);

  await user.clear(diameter);
  await user.type(diameter, "۱۶");
  assert.equal(diameter.getAttribute("aria-invalid"), "false");
});

test("a quote request grows and shrinks one item at a time", async () => {
  const user = userEvent.setup({ document });
  const { QuoteRequestForm } = await import("../app/QuoteRequestForm.tsx");
  render(React.createElement(QuoteRequestForm));
  await settle();

  // Item rows are fieldsets named by their legend; the form's <details> are
  // groups too, so count by name.
  const itemCards = () => screen.getAllByRole("group", { name: /^کالای / });
  assert.equal(itemCards().length, 1);

  await user.click(screen.getByRole("button", { name: /افزودن کالای جدید/ }));
  assert.equal(itemCards().length, 2);
  // The new row takes focus so the buyer can keep typing.
  await waitFor(() =>
    assert.equal(
      document.activeElement?.getAttribute("name"),
      "itemProduct-2",
    ),
  );

  await user.click(screen.getByRole("button", { name: "حذف کالای ۲" }));
  assert.equal(itemCards().length, 1);
  // The last row is never removable.
  assert.equal(screen.queryByRole("button", { name: /حذف کالای/ }), null);
});

/*
 * The row action used to be `<a href="/quote-process/?product=&dimensions=">`,
 * which minted one crawlable URL per price row -- 1,720 across the site. It is
 * form state, so it now rides in sessionStorage and the control is a button.
 * These tests pin all of that: the href is the one clean URL, the prefill still
 * arrives through storage, and the anchor is still an anchor.
 */
/*
 * Clicking the quote link really does start a navigation now -- that is the
 * point of it being an anchor -- and jsdom answers a cross-document navigation
 * by reporting "Not implemented" on its virtual console. Expected, and only
 * noise in the test output, so keep it out of the way while a click lands.
 */
async function withClickNavigation(run) {
  const original = console.error;
  console.error = () => {};
  try {
    return await run();
  } finally {
    console.error = original;
  }
}

const { QUOTE_HANDOFF_KEY, resetQuoteHandoffCache } =
  await import("../app/page-load-handoff.ts");
const { QUOTE_FORM_HREF } = await import("../app/site-route.ts");

/* Each test below stands for a separate page load. */
const newPageLoad = () => {
  resetQuoteHandoffCache();
  window.sessionStorage.clear();
};

const storedHandoff = () => {
  const raw = window.sessionStorage.getItem(QUOTE_HANDOFF_KEY);
  return raw ? JSON.parse(raw) : null;
};

test("the row quote action targets one clean, parameter-free URL", () => {
  assert.equal(QUOTE_FORM_HREF, "/quote-process/#quote-form");
});

test("every row's quote action is an anchor on the one clean URL", async () => {
  render(
    React.createElement(PriceCatalog, {
      catalog,
      phoneHref,
    }),
  );

  const quoteLinks = [...document.querySelectorAll(".row-quote-cell a")];
  assert.ok(quoteLinks.length > 0, "the row must still offer a quote action");

  for (const link of quoteLinks) {
    // A real destination, so a visitor without JavaScript still gets there and
    // middle-click still opens a tab.
    assert.equal(link.tagName, "A");
    assert.equal(link.getAttribute("href"), QUOTE_FORM_HREF);
  }

  // ...and every one of them is the *same* URL, not one per row.
  assert.equal(
    new Set(quoteLinks.map((link) => link.getAttribute("href"))).size,
    1,
    "the rows must share one href, not mint one apiece",
  );

  const anchorsWithQuoteParams = [...document.querySelectorAll("a[href]")].filter(
    (anchor) => /[?&](?:product|dimensions)=/.test(anchor.getAttribute("href")),
  );
  assert.deepEqual(
    anchorsWithQuoteParams.map((anchor) => anchor.getAttribute("href")),
    [],
    "no link anywhere in the catalog may carry quote prefill in its query string",
  );
});

test("a catalog row carries validated product details into the quote form", async () => {
  const user = userEvent.setup({ document });
  newPageLoad();

  render(
    React.createElement(PriceCatalog, {
      catalog,
      phoneHref,
    }),
  );

  const quoteLink = document.querySelector(".row-quote-cell a");
  let defaultPrevented = null;
  quoteLink.addEventListener("click", (event) => {
    defaultPrevented = event.defaultPrevented;
  });
  await withClickNavigation(() => user.click(quoteLink));

  assert.deepEqual(
    storedHandoff(),
    { product: "میلگرد", categoryId: "first", catalogRowId: 1, dimensions: "محصول 1" },
    "the click hands the row's category, product and dimensions to the quote form",
  );
  assert.equal(
    defaultPrevented,
    false,
    "the handler must not preventDefault: the browser does the navigating",
  );

  cleanup();
  // Deliberately a bare path: the prefill must survive without a query string.
  window.history.replaceState({}, "", "/quote-process/");
  const { QuoteRequestForm } = await import("../app/QuoteRequestForm.tsx");
  render(React.createElement(QuoteRequestForm));

  await waitFor(() => {
    assert.equal(
      screen.getByRole("combobox", { name: "نوع محصول" }).value,
      "میلگرد",
    );
    assert.equal(
      screen.getByRole("textbox", { name: "ابعاد، گرید یا استاندارد" }).value,
      "محصول 1",
    );
  });

  // Storage is drained by the read, so a genuine reload starts clean...
  assert.equal(window.sessionStorage.getItem(QUOTE_HANDOFF_KEY), null);
  cleanup();
  resetQuoteHandoffCache(); // ...which is what a fresh document looks like.
  render(React.createElement(QuoteRequestForm));
  await settle();
  assert.equal(
    screen.getByRole("textbox", { name: "ابعاد، گرید یا استاندارد" }).value,
    "",
  );
  window.history.replaceState({}, "", "/");
});

/*
 * React StrictMode runs an effect, tears it down and runs it again. The first
 * version of this handoff drained storage on that first run, the teardown
 * cancelled the frame that would have applied the prefill, and the second run
 * found nothing -- the field arrived empty in a real browser while this suite
 * stayed green. Re-reading must be stable within one page load.
 */
test("the prefill survives a remount of the quote form", async () => {
  newPageLoad();
  const { writeQuoteHandoff } = await import("../app/page-load-handoff.ts");
  writeQuoteHandoff({ product: "نبشی", dimensions: "نبشی 6" });
  window.history.replaceState({}, "", "/quote-process/");

  const { QuoteRequestForm } = await import("../app/QuoteRequestForm.tsx");
  render(React.createElement(QuoteRequestForm));
  await settle();
  cleanup();

  // Same document, second mount: storage is already drained, so this can only
  // pass if the read is cached for the life of the page load.
  assert.equal(window.sessionStorage.getItem(QUOTE_HANDOFF_KEY), null);
  render(React.createElement(QuoteRequestForm));
  await waitFor(() => {
    assert.equal(
      screen.getByRole("combobox", { name: "نوع محصول" }).value,
      "نبشی",
    );
    assert.equal(
      screen.getByRole("textbox", { name: "ابعاد، گرید یا استاندارد" }).value,
      "نبشی 6",
    );
  });
  window.history.replaceState({}, "", "/");
});

test("the quote action is reachable and activatable from the keyboard", async () => {
  const user = userEvent.setup({ document });
  newPageLoad();

  render(
    React.createElement(PriceCatalog, {
      catalog,
      phoneHref,
    }),
  );

  const quoteLink = document.querySelector(".row-quote-cell a");
  quoteLink.focus();
  assert.equal(
    document.activeElement,
    quoteLink,
    "the quote action must be focusable",
  );
  // A distinct accessible name per row: every row's link reads
  // "افزودن به درخواست", which would be indistinguishable in a link list.
  assert.match(
    quoteLink.getAttribute("aria-label"),
    /محصول 1/,
    "each row's link must name the row it belongs to",
  );

  await withClickNavigation(() => user.keyboard("{Enter}"));
  assert.deepEqual(storedHandoff(), {
    product: "میلگرد",
    categoryId: "first",
    catalogRowId: 1,
    dimensions: "محصول 1",
  });
  newPageLoad();
});

/*
 * A modified click is the browser's to handle: it opens a new tab, and the
 * handler must not stand in the way of that. The handoff is still written --
 * session storage is copied into the tab a link opens, so the new tab arrives
 * prefilled just as the old ?product= URL used to.
 */
test("a modifier-click still opens normally and still hands off the prefill", async () => {
  const user = userEvent.setup({ document });
  newPageLoad();

  render(
    React.createElement(PriceCatalog, {
      catalog,
      phoneHref,
    }),
  );

  const quoteLink = document.querySelector(".row-quote-cell a");
  let defaultPrevented = null;
  quoteLink.addEventListener("click", (event) => {
    defaultPrevented = event.defaultPrevented;
  });

  await user.keyboard("{Control>}");
  await withClickNavigation(() => user.click(quoteLink));
  await user.keyboard("{/Control}");

  assert.equal(
    defaultPrevented,
    false,
    "a ctrl-click must reach the browser untouched",
  );
  assert.deepEqual(storedHandoff(), {
    product: "میلگرد",
    categoryId: "first",
    catalogRowId: 1,
    dimensions: "محصول 1",
  });
  newPageLoad();
});

test("a fractional شاخه quantity is rejected instead of producing a printed quote with a mismatched total", async () => {
  const user = userEvent.setup({ document });
  const { QuoteRequestForm } = await import("../app/QuoteRequestForm.tsx");
  render(React.createElement(QuoteRequestForm));
  await settle();

  await user.type(
    screen.getByRole("textbox", { name: "نام و نام خانوادگی" }),
    "کاربر آزمایشی",
  );
  await user.type(
    screen.getByRole("textbox", { name: "شماره تماس" }),
    "09121234567",
  );
  await user.type(
    screen.getByRole("textbox", { name: "شهر مقصد" }),
    "تهران",
  );
  await user.selectOptions(
    screen.getByRole("combobox", { name: "نوع محصول" }),
    "میلگرد",
  );
  await user.selectOptions(
    document.querySelector('[name="itemUnit-1"]'),
    "شاخه",
  );
  const quantityInput = document.querySelector('[name="itemQuantity-1"]');
  await user.clear(quantityInput);
  await user.type(quantityInput, "2.5");
  await user.click(
    screen.getByRole("checkbox", { name: "متن بالا را خواندم و می‌پذیرم." }),
  );

  await user.click(
    screen.getByRole("button", { name: "آماده‌سازی پیش‌فاکتور" }),
  );

  assert.match(
    screen.getByText("مقدار تقریبی کالای ۱ برای واحد شاخه باید عدد صحیح باشد.")
      .textContent,
    /عدد صحیح باشد/,
  );
  assert.equal(document.activeElement, quantityInput);
  assert.equal(
    screen.queryByRole("region", { name: "پیش‌نویس برآورد آماده چاپ" }),
    null,
    "an invalid submission must not produce a printed quote document",
  );
});

test("editing a still-invalid quantity does not clear its error, and the message names the right item", async () => {
  /*
   * The form-level onChange fires after the item's own handler for the same
   * event, and it used to re-validate item fields with no idea which item it
   * was looking at -- always index 0 and always تن. It therefore overwrote the
   * correct message with one that named کالای ۱, and cleared the error on a
   * fractional شاخه quantity (valid in tons) that submit went on rejecting.
   */
  const user = userEvent.setup({ document });
  const { QuoteRequestForm } = await import("../app/QuoteRequestForm.tsx");
  render(React.createElement(QuoteRequestForm));
  await settle();

  await user.click(screen.getByRole("button", { name: "افزودن کالای جدید" }));
  await user.selectOptions(
    document.querySelector('[name="itemProduct-2"]'),
    "میلگرد",
  );
  await user.selectOptions(document.querySelector('[name="itemUnit-2"]'), "شاخه");
  const quantity = document.querySelector('[name="itemQuantity-2"]');
  await user.clear(quantity);
  await user.type(quantity, "2.5");

  await user.click(
    screen.getByRole("button", { name: "آماده‌سازی پیش‌فاکتور" }),
  );
  const message = "مقدار تقریبی کالای ۲ برای واحد شاخه باید عدد صحیح باشد.";
  assert.ok(screen.getByText(message), "submit must reject a fractional شاخه");

  // Editing it to another fractional value leaves it just as invalid.
  await user.clear(quantity);
  await user.type(quantity, "3.5");
  assert.ok(
    screen.getByText(message),
    "the error must survive an edit that does not fix it",
  );
  assert.equal(quantity.getAttribute("aria-invalid"), "true");

  // Emptying it names the item the reader is actually looking at.
  await user.clear(quantity);
  assert.ok(
    screen.getByText("مقدار تقریبی کالای ۲ را وارد کنید."),
    "the message must name کالای ۲, not کالای ۱",
  );

  // A whole number is accepted, so live validation still clears.
  await user.type(quantity, "4");
  assert.equal(screen.queryByText(message), null);
  assert.equal(quantity.getAttribute("aria-invalid"), "false");
});

test("value added tax is one control for the whole category, not one per factory", async () => {
  /*
   * Every factory card used to render its own switch labelled "ارزش افزوده در
   * قیمت‌های {factory}" while all of them drove a single shared state, so
   * flipping one re-priced all of them and the label promised a scope the
   * control never had.
   */
  renderWide();

  const switches = screen.getAllByRole("switch");
  assert.equal(switches.length, 1, "one VAT switch per category");
  assert.match(
    switches[0].getAttribute("aria-label"),
    /^نمایش قیمت‌های .+ با ارزش افزوده$/,
    "the label must not claim a single factory's scope",
  );

  const priceOf = () => document.querySelector(".row-price").textContent;
  const before = priceOf();
  await act(async () => {
    fireEvent.click(switches[0]);
  });
  assert.equal(screen.getAllByRole("switch")[0].getAttribute("aria-checked"), "true");
  assert.notEqual(priceOf(), before, "prices must move with the switch");
});

/*
 * Until this test existed, every fixture row in this file was priced, so the
 * invariant CONTEXT.md states most explicitly -- a `Price unavailable` row
 * stays in the table, reads «تماس بگیرید», and shows no price unit -- was
 * never rendered by anything.
 */
test("a Price unavailable row keeps its place, names no price, and shows no unit", async () => {
  const unpriced = { ...row(2, "same", 0), id: 2, price: null };
  const mixed = {
    ...category("mixed", "ترکیبی", row(1, "up", 1)),
    factories: [
      {
        name: "آزمایش",
        updatedAt: 1_700_000_000,
        updatedDate: "۱۴۰۲/۰۸/۲۳",
        rows: [row(1, "up", 1), unpriced],
      },
    ],
  };
  render(
    React.createElement(PriceCatalog, {
      catalog: { ...catalog, initialCategoryId: "mixed", categories: [mixed] },
      phoneHref,
    }),
  );

  const cells = [...document.querySelectorAll(".row-price")];
  assert.equal(cells.length, 2, "the unpriced row stays visible in the table");

  const [priced, unavailable] = cells;
  assert.match(priced.textContent, /۶۰٬۰۰۰/);
  assert.match(priced.textContent, /تومان \/ کیلوگرم/);
  assert.ok(!priced.classList.contains("is-call"));

  assert.match(unavailable.textContent, /تماس بگیرید/);
  assert.ok(
    unavailable.classList.contains("is-call"),
    "the cell's colour must agree with its text",
  );
  assert.doesNotMatch(
    unavailable.textContent,
    /تومان|کیلوگرم/,
    "an unavailable row must not show a price unit",
  );

  // The VAT switch re-prices the table; it must not invent a price here.
  await act(async () => {
    fireEvent.click(screen.getAllByRole("switch")[0]);
  });
  assert.match(
    [...document.querySelectorAll(".row-price")][1].textContent,
    /^تماس بگیرید$/,
  );
});

test("a filter this category does not offer is ignored rather than held invisibly", async () => {
  /*
   * `?factory=X` is a valid link for the category that sells X and meaningless
   * on any other. Held as filter state anyway, it emptied the table and put ۱
   * on the active-filter badge while the <select> beside it fell back to
   * displaying "همه کارخانه‌ها" -- a page contradicting itself with no way to
   * see which filter was to blame.
   */
  render(
    React.createElement(PriceCatalog, {
      catalog,
      phoneHref,
      requestedView: {
        requestId: 1,
        categoryId: "first",
        factory: "کارخانه‌ای که اینجا نیست",
        size: "۹۹۹",
      },
    }),
  );
  await settle();

  assert.equal(
    screen.getByRole("combobox", { name: "کارخانه" }).value,
    "",
    "an unmatched factory must not be held while the select shows همه",
  );
  assert.equal(screen.getByRole("combobox", { name: "سایز" }).value, "");
  assert.equal(
    screen.getByRole("button", { name: "حذف تمامی فیلترها" }).disabled,
    true,
    "no filter is active, so there is nothing to clear",
  );
  assert.equal(
    screen.queryByText("قیمتی با این مشخصات پیدا نشد."),
    null,
    "the full catalog is what a stale link should land on",
  );
});

test("a filter this category does offer is still applied from the link", async () => {
  render(
    React.createElement(PriceCatalog, {
      catalog,
      phoneHref,
      requestedView: {
        requestId: 1,
        categoryId: "first",
        factory: "آزمایش",
        size: "16",
      },
    }),
  );
  await settle();

  assert.equal(
    screen.getByRole("combobox", { name: "کارخانه" }).value,
    "آزمایش",
  );
  assert.equal(screen.getByRole("combobox", { name: "سایز" }).value, "16");
  assert.equal(
    screen.getByRole("button", { name: "حذف تمامی فیلترها" }).disabled,
    false,
  );
});

test("a breadcrumb trail whose crumbs repeat a label still renders one item each", () => {
  /*
   * /beam/beam/, /angle/angle/, /channel/channel/ and /profile/box-profile/
   * all name their leaf exactly what they name their group, so keying the
   * trail by label collided two crumbs on four shipped pages.
   */
  const consoleError = console.error;
  const complaints = [];
  console.error = (...args) => complaints.push(String(args[0]));

  try {
    render(
      React.createElement(Breadcrumb, {
        items: [
          { label: "صفحه اصلی", href: "/" },
          { label: "تیرآهن", href: "/beam/" },
          { label: "تیرآهن" },
        ],
      }),
    );
  } finally {
    console.error = consoleError;
  }

  assert.deepEqual(complaints, []);
  const crumbs = screen.getAllByRole("listitem");
  assert.equal(crumbs.length, 3);
  assert.equal(crumbs[2].getAttribute("aria-current"), "page");
  // The middle crumb keeps its link; only the leaf drops to plain text.
  assert.equal(within(crumbs[1]).getByRole("link").getAttribute("href"), "/beam/");
  assert.equal(within(crumbs[2]).queryByRole("link"), null);
});

test("pipe inch fraction sizes sort in ascending order in both the filter select and price table", () => {
  const rawSizes = ["1", "1/2", "1,1/4", "1/4", "1,1/2", "1/8", "2", "3", "3/4", "4"];
  const pipeCategory = {
    ...category("seamless-pipe", "لوله مانیسمان", row(1, "same", 0)),
    filters: { sizes: rawSizes, factories: ["آزمایش"] },
    factories: [
      {
        name: "آزمایش",
        updatedAt: 1_700_000_000,
        updatedDate: "۱۴۰۲/۰۸/۲۳",
        rows: rawSizes.map((size, index) => ({
          ...row(index + 1, "same", 0),
          size,
        })),
      },
    ],
  };

  render(
    React.createElement(PriceCatalog, {
      catalog: {
        ...catalog,
        id: "pipe",
        label: "لوله",
        initialCategoryId: "seamless-pipe",
        categories: [pipeCategory],
      },
    }),
  );

  const expected = ["1/8", "1/4", "1/2", "3/4", "1", "1,1/4", "1,1/2", "2", "3", "4"];
  const sizeOptions = Array.from(
    screen.getByRole("combobox", { name: "سایز" }).querySelectorAll("option"),
  )
    .map((option) => option.value)
    .filter(Boolean);
  assert.deepEqual(sizeOptions, expected);

  const tableSizes = Array.from(
    document.querySelectorAll('tbody td[data-label="سایز"]'),
  ).map((cell) => cell.textContent.trim());
  assert.deepEqual(tableSizes, [
    "۱/۸",
    "۱/۴",
    "۱/۲",
    "۳/۴",
    "۱",
    "۱,۱/۴",
    "۱,۱/۲",
    "۲",
    "۳",
    "۴",
  ]);
});

test("QuoteRequestForm accepts Persian and Arabic numerals, uses native constraints, and avoids alert flooding", async () => {
  const user = userEvent.setup({ document });
  const { QuoteRequestForm } = await import("../app/QuoteRequestForm.tsx");
  render(React.createElement(QuoteRequestForm));
  await settle();

  const productSelect = document.querySelector('[name="itemProduct-1"]');
  const quantityInput = document.querySelector('[name="itemQuantity-1"]');
  const fullNameInput = document.querySelector('[name="fullName"]');
  const phoneInput = document.querySelector('[name="phone"]');
  const destinationInput = document.querySelector('[name="destination"]');
  const disclaimerInput = document.querySelector('[name="acceptDisclaimer"]');

  // F-03: Persian/Arabic-friendly text inputs instead of type="number".
  assert.equal(quantityInput.getAttribute("type"), "text");
  assert.equal(quantityInput.getAttribute("inputmode"), "decimal");

  // F-12: Native constraints + initial aria-invalid="false".
  assert.equal(productSelect.required, true);
  assert.equal(quantityInput.required, true);
  assert.equal(fullNameInput.required, true);
  assert.equal(fullNameInput.minLength, 3);
  assert.equal(phoneInput.required, true);
  assert.equal(destinationInput.required, true);
  assert.equal(disclaimerInput.required, true);
  assert.equal(fullNameInput.getAttribute("aria-invalid"), "false");
  assert.equal(quantityInput.getAttribute("aria-invalid"), "false");

  // Tabbing through untouched required fields does not show premature errors.
  fullNameInput.focus();
  await user.tab();
  assert.equal(fullNameInput.getAttribute("aria-invalid"), "false");
  assert.equal(document.getElementById("quote-name-error"), null);

  // Typing an invalid value and blurring shows inline error without role="alert"
  // and syncs native custom validity.
  await user.type(fullNameInput, "ع");
  assert.equal(fullNameInput.getAttribute("aria-invalid"), "false");
  await user.tab();
  assert.equal(fullNameInput.getAttribute("aria-invalid"), "true");
  assert.equal(fullNameInput.validity.valid, false);
  assert.equal(screen.queryByRole("alert"), null);
  assert.ok(document.getElementById("quote-name-error"));

  // Fixing clears error and validity immediately on input.
  await user.clear(fullNameInput);
  await user.type(fullNameInput, "علی رضایی");
  assert.equal(fullNameInput.getAttribute("aria-invalid"), "false");
  assert.equal(fullNameInput.validity.valid, true);

  // Persian & Arabic numerals work for phone, quantity, and rebar diameter.
  await user.type(phoneInput, "٠٩١٢١٢٣٤٥٦٧");
  await user.type(destinationInput, "اصفهان");
  await user.selectOptions(productSelect, "میلگرد");
  await user.selectOptions(document.querySelector('[name="itemUnit-1"]'), "شاخه");
  assert.equal(quantityInput.getAttribute("inputmode"), "numeric");

  const diameterInput = document.querySelector('[name="itemRebarDiameter-1"]');
  assert.ok(diameterInput);
  assert.equal(diameterInput.getAttribute("type"), "text");
  assert.equal(diameterInput.getAttribute("inputmode"), "decimal");
  await user.type(diameterInput, "۱۶");
  await user.type(quantityInput, "١٠");
  await user.click(disclaimerInput);

  await user.click(
    screen.getByRole("button", { name: "آماده‌سازی پیش‌فاکتور" }),
  );
  assert.ok(
    screen.getByRole("region", { name: "پیش‌فاکتور آماده چاپ" }),
    "Arabic/Persian numerals must produce a valid pre-invoice document",
  );
  assert.equal(
    document.querySelector('[data-row-field="quantity"]')?.textContent?.trim(),
    "۱۰",
  );
  assert.equal(screen.queryByRole("alert"), null);
});

test("editing a complaint removes the copyable draft even when the next submission is invalid", async () => {
  const { ComplaintForm } = await import("../app/ComplaintForm.tsx");
  const { container } = render(React.createElement(ComplaintForm));
  const form = container.querySelector("form");
  for (const [name, value] of Object.entries({
    fullName: "کاربر آزمایشی",
    phone: "09121234567",
    subject: "موضوع اولیه",
    description: "این توضیح اولیه شکایت کاربر آزمایشی است.",
  })) {
    fireEvent.change(form.elements.namedItem(name), { target: { value } });
  }
  fireEvent.submit(form);
  assert.ok(screen.getByRole("button", { name: /کپی/ }));

  fireEvent.change(form.elements.namedItem("subject"), { target: { value: "موضوع جدید" } });
  assert.ok(!screen.queryByRole("button", { name: /کپی/ }), "editing clears the copy button");
  fireEvent.change(form.elements.namedItem("description"), { target: { value: "" } });
  fireEvent.submit(form);
  assert.equal(form.elements.namedItem("description").getAttribute("aria-invalid"), "true");
  assert.equal(screen.queryByText("پیش‌نویس شکایت یا پیگیری"), null);
});

test("ComplaintForm syncs required/minLength/validity, conditional reference, and Persian/Arabic phones without alert flooding", async () => {
  const user = userEvent.setup({ document });
  const { ComplaintForm } = await import("../app/ComplaintForm.tsx");
  render(React.createElement(ComplaintForm));

  const requestType = document.querySelector('[name="requestType"]');
  const fullName = document.querySelector('[name="fullName"]');
  const phone = document.querySelector('[name="phone"]');
  const reference = document.querySelector('[name="reference"]');
  const subject = document.querySelector('[name="subject"]');
  const description = document.querySelector('[name="description"]');

  assert.equal(fullName.required, true);
  assert.equal(fullName.minLength, 3);
  assert.equal(phone.required, true);
  assert.equal(reference.required, false);
  assert.equal(subject.required, true);
  assert.equal(description.required, true);
  assert.equal(description.minLength, 20);
  assert.equal(fullName.getAttribute("aria-invalid"), "false");

  // Switching to follow-up makes reference required dynamically.
  await user.selectOptions(requestType, "پیگیری شکایت");
  assert.equal(reference.required, true);

  // Submitting empty form flags invalid controls without flooding role="alert".
  await user.click(
    screen.getByRole("button", { name: "بررسی و آماده‌سازی متن" }),
  );
  assert.equal(screen.queryByRole("alert"), null);
  assert.equal(fullName.getAttribute("aria-invalid"), "true");
  assert.equal(reference.getAttribute("aria-invalid"), "true");
  assert.equal(document.activeElement, fullName);

  // Switching back to new complaint clears the reference requirement and error.
  await user.selectOptions(requestType, "ثبت شکایت جدید");
  assert.equal(reference.required, false);
  assert.equal(reference.getAttribute("aria-invalid"), "false");
  assert.equal(reference.validity.valid, true);

  // Filling valid values (including Arabic-Indic phone digits) prepares the draft.
  await user.type(fullName, "محمد رضایی");
  await user.type(phone, "٠٩١٢١٢٣٤٥٦٧");
  await user.type(subject, "پیگیری سفارش");
  await user.type(description, "شرح کامل و دقیق مشکل جهت بررسی واحد مدیریت ارسال می‌شود.");
  await user.click(
    screen.getByRole("button", { name: "بررسی و آماده‌سازی متن" }),
  );
  assert.ok(screen.getByText("پیش‌نویس شکایت یا پیگیری"));
});

test("App wraps site search in <search> and exposes dynamic submit button label", async () => {
  const { default: App } = await import("../app/App.tsx");
  render(React.createElement(App));

  const searchLandmark = document.querySelector("search");
  assert.ok(searchLandmark, "site search should be wrapped in a native <search> landmark");
  const form = searchLandmark.querySelector("form.site-search");
  assert.ok(form);
  assert.equal(form.getAttribute("role"), null, "redundant role='search' should be removed");

  const input = form.querySelector('input[type="search"]');
  assert.equal(input.getAttribute("name"), "q");
  assert.equal(input.getAttribute("enterkeyhint"), "search");

  const submitBtn = form.querySelector('button[type="submit"]');
  assert.equal(
    submitBtn.getAttribute("aria-label"),
    null,
    "submit button must not override dynamic text with a static aria-label",
  );
  assert.equal(submitBtn.textContent.trim(), "جست‌وجو");
});

test("forms and calculator stylesheets use :user-invalid parity and field-sizing: content", async () => {
  const { readFile } = await import("node:fs/promises");
  const [formsCss, rebarCss] = await Promise.all([
    readFile(new URL("../app/globals/forms.css", import.meta.url), "utf8"),
    readFile(new URL("../app/globals/rebar.css", import.meta.url), "utf8"),
  ]);

  assert.match(formsCss, /\.form-grid\s+:is\(:user-invalid,\s*\[aria-invalid="true"\]\)/);
  assert.match(
    formsCss,
    /\.quote-sheet\s+:is\(input:not\(\[type="checkbox"\]\),\s*select,\s*textarea\):is\(:user-invalid,\s*\[aria-invalid="true"\]\)/,
  );
  assert.match(
    formsCss,
    /\.quote-summary\s+:is\(input:not\(\[type="checkbox"\]\),\s*textarea\):is\(:user-invalid,\s*\[aria-invalid="true"\]\)/,
  );
  assert.match(rebarCss, /\.calculator-fields\s+input:is\(:user-invalid,\s*\[aria-invalid="true"\]\)/);
  assert.match(rebarCss, /\.calculator-fields\s+input\s*\{[^}]*color:\s*var\(--ink\);/s);

  // F-27: field-sizing: content on textareas (fixed width, bounded block size) and unit select.
  assert.match(
    formsCss,
    /\.form-grid\s+textarea,\s*\.prepared-request\s+textarea\s*\{[^}]*field-sizing:\s*content;[^}]*width:\s*100%;[^}]*height:\s*auto;[^}]*min-block-size:\s*3lh;[^}]*max-block-size:\s*14lh;/s,
  );
  assert.match(
    formsCss,
    /\.quote-sheet\s+textarea\s*\{[^}]*field-sizing:\s*content;[^}]*width:\s*100%;[^}]*height:\s*auto;[^}]*min-block-size:\s*3lh;[^}]*max-block-size:\s*14lh;/s,
  );
  assert.match(
    formsCss,
    /\.quote-sheet\s+\.quote-qty-control\s+select\s*\{[^}]*field-sizing:\s*content;[^}]*width:\s*auto;[^}]*max-inline-size:\s*20ch;/s,
  );
});

test("F-13, F-15, F-31: icons, disclosures, table scroll regions, and invoice semantics stay accessible", async () => {
  const user = userEvent.setup({ document });
  const icons = await import("../app/icons.tsx");
  const { QuoteDocument } = await import("../app/QuoteDocument.tsx");

  // Every decorative icon omits role="img", hides from AT, and sets focusable="false".
  for (const [name, exported] of Object.entries(icons)) {
    if (typeof exported !== "function") continue;
    const { container, unmount } = render(React.createElement(exported));
    const svg = container.querySelector("svg");
    assert.ok(svg, `${name} should render an <svg>`);
    assert.equal(svg.getAttribute("role"), null, `${name} must not mix role="img" with aria-hidden`);
    assert.equal(svg.getAttribute("aria-hidden"), "true");
    assert.equal(svg.getAttribute("focusable"), "false");
    unmount();
  }

  // Catalog table rows use CSS mask chevrons (no inline SVGs), omit dangling aria-controls,
  // and expose keyboard-focusable table-scroll regions + role="group" quick bar.
  renderWide();
  const quickBar = document.querySelector(".mill-quick-bar");
  assert.equal(quickBar.tagName, "DIV");
  assert.equal(quickBar.getAttribute("role"), "group");

  const tableScroll = document.querySelector(".table-scroll");
  assert.equal(tableScroll.getAttribute("tabindex"), "0");
  assert.equal(tableScroll.getAttribute("role"), "region");
  const labelledBy = tableScroll.getAttribute("aria-labelledby");
  assert.ok(labelledBy && document.getElementById(labelledBy)?.tagName === "CAPTION");

  const expandButton = document.querySelector(".row-expand-cell button");
  assert.equal(expandButton.querySelector("svg"), null, "row chevron should render via CSS mask");
  assert.equal(expandButton.getAttribute("aria-expanded"), "false");
  assert.equal(expandButton.getAttribute("aria-controls"), null);
  await user.click(expandButton);
  assert.equal(expandButton.getAttribute("aria-expanded"), "true");
  const detailId = expandButton.getAttribute("aria-controls");
  assert.ok(detailId && document.getElementById(detailId));

  // Collapsed RebarWeightCalculator omits dangling aria-controls until opened.
  cleanup();
  render(
    React.createElement(PriceCatalog, {
      catalog,
      phoneHref,
      sidebarExtra: React.createElement(RebarWeightCalculator),
    }),
  );
  const calcToggle = screen.getByRole("button", { name: /محاسبه وزن میلگرد/ });
  assert.equal(calcToggle.getAttribute("aria-controls"), null);
  await user.click(calcToggle);
  assert.equal(calcToggle.getAttribute("aria-controls"), "rebar-weight-calculator");

  // QuoteDocument table includes caption, column scopes, and aria-hidden blank filler rows.
  cleanup();
  render(
    React.createElement(QuoteDocument, {
      quote: {
        number: "۱۴۰۵-۰۱-۰۰۱",
        date: "۱۴۰۵/۰۱/۱۰",
        fullName: "کاربر نمونه",
        destination: "تهران",
        phone: "09120000000",
        items: [{ productLabel: "میلگرد", dimensions: "۱۶", quantity: "2", unit: "تن", unitPriceRial: 1000, totalRial: 2000 }],
        totalRial: 2000,
        taxRate: 0.1,
        taxRial: 200,
        netTotalRial: 2200,
        notes: "",
      },
    }),
  );
  const invTable = document.querySelector(".inv-table");
  assert.ok(invTable.querySelector("caption"));
  assert.ok([...invTable.querySelectorAll("thead th")].every((th) => th.getAttribute("scope") === "col"));
  const blankRows = invTable.querySelectorAll('tbody tr[aria-hidden="true"]');
  assert.ok(blankRows.length > 0);
});
