import { collectVuongMc } from './vuong-mc.js';
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  FIRECRAWL_API_URL,
  FIRECRAWL_MIN_INTERVAL_MS,
  FIRECRAWL_SOURCE_CONCURRENCY,
  FRESH_MAX_AGE_MS,
  marketViewHypurrscanOrderSources,
  sourceUrls,
} from "../config.js";
import {
  parseHyperliquidAccountStats,
  parseHyperliquidAssetPositions,
  parseHyperdashCohorts,
  parseHypurrscanOpenOrders,
  parseHypurrscanTrader,
  parseLightLensTrader,
  parseLighterPool,
  parseLighterPoolStats,
} from "./parsers.js";
import { collectPearVault } from "./pear-vault.js";
import { createHyperliquidPerpReader } from "./hyperliquid.js";

const execFileAsync = promisify(execFile);

let firecrawlSchedule = Promise.resolve();
let nextFirecrawlRequestAt = 0;

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForFirecrawlSlot(minIntervalMs = FIRECRAWL_MIN_INTERVAL_MS) {
  let release;
  const ticket = new Promise((resolve) => { release = resolve; });
  const previous = firecrawlSchedule;
  firecrawlSchedule = previous.then(async () => {
    const waitMs = Math.max(0, nextFirecrawlRequestAt - Date.now());
    if (waitMs) await delay(waitMs);
    nextFirecrawlRequestAt = Date.now() + minIntervalMs;
    release();
  }, release);
  await ticket;
}

export async function runLimited(tasks, limit = 5, onTaskComplete) {
  const results = [];
  let completed = 0;
  for (let index = 0; index < tasks.length; index += limit) {
    const batch = tasks.slice(index, index + limit);
    results.push(...await Promise.all(batch.map(async (task) => {
      const result = await task();
      onTaskComplete?.(++completed, tasks.length);
      return result;
    })));
  }
  return results;
}

