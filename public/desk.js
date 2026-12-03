import { computeHyperdashSignal } from "./cohort-signal.js";
import { buildPositionSizeIndex, deltaLabel, numericPositionSize, numericPositionValue, positionKey } from "./position-tools.js";

const get = id => document.getElementById(id);
const set = (id, value) => { get(id).textContent = value; };
const dateFormat = new Intl.DateTimeFormat("en-GB", { month:"short", day:"numeric", hour:"2-digit", minute:"2-digit", timeZone:"Asia/Ho_Chi_Minh" });
const shortDate = new Intl.DateTimeFormat("en-GB", { month:"short", day:"numeric", timeZone:"Asia/Ho_Chi_Minh" });
const usd = new Intl.NumberFormat("en-US", { style:"currency", currency:"USD", notation:"compact", maximumFractionDigits:2 });
let selection = -1;
const snapshotButtons = () => [...document.querySelectorAll("#snapshots [data-snapshot]")];

function node(tag, text = "", css = "") {
  const element = document.createElement(tag);
  element.textContent = text;
  if (css) element.className = css;
  return element;
}

function cohortBar(label, value, prior) {
  const row = node("div", "", "cohort-row");
  const track = node("div", "", "cohort-track");
  if (Number.isFinite(value)) {
    const fill = node("span", "", "cohort-fill " + (value < 0 ? "net-short" : "net-long"));
    fill.style.setProperty("--width", Math.abs(value) / 2 + "%");
    track.append(fill);
  }
  const number = node("strong", Number.isFinite(value) ? (value > 0 ? "+" : "") + value.toFixed(1) + "%" : "—");
  if (Number.isFinite(prior)) {
    const marker = node("span", "", "prior-marker");
    marker.style.left = 50 + prior / 2 + "%";
    track.append(marker);
    number.title = "Prior read: " + prior.toFixed(1) + "% net share";
  }
  row.append(node("span",label),track,number);
  return row;
}

function renderCohorts(data, previous) {
  const signal = snapshot => snapshot?.hyperdash_cohorts?.length ? computeHyperdashSignal(snapshot.hyperdash_cohorts) : null;
  const current = signal(data);
  const prior = signal(previous);
  const direction = current?.direction || "—";
  const profitable = current?.profitable_net_share_pct;
  const lossMaking = current?.loss_making_net_share_pct;
  const side = value => value < 0 ? "net short" : value > 0 ? "net long" : "balanced";
  set("cohort-direction", current ? (direction === "DOWN" ? "↘ " : "↗ ") + direction : "—");
  get("cohort-direction").dataset.direction = direction;
  set("cohort-confidence", current ? current.confidence + " confidence" : "Unavailable");
  set("cohort-narrative", current ? "Profitable cohorts " + side(profitable) + ". Loss-making cohorts " + side(lossMaking) + "." : "No cohort positioning in this read.");
  get("cohort-bars").replaceChildren(cohortBar("Profitable",profitable,prior?.profitable_net_share_pct),cohortBar("Loss-making",lossMaking,prior?.loss_making_net_share_pct));
  const heading = [...document.querySelectorAll("#report h2")].find(el => el.textContent === "Hyperdash cohort positioning");
  if (heading) heading.id = "cohort-detail";
}

function jumpToTrader(name) {
  const heading = [...document.querySelectorAll("#report h3")].find(el => el.textContent.replace(/^\d+\.\s*/, "") === name);
  if (!heading) return;
  const headingRow = heading.closest(".trader-heading-row") || heading;
  for (let next = headingRow.nextElementSibling; next && !next.matches("h2, h3, .trader-heading-row"); next = next.nextElementSibling) {
    if (next.matches("details.position-details")) { next.open = true; break; }
  }
  heading.tabIndex = -1;
  heading.focus({preventScroll:true});
  heading.scrollIntoView({block:"start"});
}

