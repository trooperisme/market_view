import { isVuongMixed, signedPnl, vuongSummary } from './vuong-mc-model.js';

const money = value => `$${Number(value || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const valueText = value => value > 0 && value < 0.005 ? '<$0.01' : money(value);
const sideLabel = side => side === 'long' ? 'Long ↑' : side === 'short' ? 'Short ↓' : 'Unknown →';

export function renderVuongPositionTables(trader) {
  const lines = [];
  for (const [kind, label] of [['perp', 'Perp · Hyperliquid'], ['option', 'Option · Derive']]) {
    lines.push(`**${label}**`, '');
    const sources = trader.position_sources.filter(source => source.kind === kind);
    const positions = trader.positions.filter(position => position.instrument_type === kind)
      .sort((a, b) => b.position_value_usd - a.position_value_usd);
    if (!positions.length) {
      lines.push(sources.length && sources.every(source => source.status === 'available') ? 'No active positions on this source.' : 'Current positions could not be confirmed.', '');
      continue;
    }
    const option = kind === 'option';
    // Keep the existing option schema and the exact shared perp schema.
    lines.push(option
      ? '| Instrument | Source | Side | Amount | Mkt Val | Mark | Avg Cost | UPnL | UPnL % |'
      : '| Symbol | Side | Leverage | Size | Position Value | Entry | Unrealized PnL |');
    lines.push(option ? '|---|---|---|---:|---:|---:|---:|---:|---:|' : '|---|---|---:|---:|---:|---:|---:|');
    for (const p of positions) {
      const row = option
        ? [p.instrument || p.symbol, 'Derive', sideLabel(p.side), p.size || '—', valueText(p.position_value_usd), p.mark || '—', p.avg_cost || '—', signedPnl(p.unrealized_pnl_usd), signedPnl(p.unrealized_pnl_pct, true)]
        : [p.symbol, sideLabel(p.side), p.leverage || '—', p.size || '—', money(p.position_value_usd), p.entry || '—', signedPnl(p.unrealized_pnl_usd)];
      lines.push(`| ${row.join(' | ')} |`);
    }
    lines.push('');
  }
  const summary = vuongSummary(trader);
  lines.push(`Unrealized PnL: Perp ${signedPnl(summary.perp)} · Option ${signedPnl(summary.option)} · Total ${signedPnl(summary.total)}${summary.total === null ? ' · Incomplete data' : ''}`);
  return lines.join('\n');
}

// Saved reports retain their original bytes. Reformat only this entity from the
// saved normalized positions so existing snapshots also use the current UI.
export function formatVuongSection(markdown, normalized) {
  const trader = normalized?.traders?.find(isVuongMixed);
  if (!trader) return markdown;
  const heading = /^### \d+\. Vương MC\s*$/m.exec(markdown);
  if (!heading) return markdown;
  const bodyStart = heading.index + heading[0].trimEnd().length;
  const rest = markdown.slice(bodyStart);
  const next = /^#{2,3} /m.exec(rest);
  const end = next ? bodyStart + next.index : markdown.length;
  const section = markdown.slice(bodyStart, end);
  const orders = /^(?:Open limit orders|No visible open limit orders)\b/m.exec(section);
  const orderSuffix = orders ? section.slice(orders.index).trim() : '';
  const long = Number(trader.long_pct);
  const short = Number(trader.short_pct);
  const mix = Number.isFinite(long) && Number.isFinite(short) && long + short > 0
    ? `Position mix: Long ${long.toFixed(1)}% · Short ${short.toFixed(1)}%\n\n` : '';
  return markdown.slice(0, bodyStart) + '\n\n' + mix + renderVuongPositionTables(trader) + '\n\n' + (orderSuffix ? orderSuffix + '\n\n' : '') + markdown.slice(end);
}
