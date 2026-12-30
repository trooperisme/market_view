import test from 'node:test';
import assert from 'node:assert/strict';
import { collectVuongMc, parseVuongOptions, VUONG_WALLETS } from '../src/market-view/vuong-mc.js';
import { vuongSummary } from '../public/vuong-mc-model.js';
import { renderReport, renderPositionTable } from '../src/market-view/report.js';
import { formatVuongSection } from '../public/vuong-mc-format.js';
import { withTraderPositionLinks } from '../src/market-view/position-links.js';

function capture(direction = 'down', magnitude = '94.50') {
  const fields = [
    ['symbol', 'Instrument', 'ETH $4,500 Call Dec 25'], ['amount', 'Amount', '+5'],
    ['market_value', 'Value', '$0.00'], ['open_pnl', 'UPnL', `$${magnitude}`],
    ['open_pnl_percent', 'UPnL %', '100.00%'], ['mark_price', 'Mark Price', '$0.00'],
    ['average_cost', 'Avg Cost', '$18.90'],
  ];
  return { html: `<table><thead><tr>${fields.map(([, title]) => `<th>${title}</th>`).join('')}</tr></thead><tbody><tr>${fields.map(([id,, text]) => `<td data-column-id="${id}">${text}${id.startsWith('open_pnl') && direction ? `<svg class="lucide-arrow-${direction}"></svg>` : ''}</td>`).join('')}</tr></tbody></table>` };
}

test('Derive arrow survives parsing and JSON persistence as signed PnL', () => {
  const [loss] = JSON.parse(JSON.stringify(parseVuongOptions(capture('down'))));
  assert.equal(loss.unrealized_pnl_usd, -94.5);
  assert.equal(loss.unrealized_pnl_pct, -100);
  assert.equal(loss.unrealized_pnl, '-$94.50');
  const [profit] = parseVuongOptions(capture('up'));
  assert.equal(profit.unrealized_pnl_usd, 94.5);
  assert.equal(profit.unrealized_pnl_pct, 100);
});

test('unsigned magnitude without arrow/color remains unknown; explicit minus and zero work', () => {
  assert.equal(parseVuongOptions(capture(''))[0].unrealized_pnl_usd, null);
  assert.equal(parseVuongOptions(capture('', '-94.50'))[0].unrealized_pnl_usd, -94.5);
  assert.equal(parseVuongOptions(capture('', '0.00'))[0].unrealized_pnl_usd, 0);
});

test('Derive multi-digit subscript zeros are preserved as tiny values', () => {
  const source = capture();
  source.html = source.html.replace('data-column-id="market_value">$0.00', 'data-column-id="market_value">$0.0₁₇3469');
  const [position] = parseVuongOptions(source);
  assert.ok(position.position_value_usd > 0 && position.position_value_usd < 1e-17);
});

test('same coin on two wallets stays separate and one failed wallet is unavailable', async () => {
  const fetchState = async wallet => ({ assetPositions: [{ position: { coin: 'HYPE', szi: wallet === VUONG_WALLETS[0] ? '2' : '-3', positionValue: '10', entryPx: '5', unrealizedPnl: '-2', returnOnEquity: '-0.2' } }] });
  const trader = await collectVuongMc({ outputDir: '/unused', deriveCapture: capture(), fetchState });
  assert.equal(trader.positions.length, 3);
  assert.notEqual(trader.positions[0].wallet_address, trader.positions[1].wallet_address);
  assert.equal(trader.positions[0].side, 'long');
  assert.equal(trader.positions[1].side, 'short');
  assert.equal(trader.positions[0].unrealized_pnl_pct, -20);
  const partial = await collectVuongMc({ outputDir: '/unused', deriveCapture: capture(), fetchState: async wallet => {
    if (wallet === VUONG_WALLETS[1]) throw new Error('timeout');
    return fetchState(wallet);
  } });
  assert.equal(partial.position_sources[1].status, 'unavailable');
  assert.equal(partial.positions.length, 2);
  assert.equal(vuongSummary(partial).perp, null);
  assert.equal(vuongSummary(partial).total, null);
  assert.equal(vuongSummary(partial).option, -94.5);
  const empty = await collectVuongMc({ outputDir: '/unused', deriveCapture: { markdown: '' }, fetchState: async () => ({ assetPositions: [] }) });
  assert.equal(empty.position_sources[0].status, 'available');
  assert.equal(empty.position_sources[2].status, 'unavailable');
});

