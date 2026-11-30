export const isVuongMixed = trader => trader?.name === 'VuongMC' && Array.isArray(trader.position_sources);
export const knownNumber = value => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value));
export const shortWallet = value => value ? `${value.slice(0, 8)}…${value.slice(-6)}` : '—';
export function signedPnl(value, percent = false) {
  if (!knownNumber(value)) return 'Unavailable';
  const number = Number(value);
  const amount = Math.abs(number).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${number < 0 ? '-' : number > 0 ? '+' : ''}${percent ? `${amount}%` : `$${amount}`}`;
}
export function vuongSummary(trader) {
  const sources = trader.position_sources || [];
  const positions = trader.positions || [];
  const sum = kind => {
    const group = kind ? sources.filter(source => source.kind === kind) : sources;
    const rows = kind ? positions.filter(position => position.instrument_type === kind) : positions;
    if (!group.length || group.some(source => source.status !== 'available') || rows.some(position => !knownNumber(position.unrealized_pnl_usd))) return null;
    return rows.reduce((total, position) => total + Number(position.unrealized_pnl_usd), 0);
  };
  return { perp: sum('perp'), option: sum('option'), total: sum(), perpCount: positions.filter(p => p.instrument_type === 'perp').length, optionCount: positions.filter(p => p.instrument_type === 'option').length };
}
