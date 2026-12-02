import assert from "node:assert/strict";
import test from "node:test";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { setupDomEnv } from "./helpers/dom-env.mjs";

test("GlassSurface SSR renders fallback markup without an SVG filter", async () => {
  const { default: GlassSurface } = await import(
    "../app/GlassSurface.tsx?case=ssr"
  );
  const html = renderToString(
    createElement(GlassSurface, { className: "fg-glass" }, "content"),
  );

  assert.match(html, /glass-surface--fallback/);
  assert.doesNotMatch(html, /<svg\b/);
  assert.match(html, /content/);
});

test("GlassSurface skips SVG mounting, layout reads, and observers when CSS.supports rejects url() backdrop-filter", async () => {
  const dom = setupDomEnv({ url: "https://fouladbonyan.com/" });
  const realCSS = globalThis.CSS;
  globalThis.CSS = {
    supports: () => false,
  };

  let resizeObserverCount = 0;
  let intersectionObserverCount = 0;
  const realResizeObserver = globalThis.ResizeObserver;
  const realIntersectionObserver = globalThis.IntersectionObserver;

  globalThis.ResizeObserver = class {
    constructor() {
      resizeObserverCount += 1;
    }
    observe() {}
    disconnect() {}
  };
  globalThis.IntersectionObserver = class {
    constructor() {
      intersectionObserverCount += 1;
    }
    observe() {}
    disconnect() {}
  };

  let rectReads = 0;
  const realGetBoundingClientRect =
    dom.window.HTMLElement.prototype.getBoundingClientRect;
  dom.window.HTMLElement.prototype.getBoundingClientRect = function (...args) {
    if (this.classList.contains("glass-surface")) {
      rectReads += 1;
    }
    return realGetBoundingClientRect.apply(this, args);
  };

  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);

  try {
    const { default: GlassSurface } = await import(
      "../app/GlassSurface.tsx?case=unsupported"
    );

    await act(async () => {
      root.render(
        createElement(GlassSurface, { className: "fg-glass" }, "fallback"),
      );
    });

    const surface = host.querySelector(".glass-surface");
    assert.ok(surface);
    assert.ok(surface.classList.contains("glass-surface--fallback"));
    assert.equal(surface.querySelector("svg"), null);
    assert.equal(surface.style.getPropertyValue("--filter-id"), "");
    assert.equal(rectReads, 0);
    assert.equal(resizeObserverCount, 0);
    assert.equal(intersectionObserverCount, 0);
    assert.equal(surface.textContent, "fallback");
  } finally {
    await act(async () => {
      root.unmount();
    });
    globalThis.CSS = realCSS;
    globalThis.ResizeObserver = realResizeObserver;
    globalThis.IntersectionObserver = realIntersectionObserver;
    dom.window.close();
  }
});

test("GlassSurface mounts accessible SVG filter for refraction panels when CSS.supports allows url() backdrop-filter", async () => {
  const dom = setupDomEnv({ url: "https://fouladbonyan.com/" });
  const realCSS = globalThis.CSS;
  globalThis.CSS = {
    supports: (prop, value) =>
      prop === "backdrop-filter" && value === "url(#x)",
  };

  const observed = [];
  let disconnected = 0;
  const realResizeObserver = globalThis.ResizeObserver;
  globalThis.ResizeObserver = class {
    observe(target) {
      observed.push(target);
    }
    disconnect() {
      disconnected += 1;
    }
  };

  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);

  try {
    const { default: GlassSurface } = await import(
      "../app/GlassSurface.tsx?case=supported"
    );

    await act(async () => {
      root.render(
        createElement(
          GlassSurface,
          { className: "fg-glass", effect: "refraction" },
          "refractive",
        ),
      );
    });

    const surface = host.querySelector(".glass-surface");
    assert.ok(surface);
    assert.ok(surface.classList.contains("glass-surface--svg"));

    const svg = surface.querySelector("svg.glass-surface__filter");
    assert.ok(svg, "expected SVG filter carrier to mount");
    assert.equal(svg.getAttribute("aria-hidden"), "true");
    assert.equal(svg.getAttribute("focusable"), "false");

    const filter = svg.querySelector("filter");
    assert.ok(filter?.id);
    assert.equal(
      surface.style.getPropertyValue("--filter-id"),
      `url(#${filter.id})`,
    );

    const feImage = svg.querySelector("feImage");
    assert.ok(feImage);
    assert.match(feImage.getAttribute("href") ?? "", /^data:image\/svg\+xml,/);

    assert.deepEqual(observed, [surface]);
    assert.equal(surface.textContent, "refractive");

    await act(async () => {
      root.unmount();
    });
    assert.equal(disconnected, 1);
  } finally {
    globalThis.CSS = realCSS;
    globalThis.ResizeObserver = realResizeObserver;
    dom.window.close();
  }
});

test("GlassSurface frosted effect, chip default, and prefers-reduced-transparency stay pure CSS without SVG filters", async () => {
  const dom = setupDomEnv({ url: "https://fouladbonyan.com/" });
  const realCSS = globalThis.CSS;
  globalThis.CSS = {
    supports: () => true,
  };

  let reducedTransparency = false;
  dom.window.matchMedia = (query) => ({
    media: query,
    matches:
      query === "(prefers-reduced-transparency: reduce)" && reducedTransparency,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  });

  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);

  try {
    const { default: GlassSurface } = await import(
      "../app/GlassSurface.tsx?case=frosted"
    );

    await act(async () => {
      root.render(
        createElement(
          "div",
          null,
          createElement(GlassSurface, { className: "fg-pill", variant: "chip" }, "pill"),
          createElement(
            GlassSurface,
            { className: "fg-glass", effect: "frosted" },
            "nav",
          ),
        ),
      );
    });

    assert.equal(host.querySelectorAll("svg").length, 0);
    assert.equal(host.querySelectorAll(".glass-surface--fallback").length, 2);

    reducedTransparency = true;
    await act(async () => {
      root.render(
        createElement(
          GlassSurface,
          { className: "fg-glass", effect: "refraction" },
          "opaque",
        ),
      );
    });

    const surface = host.querySelector(".glass-surface");
    assert.ok(surface?.classList.contains("glass-surface--fallback"));
    assert.equal(surface?.querySelector("svg"), null);
  } finally {
    await act(async () => {
      root.unmount();
    });
    globalThis.CSS = realCSS;
    dom.window.close();
  }
});
