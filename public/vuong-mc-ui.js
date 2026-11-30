import { knownNumber, signedPnl, vuongSummary } from './vuong-mc-model.js';

function pnlNode(value, label) {
  const node = document.createElement('strong');
  node.className = knownNumber(value) ? Number(value) < 0 ? 'pear-loss' : Number(value) > 0 ? 'pear-profit' : '' : 'delta-new';
  node.textContent = `${label} ${signedPnl(value)}${knownNumber(value) ? value < 0 ? ' · Loss' : value > 0 ? ' · Profit' : '' : ''}`;
  return node;
}

export function createVuongSummary(trader) {
  const summary = vuongSummary(trader);
  const visual = document.createElement('div');
  visual.className = 'trader-position-mix';
  const header = document.createElement('div');
  header.className = 'trader-position-mix-header';
  const count = document.createElement('span');
  count.textContent = `${summary.perpCount} perp · ${summary.optionCount} option${summary.total === null ? ' · Incomplete data' : ''}`;
  header.append(count, pnlNode(summary.total, 'Total UPnL'));
  const breakdown = document.createElement('div');
  breakdown.className = 'trader-position-mix-header';
  breakdown.append(pnlNode(summary.perp, 'Perp'), pnlNode(summary.option, 'Option'));
  visual.append(header, breakdown);
  return visual;
}

export function colorVuongPnl(table) {
  table.classList.add('vuong-position-table');
  const headers = [...table.querySelectorAll('thead th')].map(cell => cell.textContent.trim());
  const pnlColumns = headers.flatMap((header, index) => ['UPnL', 'UPnL %', 'Unrealized PnL', 'ROE %'].includes(header) ? [index] : []);
  for (const row of table.querySelectorAll('tbody tr')) {
    for (const index of pnlColumns) {
      const cell = row.cells[index];
      const text = cell.textContent;
      if (!/^[+-]/.test(text)) continue;
      cell.classList.add(text.startsWith('-') ? 'pear-loss' : 'pear-profit');
      if (['UPnL', 'Unrealized PnL'].includes(headers[index])) cell.append(document.createTextNode(text.startsWith('-') ? ' · Loss' : ' · Profit'));
    }
  }
}
