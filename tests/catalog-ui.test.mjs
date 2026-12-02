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
const { RebarWeightCalculator } = await import(
  "../app/RebarWeightCalculator.tsx"
);
const App = (await import("../app/App.tsx")).default;
const { Breadcrumb } = await import("../app/Breadcrumb.tsx");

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

test("calculator rejects fractional branch quantities", async () => {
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
  const quantity = screen.getByRole("spinbutton", { name: "تعداد شاخه" });
  await user.clear(quantity);
  await user.type(quantity, "1.5");
  assert.equal(quantity.getAttribute("aria-invalid"), "true");
  assert.ok(screen.getByRole("alert"));
  assert.match(screen.getByText(/وزن تقریبی/).textContent, /—/);
});

test("calculator rejects zero or non-numeric diameter and length", async () => {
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

  // A sub-one millimetre diameter used to compute a silently wrong weight.
  const diameter = screen.getByRole("spinbutton", { name: "قطر (میلی‌متر)" });
  await user.clear(diameter);
  await user.type(diameter, "0.5");
  assert.equal(diameter.getAttribute("aria-invalid"), "true");
  assert.match(
    screen.getByRole("alert").textContent,
    /قطر باید حداقل ۱ میلی‌متر باشد/,
  );
  assert.match(screen.getByText(/وزن تقریبی/).textContent, /—/);

  await user.clear(diameter);
  await user.type(diameter, "16");
  assert.equal(diameter.getAttribute("aria-invalid"), "false");

  const length = screen.getByRole("spinbutton", { name: "طول هر شاخه (متر)" });
  await user.clear(length);
  await user.type(length, "0");
  assert.equal(length.getAttribute("aria-invalid"), "true");
  assert.match(
    screen.getByRole("alert").textContent,
    /طول هر شاخه باید عددی بزرگ‌تر از صفر باشد/,
  );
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
    { product: "میلگرد", dimensions: "محصول 1" },
    "the click hands the row's product and dimensions to the quote form",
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
    dimensions: "محصول 1",
  });
  newPageLoad();
});

test("a shared ?product= quote link still prefills the form", async () => {
  newPageLoad();
  window.history.replaceState(
    {},
    "",
    `/quote-process/?product=${encodeURIComponent("تیرآهن")}&dimensions=${encodeURIComponent("IPE 18")}`,
  );
  const { QuoteRequestForm } = await import("../app/QuoteRequestForm.tsx");
  render(React.createElement(QuoteRequestForm));

  await waitFor(() => {
    assert.equal(
      screen.getByRole("combobox", { name: "نوع محصول" }).value,
      "تیرآهن",
    );
    assert.equal(
      screen.getByRole("textbox", { name: "ابعاد، گرید یا استاندارد" }).value,
      "IPE 18",
    );
  });
  window.history.replaceState({}, "", "/");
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
