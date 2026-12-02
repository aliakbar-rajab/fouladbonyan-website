import { QUOTE_FORM_HREF } from "./site-route";
import {
  FormEvent,
  useEffect,
  useRef,
} from "react";
import CatalogPrices from "./CatalogPrices";
import { CategoryOverview } from "./CategoryOverview";
import { SteelPriceOverview } from "./SteelPriceOverview";
import { productGroups, type ProductGroupId, subcategoryHref } from "./category-meta";
import { siteConfig } from "./site-config";
import { ContactLink } from "./ContactLink";
import { SiteFooter } from "./SiteFooter";
import { SectionTitle } from "./site-ui";
import { CategoryGrid } from "./CategoryGrid";
import { HeroCarousel } from "./HeroCarousel";
import { MarketPrices } from "./MarketPrices";
import { MegaMenu } from "./MegaMenu";
import { SiteHeader } from "./SiteHeader";
import { useMediaQuery } from "./use-media-query";
import { PhoneIcon, WhatsAppIcon } from "./icons";
import { KnowledgeSection } from "./KnowledgeSection";
import { QuoteCtaSection } from "./QuoteCtaSection";
import {
  PRICE_WORKSPACE_ID,
  scrollToPriceWorkspace,
  useCatalogWorkspace,
} from "./use-catalog-workspace";

export default function App({
  initialCategory,
  initialSubcategory,
  initialSubcategoryLabel,
}: {
  initialCategory?: ProductGroupId;
  initialSubcategory?: string;
  initialSubcategoryLabel?: string;
} = {}) {
  const workspace = useCatalogWorkspace({
    initialCategory,
    initialSubcategory,
    initialSubcategoryLabel,
  });

  const reduceMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const didAutoScrollCategoryRoute = useRef(false);

  useEffect(() => {
    if (!workspace.isCategoryRoute || didAutoScrollCategoryRoute.current) return;
    didAutoScrollCategoryRoute.current = true;
    scrollToPriceWorkspace();
  }, [workspace.isCategoryRoute]);

  const submitSearch = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    await workspace.submitSearch();
    scrollToPriceWorkspace();
  };

  const handleClearSearch = () => {
    workspace.clearSearch();
    scrollToPriceWorkspace();
  };

  return (
    <div id="fb-site">
      <a className="skip-link" href="#main-content">
        رفتن به محتوای اصلی
      </a>

      <SiteHeader
        brandHref={workspace.brandHref}
        renderNav={({ mobileOpen, closeMobileNav }) => (
          <MegaMenu
            onMobileClose={closeMobileNav}
            activeGroup={workspace.activeGroup}
            currentHref={workspace.isCategoryRoute ? undefined : "/"}
            inMobileDrawer={mobileOpen}
          />
        )}
      />

      <main id="main-content">
        <HeroCarousel
          reduceMotion={reduceMotion}
          onGoToPrices={scrollToPriceWorkspace}
          hero={workspace.hero}
        />

        <MarketPrices />

        <section className="prices section" id="prices">
          <div className="shell">
            <SectionTitle
              title={workspace.heading.title}
              description={workspace.heading.description}
            />

            <div className="price-workspace" id={PRICE_WORKSPACE_ID}>
              <div className="price-workspace-tools">
                <search>
                  <form className="site-search" onSubmit={submitSearch}>
                    <label className="sr-only" htmlFor="site-search">
                      جست‌وجوی محصول
                    </label>
                    <input
                      id="site-search"
                      name="q"
                      type="search"
                      enterKeyHint="search"
                      autoCorrect="off"
                      autoCapitalize="none"
                      spellCheck={false}
                      placeholder="جست‌وجوی میلگرد، ورق، تیرآهن و…"
                      value={workspace.search.input}
                      onChange={(event) => workspace.setSearchInput(event.target.value)}
                    />
                    <button
                      type="submit"
                      disabled={workspace.search.isSearching}
                    >
                      {workspace.search.isSearching ? "در حال جست‌وجو…" : "جست‌وجو"}
                    </button>
                  </form>
                </search>

                <p className="search-status" role="status" aria-live="polite">
                  {workspace.search.statusMessage}
                  {workspace.search.isActive ? (
                    <button type="button" onClick={handleClearSearch}>
                      پاک‌کردن جست‌وجو
                    </button>
                  ) : null}
                </p>

                <div className="product-select-mobile">
                  <label htmlFor="product-family-select">گروه محصول</label>
                  <select
                    id="product-family-select"
                    value={workspace.selectedGroupValue}
                    onChange={(event) => {
                      const groupId = event.target.value as ProductGroupId;
                      if (!workspace.selectTab(groupId)) {
                        window.location.assign(subcategoryHref(groupId));
                      }
                    }}
                  >
                    <option value="" disabled>انتخاب گروه محصول</option>
                    {productGroups.map((group) => (
                      <option value={group.id} key={group.id}>
                        {group.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="product-tabs-viewport">
                  <nav
                    className="product-tabs"
                    aria-label="گروه محصولات"
                  >
                    {productGroups.map((group) => {
                      const selected = group.id === workspace.selectedTabId;
                      return (
                        <a
                          href={subcategoryHref(group.id)}
                          aria-current={
                            selected && workspace.isCategoryRoute
                              ? "page"
                              : undefined
                          }
                          key={group.id}
                          onClick={(event) => {
                            workspace.selectTab(group.id, event);
                          }}
                        >
                          {group.shortLabel}
                        </a>
                      );
                    })}
                  </nav>
                </div>
              </div>

              {workspace.viewMode === "home-overview" && (
                <SteelPriceOverview />
              )}

              {workspace.viewMode === "category-overview" && workspace.visibleGroup && (
                <div className="product-panel">
                  <CategoryOverview groupId={workspace.visibleGroup.id} />
                </div>
              )}

              {workspace.viewMode === "catalog" && workspace.visibleGroup && (
                <div className="product-panel">
                  <CatalogPrices
                    key={`${workspace.visibleGroup.id}-${workspace.activeViewRequest.requestId}`}
                    groupId={workspace.visibleGroup.id}
                    requestedView={workspace.activeViewRequest}
                  />
                </div>
              )}

              {workspace.viewMode === "empty" && (
                <div className="empty-state" role="status">
                  <h3>محصولی پیدا نشد</h3>
                  <p>عبارت دیگری جست‌وجو کنید یا با واحد فروش تماس بگیرید.</p>
                  <a href={siteConfig.contact.phones[0].href} dir="ltr">
                    {siteConfig.contact.phones[0].label}
                  </a>
                </div>
              )}
            </div>

            {workspace.viewMode === "home-overview" ? <CategoryGrid /> : null}
          </div>
        </section>

        <KnowledgeSection />

        <QuoteCtaSection />
      </main>

      <SiteFooter />

      <div className="mobile-actions" role="group" aria-label="اقدام‌های سریع">
        <ContactLink>
          <PhoneIcon className="mobile-action-icon" />
          تماس
        </ContactLink>
        <a
          href={siteConfig.contact.whatsappCommunityUrl}
          target="_blank"
          rel="noopener noreferrer"
        >
          <WhatsAppIcon className="mobile-action-icon" />
          واتساپ
        </a>
        <a href={QUOTE_FORM_HREF}>درخواست پیش‌فاکتور</a>
      </div>
    </div>
  );
}
