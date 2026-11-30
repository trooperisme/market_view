import { money, sideLabel } from './format.js';
import { shortWallet, signedPnl, vuongSummary } from '../../public/vuong-mc-model.js';

const price = value => {
  if (!value) return '—';
  const number = Number(String(value).replace(/[$,]/g, ''));
  return Number.isFinite(number) ? number > 0 && number < 0.005 ? '<$0.01' : money(number) : value;
};
const valueText = value => value > 0 && value < 0.005 ? '<$0.01' : money(value);

export function renderVuongSummary(trader) {
  const summary = vuongSummary(trader);
  return `Position mix: ${summary.perpCount} perp positions · ${summary.optionCount} option positions · Unrealized PnL: Perp ${signedPnl(summary.perp)} · Option ${signedPnl(summary.option)} · Total ${signedPnl(summary.total)}${summary.total === null ? ' · Incomplete data' : ''}`;
}

export function renderVuongPositionTables(trader) {
  const lines = [];
  for (const [kind, label] of [['perp', 'Perp · Hyperliquid'], ['option', 'Option · Derive']]) {
    lines.push(`**${label}**`, '');
    const sources = trader.position_sources.filter(source => source.kind === kind);
    for (const source of sources) {
      const time = source.collected_at || source.attempted_at;
      lines.push(`${source.provider} ${shortWallet(source.wallet_address)} · ${source.status === 'available' ? `${source.positions.length} position${source.positions.length === 1 ? '' : 's'} · Updated` : 'Unavailable · Attempted'} ${time ? new Date(time).toLocaleString('en-GB', { timeZone: 'Asia/Ho_Chi_Minh', hour12: false }) + ' GMT+7' : '—'}`, '');
    }
    const positions = trader.positions.filter(position => position.instrument_type === kind)
      .sort((a, b) => b.position_value_usd - a.position_value_usd);
    if (!positions.length) {
      lines.push(sources.every(source => source.status === 'available') ? 'No active positions on this source.' : 'Current positions could not be confirmed.', '');
      continue;
    }
    const option = kind === 'option';
    lines.push(option
      ? '| Instrument | Source | Wallet | Side | Amount | Mkt Val | Mark | Avg Cost | UPnL | UPnL % |'
      : '| Symbol | Source | Wallet | Side | Leverage | Size | Position Value | Entry | Mark | Liquidation | Unrealized PnL | ROE % |');
    lines.push(option ? '|---|---|---|---|---:|---:|---:|---:|---:|---:|' : '|---|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|');
    for (const p of positions) {
      const common = [p.instrument || p.symbol, option ? 'Derive' : 'Hyperliquid', shortWallet(p.wallet_address), sideLabel(p.side)];
      const fields = option ? [p.size, valueText(p.position_value_usd), price(p.mark), price(p.avg_cost)] : [p.leverage || '—', p.size, valueText(p.position_value_usd), price(p.entry), price(p.mark), price(p.liquidation)];
      lines.push(`| ${[...common, ...fields, signedPnl(p.unrealized_pnl_usd), signedPnl(p.unrealized_pnl_pct, true)].join(' | ')} |`);
    }
    lines.push('');
  }
  lines.push('UPnL is for open positions only. Perp % uses Hyperliquid ROE; option % uses Derive. Percentages are not added.');
  return lines.join('\n');
}