test('mixed report separates perp/option, sums signed USD, and keeps other entities intact', async () => {
  const trader = await collectVuongMc({ outputDir: '/unused', deriveCapture: capture(), fetchState: async () => ({assetPositions:[{position:{coin:'HYPE',szi:'2',entryPx:'5',positionValue:'10',unrealizedPnl:'2',returnOnEquity:'0.2'}}]}) });
  assert.equal(vuongSummary(trader).total, -90.5);
  const other = { name: 'other', display_name: 'Other', positions: [{symbol:'BTC',side:'short',position_value_usd:100,size:'1 BTC'}] };
  const input = {traders:[trader,other],hyperdash_cohorts:[]};
  const report = renderReport(input,{});
  const section = report.split('### 1. Vương MC')[1].split('### 2. Other')[0];
  assert.match(section, /Perp · Hyperliquid/);
  assert.match(section, /Option · Derive/);
  assert.match(section, /Total -\$90\.50/);
  assert.match(section, /Position mix: Long 100\.0% · Short 0\.0%/);
  const headers = section.split('\n').filter(line => /^\| (?:Symbol|Instrument) \|/.test(line));
  assert.equal(headers[0], renderPositionTable(other).split('\n')[0]);
  assert.equal(headers[0], '| Symbol | Side | Leverage | Size | Position Value | Entry | Unrealized PnL |');
  assert.equal(headers[1], '| Instrument | Source | Side | Amount | Mkt Val | Mark | Avg Cost | UPnL | UPnL % |');
  assert.doesNotMatch(section, /no active positions/i);
  assert.match(report.split('### 2. Other')[1], /\| BTC \| Short ↓/);
  const enriched = withTraderPositionLinks(input);
  assert.equal(enriched.traders[0].position_links.length, 3);
  assert.deepEqual(enriched.traders[0].position_links.map(link => link.provider), ['Hyperdash','Hyperdash','Derive']);
});

test('saved mixed snapshots adopt standard columns without rewriting snapshot data or other entities', () => {
  const trader = {name:'VuongMC',display_name:'Vương MC',long_pct:100,short_pct:0,position_sources:[{kind:'perp',status:'available',positions:[]},{kind:'option',status:'available',positions:[]}],positions:[]};
  const before = '# Market View\n\n### 1. First\n\nUnchanged first table.\n\n';
  const after = '### 3. Other\n\nUnchanged later table.\n\n## Market positioning summary\n\nKeep analysis.\n';
  const legacy = before + '### 2. Vương MC\n\nPosition mix: 2 perp positions · 3 option positions\n\n| Symbol | Source | Wallet | Side | ROE % |\n|---|---|---|---|---|\n| HYPE | Hyperliquid | wallet | Long | 5 |\n\nNo visible open limit orders in this snapshot.\n\n' + after;
  const input = {traders:[trader]}; const original=JSON.stringify(input);
  const formatted = formatVuongSection(legacy,input);
  assert.ok(formatted.startsWith(before));
  assert.ok(formatted.endsWith(after));
  assert.doesNotMatch(formatted,/\| Wallet \||ROE %/);
  assert.match(formatted,/No visible open limit orders in this snapshot\./);
  assert.equal(formatVuongSection(formatted,input),formatted);
  assert.equal(JSON.stringify(input),original);
  assert.equal(formatVuongSection(legacy,{traders:[{name:'other'}]}),legacy);
});

test('missing PnL content stays unknown even when its cell has a loss color', () => {
  const source=capture(); source.html=source.html.replace('$94.50', '—');
  assert.equal(parseVuongOptions(source)[0].unrealized_pnl_usd, null);
});

test('Derive confirms zero only for the expected wallet positions page with an explicit empty state', async () => {
  const url = 'https://app.derive.xyz/wallet/' + VUONG_WALLETS[0] + '?tab=positions';
  const empty = {
    raw: { data: { metadata: { url, statusCode: 200 } } },
    markdown: '# Wallet Lookup\n\nNo open positions\n',
    html: '<div data-slot="empty-description" class="text-xs [&amp;>a]:underline">No open positions</div>',
  };
  const read = async deriveCapture => (await collectVuongMc({
    deriveCapture, fetchState: async () => ({ assetPositions: [] }),
  })).position_sources[2];
  const confirmed = await read(empty);
  assert.equal(confirmed.status, 'available');
  assert.deepEqual(confirmed.positions, []);
  for (const change of [
    { html: '' }, { markdown: 'Loading...' }, { status: 'unavailable' },
    { raw: { data: { metadata: { url, statusCode: 503 } } } },
    { raw: { data: { metadata: { url: url.replace('positions', 'history'), statusCode: 200 } } } },
    { html: empty.html + '<table><tr><td>Unsupported instrument</td></tr></table>' },
  ]) assert.equal((await read({ ...empty, ...change })).status, 'unavailable');
});
