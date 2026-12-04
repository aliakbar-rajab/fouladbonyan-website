import { StrictMode } from "react";
import { createRoot, hydrateRoot } from "react-dom/client";
import type { GuideReference } from "../app/steel-reference";
import { buildGuideReference } from "../app/steel-reference";
import {
  buildHomeGraphStructuredData,
  buildOrganizationStructuredData,
} from "../app/site-config";
import {
  loadCatalogSnapshot,
  primeCatalogReader,
} from "../app/catalog-reader";
import {
  interpretSiteRoute,
  isHeroRoute,
  isOrganizationRoute,
} from "../app/site-route";
import { pagePayloadIds } from "../app/site-page";
import { loadPageElement } from "../app/site-page-element";
import "../app/globals.css";

function readJsonScript(id: string) {
  const element = document.getElementById(id);
  if (!element?.textContent) return null;
  try {
    return JSON.parse(element.textContent);
  } catch {
    return null;
  }
}

const root = document.getElementById("root");

if (!root) {
  throw new Error("React root element was not found.");
}
const rootElement = root;

primeCatalogReader({
  snapshot: readJsonScript(pagePayloadIds.catalog),
  menu: readJsonScript(pagePayloadIds.menu),
  overview: readJsonScript(pagePayloadIds.overview),
});

// Derived reference tables for /guide/*, computed at build time so the page
// hydrates against exactly the bytes it was prerendered from.
const guideReference: GuideReference | null = readJsonScript(
  pagePayloadIds.guide,
);

const route = interpretSiteRoute({
  pathname: window.location.pathname,
  dataset: rootElement.dataset,
});

const heroPreloadLink = document.getElementById("hero-image-preload");
if (heroPreloadLink && !isHeroRoute(route)) {
  heroPreloadLink.remove();
}

const organizationJsonLd = document.getElementById(
  "organization-structured-data",
);
if (organizationJsonLd) {
  if (isOrganizationRoute(route)) {
    // Production builds prerender this JSON-LD block; only populate in dev
    // when the template shell is empty, avoiding an HTMLScriptElement sink write
    // under Trusted Types.
    if (!organizationJsonLd.textContent?.trim()) {
      const structuredData =
        route.kind === "home"
          ? buildHomeGraphStructuredData()
          : buildOrganizationStructuredData();
      organizationJsonLd.textContent = JSON.stringify(structuredData);
    }
  } else {
    organizationJsonLd.remove();
  }
}
async function resolveContent() {
  // Production guide pages carry a build-time reference payload. The Vite
  // development server has no prerender step, so it loads the same validated
  // snapshot lazily instead of falling back to the homepage for /guide/*.
  const reference =
    route.kind === "guide" && !guideReference
      ? buildGuideReference(await loadCatalogSnapshot())
      : guideReference;
  return loadPageElement(route, {
    guideReference: reference,
    priceRenderedAt: Number(rootElement.dataset.priceRenderedAt ?? 0),
  });
}

async function mount() {
  const content = await resolveContent();
  if (rootElement.hasChildNodes()) {
    hydrateRoot(rootElement, <StrictMode>{content}</StrictMode>);
  } else {
    createRoot(rootElement).render(<StrictMode>{content}</StrictMode>);
  }
}

void mount();
