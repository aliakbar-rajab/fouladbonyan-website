import {
  isGuidePageKey,
  type GuidePageKey,
} from "./guide-page-data";
import { isInfoPageKey, type InfoPageKey } from "./info-page-data";
import {
  getSubcategoryLabel,
  isConsolidatedSubcategory,
  productGroups,
  subcategoryHref,
  type ProductGroupId,
} from "./category-meta";

export type SiteRoute =
  | { kind: "home" }
  | {
      kind: "catalog";
      category: ProductGroupId;
      subcategory?: string;
      subcategoryLabel?: string;
    }
  | { kind: "contact" }
  | { kind: "info"; page: InfoPageKey }
  | { kind: "guide"; guide?: GuidePageKey };

export type SiteRouteDataset = {
  page?: string;
  guide?: string;
  initialCategory?: string;
  initialSubcategory?: string;
  initialSubcategoryLabel?: string;
};

export type CatalogRouteRequest = {
  category?: ProductGroupId;
  subcategory?: string;
  subcategoryLabel?: string;
};

type RouteInput = {
  pathname?: string;
  dataset?: SiteRouteDataset;
};

const pathSegments = (pathname: string | undefined): string[] =>
  (pathname ?? "/")
    .replace(/^\/+|\/+$/g, "")
    .toLowerCase()
    .split("/")
    .filter(Boolean);

export function isProductGroupId(
  value: string | undefined,
): value is ProductGroupId {
  return productGroups.some((group) => group.id === value);
}

/**
 * Interpret the route contract shared by the prerender and browser adapters.
 * Explicit root data wins over the pathname because it describes the exact
 * page whose HTML is being hydrated.
 */
export function interpretSiteRoute({
  pathname = "/",
  dataset = {},
}: RouteInput = {}): SiteRoute {
  const segments = pathSegments(pathname);
  const page = dataset.page || segments[0] || "";

  if (page === "contact") return { kind: "contact" };
  if (isInfoPageKey(page)) return { kind: "info", page };
  if (page === "guide") {
    const requestedGuide = dataset.guide || segments[1] || "";
    return {
      kind: "guide",
      ...(isGuidePageKey(requestedGuide) ? { guide: requestedGuide } : {}),
    };
  }

  const category = dataset.initialCategory || segments[0];
  if (isProductGroupId(category)) {
    const rawSubcategory = dataset.initialSubcategory || segments[1] || undefined;
    // /beam/beam/, /angle/angle/ and /channel/channel/ are redirect stubs:
    // consolidated subcategories resolve directly onto their parent group route.
    const subcategory = isConsolidatedSubcategory(category, rawSubcategory)
      ? undefined
      : rawSubcategory;
    return {
      kind: "catalog",
      category,
      ...(subcategory ? { subcategory } : {}),
      ...((dataset.initialSubcategoryLabel || getSubcategoryLabel(subcategory))
        ? {
            subcategoryLabel:
              dataset.initialSubcategoryLabel ??
              getSubcategoryLabel(subcategory) ??
              undefined,
          }
        : {}),
    };
  }

  return { kind: "home" };
}

/**
 * Normalise the catalog part of a route handed to the catalog workspace: an
 * unknown group is no group, a subcategory only counts under a known group,
 * and a missing label is filled from the taxonomy.
 */
export function resolveCatalogRouteRequest(
  request: CatalogRouteRequest = {},
): CatalogRouteRequest {
  const category = isProductGroupId(request.category)
    ? request.category
    : undefined;
  const subcategory = category ? request.subcategory : undefined;
  return {
    category,
    subcategory,
    subcategoryLabel:
      request.subcategoryLabel ?? getSubcategoryLabel(subcategory) ?? undefined,
  };
}

export function siteRoutePath(route: SiteRoute): string {
  switch (route.kind) {
    case "home":
      return "/";
    case "catalog":
      return subcategoryHref(route.category, route.subcategory);
    case "contact":
      return "/contact/";
    case "info":
      return `/${route.page}/`;
    case "guide":
      return `/guide/${route.guide ? `${route.guide}/` : ""}`;
  }
}

/** Canonical quote form anchor destination (no query string). */
export const QUOTE_FORM_HREF = "/quote-process/#quote-form";

export function siteRouteDataset(route: SiteRoute): SiteRouteDataset {
  switch (route.kind) {
    case "home":
      return {};
    case "catalog":
      return {
        initialCategory: route.category,
        ...(route.subcategory
          ? { initialSubcategory: route.subcategory }
          : {}),
        ...(route.subcategoryLabel
          ? { initialSubcategoryLabel: route.subcategoryLabel }
          : {}),
      };
    case "contact":
      return { page: "contact" };
    case "info":
      return { page: route.page };
    case "guide":
      return {
        page: "guide",
        ...(route.guide ? { guide: route.guide } : {}),
      };
  }
}

export const isOrganizationRoute = (route: SiteRoute): boolean =>
  route.kind === "home" || route.kind === "contact";

export const isHeroRoute = (route: SiteRoute): boolean =>
  route.kind === "home" || route.kind === "catalog";
