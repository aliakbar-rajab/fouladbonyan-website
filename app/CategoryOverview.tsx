import {
  categoryPricing,
  type CategoryPricing,
} from "./catalog-pricing.mjs";
import type { CatalogCategory } from "./catalog-types";
import { formatPersianNumber } from "./persian-numbers.mjs";
import {
  presentPriceMovement,
  presentPriceRange,
} from "./catalog-presentation";
import {
  getCategoryById,
  subcategoryHref,
  type ProductGroupId,
} from "./category-meta";
import { loadGroupCatalog, type GroupCatalog } from "./catalog-reader";
import { BookOpenIcon } from "./icons";
import { CatalogLoadMessage } from "./site-ui";
import { useCatalogData } from "./use-catalog-data";

/** "۲۷ کارخانه" / "۴ گرید" -- whichever the category is actually grouped by. */
function groupingCountLabel(category: CatalogCategory) {
  const count = category.filters.factories.length;
  return `${formatPersianNumber(count)} ${category.groupingLabel}`;
}

/**
 * The price this overview advertises for one category, already presented.
 *
 * Derived from the category's credible rows rather than its stored summary,
 * for the reason CatalogSummaryBanner spells out: one upstream row carrying a
 * placeholder price otherwise sets the advertised floor. Shared by the table
 * row and the card below so the two shells cannot quote different prices for
 * the same category -- nor disagree about whether there is one to quote.
 */
function overviewPrice(pricing: CategoryPricing) {
  return presentPriceRange(pricing.kind === "range" ? pricing : null);
}

function CategoryOverviewRow({
  groupId,
  category,
  pricing,
}: {
  groupId: ProductGroupId;
  category: CatalogCategory;
  pricing: CategoryPricing;
}) {
  const href = subcategoryHref(groupId, category.id);
  const price = overviewPrice(pricing);
  const movement = presentPriceMovement(
    category.summary.status,
    category.summary.percent,
  );

  return (
    <tr className="overview-row">
      <td className="overview-cell-group">
        <a
          href={href}
          className="overview-group-link"
          title={`مشاهده جدول کامل قیمت ${category.label}`}
        >
          <strong>قیمت {category.label}</strong>
        </a>
      </td>
      <td className="overview-cell-types">
        <span>
          {groupingCountLabel(category)} · {formatPersianNumber(category.filters.sizes.length)} سایز
        </span>
      </td>
      <td className="overview-cell-price">
        <span
          className={price.available ? "price-range" : "price-call"}
          dir="rtl"
        >
          {price.text}
          {price.suffix ? <small> {price.suffix}</small> : null}
        </span>
      </td>
      <td className="overview-cell-unit">
        <span>
          {pricing.kind === "range"
            ? pricing.unit
            : pricing.kind === "mixed"
              ? "متفاوت"
              : "—"}
        </span>
      </td>
      <td className="overview-cell-status">
        <span className={`overview-status-badge ${movement.toneClass}`}>
          {movement.text}
        </span>
      </td>
      <td className="overview-cell-action">
        <a
          href={href}
          className="overview-action-link"
          aria-label={`مشاهده جدول قیمت و مشخصات ${category.label}`}
        >
          مشاهده جدول {category.label}
        </a>
      </td>
    </tr>
  );
}

function CategoryOverviewCard({
  groupId,
  category,
  pricing,
}: {
  groupId: ProductGroupId;
  category: CatalogCategory;
  pricing: CategoryPricing;
}) {
  const href = subcategoryHref(groupId, category.id);
  const price = overviewPrice(pricing);

  return (
    <article className="overview-card">
      <div className="overview-card-header">
        <div>
          <h4>
            <a href={href}>قیمت {category.label}</a>
          </h4>
          <p>{groupingCountLabel(category)} · {formatPersianNumber(category.filters.sizes.length)} سایز</p>
        </div>
      </div>
      <div className="overview-card-details">
        <div className="overview-card-price">
          <small>حدود قیمت:</small>
          <strong>
            {price.text}
            {price.suffix ? ` ${price.suffix}` : ""}
          </strong>
        </div>
        <a href={href} className="overview-card-btn">
          مشاهده جدول کامل
        </a>
      </div>
    </article>
  );
}

