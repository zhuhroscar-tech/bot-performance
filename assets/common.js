/* Shared by every page: number formatting, per-bot stats, the data file and the dark-mode link.
   window.Perf = { load(cb), stats(bot), pct, signed, day, when, ago, NICK, KEY, EXCHANGE, onTheme(fn) } */
(function () {
  "use strict";
  var DATA_URL = "data/performance.json";
  var REFRESH_MS = 3 * 60 * 1000;
  var STALE_S = 2 * 3600;
  var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  var themeFns = [];
  var $ = function (id) { return document.getElementById(id); };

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
    var s = {
      uv: last[1], total: last[1] - 1, d1: since(86400), d7: since(7 * 86400), mdd: mdd,
      trades: b.trades, inception: b.inception, updated: updated,
      stale: b.status !== "ok" || Date.now() / 1000 - updated > STALE_S
    };
    var ref = s.d1 != null && Math.abs(s.d1) >= 0.0005 ? s.d1 : s.total;
    s.mood = s.stale ? "sleep" : ref > 0.0005 ? "up" : ref < -0.0005 ? "down" : "flat";
    return s;
  }

  // Loads the data now, every few minutes, and whenever the tab comes back; cb(data) on success.
  function load(cb, onError) {
    var got = false;
    function go() {
      return fetch(DATA_URL + "?t=" + Date.now(), { cache: "no-store" })
        .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
        .then(function (d) { got = true; cb(d); })
        .catch(function () { if (!got && onError) onError(); });
    }
    go();
    setInterval(go, REFRESH_MS);
    document.addEventListener("visibilitychange", function () { if (!document.hidden) go(); });
  }

  // ---------- dark mode link (any element with id="theme") ----------
  function isDark() { return document.documentElement.getAttribute("data-theme") === "dark"; }
  function syncThemeLink() {
    var a = $("theme"); if (a) a.textContent = isDark() ? "Light mode" : "Dark mode";
    var m = document.querySelector('meta[name="theme-color"]'); if (m) m.content = isDark() ? "#111111" : "#ffffff";
  }
  document.addEventListener("click", function (e) {
    var a = e.target.closest && e.target.closest("#theme");
    if (!a) return;
    e.preventDefault();
    var next = isDark() ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", next);
    try { localStorage.setItem("theme", next); } catch (err) {}
    syncThemeLink();
    themeFns.forEach(function (f) { f(); });
  });
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", syncThemeLink); else syncThemeLink();

  window.Perf = {
    load: load, stats: stats, pct: pct, signed: signed, day: day, when: when, ago: ago, isDark: isDark,
    onTheme: function (f) { themeFns.push(f); },
    NICK: { kalshi: "Kal", polymarket: "Poly" },
    KEY: { kalshi: "kal", polymarket: "poly" },
    EXCHANGE: { kalshi: "Kalshi", polymarket: "Polymarket" }
  };
})();