export async function scrapeMarkdown(url, {
  outputDir,
  name,
  formats = ["markdown"],
  waitFor = 7000,
  timeout = 45000,
  maxAttempts = 4,
  minIntervalMs = FIRECRAWL_MIN_INTERVAL_MS,
} = {}) {
  await mkdir(outputDir, { recursive: true });
  const outputPath = join(outputDir, `${name}.json`);

  if (process.env.FIRECRAWL_API_KEY) {
    let lastBody = null;
    let lastStatus = null;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      await waitForFirecrawlSlot(minIntervalMs);
      const response = await fetch(`${FIRECRAWL_API_URL}/v2/scrape`, {
        method: "POST",
        signal: AbortSignal.timeout(timeout + 5000),
        headers: {
          Authorization: `Bearer ${process.env.FIRECRAWL_API_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ url, formats, waitFor, timeout, maxAge: FRESH_MAX_AGE_MS }),
      });
      const body = await response.json();
      lastBody = body;
      lastStatus = response.status;
      await writeFile(outputPath, JSON.stringify(body, null, 2));
      if (response.ok) {
        return {
          markdown: body.markdown || body.data?.markdown || "",
          html: body.html || body.data?.html || "",
          screenshot: body.screenshot || body.data?.screenshot || null,
          raw: body,
        };
      }

      if (![408, 429].includes(response.status) || attempt === maxAttempts) break;
      const retryAfter = Number(response.headers.get("retry-after"));
      const resetAt = String(body.error || "").match(/resets at (.+)$/)?.[1];
      const resetDelay = resetAt ? new Date(resetAt).getTime() - Date.now() : 0;
      const waitMs = Math.max(
        Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 0,
        Number.isFinite(resetDelay) ? resetDelay : 0,
        response.status === 408 ? 750 * attempt : 1500 * attempt,
      );
      await new Promise((resolve) => setTimeout(resolve, Math.min(waitMs, 65000)));
    }

    throw new Error(`Firecrawl scrape failed for ${name}: ${lastStatus} ${JSON.stringify(lastBody)}`);
  }

  const cliOutputPath = join(outputDir, `${name}.md`);
  await execFileAsync("firecrawl", [
    "scrape",
    url,
    "--format",
    formats.join(","),
    "--wait-for",
    String(waitFor),
    "--timeout",
    String(timeout),
    "--max-age",
    String(FRESH_MAX_AGE_MS),
    "-o",
    cliOutputPath,
  ], {
    cwd: process.cwd(),
    maxBuffer: 30 * 1024 * 1024,
    env: process.env,
  });

  const content = await readFile(cliOutputPath, "utf8");
  if (formats.length === 1 && formats[0] === "markdown") return { markdown: content, screenshot: null, raw: content };
  const parsed = JSON.parse(content);
  return {
    markdown: parsed.markdown || parsed.data?.markdown || "",
    html: parsed.html || parsed.data?.html || "",
    screenshot: parsed.screenshot || parsed.data?.screenshot || null,
    raw: parsed,
  };
}

function unavailableScrapeResult(name, error) {
  return {
    markdown: "",
    html: "",
    screenshot: null,
    raw: null,
    status: "unavailable",
    source_name: name,
    error: error.message,
  };
}

async function optionalScrapeMarkdown(url, options) {
  try {
    return await scrapeMarkdown(url, options);
  } catch (error) {
    await mkdir(options.outputDir, { recursive: true });
    await writeFile(join(options.outputDir, `${options.name}.error.txt`), error.message);
    return unavailableScrapeResult(options.name, error);
  }
}

export function vaultAddressFromUrl(url) {
  const address = String(url || "").match(/\/vault\/(0x[a-fA-F0-9]{40})(?:[/?#]|$)/)?.[1];
  if (!address) throw new Error(`Expected Hypurrscan vault URL, received: ${url}`);
  return address;
}

async function optionalHyperliquidState(readAllPerps, url, name) {
  try {
    const user = hypurrscanWalletFromUrl(url);
    if (!user) throw new Error(`Could not extract a Hyperliquid wallet from ${url}`);
    const state = await readAllPerps(user, { name });
    return { state, status: "available", source_name: name };
  } catch (error) {
    return { state: null, status: "unavailable", source_name: name, error: error.message };
  }
}

function hyperliquidPositionStatus(positions, ...wallets) {
  if (wallets.some(wallet => wallet.status === "unavailable")) return "positions_unavailable";
  return positions.length ? undefined : "no_active_positions";
}

export async function fetchPearTraderApi(url, { outputDir, name } = {}) {
  await mkdir(outputDir, { recursive: true });
  const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
  const body = await response.json();
  await writeFile(join(outputDir, `${name}.json`), JSON.stringify(body, null, 2));
  if (!response.ok) throw new Error(`Pear trader API fetch failed for ${name}: ${response.status} ${JSON.stringify(body)}`);
  return body;
}

async function optionalPearTraderApi(url, { outputDir, name } = {}) {
  try {
    return {
      payload: await fetchPearTraderApi(url, { outputDir, name }),
      status: "available",
      source_name: name,
    };
  } catch (error) {
    return {
      payload: null,
      status: "unavailable",
      source_name: name,
      error: error.message,
    };
  }
}

function withPositionSource(positions, source) {
  return positions.map((position) => ({ ...position, source }));
}

export function hypurrscanOrdersUrl(url) {
  const base = String(url || "").replace(/#.*$/, "");
  return base ? `${base}#orders` : "";
}

function hypurrscanWalletFromUrl(url) {
  return String(url || "").match(/\/(?:address|vault)\/(0x[a-fA-F0-9]{40})(?:[/?#]|$)/)?.[1]?.toLowerCase() || null;
}

function summarizeOpenOrders(orders) {
  const sum = (predicate) => orders
    .filter(predicate)
    .reduce((total, order) => total + (order.value_usd_approx || 0), 0);
  return {
    markets: new Set(orders.map((order) => order.symbol)).size,
    grouped_orders: orders.length,
    reported_orders: orders.reduce((total, order) => total + (order.order_count || 0), 0),
    conditional_value_usd: sum(() => true),
    buy_value_usd: sum((order) => order.side === "BUY" || order.side === "BID"),
    sell_value_usd: sum((order) => order.side === "SELL" || order.side === "ASK"),
  };
}

export function attachOpenOrders(traders, sourceDefinitions, scrapeResults) {
  const byEntity = new Map();
  sourceDefinitions.forEach((source, index) => {
    const result = scrapeResults[index] || { markdown: "", status: "unavailable", error: "No scrape result" };
    const orders = parseHypurrscanOpenOrders(result.markdown).map((order) => ({
      ...order,
      source: source.label,
      source_url: hypurrscanOrdersUrl(source.url),
      wallet_address: hypurrscanWalletFromUrl(source.url),
    }));
    const entries = byEntity.get(source.entity) || [];
    entries.push({ source, result, orders });
    byEntity.set(source.entity, entries);
  });

  return traders.map((trader) => {
    const entries = byEntity.get(trader.name) || [];
    if (!entries.length) {
      return {
        ...trader,
        open_orders: [],
        open_orders_status: "unsupported",
        open_order_summary: summarizeOpenOrders([]),
      };
    }

    const orders = entries.flatMap((entry) => entry.orders);
    const failed = entries.filter((entry) => entry.result.status === "unavailable").length;
    const status = failed === entries.length
      ? "unavailable"
      : failed > 0
        ? "partial"
        : orders.length > 0 ? "available" : "empty";

    return {
      ...trader,
      open_orders: orders,
      open_orders_status: status,
      open_order_summary: summarizeOpenOrders(orders),
    };
  });
}

export async function collectHypurrscanOpenOrders({ outputDir, maxAttempts = 4, onTaskComplete } = {}) {
  if (!outputDir) throw new Error("collectHypurrscanOpenOrders requires outputDir");
  return runLimited(
    marketViewHypurrscanOrderSources.map((source) => () => optionalScrapeMarkdown(
      hypurrscanOrdersUrl(source.url),
      { outputDir, name: `${source.id}-orders`, timeout: 60000, maxAttempts },
    )),
    1,
    onTaskComplete,
  );
}

export async function collectMarketViewInput({
  outputDir = join("runs", "market-view", "live-source-cache"),
  includeOpenOrders = true,
  sourceConcurrency = FIRECRAWL_SOURCE_CONCURRENCY,
  scrapeMaxAttempts = 4,
  onProgress,
} = {}) {
  const cacheDir = join(outputDir, "sources");
  await mkdir(cacheDir, { recursive: true });
  const { listVenues, readAllPerps } = createHyperliquidPerpReader(cacheDir);
  const collectWallet = (url, name) => optionalHyperliquidState(readAllPerps, url, name);
  const scrape = (url, options) => optionalScrapeMarkdown(url, {
    ...options,
    maxAttempts: scrapeMaxAttempts,
  });

  const [
    hansolarLightlens,
    hansolarHypurrscan,
    hansolarLighter,
    kyotoHypurrscan,
    giver,
    vuongMc,
    onchainSorcerer,
    onchainSorcererAlt,
    coinbender,
    cryptoCondom,
    degenDuck,
    tommy,
    tommyAlt,
    bmwball56,
    convexityBtc,
    fhdHypurrscan,
    imBallzyHypurrscan,
    ansem,
    hyperdash,
    moritzpikeVault,
  ] = await runLimited([
    () => scrape(sourceUrls.hansolarLightlens, { outputDir: cacheDir, name: "hansolar-lightlens", timeout: 60000 }),
    () => collectWallet(sourceUrls.hansolarHypurrscan, "hansolar-hypurrscan"),
    () => scrape(sourceUrls.hansolarLighter, { outputDir: cacheDir, name: "hansolar-lighter", formats: ["markdown", "html", "screenshot"] }),
    () => collectWallet(sourceUrls.kyotoHypurrscan, "kyoto-hypurrscan"),
    () => collectWallet(sourceUrls.giver, "giver"),
    () => collectVuongMc({ outputDir: cacheDir, scrape, fetchState: readAllPerps }),
    () => collectWallet(sourceUrls.onchainSorcerer, "onchain-sorcerer"),
    () => collectWallet(sourceUrls.onchainSorcererAlt, "onchain-sorcerer-alt"),
    () => collectWallet(sourceUrls.coinbender, "coinbender"),
    () => collectWallet(sourceUrls.cryptoCondom, "cryptocondom"),
    () => collectWallet(sourceUrls.degenDuck, "degenduck"),
    () => collectWallet(sourceUrls.tommy, "tommy"),
    () => collectWallet(sourceUrls.tommyAlt, "tommy-alt"),
    () => collectWallet(sourceUrls.bmwball56, "bmwball56"),
    () => collectWallet(sourceUrls.convexityBtc, "convexity-btc"),
    () => collectWallet(sourceUrls.fhdHypurrscan, "fhd"),
    () => collectWallet(sourceUrls.imBallzyHypurrscan, "imballzy"),
    () => collectWallet(sourceUrls.ansemHypurrscan, "ansem"),
    () => scrape(sourceUrls.hyperdash, { outputDir: cacheDir, name: "hyperdash", formats: ["markdown", "screenshot"], timeout: 60000 }),
    async () => {
      try {
        return { ...(await collectPearVault(sourceUrls.pearMoritzpikeVault, { outputDir: cacheDir, fetchState: readAllPerps })), status: "available", source_name: "pear-moritzpike-vault" };
      } catch (error) {
        return { pairPositions: [], allocation: null, positionCount: 0, status: "unavailable", source_name: "pear-moritzpike-vault", error: error.message };
      }
    },
  ], sourceConcurrency, onProgress && ((done, total) => onProgress(1 + Math.floor(done / total * (includeOpenOrders ? 53 : 72)), "Scraping source data")));

  const openOrderScrapes = includeOpenOrders
    ? await collectHypurrscanOpenOrders({
      outputDir: cacheDir,
      maxAttempts: scrapeMaxAttempts,
      onTaskComplete: onProgress && ((done, total) => onProgress(54 + Math.floor(done / total * 19), "Scraping open orders")),
    })
    : [];
  const orderSources = includeOpenOrders ? marketViewHypurrscanOrderSources : [];

  const hansolarLightlensPositions = parseLightLensTrader(hansolarLightlens.markdown);
  const hansolarHypurrscanPositions = parseHyperliquidAssetPositions(hansolarHypurrscan.state);
  const hansolarLighterPositions = parseLighterPool(hansolarLighter.markdown, hansolarLighter.html);
  const giverPositions = parseHyperliquidAssetPositions(giver.state);
  const degenDuckPositions = parseHyperliquidAssetPositions(degenDuck.state);
  const bmwball56Positions = parseHyperliquidAssetPositions(bmwball56.state);
  const kyotoHypurrscanPositions = parseHyperliquidAssetPositions(kyotoHypurrscan.state);
  const onchainSorcererPositions = [
    ...withPositionSource(parseHyperliquidAssetPositions(onchainSorcerer.state), "Hyperliquid 0xba4387"),
    ...withPositionSource(parseHyperliquidAssetPositions(onchainSorcererAlt.state), "Hyperliquid 0x1a02b0"),
  ];
  const tommyPositions = [
    ...withPositionSource(parseHyperliquidAssetPositions(tommy.state), "Hyperliquid 0x83b138"),
    ...withPositionSource(parseHyperliquidAssetPositions(tommyAlt.state), "Hyperliquid 0x57B8cF"),
  ];
  const fhdPositions = parseHyperliquidAssetPositions(fhdHypurrscan.state);
  const imBallzyPositions = parseHyperliquidAssetPositions(imBallzyHypurrscan.state);
  const ansemPositions = parseHyperliquidAssetPositions(ansem.state);
  const convexityBtcPositions = withPositionSource(
    parseHyperliquidAssetPositions(convexityBtc.state),
    "Hyperliquid",
  );

  const input = {
    run_label: "Market View Live Scrape",
    generated_at: new Date().toISOString(),
    hyperliquid_perp_venues: await listVenues().catch(() => []),
    freshness: {
      firecrawl_max_age_ms: FRESH_MAX_AGE_MS,
      note: `Live collection requested with Firecrawl maxAge=0. Sources that do not expose rows are marked unavailable instead of filled from stale fixtures. ${includeOpenOrders ? "Hypurrscan open orders included." : "Open-order collection skipped for the bounded web refresh."}`,
    },
    source_errors: [
      hansolarLightlens,
      hansolarHypurrscan,
      hansolarLighter,
      kyotoHypurrscan,
      giver,
      ...vuongMc.position_sources.filter(source => source.status === "unavailable").map(source => ({ status: "unavailable", source_name: `vuong-mc-${source.provider.toLowerCase()}-${source.wallet_address}`, error: source.error })),
      onchainSorcerer,
      onchainSorcererAlt,
      coinbender,
      cryptoCondom,
      degenDuck,
      tommy,
      tommyAlt,
      bmwball56,
      convexityBtc,
      fhdHypurrscan,
      imBallzyHypurrscan,
      ansem,
      hyperdash,
      moritzpikeVault,
      ...openOrderScrapes,
    ]
      .filter((source) => source.status === "unavailable")
      .map((source) => ({ source: source.source_name, error: source.error })),
    traders: attachOpenOrders([
      {
        name: "Hansolar",
        display_name: "Hansolar ⭐",
        source: "LightLens + Hypurrscan + Lighter",
        account_stats: `Live scrape maxAge=0 | LightLens ${hansolarLightlensPositions.length} rows | Hypurrscan ${hansolarHypurrscanPositions.length} rows | Lighter ${hansolarLighterPositions.length} rows`,
        positions: [
          ...withPositionSource(hansolarLightlensPositions, "LightLens"),
          ...withPositionSource(hansolarHypurrscanPositions, "Hypurrscan"),
          ...withPositionSource(hansolarLighterPositions, "Lighter"),
        ],
      },
      {
        name: "Giver",
        display_name: "Giver",
        source: "Hypurrscan Vault",
        account_stats: giver.state ? parseHyperliquidAccountStats(giver.state) : "Live Hyperliquid state unavailable",
        status: hyperliquidPositionStatus(giverPositions, giver),
        positions: giverPositions,
      },
      vuongMc,
      {
        name: "OnchainSorcerer",
        display_name: "OnchainSorcerer 🪄",
        source: "Hypurrscan x2",
        account_stats: "Live scrape maxAge=0 | Wallets 0xba4387ac1a36f648d1044b2f79023d1f42aa8ee3 + 0x1a02b0e7d51cccdeb4b9ebedbca5607872dac5fe",
        status: hyperliquidPositionStatus(onchainSorcererPositions, onchainSorcerer, onchainSorcererAlt),
        positions: onchainSorcererPositions,
      },
      {
        name: "coinbender_lfg",
        display_name: "coinbender_lfg",
        source: "Hypurrscan",
        account_stats: "Live scrape maxAge=0",
        status: coinbender.status === "unavailable" ? "positions_unavailable" : undefined,
        positions: parseHyperliquidAssetPositions(coinbender.state),
      },
      {
        name: "CryptoCondom",
        display_name: "CryptoCondom",
        source: "Hypurrscan",
        account_stats: "Live scrape maxAge=0",
        positions: parseHyperliquidAssetPositions(cryptoCondom.state),
      },
      {
        name: "DegenDuck",
        display_name: "DegenDuck",
        source: "Hypurrscan",
        account_stats: "Live scrape maxAge=0",
        status: hyperliquidPositionStatus(degenDuckPositions, degenDuck),
        positions: degenDuckPositions,
      },
      {
        name: "tommy",
        display_name: "tommy",
        source: "Hypurrscan x2",
        account_stats: "Live scrape maxAge=0 | Wallets 0x83b1385d8126ecf64bfb3b4254d67eb9db753bcc + 0x57B8cFc502f14CC9eF77668D2208f001e1cCB4fC",
        status: hyperliquidPositionStatus(tommyPositions, tommy, tommyAlt),
        positions: tommyPositions,
      },
      {
        name: "bmwball56",
        display_name: "bmwball56",
        source: "Hypurrscan",
        account_stats: "Live scrape maxAge=0",
        status: hyperliquidPositionStatus(bmwball56Positions, bmwball56),
        positions: bmwball56Positions,
      },
      {
        name: "+convexity (BTC)",
        display_name: "+convexity (BTC)",
        source: "Hyperliquid",
        account_stats: convexityBtc.status === "available"
          ? `Live Hyperliquid state | Wallet 0x5661a070eb13c7c55ac3210b2447d4bea426cbf5 | ${convexityBtcPositions.length} active position${convexityBtcPositions.length === 1 ? "" : "s"}`
          : "Live Hyperliquid state unavailable | Wallet 0x5661a070eb13c7c55ac3210b2447d4bea426cbf5",
        status: hyperliquidPositionStatus(convexityBtcPositions, convexityBtc),
        positions: convexityBtcPositions,
      },
      {
        name: "fhd",
        display_name: "0xfhd",
        source: "Hypurrscan",
        account_stats: `Live scrape maxAge=0 | Wallet 0x5cbdb794b3b36df58a7ce6c1a552f117f061103b | ${fhdPositions.length} active position${fhdPositions.length === 1 ? "" : "s"}`,
        status: hyperliquidPositionStatus(fhdPositions, fhdHypurrscan),
        positions: fhdPositions,
      },
      {
        name: "ImBallzy",
        display_name: "ImBallzy",
        source: "Hypurrscan",
        account_stats: `Live scrape maxAge=0 | Wallet 0x39c3492e9171872eac6a99d9c0b6dbae5d4ae959 | ${imBallzyPositions.length} active position${imBallzyPositions.length === 1 ? "" : "s"}`,
        status: hyperliquidPositionStatus(imBallzyPositions, imBallzyHypurrscan),
        positions: imBallzyPositions,
      },
      {
        name: "Ansem",
        display_name: "Ansem",
        source: "Hyperliquid",
        account_stats: `Wallet ${hypurrscanWalletFromUrl(sourceUrls.ansemHypurrscan)}`,
        status: hyperliquidPositionStatus(ansemPositions, ansem),
        positions: ansemPositions,
      },
      {
        name: "moritzpike vault",
        display_name: "moritzpike vault",
        source: "Pear Vault",
        account_stats: moritzpikeVault.status === "available"
          ? `Live Pear vault | ${moritzpikeVault.positionCount} open pair${moritzpikeVault.positionCount === 1 ? "" : "s"}`
          : "Live Pear vault positions unavailable",
        status: moritzpikeVault.status === "available" ? undefined : "positions_unavailable",
        positions: [],
        pair_positions: moritzpikeVault.pairPositions,
        vault_allocation: moritzpikeVault.allocation,
        pair_positions_status: moritzpikeVault.status === "available"
          ? moritzpikeVault.pairPositions.length ? "available" : "empty"
          : "unavailable",
        pair_source_url: sourceUrls.pearMoritzpikeVault,
        pair_profile_url: sourceUrls.pearMoritzpikeVault,
      },
      {
        name: "0xKyoto",
        display_name: "0xKyoto",
        source: "Hypurrscan",
        account_stats: `Live scrape maxAge=0 | Wallet 0x06184a3d663dae6f40420cb536dcab7fe9492475 | ${kyotoHypurrscanPositions.length} active position${kyotoHypurrscanPositions.length === 1 ? "" : "s"}`,
        status: hyperliquidPositionStatus(kyotoHypurrscanPositions, kyotoHypurrscan),
        positions: kyotoHypurrscanPositions,
      },
    ], orderSources, openOrderScrapes),
    hyperdash_cohorts: parseHyperdashCohorts(hyperdash.markdown),
    hyperdash_screenshot_url: hyperdash.screenshot || null,
  };

  await writeFile(join(outputDir, "live-input.json"), JSON.stringify(input, null, 2));
  return input;
}
