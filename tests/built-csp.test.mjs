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

function parseHeaderRules(raw) {
  const rules = [];
  let current = null;
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    if (!/^\s/.test(line)) {
      current = { pattern: trimmed, entries: [] };
      rules.push(current);
      continue;
    }
    if (!current) continue;
    if (trimmed.startsWith("!")) {
      current.entries.push({
        detach: true,
        name: trimmed.slice(1).trim().toLowerCase(),
      });
      continue;
    }
    const colon = trimmed.indexOf(":");
    if (colon === -1) continue;
    current.entries.push({
      detach: false,
      name: trimmed.slice(0, colon).trim().toLowerCase(),
      value: trimmed.slice(colon + 1).trim(),
    });
  }
  return rules;
}

function matchesHeaderPattern(pattern, pathname) {
  if (pattern === "/*") return true;
  if (pattern.endsWith("/*")) {
    const prefix = pattern.slice(0, -1);
    return pathname.startsWith(prefix);
  }
  return pathname === pattern;
}

function resolveHeadersForPath(rules, pathname) {
  const headers = new Map();
  for (const rule of rules) {
    if (!matchesHeaderPattern(rule.pattern, pathname)) continue;
    for (const entry of rule.entries) {
      if (entry.detach) {
        headers.delete(entry.name);
      } else {
        headers.set(entry.name, entry.value);
      }
    }
  }
  return headers;
}

