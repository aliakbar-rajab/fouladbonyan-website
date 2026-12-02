import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { JSDOM, VirtualConsole } from "jsdom";

const preloaderSource = await readFile(
  new URL("../public/preloader/fb-preloader.js", import.meta.url),
  "utf8",
);

async function runPreloader({
  url = "https://fouladbonyan.com/",
  reducedMotion = false,
  seen = false,
  requestIdleCallback = undefined,
  playResult = () => Promise.resolve(),
} = {}) {
  const errors = [];
  const virtualConsole = new VirtualConsole();
  virtualConsole.on("jsdomError", (error) => {
    errors.push(error);
  });

  const dom = new JSDOM(
    '<!doctype html><html><body><div id="root"></div></body></html>',
    {
      url,
      runScripts: "outside-only",
      pretendToBeVisual: true,
      virtualConsole,
    },
  );

  const { window } = dom;
  window.addEventListener("error", (event) => {
    errors.push(event.error ?? new Error(event.message));
  });

  if (seen) {
    window.sessionStorage.setItem(
      "bonyan-foulad-daria-preloader-seen-v9",
      "1",
    );
  }

  window.matchMedia = (query) => ({
    media: query,
    matches:
      reducedMotion && query.includes("prefers-reduced-motion: reduce"),
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  });

  if (requestIdleCallback === undefined) {
    delete window.requestIdleCallback;
  } else {
    window.requestIdleCallback = requestIdleCallback;
  }

  window.HTMLMediaElement.prototype.play = function play() {
    return playResult(this);
  };

  let warmupEvents = 0;
  window.addEventListener("fb:preloader-warmup", () => {
    warmupEvents += 1;
  });

  const domReady =
    window.document.readyState === "loading"
      ? new Promise((resolve) => {
          window.document.addEventListener("DOMContentLoaded", resolve, {
            once: true,
          });
        })
      : Promise.resolve();

  window.eval(preloaderSource);
  await domReady;

  return {
    dom,
    window,
    document: window.document,
    errors,
    getWarmupEvents: () => warmupEvents,
    close: () => dom.window.close(),
  };
}

function waitForWarmup(win, timeoutMs = 1000) {
  if (win.__fbPreloaderWarmup) {
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`Timed out waiting for fb:preloader-warmup after ${timeoutMs}ms`));
    }, timeoutMs);
    win.addEventListener(
      "fb:preloader-warmup",
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
  });
}

test("preloader falls back to setTimeout when requestIdleCallback is unavailable (Safari)", async () => {
  const ctx = await runPreloader({ requestIdleCallback: undefined });
  try {
    const { window, document, errors } = ctx;
    assert.equal(typeof window.requestIdleCallback, "undefined");

    const overlay = document.getElementById("fb-preloader");
    const root = document.getElementById("root");
    const video = overlay?.querySelector("video");
    assert.ok(overlay, "preloader overlay should mount on /");
    assert.ok(video, "preloader video should be rendered");
    assert.equal(document.body.classList.contains("fb-preloader-active"), true);
    assert.equal(root?.hasAttribute("inert"), true);
    assert.equal(root?.getAttribute("aria-hidden"), "true");
    assert.equal(window.__fbPreloaderWarmup, undefined);

    const scheduledDelays = [];
    const realSetTimeout = window.setTimeout.bind(window);
    window.setTimeout = (fn, delay, ...args) => {
      scheduledDelays.push(delay);
      return realSetTimeout(fn, delay, ...args);
    };

    const warmupPromise = waitForWarmup(window);
    video.dispatchEvent(new window.Event("playing"));

    assert.deepEqual(errors, [], "playing listener must not throw without requestIdleCallback");
    assert.ok(
      scheduledDelays.includes(200),
      `expected 200ms setTimeout fallback, got delays: ${scheduledDelays.join(", ")}`,
    );

    await warmupPromise;
    assert.equal(window.__fbPreloaderWarmup, true);
    assert.equal(ctx.getWarmupEvents(), 1);

    // Once the app is ready and the video finishes, teardown restores the page.
    window.__fbSiteReady = true;
    video.dispatchEvent(new window.Event("ended"));
    assert.equal(document.body.classList.contains("fb-preloader-active"), false);
    assert.equal(root?.hasAttribute("inert"), false);
    assert.equal(root?.hasAttribute("aria-hidden"), false);
    assert.equal(overlay.classList.contains("is-leaving"), true);
    assert.equal(
      window.sessionStorage.getItem("bonyan-foulad-daria-preloader-seen-v9"),
      "1",
    );
  } finally {
    ctx.close();
  }
});

