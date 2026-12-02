import { QUOTE_FORM_HREF } from "./site-route";
import {
  useEffect,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
  type Dispatch,
} from "react";
import { productGroups } from "./category-meta";
import { Breadcrumb } from "./Breadcrumb";
import type { CatalogPageHero } from "./site-page";
import { getHeroImageSources } from "./image-utils";
import { ArrowIcon } from "./icons";
import { toPersianDigits } from "./persian-numbers.mjs";
import {
  carouselReducer,
  initialCarouselState,
  type CarouselAction,
} from "./hero-carousel-state";

const heroSlides = productGroups.slice(0, 3);
const HERO_SLIDE_INTERVAL_MS = 9_000;

/**
 * "ready" once the photo has loaded and decoded, "failed" if it is broken.
 * decode() can also reject for an image that did load (a decode abandoned
 * under memory pressure), so only a zero-width completed image is a failure.
 * Where decode() is missing (jsdom), the load and error events decide.
 */
function whenPhotoSettles(img: HTMLImageElement): Promise<"ready" | "failed"> {
  const outcome = () =>
    img.complete && img.naturalWidth === 0 ? "failed" : "ready";
  if (typeof img.decode === "function") {
    return img.decode().then(() => "ready" as const, outcome);
  }
  if (img.complete) return Promise.resolve(outcome());
  return new Promise((resolve) => {
    img.addEventListener("load", () => resolve("ready"), { once: true });
    img.addEventListener("error", () => resolve("failed"), { once: true });
  });
}

function subscribeToPageLoad(callback: () => void) {
  window.addEventListener("load", callback);
  return () => window.removeEventListener("load", callback);
}

/** True once the window `load` event has fired; false in the prerender. */
function usePageLoaded() {
  return useSyncExternalStore(
    subscribeToPageLoad,
    () => document.readyState === "complete",
    () => false,
  );
}

type HeroCarouselProps = {
  reduceMotion: boolean;
  onGoToPrices: () => void;
  hero?: CatalogPageHero | null;
};

