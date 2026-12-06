/*
 * The front page: two turntables and a mixer. The left record is Kal (Kalshi) and plays jungle, the
 * right one Poly (Polymarket) and plays UK garage; the crossfader picks which you hear. Grab a record and move it back and forth: it scratches (assets/scratch.js), and about
 * a second of scratching drops you on that bot's page. Scratch both at once (two fingers, or SYNC
 * with a mouse) and you get the hidden page.
 *
 * Everything is drawn in one landscape coordinate system (1000 x 480). On a phone held upright the
 * whole set is turned a quarter turn, as if the phone were on its side, so the records stay big.
 */
(function () {
  "use strict";
  var LW = 1000, LH = 480, TAU = Math.PI * 2;
  var OMEGA0 = TAU * (100 / 3) / 60;           // 33 1/3 rpm in rad/s
  var NEED = 1.0;                               // seconds of scratching to open a page
  var REV = 1.8, BPM = 140;                     // seconds of music per turn (as scratch.js), shared tempo (as music.js)
  var BEAT = 60 / BPM / REV * TAU;              // one beat of music, in radians of platter
  var TTW = 410, TTY = 6, TTH = 468, R = 172, RV = 160, RL = 56;
  var reduce = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  var MONO = 'ui-monospace, "SF Mono", Menlo, Consolas, monospace';

  var root = document.getElementById("deck");
  var toast = document.getElementById("deck-toast");
  var cv = document.createElement("canvas");
  cv.setAttribute("role", "img");
  cv.setAttribute("aria-label", "Two turntables and a mixer. The left record is Kal, the Kalshi bot; the right record is Poly, the Polymarket bot. Kal's record plays jungle and Poly's plays UK garage; the crossfader in the middle picks which you hear. Drag a record back and forth to scratch it and open that bot's page.");
  root.appendChild(cv);
  var ctx = cv.getContext("2d");

  function makeDeck(id, key, x, name, sub, page) {
    return {
      id: id, key: key, name: name, sub: sub, page: page, x: x, cx: x + 192, cy: 248,
      th: Math.random() * TAU, thPrev: 0, w: OMEGA0, on: true, held: null, slave: false,
      prog: 0, lastActive: -1e9, level: 0, spin: false, spinW: 0,
      stats: null, vinyl: null, start: { x: x + 20, y: 428, w: 82, h: 34 }
    };
  }
  var A = makeDeck("kal", "kalshi", 6, "KAL", "kalshi · bitcoin 15 min", "kal.html");
  var B = makeDeck("poly", "polymarket", 584, "POLY", "polymarket · weather", "poly.html");
  var decks = [A, B];
  B.th = A.th + 3 * 4 * BEAT;                    // start the two tracks on the same beat, three bars apart
  A.thPrev = A.th; B.thPrev = B.th;
  var other = function (d) { return d === A ? B : A; };
  var SYNC = { x: 466, y: 166, w: 68, h: 28 };
  var XF = { x: 446, y: 408, w: 108, h: 44 };      // crossfader: -1 = Kal only, +1 = Poly only
  var xf = -1, xfDrag = null;
  function gainOf(d) { var a = (xf + 1) / 4 * Math.PI; return d === A ? Math.cos(a) : Math.sin(a); }
  var sync = false, both = 0, leaving = false, raf = 0, prevT = 0, visible = true, clock = 0;
  var s = 1, rot = false, cssW = 0, cssH = 0, DPR = 1, C = {};
  var holds = new Map();

  // ------------------------------------------------------------ colours
  function colors() {
    var cs = getComputedStyle(document.documentElement), v = function (n) { return cs.getPropertyValue(n).trim(); };
    var dark = document.documentElement.getAttribute("data-theme") === "dark";
    C = dark ? {
      body: "#1b1b1d", mixer: "#222225", line: "#8e8e94", ink: "#e8e8e8", dim: "rgba(232,232,232,.5)",
      platter: "#38383d", platterLine: "#606066", dots: "#a6a6ad", knob: "#0e0e10", knobLine: "#8e8e94",
      track: "#050506", cap: "#d6d6da", ledOff: "rgba(255,255,255,.1)", arm: "#a3a3aa", button: "#2a2a2e"
    } : {
      body: "#f4f4f1", mixer: "#eaeae6", line: "#1d1d1f", ink: "#1d1d1f", dim: "rgba(0,0,0,.45)",
      platter: "#d8d8db", platterLine: "#9a9aa0", dots: "#76767d", knob: "#2b2b2f", knobLine: "#1d1d1f",
      track: "#1d1d1f", cap: "#fbfbfa", ledOff: "rgba(0,0,0,.1)", arm: "#c9c9cd", button: "#e2e2de"
    };
    C.kal = v("--kal") || "#4a6fc4"; C.poly = v("--poly") || "#d4892a";
    C.up = v("--up") || "#1a7f37"; C.down = v("--down") || "#c0392b";
  }

  // ------------------------------------------------------------ the record (cached, it only rotates)
  function face(mood, color) {
    var c = document.createElement("canvas"); c.width = 12; c.height = 13;
    var g = c.getContext("2d"), O = "#1d1d1f", E = "#8ff0ff";
    var px = function (x, y, w, h, col) { g.fillStyle = col; g.fillRect(x, y, w, h); };
    px(6, 2, 1, 2, O); px(5, 0, 3, 2, mood === "sleep" ? "#555b63" : "#fff6b0");
    px(0, 4, 12, 9, O); px(1, 5, 10, 7, color); px(1, 5, 10, 1, "rgba(255,255,255,.35)"); px(2, 6, 8, 5, "#14202b");
    var y = 4;
    if (mood === "sleep") { px(3, y + 4, 2, 1, E); px(7, y + 4, 2, 1, E); px(5, y + 6, 2, 1, E); }
    else if (mood === "up") { px(3, y + 3, 2, 1, E); px(7, y + 3, 2, 1, E); px(3, y + 4, 1, 1, E); px(8, y + 4, 1, 1, E); px(4, y + 5, 1, 1, E); px(5, y + 6, 2, 1, E); px(7, y + 5, 1, 1, E); }
    else if (mood === "down") { px(3, y + 4, 2, 1, E); px(7, y + 4, 2, 1, E); px(4, y + 3, 1, 1, E); px(7, y + 3, 1, 1, E); px(4, y + 6, 1, 1, E); px(5, y + 5, 2, 1, E); px(7, y + 6, 1, 1, E); }
    else { px(3, y + 3, 2, 2, E); px(7, y + 3, 2, 2, E); px(4, y + 6, 4, 1, E); }
    return c;
  }
  function buildVinyl(d) {
    var k = s * DPR, size = Math.max(2, Math.ceil(2 * RV * k)), c = document.createElement("canvas");
    c.width = c.height = size;
    var g = c.getContext("2d");
    g.translate(size / 2, size / 2); g.scale(k, k);
    var circle = function (r) { g.beginPath(); g.arc(0, 0, r, 0, TAU); };
    circle(RV); g.fillStyle = "#121214"; g.fill();
    for (var r = RL + 8, i = 0; r < RV - 4; r += 2.1, i++) {   // grooves
      circle(r); g.lineWidth = 0.7; g.strokeStyle = "rgba(255,255,255," + (0.035 + 0.03 * ((i * 7) % 5) / 4) + ")"; g.stroke();
    }
    [RL + 34, RL + 62, RL + 88].forEach(function (r) { circle(r); g.lineWidth = 2.6; g.strokeStyle = "#0b0b0c"; g.stroke(); });  // gaps between tracks
    circle(RV - 1); g.lineWidth = 2; g.strokeStyle = "#000"; g.stroke();
    circle(RV - 3); g.lineWidth = 1; g.strokeStyle = "rgba(255,255,255,.12)"; g.stroke();
    // label
    var col = d === A ? C.kal : C.poly;
    circle(RL); g.fillStyle = col; g.fill();
    circle(RL - 5); g.lineWidth = 1; g.strokeStyle = "rgba(255,255,255,.45)"; g.stroke();
    var f = face(d.stats ? d.stats.mood : "flat", col);
    g.imageSmoothingEnabled = false;
    g.drawImage(f, -18, -44, 36, 39);
    g.fillStyle = "#fff"; g.textAlign = "center"; g.textBaseline = "middle";
    g.font = "bold 19px " + MONO; g.fillText(d.name, 0, 19);
    g.font = "8px " + MONO; g.fillText(d === A ? "KALSHI" : "POLYMARKET", 0, 36);
    g.beginPath(); g.moveTo(0, -RL + 1); g.lineTo(-4, -RL + 7); g.lineTo(4, -RL + 7); g.closePath(); g.fillStyle = "rgba(255,255,255,.8)"; g.fill();
    d.vinyl = c;
  }

  // ------------------------------------------------------------ drawing
  function lw(px) { return Math.max(px, 1 / s); }
  function rrect(x, y, w, h, r) {
    ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }
  function text(str, x, y, size, color, align, weight) {
    ctx.font = (weight || "") + " " + size + "px " + MONO; ctx.fillStyle = color;
    ctx.textAlign = align || "left"; ctx.textBaseline = "alphabetic"; ctx.fillText(str, x, y);
  }
  function pctStr(p) { return p == null ? "—" : (p >= 0 ? "+" : "−") + Math.abs(p * 100).toFixed(Math.abs(p) < 0.1 ? 2 : 1) + "%"; }

  function drawTurntable(d) {
    var x = d.x, col = d === A ? C.kal : C.poly, held = isHeld(d);
    rrect(x, TTY, TTW, TTH, 14); ctx.fillStyle = C.body; ctx.fill(); ctx.lineWidth = lw(1.5); ctx.strokeStyle = C.line; ctx.stroke();
    // name plate
    ctx.fillStyle = col; ctx.fillRect(x + 22, 24, 10, 22);
    text(d.name, x + 40, 46, 26, C.ink, "left", "bold");
    text(d.sub, x + 22, 66, 13, C.dim);
    // platter + strobe dots
    ctx.beginPath(); ctx.arc(d.cx, d.cy, R, 0, TAU); ctx.fillStyle = C.platter; ctx.fill(); ctx.lineWidth = lw(1.2); ctx.strokeStyle = C.platterLine; ctx.stroke();
    ctx.fillStyle = C.dots;
    for (var i = 0; i < 72; i++) {
      var a = d.th + i * TAU / 72;
      ctx.fillRect(d.cx + Math.cos(a) * (R - 6) - 1.5, d.cy + Math.sin(a) * (R - 6) - 1.5, 3, 3);
    }
    // record
    if (d.vinyl) {
      ctx.save(); ctx.translate(d.cx, d.cy); ctx.rotate(d.th);
      ctx.drawImage(d.vinyl, -RV, -RV, 2 * RV, 2 * RV);
      ctx.restore();
    }
    // light on the vinyl (doesn't turn)
    if (ctx.createConicGradient) {
      var gr = ctx.createConicGradient(-Math.PI / 4, d.cx, d.cy);
      gr.addColorStop(0, "rgba(255,255,255,0)"); gr.addColorStop(0.06, "rgba(255,255,255,.09)"); gr.addColorStop(0.12, "rgba(255,255,255,0)");
      gr.addColorStop(0.5, "rgba(255,255,255,0)"); gr.addColorStop(0.56, "rgba(255,255,255,.07)"); gr.addColorStop(0.62, "rgba(255,255,255,0)");
      gr.addColorStop(1, "rgba(255,255,255,0)");
      ctx.beginPath(); ctx.arc(d.cx, d.cy, RV - 2, 0, TAU); ctx.arc(d.cx, d.cy, RL + 4, 0, TAU, true);
      ctx.fillStyle = gr; ctx.fill();
    }
    // spindle
    ctx.beginPath(); ctx.arc(d.cx, d.cy, 6, 0, TAU); ctx.fillStyle = "#d7d7db"; ctx.fill(); ctx.lineWidth = lw(1); ctx.strokeStyle = "#555"; ctx.stroke();
    // progress ring
    if (d.prog > 0.01) {
      ctx.beginPath(); ctx.arc(d.cx, d.cy, R + 7, -Math.PI / 2, -Math.PI / 2 + TAU * Math.min(1, d.prog));
      ctx.lineWidth = 5; ctx.lineCap = "round"; ctx.strokeStyle = col; ctx.stroke(); ctx.lineCap = "butt";
    }
    // tonearm: counterweight, pivot, arm, headshell
    var px = x + 382, py = 86;
    ctx.lineWidth = lw(1.2); ctx.strokeStyle = C.line;
    rrect(px - 12, 36, 24, 24, 4); ctx.fillStyle = C.knob; ctx.fill();
    ctx.beginPath(); ctx.arc(px, py, 19, 0, TAU); ctx.fillStyle = C.arm; ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.arc(px, py, 8, 0, TAU); ctx.fillStyle = C.platterLine; ctx.fill();
    ctx.beginPath(); ctx.arc(x + 398, 214, 5, 0, TAU); ctx.fillStyle = C.platterLine; ctx.fill();   // arm rest
    ctx.beginPath(); ctx.moveTo(px, 60); ctx.lineTo(px, py); ctx.lineTo(x + 370, 236); ctx.lineTo(x + 344, 262);
    ctx.lineJoin = "round"; ctx.lineWidth = 7; ctx.strokeStyle = C.line; ctx.stroke();
    ctx.lineWidth = 4.5; ctx.strokeStyle = C.arm; ctx.stroke(); ctx.lineJoin = "miter";
    ctx.save(); ctx.translate(x + 338, 268); ctx.rotate(Math.PI / 4);
    rrect(-9, -15, 18, 30, 3); ctx.fillStyle = C.knob; ctx.fill(); ctx.restore();
    // pitch fader: a gauge of the bot's 24h change (±8%); the platter itself always runs at 33 1/3,
    // so the two tracks stay at the same tempo
    var tx = x + 392, t0 = 262, t1 = 412;
    ctx.fillStyle = C.track; ctx.fillRect(tx - 2, t0, 4, t1 - t0);
    for (var k = 0; k <= 8; k++) ctx.fillRect(tx + 8, t0 + k * (t1 - t0) / 8, k === 4 ? 8 : 5, lw(1));
    var p = d.stats && d.stats.d1 != null ? Math.max(-0.08, Math.min(0.08, d.stats.d1)) : 0;
    var ky = (t0 + t1) / 2 - p / 0.08 * (t1 - t0) / 2;
    rrect(tx - 11, ky - 7, 22, 14, 2); ctx.fillStyle = C.cap; ctx.fill(); ctx.lineWidth = lw(1); ctx.strokeStyle = C.line; ctx.stroke();
    ctx.fillStyle = C.line; ctx.fillRect(tx - 8, ky - 0.5, 16, lw(1));
    text("24h", tx, t0 - 10, 11, C.dim, "center");
    // start/stop
    var st = d.start;
    rrect(st.x, st.y, st.w, st.h, 4); ctx.fillStyle = C.button; ctx.fill(); ctx.lineWidth = lw(1.2); ctx.strokeStyle = C.line; ctx.stroke();
    text("START", st.x + st.w / 2, st.y + 15, 10, C.ink, "center");
    text("STOP", st.x + st.w / 2, st.y + 27, 10, C.ink, "center");
    ctx.beginPath(); ctx.arc(st.x + 10, st.y + 10, 3, 0, TAU); ctx.fillStyle = d.on ? "#3ddc84" : C.ledOff; ctx.fill();
    // readout
    var sx = d.x + 118, sy = 452;
    if (d.stats) {
      text(d.stats.uv.toFixed(4), sx, sy, 20, C.ink, "left", "bold");
      var tw = ctx.measureText(d.stats.uv.toFixed(4)).width;
      text(pctStr(d.stats.total), sx + tw + 12, sy, 17, d.stats.total >= 0 ? C.up : C.down);
      text(d.stats.stale ? "asleep · no fresh data" : "unit value · total", sx, sy - 24, 11, C.dim);
    } else text("loading…", sx, sy, 15, C.dim);
    if (held && d.prog > 0.05) text("keep going", x + 22, 88, 12, col, "left", "bold");
  }

  function drawMixer(t) {
    var x = 426, w = 148, mx = 500;
    rrect(x, TTY, w, TTH, 10); ctx.fillStyle = C.mixer; ctx.fill(); ctx.lineWidth = lw(1.5); ctx.strokeStyle = C.line; ctx.stroke();
    text("MIXER", mx, 32, 12, C.dim, "center");
    [["HI", 64], ["MID", 102], ["LOW", 140]].forEach(function (row) {
      text(row[0], mx, row[1] + 4, 9, C.dim, "center");
      [458, 542].forEach(function (kx, j) {
        ctx.beginPath(); ctx.arc(kx, row[1], 12, 0, TAU); ctx.fillStyle = C.knob; ctx.fill(); ctx.lineWidth = lw(1); ctx.strokeStyle = C.knobLine; ctx.stroke();
        var a = -Math.PI / 2 + Math.sin(row[1] + j * 2) * 0.9;
        ctx.beginPath(); ctx.moveTo(kx, row[1]); ctx.lineTo(kx + Math.cos(a) * 10, row[1] + Math.sin(a) * 10); ctx.lineWidth = 2; ctx.strokeStyle = "#f2f2f2"; ctx.stroke();
      });
    });
    // SYNC: links the two records, so one mouse can scratch both
    rrect(SYNC.x, SYNC.y, SYNC.w, SYNC.h, 4); ctx.fillStyle = sync ? "#ffb020" : C.button; ctx.fill();
    ctx.lineWidth = lw(1.2); ctx.strokeStyle = C.line; ctx.stroke();
    text("SYNC", mx, SYNC.y + 19, 12, sync ? "#1d1d1f" : C.ink, "center", "bold");
    // VU meters
    [[486, A], [514, B]].forEach(function (v) {
      var n = Math.round(v[1].level * 10);
      for (var i = 0; i < 10; i++) {
        ctx.fillStyle = i < n ? (i >= 8 ? "#ff5a4f" : i >= 6 ? "#ffb020" : "#3ddc84") : C.ledOff;
        ctx.fillRect(v[0] - 6, 330 - i * 12, 12, 8);
      }
    });
    // channel faders, with each bot's colour on the cap
    [[458, A], [542, B]].forEach(function (f) {
      ctx.fillStyle = C.track; ctx.fillRect(f[0] - 2, 212, 4, 126);
      rrect(f[0] - 15, 216, 30, 16, 2); ctx.fillStyle = C.cap; ctx.fill(); ctx.lineWidth = lw(1); ctx.strokeStyle = C.line; ctx.stroke();
      ctx.fillStyle = f[1] === A ? C.kal : C.poly; ctx.fillRect(f[0] - 12, 222, 24, 4);
      text(f[1] === A ? "1" : "2", f[0], 358, 11, C.dim, "center");
    });
    // a quiet bar that only fills when both records are scratched together
    ctx.fillStyle = C.ledOff; ctx.fillRect(452, 388, 96, 5);
    if (both > 0.01) {
      var gr = ctx.createLinearGradient(452, 0, 548, 0); gr.addColorStop(0, C.kal); gr.addColorStop(1, C.poly);
      ctx.fillStyle = gr; ctx.fillRect(452, 388, 96 * Math.min(1, both), 5);
    }
    // crossfader: which record you hear (drag it; touching a record also swings it over)
    ctx.fillStyle = C.track; ctx.fillRect(450, 428, 100, 4);
    text("1", 444, 434, 10, C.dim, "right"); text("2", 556, 434, 10, C.dim, "left");
    var cx = mx + xf * 40;
    rrect(cx - 9, 416, 18, 28, 2); ctx.fillStyle = C.cap; ctx.fill(); ctx.lineWidth = lw(1); ctx.strokeStyle = C.line; ctx.stroke();
    ctx.fillStyle = C.line; ctx.fillRect(cx - 0.5, 420, lw(1), 20);
    text("X-FADE", mx, 462, 9, C.dim, "center");
  }

  function draw(t) {
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);
    if (rot) { ctx.translate(cssW, 0); ctx.rotate(Math.PI / 2); }
    ctx.scale(s, s);
    drawTurntable(A); drawTurntable(B); drawMixer(t);
  }

  // ------------------------------------------------------------ motion
  function isHeld(d) { return d.held != null || d.slave; }
  // Beat sync: a free-running deck eases its speed (at most 6%) until its beats line up with the
  // other deck's again, e.g. after a scratch. Both decks do half the work, so they meet.
  function beatNudge(d) {
    var o = other(d);
    if (isHeld(o) || o.spin || !o.on || (o.stats && o.stats.stale) || Math.abs(o.w) < OMEGA0 * 0.5) return 1;
    var diff = (d.th - o.th) / BEAT, frac = diff - Math.round(diff);
    return 1 - Math.max(-0.06, Math.min(0.06, frac * 0.25));
  }
  function frame(t) {
    raf = 0;
    var gap = prevT ? t - prevT : 16, dt = Math.min(0.05, gap / 1000), snap = gap > 250;
    prevT = t; clock = t;
    if (xfDrag == null) {                            // the crossfader swings to whatever you touch
      var aim = isHeld(A) && isHeld(B) ? 0 : isHeld(A) ? -1 : isHeld(B) ? 1 : null;
      if (aim != null) xf += (aim - xf) * Math.min(1, dt * 8);
    }
    var playing = window.Scratch && Scratch.playing();
    decks.forEach(function (d) {
      var held = isHeld(d);
      if (d.spin) {                                   // spin-back on the way out
        d.th += d.spinW * dt; d.spinW *= Math.exp(-dt * 2.2); d.w = d.spinW;
      } else if (held) {
        var inst = (d.th - d.thPrev) / dt;
        d.w += (inst - d.w) * Math.min(1, dt * 14);
      } else {
        var asleep = d.stats && d.stats.stale;
        var target = d.on && !asleep && !reduce ? OMEGA0 * beatNudge(d) : 0;
        d.w += (target - d.w) * Math.min(1, dt * (Math.abs(target) > Math.abs(d.w) ? 2.4 : 1.3));
        d.th += d.w * dt;
      }
      d.thPrev = d.th;
      var active = held && Math.abs(d.w) > 1.2;
      if (active) d.lastActive = t;
      d.prog = active ? d.prog + dt / NEED : Math.max(0, d.prog - dt * (held ? 0.25 : 0.7));
      var g = d.spin ? 1 : gainOf(d);
      var lv = playing ? Scratch.level(d.id, d.th / TAU) * g * Math.min(1, Math.abs(d.w) / OMEGA0) : 0;
      d.level += (lv - d.level) * Math.min(1, dt * (lv > d.level ? 30 : 6));
      if (window.Scratch) {
        if (snap) Scratch.snap(d.id, d.th / TAU);
        else Scratch.set(d.id, d.th / TAU, d.w / TAU, g, held || d.spin);
      }
    });
    var together = isHeld(A) && isHeld(B) && t - A.lastActive < 160 && t - B.lastActive < 160;
    both = together ? both + dt / NEED : Math.max(0, both - dt * 0.6);
    if (!leaving) {
      if (both >= 1) leave("b2b.html", [A, B], "You found something…");
      else decks.forEach(function (d) {
        if (!leaving && d.prog >= 1 && !isHeld(other(d))) leave(d.page, [d], "→ " + (d === A ? "Kal" : "Poly"));
      });
    }
    draw(t);
    if (visible && !document.hidden) raf = requestAnimationFrame(frame);
  }
  function startLoop() { if (!raf) { prevT = 0; raf = requestAnimationFrame(frame); } }

  function leave(page, ds, msg) {
    leaving = true;
    holds.clear();
    ds.forEach(function (d) { d.held = null; d.slave = false; d.spin = true; d.spinW = -34; });
    if (toast) { toast.textContent = msg; toast.hidden = false; }
    setTimeout(function () { document.body.classList.add("leaving"); }, reduce ? 0 : 420);
    setTimeout(function () { location.href = page; }, reduce ? 150 : 680);
  }
  window.addEventListener("pageshow", function (e) {      // back button: undo the exit
    if (!e.persisted) return;
    leaving = false; both = 0; sync = false;
    decks.forEach(function (d) { d.spin = false; d.prog = 0; d.held = null; d.slave = false; d.w = 0; });
    document.body.classList.remove("leaving");
    if (toast) toast.hidden = true;
    startLoop();
  });

  // ------------------------------------------------------------ input
  function toLogical(e) {
    var r = cv.getBoundingClientRect(), sx = e.clientX - r.left, sy = e.clientY - r.top;
    return rot ? [sy / s, (r.width - sx) / s] : [sx / s, sy / s];
  }
  function inRect(p, q) { return p[0] >= q.x - 6 && p[0] <= q.x + q.w + 6 && p[1] >= q.y - 6 && p[1] <= q.y + q.h + 6; }
  function deckAt(p) {
    for (var i = 0; i < decks.length; i++) if (Math.hypot(p[0] - decks[i].cx, p[1] - decks[i].cy) <= R + 4) return decks[i];
    return null;
  }

  cv.addEventListener("pointerdown", function (e) {
    if (window.Scratch) Scratch.unlock();
    if (leaving || (e.pointerType === "mouse" && e.button !== 0)) return;
    var p = toLogical(e), d = deckAt(p);
    if (d) {
      if (d.held != null) return;
      e.preventDefault();
      d.held = e.pointerId; d.slave = false; d.thPrev = d.th;
      holds.set(e.pointerId, { d: d, a: Math.atan2(p[1] - d.cy, p[0] - d.cx) });
      try { cv.setPointerCapture(e.pointerId); } catch (err) {}
      if (sync && other(d).held == null) { other(d).slave = true; other(d).thPrev = other(d).th; }
      cv.style.cursor = "grabbing";
      startLoop();
      return;
    }
    if (inRect(p, XF)) {
      e.preventDefault();
      xfDrag = e.pointerId; xf = Math.max(-1, Math.min(1, (p[0] - 500) / 40));
      try { cv.setPointerCapture(e.pointerId); } catch (err) {}
      startLoop();
      return;
    }
    if (inRect(p, SYNC)) { sync = !sync; return; }
    decks.forEach(function (dd) { if (inRect(p, dd.start)) dd.on = !dd.on; });
  });
  cv.addEventListener("pointermove", function (e) {
    if (xfDrag === e.pointerId) { xf = Math.max(-1, Math.min(1, (toLogical(e)[0] - 500) / 40)); return; }
    var h = holds.get(e.pointerId);
    if (!h) {
      if (e.pointerType === "mouse") {
        var p = toLogical(e);
        cv.style.cursor = deckAt(p) ? "grab" : inRect(p, XF) ? "ew-resize" : inRect(p, SYNC) || inRect(p, A.start) || inRect(p, B.start) ? "pointer" : "default";
      }
      return;
    }
    var evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
    if (!evs.length) evs = [e];
    evs.forEach(function (ev) {
      var q = toLogical(ev), d = h.d, dx = q[0] - d.cx, dy = q[1] - d.cy;
      var a = Math.atan2(dy, dx), da = a - h.a;
      if (da > Math.PI) da -= TAU; else if (da < -Math.PI) da += TAU;
      h.a = a;
      if (Math.hypot(dx, dy) < RL * 0.35) return;      // too close to the spindle to tell direction
      d.th += da;
      var o = other(d); if (o.slave) o.th += da;
    });
    if (window.Scratch) {
      Scratch.set(h.d.id, h.d.th / TAU, h.d.w / TAU, gainOf(h.d), true);
      var o = other(h.d); if (o.slave) Scratch.set(o.id, o.th / TAU, o.w / TAU, gainOf(o), true);
    }
  });
  function release(e) {
    if (window.Scratch) Scratch.unlock();
    if (xfDrag === e.pointerId) { xfDrag = null; return; }
    var h = holds.get(e.pointerId);
    if (!h) return;
    holds.delete(e.pointerId);
    h.d.held = null;
    var o = other(h.d); if (o.slave) o.slave = false;
    cv.style.cursor = e.pointerType === "mouse" ? "grab" : "";
  }
  cv.addEventListener("pointerup", release);
  cv.addEventListener("pointercancel", release);
  cv.addEventListener("contextmenu", function (e) { e.preventDefault(); });

  // ------------------------------------------------------------ size: fit the box, turn it on a phone held upright
  function fit() {
    var bw = root.clientWidth, bh = root.clientHeight;
    if (!bw || !bh) return;
    var sN = Math.min(bw / LW, bh / LH, 1.1), sR = Math.min(bw / LH, bh / LW, 1.1);
    rot = bw < 700 && bh > bw && sR > sN;          // a phone held upright: turn the set sideways
    s = rot ? sR : sN;
    cssW = Math.round((rot ? LH : LW) * s); cssH = Math.round((rot ? LW : LH) * s);
    DPR = Math.min(window.devicePixelRatio || 1, 2.5);
    cv.style.width = cssW + "px"; cv.style.height = cssH + "px";
    cv.style.left = Math.round((bw - cssW) / 2) + "px"; cv.style.top = Math.round((bh - cssH) / 2) + "px";
    cv.width = Math.round(cssW * DPR); cv.height = Math.round(cssH * DPR);
    root.classList.toggle("turned", rot);
    decks.forEach(buildVinyl);
    draw(clock);
  }

  // ------------------------------------------------------------ data + page text
  function renderStatus() {
    var el = document.getElementById("deck-status");
    if (!el) return;
    var parts = decks.map(function (d) {
      if (!d.stats) return "";
      var cls = d.stats.total >= 0 ? "up" : "down";
      return '<b class="' + d.id + '">' + (d === A ? "Kal" : "Poly") + '</b> <span class="num">' + d.stats.uv.toFixed(4) +
        '</span> (<span class="num ' + cls + '">' + Perf.pct(d.stats.total) + "</span>)" + (d.stats.stale ? " asleep" : "");
    }).filter(Boolean);
    var newest = Math.max.apply(null, decks.map(function (d) { return d.stats ? d.stats.updated : 0; }));
    el.innerHTML = parts.join(" &middot; ") + (newest ? " &middot; updated " + Perf.ago(newest) : "");
  }
  if (window.Perf) {
    Perf.load(function (data) {
      data.bots.forEach(function (b) {
        var d = b.id === "kalshi" ? A : b.id === "polymarket" ? B : null;
        if (d && b.history.length) d.stats = Perf.stats(b);
      });
      decks.forEach(buildVinyl);
      renderStatus();
    });
    setInterval(renderStatus, 60000);
    Perf.onTheme(function () { colors(); decks.forEach(buildVinyl); draw(clock); });
  }

  // sound on/off link
  var snd = document.getElementById("sound");
  function syncSound() { if (snd && window.Scratch) snd.textContent = Scratch.playing() ? "Mute" : "Play music"; }
  if (snd) snd.addEventListener("click", function (e) {
    e.preventDefault();
    if (!window.Scratch) return;
    if (Scratch.playing()) Scratch.setMuted(true);
    else if (Scratch.muted()) Scratch.setMuted(false);
    else Scratch.unlock();
    syncSound();
  });
  if (window.Scratch) Scratch.onChange(syncSound);
  syncSound();

  colors();
  new ResizeObserver(fit).observe(root);
  if ("IntersectionObserver" in window) {
    new IntersectionObserver(function (es) { visible = es[0].isIntersecting; if (visible) startLoop(); }).observe(root);
  }
  document.addEventListener("visibilitychange", function () {
    if (!document.hidden) { startLoop(); return; }
    if (window.Scratch) decks.forEach(function (d) { Scratch.set(d.id, d.th / TAU, 0, 0, false); });   // silence in a background tab
  });
  fit();
  startLoop();
})();
