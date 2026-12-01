// Модель прогресса: что хранится и как меняется. Без чтения/записи на диск
// (это в storage.js), чтобы логику можно было проверять автотестами.
import { newCard, review } from './srs.js';

export const PROGRESS_VERSION = 1;
const KEEP_DAYS = 60; // история XP по дням хранится не дольше 60 дней

export function emptyProgress() {
  return {
    v: PROGRESS_VERSION,
    updated: 0,
    level: null,          // A1..B2 после теста или выбора
    placement: null,      // { day, level }
    xp: 0,
    streak: { count: 0, last: null, best: 0 },
    days: {},             // { номер дня: XP за день }
    done: {},             // { id урока: день прохождения }
    srs: {},              // { id слова: [коробка, день показа] }
    settings: { autoplay: true },
  };
}

// Серия дней: занимался сегодня — серия продолжается; пропустил день — с нуля.
export function touchStreak(p, today) {
  const s = p.streak;
  if (s.last === today) return;
  s.count = s.last === today - 1 ? s.count + 1 : 1;
  s.last = today;
  s.best = Math.max(s.best, s.count);
}

export function currentStreak(p, today) {
  const s = p.streak;
  return s.last === today || s.last === today - 1 ? s.count : 0;
}

export function addXp(p, amount, today) {
  p.xp += amount;
  p.days[today] = (p.days[today] || 0) + amount;
  for (const d of Object.keys(p.days)) {
    if (Number(d) < today - KEEP_DAYS) delete p.days[d];
  }
  touchStreak(p, today);
}

// Итог урока: отмечаем урок, слова уходят в повторение, начисляем XP.
// results: { idСлова: true/false } — справился ли со словом в уроке.
export function completeLesson(p, lessonId, results, mistakes, today) {
  const firstTime = !p.done[lessonId];
  p.done[lessonId] = today;
  for (const [id, ok] of Object.entries(results)) {
    if (!p.srs[id]) p.srs[id] = newCard(today, ok);
  }
  const xp = (firstTime ? 10 : 5) + (mistakes === 0 ? 5 : 0);
  addXp(p, xp, today);
  return xp;
}

export function reviewCard(p, id, known, today) {
  p.srs[id] = review(p.srs[id], known, today);
}

// Проверка импортированного файла: похож ли он на наш прогресс.
export function sanitizeProgress(raw) {
  if (!raw || typeof raw !== 'object' || raw.v !== PROGRESS_VERSION) return null;
  if (typeof raw.srs !== 'object' || typeof raw.done !== 'object') return null;
  return { ...emptyProgress(), ...raw, streak: { ...emptyProgress().streak, ...raw.streak } };
}

// Telegram CloudStorage принимает значения до 4096 символов,
// поэтому длинный прогресс режем на куски и склеиваем обратно.
export const CHUNK = 4000;
export function toChunks(p) {
  const s = JSON.stringify(p);
  const out = [];
  for (let i = 0; i < s.length; i += CHUNK) out.push(s.slice(i, i + CHUNK));
  return out;
}
export function fromChunks(chunks) {
  return JSON.parse(chunks.join(''));
}
