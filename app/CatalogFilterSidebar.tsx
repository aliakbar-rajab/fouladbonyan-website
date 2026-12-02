import { useId, useMemo, useState, type ReactNode } from "react";
import { compareNumericSizeValues } from "./catalog-behavior.mjs";
import type { CatalogCategory, GroupCatalog } from "./catalog-types";
import { formatPersianNumber } from "./persian-numbers.mjs";
import { localizeCatalogValue } from "./catalog-presentation";
import { PhoneIcon } from "./icons";
import { ContactLink } from "./ContactLink";

const fetchedDateFormatter = new Intl.DateTimeFormat("fa-IR-u-ca-persian", {
  dateStyle: "short",
  timeStyle: "short",
  timeZone: "Asia/Tehran",
});

export function CatalogFilterSidebar({
  catalog,
  category,
  factoryFilter,
  sizeFilter,
  activeFilterCount,
  sidebarExtra,
  onFactoryFilterChange,
  onSizeFilterChange,
  onClearFilters,
}: {
  catalog: GroupCatalog;
  category: CatalogCategory;
  factoryFilter: string;
  sizeFilter: string;
  activeFilterCount: number;
  sidebarExtra?: ReactNode;
  onFactoryFilterChange: (value: string) => void;
  onSizeFilterChange: (value: string) => void;
  onClearFilters: () => void;
}) {
  const baseId = useId();
  const factorySelectId = `${baseId}-factory-select`;
  const sizeSelectId = `${baseId}-size-select`;
  const fieldsId = `${baseId}-filter-fields`;
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const fetchedDate = fetchedDateFormatter.format(new Date(catalog.fetchedAt));
  const sortedSizes = useMemo(
    () => [...category.filters.sizes].sort(compareNumericSizeValues),
    [category.filters.sizes],
  );

  return (
    <aside
      className="rebar-sidebar"
      aria-label={`فیلترهای قیمت ${catalog.label}`}
    >
      <section className={mobileFiltersOpen ? "filter-card is-mobile-open" : "filter-card"}>
        <header>
          <h3>فیلترها</h3>
          {activeFilterCount ? (
            <b>{formatPersianNumber(activeFilterCount)}</b>
          ) : null}
          <button
            type="button"
            className="filter-card-toggle"
            aria-expanded={mobileFiltersOpen}
            aria-controls={fieldsId}
            onClick={() => setMobileFiltersOpen((open) => !open)}
          >
            {mobileFiltersOpen ? "بستن فیلتر" : "فیلتر کارخانه و سایز"}
          </button>
        </header>
        <div className="filter-fields" id={fieldsId}>
          <label htmlFor={factorySelectId}>{category.groupingLabel}</label>
          <select
            id={factorySelectId}
            value={factoryFilter}
            onChange={(event) => onFactoryFilterChange(event.target.value)}
          >
            <option value="">همه {category.groupingLabel}‌ها</option>
            {category.filters.factories.map((factory) => (
              <option value={factory} key={factory}>
                {factory}
              </option>
            ))}
          </select>

          <label htmlFor={sizeSelectId}>سایز</label>
          <select
            id={sizeSelectId}
            value={sizeFilter}
            onChange={(event) => onSizeFilterChange(event.target.value)}
          >
            <option value="">همه سایزها</option>
            {sortedSizes.map((size) => (
              <option value={size} key={size}>
                سایز {localizeCatalogValue(size)}
              </option>
            ))}
          </select>

          <button
            className="clear-rebar-filters"
            type="button"
            onClick={onClearFilters}
            disabled={!activeFilterCount}
          >
            حذف تمامی فیلترها
          </button>
        </div>
      </section>

      {sidebarExtra}

      <section className="price-source-card" aria-label="آخرین دریافت داده">
        <span>آخرین دریافت داده</span>
        <strong>{fetchedDate}</strong>
        <p>
          قیمت‌ها به‌صورت خودکار از مرجع عمومی بازار دریافت شده‌اند و پیش
          از خرید باید با واحد فروش تأیید شوند.
        </p>
        <a href={category.sourceUrl} target="_blank" rel="noreferrer">
          منبع: {catalog.sourceName}
        </a>
      </section>

      <section className="rebar-contact-card" aria-label="قیمت قطعی و موجودی">
        <PhoneIcon className="rebar-contact-icon" />
        <strong>قیمت قطعی و موجودی</strong>
        <p>برای تأیید قیمت، تناژ و زمان تحویل با واحد فروش تماس بگیرید.</p>
        <ContactLink>تماس با واحد فروش</ContactLink>
      </section>
    </aside>
  );
}
