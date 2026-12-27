// Tiny Web Audio synth: every sound is generated in code, so there are no audio files to load.
let ctx = null;
let master = null;
let muted = (() => { try { return localStorage.getItem('muted') === '1'; } catch { return false; } })();

function audio() {
  if (!ctx) {
    const Context = window.AudioContext || window.webkitAudioContext;
    if (!Context) return null;
    ctx = new Context();
    master = ctx.createGain();
    master.gain.value = 0.55;
    const comp = ctx.createDynamicsCompressor();
    master.connect(comp).connect(ctx.destination);
  }
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}

// Browsers only allow audio after a user gesture, so unlock on the first interaction.
for (const type of ['pointerdown', 'keydown']) addEventListener(type, () => { if (!muted) audio(); }, { once: true, capture: true });

function tone({ freq, to = freq, type = 'sine', at = 0, dur = 0.2, gain = 0.3, attack = 0.005 }) {
  const t = ctx.currentTime + at;
  const osc = ctx.createOscillator(), amp = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t);
  if (to !== freq) osc.frequency.exponentialRampToValueAtTime(to, t + dur);
  amp.gain.setValueAtTime(0.0001, t);
  amp.gain.exponentialRampToValueAtTime(gain, t + attack);
  amp.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  osc.connect(amp).connect(master);
  osc.start(t);
  osc.stop(t + dur + 0.02);
}

let noiseBuffer = null;
function noise({ at = 0, dur = 0.08, gain = 0.3, freq = 1800, q = 1, type = 'bandpass' }) {
  if (!noiseBuffer) {
    noiseBuffer = ctx.createBuffer(1, ctx.sampleRate * 0.5, ctx.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  }
  const t = ctx.currentTime + at;
  const src = ctx.createBufferSource(), filter = ctx.createBiquadFilter(), amp = ctx.createGain();
  src.buffer = noiseBuffer;
  filter.type = type;
  filter.frequency.value = freq;
  filter.Q.value = q;
  amp.gain.setValueAtTime(gain, t);
  amp.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(filter).connect(amp).connect(master);
  src.start(t);
  src.stop(t + dur + 0.02);
}

// A wooden "thock" like a piece set down on a board.
const thock = (pitch = 1, gain = 1) => {
  noise({ dur: 0.05, gain: 0.35 * gain, freq: 2400 * pitch, q: 2.5 });
  tone({ freq: 190 * pitch, to: 120 * pitch, type: 'triangle', dur: 0.12, gain: 0.45 * gain });
};

const arpeggio = (notes, { step = 0.09, type = 'triangle', dur = 0.35, gain = 0.22, at = 0 } = {}) =>
  notes.forEach((freq, i) => tone({ freq, type, at: at + i * step, dur, gain }));

const SOUNDS = {
  click: () => tone({ freq: 1400, to: 1100, type: 'sine', dur: 0.05, gain: 0.08 }),
  select: () => { noise({ dur: 0.03, gain: 0.15, freq: 3200, q: 3 }); tone({ freq: 620, type: 'sine', dur: 0.07, gain: 0.1 }); },
  move: () => thock(1),
  opponentMove: () => thock(0.82, 0.85),
  // Capture = a sharper hit followed by a shimmering sweep for the transformation.
  capture: () => {
    noise({ dur: 0.09, gain: 0.45, freq: 1400, q: 1.2 });
    tone({ freq: 150, to: 70, type: 'triangle', dur: 0.18, gain: 0.5 });
    tone({ freq: 420, to: 1260, type: 'sine', at: 0.06, dur: 0.32, gain: 0.12, attack: 0.04 });
    arpeggio([880, 1175, 1568], { at: 0.1, step: 0.05, type: 'sine', dur: 0.25, gain: 0.07 });
  },
  promote: () => { thock(1); arpeggio([523, 659, 784, 1047], { at: 0.06, step: 0.07, dur: 0.45, gain: 0.16 }); },
  start: () => arpeggio([392, 587], { step: 0.12, type: 'sine', dur: 0.5, gain: 0.18 }),
  win: () => { arpeggio([523, 659, 784, 1047], { step: 0.11, dur: 0.6, gain: 0.2 }); tone({ freq: 1319, type: 'sine', at: 0.44, dur: 0.9, gain: 0.1, attack: 0.03 }); },
  lose: () => arpeggio([392, 349, 311, 262], { step: 0.16, type: 'sine', dur: 0.6, gain: 0.18 }),
  draw: () => arpeggio([440, 440 * 1.5], { step: 0.2, type: 'sine', dur: 0.7, gain: 0.16 }),
  tick: () => tone({ freq: 1900, type: 'square', dur: 0.03, gain: 0.035 }),
  solved: () => arpeggio([659, 784, 1047], { step: 0.09, dur: 0.5, gain: 0.18 })
};

export function playSound(name) {
  if (muted || !SOUNDS[name] || !audio()) return;
  SOUNDS[name]();
}

export const isMuted = () => muted;

export function setMuted(value) {
  muted = value;
  try { localStorage.setItem('muted', value ? '1' : '0'); } catch {}
  if (!value) audio();
}
