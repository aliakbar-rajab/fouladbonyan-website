import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test, { afterEach } from "node:test";
import { setupDomEnv } from "./helpers/dom-env.mjs";

const dom = setupDomEnv({ url: "https://example.test/" });
const mediaListeners = new Map();
let mobileViewportMatches = false;
dom.window.matchMedia = (query) => {
  const isMobileQuery = query === "(max-width: 900px)";
  return {
    media: query,
    get matches() {
      return isMobileQuery ? mobileViewportMatches : false;
    },
    onchange: null,
    addEventListener: (_type, listener) => {
      if (!mediaListeners.has(query)) mediaListeners.set(query, new Set());
      mediaListeners.get(query).add(listener);
    },
    removeEventListener: (_type, listener) => {
      mediaListeners.get(query)?.delete(listener);
    },
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  };
};

function setMobileViewportMatches(matches) {
  mobileViewportMatches = matches;
  const listeners = mediaListeners.get("(max-width: 900px)");
  if (!listeners) return;
  for (const listener of [...listeners]) {
    listener({ matches, media: "(max-width: 900px)" });
  }
}

const { act, cleanup, render, screen, waitFor } = await import(
  "@testing-library/react"
);
const userEvent = (await import("@testing-library/user-event")).default;
const { interpretSiteRoute } = await import("../app/site-route.ts");
const { loadPageElement, pageElement } = await import("../app/site-page-element.tsx");

// What static-entry/main.tsx does: read the route off the address bar and the
// root's data attributes, and render the element the Site page module builds.
const renderPage = () =>
  render(
    pageElement(
      interpretSiteRoute({
        pathname: window.location.pathname,
        dataset: document.getElementById("root")?.dataset,
      }),
    ),
  );
const {
  buildMenuCatalog,
  loadCatalogSnapshot,
  loadGroupCatalog,
  primeCatalogReader,
  resetCatalogReader,
} = await import("../app/catalog-reader.ts");
const {
  CATALOG_FILTER_HANDOFF_KEY,
  resetCatalogFilterHandoffCache,
} = await import("../app/page-load-handoff.ts");

const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

const addRoot = (initialCategory, initialSubcategory) => {
  const root = document.createElement("div");
  root.id = "root";
  if (initialCategory) root.dataset.initialCategory = initialCategory;
  if (initialSubcategory) root.dataset.initialSubcategory = initialSubcategory;
  document.body.append(root);
};

afterEach(() => {
  cleanup();
  document.getElementById("root")?.remove();
  window.sessionStorage.clear();
  resetCatalogFilterHandoffCache();
  window.history.replaceState({}, "", "/");
  mobileViewportMatches = false;
  document.body.style.overflow = "";
});

function dispatchClick(element) {
  const event = new window.MouseEvent("click", {
    bubbles: true,
    cancelable: true,
  });
  element.dispatchEvent(event);
  return event;
}

/*
 * Regression coverage for the mega menu being a dead end on the homepage:
 * group/subcategory links are real <a href> navigations, while factory and size
 * quick-picks are buttons that carry the selected filter via sessionStorage and
 * navigate cleanly to the canonical target page without minting `?factory=` or
 * `?size=` crawlable links.
 */

test("the homepage mega menu keeps subcategory links crawlable and renders factory/size quick-picks as sessionStorage buttons", async () => {
  addRoot();
  renderPage();
  await settle();

  const user = userEvent.setup({ document });
  await user.click(screen.getByRole("button", { name: "قیمت روز محصولات" }));

  const subcategoryLink = await waitFor(() =>
    screen.getByRole("link", { name: /قیمت میلگرد آجدار/ }),
  );
  assert.equal(subcategoryLink.getAttribute("href"), "/rebar/ribbed/");
  assert.equal(dispatchClick(subcategoryLink).defaultPrevented, false);

  assert.equal(
    document.querySelectorAll(".mega-rebar-factories a, .mega-rebar-sizes a")
      .length,
    0,
    "factory and size quick-picks must not render parameterised <a> links",
  );

  const factoryButton = document.querySelector(".mega-rebar-factories button");
  assert.ok(factoryButton, "expected at least one factory button in the mega menu");
  assert.equal(factoryButton.getAttribute("type"), "button");

  const sizeButton = document.querySelector(".mega-rebar-sizes button");
  assert.ok(sizeButton, "expected at least one size button in the mega menu");
  assert.equal(sizeButton.getAttribute("type"), "button");

  await user.click(factoryButton);
  const stored = JSON.parse(
    window.sessionStorage.getItem(CATALOG_FILTER_HANDOFF_KEY),
  );
  assert.equal(stored.groupId, "rebar");
  assert.equal(stored.categoryId, "ribbed");
  assert.ok(stored.factory, "clicking a factory button must record its factory filter");
});

