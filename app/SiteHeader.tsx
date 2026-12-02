import { QUOTE_FORM_HREF } from "./site-route";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Brand } from "./site-ui";
import { LightPillar } from "./LightPillar";
import { MenuIcon, CloseIcon, PhoneIcon } from "./icons";
import { siteConfig } from "./site-config";

const MOBILE_NAV_MEDIA = "(max-width: 900px)";

/*
 * One header for every route. App.tsx, ContactPage.tsx and InnerPageLayout.tsx
 * each carried their own copy of this markup, which is why they had drifted
 * apart into three slightly different bars. The navigation is the only part
 * that genuinely differs per route, so it arrives as a render prop and the
 * chrome around it lives here once.
 *
 * The bar is two bands: identity plus the two actions on top, navigation
 * beneath. Both are full-bleed, so the rule between them spans the whole
 * viewport instead of stopping under the logo the way the old grid-scoped
 * nav row did.
 */
type SiteHeaderProps = {
  brandHref?: string;
  renderNav: (args: {
    mobileOpen: boolean;
    closeMobileNav: () => void;
  }) => ReactNode;
};

export function SiteHeader({
  brandHref = "#top",
  renderNav,
}: SiteHeaderProps) {
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [drawerMounted, setDrawerMounted] = useState(false);
  const [compact, setCompact] = useState(false);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const drawerRef = useRef<HTMLDialogElement>(null);

  /*
   * Above the nav-toggle breakpoint, the identity band scrolls away with the
   * page and only `.header-nav` stays pinned -- a plain CSS `position:
   * sticky` on that band, no JS involved. Below it, navigation lives behind
   * the toggle button in this same band, so the whole header has to stay
   * reachable instead of scrolling off; `compact` is what lets it give most
   * of its height back once the reader has left the top, without losing the
   * toggle. A sentinel above the header drives that state: an
   * IntersectionObserver fires twice per visit, where a scroll listener would
   * run on every frame.
   */
  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!sentinel || typeof IntersectionObserver !== "function") return undefined;

    const observer = new IntersectionObserver(
      ([entry]) => setCompact(!entry.isIntersecting),
      { threshold: 0 },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, []);

  const openMobileNav = useCallback(() => {
    setDrawerMounted(true);
    setMobileNavOpen(true);
  }, []);

  const closeMobileNav = useCallback(() => {
    setMobileNavOpen(false);
  }, []);

  // Synchronize React state with the native modal `<dialog>` top-layer state.
  // Modal `<dialog>` provides focus containment, inert background, Escape /
  // back-gesture dismissal, and automatic focus restoration without mutating
  // `document.body.style.overflow`.
  useEffect(() => {
    const dialog = drawerRef.current;
    if (!dialog) return;

    if (mobileNavOpen) {
      if (!dialog.open) {
        if (typeof dialog.showModal === "function") {
          dialog.showModal();
        } else {
          dialog.setAttribute("open", "");
        }
      }
    } else if (dialog.open) {
      if (typeof dialog.close === "function") {
        dialog.close();
      } else {
        dialog.removeAttribute("open");
      }
    }
  }, [mobileNavOpen]);

  // Fallback light-dismiss for browsers without `<dialog closedby="any">`
  // (e.g. Safari): require both press and release outside the dialog bounds so
  // a drag selection ending on the backdrop never dismisses accidentally.
  useEffect(() => {
    const dialog = drawerRef.current;
    if (!mobileNavOpen || !dialog) return undefined;
    if (
      typeof HTMLDialogElement !== "undefined" &&
      "closedBy" in HTMLDialogElement.prototype
    ) {
      return undefined;
    }

    const isOutsideDialog = (event: PointerEvent) => {
      const rect = dialog.getBoundingClientRect();
      return (
        event.clientX < rect.left ||
        event.clientX > rect.right ||
        event.clientY < rect.top ||
        event.clientY > rect.bottom
      );
    };

    let pressedOutside = false;
    const onPointerDown = (event: PointerEvent) => {
      pressedOutside = isOutsideDialog(event);
    };
    const onPointerUp = (event: PointerEvent) => {
      if (pressedOutside && isOutsideDialog(event)) {
        closeMobileNav();
      }
      pressedOutside = false;
    };

    dialog.addEventListener("pointerdown", onPointerDown);
    dialog.addEventListener("pointerup", onPointerUp);
    return () => {
      dialog.removeEventListener("pointerdown", onPointerDown);
      dialog.removeEventListener("pointerup", onPointerUp);
    };
  }, [mobileNavOpen, closeMobileNav]);

  // Auto-close the mobile drawer when resizing back above the 900px desktop
  // breakpoint so the modal dialog never stays stranded over desktop nav.
  useEffect(() => {
    if (
      typeof window === "undefined" ||
      typeof window.matchMedia !== "function"
    ) {
      return undefined;
    }
    const mediaQuery = window.matchMedia(MOBILE_NAV_MEDIA);
    const handleBreakpointChange = (event: MediaQueryListEvent) => {
      if (!event.matches) {
        closeMobileNav();
        setDrawerMounted(false);
      }
    };
    mediaQuery.addEventListener("change", handleBreakpointChange);
    return () => {
      mediaQuery.removeEventListener("change", handleBreakpointChange);
    };
  }, [closeMobileNav]);

  return (
    <>
      <div className="header-sentinel" ref={sentinelRef} aria-hidden="true" />

      <header
        className={`site-header${compact ? " is-compact" : ""}`}
        id="top"
      >
        <LightPillar placement="header" />

        <div className="header-bar">
          <div className="shell header-bar-inner">
            <Brand headerLogo href={brandHref} />

            <div className="header-actions">
              {/*
                Labelled explicitly because the copy beside the icon is hidden
                below 1080px, which would otherwise leave a tel: link whose
                whole accessible name was a decorative glyph. The label repeats
                the visible text so it still satisfies label-in-name where the
                copy is shown.
              */}
              <a
                className="header-phone"
                href={siteConfig.contact.phones[0].href}
                aria-label={`تماس با واحد فروش ${siteConfig.contact.phones[0].label}`}
              >
                <PhoneIcon className="header-phone-icon" />
                <span className="header-phone-copy">
                  <small>تماس با واحد فروش</small>
                  <b dir="ltr">{siteConfig.contact.phones[0].label}</b>
                </span>
              </a>

              <button
                className="nav-toggle"
                type="button"
                aria-expanded={mobileNavOpen}
                aria-controls="mobile-navigation-drawer"
                aria-label={mobileNavOpen ? "بستن فهرست" : "فهرست اصلی"}
                onClick={() => {
                  if (mobileNavOpen) closeMobileNav();
                  else openMobileNav();
                }}
              >
                {mobileNavOpen ? (
                  <CloseIcon className="nav-toggle-icon" />
                ) : (
                  <MenuIcon className="nav-toggle-icon" />
                )}
              </button>
            </div>
          </div>
        </div>
      </header>

      {/*
        Outside `<header>` on purpose: a `position: sticky` box can only stay
        stuck while its own parent's box is still in the scrollport, and the
        identity band above is short. Sitting here instead, its containing
        block is the page-spanning wrapper around header+main+footer, so it
        stays stuck for the whole scroll. Below 900px this bar is hidden by CSS
        and navigation moves into the modal `<dialog>` drawer below.
      */}
      <div className="header-nav">
        <div
          className="light-pillar-container light-pillar-container--static"
          aria-hidden="true"
        />

        <div className="shell header-nav-inner">
          {renderNav({ mobileOpen: false, closeMobileNav })}

          <div className="header-nav-actions">
            <a
              className="header-sticky-phone"
              href={siteConfig.contact.phones[0].href}
              aria-label={`تماس با واحد فروش ${siteConfig.contact.phones[0].label}`}
              onClick={closeMobileNav}
            >
              <PhoneIcon className="header-sticky-phone-icon" />
              <b dir="ltr">{siteConfig.contact.phones[0].label}</b>
            </a>

            <a
              className="header-quote"
              href={QUOTE_FORM_HREF}
              onClick={closeMobileNav}
            >
              درخواست پیش‌فاکتور
            </a>
          </div>
        </div>
      </div>

      {/*
        Native modal `<dialog>` navigation drawer for viewports <= 900px.
        Children mount on first open so prerendered static HTML and desktop
        pages never duplicate navigation landmarks or IDs, and stay mounted
        through close transitions until resizing back to desktop.
      */}
      <dialog
        ref={drawerRef}
        id="mobile-navigation-drawer"
        className="mobile-nav-drawer"
        aria-labelledby={drawerMounted ? "mobile-nav-drawer-title" : undefined}
        aria-label={drawerMounted ? undefined : "فهرست اصلی"}
        onClose={() => setMobileNavOpen(false)}
        {...({ closedby: "any" } as Record<string, string>)}
      >
        {drawerMounted ? (
          <>
            <div className="mobile-nav-drawer-head">
              <span
                id="mobile-nav-drawer-title"
                className="mobile-nav-drawer-title"
              >
                فهرست اصلی
              </span>
              <button
                type="button"
                className="mobile-nav-close"
                aria-label="بستن فهرست"
                onClick={closeMobileNav}
              >
                <CloseIcon className="nav-toggle-icon" />
              </button>
            </div>

            <div className="mobile-nav-drawer-body">
              {renderNav({ mobileOpen: true, closeMobileNav })}

              <div className="mobile-nav-drawer-actions">
                <a
                  className="header-quote"
                  href={QUOTE_FORM_HREF}
                  onClick={closeMobileNav}
                >
                  درخواست پیش‌فاکتور
                </a>
              </div>
            </div>
          </>
        ) : null}
      </dialog>
    </>
  );
}