test("F-04 & F-06: dist/_headers delivers exact HTTP security and conservative Speculation-Rules headers", async () => {
  const raw = await readDist("_headers");
  const rules = parseHeaderRules(raw);
  const headers = resolveHeadersForPath(rules, "/");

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
  assert.equal(
    headers.get("speculation-rules"),
    '"/speculation-rules.json"',
    "HTML routes must advertise Speculation-Rules over HTTP",
  );

  const rulesHeaders = resolveHeadersForPath(rules, "/speculation-rules.json");
  assert.equal(
    rulesHeaders.get("content-type"),
    "application/speculationrules+json",
    "/speculation-rules.json must use application/speculationrules+json",
  );
  assert.equal(
    rulesHeaders.get("speculation-rules"),
    undefined,
    "/speculation-rules.json must detach Speculation-Rules",
  );
  assert.match(rulesHeaders.get("cache-control") ?? "", /public,\s*max-age=/);

  for (const staticPath of [
    "/assets/index.js",
    "/fonts/vazirmatn-arabic-variable.woff2",
    "/categories/01-rebar.jpg",
    "/brand/bonyan-foulad-daria-logo.webp",
    "/textures/dark-chequered-plate.avif",
  ]) {
    const assetHeaders = resolveHeadersForPath(rules, staticPath);
    assert.equal(
      assetHeaders.get("speculation-rules"),
      undefined,
      `${staticPath} must detach Speculation-Rules`,
    );
  }

  const speculation = JSON.parse(await readDist("speculation-rules.json"));
  assert.equal(
    speculation.prerender,
    undefined,
    "conservative F-06 config must not prerender pages",
  );
  assert.equal(Array.isArray(speculation.prefetch), true);
  assert.equal(speculation.prefetch.length, 1);
  const [rule] = speculation.prefetch;
  assert.equal(rule.tag, "conservative-prefetch");
  assert.equal(rule.eagerness, "conservative");
  const clauses = rule.where?.and ?? [];
  assert.deepEqual(clauses[0], { href_matches: "/*" });
  const serialized = JSON.stringify(clauses);
  for (const expectedExclusion of [
    '"/api"',
    '"/api/*"',
    '"/cdn-cgi"',
    '"/cdn-cgi/*"',
    '"/*\\\\?(.+)"',
    '"[data-no-speculate]"',
    '"[data-no-prerender]"',
    '"[rel~=nofollow]"',
    '"[aria-current=page]"',
    '"[download]"',
  ]) {
    assert.ok(
      serialized.includes(expectedExclusion),
      `speculation-rules.json must exclude ${expectedExclusion}`,
    );
  }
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
  "F-01, F-04 & F-06: real browser loads pages with HTTP CSP and conservative Speculation-Rules, zero violations, and intact filter handoffs",
  { timeout: 120_000 },
  async () => {
    const headerRules = parseHeaderRules(await readDist("_headers"));
    const observedPrefetches = [];
    let rulesFetchCount = 0;

    const server = await preview({
      preview: { host: "127.0.0.1", port: 0 },
      plugins: [
        {
          name: "apply-dist-headers",
          configurePreviewServer(previewServer) {
            previewServer.middlewares.use((req, res, next) => {
              const pathname = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
              const resolved = resolveHeadersForPath(headerRules, pathname);
              // Loopback preview uses plain HTTP; strip only upgrade-insecure-requests here
              // (its verbatim presence in dist/_headers is asserted above).
              const csp = resolved.get("content-security-policy");
              if (csp) {
                resolved.set(
                  "content-security-policy",
                  csp.replace(/;\s*upgrade-insecure-requests\b/, ""),
                );
              }
              if (pathname === "/speculation-rules.json") {
                rulesFetchCount += 1;
              }
              const secPurpose = String(req.headers["sec-purpose"] ?? "");
              if (secPurpose.includes("prefetch") || secPurpose.includes("prerender")) {
                observedPrefetches.push({
                  pathname,
                  secPurpose,
                  tags: String(req.headers["sec-speculation-tags"] ?? ""),
                });
              }
              const origWriteHead = res.writeHead.bind(res);
              res.writeHead = (statusCode, statusMessageOrHeaders, maybeHeaders) => {
                for (const [name, value] of resolved) {
                  res.setHeader(name, value);
                }
                if (typeof statusMessageOrHeaders === "object" && statusMessageOrHeaders !== null) {
                  const merged = { ...statusMessageOrHeaders };
                  for (const [name, value] of resolved) {
                    for (const key of Object.keys(merged)) {
                      if (key.toLowerCase() === name) delete merged[key];
                    }
                    merged[name] = value;
                  }
                  return origWriteHead(statusCode, merged);
                }
                if (typeof maybeHeaders === "object" && maybeHeaders !== null) {
                  const merged = { ...maybeHeaders };
                  for (const [name, value] of resolved) {
                    for (const key of Object.keys(merged)) {
                      if (key.toLowerCase() === name) delete merged[key];
                    }
                    merged[name] = value;
                  }
                  return origWriteHead(statusCode, statusMessageOrHeaders, merged);
                }
                return origWriteHead(statusCode, statusMessageOrHeaders, maybeHeaders);
              };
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
        if (
          msg.type() === "error" ||
          /Content Security Policy|Trusted Types|Speculation/i.test(msg.text())
        ) {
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
        assert.equal(response.headers()["speculation-rules"], '"/speculation-rules.json"');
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

          // Passive page load and hover must not spend bandwidth on prefetches.
          await page.locator('#primary-navigation a[href="/contact/"]').hover();
          await page.waitForTimeout(350);
          assert.equal(
            observedPrefetches.length,
            0,
            `conservative speculation must not prefetch on load or hover: ${JSON.stringify(observedPrefetches)}`,
          );

          // Pressing the active page link ([aria-current="page"]) must not prefetch.
          const homeLink = page.locator('#primary-navigation a[href="/"]');
          const homeBox = await homeLink.boundingBox();
          assert.ok(homeBox, "expected visible active home nav link");
          await page.mouse.move(homeBox.x + homeBox.width / 2, homeBox.y + homeBox.height / 2);
          await page.mouse.down();
          await page.waitForTimeout(200);
          await page.mouse.move(5, 5);
          await page.mouse.up();
          assert.equal(
            observedPrefetches.length,
            0,
            `active [aria-current="page"] link must not prefetch: ${JSON.stringify(observedPrefetches)}`,
          );

          // Pressing down on a normal navigation link triggers conservative prefetch.
          const contactLink = page.locator('#primary-navigation a[href="/contact/"]');
          const box = await contactLink.boundingBox();
          assert.ok(box, "expected visible /contact/ nav link");
          await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
          await page.mouse.down();
          await page.waitForTimeout(250);
          // Move off before mouseup so we test prefetch without navigating yet.
          await page.mouse.move(5, 5);
          await page.mouse.up();

          const contactPrefetch = observedPrefetches.find(
            (entry) => entry.pathname === "/contact/",
          );
          assert.ok(
            contactPrefetch,
            `expected pointerdown on /contact/ to trigger conservative prefetch; saw ${JSON.stringify(observedPrefetches)}`,
          );
          assert.match(contactPrefetch.secPurpose, /\bprefetch\b/);
          assert.doesNotMatch(contactPrefetch.secPurpose, /\bprerender\b/);
          assert.equal(contactPrefetch.tags, '"conservative-prefetch"');

          // Prefetch /rebar/ribbed/ into Chrome's live speculation cache, then
          // navigate there via a MegaMenu factory quick-pick button and confirm
          // the sessionStorage catalog filter handoff still applies intact.
          await page.locator(".products-menu-trigger").click();
          const ribbedLink = page.locator('.mega-rebar-types a[href="/rebar/ribbed/"]');
          const ribbedBox = await ribbedLink.boundingBox();
          assert.ok(ribbedBox, "expected visible /rebar/ribbed/ link in MegaMenu");
          await page.mouse.move(
            ribbedBox.x + ribbedBox.width / 2,
            ribbedBox.y + ribbedBox.height / 2,
          );
          await page.mouse.down();
          await page.waitForTimeout(250);
          await page.mouse.move(5, 5);
          await page.mouse.up();
          assert.ok(
            observedPrefetches.some((entry) => entry.pathname === "/rebar/ribbed/"),
            `expected /rebar/ribbed/ to enter prefetch cache before handoff click; saw ${JSON.stringify(observedPrefetches)}`,
          );

          // Re-open the MegaMenu if pointerup outside light-dismissed it.
          if (!(await page.locator(".mega-rebar-factories button").first().isVisible())) {
            await page.locator(".products-menu-trigger").click();
          }
          const firstFactoryButton = page
            .locator(".mega-rebar-factories button")
            .first();
          const buttonText = (await firstFactoryButton.textContent())?.trim() ?? "";
          const expectedFactory = buttonText.replace(/^میلگرد\s+/, "");
          assert.ok(expectedFactory.length > 0, "expected a rebar factory quick-pick button");

          await Promise.all([
            page.waitForURL("**/rebar/ribbed/"),
            firstFactoryButton.click(),
          ]);
          await page.waitForLoadState("load");
          const selectedFactory = await page
            .getByLabel("کارخانه", { exact: true })
            .inputValue();
          assert.equal(
            selectedFactory,
            expectedFactory,
            "MegaMenu catalog filter handoff must survive navigating to a prefetched page",
          );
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

      assert.ok(
        rulesFetchCount >= 1,
        "Chrome must fetch /speculation-rules.json via the Speculation-Rules header",
      );
      assert.deepEqual(pageErrors, [], `runtime errors: ${pageErrors.join("\n")}`);
      assert.deepEqual(
        consoleIssues,
        [],
        `unexpected CSP / Speculation console issues: ${consoleIssues.join("\n")}`,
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
