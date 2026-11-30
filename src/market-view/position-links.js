import { marketViewHypurrscanOrderSources, sourceUrls } from "../config.js";

const ADDRESS = /0x[a-fA-F0-9]{40}\b/g;
const addresses = value => [...new Set((String(value || "").match(ADDRESS) || []).map(address => address.toLowerCase()))];
const walletFromUrl = url => addresses(url)[0];

// Enrich the response without changing the saved snapshot or its positions.
export function withTraderPositionLinks(normalized) {
  if (!normalized?.traders) return normalized;
  return { ...normalized, traders: normalized.traders.map(trader => {
    let links = [];
    if (trader.name === "VuongMC" && trader.position_sources) {
      links = trader.position_sources.map(source => ({
        provider: source.provider === "Derive" ? "Derive" : "Hyperdash",
        walletAddress: source.wallet_address,
        url: source.provider === "Derive"
          ? `https://app.derive.xyz/wallet/${source.wallet_address}?tab=positions`
          : `https://hyperdash.com/address/${source.wallet_address}`,
      }));
    } else if (trader.source === "Pear Vault") {
      const url = trader.pair_profile_url || trader.pair_source_url;
      if (/^https:\/\/vaults\.pear\.garden\/0x[a-fA-F0-9]{40}\/?$/.test(url || "")) {
        links.push({ provider: "Pear", url, walletAddress: walletFromUrl(url) });
      }
    } else if (trader.source === "Derive Options") {
      const wallet = addresses(trader.account_stats)[0]
        || (trader.name === "VuongMC" ? walletFromUrl(sourceUrls.vuongMcDerive) : null);
      if (wallet) links.push({ provider: "Derive", url: `https://app.derive.xyz/wallet/${wallet}?tab=positions`, walletAddress: wallet });
    } else {
      const configured = marketViewHypurrscanOrderSources.filter(source => source.entity === trader.name);
      if (configured.length || /Hyperliquid|Hypurrscan|LightLens/.test(trader.source || "")) {
        // Prefer wallet identity preserved in the snapshot, including historical wallets.
        let wallets = addresses(trader.account_stats);
        if (!wallets.length) wallets = [...new Set((trader.open_orders || []).flatMap(order => addresses(order.wallet_address)))];
        // Older snapshots omit wallet metadata for several traders; use their source registry.
        if (!wallets.length) wallets = configured.map(source => walletFromUrl(source.url)).filter(Boolean);
        links = [...new Set(wallets)].map(walletAddress => ({
          provider: "Hyperdash", url: `https://hyperdash.com/address/${walletAddress}`, walletAddress,
        }));
        if (trader.name === "Hansolar" && /Lighter/.test(trader.source || "")) {
          links.push({ provider: "Lighter", url: sourceUrls.hansolarLighter });
        }
      }
    }
    return { ...trader, position_links: links };
  }) };
}
