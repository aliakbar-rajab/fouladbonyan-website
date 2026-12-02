import {
  useEffect,
  useId,
  useRef,
  useSyncExternalStore,
  type ReactNode,
} from "react";

const REDUCED_TRANSPARENCY_QUERY = "(prefers-reduced-transparency: reduce)";

function subscribeSvgCapability(onStoreChange: () => void) {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return () => {};
  }
  const query = window.matchMedia(REDUCED_TRANSPARENCY_QUERY);
  query.addEventListener("change", onStoreChange);
  return () => query.removeEventListener("change", onStoreChange);
}

const getSvgClientSnapshot = () => supportsSVGFilters();
const getSvgServerSnapshot = () => false;


/*
 * Refractive liquid glass.
 *
 * The pane is not frosted: instead of blurring the backdrop, it bends it. A
 * per-element SVG displacement map (a rounded rect whose red/blue channels ramp
 * toward the edges) is fed into `backdrop-filter`, so light behind the pane
 * runs straight through the middle and refracts only along the rim. The three
 * colour channels are displaced by slightly different amounts, which produces
 * the faint chromatic fringe real glass has at its edges.
 *
 * The map depends on the element's pixel size, so it is regenerated from a
 * ResizeObserver rather than authored once in CSS.
 *
 * The pane carries no `style` attribute. Every page here is prerendered and
 * served under `style-src 'self'`, which blocks inline styles outright — the
 * whole material used to arrive dead in production for exactly that reason.
 * So the pane's box (size, radius) and its material tuning (`--glass-frost`,
 * `--glass-saturation`) are the stylesheet's job, keyed off the caller's
 * class; the rounded rect below reads the applied radius back out of the
 * cascade so the two can never drift. Only `--filter-id` is genuinely
 * per-instance, and it is set through CSSOM, which CSP does not police.
 */

/*
 * The two refraction settings this site uses.
 *
 * `borderWidth` is the rim width as a fraction of the pane's shorter side;
 * `blur` feathers the displacement map's inner plate; `distortionScale` and
 * the three channel offsets bend each colour channel by a slightly different
 * amount, which is where the chromatic fringe at the rim comes from.
 *
 * A chip is not a small panel: at 2.6rem a panel's refraction reads as a lens
 * rather than as glass, so the chip preset bends light about a third as far.
 * These are looks, not knobs -- a caller picks one, it does not tune one.
 */
const VARIANTS = {
  panel: {
    borderWidth: 0.07,
    blur: 6,
    distortionScale: -48,
    redOffset: 0,
    greenOffset: 0.6,
    blueOffset: 1.2,
  },
  chip: {
    borderWidth: 0.08,
    blur: 4,
    distortionScale: -15,
    redOffset: 0,
    greenOffset: 0.2,
    blueOffset: 0.4,
  },
} as const;

export type GlassSurfaceProps = {
  children?: ReactNode;
  variant?: keyof typeof VARIANTS;
  effect?: "refraction" | "frosted";
  className?: string;
};

/*
 * Feature-detect `backdrop-filter: url(#...)` via `CSS.supports` (no UA
 * sniffing) and disable SVG refraction whenever the user requests reduced
 * transparency.
 */
function supportsSVGFilters(): boolean {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return false;
  }

  if (
    typeof window.matchMedia === "function" &&
    window.matchMedia(REDUCED_TRANSPARENCY_QUERY).matches
  ) {
    return false;
  }

  return (
    typeof CSS !== "undefined" &&
    typeof CSS.supports === "function" &&
    CSS.supports("backdrop-filter", "url(#x)")
  );
}

