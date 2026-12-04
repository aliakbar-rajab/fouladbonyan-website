import { useContext, useSyncExternalStore } from "react";
import { formatCatalogFetchedAt } from "./catalog-presentation";
import { PriceRenderTime } from "./price-render-time";

const tehranHour = new Intl.DateTimeFormat("en", {
  timeZone: "Asia/Tehran",
  weekday: "short",
  hour: "numeric",
  minute: "numeric",
  hourCycle: "h23",
});

function refreshDeadline(fetchedAt: string) {
  const timestamp = Date.parse(fetchedAt);
  const parts = tehranHour.formatToParts(timestamp);
  const weekday = parts.find(({ type }) => type === "weekday")?.value;
  const hour = Number(parts.find(({ type }) => type === "hour")?.value);
  const minute = Number(parts.find(({ type }) => type === "minute")?.value);

  // The refresh runs hourly from 06:00 to 21:00 Tehran time, Saturday to Thursday.
  let hoursToNextRun = 1;
  if (weekday === "Fri" || hour >= 21) {
    hoursToNextRun = 24 - hour + 6 + (weekday === "Thu" ? 24 : 0);
  } else if (hour < 6) {
    hoursToNextRun = 6 - hour;
  }
  // Give the next run one hour to reach the public site.
  return Math.floor(timestamp / 60_000) * 60_000
    + ((hoursToNextRun + 1) * 60 - minute) * 60_000;
}

export function CatalogFreshnessNotice({
  fetchedAt,
  carriedForward = false,
}: {
  fetchedAt: string;
  carriedForward?: boolean;
}) {
  const renderedAt = useContext(PriceRenderTime);
  const deadline = refreshDeadline(fetchedAt);
  const overdue = useSyncExternalStore(
    (notify) => {
      const delay = deadline - Date.now();
      if (delay <= 0 || carriedForward) return () => {};
      const timeout = window.setTimeout(notify, delay);
      return () => window.clearTimeout(timeout);
    },
    () => Date.now() >= deadline,
    () => renderedAt >= deadline,
  );
  const stale = carriedForward || overdue;

  return (
    <p>
      <strong>آخرین دریافت موفق قیمت‌ها</strong>{" "}
      <time dateTime={fetchedAt}>{formatCatalogFetchedAt(fetchedAt)}</time>
      {stale ? <> بود. <strong>قیمت‌ها به‌روز نیستند.</strong> برای استعلام قیمت فعلی با فروش تماس بگیرید.</> : null}
    </p>
  );
}