test("a mega-menu group link switches the panel on a plain click and opens normally on a modifier click", async () => {
  /*
   * These switch which group the open panel is showing, so a plain click is
   * intercepted -- but they are anchors pointing at a real page, and they used
   * to preventDefault unconditionally. That killed ctrl/cmd/shift-click on a
   * control that advertises a destination in the status bar, while
   * middle-click (which never reaches an onClick handler) opened the tab all
   * along, so the two gestures disagreed.
   */
  addRoot();
  renderPage();
  await settle();

  const user = userEvent.setup({ document });
  await user.click(screen.getByRole("button", { name: "قیمت روز محصولات" }));

  const beamLink = await waitFor(() =>
    document
      .querySelector(".mega-other-products")
      .querySelector('a[href="/beam/"]'),
  );
  assert.ok(beamLink, "expected a group link for تیرآهن");

  for (const modifier of ["ctrlKey", "metaKey", "shiftKey", "altKey"]) {
    const event = new window.MouseEvent("click", {
      bubbles: true,
      cancelable: true,
      [modifier]: true,
    });
    beamLink.dispatchEvent(event);
    assert.equal(
      event.defaultPrevented,
      false,
      `a ${modifier} click must be left to the browser`,
    );
  }

  await act(async () => {
    assert.equal(dispatchClick(beamLink).defaultPrevented, true);
  });
  await waitFor(() =>
    assert.equal(beamLink.getAttribute("aria-current"), "true"),
  );
  assert.ok(
    document.querySelector(".mega-rebar-types").textContent.includes("تیرآهن"),
    "a plain click must switch the panel to that group",
  );
});

test("landing on a subcategory page after a MegaMenu filter handoff applies the filter on mount", async () => {
  const catalog = await loadGroupCatalog("rebar");
  const ribbed = catalog.categories.find((category) => category.id === "ribbed");
  const factory = ribbed.filters.factories[0];
  assert.ok(factory, "test fixture requires at least one rebar factory");

  window.sessionStorage.setItem(
    CATALOG_FILTER_HANDOFF_KEY,
    JSON.stringify({ groupId: "rebar", categoryId: "ribbed", factory }),
  );
  window.history.replaceState({}, "", "/rebar/ribbed/");
  addRoot("rebar", "ribbed");
  renderPage();
  await settle();

  await waitFor(() => {
    assert.equal(screen.getByLabelText("کارخانه").value, factory);
  });
  assert.equal(
    window.sessionStorage.getItem(CATALOG_FILTER_HANDOFF_KEY),
    null,
    "the one-shot handoff must be cleared once consumed",
  );
});

test("landing on a subcategory page with a ?factory= query param applies it as the initial filter", async () => {
  const catalog = await loadGroupCatalog("rebar");
  const ribbed = catalog.categories.find((category) => category.id === "ribbed");
  const factory = ribbed.filters.factories[0];
  assert.ok(factory, "test fixture requires at least one rebar factory");

  window.history.replaceState(
    {},
    "",
    `/rebar/ribbed/?factory=${encodeURIComponent(factory)}`,
  );
  addRoot("rebar", "ribbed");
  renderPage();
  await settle();

  await waitFor(() => {
    assert.equal(screen.getByLabelText("کارخانه").value, factory);
  });
});

test("switching groups in a primed MegaMenu does not download the full catalog snapshot", async () => {
  const full = JSON.parse(
    await readFile(new URL("../app/data/catalog-prices.json", import.meta.url), "utf8"),
  );
  const menu = await buildMenuCatalog(full);

  try {
    resetCatalogReader();
    primeCatalogReader({ menu });

    window.history.replaceState({}, "", "/contact/");
    addRoot();
    render(
      await loadPageElement(
        interpretSiteRoute({
          pathname: window.location.pathname,
          dataset: document.getElementById("root")?.dataset,
        }),
      ),
    );
    await settle();

    const user = userEvent.setup({ document });
    await user.click(screen.getByRole("button", { name: "قیمت روز محصولات" }));

    const beamLink = document
      .querySelector(".mega-other-products")
      .querySelector('a[href="/beam/"]');
    const pipeLink = document
      .querySelector(".mega-other-products")
      .querySelector('a[href="/pipe/"]');
    assert.ok(beamLink && pipeLink);

    await act(async () => {
      dispatchClick(beamLink);
    });
    await settle();
    assert.ok(
      document.querySelector(".mega-rebar-types").textContent.includes("تیرآهن"),
    );

    await act(async () => {
      dispatchClick(pipeLink);
    });
    await settle();
    assert.ok(
      document.querySelector(".mega-rebar-types").textContent.includes("لوله"),
    );

    assert.equal(
      loadCatalogSnapshot.getCached(),
      undefined,
      "switching MegaMenu groups on a primed page must not load the full catalog snapshot",
    );
  } finally {
    resetCatalogReader();
  }
});

