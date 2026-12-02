import assert from "node:assert/strict";
import test from "node:test";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { setupDomEnv } from "./helpers/dom-env.mjs";
import { HeroCarousel } from "../app/HeroCarousel.tsx";
import {
  carouselReducer,
  initialCarouselState,
} from "../app/hero-carousel-state.ts";

const run = (actions, state = initialCarouselState(3)) =>
  actions.reduce(carouselReducer, state);

test("a due slide whose photo has not loaded waits instead of rotating in", () => {
  const state = run([{ type: "advance" }]);
  assert.equal(state.active, 0, "the first slide stays on screen");
  assert.equal(state.queued, 1, "the next slide waits for its photo");
  assert.equal(state.requested[1], true, "and its photo is asked for now");
});

test("a waiting slide comes on screen the moment its photo is ready", () => {
  const state = run([
    { type: "advance" },
    { type: "settled", index: 1, status: "ready" },
  ]);
  assert.equal(state.active, 1);
  assert.equal(state.queued, null);
});

test("a slide whose photo is already ready rotates in straight away", () => {
  const state = run([
    { type: "settled", index: 1, status: "ready" },
    { type: "advance" },
  ]);
  assert.equal(state.active, 1);
  assert.equal(state.queued, null);
});

test("a photo that settles for a slide nobody is waiting on changes nothing on screen", () => {
  const state = run([{ type: "settled", index: 2, status: "ready" }]);
  assert.equal(state.active, 0);
  assert.equal(state.status[2], "ready");
});

test("a broken photo is skipped, never shown blank", () => {
  const skippedWhileWaiting = run([
    { type: "settled", index: 2, status: "ready" },
    { type: "advance" },
    { type: "settled", index: 1, status: "failed" },
  ]);
  assert.equal(skippedWhileWaiting.active, 2, "the slide after the broken one comes in");

  const skippedUpFront = run([
    { type: "settled", index: 1, status: "failed" },
    { type: "advance" },
  ]);
  assert.equal(skippedUpFront.active, 0);
  assert.equal(skippedUpFront.queued, 2, "the broken slide is passed over");
});

test("jumping to a slide also waits for its photo", () => {
  const state = run([{ type: "show", index: 2 }]);
  assert.equal(state.active, 0);
  assert.equal(state.queued, 2);
  assert.equal(state.requested[2], true);
});

test("pausing drops a slide that was waiting to rotate in", () => {
  const state = run([
    { type: "advance" },
    { type: "cancelQueue" },
    { type: "settled", index: 1, status: "ready" },
  ]);
  assert.equal(state.active, 0, "the photo arriving later does not move the carousel");
  assert.equal(state.queued, null);
});

test("the carousel wraps from the last slide back to the first", () => {
  const state = run([
    { type: "settled", index: 0, status: "ready" },
    { type: "settled", index: 1, status: "ready" },
    { type: "settled", index: 2, status: "ready" },
    { type: "advance" },
    { type: "advance" },
    { type: "advance" },
  ]);
  assert.equal(state.active, 0);
});

