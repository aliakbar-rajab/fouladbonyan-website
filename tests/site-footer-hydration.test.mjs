import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { JSDOM } from "jsdom";
import { SiteFooter } from "../app/SiteFooter.tsx";

test("SiteFooter hydrates cleanly when the client calendar year differs from the server build year", async () => {
  const realGetFullYear = Date.prototype.getFullYear;
  let serverHtml;

  try {
    // Simulate static HTML built in UTC on Dec 31, 2026.
    Date.prototype.getFullYear = () => 2026;
    serverHtml = renderToString(createElement(SiteFooter));
  } finally {
    Date.prototype.getFullYear = realGetFullYear;
  }

  assert.match(serverHtml, /© ٢٠٢٦|© ۲۰۲۶/);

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
    // Simulate a visitor in Tehran (UTC+03:30) already in 2027.
    Date.prototype.getFullYear = () => 2027;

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
    Date.prototype.getFullYear = realGetFullYear;
    reactRoot?.unmount();
    console.error = realConsoleError;
    dom.window.close();
  }
});
