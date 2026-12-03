import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test, { afterEach } from "node:test";
import React from "react";
import { setupDomEnv } from "./helpers/dom-env.mjs";

const dom = setupDomEnv({ url: "https://example.test/guide/", pretendToBeVisual: true });

// LightPillar reaches for a WebGL context in an effect; jsdom has no canvas
// backend, and the component already no-ops when the context is missing.
dom.window.HTMLCanvasElement.prototype.getContext = () => null;

const { cleanup, render, within } = await import("@testing-library/react");
const GuidePage = (await import("../app/GuidePage.tsx")).default;
const { buildGuideReference } = await import("../app/steel-reference.ts");
const { guidePageDefinitions, guidePageKeys, guideIndex } = await import(
  "../app/guide-page-data.ts"
);

const readData = (name) =>
  readFile(new URL(`../app/data/${name}`, import.meta.url), "utf8").then(
    JSON.parse,
  );

const reference = buildGuideReference(
  await readData("catalog-prices.json"),
);


afterEach(cleanup);

test("each guide renders one H1 and keeps the document title it was served with", () => {
  for (const key of guidePageKeys) {
    const definition = guidePageDefinitions[key];
    const { container, unmount } = render(
      React.createElement(GuidePage, { guide: key, reference }),
    );

    const headings = container.querySelectorAll("h1");
    assert.equal(headings.length, 1, `${key} must render exactly one H1`);
    assert.equal(headings[0].textContent, definition.title);

    // The build stamps seoTitle into <head>; hydration must not replace it.
    assert.equal(
      dom.window.document.title,
      definition.seoTitle,
      `${key} must not rewrite the tab title on hydration`,
    );

    unmount();
  }

  const { container } = render(
    React.createElement(GuidePage, { reference }),
  );
  assert.equal(container.querySelector("h1").textContent, guideIndex.title);
  assert.equal(dom.window.document.title, guideIndex.seoTitle);
});

test("the rebar weight guide identifies the retrieval date of its carried-forward estimate", () => {
  const fetchedAt = "2026-07-26T10:00:00.000Z";
  const { container } = render(React.createElement(GuidePage, {
    guide: "rebar-weight-chart",
    reference: {
      ...reference,
      ribbedPriceBridge: { ...reference.ribbedPriceBridge, fetchedAt, carriedForward: true },
    },
  }));
  const bridge = container.querySelector(".rebar-bridge-card");
  assert.match(bridge.textContent, /آخرین دریافت موفق/);
  assert.equal(bridge.querySelector("time").dateTime, fetchedAt);
});

test("guide headings stay in order and never skip a level", () => {
  for (const key of [...guidePageKeys, undefined]) {
    const { container, unmount } = render(
      React.createElement(GuidePage, { guide: key, reference }),
    );
    const levels = [...container.querySelectorAll("h1, h2, h3, h4")].map(
      (heading) => Number(heading.tagName[1]),
    );
    assert.equal(levels[0], 1, `${key ?? "index"} must start at H1`);
    for (let index = 1; index < levels.length; index += 1) {
      assert.ok(
        levels[index] <= levels[index - 1] + 1,
        `${key ?? "index"} skips from h${levels[index - 1]} to h${levels[index]}`,
      );
    }
    unmount();
  }
});

test("weight tables are accessible tables with scoped headers", () => {
  const { container } = render(
    React.createElement(GuidePage, {
      guide: "rebar-weight-chart",
      reference,
    }),
  );

  const tables = container.querySelectorAll("table.guide-table");
  assert.ok(tables.length >= 2, "both rebar sub-catalogs need a table");

  for (const table of tables) {
    assert.ok(table.querySelector("caption")?.textContent);
    const columnHeaders = table.querySelectorAll('thead th[scope="col"]');
    assert.ok(columnHeaders.length >= 2);
    const rowHeaders = table.querySelectorAll('tbody th[scope="row"]');
    assert.ok(rowHeaders.length > 0);
    for (const row of table.querySelectorAll("tbody tr")) {
      assert.equal(
        row.querySelectorAll("th, td").length,
        columnHeaders.length,
        "every body row must have one cell per column",
      );
    }
  }

  // Persian digits throughout: no Latin numerals in the computed columns.
  const firstBodyRow = tables[0].querySelector("tbody tr");
  for (const cell of within(firstBodyRow).queryAllByRole("cell")) {
    assert.doesNotMatch(
      cell.textContent,
      /[0-9]/,
      `numeric cell "${cell.textContent}" must use Persian digits`,
    );
  }
});

test("every guide table sits in a named scroll region a keyboard can reach", () => {
  /*
   * These tables are wider than a phone -- the rebar weight chart is 740px
   * against a 308px box at 375px -- so their wrapper scrolls horizontally. A
   * bare `overflow-x: auto` div takes no focus, so a keyboard-only reader
   * could not scroll it and simply never saw the columns past the edge
   * (WCAG 2.1.1).
   */
  for (const key of guidePageKeys) {
    const { container, unmount } = render(
      React.createElement(GuidePage, { guide: key, reference }),
    );

    for (const wrap of container.querySelectorAll(".guide-table-wrap")) {
      assert.equal(wrap.getAttribute("tabindex"), "0", `${key}: wrapper must be focusable`);
      assert.equal(wrap.getAttribute("role"), "region", `${key}: wrapper must be a region`);
      const label = wrap.getAttribute("aria-label");
      assert.ok(
        label && label.trim(),
        `${key}: an unlabelled region announces only "region"`,
      );
      assert.ok(
        wrap.querySelector("table.guide-table"),
        `${key}: the region must wrap the table it names`,
      );
    }

    // Every guide table is inside one; none escaped the wrapper.
    assert.equal(
      container.querySelectorAll("table.guide-table").length,
      container.querySelectorAll(".guide-table-wrap table.guide-table").length,
      `${key}: a table outside the scroll region cannot be panned at all`,
    );
    unmount();
  }
});

test("guides link out to the catalog pages they describe", () => {
  const expectations = {
    "rebar-weight-chart": ["/rebar/", "/rebar/ribbed/", "/rebar/simple/"],
    "beam-weight-chart": ["/beam/", "/beam/hash/"],
    "ribbed-vs-plain-rebar": ["/rebar/", "/rebar/ribbed/", "/rebar/simple/"],
    "ipe-vs-hash-beam": ["/beam/", "/beam/hash/"],
    "units-and-quote-specs": ["/quote-process/#quote-form"],
  };

  for (const [key, hrefs] of Object.entries(expectations)) {
    const { container, unmount } = render(
      React.createElement(GuidePage, { guide: key, reference }),
    );
    const mainLinks = [
      ...container.querySelectorAll("main .info-content a[href]"),
    ].map((anchor) => anchor.getAttribute("href"));
    for (const href of hrefs) {
      assert.ok(
        mainLinks.includes(href),
        `${key} body must link to ${href}; found ${mainLinks.join(", ")}`,
      );
    }
    unmount();
  }
});
