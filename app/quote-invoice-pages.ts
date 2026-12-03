import { toPersianDigits } from "./persian-numbers.mjs";

/*
 * Deep Pre-Invoice Print & Pagination module.
 *
 * Owns everything required to turn a rendered source sheet into real-size A4
 * preview and print pages behind one controller seam (`mountInvoicePreview`):
 *   - waiting for fonts and logos before layout measurement,
 *   - A4 chunking (the standalone پیش‌فاکتور app's buildPrintPlan),
 *   - dual bisection vertical-rhythm solving (typeScale + density + spare-height
 *     distribution) and numeric figure overflow shrinking,
 *   - fallback rendering when a document cannot fit A4 bounds,
 *   - ResizeObserver-driven preview scaling (--inv-scale and frame height),
 *   - print lifecycle (adopted landscape @page rule + beforeprint/afterprint
 *     body-level .inv-print-document handoff).
 *
 * The constants and the order of every decision below are the standalone app's,
 * so a document breaks across pages and spends its spare height exactly where
 * the app would put it.
 *
 * DOM in, DOM out: nothing here knows about React. QuoteDocument renders the
 * source sheet and hands its host nodes to `mountInvoicePreview`.
 */

const MM_TO_PX = 96 / 25.4;
/** The landscape sheet: 277x190mm inside the 10mm safe band of A4. */
const SHEET_WIDTH_PX = 277 * MM_TO_PX;

const MAX_PRINT_ITEM_ROWS_PER_PAGE = 16;
const DENSITY_BISECTION_STEPS = 10;
const TYPE_SCALE_MIN = 0.9;
const TYPE_BISECTION_STEPS = 6;
const ROW_EXTRA_MAX_MM = 5;
const BLOCK_EXTRA_MAX_MM = 14;
const FIT_TOLERANCE_PX = 2;
const FIT_HEADROOM_PX = 1;
const FIT_MIN_SCALE = 0.82;
const FIT_STEP = 0.03;
const FIT_SLACK_PX = 1;

/*
 * Printing, the app's way: one unnamed @page rule for landscape A4 with the
 * 10mm safe band, and the sheets printed from a container that is a direct
 * child of <body> while everything else leaves the flow (its print-mode).
 *
 * Both halves matter. A named @page scoped to the sheets is ignored by Chrome
 * once they sit in a body-level container, and printing them in place, inside
 * the site's nested page shell, always ran onto a blank trailing page. So the
 * page rule exists only while a pre-invoice does -- as a constructed sheet,
 * because the CSP refuses inline <style> -- and the sheets move out to the
 * print container for exactly as long as the browser is printing.
 */
const PAGE_RULE = "@page { size: 297mm 210mm; margin: 10mm; }";

type Extra = { row: number; block: number };
type Rhythm = { density: number; extra: Extra; typeScale: number };

const NO_EXTRA: Extra = { row: 0, block: 0 };

type PageOptions = {
  continuation?: boolean;
  finalPage?: boolean;
  startIndex?: number;
  pageNo?: number;
  totalPages?: number;
  density?: number;
};

// ---------------------------------------------------------------------------
// Public controller types
// ---------------------------------------------------------------------------

export type InvoicePreviewElements = {
  /** Outer preview box whose width sets --inv-scale and whose height tracks the scaled stack. */
  frame: HTMLElement;
  /** Stack that receives the solved A4 page slots. */
  pages: HTMLElement;
  /** Hidden off-screen box where candidate pages are mounted while measured. */
  mount: HTMLElement;
};

export type InvoiceSourceDocument = {
  /** The complete source sheet carrying every row: the app's editor sheet. */
  sheet: HTMLElement;
  /** The compact header continuation pages carry instead of the full header. */
  continuationHead: HTMLElement;
  /** «شماره پیش‌فاکتور», for the "continued" marker on non-final pages. */
  number: string;
};

