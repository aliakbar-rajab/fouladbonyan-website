/**
 * Canonical Persian and Arabic numeral normalization, localized parsing, and formatting.
 *
 * Pure ESM module usable in both browser and plain Node runtimes without dependencies.
 */

/**
 * Convert Persian (۰-۹) and Arabic-Indic (٠-٩) digits to ASCII digits (0-9).
 * Both blocks (U+06F0 and U+0660) run 0-9 in order, so the digit's value is the low nibble.
 * Preserves all other characters. Returns an empty string for null or undefined.
 *
 * @param {string | number | null | undefined} value
 * @returns {string}
 */
export function toAsciiDigits(value = "") {
  if (value === null || value === undefined) return "";
  return String(value).replace(/[۰-۹٠-٩]/g, (digit) =>
    String(digit.charCodeAt(0) & 0xf),
  );
}

/**
 * Convert ASCII (0-9) and Arabic-Indic (٠-٩) digits to Persian digits (۰-۹).
 * Both target blocks run 0-9 in order, so each digit is a fixed offset from its source.
 * Preserves all other characters. Returns an empty string for null or undefined.
 *
 * @param {string | number | null | undefined} value
 * @returns {string}
 */
export function toPersianDigits(value) {
  if (value === null || value === undefined) return "";
  return String(value)
    .replace(/[0-9]/g, (digit) =>
      String.fromCharCode(digit.charCodeAt(0) + 1728),
    )
    .replace(/[٠-٩]/g, (digit) =>
      String.fromCharCode(digit.charCodeAt(0) + 144),
    );
}

/**
 * Parse a localized Persian, Arabic, or Latin numeric string into a JavaScript number.
 *
 * Handles:
 * - Persian digits (۰-۹), Arabic digits (٠-٩), and Latin digits (0-9)
 * - Slash decimals ('/'), Arabic decimal separator ('٫'), and standard dot ('.')
 * - Persian thousands separator ('٬') and standard comma (',')
 * - Leading/trailing whitespace
 *
 * Returns null for empty, missing, invalid, or non-finite inputs.
 *
 * @param {string | number | null | undefined} value
 * @returns {number | null}
 */
export function parsePersianNumber(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  const str = String(value).trim();
  if (!str || str === "-" || str === "−") return null;

  const normalized = toAsciiDigits(str)
    .replace(/−/g, "-")
    .replace(/[/٫]/g, ".")
    .replace(/[,٬]/g, "");

  if (!normalized || normalized === "-") return null;

  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Format a number using Persian numerals and localized grouping.
 *
 * @param {number} value
 * @param {number} [maximumFractionDigits=0]
 * @returns {string}
 */
export function formatPersianNumber(value, maximumFractionDigits = 0) {
  if (typeof value !== "number" || !Number.isFinite(value)) return "";
  return persianNumberFormat(maximumFractionDigits).format(value);
}

/*
 * One formatter per precision, built on first use. `toLocaleString` builds a
 * fresh Intl.NumberFormat on every call -- about 50x slower -- and a price page
 * formats thousands of figures while it hydrates. Same locale and options, so
 * the output is identical.
 */
const persianNumberFormats = new Map();

function persianNumberFormat(maximumFractionDigits) {
  let format = persianNumberFormats.get(maximumFractionDigits);
  if (!format) {
    format = new Intl.NumberFormat("fa-IR", { maximumFractionDigits });
    persianNumberFormats.set(maximumFractionDigits, format);
  }
  return format;
}

/**
 * Format a number using Persian numerals with a fixed number of fraction digits.
 *
 * @param {number} value
 * @param {number} fractionDigits
 * @returns {string}
 */
export function formatPersianFixed(value, fractionDigits) {
  if (typeof value !== "number" || !Number.isFinite(value)) return "";
  return persianFixedNumberFormat(fractionDigits).format(value);
}

const persianFixedNumberFormats = new Map();

function persianFixedNumberFormat(fractionDigits) {
  let format = persianFixedNumberFormats.get(fractionDigits);
  if (!format) {
    format = new Intl.NumberFormat("fa-IR", {
      minimumFractionDigits: fractionDigits,
      maximumFractionDigits: fractionDigits,
    });
    persianFixedNumberFormats.set(fractionDigits, format);
  }
  return format;
}

const ones = [
  "", "یک", "دو", "سه", "چهار", "پنج", "شش", "هفت", "هشت", "نه",
  "ده", "یازده", "دوازده", "سیزده", "چهارده", "پانزده", "شانزده",
  "هفده", "هجده", "نوزده",
];
const tens = ["", "", "بیست", "سی", "چهل", "پنجاه", "شصت", "هفتاد", "هشتاد", "نود"];
const hundreds = ["", "صد", "دویست", "سیصد", "چهارصد", "پانصد", "ششصد", "هفتصد", "هشتصد", "نهصد"];
const scales = ["", "هزار", "میلیون", "میلیارد", "تریلیون"];
const MAX_WORDS_RIAL = 10 ** (scales.length * 3);

function threeDigitsToWords(value) {
  const parts = [];
  if (value >= 100) parts.push(hundreds[Math.floor(value / 100)]);
  const remainder = value % 100;
  if (remainder < 20) {
    if (remainder) parts.push(ones[remainder]);
  } else {
    parts.push(tens[Math.floor(remainder / 10)]);
    if (remainder % 10) parts.push(ones[remainder % 10]);
  }
  return parts.join(" و ");
}

/**
 * Convert a numeric Rial amount to its Persian text representation in words.
 * Returns "" when the rounded amount exceeds the supported scale (10^15 rial)
 * or safe integer precision instead of silently truncating leading digits.
 *
 * @param {number} value
 * @returns {string}
 */
export function rialToWords(value) {
  if (value === Number.POSITIVE_INFINITY) return "";
  if (!value || value <= 0 || !Number.isFinite(value)) return "صفر ریال";
  const rounded = Math.round(value);
  if (rounded <= 0) return "صفر ریال";
  if (!Number.isSafeInteger(rounded) || rounded >= MAX_WORDS_RIAL) return "";

  const groups = [];
  let remaining = rounded;
  let scaleIndex = 0;

  while (remaining > 0 && scaleIndex < scales.length) {
    const group = remaining % 1000;
    if (group) {
      groups.unshift(
        `${threeDigitsToWords(group)}${scales[scaleIndex] ? ` ${scales[scaleIndex]}` : ""}`,
      );
    }
    remaining = Math.floor(remaining / 1000);
    scaleIndex += 1;
  }

  return `${groups.join(" و ")} ریال`;
}
