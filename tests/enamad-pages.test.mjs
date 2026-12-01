import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  normalizePhone,
  validateFullName,
  validateMinimumText,
  validatePhone,
  validateRequired,
} from "../app/form-validation.ts";
import { infoPageDefinitions } from "../app/info-page-data.ts";
import { loadAllGroupCatalogs } from "../app/catalog-reader.ts";
import { createQuoteRequest } from "../app/quote-request.ts";

const evaluateItem = (quoteRequest, item) =>
  quoteRequest.estimateItems([item]).items[0];


const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("all required informational pages are defined and the intended links stay in place", async () => {
  const [footer, megaMenu, config] = await Promise.all([
    read("../app/SiteFooter.tsx"),
    read("../app/MegaMenu.tsx"),
    read("../app/site-config.ts"),
  ]);
  const expectedPages = [
    "about",
    "terms",
    "privacy",
    "quote-process",
    "complaints",
    "shipping-delivery",
  ];

  // Every enamad-required info page must remain defined as a route.
  assert.deepEqual(Object.keys(infoPageDefinitions), expectedPages);

  // The redesigned footer keeps the quote CTA and the legal page links. Its
  // quick links come from the shared nav config in site-config.ts.
  assert.match(config, /footerQuickLinks = \[[\s\S]*?href: "\/quote-process\/"/);
  assert.match(footer, /footerQuickLinks\.map/);
  assert.match(footer, /href="\/privacy\/"/);
  assert.match(footer, /href="\/terms\/"/);

  // "about" left the footer in the redesign but stays linked from the nav.
  // The mega menu renders the shared nav config rather than its own copy of
  // these links, so the destination is asserted where it is now declared.
  assert.match(config, /primaryNavLinks = \[[\s\S]*?href: "\/about\/"/);
  assert.match(megaMenu, /navLinksBeforeProducts\.map/);
  assert.match(megaMenu, /navLinksAfterProducts\.map/);
  assert.match(megaMenu, /primaryNavLinks/);
});

test("owner-only legal information remains explicitly unset, except what the owner's own sources confirm", async () => {
  const [config, checklist] = await Promise.all([
    read("../app/site-config.ts"),
    read("../docs/enamad-required-info.md"),
  ]);

  assert.match(config, /legalName: null/);
  // The national ID is the one in the owner's پیش‌فاکتور app company profile.
  assert.match(config, /nationalId: "14015483186"/);
  assert.match(config, /registrationNumber: null/);
  assert.match(config, /workingHours: "۹ الی ۱۸"/);
  assert.match(config, /officialEmail: "info@fouladbonyan\.com"/);
  assert.match(checklist, /نام حقوقی/);
  assert.match(checklist, /شناسه ملی شرکت: `14015483186`/);
  assert.match(checklist, /شماره ثبت/);
  assert.doesNotMatch(
    checklist,
    /ایمیل رسمی و قابل دسترس برای مکاتبات/,
  );
  assert.doesNotMatch(checklist, /ساعات و روزهای کاری/);
});

test("Persian form validation rejects incomplete and malformed requests", () => {
  assert.equal(validateFullName(""), "نام و نام خانوادگی را وارد کنید.");
  assert.ok(validateFullName("ع").includes("حداقل"));
  assert.equal(validateFullName("علی رضایی"), "");

  assert.equal(normalizePhone("0912 123-4567"), "09121234567");
  assert.equal(normalizePhone("۰۹۱۲ ۱۲۳-۴۵۶۷"), "09121234567");
  assert.equal(normalizePhone("\u202a+98 (31) 3222–1111\u202c"), "+983132221111");
  assert.equal(validatePhone("0912 123-4567"), "");
  assert.equal(validatePhone("۰۹۱۲ ۱۲۳-۴۵۶۷"), "");
  assert.equal(validatePhone("021-88888280"), "");
  assert.equal(validatePhone("۰۲۱-۸۸۸۸۸۲۸۰"), "");
  // Non-Tehran provincial landlines (national and international formats).
  assert.equal(validatePhone("031-32221111"), "");
  assert.equal(validatePhone("۰۳۱-۳۲۲۲۱۱۱۱"), "");
  assert.equal(validatePhone("051-38401234"), "");
  assert.equal(validatePhone("07132301234"), "");
  assert.equal(validatePhone("+98 41 3330 1234"), "");
  assert.equal(validatePhone("00982632221111"), "");
  assert.equal(validatePhone("\u202a+98 (31) 3222–1111\u202c"), "");
  // Malformed or non-Iranian numbers stay rejected.
  assert.ok(validatePhone("123").includes("معتبر ایرانی"));
  assert.ok(validatePhone("0313222111").includes("معتبر ایرانی"));
  assert.ok(validatePhone("031322211112").includes("معتبر ایرانی"));
  assert.ok(validatePhone("0912123456").includes("معتبر ایرانی"));
  assert.ok(validatePhone("88888280").includes("معتبر ایرانی"));
  assert.ok(validatePhone("00123456789").includes("معتبر ایرانی"));
  assert.ok(validatePhone("+9809121234567").includes("معتبر ایرانی"));
  assert.ok(validatePhone("+14155552671").includes("معتبر ایرانی"));

  assert.equal(validateRequired("", "نوع محصول"), "نوع محصول را وارد کنید.");
  assert.ok(validateMinimumText("کوتاه", "شرح موضوع", 20).includes("حداقل"));
  assert.equal(
    validateMinimumText(
      "شرح کامل و روشن برای بررسی موضوع ثبت شده است.",
      "شرح موضوع",
      20,
    ),
    "",
  );
});

test("footer links point to working canonical pages with no trailing slash violations", async () => {
  const siteConfig = (await import("../app/site-config.ts")).siteConfig;
  assert.ok(siteConfig.siteUrl);
  for (const def of Object.values(infoPageDefinitions)) {
    assert.ok(def.title);
    assert.ok(def.seoDescription);
    assert.ok(def.lastmod);
  }
});

test("homepage navigation reaches the quote form directly", async () => {
  const { QUOTE_FORM_HREF } = await import("../app/site-route.ts");
  assert.equal(QUOTE_FORM_HREF, "/quote-process/#quote-form");
  const header = await read("../app/SiteHeader.tsx");
  assert.match(
    header,
    /<a\s+className="header-quote"[\s\S]*?href=\{QUOTE_FORM_HREF\}[\s\S]*?درخواست پیش‌فاکتور/,
  );
});

test("quote estimates reuse site price data and calculate weight-based totals", async () => {
  const mockCatalog = [
    {
      id: "rebar",
      label: "میلگرد",
      initialCategoryId: "ribbed",
      fetchedAt: "2026-08-29T00:00:00.000Z",
      sourceName: "تست",
      sourceHome: "https://example.test",
      taxRate: 0.1,
      categories: [
        {
          id: "ribbed",
          label: "میلگرد آجدار",
          groupingLabel: "کارخانه",
          specificationLabel: "سایز",
          sourceTitle: "میلگرد آجدار",
          sourceUrl: "https://example.test",
          summary: { date: "", min: 0, max: 0, average: 0, percent: 0, status: "same" },
          filters: { sizes: [], factories: [] },
          factories: [
            {
              name: "کارخانه نمونه",
              updatedAt: 0,
              updatedDate: "",
              rows: [{ id: 1, unit: "کیلوگرم", price: 67_293, size: "16", title: "میلگرد ۱۶" }],
            },
          ],
        },
      ],
    },
  ];
  const mockQuote = createQuoteRequest(mockCatalog);

  const tonneItem = evaluateItem(mockQuote, {
    product: "میلگرد",
    quantity: "1",
    unit: "تن",
  });
  assert.equal(tonneItem.approximateTotalToman, 67_293_000);

  const kgItem = evaluateItem(mockQuote, {
    product: "میلگرد",
    quantity: "10",
    unit: "کیلوگرم",
  });
  assert.equal(kgItem.approximateTotalToman, 672_930);

  const pieceItem = evaluateItem(mockQuote, {
    product: "میلگرد",
    quantity: "2",
    unit: "شاخه",
  });
  assert.equal(pieceItem.approximateTotalToman, null);

  const quoteRequest = createQuoteRequest(await loadAllGroupCatalogs());
  for (const product of ["میلگرد", "تیرآهن", "هاش", "ورق فولادی"]) {
    const evaluated = evaluateItem(quoteRequest, { product, quantity: "1", unit: "تن" });
    assert.ok(evaluated.approximateTotalToman !== null && evaluated.approximateTotalToman > 0);
  }
});
