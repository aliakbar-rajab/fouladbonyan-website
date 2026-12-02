import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

/*
 * The stylesheets share one global namespace, now organized into explicit CSS
 * cascade layers (`@layer base, layout, components, theme, print, motion;`) in
 * `app/globals.css`. Within and across layers, any later sheet can still restyle
 * a class name another sheet owns, so overlaps remain explicitly declared below
 * rather than happening by accident.
 *
 * Components still cannot import CSS directly: the prerender and jsdom tests
 * run page components under plain `node --import tsx`, which cannot parse CSS
 * imports without a custom loader.
 */

const GROUPING_AT_RULES = new Set([
  "@media",
  "@supports",
  "@container",
  "@layer",
  "@scope",
  "@starting-style",
  "@document",
]);

/**
 * Parse `@layer ...;` and `@import "./globals/..." layer(...);` from globals.css
 * and return stylesheets sorted in effective CSS cascade order:
 * `(layerIndex, importIndex)`.
 */
async function cascadePlan() {
  const globals = (await read("../app/globals.css")).replace(
    /\/\*[\s\S]*?\*\//g,
    "",
  );
  const layerDeclMatch = globals.match(/@layer\s+([^;{]+);/);
  assert.ok(
    layerDeclMatch,
    "app/globals.css must declare explicit @layer order before @import statements",
  );

  const layers = layerDeclMatch[1]
    .split(",")
    .map((name) => name.trim())
    .filter(Boolean);
  const layerOrder = new Map(layers.map((name, index) => [name, index]));

  const imports = [
    ...globals.matchAll(
      /@import\s+"\.\/globals\/([^"]+)"(?:\s+layer\(([^)]+)\))?\s*;/g,
    ),
  ].map(([, name, layer], importIndex) => {
    assert.ok(
      layer,
      `${name} must specify an explicit layer(...) in app/globals.css`,
    );
    const trimmedLayer = layer.trim();
    assert.ok(
      layerOrder.has(trimmedLayer),
      `${name} imports into undeclared layer "${trimmedLayer}"`,
    );
    return {
      name,
      layer: trimmedLayer,
      layerIndex: layerOrder.get(trimmedLayer),
      importIndex,
    };
  });

  const sorted = [...imports].sort(
    (a, b) => a.layerIndex - b.layerIndex || a.importIndex - b.importIndex,
  );
  return { layers, layerOrder, imports, sorted };
}

/**
 * Strip CSS comments and replace quoted strings with empty quotes so downstream
 * tokenization never confuses delimiters or dots inside string literals.
 */
