import test from "node:test";
import assert from "node:assert/strict";
import { withTraderPositionLinks } from "../src/market-view/position-links.js";

test("snapshot wallet identity overrides current registry and is not mutated", () => {
  const wallet = "0x1111111111111111111111111111111111111111";
  const input = { traders: [{ name: "tommy", source: "Hypurrscan", account_stats: `Wallet ${wallet}` }] };
  const result = withTraderPositionLinks(input);
  assert.equal(result.traders[0].position_links[0].url, `https://hyperdash.com/address/${wallet}`);
  assert.equal(input.traders[0].position_links, undefined);
});

test("registry fallback includes both trader wallets when old metadata is absent", () => {
  const result = withTraderPositionLinks({ traders: [{ name: "OnchainSorcerer", source: "Hypurrscan x2" }] });
  assert.equal(result.traders[0].position_links.length, 2);
  assert.equal(new Set(result.traders[0].position_links.map(l => l.url)).size, 2);
});

test("Derive and Pear links use their own provider and reject an invalid vault URL", () => {
  const wallet = "0x1111111111111111111111111111111111111111";
  const result = withTraderPositionLinks({ traders: [
    { name: "VuongMC", source: "Derive Options", account_stats: `Wallet ${wallet}` },
    { source: "Pear Vault", pair_profile_url: `https://vaults.pear.garden/${wallet}` },
    { source: "Pear Vault", pair_profile_url: "javascript:alert(1)" },
  ] });
  assert.equal(result.traders[0].position_links[0].url, `https://app.derive.xyz/wallet/${wallet}?tab=positions`);
  assert.equal(result.traders[1].position_links[0].provider, "Pear");
  assert.deepEqual(result.traders[2].position_links, []);
});