test("preloader uses requestIdleCallback when available", async () => {
  const idleCalls = [];
  const ctx = await runPreloader({
    requestIdleCallback: (callback, options) => {
      idleCalls.push({ callback, options });
      return 1;
    },
  });
  try {
    const { window, document, errors } = ctx;
    const video = document.querySelector("#fb-preloader video");
    assert.ok(video);

    video.dispatchEvent(new window.Event("playing"));

    assert.deepEqual(errors, []);
    assert.equal(idleCalls.length, 1);
    assert.deepEqual({ ...idleCalls[0].options }, { timeout: 800 });
    assert.equal(window.__fbPreloaderWarmup, undefined);

    idleCalls[0].callback();
    assert.equal(window.__fbPreloaderWarmup, true);
    assert.equal(ctx.getWarmupEvents(), 1);
  } finally {
    ctx.close();
  }
});

test("skipping during playback signals warmup once and clears the fallback timer", async () => {
  const ctx = await runPreloader({ requestIdleCallback: undefined });
  try {
    const { window, document, errors } = ctx;
    const video = document.querySelector("#fb-preloader video");
    const skip = document.querySelector(".fb-preloader__skip");
    assert.ok(video && skip);

    video.dispatchEvent(new window.Event("playing"));
    window.__fbSiteReady = true;
    skip.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));

    assert.deepEqual(errors, []);
    assert.equal(window.__fbPreloaderWarmup, true);
    assert.equal(ctx.getWarmupEvents(), 1);

    // Wait past the 200ms fallback window to verify no duplicate event fires.
    await new Promise((resolve) => setTimeout(resolve, 260));
    assert.equal(ctx.getWarmupEvents(), 1);
  } finally {
    ctx.close();
  }
});

test("autoplay rejection shows the manual play prompt and signals warmup immediately", async () => {
  const ctx = await runPreloader({
    requestIdleCallback: undefined,
    playResult: () => Promise.reject(new Error("NotAllowedError")),
  });
  try {
    const { window, document, errors } = ctx;
    await waitForWarmup(window);

    const overlay = document.getElementById("fb-preloader");
    assert.deepEqual(errors, []);
    assert.equal(overlay?.classList.contains("needs-play"), true);
    assert.equal(window.__fbPreloaderWarmup, true);
    assert.equal(ctx.getWarmupEvents(), 1);
  } finally {
    ctx.close();
  }
});

test("preloader skips overlay and warms up immediately on inner routes and reduced motion", async () => {
  const inner = await runPreloader({ url: "https://fouladbonyan.com/rebar/" });
  try {
    assert.deepEqual(inner.errors, []);
    assert.equal(inner.document.getElementById("fb-preloader"), null);
    assert.equal(inner.window.__fbPreloaderWarmup, true);
    assert.equal(inner.getWarmupEvents(), 1);
    assert.equal(
      inner.window.sessionStorage.getItem(
        "bonyan-foulad-daria-preloader-seen-v9",
      ),
      null,
      "inner-route visit must not suppress the intro on a later / visit",
    );
  } finally {
    inner.close();
  }

  const reduced = await runPreloader({ reducedMotion: true });
  try {
    assert.deepEqual(reduced.errors, []);
    assert.equal(reduced.document.getElementById("fb-preloader"), null);
    assert.equal(reduced.window.__fbPreloaderWarmup, true);
    assert.equal(reduced.getWarmupEvents(), 1);
    assert.equal(
      reduced.window.sessionStorage.getItem(
        "bonyan-foulad-daria-preloader-seen-v9",
      ),
      "1",
    );
  } finally {
    reduced.close();
  }
});
