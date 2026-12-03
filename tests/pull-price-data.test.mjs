import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import test from "node:test";
import { pullPriceSnapshot } from "../scripts/lib/price-pipeline.mjs";
import { assertCurrentBuildSnapshot, identifyPriceSnapshot } from "../scripts/lib/price-publication.mjs";

const execFileAsync = promisify(execFile);
const pullCliPath = fileURLToPath(
  new URL("../scripts/pull-price-data.mjs", import.meta.url),
);

async function withTempFile(initialContent, run) {
  const dir = await mkdtemp(join(tmpdir(), "pull-price-data-"));
  const outputPath = join(dir, "snapshot.json");
  await writeFile(outputPath, initialContent);
  try {
    await run(outputPath);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test("pull workflow validates and replaces the complete Catalog snapshot", async () => {
  const snapshot = JSON.parse(
    await readFile(
      new URL("../app/data/catalog-prices.json", import.meta.url),
      "utf8",
    ),
  );
  await withTempFile('{"fetchedAt":"old"}\n', async (outputPath) => {
    const result = await pullPriceSnapshot({
      endpoint: "https://price.example",
      outputPath,
      fetchImpl: async () =>
        new Response(JSON.stringify(snapshot), { status: 200 }),
    });

    assert.equal(result.ok, true);
    assert.equal(result.fetchedAt, snapshot.fetchedAt);
    assert.deepEqual(JSON.parse(await readFile(outputPath, "utf8")), snapshot);
  });
});

for (const [name, fetchImpl, errorPattern] of [
  [
    "upstream HTTP failure",
    async () => new Response("service unavailable", { status: 503 }),
    /HTTP 503/,
  ],
  [
    "network failure",
    async () => {
      throw new Error("network unreachable");
    },
    /network unreachable/,
  ],
]) {
  test(`pull workflow leaves the prior snapshot untouched on ${name}`, async () => {
    await withTempFile('{"fetchedAt":"old"}\n', async (outputPath) => {
      const result = await pullPriceSnapshot({
        endpoint: "https://price.example",
        outputPath,
        fetchImpl,
      });
      assert.equal(result.ok, false);
      assert.match(result.error, errorPattern);
      assert.equal(await readFile(outputPath, "utf8"), '{"fetchedAt":"old"}\n');
    });
  });
}

test("pull workflow leaves the prior snapshot untouched when validation fails", async () => {
  await withTempFile('{"fetchedAt":"old"}\n', async (outputPath) => {
    const invalidSnapshot = {
      fetchedAt: new Date().toISOString(),
      sourceName: "فولاد ایرانیان",
      sourceHome: "https://www.fooladiranian.com/",
      taxRate: 0.1,
      catalogs: [],
    };
    const result = await pullPriceSnapshot({
      endpoint: "https://price.example",
      outputPath,
      fetchImpl: async () =>
        new Response(JSON.stringify(invalidSnapshot), { status: 200 }),
    });

    assert.equal(result.ok, false);
    assert.match(result.error, /کاتالوگ|نامعتبر/);
    assert.equal(await readFile(outputPath, "utf8"), '{"fetchedAt":"old"}\n');
  });
});

test("production pull replaces prices only when the snapshot matches the build digest", async () => {
  const snapshot = JSON.parse(await readFile(new URL("../app/data/catalog-prices.json", import.meta.url), "utf8"));
  const expected = identifyPriceSnapshot(snapshot);
  const older = { ...snapshot, fetchedAt: "2000-01-01T00:00:00.000Z" };
  await withTempFile('{"fetchedAt":"old"}\n', async (outputPath) => {
    const options = { endpoint: "https://price.example", outputPath, forPagesBuild: true };
    const fetchSnapshot = (data) => async (url) => {
      assert.equal(url, "https://price.example/build-catalog-prices.json");
      return Response.json(data, { headers: { "x-price-snapshot-sha256": expected.sha256 } });
    };
    const failure = await pullPriceSnapshot({ ...options, fetchImpl: fetchSnapshot(older) });
    assert.equal(failure.ok, false);
    assert.match(failure.error, /digest/);
    assert.equal(await readFile(outputPath, "utf8"), '{"fetchedAt":"old"}\n');

    const success = await pullPriceSnapshot({ ...options, fetchImpl: fetchSnapshot(snapshot) });
    assert.equal(success.ok, true);
    assert.deepEqual(JSON.parse(await readFile(outputPath, "utf8")), snapshot);
  });
});

test("the final Pages check rejects a snapshot superseded during the build", async () => {
  await assert.rejects(assertCurrentBuildSnapshot({
    endpoint: "https://price.example",
    sha256: "version-at-pull",
    fetchImpl: async (url, init) => {
      assert.equal(url.pathname, "/build-catalog-prices.json");
      assert.equal(init.method, "HEAD");
      assert.equal(init.cache, "no-store");
      return new Response(null, { headers: { "x-price-snapshot-sha256": "new-version" } });
    },
  }), /snapshot changed/);
});

test("pull workflow normalizes a trailing slash in PRICE_DATA_ENDPOINT and writes atomically", async () => {
  const snapshot = JSON.parse(
    await readFile(
      new URL("../app/data/catalog-prices.json", import.meta.url),
      "utf8",
    ),
  );
  const dir = await mkdtemp(join(tmpdir(), "pull-price-atomic-"));
  const outputPath = join(dir, "nested", "catalog-prices.json");
  let seenUrl = null;
  try {
    const result = await pullPriceSnapshot({
      endpoint: "https://price.example/",
      outputPath,
      fetchImpl: async (url) => {
        seenUrl = url;
        return new Response(JSON.stringify(snapshot), { status: 200 });
      },
    });

    assert.equal(result.ok, true);
    assert.equal(seenUrl, "https://price.example/catalog-prices.json");
    assert.deepEqual(JSON.parse(await readFile(outputPath, "utf8")), snapshot);
    await assert.rejects(stat(`${outputPath}.tmp`), /ENOENT/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("pull-price-data CLI exits non-zero when REQUIRE_FRESH_PRICES=1 and endpoint is missing", async () => {
  const env = { ...process.env, REQUIRE_FRESH_PRICES: "1" };
  delete env.PRICE_DATA_ENDPOINT;

  await assert.rejects(
    execFileAsync(process.execPath, [pullCliPath], { env }),
    (error) => {
      assert.equal(error.code, 1);
      assert.match(error.stderr, /PRICE_DATA_ENDPOINT.*REQUIRE_FRESH_PRICES=1/);
      return true;
    },
  );
});

test("pull-price-data CLI exits zero when endpoint is missing without REQUIRE_FRESH_PRICES", async () => {
  const env = { ...process.env };
  delete env.PRICE_DATA_ENDPOINT;
  delete env.REQUIRE_FRESH_PRICES;
  delete env.CF_PAGES;

  const { stdout } = await execFileAsync(process.execPath, [pullCliPath], {
    env,
  });
  assert.match(stdout, /PRICE_DATA_ENDPOINT/);
  const preview = await execFileAsync(process.execPath, [pullCliPath], {
    env: { ...env, CF_PAGES: "1", CF_PAGES_BRANCH: "feature" },
  });
  assert.match(preview.stdout, /PRICE_DATA_ENDPOINT/);
});

test("a production Pages build requires PRICE_DATA_ENDPOINT without an opt-in", async () => {
  const env = { ...process.env, CF_PAGES: "1", CF_PAGES_BRANCH: "main" };
  delete env.PRICE_DATA_ENDPOINT;
  delete env.REQUIRE_FRESH_PRICES;

  await assert.rejects(
    execFileAsync(process.execPath, [pullCliPath], { env }),
    (error) => {
      assert.equal(error.code, 1);
      assert.match(error.stderr, /PRICE_DATA_ENDPOINT/);
      return true;
    },
  );
});

test("pull-price-data CLI normalizes a trailing slash and exits non-zero on error when REQUIRE_FRESH_PRICES=1", async () => {
  const seenPaths = [];
  const server = createServer((req, res) => {
    seenPaths.push(req.url);
    res.writeHead(503, { "content-type": "text/plain" });
    res.end("service unavailable");
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  try {
    const env = {
      ...process.env,
      PRICE_DATA_ENDPOINT: `http://127.0.0.1:${port}/`,
      REQUIRE_FRESH_PRICES: "1",
    };

    await assert.rejects(
      execFileAsync(process.execPath, [pullCliPath], { env }),
      (error) => {
        assert.equal(error.code, 1);
        assert.match(error.stderr, /HTTP 503/);
        return true;
      },
    );
    assert.deepEqual(seenPaths, ["/catalog-prices.json"]);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
