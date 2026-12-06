/* The bot pages (kal.html, poly.html and the hidden b2b.html). <body data-bots="kalshi polymarket">
   says which bots a page shows; this fills in the "Right now" lines, the chart, the table and the
   bot room for those bots. Data and formatting come from common.js. */
(function () {
  "use strict";
  var P = window.Perf, $ = function (id) { return document.getElementById(id); };
  var only = (document.body.getAttribute("data-bots") || "kalshi polymarket").split(/\s+/);
  var data = null, chart = null;

  function shown() {
    return data.bots.filter(function (b) { return only.indexOf(b.id) >= 0 && b.history.length; });
  }
  function renderNow() {
    var html = "", room = {}, newest = 0;
    shown().forEach(function (b) {
      var s = P.stats(b), nick = P.NICK[b.id] || b.name, key = P.KEY[b.id] || b.id;
      room[key] = s;
      newest = Math.max(newest, s.updated);
      html += '<b class="' + key + '">' + nick + "</b>, " + (P.EXCHANGE[b.id] || b.name) +
        ', unit value <b class="num">' + s.uv.toFixed(4) + "</b>, tracking since " + P.day(Date.parse(s.inception) / 1000) +
        (s.stale ? ' <span class="stale">(asleep: no fresh data since ' + P.ago(s.updated) + ")</span>" : "") + "<BR>" +
        "(" + P.signed(s.total) + " total; 24h " + P.signed(s.d1) + "; 7d " + P.signed(s.d7) +
        "; max drawdown " + P.signed(s.mdd) + "; " + s.trades + " trades)<BR><BR>";
    });
    $("now").innerHTML = html.replace(/<BR><BR>$/, "") || "No data yet.";
    if (newest) $("updated").textContent = "last update " + P.ago(newest) + " (" + P.when(newest) + ")";
    if (window.BotRoom) BotRoom.update(room);
  }
  function renderTable() {
    var days = {}, bots = shown();
    bots.forEach(function (b, i) {
      b.history.forEach(function (p) {
        var d = new Date(p[0] * 1000), k = d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate();
        (days[k] = days[k] || { t: p[0], v: [] }).v[i] = p[1];
        days[k].t = Math.max(days[k].t, p[0]);
      });
    });
    var keys = Object.keys(days).sort(function (a, b) { return b - a; });
    $("table-wrap").innerHTML = "<table><thead><tr><th>date (end of day)</th>" +
      bots.map(function (b) { return "<th>" + (P.NICK[b.id] || b.name) + "</th>"; }).join("") + "</tr></thead><tbody>" +
      keys.map(function (k) {
        return "<tr><td>" + P.day(days[k].t) + "</td>" + bots.map(function (b, i) {
          return "<td>" + (days[k].v[i] == null ? "" : days[k].v[i].toFixed(4)) + "</td>";
        }).join("") + "</tr>";
      }).join("") + "</tbody></table>";
  }
  function renderChart() {
    if (!window.PerfChart) return;
    if (!chart) chart = PerfChart.create($("pc"));
    chart.setData(shown().map(function (b) {
      return { id: P.KEY[b.id] || b.id, name: P.NICK[b.id] || b.name, history: b.history };
    }));
  }

  if (window.BotRoom) BotRoom.init($("room"), { only: only.length === 1 ? P.KEY[only[0]] : null });
  P.onTheme(function () { if (chart) chart.redraw(); if (window.BotRoom) BotRoom.restyle(); });
  P.load(function (d) { data = d; renderNow(); renderChart(); renderTable(); },
         function () { $("now").textContent = "Could not load the data just now; retrying shortly."; });
  setInterval(function () { if (data) renderNow(); }, 60 * 1000);
})();
