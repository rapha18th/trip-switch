// Trip Switch: all sound, synthesized with Web Audio. No files. No voices. Sound is state.
//
// export function createAudio() -> { unlock(), play(name, opts?), setLoad(fraction), setMuted(bool), muted, stop(name) }
// Names: on, off, refuse, riskFill, trip, lost, restore, arrive, leave, gasIgnite, kettleDone,
// bell, tick, carol. Older names still play: ready, chime, kettle (kettleDone), risk (riskFill),
// click (on). Any other name is a silent no-op.
// play('arrive', { g }) picks one of two sleigh-bell colours by the group id.
// play('riskFill', { ms }) sets the fill length (default 700). stop('riskFill') ends it early.
//
// The hum is a low bed pitched to the street load: setLoad(load / cap). Silent at 0 (pass 0 when
// the street is dark) and when muted. A trip cuts it and holds two seconds of quiet.
// One-shots go through a limiter: at most two at once. trip, lost, arrive and leave pre-empt.

const KEY = 'ts.muted';
const PRE = new Set(['trip', 'lost', 'arrive', 'leave', 'restore']);
const QUIET_MS = 2000; // after a trip, only the loss, switch clicks and the restore sound
const QUIET_OK = new Set(['lost', 'on', 'off', 'refuse', 'gasIgnite', 'restore', 'trip']);
const ALIAS = { kettle: 'kettleDone', risk: 'riskFill', click: 'on' };

function readMuted() {
  try { return localStorage.getItem(KEY) === '1'; } catch { return false; }
}
function writeMuted(m) {
  try { localStorage.setItem(KEY, m ? '1' : '0'); } catch { /* private mode */ }
}

