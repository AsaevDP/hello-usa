// Курс по уровню: какие уроки и в каком порядке, и из чего состоит каждый урок.
import { LEVELS, chunkEven, levelIndex, sample, shuffle } from './util.js';
import {
  buildPhrase, choiceEnRu, choiceRuEn, fromWhyQuestion, listenChoice, readIpa, replyChoice, shadow, typeIn,
} from './exercises.js';

const TOPIC_ORDER = ['smalltalk', 'daily', 'housing', 'docs', 'work'];
const LESSON_SIZE = 6;
const CORE_SIZE = 10;

// Все уроки одного уровня: слова по темам вперемешку, после темы — её диалоги,
// между ними карточки «Почему так?».
function levelLessons(content, level, topicTitle) {
  const out = [];
  const chunks = {};
  for (const t of TOPIC_ORDER) {
    chunks[t] = chunkEven(content.items.filter((x) => x.topic === t && x.level === level), LESSON_SIZE);
  }
  const whys = content.why.filter((w) => w.level === level && (w.topic || 'why') === 'why');
  const rounds = Math.max(...Object.values(chunks).map((c) => c.length));
  let w = 0;
  for (let r = 0; r < rounds; r++) {
    for (const t of TOPIC_ORDER) {
      const c = chunks[t][r];
      if (c) {
        out.push({
          id: `v_${t}_${level}_${r + 1}`, kind: 'vocab', topic: t, level,
          title: `${topicTitle[t]} · ${r + 1}`, items: c.map((x) => x.id),
        });
      }
      if (r === chunks[t].length - 1) {
        for (const d of content.dialogues.filter((x) => x.topic === t && x.level === level)) {
          out.push({ id: `d_${d.id}`, kind: 'dialogue', topic: t, level, title: d.title, dialogue: d.id });
        }
      }
    }
    if (whys[w]) {
      const c = whys[w++];
      out.push({ id: `w_${c.id}`, kind: 'why', topic: 'why', level, title: c.title, why: c.id });
    }
  }
  while (whys[w]) {
    const c = whys[w++];
    out.push({ id: `w_${c.id}`, kind: 'why', topic: 'why', level, title: c.title, why: c.id });
  }
  return out;
}

// Особые блоки: проходят все, независимо от уровня, в начале курса.
export const SPECIAL_TOPICS = ['known', 'ipa', 'rescue', 'formulas'];

// Уроки одного особого блока: слова кусками + в конце его карточка-объяснение.
function specialLessons(content, topic, topicTitle) {
  const items = content.items.filter((x) => x.topic === topic);
  const out = chunkEven(items, LESSON_SIZE).map((c, i) => ({
    id: `v_${topic}_${i + 1}`, kind: 'vocab', topic, level: c[0].level,
    title: `${topicTitle[topic]} · ${i + 1}`, items: c.map((x) => x.id),
  }));
  for (const w of content.why.filter((x) => x.topic === topic)) {
    out.push({ id: `w_${w.id}`, kind: 'why', topic, level: w.level, title: w.title, why: w.id });
  }
  return out;
}

// path — основной путь от уровня пользователя до B2.
// base — уроки ниже уровня (можно пройти по желанию).
// Ядро из 100 слов и особые блоки входят в путь у всех: они идут «стартовым потоком»
// вперемешку с первыми уроками уровня.
export function buildCourse(content, level) {
  const topicTitle = Object.fromEntries(content.topics.map((t) => [t.id, t.title]));
  const start = levelIndex(level);
  const core = chunkEven(content.items.filter((x) => x.topic === 'core'), CORE_SIZE).map((c, i) => ({
    id: `v_core_${i + 1}`, kind: 'vocab', topic: 'core', level: 'A1',
    title: `Ядро · ${i + 1}`, items: c.map((x) => x.id),
  }));
  const specials = SPECIAL_TOPICS.map((t) => specialLessons(content, t, topicTitle)).filter((x) => x.length);
  // Стартовый поток: особый блок → ядро → следующий особый блок → ядро …
  const stream = [];
  let k = 0;
  while (core.length || specials.some((s) => s.length)) {
    for (let tries = 0; tries < specials.length; tries++) {
      const s = specials[k++ % specials.length];
      if (s.length) { stream.push(s.shift()); break; }
    }
    if (core.length) stream.push(core.shift());
  }
  const base = [];
  for (let i = 0; i < start; i++) base.push(...levelLessons(content, LEVELS[i], topicTitle));
  const main = [];
  for (let i = start; i < LEVELS.length; i++) main.push(...levelLessons(content, LEVELS[i], topicTitle));
  const path = [];
  while (stream.length || main.length) {
    if (stream.length) path.push(stream.shift());
    if (main.length) path.push(main.shift());
  }
  return { path, base };
}