export type InvoicePreviewController = {
  /** Wait for sheet assets, paginate/fit the source document, and update the preview stack. */
  render(source: InvoiceSourceDocument): Promise<void>;
  /** Cancel in-flight work, disconnect observers, restore print DOM, and remove the @page rule. */
  dispose(): void;
};

/**
 * Internal geometry & environment seam. Production callers never supply this;
 * jsdom tests substitute fake layout metrics through `options.metrics`.
 */
export type InvoiceLayoutMetrics = {
  /** Resolves once the sheet's typeface and images are ready to be measured. */
  waitForAssets(sheet: HTMLElement): Promise<void>;
  /** Subscribe to size changes on the preview frame and pages stack. */
  observeResize(targets: readonly HTMLElement[], onResize: () => void): () => void;
  /** Read the preview frame's width and the unscaled pages stack's height. */
  measurePreview(frame: HTMLElement, pages: HTMLElement): {
    frameWidth: number;
    pagesHeight: number;
  };
  /** Read a mounted page's fixed A4 box height (before natural measurement). */
  measurePageBoxHeight(page: HTMLElement): number;
  /** Read a mounted page's natural content height (with .is-measuring-natural). */
  measureNaturalHeight(page: HTMLElement): number;
  /** Read a mounted page's scroll and client heights for overflow detection. */
  measurePageOverflow(page: HTMLElement): {
    scrollHeight: number;
    clientHeight: number;
  };
  /** Read a numeric figure element's available and content widths. */
  measureNumericBox(el: HTMLElement): {
    clientWidth: number;
    scrollWidth: number;
  };
  /** Read a numeric figure element's computed font size in pixels. */
  measureFontSizePx(el: HTMLElement): number;
};

export type InvoicePreviewOptions = {
  /** Optional geometry/environment stand-in for non-browser tests. */
  metrics?: Partial<InvoiceLayoutMetrics>;
};

// ---------------------------------------------------------------------------
// Default browser DOM measurement adapter
// ---------------------------------------------------------------------------

async function waitForBrowserAssets(sheet: HTMLElement): Promise<void> {
  const doc = sheet.ownerDocument;
  await Promise.all([
    doc.fonts?.load('400 12px "Vazirmatn"'),
    doc.fonts?.load('800 12px "Vazirmatn"'),
    ...Array.from(sheet.querySelectorAll("img")).map((image) =>
      typeof image.decode === "function"
        ? image.decode().catch(() => undefined)
        : undefined,
    ),
  ]);
  await doc.fonts?.ready;
}

const browserLayoutMetrics: InvoiceLayoutMetrics = {
  waitForAssets: waitForBrowserAssets,
  observeResize(targets, onResize) {
    if (typeof ResizeObserver === "undefined") {
      return () => {};
    }
    const observer = new ResizeObserver(onResize);
    for (const target of targets) {
      observer.observe(target);
    }
    return () => observer.disconnect();
  },
  measurePreview(frame, pages) {
    return {
      frameWidth: frame.getBoundingClientRect().width,
      pagesHeight: pages.offsetHeight,
    };
  },
  measurePageBoxHeight(page) {
    return page.getBoundingClientRect().height;
  },
  measureNaturalHeight(page) {
    return page.getBoundingClientRect().height;
  },
  measurePageOverflow(page) {
    return {
      scrollHeight: page.scrollHeight,
      clientHeight: page.clientHeight,
    };
  },
  measureNumericBox(el) {
    return {
      clientWidth: el.clientWidth,
      scrollWidth: el.scrollWidth,
    };
  },
  measureFontSizePx(el) {
    const view = el.ownerDocument.defaultView ?? window;
    return parseFloat(view.getComputedStyle(el).fontSize);
  },
};

// ---------------------------------------------------------------------------
// Sheet cloning, rhythm bisection, numeric fitting, and A4 pagination
// ---------------------------------------------------------------------------

