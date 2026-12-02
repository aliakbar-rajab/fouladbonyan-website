import assert from "node:assert/strict";
import test from "node:test";
import { readdir } from "node:fs/promises";
import { chromium } from "@playwright/test";
import { preview } from "vite";
import { readDist } from "./helpers/dist.mjs";

/*
 * Security headers (including CSP with frame-ancestors 'none') live in
 * `public/_headers` (copied to `dist/_headers`) so Cloudflare Pages delivers
 * them over HTTP. Every generated HTML page, redirect stub, and `404.html`
 * must stay compatible with `script-src 'self'` and `style-src 'self'` — no
 * inline scripts, no inline <style> blocks, no inline style="" attributes.
 */
const EXPECTED_CSP =
  "default-src 'self'; " +
  "script-src 'self' https://static.cloudflareinsights.com; " +
  "style-src 'self'; " +
  "img-src 'self' data:; " +
  "font-src 'self'; " +
  "media-src 'self'; " +
  "connect-src 'self'; " +
  "object-src 'none'; " +
  "base-uri 'none'; " +
  "form-action 'none'; " +
  "frame-ancestors 'none'; " +
  "upgrade-insecure-requests";

function parseGlobalHeaders(raw) {
  const headers = new Map();
  let inGlobalBlock = false;
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    if (!/^\s/.test(line)) {
      inGlobalBlock = trimmed === "/*";
      continue;
    }
    if (!inGlobalBlock) continue;
    const colon = trimmed.indexOf(":");
    if (colon === -1) continue;
    const name = trimmed.slice(0, colon).trim().toLowerCase();
    const value = trimmed.slice(colon + 1).trim();
    headers.set(name, value);
  }
  return headers;
}

test("F-04: dist/_headers delivers exact HTTP CSP, clickjacking, HSTS, and COOP headers", async () => {
  const raw = await readDist("_headers");
  const headers = parseGlobalHeaders(raw);

  const csp = headers.get("content-security-policy");
  assert.equal(csp, EXPECTED_CSP, "dist/_headers must ship the site CSP verbatim");
  assert.doesNotMatch(csp, /\*/, "CSP must name no wildcard origin");
  assert.doesNotMatch(
    csp,
    /'unsafe-inline'|'unsafe-eval'|'unsafe-hashes'/,
    "CSP must not relax script or style execution",
  );
  assert.equal(
    headers.get("content-security-policy-report-only"),
    "require-trusted-types-for 'script'",
    "dist/_headers must dry-run Trusted Types in report-only mode",
  );
  assert.equal(headers.get("x-frame-options"), "DENY");
  assert.equal(headers.get("strict-transport-security"), "max-age=31536000");
  assert.equal(
    headers.get("cross-origin-opener-policy"),
    "same-origin-allow-popups",
  );
  assert.equal(headers.get("x-content-type-options"), "nosniff");
  assert.equal(
    headers.get("referrer-policy"),
    "strict-origin-when-cross-origin",
  );
  assert.equal(
    headers.get("permissions-policy"),
    "geolocation=(), camera=(), microphone=()",
  );
});

test("F-04: built HTML files ship no meta CSP, inline styles, or inline executable scripts", async () => {
  const entries = await readdir(new URL("../dist", import.meta.url), {
    recursive: true,
  });
  const pages = entries
    .filter((entry) => entry.endsWith(".html"))
    .map((entry) => entry.split("\\").join("/"));
  assert.equal(pages.length, 70, `expected all 70 HTML files, got ${pages.length}`);

  for (const page of pages) {
    const html = await readDist(page);

    assert.doesNotMatch(
      html,
      /<meta\s+http-equiv="Content-Security-Policy"/i,
      `${page} must rely on HTTP CSP in _headers rather than a meta tag`,
    );

    const inlineStyles = html.match(/<[a-zA-Z][^>]*\sstyle="[^"]*"/g) ?? [];
    assert.deepEqual(
      inlineStyles,
      [],
      `${page} would emit ${inlineStyles.length} blocked inline style(s): ${inlineStyles.join(" | ")}`,
    );

    assert.doesNotMatch(
      html,
      /<style\b/i,
      `${page} must not embed an inline <style> block`,
    );

    for (const [, attrs] of html.matchAll(/<script\b([^>]*)>/gi)) {
      const hasSrc = /\bsrc=/i.test(attrs);
      const isDataBlock = /\btype="application\/(?:json|ld\+json)"/i.test(attrs);
      assert.ok(
        hasSrc || isDataBlock,
        `${page} carries an inline executable script tag: <script${attrs}>`,
      );
    }
  }

  const notFoundHtml = await readDist("404.html");
  assert.match(notFoundHtml, /<link\s+rel="stylesheet"\s+href="\/404\.css"\s*\/?>/);
  const notFoundCss = await readDist("404.css");
  assert.match(notFoundCss, /\.not-found-card/);
});

