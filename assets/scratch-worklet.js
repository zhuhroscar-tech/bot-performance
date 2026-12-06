/*
 * One turntable voice. The main thread sends the record's position (in revolutions) and speed every
 * frame and on every hand movement; between messages the playhead keeps moving at that speed, and two
 * smoothing stages chase it. The loop is read at whatever speed and direction that implies: at 33 1/3
 * it plays the music, under a hand it scratches, as the motor stops it winds down.
 * Messages: {buf: Float32Array, rev: seconds per revolution, rate: the loop's sample rate}
 *           {pos, vel, gate, follow}   {pos, snap: true}
 */
class ScratchVoice extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buf = null; this.rev = 1.8; this.rate = sampleRate;
    this.target = 0; this.vel = 0; this.p1 = 0; this.p2 = 0; this.prev = 0; this.ready = false;
    this.gate = 0; this.gateT = 0; this.amp = 0;
    this.a = 1 - Math.exp(-1 / (0.008 * sampleRate));      // 8 ms per smoothing stage
    this.att = 1 - Math.exp(-1 / (0.01 * sampleRate));
    this.rel = 1 - Math.exp(-1 / (0.12 * sampleRate));
    this.ampK = 1 - Math.exp(-1 / (0.006 * sampleRate));
    this.port.onmessage = (e) => {
      const d = e.data;
      if (d.buf) { this.buf = d.buf; this.rev = d.rev || 1.8; this.rate = d.rate || sampleRate; }
      if (d.pos != null) {
        const p = d.pos * this.rev * this.rate, err = p - this.target;
        // under a hand, follow exactly; while the motor drives it, run free and drift back gently,
        // so frame-timing jitter never wobbles the pitch
        this.target += Math.abs(err) > 0.25 * this.rate ? err : err * (d.follow == null ? 1 : d.follow);
        this.vel = (d.vel || 0) * this.rev * this.rate / sampleRate;   // loop samples per output sample
        if (!this.ready || d.snap) { this.target = this.p1 = this.p2 = this.prev = p; this.ready = true; }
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
      this.target += this.vel;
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
