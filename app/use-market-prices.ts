import { useCallback, useEffect, useRef, useState } from "react";
import { validateMarketPriceData } from "./market-price-validation.mjs";

export type MarketPriceItem = {
  id: string;
  label: string;
  unit: string;
  price: number;
  status: "up" | "down" | "same" | "unverified";
  percent: number | null;
  updatedAt: string | null;
};

export type MarketPriceData = {
  fetchedAt: string;
  sourceName: string;
  sourceUrl: string;
  items: MarketPriceItem[];
};

export type MarketPricesState =
  | { status: "loading" }
  | { status: "unavailable" }
  | { status: "ready"; data: MarketPriceData; isStale: boolean };

export type MarketPricesResult = MarketPricesState & {
  retry: () => void;
};

// The endpoint's own fresh window is 5 minutes; treating anything past
// ~15 minutes as stale gives one missed refresh of slack before surfacing
// it, rather than waiting hours.
const STALE_AFTER_MS = 15 * 60 * 1000;

function isTimestampStale(value: unknown, now: number): boolean {
  if (typeof value !== "string") return true;
  const time = new Date(value).getTime();
  if (!Number.isFinite(time)) return true;
  return now - time > STALE_AFTER_MS;
}

export function isMarketPriceDataStale(
  data: Pick<MarketPriceData, "fetchedAt" | "items">,
  now: number = Date.now(),
): boolean {
  if (isTimestampStale(data.fetchedAt, now)) return true;
  return data.items.some((item) => item?.updatedAt !== null && isTimestampStale(item?.updatedAt, now));
}

// Same-origin Cloudflare Pages Function (functions/api/market-prices.js).
// It fetches tgju.org server-side on every edge cache miss and keeps its
// own short (5min) and long (24h, last-known-good) caches, so this client
// never talks to tgju.org directly and never needs its own cache-busting
// query param -- adding one here would fragment the edge cache into one
// entry per request and defeat the whole point of it.
const MARKET_PRICES_URL = "/api/market-prices";
const REFRESH_INTERVAL_MS = 5 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 10_000;

type MarketPriceFetchInit = RequestInit & {
  priority?: "high" | "low" | "auto";
};

function createRequestSignal(controller: AbortController): AbortSignal {
  if (
    typeof AbortSignal !== "undefined" &&
    typeof AbortSignal.timeout === "function" &&
    typeof AbortSignal.any === "function"
  ) {
    return AbortSignal.any([
      controller.signal,
      AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    ]);
  }
  return controller.signal;
}

export function useMarketPrices(): MarketPricesResult {
  const [state, setState] = useState<MarketPricesState>({ status: "loading" });
  const [requestVersion, setRequestVersion] = useState(0);
  const lastGoodRef = useRef<MarketPriceData | null>(null);
  const retry = useCallback(() => {
    setState({ status: "loading" });
    setRequestVersion((version) => version + 1);
  }, []);

  useEffect(() => {
    let active = true;
    let activeController: AbortController | null = null;
    let lastAttemptAt = 0;

    const load = async () => {
      activeController?.abort();
      const controller = new AbortController();
      activeController = controller;
      lastAttemptAt = Date.now();

      try {
        const init: MarketPriceFetchInit = {
          cache: "no-store",
          priority: "low",
          signal: createRequestSignal(controller),
        };
        const response = await fetch(MARKET_PRICES_URL, init);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const data = validateMarketPriceData(
          await response.json(),
        ) as MarketPriceData;
        if (!active || controller.signal.aborted) return;
        lastGoodRef.current = data;
        setState({
          status: "ready",
          data,
          isStale:
            response.headers.get("x-market-prices-fallback") === "true" ||
            isMarketPriceDataStale(data),
        });
      } catch {
        if (!active || controller.signal.aborted) return;
        const lastGood = lastGoodRef.current;
        // A request failure here (network error, timeout, non-200, malformed
        // body) does not necessarily mean tgju.org itself is down -- the
        // endpoint already serves its own last-known-good copy on an
        // upstream failure. Falling back to lastGoodRef only covers the
        // case where the endpoint itself is unreachable.
        setState(
          lastGood
            ? { status: "ready", data: lastGood, isStale: true }
            : { status: "unavailable" },
        );
      } finally {
        if (activeController === controller) {
          activeController = null;
        }
      }
    };

    const isHidden = () =>
      typeof document !== "undefined" && document.visibilityState === "hidden";

    if (!isHidden()) {
      void load();
    }

    const intervalId = window.setInterval(() => {
      if (isHidden()) return;
      void load();
    }, REFRESH_INTERVAL_MS);

    const handleVisibilityChange = () => {
      if (isHidden()) return;
      const lastGood = lastGoodRef.current;
      const refreshDue =
        lastAttemptAt === 0 || Date.now() - lastAttemptAt >= REFRESH_INTERVAL_MS;
      if (refreshDue || (lastGood && isMarketPriceDataStale(lastGood))) {
        void load();
      }
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      active = false;
      activeController?.abort();
      window.clearInterval(intervalId);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [requestVersion]);

  return { ...state, retry };
}