test("F18: the glass panes get their box and material from the stylesheet, not from a style attribute", async () => {
  const cssName = (await readdir(new URL("../dist/assets", import.meta.url)))
    .find((file) => file.endsWith(".css"));
  const css = await readDist(`assets/${cssName}`);

  const declarationsFor = (className) => {
    const found = [];
    for (const [, selectors, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (selectors.split(",").some((one) => one.trim() === className)) {
        found.push(...body.split(";"));
      }
    }
    return new Map(
      found
        .map((declaration) => declaration.split(":"))
        .filter((pair) => pair.length === 2)
        .map(([property, value]) => [property.trim(), value.trim()]),
    );
  };

  for (const [className, radius, frost, saturation] of [
    [".fg-glass", 18, 0.03, 0.92],
    [".fg-pill", 13, 0.02, 0.94],
    [".fg-chip", 11, 0.02, 0.94],
  ]) {
    const declarations = declarationsFor(className);
    assert.ok(
      declarations.size > 0,
      `${className} must have a rule carrying the pane's box and material`,
    );
    assert.equal(
      declarations.get("border-radius"),
      `${radius}px`,
      `${className} radius must come from the stylesheet`,
    );
    assert.equal(
      Number(declarations.get("--glass-frost")),
      frost,
      `${className} frost must come from the stylesheet`,
    );
    assert.equal(
      Number(declarations.get("--glass-saturation")),
      saturation,
      `${className} saturation must come from the stylesheet`,
    );
  }
});

test(
  "F-01 & F-04: real browser loads pages with HTTP CSP headers, zero violations, and no blocking preloader",
  { timeout: 120_000 },
  async () => {
    const headers = parseGlobalHeaders(await readDist("_headers"));
    // Loopback preview uses plain HTTP; strip only upgrade-insecure-requests here
    // (its verbatim presence in dist/_headers is asserted above).
    const previewHeaders = new Map(headers);
    previewHeaders.set(
      "content-security-policy",
      headers
        .get("content-security-policy")
        .replace(/;\s*upgrade-insecure-requests\b/, ""),
    );

    const server = await preview({
      preview: { host: "127.0.0.1", port: 0 },
      plugins: [
        {
          name: "apply-dist-headers",
          configurePreviewServer(previewServer) {
            previewServer.middlewares.use((_req, res, next) => {
              for (const [name, value] of previewHeaders) {
                res.setHeader(name, value);
              }
              next();
            });
          },
        },
      ],
    });

    const browser = await chromium.launch({ channel: "chrome" });
    try {
      const base = `http://127.0.0.1:${server.httpServer.address().port}`;
      const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
      const violations = [];
      const pageErrors = [];
      const consoleIssues = [];
      await page.exposeFunction("__recordCspViolation", (entry) => {
        violations.push(entry);
      });
      await page.addInitScript(() => {
        window.addEventListener("securitypolicyviolation", (event) => {
          window.__recordCspViolation({
            url: location.pathname,
            disposition: event.disposition,
            directive: event.effectiveDirective,
            blockedURI: event.blockedURI,
            sample: event.sample,
          });
        });
      });
      page.on("pageerror", (error) => pageErrors.push(String(error)));
      page.on("console", (msg) => {
        if (msg.type() === "error" || /Content Security Policy|Trusted Types/i.test(msg.text())) {
          consoleIssues.push(`${msg.type()}: ${msg.text()}`);
        }
      });

      await page.route("**/api/market-prices", (route) =>
        route.fulfill({
          json: {
            fetchedAt: new Date().toISOString(),
            sourceName: "tgju.org",
            sourceUrl: "https://www.tgju.org/",
            items: [
              { id: "gold", label: "طلای ۱۸ عیار", unit: "تومان / گرم", price: 6500000, status: "up", percent: 1.2, updatedAt: new Date().toISOString() },
              { id: "usd", label: "دلار آمریکا", unit: "تومان", price: 85000, status: "same", percent: 0, updatedAt: new Date().toISOString() },
              { id: "tether", label: "تتر", unit: "تومان", price: 85500, status: "down", percent: 0.4, updatedAt: new Date().toISOString() },
              { id: "eur", label: "یورو", unit: "تومان", price: 92000, status: "up", percent: 0.5, updatedAt: new Date().toISOString() },
            ],
          },
        }),
      );

      for (const route of ["/", "/rebar/ribbed/", "/contact/", "/quote-process/", "/404.html"]) {
        const response = await page.goto(`${base}${route}`, { waitUntil: "load" });
        assert.equal(response.headers()["x-frame-options"], "DENY");
        assert.match(response.headers()["content-security-policy"], /frame-ancestors 'none'/);
        await page.evaluate(() => document.fonts.ready);

        if (route === "/") {
          assert.equal(
            await page.locator("#fb-preloader").count(),
            0,
            "Homepage must not mount any blocking preloader overlay",
          );
          assert.equal(
            await page.locator("#root").getAttribute("inert"),
            null,
            "Homepage #root must be interactive immediately",
          );
          assert.equal(await page.locator(".site-header .brand").isVisible(), true);
          assert.equal(await page.locator("h1").isVisible(), true);
        }

        if (route === "/quote-process/") {
          await page.fill('[name="fullName"]', "کاربر آزمایشی");
          await page.fill('[name="phone"]', "09121234567");
          await page.fill('[name="destination"]', "تهران");
          await page.selectOption('[name="itemProduct-1"]', "میلگرد");
          await page.fill('[name="itemQuantity-1"]', "5");
          await page.check('[name="acceptDisclaimer"]');
          await page.click(".quote-submit");
          await page.locator(".inv-pages .print-page").waitFor();
        }

        if (route === "/404.html") {
          const styles = await page.evaluate(() => ({
            bodyBg: getComputedStyle(document.body).backgroundColor,
            cardBg: getComputedStyle(document.querySelector(".not-found-card")).backgroundColor,
          }));
          assert.equal(styles.bodyBg, "rgb(59, 59, 62)", "404.css must apply under HTTP CSP");
          assert.equal(styles.cardBg, "rgb(36, 36, 40)");
        }
      }

      assert.deepEqual(pageErrors, [], `runtime errors: ${pageErrors.join("\n")}`);
      assert.deepEqual(
        consoleIssues,
        [],
        `unexpected CSP console issues: ${consoleIssues.join("\n")}`,
      );
      assert.deepEqual(
        violations,
        [],
        `unexpected CSP / Trusted Types violations: ${JSON.stringify(violations)}`,
      );
      await page.close();
    } finally {
      await browser.close();
      await new Promise((resolve) => server.httpServer.close(resolve));
    }
  },
);
