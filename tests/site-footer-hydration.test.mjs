import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { JSDOM } from "jsdom";
import { SiteFooter } from "../app/SiteFooter.tsx";

test("SiteFooter hydrates cleanly when the client Persian year differs from the server build year", async () => {
  const RealDate = globalThis.Date;
  const withClock = (iso) =>
    class extends RealDate {
      constructor(...args) {
        super(args.length ? args[0] : iso);
      }
    };
  let serverHtml;

  try {
    // Simulate static HTML built at 23:59 Tehran time on Esfand 29, 1404.
    globalThis.Date = withClock("2026-03-20T20:29:00.000Z");
    serverHtml = renderToString(createElement(SiteFooter));
  } finally {
    globalThis.Date = RealDate;
  }

  assert.match(serverHtml, /© ١٤٠٤|© ۱۴۰۴/);

  const dom = new JSDOM(
    `<!doctype html><html><body><div id="root">${serverHtml}</div></body></html>`,
    {
      url: "https://fouladbonyan.com/",
      pretendToBeVisual: true,
    },
  );

  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  Object.defineProperty(globalThis, "navigator", {
    value: dom.window.navigator,
    configurable: true,
  });
  globalThis.HTMLElement = dom.window.HTMLElement;
  globalThis.CustomEvent = dom.window.CustomEvent;
  globalThis.Node = dom.window.Node;
  globalThis.MutationObserver = dom.window.MutationObserver;
  globalThis.getComputedStyle = dom.window.getComputedStyle;
  globalThis.requestAnimationFrame = dom.window.requestAnimationFrame;
  globalThis.cancelAnimationFrame = dom.window.cancelAnimationFrame;

  dom.window.HTMLCanvasElement.prototype.getContext = () => null;
  dom.window.matchMedia = (query) => ({
    media: query,
    matches: false,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  });

  const recoverable = [];
  const consoleErrors = [];
  const realConsoleError = console.error;
  let reactRoot;

  console.error = (...args) => {
    consoleErrors.push(
      args.map((arg) => (arg?.stack ? arg.stack : String(arg))).join("\n"),
    );
  };

  try {
    // Simulate a visitor in Tehran (UTC+03:30) already in 1405 (Farvardin 1, 00:01).
    globalThis.Date = withClock("2026-03-20T20:31:00.000Z");

    const root = document.getElementById("root");
    assert.ok(root);

    reactRoot = hydrateRoot(root, createElement(SiteFooter), {
      onRecoverableError: (error) => {
        recoverable.push(String(error?.message ?? error));
      },
    });

    await new Promise((done) => setTimeout(done, 150));

    assert.deepEqual(
      recoverable,
      [],
      `SiteFooter hydrated with recoverable errors across year boundary:\n${recoverable.join("\n")}`,
    );
    const hydrationWarnings = consoleErrors.filter((message) =>
      /hydrat/i.test(message),
    );
    assert.deepEqual(
      hydrationWarnings,
      [],
      `SiteFooter logged hydration warnings across year boundary:\n${hydrationWarnings.join("\n")}`,
    );
  } finally {
    globalThis.Date = RealDate;
    reactRoot?.unmount();
    console.error = realConsoleError;
    dom.window.close();
  }
});