export default function GlassSurface({
  children,
  variant = "panel",
  effect = variant === "chip" ? "frosted" : "refraction",
  className = "",
}: GlassSurfaceProps) {
  const { borderWidth, blur, distortionScale, redOffset, greenOffset, blueOffset } =
    VARIANTS[variant];
  const uniqueId = useId().replace(/:/g, "-");
  const filterId = `glass-filter-${uniqueId}`;
  const redGradId = `red-grad-${uniqueId}`;
  const blueGradId = `blue-grad-${uniqueId}`;

  const containerRef = useRef<HTMLDivElement>(null);
  const feImageRef = useRef<SVGFEImageElement>(null);
  const redChannelRef = useRef<SVGFEDisplacementMapElement>(null);
  const greenChannelRef = useRef<SVGFEDisplacementMapElement>(null);
  const blueChannelRef = useRef<SVGFEDisplacementMapElement>(null);
  const gaussianBlurRef = useRef<SVGFEGaussianBlurElement>(null);

  const svgSupported = useSyncExternalStore(
    subscribeSvgCapability,
    getSvgClientSnapshot,
    getSvgServerSnapshot,
  );
  const useSvg = effect === "refraction" && svgSupported;

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    if (!useSvg) {
      container.style.removeProperty("--filter-id");
      return;
    }

    /* CSSOM writes are exempt from `style-src`, so this is the one channel a
       per-instance value can reach the pane through. Nothing paints with it
       until `.glass-surface--svg` lands, which is client-only anyway. */
    container.style.setProperty("--filter-id", `url(#${filterId})`);

    let lastWidth = -1;
    let lastHeight = -1;
    let lastRadius = -1;

    const apply = (measuredWidth?: number, measuredHeight?: number) => {
      let rawWidth = measuredWidth ?? container.clientWidth;
      let rawHeight = measuredHeight ?? container.clientHeight;
      if (!rawWidth || !rawHeight) {
        const rect = container.getBoundingClientRect();
        rawWidth = rect.width;
        rawHeight = rect.height;
      }
      const actualWidth = Math.max(Math.round(rawWidth || 400), 10);
      const actualHeight = Math.max(Math.round(rawHeight || 200), 10);
      /* Whatever radius the stylesheet gave this pane — read per pass so a
         responsive rule cannot leave the map cornered differently. */
      const borderRadius =
        Number.parseFloat(
          getComputedStyle(container).borderTopLeftRadius || "0",
        ) || 0;

      if (
        actualWidth === lastWidth &&
        actualHeight === lastHeight &&
        borderRadius === lastRadius
      ) {
        return;
      }
      lastWidth = actualWidth;
      lastHeight = actualHeight;
      lastRadius = borderRadius;

      const edgeSize = Math.min(actualWidth, actualHeight) * (borderWidth * 0.5);

      const svgContent = `
        <svg viewBox="0 0 ${actualWidth} ${actualHeight}" xmlns="http://www.w3.org/2000/svg">
          <defs>
            <linearGradient id="${redGradId}" x1="100%" y1="0%" x2="0%" y2="0%">
              <stop offset="0%" stop-color="#0000"/>
              <stop offset="100%" stop-color="red"/>
            </linearGradient>
            <linearGradient id="${blueGradId}" x1="0%" y1="0%" x2="0%" y2="100%">
              <stop offset="0%" stop-color="#0000"/>
              <stop offset="100%" stop-color="blue"/>
            </linearGradient>
          </defs>
          <rect x="0" y="0" width="${actualWidth}" height="${actualHeight}" fill="black"></rect>
          <rect x="0" y="0" width="${actualWidth}" height="${actualHeight}" rx="${borderRadius}" fill="url(#${redGradId})" />
          <rect x="0" y="0" width="${actualWidth}" height="${actualHeight}" rx="${borderRadius}" fill="url(#${blueGradId})" style="mix-blend-mode: difference" />
          <rect x="${edgeSize}" y="${edgeSize}" width="${actualWidth - edgeSize * 2}" height="${actualHeight - edgeSize * 2}" rx="${borderRadius}" fill="hsl(0 0% 50% / 0.93)" style="filter:blur(${blur}px)" />
        </svg>
      `;

      feImageRef.current?.setAttribute(
        "href",
        `data:image/svg+xml,${encodeURIComponent(svgContent)}`,
      );

      for (const [ref, offset] of [
        [redChannelRef, redOffset],
        [greenChannelRef, greenOffset],
        [blueChannelRef, blueOffset],
      ] as const) {
        const node = ref.current;
        if (!node) continue;
        node.setAttribute("scale", (distortionScale + offset).toString());
        node.setAttribute("xChannelSelector", "R");
        node.setAttribute("yChannelSelector", "G");
      }

      gaussianBlurRef.current?.setAttribute("stdDeviation", "0");
    };

    let applied = false;
    let frame = 0;
    let observer: ResizeObserver | null = null;

    const safeApply = (measuredWidth?: number, measuredHeight?: number) => {
      if (applied && frame && typeof cancelAnimationFrame !== "undefined") {
        cancelAnimationFrame(frame);
      }
      if (typeof requestAnimationFrame !== "undefined") {
        frame = requestAnimationFrame(() => {
          apply(measuredWidth, measuredHeight);
          applied = true;
        });
      } else {
        apply(measuredWidth, measuredHeight);
        applied = true;
      }
    };

    let intersectionObserver: IntersectionObserver | null = null;

    if (typeof IntersectionObserver !== "undefined") {
      intersectionObserver = new IntersectionObserver(
        (entries) => {
          const entry = entries[0];
          if (entry?.isIntersecting) {
            apply(entry.boundingClientRect.width, entry.boundingClientRect.height);
            applied = true;
            intersectionObserver?.disconnect();
            intersectionObserver = null;
          }
        },
        { rootMargin: "300px", threshold: 0.01 },
      );
      intersectionObserver.observe(container);
    } else {
      apply();
      applied = true;
    }

    if (typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver((entries) => {
        if (!applied) return;
        const box = entries[0]?.borderBoxSize?.[0];
        if (box) {
          safeApply(box.inlineSize, box.blockSize);
        } else {
          safeApply();
        }
      });
      observer.observe(container);
    }

    return () => {
      if (frame && typeof cancelAnimationFrame !== "undefined") {
        cancelAnimationFrame(frame);
      }
      observer?.disconnect();
      intersectionObserver?.disconnect();
    };
  }, [
    useSvg,
    borderWidth,
    blur,
    distortionScale,
    redOffset,
    greenOffset,
    blueOffset,
    filterId,
    redGradId,
    blueGradId,
  ]);

  return (
    <div
      ref={containerRef}
      className={`glass-surface ${useSvg ? "glass-surface--svg" : "glass-surface--fallback"} ${className}`.trim()}
    >
      {useSvg ? (
        <svg
          className="glass-surface__filter"
          aria-hidden="true"
          focusable="false"
          xmlns="http://www.w3.org/2000/svg"
        >
          <defs>
            <filter
              id={filterId}
              colorInterpolationFilters="sRGB"
              x="0%"
              y="0%"
              width="100%"
              height="100%"
            >
              <feImage
                ref={feImageRef}
                x="0"
                y="0"
                width="100%"
                height="100%"
                preserveAspectRatio="none"
                result="map"
              />

              <feDisplacementMap
                ref={redChannelRef}
                in="SourceGraphic"
                in2="map"
                result="dispRed"
              />
              <feColorMatrix
                in="dispRed"
                type="matrix"
                values="1 0 0 0 0
                        0 0 0 0 0
                        0 0 0 0 0
                        0 0 0 1 0"
                result="red"
              />

              <feDisplacementMap
                ref={greenChannelRef}
                in="SourceGraphic"
                in2="map"
                result="dispGreen"
              />
              <feColorMatrix
                in="dispGreen"
                type="matrix"
                values="0 0 0 0 0
                        0 1 0 0 0
                        0 0 0 0 0
                        0 0 0 1 0"
                result="green"
              />

              <feDisplacementMap
                ref={blueChannelRef}
                in="SourceGraphic"
                in2="map"
                result="dispBlue"
              />
              <feColorMatrix
                in="dispBlue"
                type="matrix"
                values="0 0 0 0 0
                        0 0 0 0 0
                        0 0 1 0 0
                        0 0 0 1 0"
                result="blue"
              />

              <feBlend in="red" in2="green" mode="screen" result="rg" />
              <feBlend in="rg" in2="blue" mode="screen" result="output" />
              <feGaussianBlur ref={gaussianBlurRef} in="output" stdDeviation="0.7" />
            </filter>
          </defs>
        </svg>
      ) : null}

      <div className="glass-surface__content">{children}</div>
    </div>
  );
}
