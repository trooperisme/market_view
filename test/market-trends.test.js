import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const leg = (trend, streak) => ({ trend, streak });
const validSignals = () => ({
  snapshotAt: new Date().toISOString(),
  "1d": { usd: leg("DOWN", 21) },
  "1w": { usd: leg("UP", 2) },
});

function breadthHtml(lastUpdated = Date.now()) {
  const daily = Array.from({ length: 30 }, (_, i) => {
    const date = new Date(Date.now() - (29 - i) * 86_400_000)
      .toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
    return [
      { date, trend: "UP", amount: 282 },
      { date, trend: "DOWN", amount: 353 },
      { date, trend: "HODL", amount: 349 },
    ];
  }).flat();
  return `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({
    buildId: "test-build",
    props: { pageProps: { marketHealthSeed: { lastUpdated, daily } } },
  })}</script>`;
}

let sequence = 0;
async function loadTrends(t, { signals = validSignals(), status = 200, html = breadthHtml(), markdown } = {}) {
  t.mock.method(globalThis, "fetch", async (url) => {
    if (url === "https://coinrotator.app/market-health") return new Response(html);
    if (url === "https://api.firecrawl.dev/v2/scrape") {
      return Response.json({ data: { markdown } });
    }
    assert.match(url, /\/test-build\/coin\/bitcoin\.json\?tab=analysis$/);
    return Response.json({ pageProps: { id: "bitcoin", signals } }, { status });
  });
  const { getMarketTrends } = await import(`../src/market-trends.js?test=${++sequence}`);
  return getMarketTrends();
}

test("keeps breadth and BTC daily when the source reports weekly unavailable", async (t) => {
  const signals = validSignals();
  // CoinRotator's live response on 2026-11-29.
  signals["1w"].usd = leg("unavailable", "");
  const result = await loadTrends(t, { signals });
  assert.deepEqual(result.health.data.trends, { UP: 282, DOWN: 353, HODL: 349 });
  assert.equal(result.history.data.length, 90);
  assert.deepEqual(result.btc.daily.usd, { trend: "DOWN", streak: 21, unit: "days" });
  assert.equal(result.btc.weekly, null);
});

test("keeps BTC weekly when only daily is missing", async (t) => {
  const signals = validSignals();
  delete signals["1d"];
  const result = await loadTrends(t, { signals });
  assert.equal(result.btc.daily, null);
  assert.deepEqual(result.btc.weekly.usd, { trend: "UP", streak: 2, unit: "weeks" });
});

test("preserves both valid BTC USD periods", async (t) => {
  const result = await loadTrends(t);
  assert.equal(result.btc.daily.usd.streak, 21);
  assert.equal(result.btc.weekly.usd.streak, 2);
});

test("keeps fresh breadth when BTC signals are stale", async (t) => {
  const signals = validSignals();
  signals.snapshotAt = new Date(Date.now() - 40 * 3_600_000).toISOString();
  const result = await loadTrends(t, { signals });
  assert.equal(result.health.data.total, 984);
  assert.equal(result.btc.daily, null);
  assert.equal(result.btc.weekly, null);
  assert.equal(result.btc.capturedAt, null);
  assert.match(result.btc.error, /stale/);
});

test("keeps breadth when the BTC endpoint fails", async (t) => {
  const result = await loadTrends(t, { status: 502 });
  assert.equal(result.health.data.total, 984);
  assert.match(result.btc.error, /502/);
});

test("still rejects stale breadth", async (t) => {
  await assert.rejects(loadTrends(t, { html: breadthHtml(Date.now() - 40 * 3_600_000) }), /breadth history is missing or stale/);
});

test("the 403 markdown fallback also preserves a valid daily leg without weekly", async (t) => {
  const previousKey = process.env.FIRECRAWL_API_KEY;
  process.env.FIRECRAWL_API_KEY = "test-key";
  t.after(() => {
    if (previousKey === undefined) delete process.env.FIRECRAWL_API_KEY;
    else process.env.FIRECRAWL_API_KEY = previousKey;
  });
  const result = await loadTrends(t, {
    status: 403,
    markdown: "**Daily Trend**\nUSD: DOWN 21 days\n**Weekly Trend**\nUSD: unavailable\n## Analysis",
  });
  assert.deepEqual(result.btc.daily.usd, { trend: "DOWN", streak: 21, unit: "days" });
  assert.equal(result.btc.weekly, null);
});

test("the markdown fallback keeps daily if the weekly section is absent", async (t) => {
  const previousKey = process.env.FIRECRAWL_API_KEY;
  process.env.FIRECRAWL_API_KEY = "test-key";
  t.after(() => {
    if (previousKey === undefined) delete process.env.FIRECRAWL_API_KEY;
    else process.env.FIRECRAWL_API_KEY = previousKey;
  });
  const result = await loadTrends(t, { status: 403, markdown: "**Daily Trend**\nUSD: DOWN 21 days\n## Analysis" });
  assert.equal(result.btc.daily?.usd.trend, "DOWN");
  assert.equal(result.btc.weekly, null);
});

test("the browser renders BTC daily even when weekly is unavailable", async () => {
  const nodes = new Map();
  const node = (key) => {
    if (!nodes.has(key)) nodes.set(key, { textContent: "", dataset: {} });
    return nodes.get(key);
  };
  const context = vm.createContext({
    window: { marketHealthPromise: Promise.resolve({ btc: {
      asset: "BTC", capturedAt: new Date().toISOString(),
      daily: { usd: { trend: "DOWN", streak: 21, unit: "days" } }, weekly: null,
    } }) },
    document: {
      querySelector: (selector) => ({ querySelector: (child) => node(`${selector} ${child}`) }),
      getElementById: node,
    },
    Date,
  });
  vm.runInContext(await readFile(new URL("../public/btc-usd-trend.js", import.meta.url), "utf8"), context);
  await new Promise(setImmediate);
  assert.equal(node('[data-btc-period="daily"] .btc-trend__state').textContent, "DOWN");
  assert.equal(node('[data-btc-period="daily"] .btc-trend__streak').textContent, "21 days");
  assert.equal(node('[data-btc-period="weekly"] .btc-trend__state').textContent, "UNAVAILABLE");
  assert.match(node("btc-trend-source").textContent, /Weekly unavailable at source/);
});
