/* Loads data/performance.json (relative path, works under /bot-performance/) and fills the page:
   the "Right now" lines, the chart, the table and the bot room. Refreshes every 3 minutes. */
(function () {
  "use strict";
  var DATA_URL = "data/performance.json";
  var REFRESH_MS = 3 * 60 * 1000;
  var STALE_S = 2 * 3600;
  var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  var NICK = { kalshi: "Kal", polymarket: "Poly" };
  var ROOM_KEY = { kalshi: "kal", polymarket: "poly" };
  var EXCHANGE = { kalshi: "Kalshi", polymarket: "Polymarket" };
  var data = null, chart = null;
  var $ = function (id) { return document.getElementById(id); };

  // ---------- formatting ----------
  function pct(p) {
    if (p == null || !isFinite(p)) return "—";
    return (p >= 0 ? "+" : "−") + Math.abs(p * 100).toFixed(Math.abs(p) < 0.1 ? 2 : 1) + "%";
  }
  function signed(p) {
    if (p == null || !isFinite(p)) return "—";
    var c = Math.abs(p) < 5e-5 ? "" : p > 0 ? "up" : "down";
    return '<span class="num ' + c + '">' + pct(p) + "</span>";
  }
  function day(t) { var d = new Date(t * 1000); return MONTHS[d.getMonth()] + " " + d.getDate() + ", " + d.getFullYear(); }
  function when(t) {
    var d = new Date(t * 1000);
    return MONTHS[d.getMonth()] + " " + d.getDate() + ", " + String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
  }
  function ago(t) {
    var s = Math.max(0, Date.now() / 1000 - t);
    if (s < 90) return "just now";
    if (s < 3600) return Math.round(s / 60) + " min ago";
    if (s < 172800) return Math.round(s / 3600) + " h ago";
    return Math.round(s / 86400) + " days ago";
  }

  // ---------- stats ----------
  function valueAt(h, t) {
    var lo = 0, hi = h.length - 1, ans = 0;
    while (lo <= hi) { var m = (lo + hi) >> 1; if (h[m][0] <= t) { ans = m; lo = m + 1; } else hi = m - 1; }
    return h[ans][1];
  }
  function stats(b) {
    var h = b.history, last = h[h.length - 1], now = last[0], peak = -Infinity, mdd = 0;
    h.forEach(function (p) { peak = Math.max(peak, p[1]); mdd = Math.min(mdd, p[1] / peak - 1); });
    var since = function (s) { return h[0][0] > now - s ? null : last[1] / valueAt(h, now - s) - 1; };
    var updated = Date.parse(b.last_updated) / 1000;
    return {
      uv: last[1], total: last[1] - 1, d1: since(86400), d7: since(7 * 86400), mdd: mdd,
      trades: b.trades, inception: b.inception, updated: updated,
      stale: b.status !== "ok" || Date.now() / 1000 - updated > STALE_S
    };
  }

  // ---------- render ----------
  function renderNow() {
    var html = "", room = {}, newest = 0;
    data.bots.forEach(function (b) {
      if (!b.history.length) return;
      var s = stats(b), nick = NICK[b.id] || b.name, cls = b.id === "kalshi" ? "kal" : "poly";
      room[ROOM_KEY[b.id] || b.id] = s;
      newest = Math.max(newest, s.updated);
      html += '<b class="' + cls + '">' + nick + "</b>, " + (EXCHANGE[b.id] || b.name) +
        ', unit value <b class="num">' + s.uv.toFixed(4) + "</b>, tracking since " + day(Date.parse(s.inception) / 1000) +
        (s.stale ? ' <span class="stale">(asleep: no fresh data since ' + ago(s.updated) + ")</span>" : "") + "<BR>" +
        "(" + signed(s.total) + " total; 24h " + signed(s.d1) + "; 7d " + signed(s.d7) +
        "; max drawdown " + signed(s.mdd) + "; " + s.trades + " trades)<BR><BR>";
    });
    $("now").innerHTML = html.replace(/<BR><BR>$/, "");
    $("updated").textContent = "last update " + ago(newest) + " (" + when(newest) + ")";
    if (window.BotRoom) BotRoom.update(room);
  }
  function renderTable() {
    var days = {}, bots = data.bots;
    bots.forEach(function (b, i) {
      b.history.forEach(function (p) {
        var d = new Date(p[0] * 1000), k = d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate();
        (days[k] = days[k] || { t: p[0], v: [] }).v[i] = p[1];
        days[k].t = Math.max(days[k].t, p[0]);
      });
    });
    var keys = Object.keys(days).sort(function (a, b) { return b - a; });
    $("table-wrap").innerHTML = "<table><thead><tr><th>date (end of day)</th>" +
      bots.map(function (b) { return "<th>" + (NICK[b.id] || b.name) + "</th>"; }).join("") + "</tr></thead><tbody>" +
      keys.map(function (k) {
        return "<tr><td>" + day(days[k].t) + "</td>" + bots.map(function (b, i) {
          return "<td>" + (days[k].v[i] == null ? "" : days[k].v[i].toFixed(4)) + "</td>";
        }).join("") + "</tr>";
      }).join("") + "</tbody></table>";
  }
  function renderChart() {
    if (!window.PerfChart) return;
    if (!chart) chart = PerfChart.create($("pc"));
    chart.setData(data.bots.filter(function (b) { return b.history.length; }).map(function (b) {
      return { id: ROOM_KEY[b.id] || b.id, name: NICK[b.id] || b.name, history: b.history };
    }));
  }

  // ---------- theme ----------
  function isDark() { return document.documentElement.getAttribute("data-theme") === "dark"; }
  function syncThemeLink() {
    $("theme").textContent = isDark() ? "Light mode" : "Dark mode";
    var m = document.querySelector('meta[name="theme-color"]'); if (m) m.content = isDark() ? "#111111" : "#ffffff";
  }
  $("theme").addEventListener("click", function (e) {
    e.preventDefault();
    var next = isDark() ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", next);
    try { localStorage.setItem("theme", next); } catch (err) {}
    syncThemeLink();
    if (chart) chart.redraw();
    if (window.BotRoom) BotRoom.restyle();
  });
  syncThemeLink();

  // ---------- data ----------
  if (window.BotRoom) BotRoom.init($("room"));
  function load() {
    return fetch(DATA_URL + "?t=" + Date.now(), { cache: "no-store" })
      .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then(function (d) { data = d; renderNow(); renderChart(); renderTable(); })
      .catch(function () { if (!data) $("now").textContent = "Could not load the data just now; retrying shortly."; });
  }
  load();
  setInterval(load, REFRESH_MS);
  document.addEventListener("visibilitychange", function () { if (!document.hidden) load(); });
  setInterval(function () { if (data) renderNow(); }, 60 * 1000);
})();
