/*
 * Scratch sound for the two decks, made entirely in the browser: each record gets a short loop
 * (a sung vowel, a chord stab, a few drum hits and vinyl crackle) synthesised at load, and a voice
 * that reads it wherever the record is (assets/scratch-worklet.js; ScriptProcessor fallback).
 * Audio starts only after a touch or click, as browsers require.
 *   Scratch.unlock()                 call from a pointerdown / pointerup
 *   Scratch.set(id, revolutions, gate)  every frame and on every pointer move
 *   Scratch.snap(id, revolutions)    after a jump (tab was hidden)
 *   Scratch.muted() / Scratch.setMuted(bool)
 */
(function () {
  "use strict";
  var REV = 1.8;                 // seconds per revolution at 33 1/3 rpm
  var LOOP = 2 * REV;            // sample length: two revolutions
  var WORKLET_URL = "assets/scratch-worklet.js?v=6";
  var ac = null, master = null, voices = {}, last = {}, isMuted = false;
  try { isMuted = localStorage.getItem("sound") === "off"; } catch (e) {}

  // ------------------------------------------------------------ synthesis helpers
  function polyblep(t, dt) {
    if (t < dt) { t /= dt; return t + t - t * t - 1; }
    if (t > 1 - dt) { t = (t - 1) / dt; return t * t + t + t + 1; }
    return 0;
  }
  function bandpass(x, sr, f, bw) {
    var w = 2 * Math.PI * f / sr, al = Math.sin(w) / (2 * (f / bw)), a0 = 1 + al;
    var b0 = al / a0, b2 = -al / a0, a1 = -2 * Math.cos(w) / a0, a2 = (1 - al) / a0;
    var y = new Float32Array(x.length), x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (var i = 0; i < x.length; i++) {
      var v = b0 * x[i] + b2 * x2 - a1 * y1 - a2 * y2;
      x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v;
    }
    return y;
  }
  function normalize(a, peak) {
    var m = 0; for (var i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i]));
    if (m > 0) for (i = 0; i < a.length; i++) a[i] *= peak / m;
    return a;
  }
  function envelope(a, sr, atk, rel) {
    var n = a.length, A = atk * sr, R = rel * sr;
    for (var i = 0; i < n; i++) a[i] *= Math.min(1, i / A, (n - i) / R);
    return a;
  }
  function vowel(sr, dur, f0, F, fall) {     // sung vowel: band-limited saw through formant filters
    var n = Math.round(dur * sr), src = new Float32Array(n), ph = 0;
    for (var i = 0; i < n; i++) {
      var t = i / sr, f = f0 * (1 + 0.018 * Math.sin(2 * Math.PI * 5.5 * t)) * (1 - (fall || 0) * t / dur), dt = f / sr;
      ph += dt; if (ph >= 1) ph -= 1;
      src[i] = (2 * ph - 1) - polyblep(ph, dt) + 0.03 * (Math.random() * 2 - 1);
    }
    var out = new Float32Array(n);
    F.forEach(function (fm) { var y = bandpass(src, sr, fm[0], fm[1]); for (var i = 0; i < n; i++) out[i] += fm[2] * y[i]; });
    return envelope(normalize(out, 1), sr, 0.015, 0.09);
  }
  function stab(sr, dur, freqs) {            // chord stab: saws through a closing low-pass
    var n = Math.round(dur * sr), out = new Float32Array(n), ph = freqs.map(function () { return Math.random(); }), lp = 0;
    for (var i = 0; i < n; i++) {
      var s = 0;
      for (var k = 0; k < freqs.length; k++) { var dt = freqs[k] / sr; ph[k] += dt; if (ph[k] >= 1) ph[k] -= 1; s += (2 * ph[k] - 1) - polyblep(ph[k], dt); }
      var fc = 600 + 3400 * Math.exp(-i / sr / 0.07), g = 1 - Math.exp(-2 * Math.PI * fc / sr);
      lp += (s - lp) * g; out[i] = lp;
    }
    return envelope(normalize(out, 1), sr, 0.004, 0.12);
  }
  function kick(sr) {
    var n = Math.round(0.32 * sr), out = new Float32Array(n), ph = 0;
    for (var i = 0; i < n; i++) { var t = i / sr; ph += (45 + 90 * Math.exp(-t / 0.035)) / sr; out[i] = Math.sin(2 * Math.PI * ph) * Math.exp(-t / 0.11); }
    return out;
  }
  function snare(sr) {
    var n = Math.round(0.22 * sr), noise = new Float32Array(n);
    for (var i = 0; i < n; i++) noise[i] = Math.random() * 2 - 1;
    var body = bandpass(noise, sr, 1900, 1800), out = new Float32Array(n);
    for (i = 0; i < n; i++) { var t = i / sr; out[i] = 1.6 * body[i] * Math.exp(-t / 0.06) + 0.6 * Math.sin(2 * Math.PI * 185 * t) * Math.exp(-t / 0.05); }
    return normalize(out, 1);
  }
  function hat(sr) {
    var n = Math.round(0.05 * sr), out = new Float32Array(n), prev = 0;
    for (var i = 0; i < n; i++) { var w = Math.random() * 2 - 1; out[i] = (w - prev) * Math.exp(-i / sr / 0.012); prev = w; }
    return normalize(out, 1);
  }
  function place(buf, part, at, gain, sr) {   // mix in, wrapping round the loop
    var o = Math.round(at * sr), L = buf.length;
    for (var i = 0; i < part.length; i++) buf[(o + i) % L] += part[i] * gain;
  }

  function synth(sr, id) {
    var L = Math.round(LOOP * sr), buf = new Float32Array(L), b = LOOP / 8, K = kick(sr), S = snare(sr), H = hat(sr);
    var i;
    if (id === "kal") {           // a low "aaah", a minor stab, a straight beat
      place(buf, vowel(sr, 1.5 * b, 128, [[730, 90, 1], [1090, 110, 0.5], [2440, 160, 0.28], [3400, 260, 0.12]], 0.06), 0, 0.85, sr);
      place(buf, vowel(sr, 0.55 * b, 142, [[730, 90, 1], [1090, 110, 0.5], [2440, 160, 0.28]], 0.12), 4.5 * b, 0.8, sr);
      place(buf, stab(sr, 0.36, [220, 261.6, 329.6]), 3 * b, 0.45, sr);
      place(buf, stab(sr, 0.3, [196, 246.9, 293.7]), 6.5 * b, 0.45, sr);
      [0, 2.5, 4, 5.5].forEach(function (k) { place(buf, K, k * b, 0.75, sr); });
      [2, 6].forEach(function (k) { place(buf, S, k * b, 0.45, sr); });
    } else {                      // a higher "oooh" and "eh", a major stab, a broken beat
      place(buf, vowel(sr, 1.2 * b, 196, [[350, 80, 1], [800, 100, 0.4], [2400, 160, 0.2], [3300, 260, 0.08]], -0.04), 0, 0.85, sr);
      place(buf, vowel(sr, 0.6 * b, 220, [[530, 90, 1], [1840, 120, 0.45], [2480, 160, 0.2]], 0.1), 4 * b, 0.8, sr);
      place(buf, stab(sr, 0.3, [293.7, 370, 440]), 2.5 * b, 0.45, sr);
      place(buf, stab(sr, 0.36, [329.6, 415.3, 493.9]), 6.5 * b, 0.45, sr);
      [0, 3, 4.75].forEach(function (k) { place(buf, K, k * b, 0.75, sr); });
      [2, 6].forEach(function (k) { place(buf, S, k * b, 0.45, sr); });
    }
    for (i = 0; i < 16; i++) place(buf, H, (i + 0.5) * b / 2, 0.12, sr);
    for (i = 0; i < L; i++) {      // vinyl: hiss and crackle
      buf[i] += 0.004 * (Math.random() * 2 - 1);
      if (Math.random() < 28 / sr) { var a = (0.04 + Math.random() * 0.2) * (Math.random() < 0.5 ? -1 : 1); buf[i] += a; if (i + 1 < L) buf[i + 1] -= a * 0.6; }
    }
    return normalize(buf, 0.85);
  }

  // ------------------------------------------------------------ voices
  function scriptVoice(buf) {      // same algorithm as the worklet, for browsers without AudioWorklet
    var sr = ac.sampleRate, st = { target: 0, p1: 0, p2: 0, prev: 0, ready: false, gate: 0, gateT: 0, amp: 0 };
    var a = 1 - Math.exp(-1 / (0.008 * sr)), att = 1 - Math.exp(-1 / (0.004 * sr)), rel = 1 - Math.exp(-1 / (0.22 * sr)), ampK = 1 - Math.exp(-1 / (0.006 * sr));
    var sp = ac.createScriptProcessor(1024, 1, 1), L = buf.length;
    sp.onaudioprocess = function (e) {
      var out = e.outputBuffer.getChannelData(0);
      for (var i = 0; i < out.length; i++) {
        st.p1 += (st.target - st.p1) * a; st.p2 += (st.p1 - st.p2) * a;
        var v = Math.abs(st.p2 - st.prev); st.prev = st.p2;
        st.amp += (Math.min(1, v * 1.4) - st.amp) * ampK;
        st.gate += (st.gateT - st.gate) * (st.gateT > st.gate ? att : rel);
        var x = st.p2 % L; if (x < 0) x += L;
        var i0 = x | 0, f = x - i0;
        out[i] = (buf[i0] * (1 - f) + buf[(i0 + 1) % L] * f) * st.amp * st.gate;
      }
    };
    sp.connect(master);
    return {
      post: function (d) {
        if (d.pos != null) {
          var p = d.pos * REV * sr; st.target = p;
          if (!st.ready || d.snap) { st.p1 = st.p2 = st.prev = p; st.ready = true; }
        }
        if (d.gate != null) st.gateT = d.gate;
      }
    };
  }

  function build() {
    master = ac.createGain();
    master.gain.value = isMuted ? 0 : 0.9;
    var comp = ac.createDynamicsCompressor();
    master.connect(comp); comp.connect(ac.destination);
    var bufs = { kal: synth(ac.sampleRate, "kal"), poly: synth(ac.sampleRate, "poly") };
    var useWorklet = !!(ac.audioWorklet && window.AudioWorkletNode);
    var ready = useWorklet ? ac.audioWorklet.addModule(WORKLET_URL).then(function () { return true; }, function () { return false; }) : Promise.resolve(false);
    ready.then(function (ok) {
      Object.keys(bufs).forEach(function (id) {
        if (ok) {
          var node = new AudioWorkletNode(ac, "scratch-voice", { numberOfInputs: 0, outputChannelCount: [1] });
          node.port.postMessage({ buf: bufs[id], rev: REV });
          node.connect(master);
          voices[id] = { post: function (d) { node.port.postMessage(d); } };
        } else voices[id] = scriptVoice(bufs[id]);
        var l = last[id]; if (l) voices[id].post({ pos: l.pos, gate: l.gate, snap: true });
      });
    });
  }

  function unlock() {
    if (isMuted) return;
    if (!ac) {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      try { if (navigator.audioSession) navigator.audioSession.type = "playback"; } catch (e) {}  // play with the iPhone ring switch on silent
      try { ac = new AC({ latencyHint: "interactive" }); } catch (e) { ac = new AC(); }
      build();
    }
    if (ac.state !== "running") ac.resume();
  }

  window.Scratch = {
    unlock: unlock,
    set: function (id, pos, gate) {
      last[id] = { pos: pos, gate: gate };
      if (voices[id]) voices[id].post({ pos: pos, gate: gate });
    },
    snap: function (id, pos) {
      last[id] = { pos: pos, gate: 0 };
      if (voices[id]) voices[id].post({ pos: pos, gate: 0, snap: true });
    },
    muted: function () { return isMuted; },
    setMuted: function (m) {
      isMuted = !!m;
      try { localStorage.setItem("sound", m ? "off" : "on"); } catch (e) {}
      if (master) master.gain.setTargetAtTime(m ? 0 : 0.9, ac.currentTime, 0.02);
      if (!m) unlock();
    }
  };
})();
