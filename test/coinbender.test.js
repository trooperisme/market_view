import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.FIRECRAWL_MIN_INTERVAL_MS = "0";
process.env.FIRECRAWL_API_KEY = "fixture";
const { collectMarketViewInput } = await import("../src/market-view/collectors.js");
const { sourceUrls, HYPERLIQUID_INFO_URL } = await import("../src/config.js");
const wallet = new URL(sourceUrls.coinbender).pathname.split("/").at(-1);

async function collectCoinbender(t, { failingDex } = {}) {
  const outputDir = await mkdtemp(join(tmpdir(), "market-view-coinbender-"));
  t.after(() => rm(outputDir, { recursive: true, force: true }));
  const requestedDexes = [];
  const positions = {
    "": [{ position: { coin: "BTC", szi: "0.5" } }],
    xyz: [{ position: { coin: "xyz:NVDA", szi: "20" } }],
    io: [{ position: { coin: "io:OAI", szi: "-40" } }],
  };

  t.mock.method(globalThis, "fetch", async (url, options) => {
    if (String(url).endsWith("/v2/scrape")) return Response.json({ data: { markdown: "" } });
    if (url !== HYPERLIQUID_INFO_URL) throw new Error("Outside this fixture");

    const request = JSON.parse(options.body);
    if (request.type === "perpDexs") return Response.json([null, { name: "xyz" }, { name: "io" }, { name: "empty" }]);
    if (request.user !== wallet) return Response.json({ assetPositions: [] });

    const dex = request.dex || "";
    requestedDexes.push(dex);
    if (dex === failingDex) return Response.json({ error: "Venue unavailable" }, { status: 503 });
    return Response.json({ assetPositions: positions[dex] || [] });
  });

  const input = await collectMarketViewInput({ outputDir, includeOpenOrders: false });
  return {
    requestedDexes,
    trader: input.traders.find(({ name }) => name === "coinbender_lfg"),
    error: input.source_errors.find(({ source }) => source === "coinbender"),
  };
}

test("collects Coinbender's native and HIP-3 positions from the discovered venues", async (t) => {
  const { requestedDexes, trader, error } = await collectCoinbender(t);
  assert.deepEqual(requestedDexes.sort(), ["", "empty", "io", "xyz"]);
  assert.deepEqual(trader.positions.map(({ symbol, side }) => [symbol, side]), [
    ["BTC", "long"], ["xyz:NVDA", "long"], ["io:OAI", "short"],
  ]);
  assert.equal(error, undefined);
});

test("reports an incomplete Coinbender scrape when a discovered venue fails", async (t) => {
  const { trader, error } = await collectCoinbender(t, { failingDex: "io" });
  assert.equal(trader.status, "positions_unavailable");
  assert.match(error?.error || "", /coinbender-io.*503/);
});
