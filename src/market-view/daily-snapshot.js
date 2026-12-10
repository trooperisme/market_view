import { readLatestMarketViewSnapshot } from "./supabase-snapshots.js";

const vietnamDate = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Ho_Chi_Minh",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

export function vietnamDateKey(date = new Date()) {
  return vietnamDate.format(date);
}

export function readDailyMarketViewSnapshot(runKey) {
  // Vietnam uses UTC+07:00 throughout the year.
  const start = new Date(`${runKey}T00:00:00+07:00`);
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
  return readLatestMarketViewSnapshot({
    after: start.toISOString(),
    before: end.toISOString(),
    requireReport: true,
    signal: AbortSignal.timeout(8000),
  });
}