function applySheetRhythm(
  el: HTMLElement,
  density: number,
  extra: Extra,
  typeScale: number,
) {
  el.style.setProperty("--print-density", density.toFixed(4));
  el.style.setProperty("--print-row-extra", `${extra.row.toFixed(3)}mm`);
  el.style.setProperty("--print-block-extra", `${extra.block.toFixed(3)}mm`);
  el.style.setProperty("--doc-font-scale", typeScale.toFixed(4));
}

function sourceRows(source: InvoiceSourceDocument): HTMLTableRowElement[] {
  return Array.from(source.sheet.querySelectorAll<HTMLTableRowElement>("tbody tr"));
}

function clonePage(
  source: InvoiceSourceDocument,
  rows: HTMLTableRowElement[],
  options: PageOptions,
): HTMLElement {
  const doc = source.sheet.ownerDocument;
  const clone = source.sheet.cloneNode(true) as HTMLElement;
  clone.classList.add("print-page");
  if (options.density != null) {
    applySheetRhythm(clone, options.density, NO_EXTRA, 1);
  }

  const body = clone.querySelector("tbody");
  body?.replaceChildren(
    ...rows.map((row, index) => {
      const rowClone = row.cloneNode(true) as HTMLTableRowElement;
      const badge = rowClone.querySelector(".row-index-badge");
      if (badge) {
        badge.textContent = toPersianDigits((options.startIndex ?? 0) + index + 1);
      }
      return rowClone;
    }),
  );

  if (options.continuation) {
    const head = source.continuationHead.cloneNode(true) as HTMLElement;
    const pageLabel = head.querySelector("[data-continuation-page]");
    if (pageLabel) {
      pageLabel.textContent = `صفحه ${toPersianDigits(options.pageNo ?? 1)} از ${toPersianDigits(options.totalPages ?? 1)}`;
    }
    clone.querySelector(".inv-head")?.replaceWith(head);
    clone.querySelector(".inv-parties")?.remove();
  }

  if (!options.finalPage) {
    for (const selector of [".inv-amount-words", ".inv-summary", ".inv-footer"]) {
      clone.querySelector(selector)?.remove();
    }
    const marker = doc.createElement("div");
    marker.className = "print-page-marker";
    marker.textContent = `ادامه در صفحهٔ بعد · پیش‌فاکتور ${source.number}`;
    clone.appendChild(marker);
  }

  if ((options.totalPages ?? 1) > 1 && !options.continuation) {
    const pageNumber = doc.createElement("span");
    pageNumber.className = "print-page-number";
    pageNumber.textContent = `صفحه ${toPersianDigits(options.pageNo ?? 1)} از ${toPersianDigits(options.totalPages ?? 1)}`;
    clone.appendChild(pageNumber);
  }
  return clone;
}

/*
 * The most generous rhythm at which the page's content still fits targetPx,
 * applied and returned; null when it does not fit even at the tightest rhythm
 * and the smallest type. The page must be mounted.
 */
function fitSheetToPage(
  el: HTMLElement,
  rowCount: number,
  targetPx: number,
  stretchRows: boolean,
  metrics: InvoiceLayoutMetrics,
): Rhythm | null {
  const limit = targetPx - FIT_HEADROOM_PX;
  el.classList.add("is-measuring-natural");
  try {
    const measure = (density: number, typeScale: number) => {
      applySheetRhythm(el, density, NO_EXTRA, typeScale);
      return metrics.measureNaturalHeight(el);
    };

    let typeScale = 1;
    if (measure(0, 1) > limit) {
      if (measure(0, TYPE_SCALE_MIN) > limit) return null;
      let low = TYPE_SCALE_MIN;
      let high = 1;
      for (let step = 0; step < TYPE_BISECTION_STEPS; step += 1) {
        const middle = (low + high) / 2;
        if (measure(0, middle) <= limit) low = middle;
        else high = middle;
      }
      typeScale = low;
    }

    let density = 1;
    if (measure(1, typeScale) > limit) {
      let low = 0;
      let high = 1;
      for (let step = 0; step < DENSITY_BISECTION_STEPS; step += 1) {
        const middle = (low + high) / 2;
        if (measure(middle, typeScale) <= limit) low = middle;
        else high = middle;
      }
      density = low;
    }

    let extra = NO_EXTRA;
    if (density === 1) {
      const slackMm = (limit - measure(1, typeScale)) / MM_TO_PX;
      const row =
        stretchRows && rowCount > 0
          ? Math.max(0, Math.min(ROW_EXTRA_MAX_MM, slackMm / rowCount))
          : 0;
      const block = Math.max(
        0,
        Math.min(BLOCK_EXTRA_MAX_MM, slackMm - row * rowCount),
      );
      extra = { row, block };
      applySheetRhythm(el, density, extra, typeScale);
      if (metrics.measureNaturalHeight(el) > limit) extra = NO_EXTRA;
    }

    applySheetRhythm(el, density, extra, typeScale);
    return { density, extra, typeScale };
  } finally {
    el.classList.remove("is-measuring-natural");
  }
}

