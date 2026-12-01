// Мелкие помощники, которые нужны всем модулям. Без обращения к странице,
// поэтому их можно проверять автотестами в Node.

export const LEVELS = ['A1', 'A2', 'B1', 'B2'];
export const levelIndex = (lv) => Math.max(0, LEVELS.indexOf(lv));

// Номер дня по местному времени (сутки начинаются в полночь у пользователя).
// Удобно для расписания повторений: «через 3 дня» = day + 3.
export function dayNumber(date = new Date()) {
  return Math.floor((date.getTime() - date.getTimezoneOffset() * 60000) / 86400000);
}

// Предсказуемый генератор случайных чисел (для тестов). В приложении — Math.random.
export function seededRandom(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffle(arr, rand = Math.random) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function sample(arr, n, rand = Math.random) {
  return shuffle(arr, rand).slice(0, n);
}

// Приводим фразу к виду для сравнения: регистр, апострофы, знаки препинания.
export function normalize(s) {
  return String(s)
    .toLowerCase()
    .replace(/[’‘`]/g, "'")
    .replace(/[^a-z0-9' ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Расстояние Левенштейна: сколько букв нужно поправить, чтобы получить другое слово.
export function editDistance(a, b) {
  const dp = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j];
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return dp[b.length];
}

export function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// Делим список на части примерно равного размера (не больше size).
export function chunkEven(arr, size) {
  if (!arr.length) return [];
  const n = Math.ceil(arr.length / size);
  const base = Math.floor(arr.length / n);
  let extra = arr.length % n;
  const out = [];
  let i = 0;
  for (let k = 0; k < n; k++) {
    const len = base + (extra-- > 0 ? 1 : 0);
    out.push(arr.slice(i, i + len));
    i += len;
  }
  return out;
}
