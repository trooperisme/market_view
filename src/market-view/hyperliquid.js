import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { HYPERLIQUID_INFO_URL } from "../config.js";

const VENUE_CONCURRENCY = 4;

async function fetchInfo(payload, label) {
  for (let attempt = 1; ; attempt += 1) {
    let response;
    try {
      response = await fetch(HYPERLIQUID_INFO_URL, {
        method: "POST",
        signal: AbortSignal.timeout(12000),
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
    } catch (error) {
      if (attempt >= 2) throw new Error(`${label}: ${error.message}`, { cause: error });
      await delay(650);
      continue;
    }

    if (response.ok) return response.json();
    const { status } = response;
    await response.body?.cancel();
    if (attempt >= 2 || (status < 500 && status !== 408 && status !== 429)) {
      throw new Error(`${label}: HTTP ${status}`);
    }
    await delay(650);
  }
}

export function createHyperliquidPerpReader(outputDir) {
  let venueList;

  async function discoverVenues() {
    const data = await fetchInfo({ type: "perpDexs" }, "Hyperliquid perp venue lookup");
    if (!Array.isArray(data) || data[0] !== null) throw new Error("Invalid Hyperliquid perp venue list");
    const builders = data.slice(1).map((dex) => dex?.name);
    if (builders.some((name) => typeof name !== "string" || !/^[a-z0-9_-]+$/i.test(name))) {
      throw new Error("Invalid Hyperliquid perp venue name");
    }
    const venues = ["", ...new Set(builders)];
    if (outputDir) {
      await mkdir(outputDir, { recursive: true });
      await writeFile(join(outputDir, "hyperliquid-perp-dexes.json"), JSON.stringify(venues));
    }
    return venues;
  }

  async function readVenue(user, dex, name) {
    const label = `${name}-${dex || "default"}`;
    const state = await fetchInfo({ type: "clearinghouseState", user, ...(dex ? { dex } : {}) }, label);
    if (!Array.isArray(state?.assetPositions)) throw new Error(`${label}: missing assetPositions`);
    const invalidPosition = state.assetPositions.some((item) => {
      const { coin, szi } = item?.position || {};
      return typeof coin !== "string" || !coin.trim() || szi == null ||
        String(szi).trim() === "" || !Number.isFinite(Number(szi));
    });
    if (invalidPosition) {
      throw new Error(`${label}: invalid position row`);
    }
    if (outputDir) await writeFile(join(outputDir, `${label}.json`), JSON.stringify(state, null, 2));
    return state;
  }

  const listVenues = () => (venueList ??= discoverVenues());

  async function readAllPerps(user, { name }) {
    const venues = await listVenues();
    const states = [];
    for (let index = 0; index < venues.length; index += VENUE_CONCURRENCY) {
      const batch = venues.slice(index, index + VENUE_CONCURRENCY);
      const results = await Promise.allSettled(batch.map((dex) => readVenue(user, dex, name)));
      const failure = results.find(({ status }) => status === "rejected");
      if (failure) throw failure.reason;
      states.push(...results.map(({ value }) => value));
    }
    return {
      ...states[0],
      assetPositions: states.flatMap(({ assetPositions }) => assetPositions)
        .filter(({ position }) => Number(position.szi) !== 0),
    };
  }

  return { listVenues, readAllPerps };
}
