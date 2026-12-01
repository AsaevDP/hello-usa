// Автотесты логики. Запуск: npm test  (или node --test tests/)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { seededRandom, normalize, chunkEven } from '../app/js/util.js';
import { INTERVALS, dueIds, newCard, review, srsStats } from '../app/js/srs.js';
import { simulate } from '../app/js/placement.js';
import { buildCourse, lessonSteps, nextLesson } from '../app/js/course.js';
import { checkAnswer } from '../app/js/exercises.js';
import {
  addXp, completeLesson, currentStreak, emptyProgress, fromChunks, reviewCard, sanitizeProgress, toChunks,
} from '../app/js/progress.js';

const content = JSON.parse(readFileSync(new URL('../app/data/content.json', import.meta.url), 'utf8'));
const LV = ['A1', 'A2', 'B1', 'B2'];

// ---------------------------------------------------------------- SRS
test('SRS: «знаю» отодвигает карточку по расписанию 1-3-7-16 дней', () => {
  let c = newCard(100);
  assert.deepEqual(c, [0, 100]);
  const days = [];
  let today = 100;
  for (let i = 0; i < 4; i++) {
    c = review(c, true, today);
    days.push(c[1] - today);
    today = c[1];
  }
  assert.deepEqual(days, [1, 3, 7, 16]);
});

test('SRS: «не знаю» возвращает карточку на сегодня в коробку 0', () => {
  const c = review([4, 120], false, 130);
  assert.deepEqual(c, [0, 130]);
});

test('SRS: коробка не выше максимальной', () => {
  let c = [INTERVALS.length - 1, 0];
  c = review(c, true, 0);
  assert.equal(c[0], INTERVALS.length - 1);
});

test('SRS: на сегодня показываются только просроченные, самые старые первыми', () => {
  const srs = { a: [1, 50], b: [0, 40], c: [2, 60], d: [3, 45] };
  assert.deepEqual(dueIds(srs, 50), ['b', 'd', 'a']);
  assert.equal(srsStats(srs, 50).due, 3);
  assert.equal(srsStats(srs, 50).learned, 1);
});

// ---------------------------------------------------------------- тест уровня
function student(knownUpTo, rand) {
  // «Ученик» уверенно отвечает на уровнях до knownUpTo, выше — угадывает (1 из 4).
  return (q) => (LV.indexOf(q.level) <= LV.indexOf(knownUpTo) ? true : rand() < 0.25);
}

test('Тест уровня: все ответы неверные → A1', () => {
  const r = simulate(content, () => false, seededRandom(1));
  assert.equal(r.level, 'A1');
});

test('Тест уровня: все ответы верные → B2', () => {
  const r = simulate(content, () => true, seededRandom(2));
  assert.equal(r.level, 'B2');
});

test('Тест уровня: ученик, знающий A2, получает A2 почти всегда', () => {
  let hits = 0;
  for (let s = 0; s < 50; s++) {
    const rand = seededRandom(100 + s);
    if (simulate(content, student('A2', rand), rand).level === 'A2') hits++;
  }
  assert.ok(hits >= 40, `A2 угадан ${hits} из 50`);
});

test('Тест уровня: ученик, знающий B1, получает B1 почти всегда', () => {
  let hits = 0;
  for (let s = 0; s < 50; s++) {
    const rand = seededRandom(500 + s);
    if (simulate(content, student('B1', rand), rand).level === 'B1') hits++;
  }
  assert.ok(hits >= 40, `B1 угадан ${hits} из 50`);
});

// ---------------------------------------------------------------- курс
test('Курс: у A1 и B1 разные уроки', () => {
  const a1 = buildCourse(content, 'A1');
  const b1 = buildCourse(content, 'B1');
  const ids = (c) => c.path.map((l) => l.id);
  assert.notDeepEqual(ids(a1), ids(b1));
  assert.ok(ids(a1).some((id) => id.includes('_A1_')));
  assert.ok(!ids(b1).some((id) => id.includes('_A1_') && !id.startsWith('v_core')));
  assert.ok(b1.base.length > 0, 'у B1 уроки ниже уровня лежат в «базе»');
});

test('Курс: каждое слово и каждый диалог входят ровно в один урок, id уроков уникальны', () => {
  const c = buildCourse(content, 'A1');
  const all = [...c.path, ...c.base];
  assert.equal(new Set(all.map((l) => l.id)).size, all.length);
  const items = all.filter((l) => l.kind === 'vocab').flatMap((l) => l.items);
  assert.equal(items.length, content.items.length);
  assert.equal(new Set(items).size, content.items.length);
  assert.equal(all.filter((l) => l.kind === 'dialogue').length, content.dialogues.length);
  assert.equal(all.filter((l) => l.kind === 'why').length, content.why.length);
});

test('Курс: ядро из 100 слов есть в пути у любого уровня', () => {
  for (const lv of LV) {
    const core = buildCourse(content, lv).path.filter((l) => l.topic === 'core');
    assert.equal(core.flatMap((l) => l.items).length, 100, lv);
  }
});

