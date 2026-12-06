/*
 * The bot room: Kal (Kalshi, Bitcoin 15-minute markets) and Poly (Polymarket, weather markets)
 * as pixel-art robots. Drawn at 128x80 "pixels" and scaled up crisp; text is drawn at full
 * resolution on top. Their mood follows the real numbers (BotRoom.update), they chat in speech
 * bubbles built from those numbers, and clicking/tapping a bot makes it jump and quote a stat.
 * Pauses when off screen or in a background tab; reduced-motion users get a still scene.
 */
(function () {
  const GW = 128, GH = 80, FLOOR = 70;
  const reduce = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const pct = (v) => v == null ? "—" : (v >= 0 ? "+" : "−") + Math.abs(v * 100).toFixed(Math.abs(v) < 0.1 ? 2 : 1) + "%";
  const pick = (a) => a[Math.floor(Math.random() * a.length)];
  const rnd = (a, b) => a + Math.random() * (b - a);

  let root, cv, ctx, off, g, raf = 0, last = 0, visible = true, C = {};
  let stats = null;

  // ---------------------------------------------------------------- characters
  const kal = { id: "kal", name: "Kal", x: 15, y: 43, baseY: 43, vy: 0, jump: 0, act: "type", actT: 4, blink: 2, sweat: -1, wave: 0, tapIdx: 0 };
  const poly = { id: "poly", name: "Poly", x: 92, y: FLOOR - 19, baseY: FLOOR - 19, vy: 0, jump: 0, act: "look", actT: 3, tx: 92, blink: 3, sweat: -1, wave: 0, step: 0, tapIdx: 0 };
  const bots = [kal, poly];
  // What the canvas shows: the whole room, or one bot's half of it on that bot's own page.
  const VIEWS = { all: { x: 0, y: 0, w: GW, h: GH }, kal: { x: 0, y: 4, w: 72, h: 76 }, poly: { x: 76, y: 4, w: 52, h: 76 } };
  let V = VIEWS.all, act = bots;

  // ---------------------------------------------------------------- props
  const tape = []; let tapeT = 0;
  for (let i = 0, v = 0; i < 44; i++) { v += rnd(-1, 1); tape.push(v); }
  const WEATHER = ["sun", "cloud", "rain", "wind"];
  let weather = pick(WEATHER), weatherT = rnd(14, 22), steamT = 0, plantT = 0, tempLevel = 0.55, tempTarget = 0.55;

  // ---------------------------------------------------------------- speech
  const bubbles = [];                // {bot, text, t, life}
  const queue = []; let talkT = 2.5;
  function say(bot, text, life) { // one bubble per bot at a time
    for (let i = bubbles.length - 1; i >= 0; i--) if (bubbles[i].bot === bot) bubbles.splice(i, 1);
    bubbles.push({ bot, text, t: 0, life: life || Math.max(3.2, text.length * 0.09) });
  }

  function countdown() {             // time to the next quarter hour, when a new BTC window opens
    const now = new Date(), s = 900 - ((now.getMinutes() % 15) * 60 + now.getSeconds());
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  }
  function since(b) { const d = new Date(b.inception); return `${MONTHS[d.getMonth()]} ${d.getDate()}`; }
  function sky() { return isNight() ? "clear night" : { sun: "sunny", cloud: "cloudy", rain: "raining", wind: "windy" }[weather]; }
  function isNight() { const h = new Date().getHours(); return h < 6 || h >= 19; }

  function beats() {
    if (!stats) return [[[kal, "booting up…"]], [[poly, "loading numbers…"]]];
    const k = stats.kal, p = stats.poly, out = [];
    if (k && k.stale) out.push([[kal, "zzz… (no fresh data)"]]);
    if (p && p.stale) out.push([[poly, "zzz… (no fresh data)"]]);
    if (k && !k.stale) {
      out.push([[kal, "watching the BTC tape…"]]);
      out.push([[kal, `next window opens in ${countdown()}`]]);
      out.push([[kal, `unit value ${k.uv.toFixed(4)} · ${pct(k.total)} since ${since(k)}`]]);
      out.push([[kal, `${k.trades} trades since ${since(k)}`]]);
      out.push([[kal, k.mood === "down" ? "rough stretch. sticking to the rules." : k.mood === "up" ? "another one settles. nice." : "quiet market. waiting."]]);
    }
    if (p && !p.stale) {
      out.push([[poly, "checking the skies in six cities…"]]);
      out.push([[poly, "fresh airport weather report just in"]]);
      out.push([[poly, `unit value ${p.uv.toFixed(4)} · ${pct(p.total)} since ${since(p)}`]]);
      out.push([[poly, p.mood === "down" ? "the weather was not on my side." : p.mood === "up" ? "slow and steady." : "nothing certain yet. waiting."]]);
    }
    if (k && p && !k.stale && !p.stale) {
      out.push([[kal, "how's the weather, poly?"], [poly, `${sky()} here. ${pct(p.total)} since ${since(p)}.`]]);
      out.push([[poly, "how's bitcoin, kal?"], [kal, k.mood === "down" ? `choppy. ${pct(k.d1 != null ? k.d1 : k.total)}${k.d1 != null ? " today" : " so far"}.` : k.mood === "up" ? "green. can't complain." : "flat. patience."]]);
      out.push([[kal, `${k.trades} trades for me. you?`], [poly, `${p.trades}. I only bet on sure things.`]]);
      if (k.mood === "down" && p.mood !== "down") out.push([[poly, "hang in there, kal."], [kal, "long game."]]);
    }
    const mine = out.filter((beat) => beat.every(([b]) => act.includes(b)));
    return mine.length ? mine : [[[act[0], "…"]]];
  }
  function nextTalk() {
    if (!queue.length) { const b = beats(); queue.push(...pick(b)); }
    const [bot, text] = queue.shift();
    if (bot.sleeping) { say(bot, "zzz…", 2.5); talkT = 3; return; }
    say(bot, text);
    if (queue.length) talkT = bubbles[bubbles.length - 1].life + 0.3;
    else talkT = bubbles[bubbles.length - 1].life + rnd(2.5, 5);
    if (Math.random() < 0.35 && queue.length) queue[0][0].wave = 0.8;   // reply with a little wave
  }
  function tapFacts(bot) {
    const s = stats && stats[bot.id];
    if (!s) return ["hi!"];
    return [
      `unit value ${s.uv.toFixed(4)}`,
      `${pct(s.total)} since ${since(s)}`,
      `24h ${pct(s.d1)} · 7d ${pct(s.d7)}`,
      `max drawdown ${pct(s.mdd)}`,
      `${s.trades} trades so far`,
      bot === kal ? `next window in ${countdown()}` : `it's ${sky()} at my window`,
    ];
  }

  // ---------------------------------------------------------------- drawing helpers
  const px = (x, y, w, h, c) => { g.fillStyle = c; g.fillRect(Math.round(x), Math.round(y), w, h); };

  function drawBot(b, color, dark) {
    const x = Math.round(b.x), y = Math.round(b.y), O = C.outline;
    const mood = b.sleeping ? "sleep" : b.mood || "flat";
    // antenna
    px(x + 6, y - 2, 1, 2, O);
    const glow = b.sleeping ? C.dim : (Math.floor(last / 600) % 2 ? color : C.glow);
    px(x + 5, y - 4, 3, 2, glow);
    // head
    px(x, y, 12, 9, O); px(x + 1, y + 1, 10, 7, color); px(x + 1, y + 1, 10, 1, C.shine);
    px(x + 2, y + 2, 8, 5, C.face);
    // eyes
    const E = C.eye;
    if (mood === "sleep" || b.blink < 0.12) { px(x + 3, y + 4, 2, 1, E); px(x + 7, y + 4, 2, 1, E); }
    else if (mood === "up") { px(x + 3, y + 3, 2, 1, E); px(x + 7, y + 3, 2, 1, E); px(x + 3, y + 4, 1, 1, E); px(x + 8, y + 4, 1, 1, E); }
    else if (mood === "down") { px(x + 3, y + 4, 2, 1, E); px(x + 7, y + 4, 2, 1, E); px(x + 4, y + 3, 1, 1, E); px(x + 7, y + 3, 1, 1, E); }
    else { px(x + 3, y + 3, 2, 2, E); px(x + 7, y + 3, 2, 2, E); }
    // mouth
    if (mood === "up") { px(x + 4, y + 5, 1, 1, E); px(x + 5, y + 6, 2, 1, E); px(x + 7, y + 5, 1, 1, E); }
    else if (mood === "down") { px(x + 4, y + 6, 1, 1, E); px(x + 5, y + 5, 2, 1, E); px(x + 7, y + 6, 1, 1, E); }
    else if (mood === "sleep") { px(x + 5, y + 6, 2, 1, E); }
    else px(x + 4, y + 6, 4, 1, E);
    // body
    px(x + 2, y + 9, 8, 7, O); px(x + 3, y + 10, 6, 5, dark);
    px(x + 5, y + 11, 2, 1, mood === "up" ? C.good : mood === "down" ? C.bad : mood === "sleep" ? C.dim : C.amber);
    // arms
    const tl = b.act === "type" && !b.sleeping ? (Math.floor(last / 140) % 2) : 0;
    const tr = b.act === "type" && !b.sleeping ? 1 - tl : 0;
    px(x + 1, y + 10 + tl, 1, 4, O);
    if (b.wave > 0) { const up = Math.floor(last / 160) % 2; px(x + 10, y + 5 + up, 1, 5, O); px(x + 10 + up, y + 4 + up, 1, 1, O); }
    else if (b.act === "sip") { px(x + 10, y + 8, 1, 3, O); px(x + 9, y + 7, 3, 2, C.mug); }
    else if (b.act === "check") { px(x + 10, y + 7, 1, 4, O); px(x + 11, y + 7, 1, 1, O); }
    else px(x + 10, y + 10 + tr, 1, 4, O);
    // legs (Kal's are under the desk)
    if (b === poly) {
      const walk = b.act === "walk" ? Math.floor(b.step) % 2 : 0;
      px(x + 3, y + 16, 2, 3 - walk, O); px(x + 7, y + 16, 2, 2 + walk, O);
    }
    // sweat drop when things are going badly
    if (b.sweat >= 0) px(x + 11, y + 1 + Math.floor(b.sweat * 6), 1, 2, C.sweat);
  }

  function drawScene() {
    g.clearRect(0, 0, GW, GH);
    const night = isNight();
    // floor: dotted, like the contour dots on the homepage figures
    for (let x = 1; x < GW; x += 3) px(x, FLOOR, 1, 1, C.dot);

    // wall screen with the BTC tape
    px(5, 7, 48, 29, C.outline); px(6, 8, 46, 27, C.screen);
    const up = tape[tape.length - 1] >= tape[0];
    let mn = Math.min(...tape), mx = Math.max(...tape); if (mx - mn < 1) mx = mn + 1;
    for (let i = 0; i < tape.length; i++) {
      const yy = 31 - Math.round(((tape[i] - mn) / (mx - mn)) * 16);
      px(7 + i, yy, 1, 1, up ? C.good : C.bad);
    }
    for (let x = 7; x < 51; x += 4) px(x, 33, 1, 1, C.grid);

    // desk, keyboard, mug
    px(4, 58, 48, 2, C.wood); px(4, 60, 48, 1, C.woodDark);
    px(7, 61, 2, FLOOR - 61, C.woodDark); px(47, 61, 2, FLOOR - 61, C.woodDark);
    px(13, 57, 14, 1, C.key);
    if (kal.act !== "sip") {
      px(38, 54, 4, 4, C.mug); px(42, 55, 1, 2, C.mug);
      if (!reduce) for (let i = 0; i < 2; i++) {
        const sy = 52 - ((steamT * 6 + i * 3) % 6);
        px(39 + ((Math.floor(steamT * 3) + i) % 2), sy, 1, 1, C.steam);
      }
    }

    // plant
    px(59, 63, 7, 7, C.pot); px(58, 62, 9, 1, C.potDark);
    const sway = reduce ? 0 : Math.round(Math.sin(plantT) * 0.8);
    px(62 + sway, 54, 1, 8, C.leaf); px(60 + sway, 56, 2, 1, C.leaf); px(63 + sway, 55, 2, 1, C.leaf);
    px(59 + sway, 58, 3, 1, C.leaf); px(63, 59, 3, 1, C.leaf); px(61 + sway, 52, 2, 2, C.leafLight);

    // window with the weather
    px(80, 8, 37, 30, C.outline);
    const skyC = night ? C.night : weather === "sun" ? C.skySun : weather === "rain" ? C.skyRain : C.skyCloud;
    px(81, 9, 35, 28, skyC);
    if (night) {
      px(105, 13, 4, 4, C.moon); px(107, 13, 2, 2, C.night);
      [[86, 14], [94, 11], [99, 20], [88, 26], [111, 27], [84, 32], [97, 30]].forEach(([sx, sy], i) => {
        if (reduce || (Math.floor(last / 400) + i) % 5) px(sx, sy, 1, 1, C.star);
      });
    } else {
      if (weather === "sun") { px(103, 13, 6, 6, C.sun); px(105, 11, 2, 1, C.sun); px(105, 20, 2, 1, C.sun); px(101, 15, 1, 2, C.sun); px(110, 15, 1, 2, C.sun); }
      const cx = 81 + ((last / 220) % 50) - 12;
      if (weather !== "sun") { cloud(cx, 14); cloud(cx + 24, 22); } else cloud(cx, 25);
      if (weather === "rain") for (let i = 0; i < 9; i++) {
        const rx = 83 + ((i * 7) % 32), ry = 20 + ((last / 40 + i * 9) % 16);
        px(rx, ry, 1, 2, C.rain);
      }
      if (weather === "wind") for (let i = 0; i < 4; i++) {
        const wx = 81 + ((last / 25 + i * 13) % 40) - 6, wy = 13 + i * 6;
        px(wx, wy, 6, 1, C.windLine);
      }
    }
    px(98, 9, 1, 28, C.outline); px(81, 22, 35, 1, C.outline);   // mullions
    px(79, 38, 39, 2, C.sill);

    // thermometer
    px(120, 13, 3, 22, C.outline); px(121, 14, 1, 20, C.glass);
    const lvl = Math.round(tempLevel * 18);
    px(121, 33 - lvl, 1, lvl + 1, C.hot); px(119, 34, 5, 4, C.outline); px(120, 35, 3, 2, C.hot);

    drawBot(kal, C.kal, C.kalDark);
    drawBot(poly, C.poly, C.polyDark);
    // Kal's chair back and the desk front hide his lower half
    px(4, 58, 48, 2, C.wood);
  }
  function cloud(x, y) { px(x + 2, y, 8, 3, C.cloud); px(x, y + 2, 13, 3, C.cloud); px(x + 4, y - 1, 4, 1, C.cloud); }

  function drawOverlay(scale, W) {
    const X = (gx) => (gx - V.x) * scale, Y = (gy) => (gy - V.y) * scale;
    const fs = Math.max(10, Math.min(13, scale * 2.6));
    ctx.font = `${fs}px ui-monospace, "SF Mono", Menlo, Consolas, monospace`;
    ctx.textBaseline = "top";
    // name labels under the bots, like the labels on the homepage figures
    ctx.fillStyle = `rgba(${C.ink},.55)`; ctx.textAlign = "center";
    for (const b of act) ctx.fillText(b.id, X(b.x + 6), Y(FLOOR + 2));
    // the BTC screen's corner text
    ctx.font = `${Math.max(9, fs - 2)}px ui-monospace, "SF Mono", Menlo, Consolas, monospace`;
    ctx.textAlign = "left"; ctx.fillStyle = "rgba(160, 255, 190, .8)";
    if (act.includes(kal)) {
      ctx.fillText("BTC 15m", X(8), Y(9));
      ctx.textAlign = "right"; ctx.fillText(countdown(), X(51), Y(9));
    }
    ctx.font = `${fs}px ui-monospace, "SF Mono", Menlo, Consolas, monospace`;
    // zzz for sleepers
    for (const b of act) if (b.sleeping) {
      ctx.fillStyle = `rgba(${C.ink},.6)`; ctx.textAlign = "left";
      const k = (last / 900) % 1;
      ctx.fillText("z", X(b.x + 12), Y(b.y - 2 - k * 6));
      ctx.fillText("Z", X(b.x + 15), Y(b.y - 8 - k * 6));
    }
    // speech bubbles
    for (const s of bubbles) {
      const a = Math.min(1, s.t * 4, (s.life - s.t) * 3);
      if (a <= 0) continue;
      const lines = wrap(s.text, Math.min(W * (act.length > 1 ? 0.62 : 0.86), 260));
      const lh = fs * 1.25, bw = Math.max(...lines.map((l) => ctx.measureText(l).width)) + 12, bh = lines.length * lh + 8;
      const hx = X(s.bot.x + 6), hy = Y(s.bot.y - 5);
      let bx = hx - bw / 2; bx = Math.max(2, Math.min(W - bw - 2, bx));
      const by = Math.max(2, hy - bh - 7);
      ctx.globalAlpha = a;
      ctx.fillStyle = `rgba(${C.paper},.96)`; ctx.strokeStyle = `rgba(${C.ink},.35)`; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.rect(Math.round(bx) + .5, Math.round(by) + .5, Math.round(bw), Math.round(bh)); ctx.fill(); ctx.stroke();
      const tx = Math.max(bx + 6, Math.min(bx + bw - 6, hx));
      ctx.beginPath(); ctx.moveTo(tx - 4, by + bh + .5); ctx.lineTo(tx, by + bh + 6); ctx.lineTo(tx + 4, by + bh + .5); ctx.fill();
      ctx.beginPath(); ctx.moveTo(tx - 4, by + bh + .5); ctx.lineTo(tx, by + bh + 6); ctx.lineTo(tx + 4, by + bh + .5); ctx.stroke();
      ctx.fillStyle = `rgba(${C.paper},.96)`; ctx.fillRect(tx - 3, by + bh - 1, 6, 2);
      ctx.fillStyle = `rgb(${C.ink})`; ctx.textAlign = "left";
      lines.forEach((l, i) => ctx.fillText(l, bx + 6, by + 5 + i * lh));
      ctx.globalAlpha = 1;
    }
  }
  function wrap(text, maxW) {
    const words = text.split(" "), lines = []; let cur = "";
    for (const w of words) {
      const t = cur ? cur + " " + w : w;
      if (ctx.measureText(t).width > maxW && cur) { lines.push(cur); cur = w; } else cur = t;
    }
    if (cur) lines.push(cur);
    return lines;
  }

  // ---------------------------------------------------------------- simulation
  function tick(dt) {
    tapeT += dt; steamT += dt; plantT += dt * 1.6;
    if (tapeT > 0.45) {
      tapeT = 0; tape.shift();
      const drift = stats && stats.kal ? (stats.kal.mood === "up" ? 0.12 : stats.kal.mood === "down" ? -0.12 : 0) : 0;
      tape.push(tape[tape.length - 1] + rnd(-1, 1) + drift);
    }
    weatherT -= dt; if (weatherT < 0) { weather = pick(WEATHER.filter((w) => w !== weather)); weatherT = rnd(16, 28); }
    tempLevel += (tempTarget - tempLevel) * Math.min(1, dt * 0.8);

    for (const b of bots) {
      b.blink -= dt; if (b.blink < -0.1) b.blink = rnd(2, 5);
      if (b.wave > 0) b.wave -= dt;
      // jumping (taps, and the occasional happy hop)
      if (b.jump > 0 || b.y < b.baseY) {
        b.vy += 120 * dt; b.y += b.vy * dt;
        if (b.y >= b.baseY) { b.y = b.baseY; b.vy = 0; b.jump = 0; }
      }
      if (!b.sleeping && b.mood === "up" && b.y === b.baseY && Math.random() < dt * 0.06) hop(b, 22);
      if (!b.sleeping && b.mood === "down") {
        if (b.sweat >= 0) { b.sweat += dt * 0.7; if (b.sweat > 1) b.sweat = -1; }
        else if (Math.random() < dt * 0.12) b.sweat = 0;
      } else b.sweat = -1;
    }

    // Kal: types, sips coffee now and then
    kal.actT -= dt;
    if (kal.actT < 0) {
      if (kal.act === "type" && Math.random() < 0.35 && !kal.sleeping) { kal.act = "sip"; kal.actT = 2.2; }
      else { kal.act = kal.sleeping ? "rest" : "type"; kal.actT = rnd(4, 9); }
    }
    // Poly: looks out of the window, walks over to the thermometer, comes back
    poly.actT -= dt;
    if (poly.act === "walk") {
      const d = poly.tx - poly.x, sp = 14 * dt;
      poly.step += dt * 6;
      if (Math.abs(d) <= sp) { poly.x = poly.tx; poly.act = poly.tx >= 104 ? "check" : "look"; poly.actT = rnd(2.5, 5); if (poly.act === "check") tempTarget = rnd(0.3, 0.85); }
      else poly.x += Math.sign(d) * sp;
    } else if (poly.actT < 0 && !poly.sleeping) {
      poly.tx = poly.act === "check" ? rnd(82, 96) : Math.random() < 0.5 ? 106 : rnd(82, 98);
      poly.act = "walk";
    }

    for (const s of bubbles) s.t += dt;
    for (let i = bubbles.length - 1; i >= 0; i--) if (bubbles[i].t > bubbles[i].life) bubbles.splice(i, 1);
    talkT -= dt; if (talkT < 0) nextTalk();
  }
  function hop(b, v) { if (b.y === b.baseY) { b.vy = -v; b.jump = 1; } }

  function frame(t) {
    raf = 0;
    const dt = Math.min(0.1, (t - (frame.prev || t)) / 1000); frame.prev = t; last = t;
    tick(dt);
    render();
    if (visible && !document.hidden && !reduce) raf = requestAnimationFrame(frame);
  }
  function render() {
    const r = root.getBoundingClientRect(), D = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.round(r.width * D), h = Math.round(r.height * D);
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
    drawScene();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(off, V.x, V.y, V.w, V.h, 0, 0, w, h);
    ctx.setTransform(D, 0, 0, D, 0, 0);
    drawOverlay(r.width / V.w, r.width);
  }
  function start() { if (!raf && !reduce) { frame.prev = 0; raf = requestAnimationFrame(frame); } }

  function colors() {
    const cs = getComputedStyle(document.documentElement);
    const v = (n) => cs.getPropertyValue(n).trim();
    const dark = document.documentElement.getAttribute("data-theme") === "dark";
    C = {
      ink: v("--ink"), paper: v("--paper"),
      outline: dark ? "#cfcfd4" : "#1d1d1f", dot: dark ? "rgba(232,232,232,.35)" : "rgba(0,0,0,.3)",
      kal: v("--kal"), kalDark: dark ? "#3c5aa6" : "#35529a", poly: v("--poly"), polyDark: "#a8661a",
      shine: "rgba(255,255,255,.35)", face: "#14202b", eye: "#8ff0ff", glow: "#fff6b0", dim: "#555b63",
      good: "#3ddc84", bad: "#ff5a4f", amber: "#ffb020", sweat: "#7fd1ff", mug: "#e9e9ec",
      steam: dark ? "rgba(232,232,232,.5)" : "rgba(0,0,0,.25)", key: "#3a3a40",
      screen: "#0d1612", grid: "rgba(160,255,190,.18)", wood: "#c98f5a", woodDark: "#8a5a32",
      pot: "#c0643a", potDark: "#8f4426", leaf: "#3e9b4f", leafLight: "#6cc46e",
      skySun: "#9fd3ff", skyCloud: "#b7c4d1", skyRain: "#8796a8", night: "#1d2747",
      sun: "#ffd34d", cloud: "#f4f6f8", rain: "#3f7fd0", windLine: "rgba(255,255,255,.85)",
      moon: "#f3f0c8", star: "#ffffff", sill: dark ? "#6b6b70" : "#9a9aa0", glass: "#e8eef2", hot: "#e0483a",
    };
  }

  // ---------------------------------------------------------------- input
  function onTap(e) {
    const r = root.getBoundingClientRect();
    const gx = V.x + ((e.clientX - r.left) / r.width) * V.w, gy = V.y + ((e.clientY - r.top) / r.height) * V.h;
    let hit = null, best = 1e9;
    for (const b of act) {
      const cx = b.x + 6, cy = b.y + 9, d = Math.hypot(gx - cx, (gy - cy) * 0.8);
      if (d < 16 && d < best) { best = d; hit = b; }
    }
    if (!hit) return;
    if (hit.sleeping) { say(hit, "zzz… (waiting for fresh data)", 3); return; }
    hop(hit, 34);
    const facts = tapFacts(hit);
    say(hit, facts[hit.tapIdx % facts.length], 3.4);
    hit.tapIdx++;
    talkT = Math.max(talkT, 4);
    if (reduce) render();
  }

  // ---------------------------------------------------------------- public API
  window.BotRoom = {
    init(el, opts) {
      root = el;
      const only = opts && opts.only;
      if (only === "kal" || only === "poly") {
        V = VIEWS[only]; act = [only === "kal" ? kal : poly];
        root.style.aspectRatio = V.w + " / " + V.h;
      }
      cv = document.createElement("canvas"); cv.setAttribute("aria-hidden", "true");
      root.appendChild(cv);
      ctx = cv.getContext("2d");
      off = document.createElement("canvas"); off.width = GW; off.height = GH;
      g = off.getContext("2d");
      colors();
      root.addEventListener("click", onTap);
      new ResizeObserver(() => { if (reduce || !raf) render(); }).observe(root);
      if ("IntersectionObserver" in window) {
        new IntersectionObserver((es) => { visible = es[0].isIntersecting; if (visible) start(); }).observe(root);
      }
      document.addEventListener("visibilitychange", () => { if (!document.hidden) start(); });
      last = performance.now();
      if (reduce) { say(act[0], "hi! tap me.", 99); render(); } else start();
    },
    update(s) {               // s: {kal: {...}, poly: {...}} with uv, total, d1, d7, mdd, trades, inception, stale
      stats = s;
      for (const b of bots) {
        const x = s[b.id];
        if (!x) continue;
        b.sleeping = !!x.stale;
        const ref = x.d1 != null && Math.abs(x.d1) >= 0.0005 ? x.d1 : x.total;
        x.mood = b.mood = ref > 0.0005 ? "up" : ref < -0.0005 ? "down" : "flat";
      }
      if (reduce) render();
    },
    restyle() { colors(); render(); },
  };
})();
