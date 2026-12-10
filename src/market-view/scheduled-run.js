import { runMarketViewJob } from "./server-run.js";

export { vietnamDateKey } from "./daily-snapshot.js";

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
