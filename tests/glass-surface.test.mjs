import assert from "node:assert/strict";
import test from "node:test";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { setupDomEnv } from "./helpers/dom-env.mjs";

const CHROME_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36";
const SAFARI_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15";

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

test("GlassSurface skips SVG mounting, layout reads, and observers when SVG filters are unsupported", async () => {
  const dom = setupDomEnv({ url: "https://fouladbonyan.com/" });
  Object.defineProperty(dom.window.navigator, "userAgent", {
    value: SAFARI_UA,
    configurable: true,
  });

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
      "../app/GlassSurface.tsx?case=safari"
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
    globalThis.ResizeObserver = realResizeObserver;
    globalThis.IntersectionObserver = realIntersectionObserver;
    dom.window.close();
  }
});

test("GlassSurface mounts the SVG filter and ResizeObserver when SVG filters are supported", async () => {
  const dom = setupDomEnv({ url: "https://fouladbonyan.com/" });
  Object.defineProperty(dom.window.navigator, "userAgent", {
    value: CHROME_UA,
    configurable: true,
  });

  // jsdom does not implement CSS backdropFilter; emulate Chromium accepting url(...).
  Object.defineProperty(dom.window.CSSStyleDeclaration.prototype, "backdropFilter", {
    get() {
      return this._backdropFilter ?? "";
    },
    set(value) {
      this._backdropFilter = String(value);
    },
    configurable: true,
  });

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
      "../app/GlassSurface.tsx?case=chrome"
    );

    await act(async () => {
      root.render(
        createElement(GlassSurface, { className: "fg-glass" }, "refractive"),
      );
    });

    const surface = host.querySelector(".glass-surface");
    assert.ok(surface);
    assert.ok(surface.classList.contains("glass-surface--svg"));

    const svg = surface.querySelector("svg.glass-surface__filter");
    assert.ok(svg, "expected SVG filter carrier to mount");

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
    globalThis.ResizeObserver = realResizeObserver;
    dom.window.close();
  }
});
