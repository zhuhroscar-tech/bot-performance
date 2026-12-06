/*
 * Sound for the two decks. Each record carries a loop of music (Kal: jungle, Poly: UK garage),
 * composed in a background worker (assets/music.js). A voice per deck reads the loop wherever the
 * record is (assets/scratch-worklet.js; ScriptProcessor fallback): spinning at 33 1/3 plays the
 * track, a hand on the record scratches it, stopping the motor winds it down like a real deck.
 * Browsers only allow audio after a touch or click, so nothing plays until then.
 *   Scratch.unlock()                          from a pointerdown / click
 *   Scratch.set(id, revs, revsPerSec, gate, held)  every frame and on pointer moves; gate = channel level 0..1
 *   Scratch.snap(id, revs)                    after a jump (tab was hidden)
 *   Scratch.level(id, revs)                   loudness of the music at that point, 0..1, for the meters
 *   Scratch.playing() / muted() / setMuted(bool) / onChange(fn)
 */
(function () {
  "use strict";
  var REV = 1.8;                                   // seconds of music per revolution at 33 1/3 rpm
  var WORKLET_URL = "assets/scratch-worklet.js?v=7", MUSIC_URL = "assets/music.js?v=7";
  var ac = null, master = null, voices = {}, last = {}, tracks = null, isMuted = false, fns = [];
  try { isMuted = localStorage.getItem("sound") === "off"; } catch (e) {}
  function changed() { fns.forEach(function (f) { try { f(); } catch (e) {} }); }

  // compose the music now, in the background, so it's ready by the first touch
  try {
    var w = new Worker(MUSIC_URL);
    w.onmessage = function (e) { tracks = e.data; w.terminate(); connect(); };
    w.onerror = function () { w.terminate(); };
    w.postMessage("go");
  } catch (e) {}

  function scriptVoice(t) {      // same algorithm as the worklet, for browsers without AudioWorklet
    var sr = ac.sampleRate, buf = t.buf, L = buf.length;
    var st = { target: 0, vel: 0, p1: 0, p2: 0, prev: 0, ready: false, gate: 0, gateT: 0, amp: 0 };
    var a = 1 - Math.exp(-1 / (0.008 * sr)), att = 1 - Math.exp(-1 / (0.01 * sr)), rel = 1 - Math.exp(-1 / (0.12 * sr)), ampK = 1 - Math.exp(-1 / (0.006 * sr));
    var sp = ac.createScriptProcessor(1024, 1, 1);
    sp.onaudioprocess = function (e) {
      var out = e.outputBuffer.getChannelData(0);
      for (var i = 0; i < out.length; i++) {
        st.target += st.vel;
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
          var p = d.pos * REV * t.rate, err = p - st.target;
          st.target += Math.abs(err) > 0.25 * t.rate ? err : err * (d.follow == null ? 1 : d.follow);
          st.vel = (d.vel || 0) * REV * t.rate / sr;
          if (!st.ready || d.snap) { st.target = st.p1 = st.p2 = st.prev = p; st.ready = true; }
        }
        if (d.gate != null) st.gateT = d.gate;
      }
    };
  }

  var connecting = false;
  function connect() {                             // needs both the audio context and the music
    if (!ac || !tracks || connecting || voices.kal) return;
    connecting = true;
    var useWorklet = !!(ac.audioWorklet && window.AudioWorkletNode);
    var ready = useWorklet ? ac.audioWorklet.addModule(WORKLET_URL).then(function () { return true; }, function () { return false; }) : Promise.resolve(false);
    ready.then(function (ok) {
      ["kal", "poly"].forEach(function (id) {
        var t = tracks[id];
        if (ok) {
          var node = new AudioWorkletNode(ac, "scratch-voice", { numberOfInputs: 0, outputChannelCount: [1] });
          node.port.postMessage({ buf: t.buf, rev: REV, rate: t.rate });
          node.connect(master);
          voices[id] = { post: function (d) { node.port.postMessage(d); } };
        } else voices[id] = scriptVoice(t);
        var l = last[id]; if (l) voices[id].post({ pos: l.pos, vel: l.vel, gate: l.gate, snap: true });
      });
      changed();
    });
  }

  function unlock() {
    if (isMuted) return;
    if (!ac) {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      try { if (navigator.audioSession) navigator.audioSession.type = "playback"; } catch (e) {}  // play with the iPhone ring switch on silent
      try { ac = new AC({ latencyHint: "interactive" }); } catch (e) { ac = new AC(); }
      master = ac.createGain();
      master.gain.value = 0.75;
      var comp = ac.createDynamicsCompressor();
      master.connect(comp); comp.connect(ac.destination);
      ac.onstatechange = changed;
      connect();
    }
    if (ac.state !== "running") ac.resume().then(changed, changed);
    changed();
  }

  window.Scratch = {
    unlock: unlock,
    set: function (id, pos, vel, gate, held) {
      last[id] = { pos: pos, vel: vel, gate: gate };
      if (voices[id]) voices[id].post({ pos: pos, vel: vel, gate: gate, follow: held ? 1 : 0.06 });
    },
    snap: function (id, pos) {
      last[id] = { pos: pos, vel: 0, gate: 0 };
      if (voices[id]) voices[id].post({ pos: pos, vel: 0, gate: 0, snap: true });
    },
    level: function (id, pos) {
      var t = tracks && tracks[id];
      if (!t) return 0;
      var L = t.buf.length, x = (pos * REV * t.rate) % L; if (x < 0) x += L;
      return t.env[Math.min(t.env.length - 1, Math.floor(x / t.hop))];
    },
    playing: function () { return !!(ac && ac.state === "running" && !isMuted && voices.kal); },
    muted: function () { return isMuted; },
    setMuted: function (m) {
      isMuted = !!m;
      try { localStorage.setItem("sound", m ? "off" : "on"); } catch (e) {}
      if (master) master.gain.setTargetAtTime(m ? 0 : 0.75, ac.currentTime, 0.03);
      if (!m) unlock();
      changed();
    },
    onChange: function (f) { fns.push(f); }
  };
})();
