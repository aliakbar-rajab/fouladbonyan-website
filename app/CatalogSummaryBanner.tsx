import { useMemo } from "react";
import { categoryPricing } from "./catalog-pricing.mjs";
import type { CatalogCategory } from "./catalog-types";
import { ContactLink } from "./ContactLink";
import { toPersianDigits } from "./persian-numbers.mjs";
import {
  formatCatalogFetchedAt,
  presentPrice,
  presentPriceMovement,
} from "./catalog-presentation";
import { QUOTE_FORM_HREF } from "./site-route";
import { siteConfig } from "./site-config";

function StatMarker({ type }: { type: "max" | "min" | "change" | "average" }) {
  return (
    <span className={`rebar-stat-marker is-${type}`} aria-hidden="true" />
  );
}

export function CatalogSummaryBanner({
  category,
  fetchedAt,
  taxIncluded,
  taxRate,
}: {
  category: CatalogCategory;
  fetchedAt: string;
  taxIncluded: boolean;
  taxRate: number;
}) {
  const movement = presentPriceMovement(
    category.summary.status,
    category.summary.percent,
  );

  /*
   * The headline numbers come from the category's credible rows rather than
   * from `category.summary`, which is faithful to every upstream row and so
   * inherits their mistakes. One placeholder-priced ribbed rebar row (1,400
   * تومان/kg against a 75,100 median) was enough to publish «در بازه‌ای بین
   * ۱٬۵۰۰ تا ۹۱٬۵۰۰ تومان» as this page's first sentence. The row itself still
   * shows its real price in the table below; only the aggregate ignores it.
   *
   * Date and movement stay on `category.summary`: neither is distorted by a
   * single row's price.
   */
  const pricing = useMemo(() => categoryPricing(category), [category]);
  const options = {
    unit: pricing.kind === "range" ? pricing.unit : undefined,
    taxIncluded,
    taxRate,
  };
  const prices = pricing.kind === "range"
    ? {
        min: presentPrice(pricing.min, options),
        max: presentPrice(pricing.max, options),
        average: presentPrice(pricing.average, options),
      }
    : null;

  return (
    <section
      className="rebar-summary"
      aria-labelledby={`catalog-price-title-${category.id}`}
    >
      <h3 id={`catalog-price-title-${category.id}`}>
        قیمت {category.label}
      </h3>
      {category.carriedForward ? (
        <p>
          <strong>آخرین دریافت موفق قیمت‌ها</strong>{" "}
          <time dateTime={fetchedAt}>{formatCatalogFetchedAt(fetchedAt)}</time>
          {" "}بود. داده‌های این صفحه از همان دریافت هستند.
        </p>
      ) : null}
      {pricing.kind === "unavailable" ? (
        <div className="zero-price-inquiry-card" role="region" aria-label={`استعلام فوری ${category.label}`}>
          <p>
            قیمت عددی {category.label} اعلام نشده است. برای استعلام قیمت
            روز، موجودی ضخامت/سایز و ثبت سفارش با واحد فروش تماس بگیرید یا
            درخواست پیش‌فاکتور ثبت کنید.
          </p>
          <div className="zero-price-actions">
            <ContactLink className="zero-price-btn is-primary">
              تماس فوری با فروش ({siteConfig.contact.phones[0].label})
            </ContactLink>
            <a
              href={siteConfig.contact.whatsappCommunityUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="zero-price-btn"
            >
              استعلام در واتساپ
            </a>
            <a href={QUOTE_FORM_HREF} className="zero-price-btn">
              درخواست پیش‌فاکتور {category.label}
            </a>
          </div>
        </div>
      ) : pricing.kind === "mixed" ? (
        <p>
          قیمت‌های {category.label} واحد فروش یکسان و مشخصی ندارند؛
          مبلغ و واحد هر ردیف را در جدول بررسی کنید.
        </p>
      ) : prices && (
        <>
          <p>
            قیمت {category.label}
            {!category.carriedForward && category.summary.date
              ? ` (${toPersianDigits(category.summary.date)})`
              : ""}
            {" "}در بازه‌ای بین <b>{prices.min.text}</b> تا{" "}
            <b>{prices.max.text}</b> {prices.max.suffix}
            {taxIncluded
              ? " (با احتساب ارزش افزوده) "
              : " (بدون احتساب ارزش افزوده) "}
            قرار دارد.
          </p>
          <div className="rebar-stats">
            <article className="is-max">
              <StatMarker type="max" />
              <span>بیشترین قیمت</span>
              <strong>{prices.max.text}</strong>
              <small>{prices.max.suffix}</small>
            </article>
            <article className="is-min">
              <StatMarker type="min" />
              <span>کمترین قیمت</span>
              <strong>{prices.min.text}</strong>
              <small>{prices.min.suffix}</small>
            </article>
            <article className="is-change">
              <StatMarker type="change" />
              <span>میزان نوسان روزانه</span>
              <strong>{movement.text}</strong>
              <small>نسبت به روز قبل</small>
            </article>
            <article className="is-average">
              <StatMarker type="average" />
              <span>میانگین قیمت بازار</span>
              <strong>{prices.average.text}</strong>
              <small>{prices.average.suffix}</small>
            </article>
          </div>
        </>
      )}
    </section>
  );
}
