export async function requestMarketScan(onProgress) {
  const response = await fetch("/api/market-view/run", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/x-ndjson, application/json",
    },
    body: "{}",
  });

  if (!response.ok || !response.headers.get("Content-Type")?.includes("application/x-ndjson")) {
    const payload = await response.json().catch(() => null);
    if (!response.ok || !payload) throw new Error(payload?.error || "Market scan could not start.");
    return payload;
  }

  function readEvent(line) {
    if (!line.trim()) return;
    const event = JSON.parse(line);
    if (event.type === "error") throw new Error(event.message || "Market scan failed.");
    if (event.type === "progress") onProgress(event.percent, event.message);
    if (event.type === "result") return event.result;
  }

  const reader = response.body?.getReader();
  if (reader) {
    const decoder = new TextDecoder();
    let pending = "";
    try {
      while (true) {
        const { done, value } = await reader.read();
        const lines = (pending + decoder.decode(value, { stream: !done })).split("\n");
        pending = lines.pop();
        for (const line of lines) {
          const result = readEvent(line);
          if (result) return result;
        }
        if (done) break;
      }
      const result = readEvent(pending);
      if (result) return result;
    } finally {
      void reader.cancel().catch(() => {});
      reader.releaseLock();
    }
  }
  throw new Error("The scan connection closed before a result arrived.");
}

export function createScanLoader(button) {
  const dialog = document.getElementById("scan-loader");
  const dismiss = document.getElementById("scan-dismiss");
  const title = document.getElementById("scan-title");
  const caption = document.getElementById("scan-caption-text");
  const elapsed = document.getElementById("scan-elapsed");
  const meter = document.getElementById("scan-progress");
  const number = document.getElementById("scan-percent");
  const wave = document.getElementById("scan-wave");
  const footer = document.getElementById("scan-footer");
  const viewRead = document.getElementById("scan-return");
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  const candles = Array.from({ length: 49 }, (_, index) => {
    const candle = document.createElement("i");
    candle.className = "scan-candle";
    const fraction = index / 48;
    const distance = Math.abs(fraction - 0.65);
    candle.style.setProperty("--x", (4 + fraction * 92) + "%");
    candle.style.setProperty("--hi", (7 + index % 6) + "px");
    candle.style.setProperty("--lo", (7 + (index + 1) % 4) + "px");
    candle.style.setProperty("--o", String(0.61 + 0.39 * Math.max(0, 1 - distance * 2.1)));
    wave.append(candle);
    return candle;
  });

  let state = "idle";
  let percent = 1;
  let frame = 0;
  let clock = 0;
  let lastPaint = 0;
  let started = 0;
  let viewResult = null;

  function repaintWave(seconds) {
    candles.forEach((candle, index) => {
      const phase = index / 48 * Math.PI * 3.7 - 0.35 - seconds * 0.9;
      const slope = Math.cos(phase);
      candle.style.setProperty("--y", (50 - 25 * Math.sin(phase)) + "%");
      candle.style.setProperty("--h", (9 + Math.abs(slope) * 12 + index % 4 * 3) + "px");
      candle.style.color = slope > 0 ? "#99ebbb" : "#ff919e";
    });
  }

  function animate(now) {
    if (!dialog.open || state !== "running" || reducedMotion.matches) return;
    if (now - lastPaint > 32) {
      repaintWave((now - started) / 1000);
      lastPaint = now;
    }
    frame = requestAnimationFrame(animate);
  }

  function show() {
    if (dialog.open) return;
    dialog.showModal();
    if (state === "running" && !reducedMotion.matches) frame = requestAnimationFrame(animate);
  }

  function updateClock() {
    const seconds = Math.floor((performance.now() - started) / 1000);
    const part = (value) => String(value).padStart(2, "0");
    elapsed.textContent = part(Math.floor(seconds / 60)) + ":" + part(seconds % 60);
  }

  function progress(value, message) {
    if (!Number.isFinite(value)) return;
    const next = Math.max(percent, Math.min(99, Math.round(value)));
    if (message && caption.textContent !== message) caption.textContent = message;
    updateProgress(next);
    if (state === "running") button.textContent = "Scan " + next + "% ↗";
  }

  function updateProgress(value) {
    percent = value;
    meter.setAttribute("aria-valuenow", String(value));
    meter.style.setProperty("--scan-progress", value + "%");
    number.textContent = value + "%";
  }

  function start() {
    state = "running";
    started = performance.now();
    lastPaint = 0;
    viewResult = null;
    title.firstChild.textContent = "Scanning market data";
    dismiss.textContent = "Minimize −";
    footer.hidden = true;
    updateProgress(1);
    progress(1, "Starting market scan");
    updateClock();
    repaintWave(0);
    show();
    clock = setInterval(updateClock, 1000);
  }

  function complete(message, openResult) {
    state = "complete";
    clearInterval(clock);
    cancelAnimationFrame(frame);
    updateClock();
    updateProgress(100);
    title.firstChild.textContent = "Scan complete";
    caption.textContent = message;
    dismiss.textContent = "Close ×";
    button.textContent = "Scan ready ↗";
    viewResult = openResult;
    footer.hidden = !openResult;
  }

  function fail(message) {
    state = "failed";
    clearInterval(clock);
    cancelAnimationFrame(frame);
    updateClock();
    title.firstChild.textContent = "Scan interrupted";
    caption.textContent = message;
    dismiss.textContent = "Close ×";
    button.textContent = "Scan status ↗";
  }

  dismiss.addEventListener("click", () => dialog.close());
  viewRead.addEventListener("click", () => {
    const open = viewResult;
    dialog.close();
    open?.();
  });
  dialog.addEventListener("close", () => {
    cancelAnimationFrame(frame);
    if (state !== "running") {
      state = "idle";
      button.textContent = "New scan ↗";
    }
  });
  reducedMotion.addEventListener("change", () => {
    cancelAnimationFrame(frame);
    if (reducedMotion.matches) repaintWave(0);
    else if (dialog.open && state === "running") frame = requestAnimationFrame(animate);
  });

  return { start, show, progress, complete, fail, active: () => state !== "idle" };
}