export function HeroCarousel({
  reduceMotion,
  onGoToPrices,
  hero,
}: HeroCarouselProps) {
  const [carousel, dispatch] = useReducer(
    carouselReducer,
    heroSlides.length,
    initialCarouselState,
  );
  const activeSlide = carousel.active;
  const pageLoaded = usePageLoaded();
  /*
   * Separate pause reasons so leaving with the pointer never overrides
   * keyboard focus inside the carousel, an explicit user pause, a hidden tab,
   * or an offscreen hero.
   */
  const [userPaused, setUserPaused] = useState(false);
  const [hoverPaused, setHoverPaused] = useState(false);
  const [focusPaused, setFocusPaused] = useState(false);
  const [tabHidden, setTabHidden] = useState(false);
  const [offscreen, setOffscreen] = useState(false);
  const [liveAnnouncement, setLiveAnnouncement] = useState("");
  const heroRef = useRef<HTMLElement>(null);
  const pendingManualAnnouncementRef = useRef(false);

  const carouselPaused =
    userPaused || hoverPaused || focusPaused || tabHidden || offscreen;

  const isCategory = Boolean(hero);

  // Pause autoplay and cancel queued rotations whenever the tab is hidden.
  useEffect(() => {
    if (isCategory || typeof document === "undefined") return undefined;
    const syncVisibility = () => {
      const hidden = document.hidden;
      setTabHidden(hidden);
      if (hidden) dispatch({ type: "cancelQueue" });
    };
    syncVisibility();
    document.addEventListener("visibilitychange", syncVisibility);
    return () => {
      document.removeEventListener("visibilitychange", syncVisibility);
    };
  }, [isCategory]);

  // Pause autoplay while the hero carousel is scrolled out of the viewport.
  useEffect(() => {
    const section = heroRef.current;
    if (isCategory || !section || typeof IntersectionObserver === "undefined") {
      return undefined;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        const hiddenOffscreen = !(entries[0]?.isIntersecting ?? true);
        setOffscreen(hiddenOffscreen);
        if (hiddenOffscreen) dispatch({ type: "cancelQueue" });
      },
      { threshold: 0.05 },
    );
    observer.observe(section);
    return () => observer.disconnect();
  }, [isCategory]);

  // One timer per slide shown. While a due slide waits for its photo there is
  // nothing to count down; showing it starts the next interval.
  const isWaiting = carousel.queued !== null;
  useEffect(() => {
    if (isCategory || reduceMotion || carouselPaused || isWaiting) {
      return undefined;
    }
    const timer = window.setTimeout(
      () => dispatch({ type: "advance" }),
      HERO_SLIDE_INTERVAL_MS,
    );
    return () => window.clearTimeout(timer);
  }, [activeSlide, carouselPaused, isCategory, isWaiting, reduceMotion]);

  // Announce user-triggered slide changes politely once the slide becomes active
  // (never interrupting initial load or automatic rotation).
  useEffect(() => {
    if (!pendingManualAnnouncementRef.current) return;
    pendingManualAnnouncementRef.current = false;
    const current = heroSlides[activeSlide];
    setLiveAnnouncement(
      `اسلاید ${toPersianDigits(String(activeSlide + 1))} از ${toPersianDigits(String(heroSlides.length))}: ${current.label}`,
    );
  }, [activeSlide]);

  // Holding the carousel also drops a slide that was waiting to rotate in.
  const pauseWith = (setPaused: (paused: boolean) => void) => {
    setPaused(true);
    dispatch({ type: "cancelQueue" });
  };

  const showSlideManually = (index: number) => {
    pendingManualAnnouncementRef.current = true;
    dispatch({ type: "show", index });
  };

  if (hero) {
    const heroSources = getHeroImageSources(hero.image);

    return (
      <div className="hero-frame hero-frame-category">
        <section
          className="hero hero-category"
          aria-label={`معرفی و قیمت روز ${hero.label}`}
        >
          <picture className="hero-image is-active">
            <source
              type="image/avif"
              srcSet={heroSources.avifSrcSet}
              sizes={heroSources.sizes}
            />
            <source
              type="image/webp"
              srcSet={heroSources.webpSrcSet}
              sizes={heroSources.sizes}
            />
            <img
              src={heroSources.fallbackSrc}
              srcSet={heroSources.jpgSrcSet}
              sizes={heroSources.sizes}
              alt={hero.label}
              width={heroSources.width}
              height={heroSources.height}
              decoding="async"
              loading="eager"
              fetchPriority="high"
            />
          </picture>
          <div className="hero-overlay" />
          <div className="shell hero-content">
            <Breadcrumb items={hero.breadcrumb} />
            <h1>
              <span>{hero.h1}</span>
            </h1>
            <p className="hero-category-intro">{hero.intro}</p>
            <div className="hero-actions">
              <button
                className="hero-price-jump"
                type="button"
                onClick={onGoToPrices}
              >
                مشاهده جدول قیمت {hero.label}
              </button>
              <a href={QUOTE_FORM_HREF}>
                درخواست پیش‌فاکتور {hero.label}
              </a>
            </div>
          </div>
        </section>
      </div>
    );
  }


  const slide = heroSlides[activeSlide];

  const totalSlidesFa = toPersianDigits(String(heroSlides.length));

  return (
    <div className="hero-frame">
      <section
        ref={heroRef}
        className="hero"
        aria-roledescription="carousel"
        aria-label="محصولات منتخب بنیان فولاد داریا"
        onMouseEnter={() => pauseWith(setHoverPaused)}
        onMouseLeave={() => setHoverPaused(false)}
        onFocus={() => pauseWith(setFocusPaused)}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) {
            setFocusPaused(false);
          }
        }}
      >
        {heroSlides.map((item, index) => {
          const heroSources = getHeroImageSources(item.heroImage ?? item.image);
          const isCurrentActive = index === activeSlide;
          const isFirstSlide = index === 0;
          const hasPhoto =
            isFirstSlide || pageLoaded || carousel.requested[index];
          const slidePositionLabel = `اسلاید ${toPersianDigits(String(index + 1))} از ${totalSlidesFa}: ${item.label}`;
          return (
            <div
              key={item.id}
              className="hero-slide"
              role="group"
              aria-roledescription="slide"
              aria-label={slidePositionLabel}
            >
              <picture
                className={`hero-image${isCurrentActive ? " is-active" : ""}`}
              >
                {hasPhoto ? (
                  <>
                    <source
                      type="image/avif"
                      srcSet={heroSources.avifSrcSet}
                      sizes={heroSources.sizes}
                    />
                    <source
                      type="image/webp"
                      srcSet={heroSources.webpSrcSet}
                      sizes={heroSources.sizes}
                    />
                    <SlidePhoto
                      index={index}
                      dispatch={dispatch}
                      isLcpImage={isFirstSlide}
                      src={heroSources.fallbackSrc}
                      srcSet={heroSources.jpgSrcSet}
                      sizes={heroSources.sizes}
                      alt={item.label}
                      width={heroSources.width}
                      height={heroSources.height}
                    />
                  </>
                ) : null}
              </picture>
            </div>
          );
        })}
        <div className="hero-overlay" />
        <div className="shell hero-content">
          {/*
            The spans are `display: block`, so this space collapses visually --
            but without it the two lines concatenate into
            "...فولاد؛بنیان..." for anything reading textContent.
          */}
          <h1>
            <span>قیمت روز آهن و فولاد؛</span>{" "}
            <span>بنیان فولاد داریا</span>
          </h1>
          <p className="hero-lede">
            بنیان فولاد داریا؛ دسترسی سریع به قیمت، مشخصات و مسیر استعلام{" "}
            {slide.label} و دیگر مقاطع فولادی.
          </p>
          <div className="hero-actions">
            <button
              className="hero-price-jump"
              type="button"
              onClick={onGoToPrices}
            >
              ورود به مرکز قیمت فولاد
            </button>
            <a href={QUOTE_FORM_HREF}>درخواست پیش‌فاکتور</a>
          </div>
        </div>

        <div className="shell hero-live-dock" role="note" aria-label="وضعیت مرکز قیمت">
          <div>
            <span className="hero-live-dot" aria-hidden="true" />
            <strong>قیمت‌های جاری فولاد</strong>
          </div>
          <p>تفکیک محصول، کارخانه و مشخصات فنی</p>
          <p>منبع و زمان دریافت کنار جدول‌ها</p>
        </div>

        <p className="sr-only" role="status" aria-live="polite" aria-atomic="true">
          {liveAnnouncement}
        </p>

        <div className="shell carousel-controls">
          <button
            type="button"
            aria-label="اسلاید قبلی"
            onClick={() =>
              showSlideManually(
                (activeSlide - 1 + heroSlides.length) % heroSlides.length,
              )
            }
          >
            <ArrowIcon className="carousel-arrow is-previous" />
          </button>
          <div className="carousel-dots" role="group" aria-label="انتخاب اسلاید">
            {heroSlides.map((item, index) => (
              <button
                type="button"
                key={item.id}
                className={index === activeSlide ? "is-active" : ""}
                aria-label={`اسلاید ${toPersianDigits(String(index + 1))} از ${totalSlidesFa}: ${item.label}`}
                aria-current={index === activeSlide ? "true" : undefined}
                onClick={() => showSlideManually(index)}
              />
            ))}
          </div>
          <button
            type="button"
            aria-label="اسلاید بعدی"
            onClick={() =>
              showSlideManually((activeSlide + 1) % heroSlides.length)
            }
          >
            <ArrowIcon className="carousel-arrow is-next" />
          </button>
          {!reduceMotion ? (
            <button
              className="carousel-pause"
              type="button"
              aria-label={
                userPaused ? "ادامه پخش اسلایدها" : "توقف اسلایدها"
              }
              onClick={() => {
                if (userPaused) setUserPaused(false);
                else pauseWith(setUserPaused);
              }}
            >
              {userPaused ? "پخش" : "توقف"}
            </button>
          ) : null}
        </div>
      </section>
    </div>
  );
}

/**
 * A slide photo that reports once it has loaded and decoded. `decode()`
 * settles only then, so a slide never fades in half-painted. The first slide
 * is the LCP image and keeps its prerendered high-priority load; initially
 * hidden slides are deprioritized with `fetchPriority="low"` so they never
 * compete with critical resources.
 */
function SlidePhoto({
  index,
  dispatch,
  isLcpImage,
  ...image
}: {
  index: number;
  dispatch: Dispatch<CarouselAction>;
  isLcpImage: boolean;
  src: string;
  srcSet: string;
  sizes: string;
  alt: string;
  width: number;
  height: number;
}) {
  const ref = useRef<HTMLImageElement>(null);
  useEffect(() => {
    const img = ref.current;
    if (!img) return undefined;
    let current = true;
    void whenPhotoSettles(img).then((status) => {
      if (current) dispatch({ type: "settled", index, status });
    });
    return () => {
      current = false;
    };
  }, [dispatch, index]);

  return (
    <img
      ref={ref}
      {...image}
      decoding="async"
      loading="eager"
      fetchPriority={isLcpImage ? "high" : "low"}
    />
  );
}