function withMountedPage<T>(
  mount: HTMLElement,
  page: HTMLElement,
  run: () => T,
): T {
  mount.replaceChildren(page);
  try {
    return run();
  } finally {
    mount.replaceChildren();
  }
}

function pageFits(
  mount: HTMLElement,
  page: HTMLElement,
  metrics: InvoiceLayoutMetrics,
): boolean {
  return withMountedPage(mount, page, () => {
    const { scrollHeight, clientHeight } = metrics.measurePageOverflow(page);
    return scrollHeight <= clientHeight + FIT_TOLERANCE_PX;
  });
}

/*
 * Large rial amounts must never clip or spill into the next column: shrink
 * the figure's own type, never its digits, down to 82%. The app's
 * fitNumericEl, run on each finished page while it is still mounted.
 */
function fitNumericEl(el: HTMLElement, metrics: InvoiceLayoutMetrics) {
  el.style.fontSize = "";
  el.classList.remove("numeric-overflow");
  const { clientWidth, scrollWidth } = metrics.measureNumericBox(el);
  const available = clientWidth + FIT_SLACK_PX;
  if (clientWidth === 0 || scrollWidth <= available) return;
  const basePx = metrics.measureFontSizePx(el);
  if (!basePx) return;
  let scale = 1;
  while (scale - FIT_STEP >= FIT_MIN_SCALE) {
    scale -= FIT_STEP;
    el.style.fontSize = `${(basePx * scale).toFixed(2)}px`;
    if (metrics.measureNumericBox(el).scrollWidth <= available) return;
  }
  el.classList.add("numeric-overflow");
}

function fitNumericFigures(page: HTMLElement, metrics: InvoiceLayoutMetrics) {
  page
    .querySelectorAll<HTMLElement>(
      ".cell-input-num, .cell-computed, .inv-totals strong, .inv-meta .inv-input",
    )
    .forEach((el) => fitNumericEl(el, metrics));
}

function maxFittingRun(
  source: InvoiceSourceDocument,
  mount: HTMLElement,
  rows: HTMLTableRowElement[],
  take: (rows: HTMLTableRowElement[], count: number) => HTMLTableRowElement[],
  options: PageOptions,
  metrics: InvoiceLayoutMetrics,
): number {
  let count = 0;
  const limit = Math.min(rows.length, MAX_PRINT_ITEM_ROWS_PER_PAGE);
  for (let index = 1; index <= limit; index += 1) {
    if (!pageFits(mount, clonePage(source, take(rows, index), options), metrics)) {
      break;
    }
    count = index;
  }
  return count;
}

const takePrefix = (rows: HTMLTableRowElement[], count: number) =>
  rows.slice(0, count);
const takeSuffix = (rows: HTMLTableRowElement[], count: number) =>
  rows.slice(rows.length - count);

function solveSinglePage(
  source: InvoiceSourceDocument,
  mount: HTMLElement,
  rows: HTMLTableRowElement[],
  metrics: InvoiceLayoutMetrics,
): boolean {
  const page = clonePage(source, rows, {
    finalPage: true,
    pageNo: 1,
    totalPages: 1,
  });
  return withMountedPage(
    mount,
    page,
    () =>
      fitSheetToPage(
        page,
        rows.length,
        metrics.measurePageBoxHeight(page),
        true,
        metrics,
      ) !== null,
  );
}