test("desktop MegaMenu exposes native popover markup, marks the current home route, and falls back to Escape + focus return when Popover is absent", async () => {
  addRoot();
  renderPage();
  await settle();

  const homeLink = document.querySelector('#primary-navigation a[href="/"]');
  assert.equal(
    homeLink?.getAttribute("aria-current"),
    "page",
    "homepage primary nav link must carry aria-current='page'",
  );

  const trigger = screen.getByRole("button", { name: "قیمت روز محصولات" });
  const panel = document.getElementById("product-navigation");
  assert.ok(panel, "expected desktop #product-navigation panel");
  assert.equal(trigger.getAttribute("popovertarget"), "product-navigation");
  assert.equal(panel.getAttribute("popover"), "auto");
  assert.equal(trigger.getAttribute("aria-expanded"), "false");

  const user = userEvent.setup({ document });
  await user.click(trigger);
  assert.equal(trigger.getAttribute("aria-expanded"), "true");
  assert.equal(panel.dataset.popoverOpen, "true");

  const firstLink = panel.querySelector("a");
  assert.ok(firstLink);
  firstLink.focus();
  await user.keyboard("{Escape}");
  assert.equal(trigger.getAttribute("aria-expanded"), "false");
  assert.equal(
    document.activeElement,
    trigger,
    "Escape fallback must return focus to the MegaMenu trigger",
  );
});

test("mobile navigation drawer uses modal <dialog> without mutating body overflow and auto-closes across the 900px breakpoint", async () => {
  mobileViewportMatches = true;
  addRoot();
  renderPage();
  await settle();

  const dialog = document.getElementById("mobile-navigation-drawer");
  assert.ok(dialog, "expected native <dialog id='mobile-navigation-drawer'>");
  assert.equal(dialog.tagName, "DIALOG");
  assert.equal(dialog.getAttribute("closedby"), "any");

  let showModalCalls = 0;
  let closeCalls = 0;
  dialog.showModal = function showModal() {
    showModalCalls += 1;
    this.setAttribute("open", "");
  };
  dialog.close = function close() {
    closeCalls += 1;
    this.removeAttribute("open");
    this.dispatchEvent(new window.Event("close"));
  };

  const toggle = screen.getByRole("button", { name: "فهرست اصلی" });
  assert.equal(toggle.getAttribute("aria-controls"), "mobile-navigation-drawer");
  assert.equal(toggle.getAttribute("aria-expanded"), "false");

  const user = userEvent.setup({ document });
  await user.click(toggle);

  assert.equal(showModalCalls, 1, "opening mobile nav must invoke dialog.showModal()");
  assert.equal(toggle.getAttribute("aria-expanded"), "true");
  assert.equal(
    document.body.style.overflow,
    "",
    "opening the modal dialog must not mutate document.body.style.overflow",
  );

  // Desktop and mobile navs must never share duplicate IDs while the drawer is open.
  assert.equal(document.querySelectorAll("#primary-navigation").length, 1);
  assert.equal(document.querySelectorAll("#product-navigation").length, 1);
  const mobilePanel = document.getElementById("mobile-product-navigation");
  assert.ok(mobilePanel, "expected distinct mobile inline products panel inside drawer");
  assert.equal(
    mobilePanel.hasAttribute("popover"),
    false,
    "mobile drawer products disclosure must remain inline rather than a nested popover",
  );

  // Resizing past 900px must close the dialog cleanly without leaving any lock.
  await act(async () => {
    setMobileViewportMatches(false);
  });
  assert.equal(closeCalls, 1, "crossing above 900px must close the modal dialog");
  assert.equal(toggle.getAttribute("aria-expanded"), "false");
  assert.equal(document.body.style.overflow, "");
});

test("F-06: MegaMenu group switcher links opt out of speculation and catalog filter handoff survives prerender activation", async () => {
  addRoot();
  renderPage();
  await settle();

  const groupSwitcherLinks = document.querySelectorAll(".mega-group-link");
  assert.ok(groupSwitcherLinks.length > 0, "expected MegaMenu group switcher links");
  for (const link of groupSwitcherLinks) {
    assert.equal(
      link.hasAttribute("data-no-speculate"),
      true,
      "MegaMenu group switcher links must carry data-no-speculate so tab switches do not prefetch pages",
    );
  }

  cleanup();
  document.getElementById("root")?.remove();

  const catalog = await loadGroupCatalog("rebar");
  const ribbed = catalog.categories.find((category) => category.id === "ribbed");
  const factory = ribbed.filters.factories[0];
  assert.ok(factory, "test fixture requires at least one rebar factory");

  let prerendering = true;
  Object.defineProperty(document, "prerendering", {
    configurable: true,
    get: () => prerendering,
  });

  try {
    window.history.replaceState({}, "", "/rebar/ribbed/");
    addRoot("rebar", "ribbed");
    renderPage();
    await settle();

    await waitFor(() => {
      assert.equal(screen.getByLabelText("کارخانه").value, "");
    });

    // Simulate clicking a MegaMenu factory quick-pick right before activation.
    window.sessionStorage.setItem(
      CATALOG_FILTER_HANDOFF_KEY,
      JSON.stringify({ groupId: "rebar", categoryId: "ribbed", factory }),
    );
    await act(async () => {
      prerendering = false;
      document.dispatchEvent(new window.Event("prerenderingchange"));
    });
    await settle();

    await waitFor(() => {
      assert.equal(screen.getByLabelText("کارخانه").value, factory);
    });
    assert.equal(window.sessionStorage.getItem(CATALOG_FILTER_HANDOFF_KEY), null);
  } finally {
    delete document.prerendering;
  }
});
