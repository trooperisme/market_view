let cleanUpBreadthChart = () => {};

function drawBreadthChart(data) {
  cleanUpBreadthChart();
  const chart = document.getElementById("health-chart");
  const W = Math.max(200, chart.clientWidth || 1120), H = W < 600 ? 236 : 268;
  const L = 38, R = 18, T = 30, B = 34, plotW = W - L - R, n = data.down.length;
  const x = i => L + i / (n - 1) * plotW;
  const y = value => T + (100 - value) / 100 * (H - T - B);
  const hold = data.down.map((value, i) => 100 - value - data.up[i]);
  const series = [
    { key: "up", label: "UP", values: data.up, color: "#8bd35b" },
    { key: "down", label: "DOWN", values: data.down, color: "#f34e54" },
    { key: "hold", label: "HODL", values: hold, color: "#6486f5" },
  ];
  series.forEach(s => { document.getElementById(`health-${s.key}`).textContent = `${s.values.at(-1).toFixed(1)}%`; });
  const line = values => values.map((value, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(value).toFixed(1)}`).join(" ");
  const grid = [0, 25, 50, 75, 100].map(value => `<line class="breadth-grid" x1="${L}" y1="${y(value)}" x2="${W - R}" y2="${y(value)}"/><text class="breadth-axis" x="${L - 9}" y="${y(value) + 4}" text-anchor="end">${value}%</text>`).join("");
  const threshold = `<line class="breadth-threshold" x1="${L}" y1="${y(60)}" x2="${W - R}" y2="${y(60)}"/><line class="breadth-threshold" x1="${W - R - 112}" y1="10" x2="${W - R - 96}" y2="10"/><text class="breadth-threshold-label" x="${W - R}" y="14" text-anchor="end">60% extreme</text>`;
  const datePoints = W < 600 ? [0, Math.floor((n - 1) / 2), n - 1] : [0, Math.floor((n - 1) / 4), Math.floor((n - 1) / 2), Math.floor((n - 1) * .75), n - 1];
  const dateLabels = datePoints.map((i, point) => `<text class="breadth-axis" x="${x(i)}" y="${H - 8}" text-anchor="${point === 0 ? "start" : point === datePoints.length - 1 ? "end" : "middle"}">${data.dates[i]}</text>`).join("");
  const peakIndex = data.down.indexOf(Math.max(...data.down));
  chart.innerHTML = `<svg viewBox="0 0 ${W} ${H}" tabindex="0" role="slider" aria-label="Explore daily market breadth" aria-describedby="health-chart-help" aria-valuemin="0" aria-valuemax="${n - 1}" aria-valuenow="${n - 1}">
    <title>Market breadth and 60 percent extreme threshold</title>
    ${grid}${threshold}
    ${series.map(s => `<path d="${line(s.values)}" fill="none" stroke="${s.color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`).join("")}
    <circle class="breadth-peak" cx="${x(peakIndex)}" cy="${y(data.down[peakIndex])}" r="3.5"><title>DOWN peak: ${data.down[peakIndex]}% on ${data.dates[peakIndex]}</title></circle>
    <g class="breadth-crosshair" visibility="hidden" aria-hidden="true"><line y1="${T}" y2="${H - B}"/>${series.map(s => `<circle data-series="${s.key}" r="4" fill="${s.color}"/>`).join("")}</g>
    ${dateLabels}
  </svg>
  <div class="breadth-tooltip" hidden aria-hidden="true">
    <div class="breadth-tooltip__heading"><strong></strong><span hidden>DOWN peak</span></div>
    ${series.map(s => `<div class="breadth-tooltip__row"><span><i class="${s.key}"></i>${s.label}</span><strong data-series="${s.key}"></strong></div>`).join("")}
  </div>`;
  const svg = chart.querySelector("svg"), crosshair = chart.querySelector(".breadth-crosshair");
  const tooltip = chart.querySelector(".breadth-tooltip");
  let selected = n - 1;
  const valueText = i => `${data.dates[i]}: ${series.map(s => `${s.label} ${s.values[i].toFixed(1)} percent`).join(", ")}${i === peakIndex ? ", DOWN peak" : ""}`;
  svg.setAttribute("aria-valuetext", valueText(selected));
  function inspect(index) {
    selected = Math.max(0, Math.min(n - 1, index));
    svg.setAttribute("aria-valuenow", selected);
    svg.setAttribute("aria-valuetext", valueText(selected));
    crosshair.setAttribute("visibility", "visible");
    crosshair.querySelector("line").setAttribute("x1", x(selected));
    crosshair.querySelector("line").setAttribute("x2", x(selected));
    series.forEach(s => {
      const dot = crosshair.querySelector(`[data-series="${s.key}"]`);
      dot.setAttribute("cx", x(selected));
      dot.setAttribute("cy", y(s.values[selected]));
      tooltip.querySelector(`[data-series="${s.key}"]`).textContent = `${s.values[selected].toFixed(1)}%`;
    });
    tooltip.querySelector(".breadth-tooltip__heading strong").textContent = data.dates[selected];
    tooltip.querySelector(".breadth-tooltip__heading span").hidden = selected !== peakIndex;
    tooltip.hidden = false;
    // Place it beside the cursor, above the lines, and keep it inside the chart.
    const left = x(selected) > W / 2 ? x(selected) - tooltip.offsetWidth - 14 : x(selected) + 14;
    tooltip.style.left = `${Math.max(4, Math.min(W - tooltip.offsetWidth - 4, left))}px`;
  }
  function dismiss() {
    tooltip.hidden = true;
    crosshair.setAttribute("visibility", "hidden");
  }
  function inspectPointer(event) {
    const bounds = svg.getBoundingClientRect();
    inspect(Math.round(((event.clientX - bounds.left) / bounds.width * W - L) / plotW * (n - 1)));
  }
  svg.addEventListener("pointermove", inspectPointer);
  svg.addEventListener("pointerdown", inspectPointer);
  svg.addEventListener("pointerleave", event => { if (event.pointerType !== "touch") dismiss(); });
  svg.addEventListener("pointercancel", dismiss);
  svg.addEventListener("focus", () => inspect(selected));
  svg.addEventListener("blur", dismiss);
  svg.addEventListener("keydown", event => {
    const index = { ArrowLeft: selected - 1, ArrowRight: selected + 1, Home: 0, End: n - 1 }[event.key];
    if (index !== undefined) { event.preventDefault(); inspect(index); }
    if (event.key === "Escape") dismiss();
  });
  const outside = event => { if (!chart.contains(event.target)) dismiss(); };
  document.addEventListener("pointerdown", outside);
  const observer = new ResizeObserver(() => { if (Math.abs(Math.max(200, chart.clientWidth) - W) > 1) drawBreadthChart(data); });
  observer.observe(chart);
  cleanUpBreadthChart = () => { observer.disconnect(); document.removeEventListener("pointerdown", outside); };
}

function liveBreadth(payload) {
  const health=payload.health?.data, rows=payload.history?.data;
  if (!health?.trends || !Array.isArray(rows)) throw new Error("Incomplete Shumi breadth response");
  const byDay=new Map();
  rows.forEach(row=>{
    const date=new Date(row.date);
    if (!Number.isFinite(date.getTime()) || !["UP","DOWN","HODL"].includes(row.trend)) return;
    const key=date.toISOString().slice(0,10);
    const day=byDay.get(key)||{date,UP:0,DOWN:0,HODL:0};
    day[row.trend]=Number(row.amount)||0;
    byDay.set(key,day);
  });
  const days=[...byDay.values()].sort((a,b)=>a.date-b.date).slice(-30);
  if (days.length<2) throw new Error("Shumi history has fewer than two daily readings");
  const pct=(day,state)=>{const total=day.UP+day.DOWN+day.HODL;return total?+(100*day[state]/total).toFixed(1):0};
  const down=days.map(day=>pct(day,"DOWN")),up=days.map(day=>pct(day,"UP"));
  const latest=down.at(-1), peak=Math.max(...down), peakIndex=down.indexOf(peak);
  const comparison=health.reading?.comparison||{};
  const extreme=latest>=60?"active":peak>=60?"cleared":"none";
  const headline=extreme==="active"?"Downside breadth is at an extreme":extreme==="cleared"?"The downside extreme has cleared":"Breadth is below the extreme threshold";
  const detail=extreme==="active"?`${latest}% of reporting coins are DOWN, above the 60% threshold.`:extreme==="cleared"?`DOWN breadth crossed 60% and peaked at ${peak}% on ${days[peakIndex].date.toLocaleDateString("en-US",{month:"short",day:"numeric",timeZone:"UTC"})}. It has since eased to ${latest}%; the prior extreme remains visible in the chart.`:`DOWN breadth is ${latest}%; the 60% threshold has not been reached in this series.`;
  return {up,down,dates:days.map(day=>day.date.toLocaleDateString("en-US",{month:"short",day:"numeric",timeZone:"UTC"})),changed:[],reporting:health.total,changedCount:comparison.changedCount??0,changedPct:comparison.matchedCoins?`${(100*(comparison.changedCount||0)/comparison.matchedCoins).toFixed(1)}%`:"—",headline,detail,status:extreme==="active"?"DOWN EXTREME · ACTIVE":extreme==="cleared"?"RECENT DOWN EXTREME · CLEARED":"NO CURRENT EXTREME",lastDate:`LATEST · ${days.at(-1).date.toLocaleDateString("en-US",{month:"short",day:"numeric",timeZone:"UTC"}).toUpperCase()}`};
}

function renderBreadth(d) {
  drawBreadthChart(d);
  document.getElementById("health-regime").textContent=d.status;
  document.getElementById("health-message").textContent=d.headline;
  document.getElementById("health-explanation").textContent=d.detail;
  document.getElementById("health-last-date").textContent=d.lastDate;
}
window.marketHealthPromise=fetch("/api/market-trends").then(async response=>{if(!response.ok) throw new Error((await response.json()).error||"Market feed unavailable");return response.json();});
window.marketHealthPromise.then(payload=>{
  renderBreadth(liveBreadth(payload));
  document.querySelector(".market-health__sample").textContent=payload.source?.startsWith("Shumi")?"SHUMI · DAILY":"COINROTATOR · DAILY";
  document.querySelector(".market-health__foot>span").textContent=`${payload.source||"Market data"} · captured ${new Date(payload.capturedAt).toLocaleString()}`;
}).catch(error=>{
  document.querySelector(".market-health__sample").textContent="MARKET DATA UNAVAILABLE";
  document.getElementById("health-regime").textContent="UNAVAILABLE";
  document.getElementById("health-message").textContent="Breadth reading unavailable";
  document.getElementById("health-explanation").textContent="The source could not be checked. Try again later.";
  document.getElementById("health-chart").textContent="No verified breadth history is available.";
  document.getElementById("health-last-date").textContent="Latest unavailable";
  document.querySelector(".market-health__foot>span").textContent="Market source unavailable";
});
