import { useCallback, useEffect, useRef, useState } from "react";
import { writeCatalogFilterHandoff } from "./page-load-handoff";
import { localizeCatalogValue } from "./catalog-presentation";
import {
  productGroups,
  subcategoryHref,
  type ProductGroupId,
} from "./category-meta";
import { primaryNavLinks } from "./site-config";
import { loadMenuGroup } from "./catalog-reader";
import { CatalogLoadMessage } from "./site-ui";
import { ChevronDownIcon } from "./icons";
import { useCatalogData } from "./use-catalog-data";

const MOBILE_NAV_MEDIA = "(max-width: 900px)";

function supportsNativePopover(): boolean {
  return (
    typeof HTMLElement !== "undefined" &&
    Object.hasOwn(HTMLElement.prototype, "popover")
  );
}

function supportsAnchorPositionArea(): boolean {
  return (
    typeof CSS !== "undefined" &&
    typeof CSS.supports === "function" &&
    CSS.supports("position-area", "block-end")
  );
}

/*
 * Driven by the small menu payload (see catalog-reader.ts), never by the price
 * snapshots. The build embeds that payload on every page rendering <App />, and
 * static-entry/main.tsx seeds it before hydrateRoot, so this subtree renders
 * identically on the server and on the client for every route.
 *
 * Group and subcategory entries are real `<a href>` links pointing at canonical
 * prerendered pages. Factory and size quick-picks are `<button type="button">`
 * controls that hand the selected filter over via sessionStorage and navigate
 * cleanly to the canonical target page without minting query-string URLs.
 */
function MegaMenuSections({
  groupId,
  onFilterNavigate,
}: {
  groupId: ProductGroupId;
  onFilterNavigate: () => void;
}) {
  const state = useCatalogData(loadMenuGroup, groupId);

  if (state.status !== "ready") {
    return <CatalogLoadMessage status={state.status} subject="فهرست این گروه" />;
  }

  const group = state.data;
  // A factory or size has no page of its own, so clicking one lands on the
  // group's initial subcategory page -- which for a single-subcategory group is
  // the category URL itself. subcategoryHref owns that collapse.
  const filterBaseHref = subcategoryHref(groupId, group.initialCategoryId);
  const navigateWithFilter = (filter: { factory?: string; size?: string }) => {
    writeCatalogFilterHandoff({
      groupId,
      categoryId: group.initialCategoryId,
      ...filter,
    });
    onFilterNavigate();
    window.location.assign(filterBaseHref);
  };

  return (
    <>
      <section className="mega-rebar-types" aria-label={`انواع ${group.label}`}>
        <p className="mega-group-label">انواع {group.label}</p>
        {group.categories.map((category) => (
          <a
            href={subcategoryHref(groupId, category.id)}
            key={category.id}
            onClick={onFilterNavigate}
          >
            {`قیمت ${category.label}`}
          </a>
        ))}
      </section>

      <section
        className="mega-rebar-factories"
        aria-label={`${group.groupingLabel}‌های ${group.label}`}
      >
        <p className="mega-group-label">
          {group.groupingLabel}‌های {group.label}
        </p>
        <div>
          {group.factories.map((factory) => (
            <button
              type="button"
              key={factory}
              onClick={() => navigateWithFilter({ factory })}
            >
              {group.label} {factory}
            </button>
          ))}
        </div>
      </section>

      <section className="mega-rebar-sizes" aria-label={`سایزهای ${group.label}`}>
        <p className="mega-group-label">سایزهای {group.label}</p>
        <div>
          {group.sizes.map((size) => (
            <button
              type="button"
              key={size}
              onClick={() => navigateWithFilter({ size })}
            >
              {group.label} {localizeCatalogValue(size)}
            </button>
          ))}
        </div>
      </section>
    </>
  );
}

type MegaMenuProps = {
  onMobileClose: () => void;
  activeGroup?: ProductGroupId;
  currentHref?: string;
  inMobileDrawer?: boolean;
};

/*
 * The flat links are siteConfig.primaryNavLinks, in its order, so this shell
 * cannot rename a destination the other shells use -- /#prices read
 * "راهنمای استعلام" here while PrimaryNav and the footer called the same href
 * "قیمت روز آهن و فولاد", which is exactly the drift that config exists to
 * prevent. The products dropdown stands in for the /#products entry: it is a
 * disclosure button rather than a link, and it drills into the same
 * destinations that anchor reaches.
 */
