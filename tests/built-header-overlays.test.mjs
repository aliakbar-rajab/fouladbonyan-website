import assert from "node:assert/strict";
import test from "node:test";
import { chromium, expect } from "@playwright/test";
import { preview } from "vite";

async function startPreview() {
  const server = await preview({ preview: { host: "127.0.0.1", port: 0 } });
  return {
    base: `http://127.0.0.1:${server.httpServer.address().port}`,
    close: () => new Promise((resolve) => server.httpServer.close(resolve)),
  };
}

test(
  "F-07: desktop and tablet MegaMenu uses native Popover API with light-dismiss, Escape, and viewport-safe positioning",
  { timeout: 120_000 },
  async () => {
    const server = await startPreview();
    const browser = await chromium.launch({ channel: "chrome" });
    try {
      for (const viewport of [
        { name: "desktop-1440", width: 1440, height: 900 },
        { name: "tablet-1024", width: 1024, height: 768 },
      ]) {
        const page = await browser.newPage({
          viewport: { width: viewport.width, height: viewport.height },
        });
        await page.goto(server.base, { waitUntil: "load" });
        await page.locator("#primary-navigation").waitFor();

        // Homepage link receives aria-current="page"
        const homeAriaCurrent = await page
          .locator('#primary-navigation a[href="/"]')
          .getAttribute("aria-current");
        assert.equal(homeAriaCurrent, "page", `${viewport.name}: home link must have aria-current="page"`);

        const trigger = page.locator("#primary-navigation .products-menu-trigger");
        const panel = page.locator("#product-navigation");

        assert.equal(await trigger.getAttribute("popovertarget"), "product-navigation");
        assert.equal(await panel.getAttribute("popover"), "auto");
        assert.equal(await trigger.getAttribute("aria-expanded"), "false");
        assert.equal(await panel.evaluate((el) => el.matches(":popover-open")), false);

        // Open via native popovertarget and let entry transition settle
        await trigger.click();
        await page.waitForFunction(
          () =>
            document.getElementById("product-navigation")?.matches(":popover-open") &&
            document
              .querySelector("#primary-navigation .products-menu-trigger")
              ?.getAttribute("aria-expanded") === "true",
        );
        await page.evaluate(async () => {
          const el = document.getElementById("product-navigation");
          await Promise.allSettled(el.getAnimations().map((a) => a.finished));
        });

        // Verify panel sits inside viewport bounds with zero horizontal clipping
        const bounds = await page.evaluate(() => {
          const rect = document.getElementById("product-navigation").getBoundingClientRect();
          const triggerRect = document
            .querySelector("#primary-navigation .products-menu-trigger")
            .getBoundingClientRect();
          return {
            viewportWidth: document.documentElement.clientWidth,
            viewportHeight: document.documentElement.clientHeight,
            left: rect.left,
            right: rect.right,
            top: rect.top,
            bottom: rect.bottom,
            triggerBottom: triggerRect.bottom,
          };
        });
        assert.ok(
          bounds.left >= -1 && bounds.right <= bounds.viewportWidth + 1,
          `${viewport.name}: popover [${Math.round(bounds.left)}, ${Math.round(bounds.right)}] overflows viewport width ${bounds.viewportWidth}`,
        );
        assert.ok(
          bounds.top >= bounds.triggerBottom - 2,
          `${viewport.name}: popover top (${Math.round(bounds.top)}) should appear below trigger (${Math.round(bounds.triggerBottom)})`,
        );

        // Switching product group inside open popover keeps popover open
        await page.locator('#product-navigation .mega-other-products a[href="/beam/"]').click();
        assert.equal(await panel.evaluate((el) => el.matches(":popover-open")), true);
        const typesText = await page.locator("#product-navigation .mega-rebar-types").textContent();
        assert.ok(typesText?.includes("تیرآهن"), `${viewport.name}: switching group must update panel`);

        // Native Escape closes popover, syncs aria-expanded via toggle event, and restores focus
        await page.keyboard.press("Escape");
        await page.waitForFunction(
          () =>
            !document.getElementById("product-navigation")?.matches(":popover-open") &&
            document
              .querySelector("#primary-navigation .products-menu-trigger")
              ?.getAttribute("aria-expanded") === "false",
        );
        const focusedIsTrigger = await page.evaluate(
          () =>
            document.activeElement ===
            document.querySelector("#primary-navigation .products-menu-trigger"),
        );
        assert.equal(focusedIsTrigger, true, `${viewport.name}: Escape must return focus to trigger`);

        // Re-open and test native light-dismiss by clicking outside
        await trigger.click();
        await page.waitForFunction(
          () =>
            document.getElementById("product-navigation")?.matches(":popover-open") &&
            document
              .querySelector("#primary-navigation .products-menu-trigger")
              ?.getAttribute("aria-expanded") === "true",
        );
        await page.mouse.click(12, viewport.height - 12);
        await page.waitForFunction(
          () =>
            !document.getElementById("product-navigation")?.matches(":popover-open") &&
            document
              .querySelector("#primary-navigation .products-menu-trigger")
              ?.getAttribute("aria-expanded") === "false",
        );

        await page.close();
      }
    } finally {
      await browser.close();
      await server.close();
    }
  },
);

