import { requireApiAuth } from "../../lib/auth.js";
import { DEFAULT_MODEL } from "../../src/config.js";
import { readVercelJsonBody, streamMarketViewRun } from "../../src/http.js";
import { runMarketViewJob } from "../../src/market-view/server-run.js";
import { withTraderPositionLinks } from "../../src/market-view/position-links.js";

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (!requireApiAuth(req, res)) return;

  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Method not allowed" });
  }

  try {
    const body = await readVercelJsonBody(req);
    async function run(onProgress) {
      const result = await runMarketViewJob({
        model: body.model || DEFAULT_MODEL,
        includeOpenOrders: true,
        sourceConcurrency: 2,
        scrapeMaxAttempts: 3,
        llmTimeoutMs: 30000,
        llmBackupTimeoutMs: 30000,
        onProgress,
      });
      return {
        model: result.model,
        snapshotId: result.snapshotId,
        serverSnapshotId: result.serverSnapshotId,
        localRunSnapshotId: result.localRunSnapshotId,
        report: result.report,
        normalized: withTraderPositionLinks(result.normalized),
        summaryFallback: result.summaryFallback,
        comparisonSnapshot: result.comparisonSnapshot,
        snapshotPersistence: result.snapshotPersistence,
      };
    }

    if (String(req.headers.accept || "").includes("application/x-ndjson")) {
      return await streamMarketViewRun(res, run);
    }
    return res.status(200).json(await run());
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
}
