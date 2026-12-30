import { readDailyMarketViewSnapshot, vietnamDateKey } from "../src/market-view/daily-snapshot.js";
import { runScheduledMarketViewJob } from "../src/market-view/scheduled-run.js";
import { readLatestMarketViewSnapshot } from "../src/market-view/supabase-snapshots.js";

const runKey = vietnamDateKey();
const requestedDate = process.env.MARKET_VIEW_REQUESTED_DATE;
if (requestedDate && requestedDate !== runKey) {
  console.log(`Skipping fallback for a different date. The current date is ${runKey} ICT.`);
  process.exit(0);
}

const source = `scheduled:${runKey}`;
const startedAt = Date.now();
let stage = "configuration";

try {
  for (const name of ["FIRECRAWL_API_KEY", "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"]) {
    if (!process.env[name]?.trim()) {
      stage = `configuration (missing ${name})`;
      throw new Error("Missing scheduled job configuration.");
    }
  }

  stage = "existing snapshot lookup";
  const existing = await readDailyMarketViewSnapshot(runKey);
  if (existing) {
    console.log(`Snapshot ${existing.id} already saved for ${runKey} (${existing.quality.status}).`);
  } else {
    console.log(`Starting daily Market View for ${runKey} ICT.`);
    stage = "collection";
    let lastProgress = -1;
    const result = await runScheduledMarketViewJob(runKey, {
      onProgress(percent) {
        if (percent <= lastProgress) return;
        lastProgress = percent;
        if (percent >= 98) stage = "snapshot persistence";
        else if (percent >= 96) stage = "source validation";
        else if (percent >= 76) stage = "market analysis";
        console.log(`${percent}% · ${stage} · ${Math.round((Date.now() - startedAt) / 1000)}s`);
      },
    });

    stage = "snapshot readback";
    const saved = await readLatestMarketViewSnapshot({ source });
    if (saved?.id !== result.serverSnapshotId || !saved?.report) {
      throw new Error("Saved report could not be verified.");
    }
    const reportMode = result.summaryFallback ? "fallback summary" : "model summary";
    console.log(`Verified snapshot ${saved.id} for ${runKey} (${saved.quality.status}, ${reportMode}).`);
  }
} catch (error) {
  // The repository is public. API error bodies can contain private report data.
  const categories = error.failedSources?.map(source => {
    if (source?.startsWith("vuong-mc-derive-")) return "Derive";
    if (source === "pear-moritzpike-vault") return "Pear";
    if (["hyperdash", "hansolar-lightlens", "hansolar-lighter"].includes(source)) return "Firecrawl";
    return "other position source";
  });
  const detail = categories?.length
    ? `Required sources failed: ${[...new Set(categories)].join(", ")}.`
    : "See the last completed stage above.";
  console.error(`Daily Market View failed for ${runKey} during ${stage}. ${detail}`);
  process.exitCode = 1;
}
