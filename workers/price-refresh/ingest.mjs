import {
  isRecord,
  validateCatalogSnapshot,
} from "../../app/catalog-validation.mjs";

export const CATALOG_KEY = "catalog-prices";
export const STATUS_KEY = "refresh-status";

function normalizeToSnapshot(payloads) {
  if (!isRecord(payloads)) {
    throw new Error("بدنه درخواست شیء نیست.");
  }
  if (payloads.snapshot && Array.isArray(payloads.snapshot.catalogs)) {
    return payloads.snapshot;
  }
  throw new Error("داده کاتالوگ نامعتبر است: داده‌های قیمت در درخواست یافت نشد.");
}

export function validateAll(payloads) {
  const snapshot = normalizeToSnapshot(payloads);
  validateCatalogSnapshot(snapshot);
  return snapshot;
}

/**
 * Validate and serialize the canonical snapshot before replacing the
 * strongly consistent version used by Pages.
 */
export async function ingestAll(store, payloads) {
  let snapshot;
  try {
    snapshot = validateAll(payloads);
  } catch (error) {
    return { ok: false, stage: "validation", error: error.message };
  }
  const body = JSON.stringify(snapshot);
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(body));
  const sha256 = Array.from(new Uint8Array(bytes), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");

  if (!(await store.replace({ body, fetchedAt: snapshot.fetchedAt, sha256 }))) {
    return { ok: false, stage: "storage", error: "Snapshot was superseded by a newer refresh" };
  }
  return {
    ok: true,
    stored: true,
    fetchedAt: snapshot.fetchedAt,
    sha256,
    ...(payloads.diagnostics ? { diagnostics: payloads.diagnostics } : {}),
  };
}

// SQLite storage calls here are synchronous. Competing ingests cannot
// interleave between the version check and the write.
export function replaceSnapshot(storage, snapshot) {
  const previous = storage.get(CATALOG_KEY);
  if (previous && Date.parse(previous.fetchedAt) >= Date.parse(snapshot.fetchedAt)) {
    return previous.sha256 === snapshot.sha256;
  }
  storage.put(CATALOG_KEY, snapshot);
  return true;
}