const productsEntryIndex = primaryNavLinks.findIndex(
  (link) => link.href === "/#products",
);
const navLinksBeforeProducts = primaryNavLinks.slice(0, productsEntryIndex);
const navLinksAfterProducts = primaryNavLinks.slice(productsEntryIndex + 1);

export function MegaMenu({
  onMobileClose,
  activeGroup = "rebar",
  currentHref,
  inMobileDrawer = false,
}: MegaMenuProps) {
  const [productsOpen, setProductsOpen] = useState(false);
  const [megaProduct, setMegaProduct] = useState<ProductGroupId>(
    () => activeGroup ?? "rebar",
  );

  /*
   * While the panel is shut, the group it shows is not a choice anyone has
   * made yet -- it is just the group of the page you are on. That was kept in
   * sync by an effect that called setMegaProduct whenever the panel was
   * closed, which is a render triggering a second render to copy a prop into
   * state (react-hooks/set-state-in-effect). Derive it instead: `megaProduct`
   * now only holds a pick made *inside* an open panel, and a closed panel
   * always reads straight from `activeGroup`.
   */
  const shownProduct = productsOpen ? megaProduct : (activeGroup ?? "rebar");

  const productMenuRef = useRef<HTMLDivElement>(null);
  const productTriggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  const navId = inMobileDrawer
    ? "mobile-primary-navigation"
    : "primary-navigation";
  const panelId = inMobileDrawer
    ? "mobile-product-navigation"
    : "product-navigation";

  const closeProductsPanel = useCallback(() => {
    const panel = popoverRef.current;
    if (
      !inMobileDrawer &&
      panel &&
      supportsNativePopover() &&
      typeof panel.hidePopover === "function"
    ) {
      try {
        if (panel.matches(":popover-open")) {
          panel.hidePopover();
        }
      } catch {
        // Ignore if the popover is already hidden.
      }
    }
    setProductsOpen(false);
  }, [inMobileDrawer]);

  // Listen to native Popover API `toggle` events on desktop so browser-managed
  // light-dismiss, Escape dismissal, focus restoration, and `popoverTarget`
  // invocations stay synced with React state (`aria-expanded`, active group).
  useEffect(() => {
    if (inMobileDrawer || !supportsNativePopover()) return undefined;
    const panel = popoverRef.current;
    if (!panel) return undefined;

    const handleToggle = (event: Event) => {
      const nextOpen = (event as ToggleEvent).newState === "open";
      if (nextOpen) {
        setMegaProduct(activeGroup);
        // Fallback vertical alignment when Popover is supported but CSS Anchor
        // Positioning (`position-area`) is not (e.g. Firefox).
        const trigger = productTriggerRef.current;
        if (trigger && !supportsAnchorPositionArea()) {
          const rect = trigger.getBoundingClientRect();
          panel.style.setProperty(
            "--mega-fallback-top",
            `${Math.max(0, Math.round(rect.bottom + 6))}px`,
          );
        }
      }
      setProductsOpen(nextOpen);
    };

    panel.addEventListener("toggle", handleToggle);
    return () => {
      panel.removeEventListener("toggle", handleToggle);
    };
  }, [inMobileDrawer, activeGroup]);

  // Close an open desktop popover if the viewport shrinks into the mobile
  // breakpoint so top-layer state never drifts behind the hidden desktop bar.
  useEffect(() => {
    if (
      inMobileDrawer ||
      !productsOpen ||
      typeof window === "undefined" ||
      typeof window.matchMedia !== "function"
    ) {
      return undefined;
    }

    const mediaQuery = window.matchMedia(MOBILE_NAV_MEDIA);
    const handleBreakpointChange = (event: MediaQueryListEvent) => {
      if (event.matches) closeProductsPanel();
    };
    mediaQuery.addEventListener("change", handleBreakpointChange);
    return () => {
      mediaQuery.removeEventListener("change", handleBreakpointChange);
    };
  }, [inMobileDrawer, productsOpen, closeProductsPanel]);

  // Fallback outside-click and Escape handling ONLY for environments lacking
  // native Popover API support (legacy browsers and jsdom).
  useEffect(() => {
    if (inMobileDrawer || !productsOpen || supportsNativePopover()) {
      return undefined;
    }

    const closeOnOutsideClick = (event: MouseEvent) => {
      if (!productMenuRef.current?.contains(event.target as Node)) {
        setProductsOpen(false);
      }
    };
    const closeOnEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape") return;
      const focusWasInsideMenu = productMenuRef.current?.contains(
        document.activeElement,
      );
      setProductsOpen(false);
      if (focusWasInsideMenu) productTriggerRef.current?.focus();
    };

    document.addEventListener("pointerdown", closeOnOutsideClick);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsideClick);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [inMobileDrawer, productsOpen]);

  const handleTriggerClick = () => {
    if (!inMobileDrawer && supportsNativePopover()) {
      // Native `popoverTarget` toggles the popover; `toggle` syncs state.
      return;
    }
    const nextOpen = !productsOpen;
    if (nextOpen) {
      setMegaProduct(activeGroup);
      const panel = popoverRef.current;
      const trigger = productTriggerRef.current;
      if (!inMobileDrawer && panel && trigger && !supportsAnchorPositionArea()) {
        const rect = trigger.getBoundingClientRect();
        panel.style.setProperty(
          "--mega-fallback-top",
          `${Math.max(0, Math.round(rect.bottom + 6))}px`,
        );
      }
    }
    setProductsOpen(nextOpen);
  };

  return (
    <nav className="primary-nav" id={navId} aria-label="فهرست اصلی">
      {navLinksBeforeProducts.map((link) => (
        <a
          key={link.href}
          href={link.href}
          aria-current={currentHref === link.href ? "page" : undefined}
          onClick={onMobileClose}
        >
          {link.label}
        </a>
      ))}
      <div className="products-menu" ref={productMenuRef}>
        <button
          type="button"
          ref={productTriggerRef}
          className="products-menu-trigger"
          popoverTarget={inMobileDrawer ? undefined : panelId}
          aria-expanded={productsOpen}
          aria-controls={panelId}
          onClick={handleTriggerClick}
        >
          قیمت روز محصولات
          <ChevronDownIcon />
        </button>
        <div
          id={panelId}
          ref={popoverRef}
          popover={inMobileDrawer ? undefined : "auto"}
          className="product-dropdown rebar-mega-menu"
          hidden={inMobileDrawer ? !productsOpen : undefined}
          data-popover-open={
            !inMobileDrawer && productsOpen ? "true" : undefined
          }
        >
          <MegaMenuSections
            groupId={shownProduct}
            onFilterNavigate={() => {
              closeProductsPanel();
              onMobileClose();
            }}
          />

          <section className="mega-other-products" aria-label="گروه محصولات">
            <p className="mega-group-label">گروه محصولات</p>
            <div>
              {productGroups.map((group) => (
                <a
                  href={subcategoryHref(group.id)}
                  key={group.id}
                  className={`mega-group-link${shownProduct === group.id ? " is-active" : ""}`}
                  aria-current={shownProduct === group.id ? "true" : undefined}
                  data-no-speculate=""
                  onClick={(event) => {
                    /*
                     * These switch which group the open panel is showing, so a
                     * plain click is intercepted. Everything else a link
                     * promises still has to work: this used to preventDefault
                     * unconditionally, which killed ctrl/cmd-click and
                     * shift-click on a control that looks like a link, points
                     * at a real page and shows that page in the status bar.
                     * Middle-click never reached this handler and opened the
                     * tab all along, so the two gestures disagreed.
                     */
                    if (
                      event.metaKey ||
                      event.ctrlKey ||
                      event.shiftKey ||
                      event.altKey ||
                      event.button !== 0
                    ) {
                      return;
                    }
                    event.preventDefault();
                    setMegaProduct(group.id);
                  }}
                >
                  {`قیمت ${group.label}`}
                </a>
              ))}
            </div>
          </section>
        </div>
      </div>
      {navLinksAfterProducts.map((link) => (
        <a
          key={link.href}
          href={link.href}
          aria-current={currentHref === link.href ? "page" : undefined}
          onClick={onMobileClose}
        >
          {link.label}
        </a>
      ))}
    </nav>
  );
}