/** Which rows go on which page: the app's buildPrintPlan. */
function buildPrintPlan(
  source: InvoiceSourceDocument,
  mount: HTMLElement,
  rows: HTMLTableRowElement[],
  metrics: InvoiceLayoutMetrics,
): HTMLTableRowElement[][] | null {
  if (
    rows.length <= MAX_PRINT_ITEM_ROWS_PER_PAGE &&
    solveSinglePage(source, mount, rows, metrics)
  ) {
    return [rows];
  }

  let finalCount = maxFittingRun(
    source,
    mount,
    rows,
    takeSuffix,
    {
      density: 0,
      continuation: true,
      finalPage: true,
      pageNo: 2,
      totalPages: 2,
    },
    metrics,
  );
  if (rows.length && finalCount === 0) return null;

  // Fill complete 16-row sheets before moving the remainder to the final
  // page: 17 items print as 16 + 1, matching the form's capacity.
  const preferredFinalCount =
    ((rows.length - 1) % MAX_PRINT_ITEM_ROWS_PER_PAGE) + 1;
  if (preferredFinalCount <= finalCount) finalCount = preferredFinalCount;
  finalCount = Math.min(finalCount, Math.max(1, rows.length - 1));

  let remaining = rows.slice(0, rows.length - finalCount);
  const finalRows = rows.slice(rows.length - finalCount);
  const chunks: HTMLTableRowElement[][] = [];
  let startIndex = 0;

  while (remaining.length) {
    const capacity = maxFittingRun(
      source,
      mount,
      remaining,
      takePrefix,
      {
        density: 0,
        continuation: chunks.length > 0,
        finalPage: false,
        startIndex,
        pageNo: chunks.length + 1,
        totalPages: 2,
      },
      metrics,
    );
    if (capacity === 0) return null;
    const chunk = remaining.slice(0, capacity);
    chunks.push(chunk);
    remaining = remaining.slice(capacity);
    startIndex += chunk.length;
  }
  chunks.push(finalRows);
  return chunks;
}

function wrapInPrintSlot(page: HTMLElement): HTMLElement {
  const slot = page.ownerDocument.createElement("div");
  slot.className = "inv-print-slot";
  slot.appendChild(page);
  return slot;
}

/**
 * Builds the printed pages, each solved against its own A4 box and wrapped in
 * the slot that centres it on the paper. Returns null when a page cannot be
 * made to fit, which the controller answers with the unsolved fallback sheet.
 */
function buildInvoicePages(
  source: InvoiceSourceDocument,
  mount: HTMLElement,
  metrics: InvoiceLayoutMetrics,
): HTMLElement[] | null {
  const chunks = buildPrintPlan(source, mount, sourceRows(source), metrics);
  if (!chunks) return null;

  const pages: HTMLElement[] = [];
  let startIndex = 0;
  for (const [index, chunk] of chunks.entries()) {
    const page = clonePage(source, chunk, {
      continuation: index > 0,
      finalPage: index === chunks.length - 1,
      startIndex,
      pageNo: index + 1,
      totalPages: chunks.length,
    });
    startIndex += chunk.length;
    const fitted = withMountedPage(mount, page, () => {
      const rhythm = fitSheetToPage(
        page,
        chunk.length,
        metrics.measurePageBoxHeight(page),
        chunks.length === 1,
        metrics,
      );
      if (rhythm) fitNumericFigures(page, metrics);
      return rhythm;
    });
    if (!fitted) return null;
    pages.push(page);
  }

  return pages.map(wrapInPrintSlot);
}