test("F-22: HeroCarousel separates hover vs focus pause, pauses when hidden/offscreen, deprioritizes non-LCP slides, and announces manual slide navigation", async () => {
  const dom = setupDomEnv({ url: "https://fouladbonyan.com/" });

  // Simulate loaded page and instant image decode so slide jumps settle deterministically.
  Object.defineProperty(dom.window.document, "readyState", {
    value: "complete",
    configurable: true,
  });
  dom.window.HTMLImageElement.prototype.decode = () => Promise.resolve();

  let hidden = false;
  Object.defineProperty(dom.window.document, "hidden", {
    get: () => hidden,
    configurable: true,
  });

  let ioCallback = null;
  const realIO = globalThis.IntersectionObserver;
  globalThis.IntersectionObserver = class {
    constructor(cb) {
      ioCallback = cb;
    }
    observe() {}
    disconnect() {}
  };

  let timerCount = 0;
  let clearedCount = 0;
  const realSetTimeout = dom.window.setTimeout;
  const realClearTimeout = dom.window.clearTimeout;
  dom.window.setTimeout = (...args) => {
    timerCount += 1;
    return realSetTimeout(...args);
  };
  dom.window.clearTimeout = (id) => {
    clearedCount += 1;
    return realClearTimeout(id);
  };

  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);

  try {
    await act(async () => {
      root.render(
        createElement(HeroCarousel, {
          reduceMotion: false,
          onGoToPrices: () => {},
        }),
      );
    });

    const section = host.querySelector("section.hero");
    assert.ok(section);
    assert.equal(section.getAttribute("aria-roledescription"), "carousel");

    // Per-slide semantics and localized labels
    const slides = [...host.querySelectorAll(".hero-slide")];
    assert.equal(slides.length, 3);
    assert.equal(slides[0].getAttribute("role"), "group");
    assert.equal(slides[0].getAttribute("aria-roledescription"), "slide");
    assert.match(slides[0].getAttribute("aria-label") ?? "", /اسلاید ۱ از ۳/);
    assert.match(slides[1].getAttribute("aria-label") ?? "", /اسلاید ۲ از ۳/);

    // LCP image keeps fetchPriority="high"; slides > 0 use fetchPriority="low"
    const imgs = [...host.querySelectorAll(".hero-image img")];
    assert.equal(imgs.length, 3);
    assert.equal(imgs[0].getAttribute("fetchpriority"), "high");
    assert.equal(imgs[1].getAttribute("fetchpriority"), "low");
    assert.equal(imgs[2].getAttribute("fetchpriority"), "low");

    // Initial live status region is empty so page load is not interrupted
    const statusRegion = host.querySelector('[role="status"][aria-live="polite"]');
    assert.ok(statusRegion);
    assert.equal(statusRegion.textContent, "");

    // Manual navigation announces the new slide politely
    const nextBtn = host.querySelector('button[aria-label="اسلاید بعدی"]');
    assert.ok(nextBtn);
    await act(async () => {
      nextBtn.click();
    });
    assert.match(statusRegion.textContent ?? "", /اسلاید ۲ از ۳/);

    // Pause button toggles label without conflicting aria-pressed
    const pauseBtn = host.querySelector(".carousel-pause");
    assert.ok(pauseBtn);
    assert.equal(pauseBtn.getAttribute("aria-pressed"), null);

    // Split hover vs focus: focusing a control and then leaving with mouse must NOT restart timer
    await act(async () => {
      nextBtn.focus();
      section.dispatchEvent(new dom.window.MouseEvent("mouseover", { bubbles: true }));
    });
    const timersWhileFocused = timerCount;
    await act(async () => {
      section.dispatchEvent(new dom.window.MouseEvent("mouseout", { bubbles: true }));
    });
    assert.equal(
      timerCount,
      timersWhileFocused,
      "mouseleave while keyboard focus remains inside carousel must keep autoplay paused",
    );

    // Blurring resumes autoplay
    await act(async () => {
      nextBtn.blur();
      section.dispatchEvent(
        new dom.window.FocusEvent("focusout", { bubbles: true, relatedTarget: null }),
      );
    });
    assert.ok(timerCount > timersWhileFocused, "autoplay resumes once focus leaves");

    // Hiding tab pauses autoplay
    const clearedBeforeHide = clearedCount;
    await act(async () => {
      hidden = true;
      dom.window.document.dispatchEvent(new dom.window.Event("visibilitychange"));
    });
    assert.ok(clearedCount > clearedBeforeHide, "hidden tab clears autoplay timer");

    // Restoring tab restarts timer, then scrolling offscreen clears it
    await act(async () => {
      hidden = false;
      dom.window.document.dispatchEvent(new dom.window.Event("visibilitychange"));
    });
    const clearedBeforeOffscreen = clearedCount;
    await act(async () => {
      ioCallback?.([{ isIntersecting: false }]);
    });
    assert.ok(clearedCount > clearedBeforeOffscreen, "offscreen hero clears autoplay timer");
  } finally {
    await act(async () => {
      root.unmount();
    });
    dom.window.setTimeout = realSetTimeout;
    dom.window.clearTimeout = realClearTimeout;
    globalThis.IntersectionObserver = realIO;
    dom.window.close();
  }
});
