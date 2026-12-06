/* Bot performance page. Reads data/performance.json (relative path, so it works under /bot-performance/). */
(function () {
  "use strict";

  var DATA_URL = "data/performance.json";
  var REFRESH_MS = 3 * 60 * 1000;
  var RANGES = { "1D": 86400, "1W": 7 * 86400, "1M": 30 * 86400, "ALL": Infinity };
  var SLOT = { kalshi: 1, polymarket: 2 }; // fixed colour per bot, never by rank
  var TZ_SHIFT = -new Date().getTimezoneOffset() * 60; // chart library draws in UTC; shift to local

  var state = { data: null, range: "ALL", hidden: {}, series: {}, chart: null };
  var $ = function (id) { return document.getElementById(id); };

  try { state.hidden = JSON.parse(localStorage.getItem("hiddenBots") || "{}"); } catch (e) {}

  // ---------- theme ----------
  function isDark() {
    var t = document.documentElement.getAttribute("data-theme");
    if (t) return t === "dark";
    return window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
  }
  function cssVar(name) {
    return getComputedStyle(document.querySelector(".viz-root")).getPropertyValue(name).trim();
  }
  function slotColor(id) { return cssVar("--series-" + (SLOT[id] || 1)); }

  $("theme").addEventListener("click", function () {
    var next = isDark() ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", next);
    try { localStorage.setItem("theme", next); } catch (e) {}
    restyle();
  });
  if (window.matchMedia) {
    var mq = window.matchMedia("(prefers-color-scheme: dark)");
    (mq.addEventListener ? mq.addEventListener.bind(mq, "change") : mq.addListener.bind(mq))(restyle);
  }

  // ---------- formatting ----------
  function fmtUV(v) { return v == null ? "—" : v.toFixed(4); }
  function fmtPct(p, signed) {
    if (p == null || !isFinite(p)) return "—";
    var s = (p * 100).toFixed(Math.abs(p) < 0.1 ? 2 : 1) + "%";
    return signed && p > 0 ? "+" + s : s.replace("-", "−");
  }
  function cls(p) { return p == null || Math.abs(p) < 5e-7 ? "" : (p > 0 ? "up" : "down"); }
  function arrow(p) { return p == null || Math.abs(p) < 5e-7 ? "" : (p > 0 ? "▲ " : "▼ "); }
  function fmtDate(t, withTime) {
    var d = new Date(t * 1000);
    var o = { year: "numeric", month: "short", day: "numeric" };
    if (withTime) { o.hour = "2-digit"; o.minute = "2-digit"; }
    return d.toLocaleString(undefined, o);
  }
  function ago(t) {
    var s = Math.max(0, Date.now() / 1000 - t);
    if (s < 90) return "just now";
    if (s < 3600) return Math.round(s / 60) + " min ago";
    if (s < 172800) return Math.round(s / 3600) + " h ago";
    return Math.round(s / 86400) + " days ago";
  }
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return "&#" + c.charCodeAt(0) + ";"; }); }

  // ---------- stats ----------
  function valueAt(hist, t) { // last value at or before t (first value if t is before inception)
    var lo = 0, hi = hist.length - 1, ans = 0;
    while (lo <= hi) { var mid = (lo + hi) >> 1; if (hist[mid][0] <= t) { ans = mid; lo = mid + 1; } else hi = mid - 1; }
    return hist[ans][1];
  }
  function stats(bot) {
    var h = bot.history, last = h[h.length - 1], now = last[0];
    var peak = -Infinity, mdd = 0;
    h.forEach(function (p) { peak = Math.max(peak, p[1]); mdd = Math.min(mdd, p[1] / peak - 1); });
    var since = function (s) { return h[0][0] > now - s ? null : last[1] / valueAt(h, now - s) - 1; };
    return {
      uv: last[1], total: last[1] - 1, d1: since(86400), d7: since(7 * 86400), mdd: mdd,
      d1Partial: h[0][0] > now - 86400, d7Partial: h[0][0] > now - 7 * 86400
    };
  }

  // ---------- chart ----------
  function chartOptions() {
    var text = cssVar("--text-secondary"), grid = cssVar("--grid");
    return {
      layout: { background: { type: "solid", color: "transparent" }, textColor: text, fontFamily: getComputedStyle(document.body).fontFamily, fontSize: 12 },
      grid: { vertLines: { visible: false }, horzLines: { color: grid } },
      rightPriceScale: { borderVisible: false, scaleMargins: { top: 0.12, bottom: 0.08 } },
      timeScale: { borderVisible: false, timeVisible: true, secondsVisible: false, rightOffset: 2 },
      crosshair: { mode: 0, vertLine: { color: text, width: 1, style: 2, labelVisible: false }, horzLine: { visible: false, labelVisible: false } },
      handleScroll: { mouseWheel: false, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: false },
      handleScale: { mouseWheel: false, pinch: true, axisPressedMouseMove: false },
      localization: { priceFormatter: function (v) { return v.toFixed(3); } }
    };
  }
  function ensureChart() {
    if (state.chart || !window.LightweightCharts) return;
    state.chart = LightweightCharts.createChart($("chart"), Object.assign({ autoSize: true }, chartOptions()));
    state.chart.subscribeCrosshairMove(onCrosshair);
  }
  function restyle() {
    if (!state.chart) return;
    state.chart.applyOptions(chartOptions());
    Object.keys(state.series).forEach(function (id) {
      state.series[id].applyOptions({ color: slotColor(id), crosshairMarkerBorderColor: cssVar("--surface-1") });
    });
    renderToggles(); renderCards();
  }
  function latestTime() {
    return Math.max.apply(null, state.data.bots.map(function (b) { return b.history.length ? b.history[b.history.length - 1][0] : 0; }));
  }
  function earliestTime() {
    return Math.min.apply(null, state.data.bots.map(function (b) { return b.history.length ? b.history[0][0] : Infinity; }));
  }
  // The chart library spaces points evenly, not by time, so resample every bot onto one shared,
  // even time grid (each value carried forward until the next change: equity only moves at events).
  function rangeData(hist, range) {
    var end = latestTime(), span = RANGES[range];
    var start = isFinite(span) ? end - span : earliestTime();
    var step = Math.max(1800, Math.ceil((end - start) / 1500 / 1800) * 1800);
    var g0 = Math.ceil(start / step) * step, out = [];
    for (var t = g0; t <= end; t += step) {
      if (t < hist[0][0]) continue;            // bot not tracked yet
      out.push({ time: t + TZ_SHIFT, value: valueAt(hist, t) });
    }
    var last = hist[hist.length - 1];          // always end on the latest real value
    if (!out.length || out[out.length - 1].time < last[0] + TZ_SHIFT) out.push({ time: last[0] + TZ_SHIFT, value: last[1] });
    if (out.length > 1 && out[out.length - 1].time - out[out.length - 2].time < 60) out.splice(out.length - 2, 1);
    return out;
  }
  function renderChart() {
    ensureChart();
    if (!state.chart) { $("chart-msg").textContent = "Chart library failed to load. The figures below are still current."; return; }
    var bots = state.data.bots;
    bots.forEach(function (b) {
      if (!state.series[b.id]) {
        state.series[b.id] = state.chart.addLineSeries({
          color: slotColor(b.id), lineWidth: 2, priceLineVisible: false, lastValueVisible: true,
          crosshairMarkerRadius: 4, crosshairMarkerBorderWidth: 2, crosshairMarkerBorderColor: cssVar("--surface-1"),
          title: "", priceFormat: { type: "price", precision: 4, minMove: 0.0001 }
        });
      }
      var s = state.series[b.id];
      s.setData(b.history.length ? rangeData(b.history, state.range) : []);
      s.applyOptions({ visible: !state.hidden[b.id] });
    });
    state.chart.timeScale().fitContent();
    $("chart-msg").textContent = bots.some(function (b) { return b.history.length; }) ? "" : "No data yet.";
  }
  function onCrosshair(param) {
    var tip = $("tooltip");
    if (!param || !param.time || !param.point || param.point.x < 0) { tip.hidden = true; return; }
    var rows = state.data.bots.filter(function (b) { return !state.hidden[b.id]; }).map(function (b) {
      var d = param.seriesData.get(state.series[b.id]);
      var v = d ? d.value : valueAt(b.history, param.time - TZ_SHIFT);
      return '<div class="row"><span><i class="swatch" style="background:' + slotColor(b.id) + '"></i>' + esc(b.name) +
        '</span><span class="num">' + fmtUV(v) + "</span></div>";
    });
    if (!rows.length) { tip.hidden = true; return; }
    tip.innerHTML = '<div class="t">' + fmtDate(param.time - TZ_SHIFT, true) + "</div>" + rows.join("");
    tip.hidden = false;
    var w = $("chart").clientWidth, tw = tip.offsetWidth;
    var x = param.point.x + 16; if (x + tw > w) x = param.point.x - tw - 16;
    tip.style.left = Math.max(0, x) + "px";
    tip.style.top = Math.max(0, Math.min(param.point.y - 20, $("chart").clientHeight - tip.offsetHeight)) + "px";
  }

  // ---------- controls ----------
  function renderToggles() {
    var el = $("bot-toggles");
    el.innerHTML = state.data.bots.map(function (b) {
      return '<button type="button" data-bot="' + esc(b.id) + '" aria-pressed="' + !state.hidden[b.id] + '">' +
        '<i class="swatch" style="background:' + slotColor(b.id) + '"></i>' + esc(b.name) + "</button>";
    }).join("");
  }
  $("bot-toggles").addEventListener("click", function (e) {
    var btn = e.target.closest("button[data-bot]"); if (!btn) return;
    var id = btn.getAttribute("data-bot");
    state.hidden[id] = !state.hidden[id];
    try { localStorage.setItem("hiddenBots", JSON.stringify(state.hidden)); } catch (err) {}
    renderToggles(); renderChart();
  });
  document.querySelector(".ranges").addEventListener("click", function (e) {
    var btn = e.target.closest("button[data-range]"); if (!btn) return;
    state.range = btn.getAttribute("data-range");
    document.querySelectorAll(".ranges button").forEach(function (b) { b.setAttribute("aria-pressed", String(b === btn)); });
    renderChart();
  });

  // ---------- cards + table ----------
  function stat(label, value, extra) {
    return "<div><dt>" + label + "</dt><dd" + (extra ? ' class="' + extra + '"' : "") + ">" + value + "</dd></div>";
  }
  function renderCards() {
    $("cards").innerHTML = state.data.bots.map(function (b) {
      if (!b.history.length) return "";
      var s = stats(b), last = Date.parse(b.last_updated) / 1000, stale = b.status !== "ok";
      return '<article class="panel card"><div class="head"><h3><i class="swatch" style="background:' + slotColor(b.id) + '"></i>' + esc(b.name) + "</h3>" +
        '<span class="badge' + (stale ? " stale" : "") + '" title="' + esc(fmtDate(last, true)) + '">' + (stale ? "⚠ Stale · " : "● Updated ") + ago(last) + "</span></div>" +
        '<div class="hero num">' + fmtUV(s.uv) + '</div><div class="hero-label">Current unit value</div>' +
        '<dl class="stats">' +
        stat("Total return", arrow(s.total) + fmtPct(s.total, true), cls(s.total)) +
        stat("24h change", s.d1 == null ? "—" : arrow(s.d1) + fmtPct(s.d1, true), cls(s.d1)) +
        stat("7d change", s.d7 == null ? "—" : arrow(s.d7) + fmtPct(s.d7, true), cls(s.d7)) +
        stat("Max drawdown", fmtPct(s.mdd), s.mdd < 0 ? "down" : "") +
        stat("Trades", b.trades == null ? "—" : Number(b.trades).toLocaleString()) +
        stat("Last updated", fmtDate(last, true)) +
        "</dl>" +
        '<div class="foot">Tracking since ' + fmtDate(Date.parse(b.inception) / 1000) + (s.d1Partial ? " · 24h and 7d changes appear once there is enough history" : s.d7Partial ? " · 7d change appears after 7 days of history" : "") + "</div></article>";
    }).join("");
  }
  function renderTable() {
    // one row per day: last unit value of each bot that day
    var days = {}, bots = state.data.bots;
    bots.forEach(function (b, i) {
      b.history.forEach(function (p) {
        var k = new Date(p[0] * 1000).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
        (days[k] = days[k] || { t: p[0], v: [] }).v[i] = p[1];
        days[k].t = Math.max(days[k].t, p[0]);
      });
    });
    var rows = Object.keys(days).sort(function (a, b) { return days[b].t - days[a].t; });
    $("table-wrap").innerHTML = "<table><thead><tr><th>Date (end of day)</th>" + bots.map(function (b) { return "<th>" + esc(b.name) + "</th>"; }).join("") +
      "</tr></thead><tbody>" + rows.map(function (k) {
        return "<tr><td>" + k + "</td>" + bots.map(function (b, i) { return "<td>" + fmtUV(days[k].v[i]) + "</td>"; }).join("") + "</tr>";
      }).join("") + "</tbody></table>";
  }

  // ---------- data ----------
  function load() {
    return fetch(DATA_URL + "?t=" + Date.now(), { cache: "no-store" })
      .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then(function (d) {
        state.data = d;
        renderToggles(); renderChart(); renderCards(); renderTable();
        $("updated").textContent = "Data generated " + fmtDate(Date.parse(d.generated_at) / 1000, true) + " · page refreshes data every 3 minutes.";
      })
      .catch(function () {
        if (!state.data) $("chart-msg").textContent = "Could not load performance data. Retrying shortly…";
      });
  }
  load();
  setInterval(load, REFRESH_MS);
  document.addEventListener("visibilitychange", function () { if (!document.hidden) load(); });
  setInterval(function () { if (state.data) renderCards(); }, 60 * 1000); // keep "x min ago" fresh
})();
