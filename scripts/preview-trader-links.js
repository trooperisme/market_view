#!/usr/bin/env node
// Read-only local preview. Serve a saved snapshot with draft trader links; never run a scan.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { PUBLIC_DIR } from "../src/config.js";
import { sendJson, serveStatic } from "../src/http.js";
import { getMarketTrends } from "../src/market-trends.js";
import { readLatestMarketViewSnapshot } from "../src/market-view/supabase-snapshots.js";
import { withTraderPositionLinks } from "../src/market-view/position-links.js";

const option = name => process.argv[process.argv.indexOf(name) + 1];
const snapshotFile = process.argv.includes("--snapshot") ? option("--snapshot") : null;
const port = process.argv.includes("--port") ? Number(option("--port")) : 4810;
const saved = snapshotFile
  ? JSON.parse(await readFile(resolve(snapshotFile), "utf8"))
  : await readLatestMarketViewSnapshot();
if (!saved) throw new Error("No saved snapshot is available for preview.");
const snapshot = { ...saved, normalized: withTraderPositionLinks(saved.normalized) };
const html = (await readFile(resolve(PUBLIC_DIR, "index.html"), "utf8"))
  .replace('id="run" class="run-button"', 'id="run" class="run-button" disabled')
  .replace("Refresh market read", "Local draft");

const server = createServer(async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  try {
    const url = new URL(req.url, "http://localhost");
    if (req.method !== "GET") return sendJson(res, 405, { error: "This local draft is read-only." });
    if (url.pathname === "/api/health") return sendJson(res, 200, { ok: true, hasNvidiaKey: Boolean(process.env.NVIDIA_API_KEY), preview: true });
    if (url.pathname === "/api/market-trends") {
      try { return sendJson(res, 200, await getMarketTrends()); }
      catch (error) { return sendJson(res, 503, { error: error.message }); }
    }
    if (url.pathname === "/api/market-view/snapshots") {
      return sendJson(res, 200, { snapshots: [{ id: snapshot.id, createdAt: snapshot.createdAt, subtitle: snapshot.subtitle || snapshot.createdAt }] });
    }
    if (url.pathname === `/api/market-view/snapshots/${snapshot.id}`) return sendJson(res, 200, snapshot);
    if (url.pathname.startsWith("/api/")) return sendJson(res, 404, { error: "Not available in this local draft." });
    if (url.pathname === "/favicon.ico") { res.writeHead(204); return res.end(); }
    if (url.pathname === "/" || url.pathname === "/index.html") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      return res.end(html);
    }
    await serveStatic(req, res, { publicDir: PUBLIC_DIR });
  } catch (error) {
    sendJson(res, 500, { error: error.message });
  }
});
server.listen(port, "127.0.0.1", () => console.log(`Trader link draft: http://localhost:${port} · snapshot ${snapshot.id}`));
