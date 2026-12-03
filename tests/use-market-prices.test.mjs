import assert from "node:assert/strict";
import test, { afterEach } from "node:test";
import React from "react";
import { setupDomEnv } from "./helpers/dom-env.mjs";

setupDomEnv({ url: "https://example.test/" });

const { act, cleanup, render, screen } = await import("@testing-library/react");
const { useMarketPrices } = await import("../app/use-market-prices.ts");

afterEach(cleanup);

const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

function validMarketPayload() {
  const nowIso = new Date().toISOString();
  return {
    fetchedAt: nowIso,
    sourceName: "tgju.org",
    sourceUrl: "https://www.tgju.org/",
    items: [
      {
        id: "gold",
        label: "طلای ۱۸ عیار",
        unit: "تومان / گرم",
        price: 4_500_000,
        status: "up",
        percent: 1.2,
        updatedAt: nowIso,
      },
      {
        id: "usd",
        label: "دلار آمریکا",
        unit: "تومان",
        price: 60_000,
        status: "down",
        percent: 0.5,
        updatedAt: nowIso,
      },
      {
        id: "tether",
        label: "تتر",
        unit: "تومان",
        price: 60_100,
        status: "same",
        percent: 0,
        updatedAt: nowIso,
      },
      {
        id: "eur",
        label: "یورو",
        unit: "تومان",
        price: 65_000,
        status: "up",
        percent: 0.3,
        updatedAt: nowIso,
      },
    ],
  };
}

function Probe() {
  const state = useMarketPrices();
  const label =
    state.status === "ready"
      ? `ready:${state.isStale ? "stale" : "fresh"}:${state.data.items.length}`
      : state.status;
  return React.createElement(
    "div",
    null,
    React.createElement("p", { "data-testid": "state" }, label),
    React.createElement("button", { type: "button", onClick: state.retry }, "retry"),
  );
}

test("useMarketPrices accepts a valid payload and transitions to ready", async (t) => {
  t.mock.method(globalThis, "fetch", async () => Response.json(validMarketPayload()));

  render(React.createElement(Probe));
  await settle();

  assert.equal(screen.getByTestId("state").textContent, "ready:fresh:4");
});

test("useMarketPrices rejects malformed responses that would crash the widget", async (t) => {
  const malformedPayloads = [
    // Missing item.price & item.updatedAt (previously passed the weak guard)
    { fetchedAt: new Date().toISOString(), items: [{ id: "gold" }] },
    // Surplus 5th item violating the 4-instrument contract
    (() => {
      const payload = validMarketPayload();
      payload.items.push({ ...payload.items[0], id: "extra" });
      return payload;
    })(),
    // Invalid fetchedAt timestamp
    (() => {
      const payload = validMarketPayload();
      payload.fetchedAt = "not-a-date";
      return payload;
    })(),
  ];

  for (const badPayload of malformedPayloads) {
    const mock = t.mock.method(globalThis, "fetch", async () =>
      Response.json(badPayload),
    );
    render(React.createElement(Probe));
    await settle();
    assert.equal(screen.getByTestId("state").textContent, "unavailable");
    cleanup();
    mock.mock.restore();
  }
});

test("useMarketPrices keeps last-good data marked stale when a retry receives malformed data, and recovers on retry", async (t) => {
  const responses = [
    () => Response.json(validMarketPayload()),
    () => Response.json(validMarketPayload(), { headers: { "x-market-prices-fallback": "true" } }),
    () => Response.json({ fetchedAt: new Date().toISOString(), items: [{ id: "gold" }] }),
    () => Response.json(validMarketPayload()),
  ];
  let index = 0;
  t.mock.method(globalThis, "fetch", async () => responses[index++]());

  render(React.createElement(Probe));
  await settle();
  assert.equal(screen.getByTestId("state").textContent, "ready:fresh:4");

  await act(async () => {
    screen.getByText("retry").click();
  });
  await settle();
  assert.equal(screen.getByTestId("state").textContent, "ready:stale:4");

  await act(async () => {
    screen.getByText("retry").click();
  });
  await settle();
  assert.equal(screen.getByTestId("state").textContent, "ready:stale:4");

  await act(async () => {
    screen.getByText("retry").click();
  });
  await settle();
  assert.equal(screen.getByTestId("state").textContent, "ready:fresh:4");
});

test("useMarketPrices sends low-priority fetch with AbortSignal and aborts in-flight request on unmount", async (t) => {
  const capturedInits = [];
  t.mock.method(globalThis, "fetch", (_url, init) => {
    capturedInits.push(init);
    return new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => {
        reject(init.signal.reason ?? new DOMException("Aborted", "AbortError"));
      });
    });
  });

  const view = render(React.createElement(Probe));
  await settle();

  assert.equal(capturedInits.length, 1);
  assert.equal(capturedInits[0]?.priority, "low");
  assert.ok(capturedInits[0]?.signal instanceof AbortSignal);
  assert.equal(capturedInits[0].signal.aborted, false);

  view.unmount();
  assert.equal(capturedInits[0].signal.aborted, true);
});

test("useMarketPrices pauses polling while hidden and refreshes on visibilitychange when due", async (t) => {
  let visibilityState = "visible";
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => visibilityState,
  });
  t.after(() => {
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => "visible",
    });
  });

  let intervalCallback = null;
  t.mock.method(window, "setInterval", (callback) => {
    intervalCallback = callback;
    return 42;
  });
  t.mock.method(window, "clearInterval", () => {});

  let now = Date.now();
  t.mock.method(Date, "now", () => now);

  let fetchCount = 0;
  t.mock.method(globalThis, "fetch", async () => {
    fetchCount += 1;
    const timestamp = new Date(now).toISOString();
    const payload = validMarketPayload();
    payload.fetchedAt = timestamp;
    payload.items = payload.items.map((item) => ({ ...item, updatedAt: timestamp }));
    return Response.json(payload);
  });

  render(React.createElement(Probe));
  await settle();
  assert.equal(fetchCount, 1);
  assert.equal(typeof intervalCallback, "function");

  // Interval ticks while tab is hidden must not fire network requests.
  visibilityState = "hidden";
  now += 5 * 60 * 1000;
  intervalCallback();
  await settle();
  assert.equal(fetchCount, 1);

  // Returning to the tab after the refresh window triggers a refresh.
  visibilityState = "visible";
  await act(async () => {
    document.dispatchEvent(new window.Event("visibilitychange"));
  });
  await settle();
  assert.equal(fetchCount, 2);

  // Returning briefly before the refresh window while data is fresh skips redundant fetches.
  visibilityState = "hidden";
  now += 15 * 1000;
  visibilityState = "visible";
  await act(async () => {
    document.dispatchEvent(new window.Event("visibilitychange"));
  });
  await settle();
  assert.equal(fetchCount, 2);
});