test('Курс: блоки «Ты это уже знаешь», «Как выкрутиться», «Формулы» есть в начале пути у любого уровня', () => {
  for (const lv of LV) {
    const path = buildCourse(content, lv).path;
    for (const t of ['known', 'rescue', 'formulas']) {
      const lessons = path.filter((l) => l.topic === t);
      const items = lessons.flatMap((l) => l.items || []);
      assert.equal(items.length, content.items.filter((x) => x.topic === t).length, `${lv}/${t}: все слова`);
      assert.ok(lessons.some((l) => l.kind === 'why'), `${lv}/${t}: есть карточка-объяснение`);
      assert.ok(path.indexOf(lessons[0]) < 16, `${lv}/${t}: блок начинается в первых 16 уроках`);
    }
  }
});

test('Транскрипция: есть у каждого слова, блок «Как читать транскрипцию» в начале пути', () => {
  for (const it of content.items) assert.match(it.ipa, /^\/.+\/$/, it.id);
  for (const lv of LV) {
    const path = buildCourse(content, lv).path;
    const ipa = path.filter((l) => l.topic === 'ipa');
    assert.equal(ipa.length, 5, lv);
    assert.ok(path.indexOf(ipa[0]) < 6, `${lv}: первый урок транскрипции в начале`);
  }
  const rand = seededRandom(3);
  const lesson = buildCourse(content, 'A1').path.find((l) => l.id === 'w_why_ipa_vowels');
  const steps = lessonSteps(content, lesson, rand);
  assert.ok(steps.some((s) => s.ipaOptions), 'есть «послушай и выбери транскрипцию»');
  assert.ok(steps.some((s) => s.ipaPrompt), 'есть «прочитай транскрипцию»');
});

test('Курс: следующий урок — первый непройденный', () => {
  const c = buildCourse(content, 'A2');
  const done = { [c.path[0].id]: 1 };
  assert.equal(nextLesson(c, done).id, c.path[1].id);
});

test('Уроки: шаги строятся для всех уроков, у вариантов ответа есть правильный и нет повторов', () => {
  const rand = seededRandom(7);
  const c = buildCourse(content, 'A1');
  for (const lesson of [...c.path, ...c.base]) {
    const steps = lessonSteps(content, lesson, rand);
    assert.ok(steps.length >= 4, lesson.id);
    for (const s of steps) {
      if (s.options) {
        assert.ok(s.options.includes(s.answer), `${lesson.id}: нет правильного ответа`);
        assert.equal(new Set(s.options).size, s.options.length, `${lesson.id}: повтор вариантов`);
        assert.ok(s.options.length >= 3, `${lesson.id}: мало вариантов`);
      }
      if (s.type === 'build') assert.ok(checkAnswer(s, s.answer), lesson.id);
    }
  }
});

// ---------------------------------------------------------------- проверка ответов
test('Проверка ответа: диктант прощает регистр, знаки и одну опечатку', () => {
  const ex = { type: 'typein', answer: "I'd like to open a checking account." };
  assert.ok(checkAnswer(ex, "i'd like to open a checking account"));
  assert.ok(checkAnswer(ex, 'I’d like to open a cheking account'));
  assert.ok(!checkAnswer(ex, 'I like to close a savings account'));
  assert.ok(!checkAnswer(ex, ''));
});

test('normalize и chunkEven', () => {
  assert.equal(normalize('  Hello,  World! '), 'hello world');
  assert.deepEqual(chunkEven([1, 2, 3, 4, 5, 6, 7], 6).map((c) => c.length), [4, 3]);
});

// ---------------------------------------------------------------- прогресс
test('Серия дней: подряд растёт, пропуск обнуляет', () => {
  const p = emptyProgress();
  addXp(p, 10, 200);
  addXp(p, 10, 200);
  addXp(p, 10, 201);
  assert.equal(currentStreak(p, 201), 2);
  assert.equal(currentStreak(p, 202), 2, 'вчера занимался — серия ещё жива');
  assert.equal(currentStreak(p, 203), 0, 'пропустил день — серии нет');
  addXp(p, 10, 205);
  assert.equal(p.streak.count, 1);
  assert.equal(p.streak.best, 2);
  assert.equal(p.xp, 40);
});

test('История XP по дням чистится старше 60 дней', () => {
  const p = emptyProgress();
  addXp(p, 5, 100);
  addXp(p, 5, 200);
  assert.deepEqual(Object.keys(p.days), ['200']);
});

test('Итог урока: слова попадают в повторение, XP начисляется', () => {
  const p = emptyProgress();
  const xp = completeLesson(p, 'v_x', { a: true, b: false }, 0, 300);
  assert.equal(xp, 15);
  assert.deepEqual(p.srs.a, [1, 301]);
  assert.deepEqual(p.srs.b, [0, 300]);
  reviewCard(p, 'b', true, 300);
  assert.deepEqual(p.srs.b, [1, 301]);
  assert.equal(completeLesson(p, 'v_x', {}, 2, 300), 5, 'повтор урока — меньше XP');
});

test('Прогресс: нарезка для облака и обратно без потерь, импорт проверяется', () => {
  const p = emptyProgress();
  for (let i = 0; i < 600; i++) p.srs[`topic_word_number_${i}`] = [i % 7, 20000 + i];
  const chunks = toChunks(p);
  assert.ok(chunks.length > 1);
  assert.ok(chunks.every((c) => c.length <= 4096));
  assert.deepEqual(fromChunks(chunks), p);
  assert.equal(sanitizeProgress({ hello: 1 }), null);
  assert.ok(sanitizeProgress(JSON.parse(JSON.stringify(p))));
});
