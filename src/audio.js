// Procedural sound: engine drone, wind rush, stall horn and thumps.
// Pure WebAudio, no sound files. Must be started from a user click.

export class Audio {
  constructor() {
    this.ctx = null;
    this.muted = false;
  }

  start() {
    if (this.ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = new AC();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = 0.5;
    this.master.connect(ctx.destination);

    // Engine: two detuned saws through a low-pass, plus a pulsing "chug".
    this.engineGain = ctx.createGain();
    this.engineGain.gain.value = 0;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 600;
    this.engineFilter = lp;
    this.osc1 = ctx.createOscillator();
    this.osc2 = ctx.createOscillator();
    this.osc1.type = 'sawtooth';
    this.osc2.type = 'square';
    this.osc1.connect(lp);
    this.osc2.connect(lp);
    lp.connect(this.engineGain);
    this.engineGain.connect(this.master);
    this.osc1.start();
    this.osc2.start();

    // Wind: looped noise through a band-pass.
    const noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    this.noiseBuffer = noise;
    const src = ctx.createBufferSource();
    src.buffer = noise;
    src.loop = true;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 800;
    bp.Q.value = 0.6;
    this.windFilter = bp;
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0;
    src.connect(bp);
    bp.connect(this.windGain);
    this.windGain.connect(this.master);
    src.start();

    // Stall horn.
    this.horn = ctx.createOscillator();
    this.horn.type = 'square';
    this.horn.frequency.value = 520;
    this.hornGain = ctx.createGain();
    this.hornGain.gain.value = 0;
    this.horn.connect(this.hornGain);
    this.hornGain.connect(this.master);
    this.horn.start();

    // Rolling rumble on the ground.
    const rsrc = ctx.createBufferSource();
    rsrc.buffer = noise;
    rsrc.loop = true;
    const rlp = ctx.createBiquadFilter();
    rlp.type = 'lowpass';
    rlp.frequency.value = 140;
    this.rumbleGain = ctx.createGain();
    this.rumbleGain.gain.value = 0;
    rsrc.connect(rlp);
    rlp.connect(this.rumbleGain);
    this.rumbleGain.connect(this.master);
    rsrc.start();
  }

  toggleMute() {
    this.muted = !this.muted;
    if (this.master) this.master.gain.value = this.muted ? 0 : 0.5;
    return this.muted;
  }

  update(fm) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const tm = fm.telemetry;
    const rpm = tm.rpm;
    const f = 20 + rpm / 28;
    this.osc1.frequency.setTargetAtTime(f, t, 0.08);
    this.osc2.frequency.setTargetAtTime(f * 0.5 + 1.5, t, 0.08);
    this.engineFilter.frequency.setTargetAtTime(300 + fm.throttle * 900, t, 0.1);
    const cough = fm.coughTimer > 0 ? 0.3 : 1;
    this.engineGain.gain.setTargetAtTime(rpm > 0 ? (0.05 + fm.throttle * 0.09) * cough : 0, t, 0.05);

    const v = tm.airspeed;
    this.windGain.gain.setTargetAtTime(Math.min(0.35, (v * v) / 9000), t, 0.2);
    this.windFilter.frequency.setTargetAtTime(400 + v * 15, t, 0.2);

    const beep = tm.stallWarning ? 0.06 : 0;
    this.hornGain.gain.setTargetAtTime(beep, t, 0.02);

    const roll = tm.onGround ? Math.min(0.5, tm.groundSpeed / 30) : 0;
    this.rumbleGain.gain.setTargetAtTime(roll, t, 0.05);
  }

  /** Woof. `count` barks in a row. */
  bark(count = 1) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    for (let i = 0; i < count; i++) {
      const t = ctx.currentTime + i * 0.28 + Math.random() * 0.05;
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(520 + Math.random() * 60, t);
      osc.frequency.exponentialRampToValueAtTime(260, t + 0.13);
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 900;
      bp.Q.value = 1.2;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.35, t + 0.015);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
      osc.connect(bp);
      bp.connect(g);
      g.connect(this.master);
      osc.start(t);
      osc.stop(t + 0.18);
    }
  }

  /** A thump for touchdowns and strikes. strength 0..1 */
  thump(strength) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 180 + strength * 400;
    const g = ctx.createGain();
    const t = ctx.currentTime;
    g.gain.setValueAtTime(Math.min(1, 0.2 + strength), t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.35);
    src.connect(lp);
    lp.connect(g);
    g.connect(this.master);
    src.start(t);
    src.stop(t + 0.4);
  }
}
