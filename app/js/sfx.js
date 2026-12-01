// Короткие звуки «верно / ошибка / урок пройден». Синтезируются на лету
// (Web Audio), файлов не нужно. Выключаются в профиле.
let ctx = null;
let enabled = true;

export const setSfx = (on) => { enabled = on; };

function tone(freq, start, dur, type = 'sine', vol = 0.18) {
  const t = ctx.currentTime + start;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + 0.015);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(ctx.destination);
  o.start(t);
  o.stop(t + dur + 0.02);
}

function ready() {
  if (!enabled) return false;
  try {
    ctx ||= new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === 'suspended') ctx.resume();
    return true;
  } catch {
    return false;
  }
}

export function sfxOk() {
  if (!ready()) return;
  tone(880, 0, 0.12, 'triangle');
  tone(1318.5, 0.09, 0.22, 'triangle');
}

export function sfxBad() {
  if (!ready()) return;
  tone(220, 0, 0.18, 'sawtooth', 0.08);
  tone(185, 0.12, 0.25, 'sawtooth', 0.08);
}

export function sfxDone() {
  if (!ready()) return;
  [523.3, 659.3, 784, 1046.5].forEach((f, i) => tone(f, i * 0.11, 0.3, 'triangle', 0.16));
}