function renderTape(data, comparison) {
  const tape = get("position-tape");
  const previous = comparison?.normalized;
  set("comparison-caption", comparison?.createdAt ? "vs " + shortDate.format(new Date(comparison.createdAt)) : "No prior read");
  const previousSizes = buildPositionSizeIndex(previous);
  const rows = [];
  for (const trader of data?.traders || []) {
    if (trader.status === "positions_unavailable") continue;
    for (const position of trader.positions || []) {
      if (position.instrument_type === "option") continue;
      const priorSize = previousSizes.get(positionKey(trader, position));
      const currentSize = numericPositionSize(position.size);
      if (!(priorSize > 0) || currentSize === null) continue;
      const delta = deltaLabel(position.size, priorSize);
      const magnitude = Math.abs(Number.parseFloat(delta));
      if (!(magnitude >= 0.1)) continue;
      const value = numericPositionValue(position.position_value_usd);
      rows.push({ trader, position, priorSize, currentSize: Math.abs(currentSize), delta, magnitude, value });
    }
  }
  rows.sort((a, b) => b.magnitude - a.magnitude || b.value - a.value);
  if (!rows.length) {
    tape.replaceChildren(node("p", previous ? "No matched position-size changes in this comparison." : "No earlier read is loaded for this date.", "tape-empty"));
    return;
  }
  const quantity = new Intl.NumberFormat("en-US", { maximumFractionDigits: 10 });
  tape.replaceChildren(...rows.slice(0, 3).map(({ trader, position, priorSize, currentSize, delta, value }, index) => {
    const name = trader.display_name || trader.name;
    const side = String(position.side).toLowerCase();
    const row = node("button", "", "tape-change");
    row.type = "button";
    row.style.setProperty("--delay", index * 65 + "ms");
    row.addEventListener("click", () => jumpToTrader(name));
    const symbol = node("strong", position.symbol, "tape-symbol");
    const tag = node("span", side === "long" ? "↑ LONG" : side === "short" ? "↓ SHORT" : side, "trade-side side-" + side);
    const label = node("span", name + " ↘", "tape-trader");
    const identity = node("span", "", "tape-identity");
    identity.append(symbol, tag, label);
    const move = node("span", "", "tape-move");
    const values = node("span", quantity.format(priorSize) + " → " + quantity.format(currentSize), "tape-quantity");
    if (value > 0) values.title = usd.format(value) + " current notional";
    move.append(node("strong", delta, delta.startsWith("-") ? "size-cut" : "size-add"), values);
    row.append(identity, move);
    return row;
  }));
}

const pnlHeaders = new Set(["unrealized pnl", "unrealized pnl %", "upnl", "upnl %"]);
function pnlDirection(raw) {
  let value = raw.trim().replace(/\s*·\s*(?:profit|loss)$/i, "").replace(/\u2212/g, "-").replace(/\s/g, "");
  const accounting = /^\(.*\)$/.test(value);
  if (accounting) value = value.slice(1,-1);
  if (!/^(?:[+-]?\$?|\$[+-])(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?%?$/.test(value)) return "unknown";
  const amount = Number(value.replace(/[$%,]/g, ""));
  if (amount === 0) return "flat";
  return accounting || amount < 0 ? "loss" : "profit";
}

function highlightPositionDetails(report) {
  for (const table of report.querySelectorAll("table")) {
    const headers = [...table.querySelectorAll("thead th")].map((cell) => cell.textContent.trim().toLowerCase());
    const sideColumn = headers.indexOf("side");
    const pnlColumns = headers.flatMap((header, index) => pnlHeaders.has(header) ? [index] : []);
    if (!pnlColumns.length && !table.classList.contains("position-table")) continue;
    table.classList.add("trade-detail-table");
    for (const row of table.querySelectorAll("tbody tr")) {
      const sideCell = row.cells[sideColumn];
      const side = sideCell?.textContent.trim().match(/^(long|short)(?:\s*[↑↓↗↘])?$/i)?.[1].toLowerCase();
      if (side) sideCell.replaceChildren(node("span", sideCell.textContent.trim(), "trade-side side-" + side));
      for (const index of pnlColumns) {
        const cell = row.cells[index];
        if (!cell) continue;
        const direction = pnlDirection(cell.textContent);
        cell.classList.add("trade-pnl", "pnl-" + direction);
        if (direction === "profit" || direction === "loss") cell.title = direction === "profit" ? "Unrealized profit" : "Unrealized loss";
      }
    }
  }
}

export function renderPositioningDesk(data, prior, id) {
  if (!get("cohort-desk")) return;
  highlightPositionDetails(get("report"));
  renderCohorts(data,prior?.normalized);
  renderTape(data,prior);
  const buttons = snapshotButtons();
  selection = buttons.findIndex(button => button.dataset.snapshot === id);
  for (const [index, button] of buttons.entries()) {
    if (index === selection) button.setAttribute("aria-current","true");
    else button.removeAttribute("aria-current");
  }
  const selected = buttons[selection];
  const capture = data?.generated_at;
  set("read-timestamp",capture && Number.isFinite(Date.parse(capture)) ? "Captured " + dateFormat.format(new Date(capture)) + " ICT" : selected?.querySelector("span")?.textContent || "");
  set("read-quality",data?.source_errors?.length ? "PARTIAL READ" : "SAVED READ");
  get("older-read").disabled = selection < 0 || selection === buttons.length - 1;
  get("newer-read").disabled = selection < 1;
}

if (get("cohort-desk")) {
  get("older-read").addEventListener("click",() => snapshotButtons()[selection + 1]?.click());
  get("newer-read").addEventListener("click",() => snapshotButtons()[selection - 1]?.click());
  get("snapshots").addEventListener("keydown",event => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    const buttons = snapshotButtons();
    const index = buttons.indexOf(event.target);
    const next = buttons[index + (event.key === "ArrowRight" ? 1 : -1)];
    if (index < 0 || !next) return;
    event.preventDefault();
    next.focus();
    next.click();
  });
}
