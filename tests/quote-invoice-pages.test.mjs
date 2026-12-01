import assert from "node:assert/strict";
import test, { afterEach } from "node:test";
import React from "react";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { setupDomEnv } from "./helpers/dom-env.mjs";

setupDomEnv({ url: "https://example.test/quote-process/" });

const { mountInvoicePreview } = await import("../app/quote-invoice-pages.ts");
const { QuoteDocument } = await import("../app/QuoteDocument.tsx");

const MM_TO_PX = 96 / 25.4;
const SHEET_WIDTH_PX = 277 * MM_TO_PX;
const A4_BOX_HEIGHT_PX = 190 * MM_TO_PX;

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
  document.body.className = "";
});

function createDeferred() {
  let resolve;
  const promise = new Promise((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

function createHost() {
  const container = document.createElement("div");
  const frame = document.createElement("div");
  frame.className = "inv-pages-frame";
  const pages = document.createElement("div");
  pages.className = "inv-pages";
  frame.appendChild(pages);
  const mount = document.createElement("div");
  container.append(frame, mount);
  document.body.appendChild(container);
  return { container, frame, pages, mount };
}

function createSourceDocument({
  rowCount = 7,
  number = "۱۴۰۵-۰۱-۰۰۱",
  rowHeightPx,
  numericCells,
} = {}) {
  const sheet = document.createElement("article");
  sheet.className = "invoice-sheet orientation-landscape header-gray";
  sheet.innerHTML = `
    <header class="inv-head">
      <p class="inv-doc-title">پیش‌فاکتور</p>
      <dl class="inv-meta">
        <div><dd><span class="inv-input print-field-value">${number}</span></dd></div>
      </dl>
    </header>
    <section class="inv-parties">
      <div class="inv-card">فروشنده</div>
      <div class="inv-card">خریدار</div>
    </section>
    <div class="inv-table-frame">
      <table class="inv-table">
        <tbody></tbody>
      </table>
    </div>
    <section class="inv-summary">
      <div class="inv-totals">
        <div><strong data-total="netTotal">۱۲۰٬۰۰۰٬۰۰۰ ریال</strong></div>
      </div>
      <section class="inv-amount-words">مبلغ به حروف</section>
      <div class="inv-notes">توضیحات</div>
    </section>
    <footer class="inv-footer">www.fouladbonyan.com</footer>
  `;

  const tbody = sheet.querySelector("tbody");
  for (let i = 0; i < rowCount; i += 1) {
    const tr = document.createElement("tr");
    if (rowHeightPx != null) {
      tr.dataset.rowHeightPx = String(
        typeof rowHeightPx === "function" ? rowHeightPx(i) : rowHeightPx,
      );
    }
    const cellConfig = numericCells?.[i];
    const qtyText = cellConfig?.qtyText ?? String(i + 1);
    const totalText = cellConfig?.totalText ?? "100,000";
    tr.innerHTML = `
      <td class="row-index"><span class="row-index-badge"></span></td>
      <td><div class="cell-input">ردیف ${i + 1}</div></td>
      <td><span class="cell-input cell-input-num" data-client-width="${cellConfig?.qtyWidth ?? 80}">${qtyText}</span></td>
      <td class="cell-computed" data-client-width="${cellConfig?.totalWidth ?? 90}">${totalText}</td>
    `;
    tbody.appendChild(tr);
  }

  const continuationHead = document.createElement("header");
  continuationHead.className = "print-continuation-head";
  continuationHead.innerHTML = `
    <div class="print-continuation-brand"><strong>بنیان فولاد دریا</strong></div>
    <div class="print-continuation-title">ادامهٔ پیش‌فاکتور</div>
    <div class="print-continuation-meta">
      <div>شماره: ${number}</div>
      <div>تاریخ: ۱۴۰۵/۰۹/۱۰ · <span data-continuation-page></span></div>
    </div>
  `;

  return { sheet, continuationHead, number };
}

function parseStyleNumber(el, property, fallback) {
  const raw = el.style.getPropertyValue(property);
  if (!raw) return fallback;
  const parsed = parseFloat(raw);
  return Number.isFinite(parsed) ? parsed : fallback;
}

/**
 * Deterministic A4 geometry model driven by the actual DOM elements and CSS
 * custom properties that `quote-invoice-pages.ts` mutates.
 */
function createFakeA4Metrics({
  pageBoxHeight = A4_BOX_HEIGHT_PX,
  fullHeadPx = 70,
  continuationHeadPx = 42,
  partiesPx = 110,
  tableHeadPx = 28,
  baseRowPx = 24,
  rowDensityExtraPx = 6,
  summaryPx = 135,
  footerPx = 24,
  markerPx = 22,
  blockDensityExtraPx = 30,
  rejectExtra = false,
  baseFontSizePx = 12,
  charWidthRatio = 0.62,
  frameWidth = 1200,
  pagesHeight = A4_BOX_HEIGHT_PX,
  waitForAssets = async () => {},
} = {}) {
  let currentFrameWidth = frameWidth;
  let currentPagesHeight = pagesHeight;
  let resizeCallback = null;
  let observedTargets = [];
  let observerDisconnected = false;

  const computeNaturalHeight = (page) => {
    const density = parseStyleNumber(page, "--print-density", 1);
    const rowExtraMm = parseStyleNumber(page, "--print-row-extra", 0);
    const blockExtraMm = parseStyleNumber(page, "--print-block-extra", 0);
    const typeScale = parseStyleNumber(page, "--doc-font-scale", 1);

    if (rejectExtra && (rowExtraMm > 0 || blockExtraMm > 0)) {
      return pageBoxHeight + 50;
    }

    let height = tableHeadPx * typeScale;
    if (page.querySelector(".inv-head")) height += fullHeadPx * typeScale;
    if (page.querySelector(".print-continuation-head")) {
      height += continuationHeadPx * typeScale;
    }
    if (page.querySelector(".inv-parties")) height += partiesPx * typeScale;
    if (page.querySelector(".inv-summary")) height += summaryPx * typeScale;
    if (page.querySelector(".inv-footer")) height += footerPx * typeScale;
    if (page.querySelector(".print-page-marker")) height += markerPx * typeScale;

    const rows = Array.from(page.querySelectorAll("tbody tr"));
    for (const row of rows) {
      const rowBase = row.dataset.rowHeightPx
        ? parseFloat(row.dataset.rowHeightPx)
        : baseRowPx;
      height +=
        rowBase * typeScale +
        density * rowDensityExtraPx +
        rowExtraMm * MM_TO_PX;
    }

    height += density * blockDensityExtraPx + blockExtraMm * MM_TO_PX;
    return height;
  };

  const metrics = {
    waitForAssets,
    observeResize(targets, onResize) {
      observedTargets = [...targets];
      resizeCallback = onResize;
      observerDisconnected = false;
      return () => {
        observerDisconnected = true;
        resizeCallback = null;
      };
    },
    measurePreview() {
      return {
        frameWidth: currentFrameWidth,
        pagesHeight: currentPagesHeight,
      };
    },
    measurePageBoxHeight() {
      return pageBoxHeight;
    },
    measureNaturalHeight(page) {
      assert.ok(
        page.classList.contains("is-measuring-natural"),
        "natural height must only be measured while .is-measuring-natural is active",
      );
      return computeNaturalHeight(page);
    },
    measurePageOverflow(page) {
      return {
        scrollHeight: computeNaturalHeight(page),
        clientHeight: pageBoxHeight,
      };
    },
    measureNumericBox(el) {
      const clientWidth = el.dataset.clientWidth
        ? parseFloat(el.dataset.clientWidth)
        : 120;
      const fontSize = el.style.fontSize
        ? parseFloat(el.style.fontSize)
        : baseFontSizePx;
      const textLength = (el.textContent ?? "").trim().length;
      return {
        clientWidth,
        scrollWidth: textLength * fontSize * charWidthRatio,
      };
    },
    measureFontSizePx() {
      return baseFontSizePx;
    },
  };

  return {
    metrics,
    computeNaturalHeight,
    setPreviewSize(next) {
      if (next.frameWidth != null) currentFrameWidth = next.frameWidth;
      if (next.pagesHeight != null) currentPagesHeight = next.pagesHeight;
    },
    triggerResize() {
      resizeCallback?.();
    },
    get observedTargets() {
      return observedTargets;
    },
    get observerDisconnected() {
      return observerDisconnected;
    },
  };
}

test("single-page fit distributes spare height into row and block extra at full density", async () => {
  const { frame, pages, mount } = createHost();
  // Enough spare room on a 7-row sheet so row and block extra stay below limit.
  const fake = createFakeA4Metrics({
    baseRowPx: 18,
    summaryPx: 110,
  });
  const controller = mountInvoicePreview({ frame, pages, mount }, { metrics: fake.metrics });

  try {
    await controller.render(createSourceDocument({ rowCount: 7 }));

    assert.equal(mount.childElementCount, 0, "scratch mount must be emptied after rendering");
    const slots = pages.querySelectorAll(".inv-print-slot");
    assert.equal(slots.length, 1);

    const page = slots[0].firstElementChild;
    assert.ok(page.classList.contains("print-page"));
    assert.equal(page.classList.contains("is-measuring-natural"), false);
    assert.equal(page.style.getPropertyValue("--print-density"), "1.0000");
    assert.equal(page.style.getPropertyValue("--doc-font-scale"), "1.0000");

    const rowExtra = parseFloat(page.style.getPropertyValue("--print-row-extra"));
    const blockExtra = parseFloat(page.style.getPropertyValue("--print-block-extra"));
    assert.ok(rowExtra > 0 && rowExtra <= 5, `expected row extra in (0, 5]mm, got ${rowExtra}`);
    assert.ok(blockExtra > 0 && blockExtra <= 14, `expected block extra in (0, 14]mm, got ${blockExtra}`);

    const badges = Array.from(page.querySelectorAll(".row-index-badge")).map(
      (el) => el.textContent,
    );
    assert.deepEqual(badges, ["۱", "۲", "۳", "۴", "۵", "۶", "۷"]);

    assert.ok(page.querySelector(".inv-head"));
    assert.ok(page.querySelector(".inv-parties"));
    assert.ok(page.querySelector(".inv-summary"));
    assert.ok(page.querySelector(".inv-amount-words"));
    assert.ok(page.querySelector(".inv-footer"));
    assert.equal(page.querySelector(".print-continuation-head"), null);
    assert.equal(page.querySelector(".print-page-marker"), null);
    assert.equal(page.querySelector(".print-page-number"), null);
  } finally {
    controller.dispose();
  }
});

test("dual bisection solves density, typeScale, and resets extra slack when extra overflows", async () => {
  const { frame, pages, mount } = createHost();

  // Case 1: overflows at density=1, fits at density=0 -> density bisection in (0, 1) at typeScale=1.
  const densityFake = createFakeA4Metrics({
    baseRowPx: 27,
    rowDensityExtraPx: 14,
    blockDensityExtraPx: 50,
  });
  const densityController = mountInvoicePreview(
    { frame, pages, mount },
    { metrics: densityFake.metrics },
  );
  try {
    await densityController.render(createSourceDocument({ rowCount: 11 }));
    const page = pages.querySelector(".print-page");
    assert.ok(page);
    const density = parseFloat(page.style.getPropertyValue("--print-density"));
    const typeScale = parseFloat(page.style.getPropertyValue("--doc-font-scale"));
    assert.equal(typeScale, 1);
    assert.ok(density > 0 && density < 1, `expected bisected density in (0, 1), got ${density}`);
    assert.equal(page.style.getPropertyValue("--print-row-extra"), "0.000mm");
    assert.equal(page.style.getPropertyValue("--print-block-extra"), "0.000mm");
    assert.ok(densityFake.computeNaturalHeight(page) <= A4_BOX_HEIGHT_PX - 1);
  } finally {
    densityController.dispose();
  }

  // Case 2: overflows at density=0, typeScale=1, fits at typeScale=0.9 -> typeScale bisection.
  const typeFake = createFakeA4Metrics({
    baseRowPx: 33,
    rowDensityExtraPx: 6,
    blockDensityExtraPx: 20,
  });
  const typeController = mountInvoicePreview(
    { frame, pages, mount },
    { metrics: typeFake.metrics },
  );
  try {
    await typeController.render(createSourceDocument({ rowCount: 11 }));
    const page = pages.querySelector(".print-page");
    assert.ok(page);
    const typeScale = parseFloat(page.style.getPropertyValue("--doc-font-scale"));
    assert.ok(
      typeScale >= 0.9 && typeScale < 1,
      `expected bisected typeScale in [0.9, 1), got ${typeScale}`,
    );
    assert.ok(typeFake.computeNaturalHeight(page) <= A4_BOX_HEIGHT_PX - 1);
  } finally {
    typeController.dispose();
  }

  // Case 3: extra-slack guard resets extra to 0 if applying extra pushes height over limit.
  const guardFake = createFakeA4Metrics({ rejectExtra: true });
  const guardController = mountInvoicePreview(
    { frame, pages, mount },
    { metrics: guardFake.metrics },
  );
  try {
    await guardController.render(createSourceDocument({ rowCount: 7 }));
    const page = pages.querySelector(".print-page");
    assert.ok(page);
    assert.equal(page.style.getPropertyValue("--print-density"), "1.0000");
    assert.equal(page.style.getPropertyValue("--print-row-extra"), "0.000mm");
    assert.equal(page.style.getPropertyValue("--print-block-extra"), "0.000mm");
  } finally {
    guardController.dispose();
  }
});

test("multi-page pagination fills 16-row sheets (17 -> 16+1, 35 -> 16+16+3) with continuation headers and markers", async () => {
  const { frame, pages, mount } = createHost();
  // Compact rows so 16 rows fit comfortably on non-final pages.
  const fake = createFakeA4Metrics({
    baseRowPx: 22,
    rowDensityExtraPx: 4,
    blockDensityExtraPx: 12,
  });
  const controller = mountInvoicePreview({ frame, pages, mount }, { metrics: fake.metrics });

  try {
    // 17 items -> 16 + 1
    await controller.render(createSourceDocument({ rowCount: 17, number: "۱۴۰۵-۰۹-۱۷" }));
    let renderedPages = Array.from(pages.querySelectorAll(".inv-print-slot > .print-page"));
    assert.equal(renderedPages.length, 2);
    assert.deepEqual(
      renderedPages.map((p) => p.querySelectorAll("tbody tr").length),
      [16, 1],
    );

    // 35 items -> 16 + 16 + 3
    await controller.render(createSourceDocument({ rowCount: 35, number: "۱۴۰۵-۰۹-۳۵" }));
    renderedPages = Array.from(pages.querySelectorAll(".inv-print-slot > .print-page"));
    assert.equal(renderedPages.length, 3);
    assert.deepEqual(
      renderedPages.map((p) => p.querySelectorAll("tbody tr").length),
      [16, 16, 3],
    );

    const [page1, page2, page3] = renderedPages;

    // Page 1: full header + parties, no summary/footer, continuation marker + page number.
    assert.ok(page1.querySelector(".inv-head"));
    assert.ok(page1.querySelector(".inv-parties"));
    assert.equal(page1.querySelector(".print-continuation-head"), null);
    assert.equal(page1.querySelector(".inv-summary"), null);
    assert.equal(page1.querySelector(".inv-amount-words"), null);
    assert.equal(page1.querySelector(".inv-footer"), null);
    assert.equal(
      page1.querySelector(".print-page-marker")?.textContent,
      "ادامه در صفحهٔ بعد · پیش‌فاکتور ۱۴۰۵-۰۹-۳۵",
    );
    assert.equal(page1.querySelector(".print-page-number")?.textContent, "صفحه ۱ از ۳");
    assert.equal(page1.querySelectorAll(".row-index-badge")[0].textContent, "۱");
    assert.equal(page1.querySelectorAll(".row-index-badge")[15].textContent, "۱۶");

    // Page 2 (middle continuation): continuation header, no parties/summary/footer, marker, no bottom page-number span.
    assert.equal(page2.querySelector(".inv-head"), null);
    assert.equal(page2.querySelector(".inv-parties"), null);
    assert.equal(
      page2.querySelector(".print-continuation-head [data-continuation-page]")?.textContent,
      "صفحه ۲ از ۳",
    );
    assert.equal(page2.querySelector(".inv-summary"), null);
    assert.equal(page2.querySelector(".inv-footer"), null);
    assert.equal(
      page2.querySelector(".print-page-marker")?.textContent,
      "ادامه در صفحهٔ بعد · پیش‌فاکتور ۱۴۰۵-۰۹-۳۵",
    );
    assert.equal(page2.querySelector(".print-page-number"), null);
    assert.equal(page2.querySelectorAll(".row-index-badge")[0].textContent, "۱۷");
    assert.equal(page2.querySelectorAll(".row-index-badge")[15].textContent, "۳۲");

    // Page 3 (final continuation): continuation header, no parties/marker, keeps summary/footer, no row stretch.
    assert.equal(page3.querySelector(".inv-head"), null);
    assert.equal(page3.querySelector(".inv-parties"), null);
    assert.equal(
      page3.querySelector(".print-continuation-head [data-continuation-page]")?.textContent,
      "صفحه ۳ از ۳",
    );
    assert.ok(page3.querySelector(".inv-summary"));
    assert.ok(page3.querySelector(".inv-amount-words"));
    assert.ok(page3.querySelector(".inv-footer"));
    assert.equal(page3.querySelector(".print-page-marker"), null);
    assert.equal(page3.querySelector(".print-page-number"), null);
    assert.deepEqual(
      Array.from(page3.querySelectorAll(".row-index-badge")).map((el) => el.textContent),
      ["۳۳", "۳۴", "۳۵"],
    );
    for (const page of renderedPages) {
      assert.equal(
        page.style.getPropertyValue("--print-row-extra"),
        "0.000mm",
        "multi-page sheets must not stretch row heights",
      );
    }
  } finally {
    controller.dispose();
  }
});

test("multi-page pagination respects per-page height limits when fewer than 16 tall rows fit", async () => {
  const { frame, pages, mount } = createHost();
  // Tall rows: ~68px each so page 1 fits ~7 rows, continuation fits ~9 rows, final fits ~6 rows.
  const fake = createFakeA4Metrics({
    baseRowPx: 68,
    rowDensityExtraPx: 2,
    blockDensityExtraPx: 8,
  });
  const controller = mountInvoicePreview({ frame, pages, mount }, { metrics: fake.metrics });

  try {
    await controller.render(createSourceDocument({ rowCount: 18 }));
    const renderedPages = Array.from(pages.querySelectorAll(".inv-print-slot > .print-page"));
    assert.ok(renderedPages.length >= 3, `expected at least 3 pages, got ${renderedPages.length}`);

    const allBadges = renderedPages.flatMap((page) =>
      Array.from(page.querySelectorAll(".row-index-badge")).map((el) => el.textContent),
    );
    assert.equal(allBadges.length, 18);
    assert.equal(allBadges[0], "۱");
    assert.equal(allBadges[17], "۱۸");

    for (const page of renderedPages) {
      assert.ok(
        fake.computeNaturalHeight(page) <= A4_BOX_HEIGHT_PX - 1,
        "every solved page must fit inside the A4 box height",
      );
    }
  } finally {
    controller.dispose();
  }
});

test("unsolvable document falls back to a single tightest-rhythm sheet in a print slot", async () => {
  const { frame, pages, mount } = createHost();
  // Even a single row exceeds the page box at density=0, typeScale=0.9.
  const fake = createFakeA4Metrics({
    baseRowPx: 900,
  });
  const controller = mountInvoicePreview({ frame, pages, mount }, { metrics: fake.metrics });

  try {
    await controller.render(createSourceDocument({ rowCount: 3 }));
    const slots = pages.querySelectorAll(".inv-print-slot");
    assert.equal(slots.length, 1);

    const fallbackSheet = slots[0].firstElementChild;
    assert.equal(fallbackSheet.querySelectorAll("tbody tr").length, 3);
    assert.equal(fallbackSheet.style.getPropertyValue("--print-density"), "0.0000");
    assert.equal(fallbackSheet.style.getPropertyValue("--print-row-extra"), "0.000mm");
    assert.equal(fallbackSheet.style.getPropertyValue("--print-block-extra"), "0.000mm");
    assert.equal(fallbackSheet.style.getPropertyValue("--doc-font-scale"), "0.9000");
  } finally {
    controller.dispose();
  }
});

test("numeric figure fitting shrinks overflowing cells down to 82% and flags severe overflow", async () => {
  const { frame, pages, mount } = createHost();
  const fake = createFakeA4Metrics({
    baseFontSizePx: 12,
    charWidthRatio: 1,
  });
  const controller = mountInvoicePreview({ frame, pages, mount }, { metrics: fake.metrics });

  try {
    const source = createSourceDocument({
      rowCount: 3,
      numericCells: [
        // 4 chars * 12px = 48px <= 81px -> untouched
        { qtyText: "1234", qtyWidth: 80, totalText: "100", totalWidth: 90 },
        // 9 chars * 12px = 108px > 101px; at 0.91*12=10.92px -> 98.28px <= 101px -> shrinks without overflow class
        { qtyText: "123456789", qtyWidth: 100, totalText: "100", totalWidth: 90 },
        // 20 chars * 12px = 240px; even at 0.82*12=9.84px -> 196.8px > 81px -> marks .numeric-overflow
        {
          qtyText: "12345678901234567890",
          qtyWidth: 80,
          totalText: "100",
          totalWidth: 90,
        },
      ],
    });

    await controller.render(source);
    const qtyCells = Array.from(pages.querySelectorAll(".cell-input-num"));
    assert.equal(qtyCells.length, 3);

    // Row 1: untouched
    assert.equal(qtyCells[0].style.fontSize, "");
    assert.equal(qtyCells[0].classList.contains("numeric-overflow"), false);

    // Row 2: shrunk just enough to fit
    const shrunkPx = parseFloat(qtyCells[1].style.fontSize);
    assert.ok(
      shrunkPx >= 12 * 0.82 && shrunkPx < 12,
      `expected shrunk font size between 9.84 and 12, got ${shrunkPx}`,
    );
    assert.equal(qtyCells[1].classList.contains("numeric-overflow"), false);

    // Row 3: hit minimum scale floor (0.85 under 0.03 IEEE-754 steps >= 0.82) and marked .numeric-overflow
    const flooredPx = parseFloat(qtyCells[2].style.fontSize);
    assert.ok(
      flooredPx >= 12 * 0.82 && flooredPx <= 12 * 0.85 + 0.01,
      `expected floored font size around 10.2px, got ${flooredPx}`,
    );
    assert.equal(qtyCells[2].classList.contains("numeric-overflow"), true);
  } finally {
    controller.dispose();
  }
});

test("preview scaling clamps --inv-scale, syncs frame height on resize, and disconnects on dispose", async () => {
  const { frame, pages, mount } = createHost();
  const fake = createFakeA4Metrics({
    frameWidth: 1200,
    pagesHeight: 718,
  });
  const controller = mountInvoicePreview({ frame, pages, mount }, { metrics: fake.metrics });

  try {
    assert.deepEqual(fake.observedTargets, [frame, pages]);
    assert.equal(pages.style.getPropertyValue("--inv-scale"), "1");
    assert.equal(frame.style.height, "718px");

    // Shrink to a phone-width frame and fire resize.
    const phoneWidth = 343.7;
    const expectedScale = Math.floor((phoneWidth / SHEET_WIDTH_PX) * 1e4) / 1e4;
    fake.setPreviewSize({ frameWidth: phoneWidth, pagesHeight: 1460 });
    fake.triggerResize();

    assert.equal(pages.style.getPropertyValue("--inv-scale"), String(expectedScale));
    assert.equal(frame.style.height, `${Math.ceil(1460 * expectedScale)}px`);
  } finally {
    controller.dispose();
  }

  assert.equal(fake.observerDisconnected, true);
});

test("print lifecycle manages @page stylesheet and moves slots into body.inv-printing container", async () => {
  const { frame, pages, mount } = createHost();
  const fake = createFakeA4Metrics({ frameWidth: 500, pagesHeight: 718 });

  // Stub constructable stylesheet + adoptedStyleSheets in jsdom.
  const originalStyleSheet = window.CSSStyleSheet;
  const originalAdoptedDescriptor = Object.getOwnPropertyDescriptor(
    document,
    "adoptedStyleSheets",
  );
  class FakeCSSStyleSheet {
    cssText = "";
    replaceSync(text) {
      this.cssText = text;
    }
  }
  window.CSSStyleSheet = FakeCSSStyleSheet;
  let adopted = [];
  Object.defineProperty(document, "adoptedStyleSheets", {
    configurable: true,
    get() {
      return adopted;
    },
    set(next) {
      adopted = next;
    },
  });

  const controller = mountInvoicePreview({ frame, pages, mount }, { metrics: fake.metrics });

  try {
    assert.equal(adopted.length, 1);
    assert.equal(adopted[0].cssText, "@page { size: 297mm 210mm; margin: 10mm; }");

    await controller.render(createSourceDocument({ rowCount: 4 }));
    const slotCount = pages.children.length;
    assert.equal(slotCount, 1);

    // beforeprint moves slots to body > .inv-print-document and flags body.inv-printing.
    window.dispatchEvent(new window.Event("beforeprint"));
    assert.equal(document.body.classList.contains("inv-printing"), true);
    assert.equal(pages.children.length, 0);
    const printDocs = document.body.querySelectorAll(":scope > .inv-print-document");
    assert.equal(printDocs.length, 1);
    assert.equal(printDocs[0].children.length, slotCount);

    // Repeated beforeprint is idempotent.
    window.dispatchEvent(new window.Event("beforeprint"));
    assert.equal(document.body.querySelectorAll(":scope > .inv-print-document").length, 1);

    // afterprint restores slots to pages and removes print container + body class.
    window.dispatchEvent(new window.Event("afterprint"));
    assert.equal(document.body.classList.contains("inv-printing"), false);
    assert.equal(document.body.querySelector(".inv-print-document"), null);
    assert.equal(pages.children.length, slotCount);

    // Disposing while mid-print restores everything and removes adopted @page sheet.
    window.dispatchEvent(new window.Event("beforeprint"));
    assert.equal(document.body.classList.contains("inv-printing"), true);
    controller.dispose();

    assert.equal(document.body.classList.contains("inv-printing"), false);
    assert.equal(document.body.querySelector(".inv-print-document"), null);
    assert.equal(pages.children.length, slotCount);
    assert.equal(adopted.length, 0);

    // Listeners are removed after dispose.
    window.dispatchEvent(new window.Event("beforeprint"));
    assert.equal(document.body.classList.contains("inv-printing"), false);
  } finally {
    controller.dispose();
    window.CSSStyleSheet = originalStyleSheet;
    if (originalAdoptedDescriptor) {
      Object.defineProperty(document, "adoptedStyleSheets", originalAdoptedDescriptor);
    } else {
      delete document.adoptedStyleSheets;
    }
  }
});

test("async asset readiness cancels stale renders on rapid re-render and on dispose", async () => {
  const { frame, pages, mount } = createHost();
  const firstGate = createDeferred();
  const secondGate = createDeferred();
  const thirdGate = createDeferred();
  const gates = [firstGate, secondGate, thirdGate];
  let callIndex = 0;

  const fake = createFakeA4Metrics({
    waitForAssets: () => gates[callIndex++].promise,
  });
  const controller = mountInvoicePreview({ frame, pages, mount }, { metrics: fake.metrics });

  try {
    const firstRender = controller.render(
      createSourceDocument({ rowCount: 3, number: "OLD-01" }),
    );
    const secondRender = controller.render(
      createSourceDocument({ rowCount: 5, number: "NEW-02" }),
    );

    secondGate.resolve();
    await secondRender;
    assert.equal(pages.querySelectorAll("tbody tr").length, 5);
    assert.match(pages.textContent ?? "", /NEW-02/);

    // Late resolution of first render must not overwrite the newer render.
    firstGate.resolve();
    await firstRender;
    assert.equal(pages.querySelectorAll("tbody tr").length, 5);
    assert.match(pages.textContent ?? "", /NEW-02/);

    // Disposing while a render awaits assets cancels it cleanly.
    const thirdRender = controller.render(
      createSourceDocument({ rowCount: 2, number: "DISPOSED-03" }),
    );
    controller.dispose();
    thirdGate.resolve();
    await thirdRender;
    assert.equal(pages.querySelectorAll("tbody tr").length, 5);
    assert.doesNotMatch(pages.textContent ?? "", /DISPOSED-03/);
  } finally {
    controller.dispose();
  }
});

test("QuoteDocument mounts preview controller, focuses actions, triggers print, and cleans up on unmount", async () => {
  let printCalls = 0;
  const originalPrint = window.print;
  window.print = () => {
    printCalls += 1;
  };

  const sampleQuote = {
    number: "۱۴۰۵-۰۹-۱۰۰",
    date: "۱۴۰۵/۰۹/۱۰",
    fullName: "علی رضایی",
    phone: "09121234567",
    destination: "تهران",
    notes: "تحویل فوری",
    taxRate: 0.1,
    totalRial: 3_000_000_000,
    taxRial: 300_000_000,
    payableRial: 3_300_000_000,
    pricedItemCount: 1,
    items: [
      {
        product: "میلگرد",
        dimensions: "میلگرد ۱۶",
        quantity: "5",
        unit: "تن",
        unitPriceRial: 600_000_000,
        totalRial: 3_000_000_000,
      },
    ],
  };

  try {
    const view = render(
      React.createElement(QuoteDocument, {
        quote: sampleQuote,
        preparedText: "خلاصه درخواست",
        onCopy: () => {},
        copyMessage: "",
      }),
    );

    const actions = view.container.querySelector(".quote-document-actions");
    assert.equal(document.activeElement, actions, "actions bar should receive initial focus");

    const pagesRegion = view.getByRole("region", { name: "برگه‌های پیش‌فاکتور" });
    assert.equal(pagesRegion.getAttribute("tabindex"), "0");

    await waitFor(() => {
      assert.ok(
        pagesRegion.querySelector(".inv-print-slot"),
        "controller should populate .inv-pages with a rendered print slot",
      );
    });

    fireEvent.click(view.getByRole("button", { name: "چاپ یا ذخیره PDF" }));
    assert.equal(printCalls, 1);

    // Triggering beforeprint before unmount moves the slot into body > .inv-print-document.
    window.dispatchEvent(new window.Event("beforeprint"));
    assert.equal(document.body.classList.contains("inv-printing"), true);

    // Unmounting disposes the controller and cleans up print mode.
    view.unmount();
    assert.equal(document.body.classList.contains("inv-printing"), false);
    assert.equal(document.body.querySelector(".inv-print-document"), null);
  } finally {
    window.print = originalPrint;
  }
});
