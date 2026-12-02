import { readdir } from "node:fs/promises";
import { resolve, parse } from "node:path";
import sharp from "sharp";

const categoriesDir = resolve(import.meta.dirname, "..", "public", "categories");
const heroSourcesDir = resolve(
  import.meta.dirname,
  "..",
  "assets",
  "images",
  "categories",
  "sources",
);

const HERO_WIDTHS = [640, 960, 1280, 1672];

const AVIF_OPTIONS = { quality: 65, effort: 4 };
const WEBP_OPTIONS = { quality: 80, effort: 4 };
const JPEG_OPTIONS = { quality: 80, mozjpeg: true };

async function processHeroImage(filePath, prefix, writeFullJpeg = false) {
  const file = parse(filePath).base;

  console.log(`Processing hero image: ${file}`);
  const inputBuffer = await sharp(filePath).toBuffer();

  for (const width of HERO_WIDTHS) {
    const suffix = width === 1672 ? "1680" : `${width}`;
    
    // AVIF
    const avifPath = resolve(categoriesDir, `${prefix}-${suffix}.avif`);
    await sharp(inputBuffer)
      .resize(width, null, { withoutEnlargement: true })
      .avif(AVIF_OPTIONS)
      .toFile(avifPath);

    // WebP
    const webpPath = resolve(categoriesDir, `${prefix}-${suffix}.webp`);
    await sharp(inputBuffer)
      .resize(width, null, { withoutEnlargement: true })
      .webp(WEBP_OPTIONS)
      .toFile(webpPath);

    // Existing full-size JPEGs remain the source of truth. Generated PNG
    // sources need a 1680 JPEG fallback written alongside their variants.
    if (width < 1672 || writeFullJpeg) {
      const jpgPath = resolve(categoriesDir, `${prefix}-${suffix}.jpg`);
      await sharp(inputBuffer)
        .resize(width, null, { withoutEnlargement: true })
        .jpeg(JPEG_OPTIONS)
        .toFile(jpgPath);
    }
  }
}

// Responsive modern formats use explicit width suffixes. The unsuffixed JPEG
// remains the source and fallback image; AVIF/WebP are generated only where
// the rendered srcsets reference them.
const CATEGORY_TARGETS = [
  { width: 240, suffixes: ["-240"], jpeg: true },
  { width: 384, suffixes: ["-384"], jpeg: false },
];

async function processCategoryImage(file) {
  const filePath = resolve(categoriesDir, file);
  const { name } = parse(file); // e.g. 01-rebar

  console.log(`Processing category photo: ${file}`);
  const inputBuffer = await sharp(filePath).toBuffer();

  for (const { width, suffixes, jpeg } of CATEGORY_TARGETS) {
    const resized = () => sharp(inputBuffer).resize(width, null, { withoutEnlargement: true });

    for (const suffix of suffixes) {
      await resized().avif(AVIF_OPTIONS).toFile(resolve(categoriesDir, `${name}${suffix}.avif`));
      await resized().webp(WEBP_OPTIONS).toFile(resolve(categoriesDir, `${name}${suffix}.webp`));
    }

    if (jpeg) {
      await resized().jpeg(JPEG_OPTIONS).toFile(resolve(categoriesDir, `${name}-240.jpg`));
    }
  }
}

/*
 * The header monogram. The 571x603 original stays the source; the header
 * loads one of two copies at 3x its display width (see Brand in site-ui.tsx).
 */
const brandDir = resolve(import.meta.dirname, "..", "public", "brand");
const BRAND_MARK_SOURCE = "bonyan-foulad-daria-mark.webp";
const BRAND_MARK_WIDTHS = [120, 330];
const BRAND_PRINT_SOURCE = "bonyan-foulad-daria-mark-print.webp";

async function processBrandMark() {
  console.log(`Processing brand mark: ${BRAND_MARK_SOURCE}`);
  const source = resolve(brandDir, BRAND_MARK_SOURCE);
  for (const width of BRAND_MARK_WIDTHS) {
    await sharp(source)
      .resize(width, null, { withoutEnlargement: true, kernel: "lanczos3" })
      .avif({ quality: 75, effort: 6 })
      .toFile(resolve(brandDir, `bonyan-foulad-daria-mark-${width}.avif`));
    await sharp(source)
      .resize(width, null, { withoutEnlargement: true, kernel: "lanczos3" })
      .webp({ quality: 90, alphaQuality: 100, effort: 6, smartSubsample: true })
      .toFile(resolve(brandDir, `bonyan-foulad-daria-mark-${width}.webp`));
  }
  console.log(`Processing brand print mark: ${BRAND_PRINT_SOURCE}`);
  await sharp(resolve(brandDir, BRAND_PRINT_SOURCE))
    .avif({ quality: 75, effort: 6 })
    .toFile(resolve(brandDir, "bonyan-foulad-daria-mark-print.avif"));
}

/*
 * Decorative CSS backgrounds referenced via `image-set()`. Each WebP stays as
 * the source and fallback while an AVIF sibling serves browsers that negotiate
 * image/avif.
 */
const publicDir = resolve(import.meta.dirname, "..", "public");
const BACKGROUND_SOURCES = [
  { relPath: "textures/dark-chequered-plate.webp", quality: 48 },
  { relPath: "contact-background.webp", quality: 60 },
];

async function processBackgroundImages() {
  for (const { relPath, quality } of BACKGROUND_SOURCES) {
    const source = resolve(publicDir, relPath);
    const target = source.replace(/\.webp$/i, ".avif");
    console.log(`Processing CSS background: ${relPath}`);
    await sharp(source).avif({ quality, effort: 6 }).toFile(target);
  }
}

async function main() {
  // `npm run images:optimize -- brand` regenerates only the brand mark, and
  // `-- backgrounds` regenerates only the CSS background AVIFs.
  if (process.argv[2] === "brand") {
    await processBrandMark();
    return;
  }
  if (process.argv[2] === "backgrounds") {
    await processBackgroundImages();
    return;
  }

  console.log("Optimizing images in public/categories/...");
  const files = await readdir(categoriesDir);
  const sourceFiles = await readdir(heroSourcesDir).catch((error) => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  const sourcePrefixes = new Set();

  for (const file of sourceFiles) {
    if (!/^hero-.*\.(png|jpe?g|webp)$/i.test(file)) continue;
    const prefix = parse(file).name;
    sourcePrefixes.add(prefix);
    await processHeroImage(resolve(heroSourcesDir, file), prefix, true);
  }

  for (const file of files) {
    if (
      file.startsWith("hero-") &&
      file.endsWith(".jpg") &&
      (!/-\d{3,4}\.jpg$/.test(file) || file.endsWith("-1680.jpg"))
    ) {
      const prefix = parse(file).name.replace(/-1680$/, "");
      if (!sourcePrefixes.has(prefix)) {
        await processHeroImage(resolve(categoriesDir, file), prefix);
      }
    } else if (file.match(/^0\d-.*\.jpg$/) && !file.match(/-\d{3}\.jpg$/)) {
      await processCategoryImage(file);
    }
  }

  await processBrandMark();
  await processBackgroundImages();

  console.log("Image optimization complete!");
}

main().catch((err) => {
  console.error("Image optimization failed:", err);
  process.exit(1);
});