function stripCommentsAndStrings(css) {
  let out = "";
  let i = 0;
  const len = css.length;
  while (i < len) {
    const ch = css[i];
    if (ch === "/" && css[i + 1] === "*") {
      i += 2;
      while (i < len && !(css[i] === "*" && css[i + 1] === "/")) i++;
      i += 2;
      out += " ";
      continue;
    }
    if (ch === '"' || ch === "'") {
      const quote = ch;
      i++;
      while (i < len) {
        if (css[i] === "\\") {
          i += 2;
          continue;
        }
        if (css[i] === quote) {
          i++;
          break;
        }
        i++;
      }
      out += '""';
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

/**
 * Extract class names from a single CSS selector list (not a declaration value
 * or at-rule prelude), ignoring `url(...)` and numeric decimals.
 */
function extractClassesFromSelector(selectorText, found) {
  const cleaned = selectorText.replace(/url\([^)]*\)/gi, "");
  // In a selector, `.ident` is always a class selector (decimals start with a digit).
  for (const match of cleaned.matchAll(/\.([A-Za-z_][\w-]*)/g)) {
    found.add(`.${match[1]}`);
  }
}

/**
 * Tokenize a stylesheet properly (handling nested at-rules, `@scope`, and
 * native CSS nesting) and collect every class selector styled by the sheet.
 */
function classSelectors(css) {
  const src = stripCommentsAndStrings(css);
  const found = new Set();
  const len = src.length;
  let i = 0;

  function skipBlock() {
    let depth = 1;
    while (i < len && depth > 0) {
      if (src[i] === "{") depth++;
      else if (src[i] === "}") depth--;
      i++;
    }
  }

  function parseBlock(inStyleRule) {
    let prelude = "";
    let parenDepth = 0;
    let bracketDepth = 0;

    while (i < len) {
      const ch = src[i++];
      if (ch === "(") {
        parenDepth++;
        prelude += ch;
      } else if (ch === ")") {
        if (parenDepth > 0) parenDepth--;
        prelude += ch;
      } else if (ch === "[") {
        bracketDepth++;
        prelude += ch;
      } else if (ch === "]") {
        if (bracketDepth > 0) bracketDepth--;
        prelude += ch;
      } else if (ch === ";" && parenDepth === 0 && bracketDepth === 0) {
        // Regular declaration or statement at-rule; discard.
        prelude = "";
      } else if (ch === "{" && parenDepth === 0 && bracketDepth === 0) {
        const header = prelude.trim();
        prelude = "";
        if (header.startsWith("@")) {
          const atName = header.match(/^@[A-Za-z-]+/)?.[0]?.toLowerCase() ?? "";
          if (GROUPING_AT_RULES.has(atName)) {
            parseBlock(inStyleRule);
          } else {
            skipBlock();
          }
        } else {
          if (header) {
            extractClassesFromSelector(header, found);
          }
          // Recurse in case native CSS nesting declares nested rules inside.
          parseBlock(true);
        }
      } else if (ch === "}" && parenDepth === 0 && bracketDepth === 0) {
        return;
      } else {
        prelude += ch;
      }
    }
  }

  parseBlock(false);
  return found;
}

/**
 * Declared cascade relationships: `later sheet` -> the earlier sheets whose
 * class names it deliberately restyles.
 *
 * `cinematic.css` lives in `@layer theme` and intentionally restyles the
 * component sheets in `@layer components`. It is deliberately NOT declared over
 * `quote-print.css`, which lives in `@layer print` above `@layer theme`.
 */
const DECLARED_OVERRIDES = {
  "hero.css": ["header.css"],
  "home-sections.css": ["base.css"],
  "rebar.css": ["home-sections.css", "market-prices.css"],
  "footer.css": ["header.css", "glass-surface.css"],
  "contact.css": ["base.css", "home-sections.css"],
  "info.css": ["base.css", "contact.css", "home-sections.css"],
  "forms.css": ["info.css"],
  "cinematic.css": [
    "home-sections.css",
    "rebar.css",
    "hero.css",
    "market-prices.css",
    "base.css",
    "contact.css",
    "header.css",
    "info.css",
  ],
  "quote-print.css": ["forms.css", "info.css"],
};

test("globals.css declares explicit cascade layers for every imported sheet", async () => {
  const { layers, imports } = await cascadePlan();
  assert.deepEqual(layers, [
    "base",
    "layout",
    "components",
    "theme",
    "print",
    "motion",
  ]);
  assert.ok(imports.length >= 15, "expected all global stylesheets to be imported");
});

test("CSS tokenizer ignores strings, decimals, url() and supports CSS nesting", () => {
  const sample = `
    .card {
      padding: 1.5rem;
      background: url("/img/hero.webp");
      content: ".not-a-class { .ignored }";
      & .nested-child:has(.deep-state) {
        opacity: 0.5;
      }
    }
    @scope (.prices) to (.invoice-sheet) {
      table.scoped-table { color: red; }
    }
    @keyframes spin {
      from { transform: rotate(0deg); }
      to { transform: rotate(360deg); }
    }
  `;
  const classes = [...classSelectors(sample)].sort();
  assert.deepEqual(classes, [
    ".card",
    ".deep-state",
    ".nested-child",
    ".scoped-table",
  ]);
});

test("no stylesheet takes over another's class names undeclared", async () => {
  const { sorted } = await cascadePlan();
  const order = sorted.map((entry) => entry.name);
  const position = new Map(order.map((name, index) => [name, index]));
  const selectors = new Map(
    await Promise.all(
      order.map(async (name) => [
        name,
        classSelectors(await read(`../app/globals/${name}`)),
      ]),
    ),
  );

  const undeclared = [];
  for (const later of order) {
    for (const earlier of order) {
      if (position.get(earlier) >= position.get(later)) continue;
      const shared = [...selectors.get(later)].filter((name) =>
        selectors.get(earlier).has(name),
      );
      if (!shared.length) continue;
      if (DECLARED_OVERRIDES[later]?.includes(earlier)) continue;
      undeclared.push(
        `${later} restyles ${shared.length} class name(s) that ${earlier} owns, ` +
          `and wins in the cascade: ${shared.sort().join(", ")}`,
      );
    }
  }

  assert.deepEqual(
    undeclared,
    [],
    `undeclared cascade collisions:\n  ${undeclared.join("\n  ")}\n` +
      "Either rename/scope the class, or add the pair to DECLARED_OVERRIDES if the override is intended.",
  );
});

test("every declared override is still a real one", async () => {
  const { sorted } = await cascadePlan();
  const order = sorted.map((entry) => entry.name);
  const position = new Map(order.map((name, index) => [name, index]));
  const selectors = new Map(
    await Promise.all(
      order.map(async (name) => [
        name,
        classSelectors(await read(`../app/globals/${name}`)),
      ]),
    ),
  );

  const stale = [];
  for (const [later, earlierSheets] of Object.entries(DECLARED_OVERRIDES)) {
    for (const earlier of earlierSheets) {
      assert.ok(position.has(later), `${later} is no longer imported`);
      assert.ok(position.has(earlier), `${earlier} is no longer imported`);
      assert.ok(
        position.get(earlier) < position.get(later),
        `${later} is declared over ${earlier} but no longer wins in cascade order`,
      );
      const shared = [...selectors.get(later)].filter((name) =>
        selectors.get(earlier).has(name),
      );
      if (!shared.length) stale.push(`${later} over ${earlier}`);
    }
  }

  assert.deepEqual(
    stale,
    [],
    `these overrides no longer overlap and should be removed from DECLARED_OVERRIDES:\n  ${stale.join("\n  ")}`,
  );
});

test("print layer outranks theme layer and resets page backgrounds without specificity hacks", async () => {
  const { imports } = await cascadePlan();
  const themeEntry = imports.find((entry) => entry.name === "cinematic.css");
  const printEntry = imports.find((entry) => entry.name === "quote-print.css");
  assert.ok(themeEntry && printEntry);
  assert.ok(
    printEntry.layerIndex > themeEntry.layerIndex,
    `quote-print.css (${printEntry.layer}) must live in a higher cascade layer than cinematic.css (${themeEntry.layer})`,
  );

  const css = await read("../app/globals/quote-print.css");
  const printBlock = css.slice(css.indexOf("@media print"));
  assert.match(printBlock, /\bbody\s*\{[^}]*background:\s*#fff/);
  assert.match(printBlock, /#fb-site\s*\{[^}]*background:\s*#fff/);
  assert.doesNotMatch(
    printBlock,
    /html\s+(?:body|#fb-site)/,
    "print layer should not rely on html-prefixed specificity hacks",
  );
});

test("generic price table rules are scoped to .prices and excluded from .invoice-sheet", async () => {
  const css = await read("../app/globals/home-sections.css");
  assert.match(
    css,
    /@scope\s*\(\.prices\)\s+to\s*\(\.invoice-sheet\)/,
    "home-sections.css must isolate bare table rules with @scope (.prices) to (.invoice-sheet)",
  );
});

test("component and theme stylesheets avoid !important overrides", async () => {
  const { imports } = await cascadePlan();
  const checked = imports.filter(
    ({ name }) =>
      name !== "base.css" && name !== "motion.css" && name !== "quote-print.css",
  );
  const violations = [];
  for (const { name } of checked) {
    const css = stripCommentsAndStrings(await read(`../app/globals/${name}`));
    if (/!important\b/i.test(css)) {
      violations.push(name);
    }
  }
  assert.deepEqual(
    violations,
    [],
    `unexpected !important overrides in: ${violations.join(", ")}`,
  );
});
