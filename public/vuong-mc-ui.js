export function colorVuongPnl(table) {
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