export function createAudio() {
  let ctx = null;
  let master = null, out = null, noise = null, meter = null;
  let hum = null;
  let muted = readMuted();
  let load = 0;
  let humCutUntil = 0;
  let quietUntil = 0;
  let tripAt = -1;
  const active = []; // { name, end, gain }

  function build() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    ctx = new AC();
    out = ctx.createDynamicsCompressor();
    out.threshold.value = -12; out.knee.value = 6; out.ratio.value = 12; out.attack.value = 0.003; out.release.value = 0.2;
    master = ctx.createGain();
    master.gain.value = muted ? 0 : 0.6;
    master.connect(out); out.connect(ctx.destination);
    meter = ctx.createAnalyser(); meter.fftSize = 512;
    out.connect(meter);
    noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    buildHum();
    document.addEventListener('visibilitychange', onVis);
    return true;
  }
  function onVis() {
    if (!ctx) return;
    if (document.hidden) ctx.suspend().catch(() => {});
    else ctx.resume().catch(() => {});
  }

  // A transformer hum: a 50 Hz family through a low-pass. Pitch and level rise with the load.
  // Small speakers drop the fundamental, so the second and third harmonics carry it.
  function buildHum() {
    const g = ctx.createGain(); g.gain.value = 0;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 420; lp.Q.value = 0.7;
    lp.connect(g); g.connect(master);
    const lfo = ctx.createOscillator(); lfo.frequency.value = 6;
    const oscs = [['sawtooth', 1, 0.45], ['sine', 2, 0.8], ['sine', 3, 0.5]].map(([type, mult, amp]) => {
      const o = ctx.createOscillator(); o.type = type; o.frequency.value = 50 * mult;
      const a = ctx.createGain(); a.gain.value = amp;
      const depth = ctx.createGain(); depth.gain.value = 0;
      lfo.connect(depth); depth.connect(o.frequency);
      o.connect(a); a.connect(lp); o.start();
      return { o, depth, mult };
    });
    lfo.start();
    hum = { gain: g, oscs, lp };
    applyHum();
  }
  function humTarget(f) {
    if (!(f > 0.03)) return { g: 0, hz: 46, wob: 0, cut: 300 };
    const x = Math.min(1, f);
    const g = 0.006 + 0.05 * x * x + (f > 1 ? 0.012 : 0);
    const hz = 46 + 22 * x; // 46 Hz idle to 68 Hz at the line
    const wob = f > 0.88 ? Math.min(1, (f - 0.88) / 0.12) * 1.2 : 0;
    return { g, hz, wob, cut: 300 + 500 * x };
  }
  function applyHum() {
    if (!ctx || !hum) return;
    const now = ctx.currentTime;
    const at = Math.max(now, humCutUntil);
    const { g, hz, wob, cut } = humTarget(muted ? 0 : load);
    const p = hum.gain.gain;
    p.cancelScheduledValues(now);
    if (at > now) p.setValueAtTime(0, now);
    p.setTargetAtTime(g, at, 0.25);
    hum.lp.frequency.setTargetAtTime(cut, now, 0.3);
    for (const o of hum.oscs) {
      o.o.frequency.cancelScheduledValues(now);
      o.o.frequency.setTargetAtTime(hz * o.mult, now, 0.4);
      o.depth.gain.setTargetAtTime(wob * o.mult, now, 0.3);
    }
  }
  function cutHum(hold) {
    if (!hum) return;
    const now = ctx.currentTime;
    humCutUntil = now + hold;
    const p = hum.gain.gain;
    p.cancelScheduledValues(now);
    p.setValueAtTime(p.value, now);
    p.linearRampToValueAtTime(0, now + 0.02);
    applyHum();
  }

  // ---------- building blocks ----------
  function voice(name, dur) {
    const g = ctx.createGain(); g.gain.value = 1; g.connect(master);
    active.push({ name, end: ctx.currentTime + dur, gain: g });
    return g;
  }
  function tone(dest, type, f, t0, dur, peak, { attack = 0.005, f1 = null, curve = 'exp' } = {}) {
    const o = ctx.createOscillator(); o.type = type; o.frequency.setValueAtTime(f, t0);
    if (f1 != null) o.frequency.exponentialRampToValueAtTime(f1, t0 + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(peak, t0 + attack);
    if (curve === 'exp') g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    else g.gain.linearRampToValueAtTime(0, t0 + dur);
    o.connect(g); g.connect(dest);
    o.start(t0); o.stop(t0 + dur + 0.05);
    return { o, g };
  }
  function burst(dest, t0, dur, type, freq, q, peak, { attack = 0.002 } = {}) {
    const s = ctx.createBufferSource(); s.buffer = noise;
    const fl = ctx.createBiquadFilter(); fl.type = type; fl.frequency.setValueAtTime(freq, t0); fl.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(peak, t0 + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + Math.max(dur, attack + 0.002));
    s.connect(fl); fl.connect(g); g.connect(dest);
    s.start(t0, Math.random() * 1.5); s.stop(t0 + dur + 0.05);
    return { s, fl, g };
  }
  function fmBell(dest, t0, peak, f = 880, len = 2.5) {
    const car = ctx.createOscillator(); car.frequency.value = f;
    const mf = f * 1.4;
    const mod = ctx.createOscillator(); mod.frequency.value = mf;
    const idx = ctx.createGain();
    idx.gain.setValueAtTime(2 * mf, t0);
    idx.gain.exponentialRampToValueAtTime(1, t0 + len);
    mod.connect(idx); idx.connect(car.frequency);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(peak, t0 + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + len);
    car.connect(g); g.connect(dest);
    car.start(t0); mod.start(t0); car.stop(t0 + len + 0.1); mod.stop(t0 + len + 0.1);
  }
  // a wall switch: a sharp tick and a short body. High for on, low for off.
  function clack(d, t, body, bright, peak) {
    burst(d, t, 0.005, 'bandpass', bright, 1.2, peak, { attack: 0.0004 });
    tone(d, 'sine', body, t, 0.035, peak * 0.5, { attack: 0.0006, f1: body * 0.6 });
    burst(d, t + 0.018, 0.004, 'bandpass', bright * 0.7, 1.4, peak * 0.4, { attack: 0.0004 });
  }

  // ---------- recipes: (dest, t0, opts) -> seconds the voice holds a limiter slot ----------
  const R = {
    on(d, t) { clack(d, t, 1400, 3600, 0.4); return 0.06; },
    off(d, t) { clack(d, t, 420, 1300, 0.38); return 0.06; },
    // the thumb springs back: a dull thunk
    refuse(d, t) {
      tone(d, 'sine', 150, t, 0.16, 0.42, { f1: 70, attack: 0.002 });
      burst(d, t, 0.06, 'lowpass', 420, 0.8, 0.3, { attack: 0.002 });
      tone(d, 'square', 98, t + 0.005, 0.07, 0.05, { attack: 0.002 });
      return 0.2;
    },
    // hold to risk it: a rising buzz that fills with the red bar
    riskFill(d, t, o = {}) {
      const len = Math.max(0.2, (Number(o.ms) || 700) / 1000);
      const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.setValueAtTime(500, t);
      lp.frequency.exponentialRampToValueAtTime(2400, t + len); lp.connect(d);
      const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.07, t + len * 0.9); g.gain.linearRampToValueAtTime(0, t + len + 0.04);
      g.connect(lp);
      for (const det of [0, 7]) {
        const os = ctx.createOscillator(); os.type = 'sawtooth';
        os.frequency.setValueAtTime(110 + det, t); os.frequency.exponentialRampToValueAtTime(330 + det, t + len);
        os.connect(g); os.start(t); os.stop(t + len + 0.06);
      }
      return len + 0.05;
    },
    // sparks, the breaker's clunk, then the hum is gone for two seconds of quiet
    trip(d, t) {
      cutHum(QUIET_MS / 1000 + 0.3);
      quietUntil = ctx.currentTime + QUIET_MS / 1000;
      tripAt = t;
      for (let i = 0; i < 9; i++) {
        const at = t + Math.random() * 0.22;
        burst(d, at, 0.004 + Math.random() * 0.012, 'bandpass', 2500 + Math.random() * 3500, 1.1, 0.18 + Math.random() * 0.25, { attack: 0.0006 });
      }
      const c = t + 0.12;
      tone(d, 'square', 140, c, 0.25, 0.3, { f1: 38, attack: 0.002 });
      tone(d, 'sine', 70, c, 0.4, 0.55, { f1: 36, attack: 0.002 });
      burst(d, c, 0.006, 'highpass', 2000, 0.7, 0.5, { attack: 0.0005 });
      burst(d, c, 0.14, 'lowpass', 300, 0.8, 0.35);
      return 0.7;
    },
    // a plate cracks: a sharp snap and a short ceramic ring
    lost(d, t) {
      burst(d, t, 0.012, 'highpass', 3200, 0.8, 0.55, { attack: 0.0004 });
      burst(d, t + 0.01, 0.09, 'bandpass', 5200, 3, 0.18, { attack: 0.001 });
      for (const [f, p] of [[2810, 0.05], [4170, 0.035], [6030, 0.02]]) tone(d, 'sine', f, t, 0.35, p, { attack: 0.001 });
      for (let i = 0; i < 4; i++) burst(d, t + 0.06 + i * 0.045 + Math.random() * 0.02, 0.01, 'bandpass', 3000 + Math.random() * 3000, 2, 0.12, { attack: 0.0005 });
      return 0.45;
    },
    // power returns house by house: six relay ticks 120 ms apart, then a soft lift
    restore(d, t) {
      for (let i = 0; i < 6; i++) burst(d, t + i * 0.12, 0.004, 'bandpass', 2200 + i * 180, 1.2, 0.22, { attack: 0.0004 });
      tone(d, 'triangle', 392, t + 0.72, 0.5, 0.1);
      tone(d, 'triangle', 587.33, t + 0.84, 0.7, 0.1);
      return 1.2;
    },
    // sleigh bells at the gate. Even groups ring with a small FM ping, odd groups jingle drier.
    arrive(d, t, o = {}) {
      const even = (Number(o.g) || 0) % 2 === 0;
      for (let i = 0; i < 6; i++) {
        const at = t + i * 0.025 + Math.random() * 0.006;
        const f = even ? 6000 + Math.random() * 3000 : 3000 + Math.random() * 2000;
        burst(d, at, even ? 0.06 : 0.035, 'bandpass', f, even ? 9 : 5, even ? 0.22 : 0.26, { attack: 0.001 });
      }
      if (even) fmBell(d, t + 0.02, 0.03, 2400, 0.6);
      return 0.45;
    },
    // a low door closing
    leave(d, t) {
      burst(d, t, 0.18, 'lowpass', 280, 0.9, 0.45, { attack: 0.004 });
      tone(d, 'sine', 110, t, 0.22, 0.4, { f1: 55, attack: 0.003 });
      burst(d, t + 0.09, 0.004, 'highpass', 2500, 0.7, 0.25, { attack: 0.0005 });
      return 0.4;
    },
    // three clicks, then the ring catches
    gasIgnite(d, t) {
      for (let i = 0; i < 3; i++) burst(d, t + i * 0.12, 0.003, 'highpass', 4000, 0.7, 0.3, { attack: 0.0004 });
      const n = burst(d, t + 0.32, 0.4, 'bandpass', 500, 1.2, 0.12, { attack: 0.12 });
      n.g.gain.cancelScheduledValues(t + 0.32);
      n.g.gain.setValueAtTime(0.0001, t + 0.32);
      n.g.gain.linearRampToValueAtTime(0.12, t + 0.44);
      n.g.gain.linearRampToValueAtTime(0.0001, t + 0.72);
      return 0.75;
    },
    // the kettle pops off: a click, then a short whistle
    kettleDone(d, t) {
      clack(d, t, 500, 1600, 0.35);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t + 0.12);
      g.gain.linearRampToValueAtTime(0.035, t + 0.3);
      g.gain.linearRampToValueAtTime(0, t + 0.95);
      g.connect(d);
      for (const det of [0, 11]) {
        const o = ctx.createOscillator(); o.type = 'sine';
        o.frequency.setValueAtTime(1500 + det, t + 0.12);
        o.frequency.exponentialRampToValueAtTime(2100 + det, t + 0.8);
        o.connect(g); o.start(t + 0.12); o.stop(t + 1);
      }
      return 0.7;
    },
    // one ding: a dish is ready
    ready(d, t) {
      tone(d, 'sine', 1318.5, t, 0.9, 0.12, { attack: 0.002 });
      tone(d, 'sine', 2637, t, 0.3, 0.025, { attack: 0.002 });
      return 0.6;
    },
    // FM dinner bell: three strikes 0.9 s apart, each a little quieter
    bell(d, t) {
      [0.13, 0.1, 0.08].forEach((p, i) => fmBell(d, t + i * 0.9, p));
      return 1.4;
    },
    // one soft strike: ten minutes to dinner
    chime(d, t) {
      fmBell(d, t, 0.07, 1046.5, 1.8);
      return 0.8;
    },
    // the results carol: E5 E5 E5 G5 on the bell
    carol(d, t) {
      [659.25, 659.25, 659.25, 783.99].forEach((f, i) => fmBell(d, t + i * 0.18, 0.08, f, i === 3 ? 1.6 : 0.9));
      return 1.2;
    },
    // a clock tick
    tick(d, t) {
      burst(d, t, 0.004, 'highpass', 3000, 0.7, 0.3, { attack: 0.0005 });
      tone(d, 'sine', 2400, t, 0.012, 0.05, { attack: 0.0005, curve: 'lin' });
      return 0.05;
    },
  };

  function running() {
    return ctx && ctx.state === 'running';
  }

  const api = {
    unlock() {
      try {
        if (!ctx && !build()) return false;
        if (ctx.state === 'suspended' && !document.hidden) ctx.resume().catch(() => {});
        return true;
      } catch { return false; }
    },
    play(name, opts) {
      if (!running() || muted) return false;
      name = ALIAS[name] || name;
      const fn = R[name];
      if (typeof fn !== 'function') return false;
      const now = ctx.currentTime;
      if (now < quietUntil && !QUIET_OK.has(name)) return false;
      // the limiter: at most two one-shots at once
      for (let i = active.length - 1; i >= 0; i--) if (active[i].end <= now) active.splice(i, 1);
      if (active.length >= 2) {
        if (!PRE.has(name)) return false;
        let victim = active.findIndex((a) => !PRE.has(a.name));
        if (victim < 0) victim = 0;
        const v = active.splice(victim, 1)[0];
        v.gain.gain.cancelScheduledValues(now);
        v.gain.gain.setValueAtTime(v.gain.gain.value, now);
        v.gain.gain.linearRampToValueAtTime(0, now + 0.03);
      }
      // the plate cracks as the dark reaches it, a beat after the breaker
      let t = now + 0.01;
      if (name === 'lost' && tripAt >= 0 && now - tripAt < 0.35) t = Math.max(t, tripAt + 0.45);
      const d = voice(name, 1);
      const busy = fn(d, t, opts || {});
      active[active.length - 1].end = t + busy;
      return true;
    },
    // end a held sound early (riskFill when the finger lifts)
    stop(name) {
      if (!ctx) return;
      name = ALIAS[name] || name;
      const now = ctx.currentTime;
      for (let i = active.length - 1; i >= 0; i--) {
        const a = active[i];
        if (a.name !== name || a.end <= now) continue;
        a.gain.gain.cancelScheduledValues(now);
        a.gain.gain.setValueAtTime(a.gain.gain.value, now);
        a.gain.gain.linearRampToValueAtTime(0, now + 0.03);
        active.splice(i, 1);
      }
    },
    setLoad(f) {
      load = Math.max(0, Math.min(1.25, Number(f) || 0));
      applyHum();
    },
    setMuted(m) {
      muted = !!m;
      writeMuted(muted);
      if (ctx && master) {
        const t = ctx.currentTime;
        master.gain.cancelScheduledValues(t);
        master.gain.setValueAtTime(master.gain.value, t);
        master.gain.linearRampToValueAtTime(muted ? 0 : 0.6, t + 0.05);
        if (muted) for (const a of active.splice(0)) { a.gain.gain.cancelScheduledValues(t); a.gain.gain.setValueAtTime(0, t + 0.06); }
      }
      applyHum();
    },
    get muted() { return muted; },
    set muted(m) { api.setMuted(m); },
    // tests: peak output level now (0 when silent)
    _level() {
      if (!meter) return 0;
      const a = new Float32Array(meter.fftSize);
      meter.getFloatTimeDomainData(a);
      let m = 0;
      for (const v of a) m = Math.max(m, Math.abs(v));
      return +m.toFixed(5);
    },
    _ctx() { return ctx; },
  };
  return api;
}
