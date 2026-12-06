/*
 * One turntable voice. The main thread sends the record's position (in revolutions) as the hand
 * moves it; the playhead chases that position through two smoothing stages and reads the sample
 * at whatever speed and direction that implies, which is exactly what makes a scratch sound like one.
 * Messages: {buf: Float32Array, rev: seconds per revolution}  {pos, gate}  {pos, snap: true}
 */
class ScratchVoice extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buf = null; this.rev = 1.8;
    this.target = 0; this.p1 = 0; this.p2 = 0; this.prev = 0; this.ready = false;
    this.gate = 0; this.gateT = 0; this.amp = 0;
    this.a = 1 - Math.exp(-1 / (0.008 * sampleRate));      // 8 ms per smoothing stage
    this.att = 1 - Math.exp(-1 / (0.004 * sampleRate));
    this.rel = 1 - Math.exp(-1 / (0.22 * sampleRate));
    this.ampK = 1 - Math.exp(-1 / (0.006 * sampleRate));
    this.port.onmessage = (e) => {
      const d = e.data;
      if (d.buf) { this.buf = d.buf; this.rev = d.rev || 1.8; }
      if (d.pos != null) {
        const p = d.pos * this.rev * sampleRate;
        this.target = p;
        if (!this.ready || d.snap) { this.p1 = this.p2 = this.prev = p; this.ready = true; }
      }
      if (d.gate != null) this.gateT = d.gate;
    };
  }
  process(_inputs, outputs) {
    const out = outputs[0];
    const ch0 = out[0];
    if (!ch0) return true;
    const b = this.buf;
    if (!b) { for (const c of out) c.fill(0); return true; }
    const L = b.length;
    for (let i = 0; i < ch0.length; i++) {
      this.p1 += (this.target - this.p1) * this.a;
      this.p2 += (this.p1 - this.p2) * this.a;
      const v = Math.abs(this.p2 - this.prev); this.prev = this.p2;
      this.amp += (Math.min(1, v * 1.4) - this.amp) * this.ampK;
      this.gate += (this.gateT - this.gate) * (this.gateT > this.gate ? this.att : this.rel);
      let x = this.p2 % L; if (x < 0) x += L;
      const i0 = x | 0, f = x - i0, s = b[i0] * (1 - f) + b[(i0 + 1) % L] * f;
      ch0[i] = s * this.amp * this.gate;
    }
    for (let c = 1; c < out.length; c++) out[c].set(ch0);
    return true;
  }
}
registerProcessor("scratch-voice", ScratchVoice);