/** The unsolved fallback: the whole document as one tightest-rhythm sheet. */
function buildFallbackPage(source: InvoiceSourceDocument): HTMLElement {
  const page = source.sheet.cloneNode(true) as HTMLElement;
  applySheetRhythm(page, 0, NO_EXTRA, TYPE_SCALE_MIN);
  const slot = wrapInPrintSlot(page);
  slot.classList.add("inv-print-slot-flow");
  return slot;
}

// ---------------------------------------------------------------------------
// Public controller seam
// ---------------------------------------------------------------------------

/**
 * Mounts the preview scaling, print lifecycle, and A4 pagination controller on
 * the pre-invoice preview host. Call `render` whenever the source document
 * changes and `dispose` on unmount.
 */
export function mountInvoicePreview(
  elements: InvoicePreviewElements,
  options: InvoicePreviewOptions = {},
): InvoicePreviewController {
  const { frame, pages, mount } = elements;
  const metrics: InvoiceLayoutMetrics = {
    ...browserLayoutMetrics,
    ...options.metrics,
  };
  const doc = pages.ownerDocument;
  const win = doc.defaultView ?? window;

  let disposed = false;
  let renderGeneration = 0;

  // Real-size A4 sheets, scaled down to the width they are given -- the app's
  // fitSheetScale. The frame takes the scaled height; see .inv-pages-frame.
  const fitPreviewScale = () => {
    // The exact width, rounded down: clientWidth rounds a fractional frame
    // up, and the sheet's edge then gets clipped by a pixel.
    const { frameWidth, pagesHeight } = metrics.measurePreview(frame, pages);
    const scale = Math.min(
      1,
      Math.floor((frameWidth / SHEET_WIDTH_PX) * 1e4) / 1e4,
    );
    pages.style.setProperty("--inv-scale", String(scale));
    frame.style.height = `${Math.ceil(pagesHeight * scale)}px`;
  };

  fitPreviewScale();
  const stopObservingResize = metrics.observeResize(
    [frame, pages],
    fitPreviewScale,
  );

  // Landscape A4 @page rule + body-level print container lifecycle.
  let pageSheet: CSSStyleSheet | null = null;
  try {
    const StyleSheetCtor =
      win.CSSStyleSheet ??
      (typeof CSSStyleSheet !== "undefined" ? CSSStyleSheet : null);
    if (StyleSheetCtor) {
      pageSheet = new StyleSheetCtor();
      pageSheet.replaceSync(PAGE_RULE);
      doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, pageSheet];
    }
  } catch {
    pageSheet = null;
  }

  let printDocument: HTMLElement | null = null;
  const beforePrint = () => {
    if (printDocument) return;
    printDocument = doc.createElement("div");
    printDocument.className = "inv-print-document";
    printDocument.append(...Array.from(pages.children));
    doc.body.append(printDocument);
    doc.body.classList.add("inv-printing");
  };
  const afterPrint = () => {
    if (!printDocument) return;
    pages.append(...Array.from(printDocument.children));
    printDocument.remove();
    printDocument = null;
    doc.body.classList.remove("inv-printing");
    if (!disposed) {
      fitPreviewScale();
    }
  };

  win.addEventListener("beforeprint", beforePrint);
  win.addEventListener("afterprint", afterPrint);

  const render = async (source: InvoiceSourceDocument): Promise<void> => {
    if (disposed) return;
    const generation = ++renderGeneration;
    await metrics.waitForAssets(source.sheet);
    if (disposed || generation !== renderGeneration) return;

    const slots = buildInvoicePages(source, mount, metrics) ?? [
      buildFallbackPage(source),
    ];
    const target = printDocument ?? pages;
    target.replaceChildren(...slots);
    if (!printDocument) {
      fitPreviewScale();
    }
  };

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    renderGeneration += 1;
    stopObservingResize();
    win.removeEventListener("beforeprint", beforePrint);
    win.removeEventListener("afterprint", afterPrint);
    afterPrint();
    if (pageSheet) {
      doc.adoptedStyleSheets = doc.adoptedStyleSheets.filter(
        (sheet) => sheet !== pageSheet,
      );
      pageSheet = null;
    }
  };

  return { render, dispose };
}
