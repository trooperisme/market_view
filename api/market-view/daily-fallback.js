import { isAuthorizedCronRequest } from "../../lib/auth.js";
import { readDailyMarketViewSnapshot, vietnamDateKey } from "../../src/market-view/daily-snapshot.js";
import { isSupabaseSnapshotStoreConfigured } from "../../src/market-view/supabase-snapshots.js";

const workflowUrl = "https://api.github.com/repos/trooperisme/market_view/actions/workflows/market-view-daily.yml/dispatches";

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ error: "Method not allowed" });
  }
  if (!isAuthorizedCronRequest(req)) {
    return res.status(401).json({ error: "Scheduled Market View access denied." });
  }

  const runKey = vietnamDateKey();
  if (!isSupabaseSnapshotStoreConfigured()) {
    console.error("Market View fallback", { runKey, status: "snapshot_store_unconfigured" });
    return res.status(503).json({ runKey, status: "snapshot_store_unconfigured" });
  }

  let existing;
  try {
    existing = await readDailyMarketViewSnapshot(runKey);
  } catch {
    console.error("Market View fallback", { runKey, status: "snapshot_lookup_failed" });
    return res.status(503).json({ runKey, status: "snapshot_lookup_failed" });
  }
  if (existing) {
    const outcome = { runKey, status: "already_present", snapshotId: existing.id };
    console.info("Market View fallback", outcome);
    return res.status(200).json(outcome);
  }

  const token = process.env.MARKET_VIEW_GITHUB_TOKEN?.trim();
  if (!token) {
    console.error("Market View fallback", { runKey, status: "dispatch_unconfigured" });
    return res.status(503).json({ runKey, status: "dispatch_unconfigured" });
  }

  try {
    const response = await fetch(workflowUrl, {
      method: "POST",
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        "X-GitHub-Api-Version": "2026-03-10",
      },
      body: JSON.stringify({ ref: "main", inputs: { snapshot_date: runKey } }),
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) {
      const status = response.status < 500 ? "dispatch_rejected" : "dispatch_unconfirmed";
      console.error("Market View fallback", { runKey, status, githubStatus: response.status });
      return res.status(502).json({ runKey, status });
    }

    const { workflow_run_id: runId } = await response.json();
    if (!Number.isSafeInteger(runId) || runId <= 0) {
      throw new Error("Missing GitHub workflow run ID.");
    }
    const outcome = {
      runKey,
      status: "dispatched",
      runId,
      runUrl: `https://github.com/trooperisme/market_view/actions/runs/${runId}`,
    };
    console.info("Market View fallback", outcome);
    return res.status(202).json(outcome);
  } catch {
    // GitHub may have accepted the dispatch before the connection failed.
    console.error("Market View fallback", { runKey, status: "dispatch_unconfirmed" });
    return res.status(502).json({ runKey, status: "dispatch_unconfirmed" });
  }
}
