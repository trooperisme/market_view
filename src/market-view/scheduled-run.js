import { runMarketViewJob } from "./server-run.js";

const vietnamDate = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Ho_Chi_Minh",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

export function vietnamDateKey(date = new Date()) {
  return vietnamDate.format(date);
}

export function runScheduledMarketViewJob(runKey, { onProgress } = {}) {
  return runMarketViewJob({
    includeOpenOrders: true,
    sourceConcurrency: 2,
    scrapeMaxAttempts: 3,
    llmTimeoutMs: 30000,
    llmBackupTimeoutMs: 30000,
    outputPrefix: `daily-${runKey}`,
    source: `scheduled:${runKey}`,
    requirePersistence: true,
    onProgress,
  });
}
