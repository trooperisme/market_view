import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { snapshotQuality } from "../src/market-view/supabase-snapshots.js";

process.env.FIRECRAWL_MIN_INTERVAL_MS = "0";
process.env.FIRECRAWL_API_KEY = "fixture";
const { collectMarketViewInput } = await import("../src/market-view/collectors.js");
const { HYPERLIQUID_INFO_URL, marketViewHypurrscanOrderSources, sourceUrls } = await import("../src/config.js");
const venueNames = ["", "xyz", "io", "empty"];
const walletFromUrl = (url) => new URL(url).pathname.split("/").at(-1).toLowerCase();
const wallets = new Map(marketViewHypurrscanOrderSources.map(({ id, url }) => [walletFromUrl(url), id]));
const pearVault = walletFromUrl(sourceUrls.pearMoritzpikeVault);
const pearAgent = "0x0000000000000000000000000000000000000001";
wallets.set(pearAgent, "pear-agent");

const position = (coin, szi, positionValue = "100") => ({ position: { coin, szi, positionValue } });
const fixtures = {
  coinbender: { "": [position("BTC", "0.5")], xyz: [position("xyz:NVDA", "20")], io: [position("io:OAI", "-40")] },
  imballzy: { "": [position("ALGO", "-5"), position("VVV", "-2")], xyz: [position("xyz:NET", "-7"), position("xyz:ANT", "-2")] },
  "onchain-sorcerer-alt": { xyz: [position("xyz:XYZ100", "-2")] },
  degenduck: { xyz: [position("xyz:SP500", "1"), position("xyz:GOLD", "0")] },
  cryptocondom: { io: [position("io:OAI", "1")] },
  giver: { io: [position("io:OAI", "1")] },
  "vuong-mc-hl-alt": { io: [position("io:OAI", "1")] },
  "pear-agent": { "": [position("BTC", "1")], io: [position("io:OAI", "-1", "50")] },
};

async function collectPositions(t, { failedSource, transientSource } = {}) {
  const outputDir = await mkdtemp(join(tmpdir(), "market-view-hyperliquid-"));
  t.after(() => rm(outputDir, { recursive: true, force: true }));
  const requests = new Map();
  let discoveryCalls = 0;
  let transientCalls = 0;

  t.mock.method(globalThis, "fetch", async (url, options) => {
    if (String(url).endsWith("/v2/scrape")) return Response.json({ data: { markdown: "" } });
    if (String(url).startsWith("https://pro-gateway.pearprotocol.io/")) {
      const { pathname } = new URL(url);
      if (pathname.endsWith("/positions/open")) return Response.json({ positions: [] });
      if (pathname.endsWith("/instruments")) return Response.json({ instruments: [] });
      if (pathname.endsWith("/prices")) return Response.json({ mark: {} });
      if (pathname.endsWith(pearVault)) return Response.json({ vault: { vaultAddress: pearVault, agentAddress: pearAgent } });
    }
    if (url !== HYPERLIQUID_INFO_URL) throw new Error("Outside this fixture");

    const request = JSON.parse(options.body);
    if (request.type === "perpDexs") {
      discoveryCalls += 1;
      return Response.json([null, { name: "xyz" }, { name: "io" }, { name: "empty" }]);
    }
    assert.equal(request.type, "clearinghouseState");
    const source = wallets.get(request.user);
    assert.ok(source, `Unexpected wallet ${request.user}`);
    const dex = request.dex || "";
    requests.set(source, [...(requests.get(source) || []), dex]);
    if (source === failedSource && dex === "io") return Response.json({}, { status: 503 });
    if (source === transientSource && dex === "io" && transientCalls++ === 0) return Response.json({}, { status: 429 });
    return Response.json({ assetPositions: fixtures[source]?.[dex] || [] });
  });

  const input = await collectMarketViewInput({ outputDir, includeOpenOrders: false });
  const trader = (name) => input.traders.find(trader => trader.name === name);
  return { input, trader, discoveryCalls, requests };
}

test("covers native and discovered HIP-3 venues for every configured wallet and the Pear agent", async (t) => {
  const { input, trader, discoveryCalls, requests } = await collectPositions(t, { transientSource: "imballzy" });
  assert.equal(discoveryCalls, 1);
  assert.deepEqual(input.hyperliquid_perp_venues, venueNames);
  assert.equal(requests.size, wallets.size);
  for (const source of wallets.values()) {
    const requested = requests.get(source);
    assert.deepEqual([...new Set(requested)].sort(), [...venueNames].sort(), source);
    assert.equal(requested.length, venueNames.length + Number(source === "imballzy"), source);
  }
  const symbols = (name) => trader(name).positions.map(({ symbol }) => symbol);
  assert.deepEqual(trader("coinbender_lfg").positions.map(({ symbol, side }) => [symbol, side]), [
    ["BTC", "long"], ["xyz:NVDA", "long"], ["io:OAI", "short"],
  ]);
  assert.deepEqual(symbols("ImBallzy"), ["ALGO", "VVV", "xyz:NET", "xyz:ANT"]);
  assert.deepEqual(symbols("OnchainSorcerer"), ["xyz:XYZ100"]);
  assert.deepEqual(symbols("DegenDuck"), ["xyz:SP500"]);
  assert.deepEqual(symbols("CryptoCondom"), ["io:OAI"]);
  assert.deepEqual(symbols("Giver"), ["io:OAI"]);
  assert.deepEqual(symbols("VuongMC"), ["io:OAI"]);
  assert.equal(trader("moritzpike vault").vault_allocation.long_usd, 100);
  assert.equal(trader("moritzpike vault").vault_allocation.short_usd, 50);
  const hyperliquidSources = new Set([...wallets.values(), "pear-moritzpike-vault"]);
  assert.ok(!input.source_errors.some(({ source }) => hyperliquidSources.has(source) || source.startsWith("vuong-mc-hyperliquid-")));
});

test("marks a missing venue as incomplete and drops the wallet's partial rows", async (t) => {
  const { input, trader } = await collectPositions(t, { failedSource: "imballzy" });
  assert.equal(trader("ImBallzy").status, "positions_unavailable");
  assert.deepEqual(trader("ImBallzy").positions, []);
  const error = input.source_errors.find(({ source }) => source === "imballzy");
  assert.match(error?.error || "", /imballzy-io.*503/);
  assert.equal(snapshotQuality({ source_errors: [error] }).status, "incomplete");
});
