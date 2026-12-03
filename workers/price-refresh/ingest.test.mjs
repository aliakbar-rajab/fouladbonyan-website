import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { ingestAll, replaceSnapshot, CATALOG_KEY } from "./ingest.mjs";

const committedSnapshot = JSON.parse(
  await readFile(
    new URL("../../app/data/catalog-prices.json", import.meta.url),
    "utf8",
  ),
);

function fakeSnapshotStore(seed) {
  const values = new Map(seed ? [[CATALOG_KEY, seed]] : []);
  const storage = { get: (key) => values.get(key), put: (key, value) => values.set(key, value) };
  return {
    read: () => storage.get(CATALOG_KEY),
    replace: (snapshot) => replaceSnapshot(storage, snapshot),
  };
}

function buildValidPayload() {
  const snapshot = structuredClone(committedSnapshot);
  const totalCategories = snapshot.catalogs.reduce(
    (total, catalog) => total + catalog.categories.length,
    0,
  );
  return {
    snapshot,
    diagnostics: {
      totalCategories,
      freshCategories: totalCategories,
      fallbackCategories: 0,
      warnings: [],
    },
  };
}

test("ingestAll stores the complete catalog snapshot and its digest", async () => {
  const { snapshot, diagnostics } = buildValidPayload();
  const store = fakeSnapshotStore();

  const status = await ingestAll(store, { snapshot, diagnostics });

  assert.equal(status.ok, true);
  assert.deepEqual(JSON.parse(store.read().body), snapshot);
  assert.equal(store.read().sha256, status.sha256);
  assert.match(status.sha256, /^[a-f0-9]{64}$/);
});

test("ingestAll rejects a payload missing price data and leaves storage untouched", async () => {
  const old = { body: '{"fetchedAt":"old"}' };
  const store = fakeSnapshotStore(old);

  const status = await ingestAll(store, { invalid: true });

  assert.equal(status.ok, false);
  assert.match(status.error, /داده‌های قیمت/);
  assert.equal(store.read(), old);
});

test("ingestAll rejects a structurally invalid dataset and leaves storage untouched", async () => {
  const { snapshot, diagnostics } = buildValidPayload();
  snapshot.catalogs[0].categories[0].summary.min = -1; // structurally invalid
  const old = { body: '{"fetchedAt":"old-catalog"}' };
  const store = fakeSnapshotStore(old);

  const status = await ingestAll(store, { snapshot, diagnostics });

  assert.equal(status.ok, false);
  assert.equal(store.read(), old);
});

test("ingestAll rejects a non-object body", async () => {
  const status = await ingestAll(fakeSnapshotStore(), "not an object");
  assert.equal(status.ok, false);
});

test("a delayed refresh cannot replace a newer snapshot", async () => {
  const older = buildValidPayload();
  const newer = buildValidPayload();
  newer.snapshot.fetchedAt = new Date(Date.parse(older.snapshot.fetchedAt) + 60_000).toISOString();
  const store = fakeSnapshotStore();

  assert.equal((await ingestAll(store, newer)).ok, true);
  assert.equal((await ingestAll(store, older)).ok, false);
  assert.equal(store.read().fetchedAt, newer.snapshot.fetchedAt);
});
