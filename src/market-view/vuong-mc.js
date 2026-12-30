import { parseDeriveOptionPositions, parseHyperliquidAssetPositions, stripHtml } from './parsers.js';
import { sourceUrls } from '../config.js';
import { createHyperliquidPerpReader } from './hyperliquid.js';

export const VUONG_WALLETS = [
  '0xe575ff507bbde43aa48315312365253304dfbe63',
  '0xdac65d9157fa73a5f6ccabb69528930dabd1454b',
];

// Derive renders PnL magnitude as text; its sign lives in the HTML arrow/color.
// Require sign evidence rather than guessing a profit from unsigned markdown.
export function parseVuongOptions({ html = '', markdown = '' }) {
  const cellText = cell => stripHtml(cell).replace(/0\.0([₀₁₂₃₄₅₆₇₈₉]+)(\d+)/g, (_, digits, suffix) => {
    const count = Number([...digits].map(digit => '₀₁₂₃₄₅₆₇₈₉'.indexOf(digit)).join(''));
    return count <= 100 ? `0.${'0'.repeat(count)}${suffix}` : 'unavailable';
  });
  const rows = [...html.matchAll(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi)]
    .map(match => [...match[0].matchAll(/<t[dh]\b[^>]*>[\s\S]*?<\/t[dh]>/gi)].map(cell => cell[0]));
  const header = rows.find(row => row.some(cell => stripHtml(cell) === 'Instrument'));
  const data = rows.filter(row => /\b(?:Call|Put)\b/.test(stripHtml(row[0])));
  if (header && data.length) {
    markdown = [header.map(cellText), header.map(() => '---'), ...data.map(row => row.map(cellText))]
      .map(row => `| ${row.join(' | ')} |`).join('\n');
  }
  return parseDeriveOptionPositions(markdown).map(position => {
    const row = data.find(row => stripHtml(row[0]) === position.instrument);
    const signOf = (column, index) => {
      const cell = row?.find(cell => new RegExp(`data-column-id=["']${column}["']`).test(cell)) || row?.[index];
      const text = cell ? stripHtml(cell) : '';
      if (!/\d/.test(text)) return null;
      if (/arrow-down|text-red-\d+/.test(cell || '') || /[-−↓◢]/.test(text)) return -1;
      if (/arrow-up|text-green-\d+/.test(cell || '') || /[+↑◥]/.test(text)) return 1;
      if (/\d/.test(text) && Number(text.replace(/[$,%\s]/g, '')) === 0) return 0;
      return null;
    };
    const pnlIndex = header?.findIndex(cell => stripHtml(cell) === 'UPnL');
    const pctIndex = header?.findIndex(cell => stripHtml(cell) === 'UPnL %');
    const sign = signOf('open_pnl', pnlIndex);
    const percentSign = signOf('open_pnl_percent', pctIndex);
    return {
      ...position, source: 'Derive', wallet_address: VUONG_WALLETS[0],
      unrealized_pnl_usd: sign === null ? null : sign * Math.abs(position.unrealized_pnl_usd),
      unrealized_pnl_pct: percentSign === null ? null : percentSign * Math.abs(position.unrealized_pnl_pct),
      unrealized_pnl: sign === null ? '' : `${sign < 0 ? '-' : sign > 0 ? '+' : ''}$${Math.abs(position.unrealized_pnl_usd).toFixed(2)}`,
      pnl_basis: sign === null ? 'unknown' : 'source_html',
    };
  });
}

function confirmsEmptyDerivePositions({ raw, html = '', markdown = '', status }) {
  const metadata = raw?.data?.metadata ?? raw?.metadata;
  // Derive uses > inside quoted CSS selectors on the empty-state element.
  return status !== 'unavailable'
    && metadata?.statusCode === 200
    && metadata.url === sourceUrls.vuongMcDerive
    && /data-slot=["']empty-description["'](?:[^"<>']|"[^"]*"|'[^']*')*>\s*No open positions\s*<\//i.test(html)
    && /^No open positions\s*$/im.test(markdown)
    && !/<tr\b/i.test(html) && !markdown.includes('|');
}

export async function collectVuongMc({ outputDir, deriveCapture, fetchState = createHyperliquidPerpReader(outputDir).readAllPerps, scrape }) {
  if (!scrape && !deriveCapture) scrape = (await import('./collectors.js')).scrapeMarkdown;
  const sources = await Promise.all([
    ...VUONG_WALLETS.map(async (wallet, index) => {
      const base = { provider: 'Hyperliquid', wallet_address: wallet, kind: 'perp' };
      try {
        const state = await fetchState(wallet, { name: `hl-${index + 1}` });
        if (!Array.isArray(state?.assetPositions)) throw new Error('Missing assetPositions in source response');
        const finite = value => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value)) ? Number(value) : null;
        const positions = parseHyperliquidAssetPositions(state).map((position, i) => ({
          ...position, instrument_type: 'perp', source: `Hyperliquid ${wallet}`, wallet_address: wallet,
          unrealized_pnl_usd: finite(state.assetPositions[i].position.unrealizedPnl),
          unrealized_pnl_pct: finite(state.assetPositions[i].position.returnOnEquity) === null ? null : Number(state.assetPositions[i].position.returnOnEquity) * 100,
          pnl_basis: 'source_api_roe',
        }));
        return { ...base, status: 'available', collected_at: new Date().toISOString(), positions };
      } catch (error) { return { ...base, status: 'unavailable', attempted_at: new Date().toISOString(), error: error.message, positions: [] }; }
    }),
    (async () => {
      const base = { provider: 'Derive', wallet_address: VUONG_WALLETS[0], kind: 'option' };
      try {
        const capture = deriveCapture || await scrape(sourceUrls.vuongMcDerive, { outputDir, name: 'derive', formats: ['markdown', 'html'], waitFor: 10000, timeout: 60000, maxAttempts: 2 });
        const positions = parseVuongOptions(capture);
        if (!positions.length && !confirmsEmptyDerivePositions(capture)) {
          throw new Error('Derive returned neither option rows nor a verified empty positions page');
        }
        return { ...base, status: 'available', collected_at: capture.collected_at || new Date().toISOString(), positions };
      } catch (error) { return { ...base, status: 'unavailable', attempted_at: new Date().toISOString(), error: error.message, positions: [] }; }
    })(),
  ]);
  return { name: 'VuongMC', display_name: 'Vương MC', source: 'Hyperliquid + Derive', account_stats: `${sources.filter(s => s.kind === 'perp').flatMap(s => s.positions).length} perp positions · ${sources.filter(s => s.kind === 'option').flatMap(s => s.positions).length} option positions`, position_sources: sources, positions: sources.flatMap(source => source.positions) };
}
