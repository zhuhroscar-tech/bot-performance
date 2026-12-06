/*
 * The two records' music, composed and rendered here (a Web Worker) so the page never stutters:
 *   Kal  - jungle: a chopped, crunchy amen-style break, a deep sub bassline, dark Fm9 pads,
 *          and an "aah" vocal stab to scratch.
 *   Poly - UK garage 2-step with swing: skippy kicks, layered claps, shuffled hats,
 *          a resonant "bwomp" bass, organ chord stabs and pitched vocal chops.
 * Both run at the same tempo (BPM below) and length, so the decks can be mixed beat for beat.
 * Nothing is sampled or downloaded: every sound is synthesised from oscillators and noise.
 * Posts {kal: {buf, rate, env, hop}, poly: {...}}; env is the loop's loudness, for the VU meters.
 */
"use strict";
var SR = 44100, TAU = Math.PI * 2;
var BPM = 140, BARS = 8;                         // both decks share tempo and length, so they blend
var seed = 20261206;
function rand() {                                  // small seeded PRNG: the same track every time
  seed = (seed + 0x6D2B79F5) | 0;
  var t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
function noise() { return rand() * 2 - 1; }
function N(sec) { return Math.max(1, Math.round(sec * SR)); }

// ------------------------------------------------------------------ DSP helpers
function biquad(x, type, f, q) {                  // RBJ filters, in place
  var w = TAU * Math.min(f, SR * 0.45) / SR, cs = Math.cos(w), al = Math.sin(w) / (2 * q);
  var b0, b1, b2, a0 = 1 + al, a1 = -2 * cs, a2 = 1 - al;
  if (type === "lp") { b0 = (1 - cs) / 2; b1 = 1 - cs; b2 = b0; }
  else if (type === "hp") { b0 = (1 + cs) / 2; b1 = -(1 + cs); b2 = b0; }
  else { b0 = al; b1 = 0; b2 = -al; }
  b0 /= a0; b1 /= a0; b2 /= a0; a1 /= a0; a2 /= a0;
  var x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (var i = 0; i < x.length; i++) {
    var v = b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x[i]; y2 = y1; y1 = v; x[i] = v;
  }
  return x;
}
function sat(x, d) { var k = Math.tanh(d); for (var i = 0; i < x.length; i++) x[i] = Math.tanh(x[i] * d) / k; return x; }
function normalize(x, peak) {
  var m = 0, i; for (i = 0; i < x.length; i++) m = Math.max(m, Math.abs(x[i]));
  if (m > 0) for (i = 0; i < x.length; i++) x[i] *= peak / m;
  return x;
}
function polyblep(t, dt) {
  if (t < dt) { t /= dt; return t + t - t * t - 1; }
  if (t > 1 - dt) { t = (t - 1) / dt; return t * t + t + t + 1; }
  return 0;
}
function place(buf, part, at, gain) {            // mix in at `at` seconds, wrapping round the loop
  var o = Math.round(at * SR), L = buf.length;
  for (var i = 0; i < part.length; i++) buf[(o + i) % L] += part[i] * gain;
}

// ------------------------------------------------------------------ drums
function kick(decay, sweep, base, click) {
  var n = N(decay * 3), o = new Float32Array(n), ph = 0;
  for (var i = 0; i < n; i++) {
    var t = i / SR; ph += (base + sweep * Math.exp(-t / 0.028)) / SR;
    o[i] = Math.sin(TAU * ph) * Math.exp(-t / decay) + click * noise() * Math.exp(-t / 0.0025);
  }
  return normalize(sat(o, 1.6), 1);
}
function snare(bright, decay) {
  var n = N(decay * 3.2), tone = new Float32Array(n), nz = new Float32Array(n), i;
  for (i = 0; i < n; i++) {
    var t = i / SR;
    tone[i] = Math.sin(TAU * (182 + 55 * Math.exp(-t / 0.012)) * t) * Math.exp(-t / 0.055);
    nz[i] = noise();
  }
  biquad(nz, "hp", 1100, 0.7); biquad(nz, "lp", bright, 0.7);
  for (i = 0; i < n; i++) nz[i] = 0.55 * tone[i] + 0.95 * nz[i] * Math.exp(-i / SR / decay);
  return normalize(sat(nz, 2.0), 1);
}
function metal(dur, decay, hp, mult) {           // 808-style cymbal: six detuned square waves
  var fr = [205.3, 304.4, 369.6, 522.7, 540, 800].map(function (f) { return f * mult; });
  var n = N(dur), o = new Float32Array(n), ph = fr.map(function () { return rand(); });
  for (var i = 0; i < n; i++) {
    var s = 0;
    for (var k = 0; k < 6; k++) { ph[k] += fr[k] / SR; if (ph[k] >= 1) ph[k] -= 1; s += ph[k] < 0.5 ? 1 : -1; }
    o[i] = s;
  }
  biquad(o, "hp", hp, 0.7); biquad(o, "hp", hp, 0.7);
  for (i = 0; i < n; i++) o[i] *= Math.exp(-i / SR / decay) * Math.min(1, i / SR / 0.0008);
  return normalize(o, 1);
}
function clap() {
  var n = N(0.32), o = new Float32Array(n), bursts = [0, 0.009, 0.018, 0.028];
  for (var i = 0; i < n; i++) {
    var t = i / SR, env = 0;
    bursts.forEach(function (b) { if (t >= b) env += Math.exp(-(t - b) / 0.0045); });
    if (t >= 0.028) env += 0.55 * Math.exp(-(t - 0.028) / 0.1);
    o[i] = noise() * env;
  }
  biquad(o, "bp", 1150, 1.1); biquad(o, "hp", 500, 0.7);
  return normalize(o, 1);
}
function rim() {
  var n = N(0.07), o = new Float32Array(n);
  for (var i = 0; i < n; i++) { var t = i / SR; o[i] = 0.6 * Math.sin(TAU * 1650 * t) * Math.exp(-t / 0.012) + noise() * Math.exp(-t / 0.005); }
  biquad(o, "bp", 1900, 2);
  return normalize(o, 1);
}
function shaker() {
  var n = N(0.08), o = new Float32Array(n);
  for (var i = 0; i < n; i++) { var t = i / SR; o[i] = noise() * Math.min(1, t / 0.006) * Math.exp(-t / 0.024); }
  biquad(o, "hp", 6500, 0.7);
  return normalize(o, 1);
}

// ------------------------------------------------------------------ tonal parts
function sub(f, dur, glide) {                    // sine sub, saturated so phone speakers still hear it
  var n = N(dur + 0.05), o = new Float32Array(n), ph = 0;
  for (var i = 0; i < n; i++) {
    var t = i / SR, ff = f * (1 - glide * Math.max(0, t - dur * 0.55) / dur);
    ph += ff / SR;
    var env = Math.min(1, t / 0.006) * (t < dur ? 1 : Math.exp(-(t - dur) / 0.015));
    o[i] = (Math.sin(TAU * ph) + 0.12 * Math.sin(2 * TAU * ph)) * env;
  }
  return sat(o, 2.4);
}
function saws(freqs, n, detune) {
  var o = new Float32Array(n);
  freqs.forEach(function (f) {
    [-detune, detune].forEach(function (d) {
      var ph = rand(), dt = f * (1 + d) / SR;
      for (var i = 0; i < n; i++) { ph += dt; if (ph >= 1) ph -= 1; o[i] += (2 * ph - 1) - polyblep(ph, dt); }
    });
  });
  return o;
}
function pad(freqs, dur) {                       // dark detuned-saw chord with a slowly opening filter
  var n = N(dur + 0.7), o = saws(freqs, n, 0.004), l1 = 0, l2 = 0;
  for (var i = 0; i < n; i++) {
    var t = i / SR, fc = 450 + 650 * (0.5 - 0.5 * Math.cos(TAU * Math.min(1, t / dur) * 0.5)), g = 1 - Math.exp(-TAU * fc / SR);
    l1 += (o[i] - l1) * g; l2 += (l1 - l2) * g;
    o[i] = l2 * Math.min(1, t / 0.4) * (t < dur ? 1 : Math.exp(-(t - dur) / 0.25));
  }
  return normalize(o, 1);
}
function reese(f, dur) {                       // two detuned saws, low-passed: the bassline's mid layer
  var n = N(dur + 0.04), o = saws([f], n, 0.006), l1 = 0, g = 1 - Math.exp(-TAU * 700 / SR);
  for (var i = 0; i < n; i++) { var t = i / SR; l1 += (o[i] - l1) * g; o[i] = l1 * Math.min(1, t / 0.01) * (t < dur ? 1 : Math.exp(-(t - dur) / 0.02)); }
  return normalize(o, 1);
}
function organ(freqs, dur) {                     // short house-organ stab
  var P = [1, 2, 3, 4, 6, 8], W = [1, 0.7, 0.45, 0.35, 0.2, 0.12], n = N(dur + 0.04), o = new Float32Array(n);
  freqs.forEach(function (f) {
    P.forEach(function (p, k) {
      if (f * p > SR * 0.4) return;
      var w = TAU * f * p / SR, ph = rand() * TAU;
      for (var i = 0; i < n; i++) o[i] += W[k] * Math.sin(ph + w * i) * (k === 2 ? 1 + 1.5 * Math.exp(-i / SR / 0.01) : 1);
    });
  });
  for (var i = 0; i < n; i++) { var t = i / SR; o[i] *= Math.min(1, t / 0.003) * Math.exp(-t / (dur * 0.55)) * (t < dur ? 1 : Math.exp(-(t - dur) / 0.01)); }
  return normalize(o, 1);
}
function bwomp(f, dur) {                         // UKG bass: saw+square through a resonant filter that snaps shut
  var n = N(dur + 0.04), o = new Float32Array(n), ph = 0, low = 0, band = 0, q = 1 / 3.2;
  for (var i = 0; i < n; i++) {
    var t = i / SR, dt = f / SR; ph += dt; if (ph >= 1) ph -= 1;
    var x = 0.7 * ((2 * ph - 1) - polyblep(ph, dt)) + 0.3 * (ph < 0.5 ? 1 : -1);
    var fc = 200 + 1500 * Math.exp(-t / 0.085), F = 2 * Math.sin(Math.PI * fc / SR);
    low += F * band; var high = x - low - q * band; band += F * high;
    var env = Math.min(1, t / 0.004) * (t < dur ? 1 : Math.exp(-(t - dur) / 0.02));
    o[i] = (low + 0.45 * Math.sin(TAU * f * t)) * env;
  }
  return normalize(sat(o, 1.8), 1);
}
function vowel(dur, f0, F, fall) {               // sung vowel: band-limited saw through formant filters
  var n = N(dur), src = new Float32Array(n), ph = 0, i;
  for (i = 0; i < n; i++) {
    var t = i / SR, f = f0 * (1 + 0.016 * Math.sin(TAU * 5.5 * t)) * (1 - (fall || 0) * t / dur), dt = f / SR;
    ph += dt; if (ph >= 1) ph -= 1;
    src[i] = (2 * ph - 1) - polyblep(ph, dt) + 0.03 * noise();
  }
  var out = new Float32Array(n);
  F.forEach(function (fm) {
    var y = biquad(Float32Array.from(src), "bp", fm[0], fm[0] / fm[1]);
    for (var i = 0; i < n; i++) out[i] += fm[2] * y[i];
  });
  for (i = 0; i < n; i++) out[i] *= Math.min(1, i / SR / 0.012, (n - i) / SR / 0.05);
  return normalize(out, 1);
}
var AH = [[730, 90, 1], [1090, 110, 0.5], [2440, 160, 0.28], [3400, 260, 0.12]];
var OOH = [[380, 80, 1], [900, 100, 0.35], [2400, 160, 0.18]];
var YEH = [[530, 90, 1], [1840, 120, 0.45], [2480, 160, 0.2]];

function grid(bpm, bars, swing) {
  var s16 = 60 / bpm / 4;
  return { s16: s16, bar: 16 * s16, len: bars * 16 * s16,
           at: function (bar, step) { return (bar * 16 + step) * s16 + (step % 2 ? swing * s16 : 0); } };
}
function finish(drums, music) {
  sat(drums, 1.5);
  var L = drums.length, out = new Float32Array(L);
  for (var i = 0; i < L; i++) out[i] = drums[i] * 0.7 + music[i];
  normalize(out, 1); sat(out, 1.25);
  normalize(out, 0.89);
  var hop = 1024, env = new Float32Array(Math.ceil(L / hop)), m = 0;
  for (var k = 0; k < env.length; k++) {
    var s = 0, c = 0;
    for (var j = k * hop; j < Math.min(L, (k + 1) * hop); j++) { s += out[j] * out[j]; c++; }
    env[k] = Math.sqrt(s / c); m = Math.max(m, env[k]);
  }
  for (k = 0; k < env.length; k++) env[k] /= m;
  return { buf: out, rate: SR, env: env, hop: hop };
}

// ------------------------------------------------------------------ Kal: jungle
function jungle() {
  var G = grid(BPM, BARS, 0), L = N(G.len), dr = new Float32Array(L), mu = new Float32Array(L);
  var K = kick(0.15, 125, 47, 0.3), S = snare(9500, 0.08), GS = snare(7000, 0.04), RD = metal(0.7, 0.24, 4200, 2.2), HC = metal(0.1, 0.02, 7500, 3.1);
  var A = { K: [0, 2, 10, 11], S: [4, 12], G: [7, 9, 15] },
      B = { K: [0, 2, 10], S: [4, 12, 14], G: [7, 9] },
      C = { K: [0, 2, 10], S: [4, 12, 13, 14, 15], G: [7, 9] },
      D = { K: [0, 2, 6], S: [4, 8, 9, 10, 11, 12, 13, 14, 15], G: [] };
  [A, B, A, C, A, B, A, D].forEach(function (p, bar) {
    p.K.forEach(function (s) { place(dr, K, G.at(bar, s), 0.95); });
    p.S.forEach(function (s, k) {
      var roll = p === D && s >= 8 ? 0.3 + 0.07 * (s - 8) : p === C && s >= 13 ? 0.5 + 0.12 * (s - 13) : 0.8;
      place(dr, S, G.at(bar, s), roll);
    });
    p.G.forEach(function (s) { place(dr, GS, G.at(bar, s), 0.3); });
    for (var s = 0; s < 16; s++) {
      if (s % 2 === 0) place(dr, RD, G.at(bar, s), s % 4 === 0 ? 0.36 : 0.24);
      else place(dr, HC, G.at(bar, s), 0.14 + 0.06 * rand());
    }
  });
  // sub bassline, F minor
  var F1 = 43.65, Ab1 = 51.91, Bb1 = 58.27, C2 = 65.41, Db2 = 69.3, Eb2 = 77.78;
  var line = [[0, 6, F1], [8, 3, F1], [12, 4, Ab1], [16, 8, Db2], [26, 6, C2],
              [32, 6, F1], [40, 3, F1], [44, 4, Eb2], [48, 8, Db2], [56, 4, C2], [60, 4, Bb1]];
  [0, 64].forEach(function (off) {
    line.forEach(function (nt) {
      place(mu, sub(nt[2], nt[1] * G.s16, 0.06), (off + nt[0]) * G.s16, 0.36);
      place(mu, reese(nt[2] * 2, nt[1] * G.s16), (off + nt[0]) * G.s16, 0.11);   // an octave up, so phones hear the line
    });
  });
  // pads, two bars each
  var chords = [[174.61, 207.65, 261.63, 311.13, 392.0], [138.59, 174.61, 207.65, 261.63, 311.13],
                [155.56, 207.65, 233.08, 277.18, 349.23], [130.81, 155.56, 196.0, 233.08, 293.66]];
  chords.forEach(function (ch, k) { place(mu, pad(ch, 2 * G.bar), G.at(2 * k, 0), 0.14); });
  // the "aah" to scratch
  place(mu, vowel(0.17, 174.61, AH, 0.05), G.at(3, 14), 0.3);
  place(mu, vowel(0.45, 174.61, AH, 0.1), G.at(7, 12), 0.34);
  place(mu, vowel(0.12, 207.65, AH, 0), G.at(5, 3), 0.2);
  return finish(dr, mu);
}

// ------------------------------------------------------------------ Poly: UK garage
function garage() {
  var G = grid(BPM, BARS, 0.2), L = N(G.len), dr = new Float32Array(L), mu = new Float32Array(L);
  var K = kick(0.22, 95, 48, 0.15), CL = clap(), OH = metal(0.32, 0.09, 4800, 2.6), CH = metal(0.08, 0.016, 5500, 3), RM = rim(), SH = shaker();
  var A = { K: [0, 10], R: [7, 15] }, B = { K: [0, 7, 10], R: [3, 14] }, Z = { K: [0, 10, 13], R: [7] };
  [A, B, A, B, A, B, A, Z].forEach(function (p, bar) {
    p.K.forEach(function (s) { place(dr, K, G.at(bar, s), 0.8); });
    [4, 12].forEach(function (s) { place(dr, CL, G.at(bar, s), 0.75); });
    if (p === Z) place(dr, CL, G.at(bar, 15), 0.25);
    p.R.forEach(function (s) { place(dr, RM, G.at(bar, s), 0.28); });
    for (var s = 0; s < 16; s++) {
      if (s % 4 === 2) place(dr, OH, G.at(bar, s), 0.4);
      else place(dr, CH, G.at(bar, s), (s % 2 ? 0.2 : 0.3) + 0.06 * rand());
      place(dr, SH, G.at(bar, s), 0.1 + 0.05 * rand());
    }
  });
  // chords, two bars each: Dm9, Gm9, Bbmaj7, A7sus4
  var chords = [[146.83, 174.61, 220.0, 261.63, 329.63], [196.0, 233.08, 293.66, 349.23, 440.0],
                [116.54, 146.83, 174.61, 220.0, 293.66], [110.0, 146.83, 164.81, 196.0, 261.63]];
  var roots = [[73.42, 73.42, 110.0, 73.42, 65.41], [98.0, 98.0, 73.42, 98.0, 87.31],
               [58.27, 58.27, 87.31, 58.27, 65.41], [55.0, 55.0, 82.41, 55.0, 98.0]];
  var bassSteps = [[0, 3], [3, 1], [6, 2], [10, 2], [13, 3]];
  for (var bar = 0; bar < 8; bar++) {
    var k = bar >> 1, ch = chords[k];
    bassSteps.forEach(function (bs, j) { place(mu, bwomp(roots[k][j], bs[1] * G.s16 * 0.92), G.at(bar, bs[0]), 0.4); });
    (bar % 2 ? [2, 7, 10, 14] : [3, 6, 11, 14]).forEach(function (s) { place(mu, organ(ch, 0.15), G.at(bar, s), 0.26); });
  }
  // vocal chops on the off-beats
  [[1, 12, 440.0, OOH, 0.12], [1, 14, 523.25, OOH, 0.1], [1, 15, 587.33, YEH, 0.2],
   [3, 11, 392.0, YEH, 0.12], [3, 14, 440.0, OOH, 0.22],
   [5, 12, 440.0, OOH, 0.12], [5, 14, 523.25, OOH, 0.1], [5, 15, 587.33, YEH, 0.2],
   [7, 6, 349.23, YEH, 0.12], [7, 10, 392.0, OOH, 0.14], [7, 13, 440.0, YEH, 0.3]].forEach(function (v) {
    place(mu, vowel(v[4], v[2], v[3], 0.02), G.at(v[0], v[1]), 0.22);
  });
  return finish(dr, mu);
}

function build() {
  var kal = jungle(), poly = garage();
  kal.bpm = poly.bpm = BPM;
  return { kal: kal, poly: poly };
}
if (typeof self !== "undefined" && typeof document === "undefined" && typeof postMessage === "function") {
  self.onmessage = function () {
    var r = build();
    postMessage(r, [r.kal.buf.buffer, r.kal.env.buffer, r.poly.buf.buffer, r.poly.env.buffer]);
  };
}
if (typeof module !== "undefined") module.exports = { build: build, SR: SR };