function CategoryOverviewContent({
  groupId,
  catalog,
}: {
  groupId: ProductGroupId;
  catalog: GroupCatalog;
}) {
  const group = getCategoryById(groupId);
  const categoryEntries = catalog.categories.map((category) => ({
    category,
    pricing: categoryPricing(category),
  }));

  return (
    <div className="steel-price-overview" id="category-overview">
      <div className="overview-header-info">
        <h3>انواع {catalog.label}</h3>
        <p>
          {group?.intro ??
            `دسته‌بندی‌های ${catalog.label} به همراه بازه قیمت روز هر نوع. برای مشاهده جدول کامل کارخانه‌ها، سایزها و استعلام لحظه‌ای، روی هر ردیف کلیک کنید.`}
        </p>
      </div>

      <div
        className="overview-table-wrapper"
        tabIndex={0}
        role="region"
        aria-label={`جدول خلاصه قیمت انواع ${catalog.label}`}
      >
        <table
          className="overview-table"
          aria-label={`جدول خلاصه قیمت انواع ${catalog.label}`}
        >
          <thead>
            <tr>
              <th scope="col">نوع {catalog.label}</th>
              <th scope="col">تعداد کارخانه/گرید و سایز</th>
              <th scope="col">حدود قیمت روز</th>
              <th scope="col">واحد</th>
              <th scope="col">وضعیت بازار</th>
              <th scope="col">دسترسی و استعلام</th>
            </tr>
          </thead>
          <tbody>
            {categoryEntries.map(({ category, pricing }) => (
              <CategoryOverviewRow
                key={category.id}
                groupId={groupId}
                category={category}
                pricing={pricing}
              />
            ))}
          </tbody>
        </table>
      </div>

      <div className="overview-mobile-cards" role="group" aria-label={`فهرست انواع ${catalog.label}`}>
        {categoryEntries.map(({ category, pricing }) => (
          <CategoryOverviewCard
            key={category.id}
            groupId={groupId}
            category={category}
            pricing={pricing}
          />
        ))}
      </div>

      {categoryGuideLinks[groupId] ? (
        <aside className="overview-guide-links" aria-label={`راهنماهای تخصصی ${catalog.label}`}>
          <span className="overview-guide-title">راهنماهای فنی و جداول وزن مرتبط:</span>
          <div className="overview-guide-items">
            {categoryGuideLinks[groupId]?.map((guide) => (
              <a key={guide.href} href={guide.href} className="overview-guide-link">
                <BookOpenIcon />
                <span>{guide.label}</span>
              </a>
            ))}
          </div>
        </aside>
      ) : null}
    </div>
  );
}

const categoryGuideLinks: Partial<
  Record<ProductGroupId, { href: string; label: string }[]>
> = {
  rebar: [
    { href: "/guide/rebar-weight-chart/", label: "جدول وزن میلگرد" },
    { href: "/guide/ribbed-vs-plain-rebar/", label: "تفاوت میلگرد آجدار و ساده" },
  ],
  beam: [
    { href: "/guide/beam-weight-chart/", label: "جدول وزن تیرآهن IPE" },
    { href: "/guide/ipe-vs-hash-beam/", label: "راهنمای انواع تیرآهن و هاش" },
  ],
};

export function CategoryOverview({
  groupId,
}: {
  groupId: ProductGroupId;
}) {
  const state = useCatalogData(loadGroupCatalog, groupId);
  const group = getCategoryById(groupId);

  if (state.status !== "ready") {
    return (
      <CatalogLoadMessage
        status={state.status}
        subject={`قیمت ${group?.label ?? "این گروه"}`}
      />
    );
  }

  return <CategoryOverviewContent groupId={groupId} catalog={state.data} />;
}