test(
  "F-02: mobile navigation drawer uses top-layer modal <dialog> with Escape, backdrop dismiss, inline MegaMenu, no body overflow lock, and resize auto-close",
  { timeout: 120_000 },
  async () => {
    const server = await startPreview();
    const browser = await chromium.launch({ channel: "chrome" });
    try {
      const page = await browser.newPage({ viewport: { width: 375, height: 812 } });
      await page.goto(server.base, { waitUntil: "load" });
      await page.locator(".nav-toggle").waitFor();

      const toggle = page.locator(".nav-toggle");
      const dialog = page.locator("#mobile-navigation-drawer");

      assert.equal(await toggle.getAttribute("aria-expanded"), "false");
      assert.equal(await dialog.evaluate((el) => el.matches(":modal")), false);

      // Open modal drawer and let @starting-style slide-in transition finish
      await toggle.click();
      await page.waitForFunction(
        () => document.getElementById("mobile-navigation-drawer")?.matches(":modal"),
      );
      await page.evaluate(async () => {
        const el = document.getElementById("mobile-navigation-drawer");
        await Promise.allSettled(el.getAnimations().map((a) => a.finished));
      });
      assert.equal(await toggle.getAttribute("aria-expanded"), "true");

      // Body overflow must remain untouched; overscroll containment must be applied via CSS
      const styles = await page.evaluate(() => {
        const dialogEl = document.getElementById("mobile-navigation-drawer");
        const rect = dialogEl.getBoundingClientRect();
        return {
          bodyInlineOverflow: document.body.style.overflow,
          dialogOverscroll: getComputedStyle(dialogEl).overscrollBehavior,
          left: rect.left,
          right: rect.right,
          width: rect.width,
          viewportWidth: document.documentElement.clientWidth,
        };
      });
      assert.equal(styles.bodyInlineOverflow, "");
      assert.equal(styles.dialogOverscroll, "contain");
      assert.ok(
        styles.left > 0 && styles.right <= styles.viewportWidth + 1,
        `RTL mobile drawer [${Math.round(styles.left)}, ${Math.round(styles.right)}] should leave a clickable backdrop peek on the left`,
      );

      // Expand inline MegaMenu disclosure inside the modal drawer
      const mobileProductsTrigger = page.locator(
        "#mobile-navigation-drawer .products-menu-trigger",
      );
      await mobileProductsTrigger.click();
      await page.locator("#mobile-product-navigation:not([hidden])").waitFor();
      assert.equal(await mobileProductsTrigger.getAttribute("aria-expanded"), "true");

      // Escape dismisses the modal dialog and returns focus to .nav-toggle
      await page.keyboard.press("Escape");
      await page.waitForFunction(
        () => !document.getElementById("mobile-navigation-drawer")?.open,
      );
      // The native close event updates React after the open attribute is removed.
      await expect(toggle).toHaveAttribute("aria-expanded", "false");
      const returnedToToggle = await page.evaluate(
        () => document.activeElement === document.querySelector(".nav-toggle"),
      );
      assert.equal(returnedToToggle, true, "Escape must restore focus to .nav-toggle");

      // Re-open and dismiss via backdrop click (left peek area)
      await toggle.click();
      await page.waitForFunction(
        () => document.getElementById("mobile-navigation-drawer")?.matches(":modal"),
      );
      await page.mouse.click(12, 400);
      await page.waitForFunction(
        () => !document.getElementById("mobile-navigation-drawer")?.open,
      );
      await expect(toggle).toHaveAttribute("aria-expanded", "false");

      // Re-open on mobile, then resize above 900px: drawer auto-closes & body scrolls normally
      await toggle.click();
      await page.waitForFunction(
        () => document.getElementById("mobile-navigation-drawer")?.matches(":modal"),
      );
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.waitForFunction(
        () => !document.getElementById("mobile-navigation-drawer")?.open,
      );
      const desktopState = await page.evaluate(() => ({
        bodyInlineOverflow: document.body.style.overflow,
        headerNavDisplay: getComputedStyle(document.querySelector(".header-nav")).display,
      }));
      assert.equal(desktopState.bodyInlineOverflow, "");
      assert.notEqual(desktopState.headerNavDisplay, "none");

      await page.close();
    } finally {
      await browser.close();
      await server.close();
    }
  },
);
