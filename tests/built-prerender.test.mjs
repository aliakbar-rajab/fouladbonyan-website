import assert from "node:assert/strict";
import test from "node:test";
import { infoPageDefinitions } from "../app/info-page-data.ts";
import {
  catalogRedirectRules,
  isConsolidatedSubcategory,
  productGroups,
  rendersCatalogOnGroupRoute,
} from "../app/category-meta.ts";
import { pageHero } from "../app/site-page.ts";
import {
  loadCompiledSite,
  loadGroupCatalogs,
  readCompiled,
} from "./helpers/dist.mjs";

/*
 * F14 — the catalog used to render `filteredFactories.slice(0, 6)`, so a
 * subcategory with more factory groups than that never put the rest into the
 * DOM at all: they appeared only after a click on `.show-more-factories`.
 * "Google Search does not interact with your page", so on /rebar/ribbed/ that
 * left 204 of 265 rows out of the served HTML. Every row now renders and the
 * overflow is hidden with CSS instead. Assert against the built pages, because
 * the whole point is what a crawler receives before any JavaScript runs.
 */
const countRows = (html) => (html.match(/class="rebar-row-group/g) ?? []).length;
const countFactoryCards = (html) =>
  (html.match(/class="factory-price-card[ "]/g) ?? []).length;

async function loadCatalogSubcategories() {
  return (await loadGroupCatalogs()).map(({ id, categories }) => ({
    groupId: id,
    categories: categories.map((category) => ({
      id: category.id,
      label: category.label,
      factories: category.factories.length,
      rows: category.factories.reduce(
        (total, factory) => total + factory.rows.length,
        0,
      ),
    })),
  }));
}

test("prerendered SSG HTML contains complete meaningful content before JavaScript runs", async () => {
  // 1. Homepage
  const homeHtml = await readCompiled("index.html");
  assert.match(
    homeHtml,
    /<div id="root">[\s\S]+<\/div>/,
    "Homepage #root must not be empty",
  );
  // The space between the two spans is deliberate: they are display:block so it
  // collapses visually, but without it the H1's text reads "...فولاد؛بنیان...".
  assert.match(
    homeHtml,
    /<h1><span>قیمت روز آهن و فولاد؛<\/span> <span>بنیان فولاد داریا<\/span><\/h1>/,
    "Homepage must contain the primary H1 in initial HTML",
  );
  assert.match(
    homeHtml,
    /class="overview-table"/,
    "Homepage must contain overview price table in initial HTML",
  );
  assert.match(
    homeHtml,
    /<script id="initial-overview-data" type="application\/json">/,
    "Homepage must embed initial-overview-data JSON for hydration",
  );

  // 2. Category pages
  for (const group of productGroups) {
    const catHtml = await readCompiled(`${group.id}/index.html`);
    assert.match(
      catHtml,
      new RegExp(`<div id="root" data-initial-category="${group.id}" data-price-rendered-at="\\d+">[\\s\\S]+<\\/div>`),
      `${group.id} #root must be prerendered with content`,
    );
    const expectedHero = pageHero({ kind: "catalog", category: group.id });
    assert.match(
      catHtml,
      new RegExp(`<h1><span>${expectedHero.h1}<\\/span><\\/h1>`),
      `${group.id} must contain expected H1 in initial HTML`,
    );
    assert.match(
      catHtml,
      /class="breadcrumb-nav"/,
      `${group.id} must contain DOM breadcrumb navigation in initial HTML`,
    );
    assert.match(
      catHtml,
      /class="hero-category-intro"/,
      `${group.id} must contain category-specific intro copy in initial HTML`,
    );
    assert.match(
      catHtml,
      /<script id="initial-page-data" type="application\/json">/,
      `${group.id} must embed initial-page-data JSON for hydration`,
    );
    // Representative price data verification
    assert.match(
      catHtml,
      /تومان/,
      `${group.id} must contain prerendered prices in initial HTML`,
    );
  }

  // 3. Contact & Info pages
  const infoPages = [
    { page: "contact", h1: "تماس با ما" },
    ...Object.entries(infoPageDefinitions).map(([page, def]) => ({
      page,
      h1: def.title,
    })),
  ];

  for (const { page, h1 } of infoPages) {
    const pageHtml = await readCompiled(`${page}/index.html`);
    assert.match(
      pageHtml,
      new RegExp(`<div id="root" data-page="${page}">[\\s\\S]+<\\/div>`),
      `${page} #root must be prerendered with content`,
    );
    assert.match(
      pageHtml,
      new RegExp(`<h1[^>]*>${h1}<\\/h1>`),
      `${page} must contain H1 in initial HTML`,
    );
    assert.match(
      pageHtml,
      /class="breadcrumb-nav"/,
      `${page} must contain DOM breadcrumb navigation in initial HTML`,
    );
  }
});

test("F14: every row of a subcategory reaches the prerendered HTML", async () => {
  const groups = await loadCatalogSubcategories();
  let multiFactoryGroups = 0;

  for (const { groupId, categories } of groups) {
    const consolidatedOnGroup = rendersCatalogOnGroupRoute(groupId);
    for (const sub of categories) {
      const isConsolidated = isConsolidatedSubcategory(groupId, sub.id);
      const pagePath = isConsolidated
        ? `${groupId}/index.html`
        : `${groupId}/${sub.id}/index.html`;
      const html = await readCompiled(pagePath);
      const page = isConsolidated ? groupId : `${groupId}/${sub.id}`;

      assert.equal(
        countRows(html),
        sub.rows,
        `${page} must prerender all ${sub.rows} rows, found ${countRows(html)}`,
      );
      assert.equal(
        countFactoryCards(html),
        sub.factories,
        `${page} must prerender all ${sub.factories} factory groups`,
      );

      if (sub.factories > 6) {
        multiFactoryGroups += 1;
        assert.ok(
          countRows(html) > 0,
          `${page} renders no rows at all`,
        );
      }
      assert.doesNotMatch(
        html,
        /is-collapsed/,
        `${page} must render all factory cards visibly without CSS display:none hiding`,
      );
    }

    // A category landing page for multi-category families must render CategoryOverview
    // -- one summary row per subcategory -- unless it consolidates its primary table
    // directly onto the parent route (angle, channel, beam).
    const landingHtml = await readCompiled(`${groupId}/index.html`);
    if (consolidatedOnGroup) {
      assert.equal(
        countRows(landingHtml),
        categories[0].rows,
        `${groupId}/ must prerender all ${categories[0].rows} rows as the primary price page, found ${countRows(landingHtml)}`,
      );
      assert.equal(
        countFactoryCards(landingHtml),
        categories[0].factories,
        `${groupId}/ must prerender all ${categories[0].factories} factory cards, found ${countFactoryCards(landingHtml)}`,
      );
      for (const sub of categories) {
        if (!isConsolidatedSubcategory(groupId, sub.id)) {
          assert.match(
            landingHtml,
            new RegExp(`href="/${groupId}/${sub.id}/"`),
            `${groupId}/ must link to its secondary ${sub.id} subcategory`,
          );
        }
      }
    } else {
      assert.equal(
        countRows(landingHtml),
        0,
        `${groupId}/ must not prerender any subcategory's PriceCatalog rows, found ${countRows(landingHtml)}`,
      );
      assert.equal(
        countFactoryCards(landingHtml),
        0,
        `${groupId}/ must not prerender any subcategory's factory cards, found ${countFactoryCards(landingHtml)}`,
      );
      const overviewRowCount = (landingHtml.match(/class="overview-row"/g) ?? []).length;
      assert.equal(
        overviewRowCount,
        categories.length,
        `${groupId}/ must prerender one CategoryOverview row per subcategory (${categories.length}), found ${overviewRowCount}`,
      );
      for (const sub of categories) {
        assert.match(
          landingHtml,
          new RegExp(`href="/${groupId}/${sub.id}/"`),
          `${groupId}/ must link to its ${sub.id} subcategory rather than hide it behind a tab click`,
        );
      }
    }
  }

  assert.ok(
    multiFactoryGroups >= 1,
    "expected at least one subcategory with more than six factory groups",
  );
});

test("F14: all mill cards on /rebar/ribbed/ render visibly with Quick Mill Filter Bar", async () => {
  const ribbed = (
    await loadCatalogSubcategories()
  )
    .find((group) => group.groupId === "rebar")
    .categories.find((sub) => sub.id === "ribbed");
  assert.ok(
    ribbed.factories > 6,
    "میلگرد آجدار is stocked by far more than six mills; this test is pointless otherwise",
  );

  const html = await readCompiled("rebar/ribbed/index.html");

  const cards = html.split('<section class="factory-price-card');
  assert.equal(
    cards.length - 1,
    ribbed.factories,
    `all ${ribbed.factories} factory groups must be present`,
  );

  assert.doesNotMatch(
    html,
    /is-collapsed|show-more-factories/,
    "factory groups must never be hidden behind display:none or expand toggles",
  );
  for (const card of cards.slice(1)) {
    assert.match(
      card,
      /class="rebar-row-group/,
      "each factory group must contain its price rows",
    );
    assert.match(card, /تومان|تماس بگیرید/, "and their prices");
  }

  assert.equal(countRows(html), ribbed.rows);

  // Quick Mill Filter Bar uses buttons inside a group (no crawlable ?factory= links)
  assert.match(html, /<div class="mill-quick-bar" role="group"/);
  const quickBarHtml =
    html.match(/<div class="mill-quick-bar" role="group"[\s\S]*?<\/div>/)?.[0] ?? "";
  assert.match(quickBarHtml, /<button type="button"/);
  assert.doesNotMatch(quickBarHtml, /<a\b/i);

  // No JavaScript-only escape hatch: nothing in the served markup defers rows.
  assert.doesNotMatch(html, /data-rows-pending|<template/);
});

test("F14: widening row coverage creates no factory or size URLs", async () => {
  const groups = await loadCatalogSubcategories();
  const site = await loadCompiledSite();
  const directorySet = new Set();
  for (const relPath of site.files.keys()) {
    const parts = relPath.split("/");
    parts.pop();
    for (let i = 1; i <= parts.length; i += 1) {
      directorySet.add(parts.slice(0, i).join("/"));
    }
  }
  const directories = [...directorySet];

  const redirectDirsByGroup = new Map();
  for (const rule of catalogRedirectRules) {
    if (rule.fromPath.length === 2) {
      const [groupId, subId] = rule.fromPath;
      const set = redirectDirsByGroup.get(groupId) ?? new Set();
      set.add(subId);
      redirectDirsByGroup.set(groupId, set);
    }
  }

  for (const { groupId, categories } of groups) {
    const allowed = new Set([
      ...categories.map((sub) => sub.id),
      ...(redirectDirsByGroup.get(groupId) ?? []),
    ]);
    const under = directories.filter((dir) => dir.startsWith(`${groupId}/`));
    for (const dir of under) {
      const segments = dir.split("/");
      assert.equal(
        segments.length,
        2,
        `${dir} is deeper than /group/subcategory/ — no per-factory or per-size tier may be generated`,
      );
      assert.ok(
        allowed.has(segments[1]),
        `${dir} is not a catalog subcategory`,
      );
    }
    assert.equal(under.length, allowed.size);
  }

  const sitemap = await readCompiled("sitemap.xml");
  const locs = (sitemap.match(/<loc>([^<]+)<\/loc>/g) ?? []).map((loc) =>
    loc.replace(/<\/?loc>/g, ""),
  );
  assert.equal(locs.length, 61, "the sitemap must contain the 61 indexable URLs and not grow");
  for (const loc of locs) {
    const depth = loc
      .replace("https://fouladbonyan.com/", "")
      .split("/")
      .filter(Boolean).length;
    assert.ok(depth <= 2, `${loc} is deeper than the two-tier product IA`);
  }
});
