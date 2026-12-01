// Озвучка: сначала заранее записанный mp3 (audio/<id>.mp3), если его нет —
// голос браузера (speechSynthesis, американский английский).
// Список готовых mp3 лежит в audio/index.json (его пишет tools/generate_audio.py),
// поэтому за отсутствующими файлами приложение в сеть не ходит.

let available = new Set();
let current = null;
let voice = null;

export async function initAudio() {
  try {
    const r = await fetch('audio/index.json', { cache: 'no-cache' });
    if (r.ok) available = new Set(await r.json());
  } catch {
    /* озвучки ещё нет — будет голос браузера */
  }
  pickVoice();
  if ('speechSynthesis' in window) speechSynthesis.onvoiceschanged = pickVoice;
}

export const mp3Count = () => available.size;

function pickVoice() {
  if (!('speechSynthesis' in window)) return;
  const voices = speechSynthesis.getVoices().filter((v) => /^en[-_]US/i.test(v.lang));
  const preferred = ['Google US English', 'Samantha', 'Aria', 'Jenny', 'Ava', 'Allison', 'Zira'];
  voice = preferred.map((n) => voices.find((v) => v.name.includes(n))).find(Boolean) || voices[0] || null;
}

export function stopAudio() {
  if (current) {
    current.pause();
    current = null;
  }
  if ('speechSynthesis' in window) speechSynthesis.cancel();
}

// src = { id, text }. slow = медленнее (кнопка «черепаха»).
export function play(src, slow = false) {
  if (!src) return;
  stopAudio();
  if (src.id && available.has(src.id)) {
    const a = new Audio(`audio/${src.id}.mp3`);
    a.playbackRate = slow ? 0.7 : 1;
    current = a;
    a.play().catch(() => speak(src.text, slow));
    return;
  }
  speak(src.text, slow);
}

function speak(text, slow) {
  if (!('speechSynthesis' in window)) return;
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'en-US';
  if (voice) u.voice = voice;
  u.rate = slow ? 0.6 : 0.9;
  speechSynthesis.speak(u);
}

// ---------------------------------------------------- запись своего голоса
// Для режима «Повтори вслух»: записали — прослушали — сравнили с диктором.
// Запись живёт только в памяти, пока открыт экран, и никуда не сохраняется.
let recorder = null;
let lastUrl = null;

export const canRecord = () => !!(navigator.mediaDevices && window.MediaRecorder);

export async function startRecording() {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const parts = [];
  recorder = new MediaRecorder(stream);
  recorder.ondataavailable = (e) => parts.push(e.data);
  const done = new Promise((resolve) => {
    recorder.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      if (lastUrl) URL.revokeObjectURL(lastUrl);
      lastUrl = URL.createObjectURL(new Blob(parts, { type: recorder.mimeType }));
      resolve(lastUrl);
    };
  });
  recorder.start();
  return done;
}

export function stopRecording() {
  if (recorder && recorder.state === 'recording') recorder.stop();
}

export function playRecording() {
  if (!lastUrl) return;
  stopAudio();
  current = new Audio(lastUrl);
  current.play();
}

export function clearRecording() {
  if (lastUrl) URL.revokeObjectURL(lastUrl);
  lastUrl = null;
}
