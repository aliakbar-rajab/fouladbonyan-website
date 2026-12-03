import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";
import { chromium } from "@playwright/test";
import { preview } from "vite";
import { siteConfig } from "../app/site-config.ts";

test("Chrome prints long quote notes and the footer across A4 sheets", { timeout: 60_000 }, async () => {
  const server = await preview({ preview: { host: "127.0.0.1", port: 0 } });
  try {
    const browser = await chromium.launch({ channel: "chrome" });
    try {
      const page = await browser.newPage();
      const base = `http://127.0.0.1:${server.httpServer.address().port}`;
      await page.goto(`${base}/quote-process/`);
      await page.fill('[name="fullName"]', "کاربر آزمایشی");
      await page.fill('[name="phone"]', "09121234567");
      await page.fill('[name="destination"]', "تهران");
      await page.selectOption('[name="itemProduct-1"]', "میلگرد");
      await page.fill('[name="itemQuantity-1"]', "5");
      const notes = Array.from({ length: 65 }, (_, index) =>
        `QuoteNote${String.fromCharCode(65 + Math.floor(index / 26), 65 + index % 26)}`,
      );
      await page.locator(".quote-notes summary").click();
      await page.fill('[name="notes"]', notes.join("\n"));
      await page.check('[name="acceptDisclaimer"]');
      await page.click(".quote-submit");
      await page.locator(".inv-pages .inv-footer").waitFor();

      const pdf = await page.pdf({ preferCSSPageSize: true, printBackground: true });
      const printed = execFileSync("pdftotext", ["-layout", "-", "-"], {
        input: pdf,
        encoding: "utf8",
      });
      const sheets = printed.trimEnd().split("\f");
      const lastSheet = sheets.at(-1);
      const footer = `www.${new URL(siteConfig.siteUrl).hostname.replace(/^www\./, "")}`;
      assert.ok(sheets.length > 1, "the long quote must print across multiple sheets");
      assert.deepEqual(printed.match(/QuoteNote[A-Z]{2}/g), notes);
      assert.ok(lastSheet.includes(notes.at(-1)), "the final buyer note must be on the last sheet");
      assert.ok(lastSheet.includes(footer), "the company website footer must be on the last sheet");
    } finally {
      await browser.close();
    }
  } finally {
    await new Promise((resolve) => server.httpServer.close(resolve));
  }
});