export function nextLesson(course, done) {
  return course.path.find((l) => !done[l.id]) || null;
}

// ------------------------------------------------------------ шаги урока

export function lessonSteps(content, lesson, rand = Math.random) {
  if (lesson.kind === 'vocab') return vocabSteps(content, lesson, rand);
  if (lesson.kind === 'why') return whySteps(content, lesson, rand);
  return dialogueSteps(content, lesson, rand);
}

function vocabSteps(content, lesson, rand) {
  const byId = Object.fromEntries(content.items.map((x) => [x.id, x]));
  const items = lesson.items.map((id) => byId[id]);
  const pool = content.items.filter((x) => Math.abs(levelIndex(x.level) - levelIndex(lesson.level)) <= 1);
  const steps = [];
  // Знакомство идёт парами, сразу после пары — упражнения на неё.
  for (let i = 0; i < items.length; i += 2) {
    const pair = items.slice(i, i + 2);
    pair.forEach((it) => steps.push({ type: 'intro', item: it }));
    pair.forEach((it, k) => steps.push((i / 2 + k) % 2 ? choiceRuEn(it, pool, rand) : choiceEnRu(it, pool, rand)));
  }
  // Закрепление: аудирование, сборка фраз, диктант, повтор вслух.
  shuffle(items, rand).forEach((it, k) => {
    steps.push(k % 2 ? listenChoice(it, pool, rand) : choiceRuEn(it, pool, rand));
  });
  for (const it of sample(items.filter((x) => x.ex[0].en.split(' ').length >= 3), 2, rand)) {
    steps.push(buildPhrase(it.ex[0].en, it.ex[0].ru, rand, it.id));
  }
  // Чтение транскрипции: одно слово урока (без пробелов — фразы читать по значкам тяжело).
  const single = items.filter((x) => x.ipa && !/\s/.test(x.en.trim()));
  if (single.length) steps.push(readIpa(single[Math.floor(rand() * single.length)], pool, rand));
  const dictation = items.find((x) => x.en.split(' ').length >= 2 && x.en.length <= 40) || items[0];
  steps.push(typeIn(dictation));
  const sh = items[Math.floor(rand() * items.length)];
  steps.push(shadow(sh.ex[0], sh.ex[0].ru));
  return steps;
}

function whySteps(content, lesson, rand) {
  const card = content.why.find((w) => w.id === lesson.why);
  const steps = [{ type: 'explain', why: card }];
  card.q.forEach((q) => steps.push(fromWhyQuestion(q, rand)));
  steps.push(shadow(card.ex[0], card.ex[0].ru));
  return steps;
}

function dialogueSteps(content, lesson, rand) {
  const d = content.dialogues.find((x) => x.id === lesson.dialogue);
  const others = content.dialogues
    .filter((x) => x.id !== d.id && Math.abs(levelIndex(x.level) - levelIndex(d.level)) <= 1)
    .flatMap((x) => x.lines);
  const steps = [{ type: 'dialogue', dialogue: d }];
  // «Что ответить?» на 3 случайные реплики (не первую).
  const idx = sample(d.lines.map((_, i) => i).slice(1), 3, rand).sort((a, b) => a - b);
  idx.forEach((i) => steps.push(replyChoice(d, i, others, rand)));
  const longLine = d.lines.filter((l) => l.en.split(' ').length >= 4);
  const b = longLine[Math.floor(rand() * longLine.length)] || d.lines[1];
  steps.push(buildPhrase(b.en, b.ru, rand));
  // Повтор вслух: две реплики второго собеседника — ты в роли B.
  d.lines.filter((l) => l.s === 'B').slice(0, 2).forEach((l) => steps.push(shadow(l, l.ru)));
  return steps;
}
