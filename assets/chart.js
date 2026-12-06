/*
 * Unit-value chart in the style of the SOXR-10 figure: thin lines, monospace ticks, a drawdown
 * panel underneath. The x axis is real time; values are drawn as steps, because a bot's equity only
 * moves when something happens (a fill, a settlement, a snapshot).
 * Interactions: hover (or touch and slide) for values · drag across to zoom · double-click or pick
 * a range to reset · click a legend entry to hide/show a bot.
 *   const c = PerfChart.create(rootEl);  c.setData(bots)  // bots: [{id, name, history: [[t, uv], ...]}]
 */
(function () {
  const CSS = `
  .pc { position: relative; width: 100%; color: inherit;
        font: 10px/1.3 ui-monospace, "SF Mono", Menlo, Consolas, monospace;
        user-select: none; -webkit-user-select: none; }
  .pc-bar { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 4px 10px; margin: 0 0 4px; }
  .pc-bar button { all: unset; cursor: pointer; padding: 4px 0; }
  .pc-bar button:focus-visible { outline: 1px dashed currentColor; outline-offset: 2px; }
  .pc-ranges button { margin-right: 12px; opacity: .45; }
  .pc-ranges button[aria-pressed="true"] { opacity: 1; text-decoration: underline; text-underline-offset: 2px; }
  .pc-legend button { margin-left: 10px; display: inline-flex; align-items: center; gap: 4px; }
  .pc-legend button[aria-pressed="false"] { opacity: .3; }
  .pc-legend i { display: inline-block; width: 12px; height: 2px; }
  .pc canvas { display: block; width: 100%; aspect-ratio: 400 / 250; cursor: crosshair; touch-action: pan-y; }
  @media (max-width: 640px) { .pc { font-size: 12px; } .pc-bar button { padding: 10px 0; } .pc canvas { aspect-ratio: 4 / 3.4; } }
  `;
  const RANGES = [
    { id: "1D", label: "1 day", span: 86400 },
    { id: "1W", label: "1 week", span: 7 * 86400 },
    { id: "1M", label: "1 month", span: 30 * 86400 },
    { id: "ALL", label: "all", span: Infinity },
  ];
  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const pct = (v) => (v >= 0 ? "+" : "−") + Math.abs(v * 100).toFixed(Math.abs(v) < 0.1 ? 2 : 1) + "%";

  function injectCSS() {
    if (document.getElementById("pc-style")) return;
    const st = document.createElement("style");
    st.id = "pc-style"; st.textContent = CSS;
    document.head.appendChild(st);
  }

  function valueAt(h, t) {            // last value at or before t; null before the first point
    if (!h.length || t < h[0][0]) return null;
    let lo = 0, hi = h.length - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (h[m][0] <= t) lo = m; else hi = m - 1; }
    return h[lo][1];
  }
  function withDrawdown(h) {          // [[t, uv, dd]] with dd from the all-time running peak
    let peak = -Infinity;
    return h.map(([t, v]) => { peak = Math.max(peak, v); return [t, v, v / peak - 1]; });
  }
  function niceTicks(min, max, n) {
    const span = max - min || 1, raw = span / n;
    const mag = Math.pow(10, Math.floor(Math.log10(raw)));
    const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw);
    const t = []; for (let v = Math.ceil(min / step) * step; v <= max + 1e-9; v += step) t.push(+v.toFixed(10));
    return t;
  }
  function timeTicks(t0, t1, px) {   // local-time ticks, roughly one per 70px
    const span = t1 - t0, want = Math.max(2, Math.floor(px / 70)), out = [];
    const H = 3600, D = 86400;
    const label = (d) => d.getHours() === 0 ? `${MONTHS[d.getMonth()]} ${d.getDate()}` : `${String(d.getHours()).padStart(2, "0")}:00`;
    const hourSteps = [1, 2, 3, 6, 12].find((h) => span / (h * H) <= want);
    if (hourSteps) {
      const d = new Date(t0 * 1000); d.setMinutes(0, 0, 0);
      for (; d.getTime() / 1000 <= t1; d.setHours(d.getHours() + 1)) {
        const t = d.getTime() / 1000;
        if (t >= t0 && d.getHours() % hourSteps === 0) out.push({ t, label: label(d) });
      }
      return out;
    }
    const daySteps = [1, 2, 3, 7, 14].find((k) => span / (k * D) <= want);
    if (daySteps) {
      const d = new Date(t0 * 1000); d.setHours(0, 0, 0, 0);
      for (let n = 0; d.getTime() / 1000 <= t1; d.setDate(d.getDate() + 1), n++) {
        const t = d.getTime() / 1000;
        const dayNo = Math.round((t - d.getTimezoneOffset() * -60) / D);
        if (t >= t0 && dayNo % daySteps === 0) out.push({ t, label: `${MONTHS[d.getMonth()]} ${d.getDate()}` });
      }
      return out;
    }
    const d = new Date(t0 * 1000); d.setDate(1); d.setHours(0, 0, 0, 0);
    const every = span > 730 * D ? 6 : span > 300 * D ? 3 : 1;
    for (;;) {
      d.setMonth(d.getMonth() + 1);
      const t = d.getTime() / 1000; if (t > t1) break;
      if (d.getMonth() % every === 0) out.push({ t, label: d.getMonth() === 0 ? String(d.getFullYear()) : `${MONTHS[d.getMonth()]} ${String(d.getFullYear()).slice(2)}` });
    }
    return out;
  }
  function fmtWhen(t) {
    const d = new Date(t * 1000);
    return `${MONTHS[d.getMonth()]} ${d.getDate()}, ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  }

  function create(root) {
    injectCSS();
    root.innerHTML = "";
    const bar = document.createElement("div"); bar.className = "pc-bar";
    const rangesEl = document.createElement("div"); rangesEl.className = "pc-ranges";
    const legendEl = document.createElement("div"); legendEl.className = "pc-legend";
    bar.append(rangesEl, legendEl);
    const cv = document.createElement("canvas");
    cv.setAttribute("role", "img");
    cv.setAttribute("aria-label", "Unit value of each bot over time, with drawdown below. Hover for values, drag to zoom.");
    root.append(bar, cv);
    const ctx = cv.getContext("2d");

    let bots = [], series = {}, on = {}, rangeId = "ALL", lo = 0, hi = 1;
    let hover = null, brush = null, view = null, W = 0, H = 0, DPR = 1;
    const css = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
    const color = (id) => css("--" + id) || "#888";

    RANGES.forEach((r) => {
      const b = document.createElement("button"); b.type = "button"; b.textContent = r.label;
      b.addEventListener("click", () => setRange(r.id));
      r.btn = b; rangesEl.appendChild(b);
    });

    function bounds() {
      let a = Infinity, b = -Infinity;
      for (const x of bots) if (x.history.length) { a = Math.min(a, x.history[0][0]); b = Math.max(b, x.history[x.history.length - 1][0]); }
      return [a, b];
    }
    function setRange(id) {
      rangeId = id;
      const r = RANGES.find((x) => x.id === id), [a, b] = bounds();
      hi = b; lo = isFinite(r.span) ? Math.max(a, b - r.span) : a;
      if (hi - lo < 3600) lo = hi - 3600;
      RANGES.forEach((x) => x.btn.setAttribute("aria-pressed", String(x.id === id)));
      hover = null; draw();
    }
    function fitRange() {             // shortest preset that still shows every bot's whole history
      const [a, b] = bounds();
      return (RANGES.find((r) => b - a <= r.span) || RANGES[RANGES.length - 1]).id;
    }
    function setZoom(a, b) {
      if (b - a < 1800) return;
      lo = a; hi = b; rangeId = null;
      RANGES.forEach((x) => x.btn.setAttribute("aria-pressed", "false"));
      draw();
    }
    function renderLegend() {
      legendEl.innerHTML = "";
      bots.forEach((s) => {
        const b = document.createElement("button"); b.type = "button";
        b.setAttribute("aria-pressed", String(on[s.id] !== false));
        b.innerHTML = `<i style="background:${color(s.id)}"></i>${s.name}`;
        b.addEventListener("click", () => {
          if (on[s.id] !== false && bots.filter((x) => on[x.id] !== false).length === 1) return;
          on[s.id] = on[s.id] === false; b.setAttribute("aria-pressed", String(on[s.id])); draw();
        });
        legendEl.appendChild(b);
      });
    }

    function draw() {
      const r = cv.getBoundingClientRect();
      W = Math.max(1, r.width); H = Math.max(1, r.height);
      DPR = Math.min(window.devicePixelRatio || 1, 2);
      if (cv.width !== Math.round(W * DPR) || cv.height !== Math.round(H * DPR)) { cv.width = Math.round(W * DPR); cv.height = Math.round(H * DPR); }
      ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
      ctx.clearRect(0, 0, W, H);
      if (!bots.length) return;
      ctx.font = getComputedStyle(root).font;
      const ink = css("--ink"), paper = css("--paper");

      const vis = bots.filter((s) => on[s.id] !== false && s.history.length);
      // the part of each series inside [lo, hi], starting with the value carried in from before lo
      const seg = {};
      let mn = Infinity, mx = -Infinity, dmn = 0;
      for (const s of vis) {
        const h = series[s.id], pts = [];
        const i0 = h.findIndex((p) => p[0] > lo);
        const before = i0 === -1 ? h[h.length - 1] : i0 > 0 ? h[i0 - 1] : null;
        if (before) pts.push([Math.max(lo, before[0]), before[1], before[2]]);
        for (const p of h) if (p[0] > lo && p[0] <= hi) pts.push(p);
        if (!pts.length) continue;
        seg[s.id] = pts;
        for (const p of pts) { mn = Math.min(mn, p[1]); mx = Math.max(mx, p[1]); dmn = Math.min(dmn, p[2]); }
      }
      if (!isFinite(mn)) return;
      const pad = Math.max((mx - mn) * 0.08, 0.002); mn -= pad; mx += pad;
      dmn = Math.min(-0.05, dmn * 1.08);

      const L = 34, R = 6, T = 4, gap = 12, B = 16;
      const plotH = H - T - B - gap, topH = plotH * 0.7, botH = plotH - topH;
      const top = { y0: T, y1: T + topH }, bot = { y0: T + topH + gap, y1: T + topH + gap + botH };
      const x0 = L, x1 = W - R;
      const X = (t) => x0 + ((t - lo) / (hi - lo)) * (x1 - x0);
      const Y = (v) => top.y1 - ((v - mn) / (mx - mn)) * (top.y1 - top.y0);
      const YD = (d) => bot.y0 + (d / dmn) * (bot.y1 - bot.y0);
      view = { x0, x1 };

      // grid and axes
      ctx.lineWidth = 1; ctx.strokeStyle = `rgba(${ink},.08)`; ctx.fillStyle = `rgba(${ink},.55)`;
      ctx.textAlign = "right"; ctx.textBaseline = "middle";
      const yt = niceTicks(mn, mx, H < 260 ? 3 : 4), dec = Math.max(2, Math.min(4, -Math.floor(Math.log10((yt[1] - yt[0]) || 0.01)) + 1));
      for (const t of yt) { const y = Math.round(Y(t)) + .5; ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.stroke(); ctx.fillText(t.toFixed(dec), x0 - 4, y); }
      if (mn < 1 && mx > 1) {         // the 1.00 starting line, a little stronger
        const y = Math.round(Y(1)) + .5; ctx.strokeStyle = `rgba(${ink},.22)`; ctx.setLineDash([2, 3]);
        ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.stroke(); ctx.setLineDash([]); ctx.strokeStyle = `rgba(${ink},.08)`;
      }
      for (const t of niceTicks(dmn, 0, 2)) { const y = Math.round(YD(t)) + .5; ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.stroke(); ctx.fillText(t === 0 ? "0" : Math.round(t * 100) + "%", x0 - 4, y); }
      ctx.textAlign = "center"; ctx.textBaseline = "top";
      let lastRight = -Infinity;
      for (const t of timeTicks(lo, hi, x1 - x0)) {
        const w = ctx.measureText(t.label).width / 2, x = Math.min(x1 - w, Math.max(x0 + w, X(t.t)));
        if (x - w < lastRight + 6) continue;
        ctx.fillText(t.label, x, bot.y1 + 4); lastRight = x + w;
      }
      ctx.textAlign = "left"; ctx.fillStyle = `rgba(${ink},.45)`;
      ctx.fillText("unit value", x0 + 3, top.y0 + 1);
      ctx.textBaseline = "bottom"; ctx.fillText("drawdown", x0 + 3, bot.y1 - 1);

      // step lines, clipped to the plot
      ctx.save(); ctx.beginPath(); ctx.rect(x0, 0, x1 - x0, H); ctx.clip();
      for (const s of vis) {
        const pts = seg[s.id]; if (!pts) continue;
        ctx.strokeStyle = color(s.id); ctx.lineWidth = 1.5; ctx.lineJoin = "round";
        for (const [k, map] of [[1, Y], [2, YD]]) {
          ctx.beginPath();
          pts.forEach((p, i) => {
            const x = X(p[0]);
            if (!i) ctx.moveTo(x, map(p[k]));
            else { ctx.lineTo(x, map(pts[i - 1][k])); ctx.lineTo(x, map(p[k])); }
          });
          ctx.stroke();
        }
        // end marker + direct label
        const last = pts[pts.length - 1];
        ctx.fillStyle = color(s.id);
        ctx.beginPath(); ctx.arc(X(last[0]), Y(last[1]), 2.4, 0, Math.PI * 2); ctx.fill();
      }
      ctx.restore();

      if (brush && Math.abs(brush.b - brush.a) > 2) {
        ctx.fillStyle = `rgba(${ink},.07)`;
        ctx.fillRect(Math.min(brush.a, brush.b), top.y0, Math.abs(brush.b - brush.a), bot.y1 - top.y0);
      }

      // hover readout
      if (hover != null && hover >= lo && hover <= hi && !(brush && !brush.touch && Math.abs(brush.b - brush.a) > 2)) {
        const x = Math.round(X(hover)) + .5;
        ctx.strokeStyle = `rgba(${ink},.35)`; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(x, top.y0); ctx.lineTo(x, bot.y1); ctx.stroke();
        const rows = [fmtWhen(hover)];
        for (const s of vis) {
          const h = series[s.id];
          if (hover < h[0][0]) continue;
          let i = 0; while (i + 1 < h.length && h[i + 1][0] <= hover) i++;
          const [, v, d] = h[i];
          ctx.fillStyle = color(s.id);
          ctx.beginPath(); ctx.arc(x, Y(v), 2.6, 0, Math.PI * 2); ctx.fill();
          ctx.beginPath(); ctx.arc(x, YD(d), 2, 0, Math.PI * 2); ctx.fill();
          rows.push({ c: color(s.id), text: `${s.name.padEnd(5)}${v.toFixed(4).padStart(7)} ${pct(v - 1).padStart(7)}  dd ${(d * 100).toFixed(1)}%` });
        }
        const lh = 13, bw = Math.max(...rows.map((r) => ctx.measureText(typeof r === "string" ? r : r.text).width)) + 12, bh = rows.length * lh + 6;
        let bx = x + 8; if (bx + bw > x1) bx = x - 8 - bw; bx = Math.max(0, Math.min(W - bw, bx));
        const by = top.y0 + 2;
        ctx.fillStyle = `rgba(${paper},.94)`; ctx.fillRect(bx, by, bw, bh);
        ctx.strokeStyle = `rgba(${ink},.2)`; ctx.strokeRect(bx + .5, by + .5, bw - 1, bh - 1);
        ctx.textAlign = "left"; ctx.textBaseline = "top";
        rows.forEach((r, j) => {
          ctx.fillStyle = typeof r === "string" ? `rgb(${ink})` : r.c;
          ctx.fillText(typeof r === "string" ? r : r.text, bx + 6, by + 4 + j * lh);
        });
      }
    }

    // ---- interaction ----
    const tAt = (px) => view ? Math.max(lo, Math.min(hi, lo + ((px - view.x0) / (view.x1 - view.x0)) * (hi - lo))) : null;
    const localX = (e) => e.clientX - cv.getBoundingClientRect().left;
    cv.addEventListener("pointerdown", (e) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      brush = { a: localX(e), b: localX(e), touch: e.pointerType !== "mouse" };
      if (!brush.touch) cv.setPointerCapture(e.pointerId);
      hover = tAt(localX(e)); draw();
    });
    cv.addEventListener("pointermove", (e) => {
      const x = localX(e); hover = tAt(x);
      if (brush && !brush.touch) brush.b = x;
      draw();
    });
    cv.addEventListener("pointerup", () => {
      if (!brush) return;
      const a = Math.min(brush.a, brush.b), b = Math.max(brush.a, brush.b), wasTouch = brush.touch;
      brush = null;
      if (!wasTouch && b - a > 8) { setZoom(tAt(a), tAt(b)); hover = null; }
      draw();
    });
    cv.addEventListener("pointercancel", () => { brush = null; draw(); });
    cv.addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse" && !brush) { hover = null; draw(); } });
    cv.addEventListener("dblclick", () => setRange(rangeId || "ALL"));
    new ResizeObserver(() => draw()).observe(cv);

    return {
      setData(next) {
        const first = !bots.length;
        bots = next;
        series = {}; bots.forEach((b) => (series[b.id] = withDrawdown(b.history)));
        renderLegend();
        if (first) setRange(fitRange()); else if (rangeId) setRange(rangeId); else draw();
      },
      redraw() { renderLegend(); draw(); },
    };
  }

  window.PerfChart = { create, valueAt };
})();
