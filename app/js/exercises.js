// Генераторы упражнений из базы. Каждое упражнение — простой объект,
// который экран урока умеет показать. Здесь нет работы со страницей.
import { editDistance, normalize, sample, shuffle } from './util.js';

const textOf = (x) => ({ id: x.audio, text: x.en });

// Подбор «неправильных» вариантов: похожие по теме и уровню, без повторов.
function distractors(item, pool, field, n, rand) {
  const seen = new Set([normalize(item[field])]);
  const ranked = shuffle(pool, rand).sort((a, b) => score(b) - score(a));
  function score(x) {
    return (x.topic === item.topic ? 2 : 0) + (x.level === item.level ? 1 : 0);
  }
  const out = [];
  for (const x of ranked) {
    const key = normalize(x[field]);
    if (x.id === item.id || seen.has(key) || !key) continue;
    seen.add(key);
    out.push(x[field]);
    if (out.length === n) break;
  }
  return out;
}

export function choiceEnRu(item, pool, rand = Math.random) {
  return {
    type: 'choice', key: item.id, title: 'Выбери перевод',
    prompt: item.en, promptAudio: textOf(item),
    options: shuffle([item.ru, ...distractors(item, pool, 'ru', 3, rand)], rand),
    answer: item.ru,
  };
}

export function choiceRuEn(item, pool, rand = Math.random) {
  return {
    type: 'choice', key: item.id, title: 'Как это по-английски?',
    prompt: item.ru,
    options: shuffle([item.en, ...distractors(item, pool, 'en', 3, rand)], rand),
    answer: item.en, answerAudio: textOf(item),
  };
}

// Аудирование: слушаем пример и выбираем, что прозвучало.
export function listenChoice(item, pool, rand = Math.random) {
  const ex = item.ex[0];
  const others = pool
    .filter((x) => x.id !== item.id)
    .map((x) => ({ ...x, en: x.ex[0].en }));
  const wrong = distractors({ ...item, en: ex.en }, others, 'en', 3, rand);
  return {
    type: 'listen', key: item.id, title: 'Что ты услышал?',
    audio: textOf(ex), options: shuffle([ex.en, ...wrong], rand), answer: ex.en, ru: ex.ru,
  };
}

// Диктант: слушаем короткую фразу и печатаем.
export function typeIn(item) {
  const src = item.en.split(' ').length >= 2 || !item.ex.length ? item : item.ex[0];
  return {
    type: 'typein', key: item.id, title: 'Напиши, что услышал',
    audio: textOf(src), answer: src.en, ru: src.ru,
  };
}

// Сборка фразы из перемешанных слов.
export function buildPhrase(en, ru, rand = Math.random, key) {
  // На плитках слова без знаков препинания, чтобы точка не подсказывала конец фразы.
  const words = en.split(/\s+/).map((w) => w.replace(/[.,!?;:"«»]+/g, '')).filter(Boolean);
  let tiles = shuffle(words, rand);
  // Не даём «перемешанной» фразе совпасть с правильной.
  for (let i = 0; i < 5 && tiles.join(' ') === words.join(' ') && words.length > 1; i++) {
    tiles = shuffle(words, rand);
  }
  return { type: 'build', key, title: 'Собери фразу', ru, tiles, answer: en };
}

export function shadow(src, ru) {
  return { type: 'shadow', title: 'Повтори вслух', audio: textOf(src), en: src.en, ru };
}

// «Прочитай транскрипцию»: видишь /ˈwɔtɚ/ — выбираешь слово.
export function readIpa(item, pool, rand = Math.random) {
  const words = pool.filter((x) => x.ipa && !/\s/.test(x.en.trim()));
  return {
    type: 'choice', key: item.id, title: 'Прочитай транскрипцию', prompt: item.ipa, ipaPrompt: true,
    options: shuffle([item.en, ...distractors(item, words, 'en', 3, rand)], rand),
    answer: item.en, answerAudio: textOf(item),
  };
}

// Задание из карточки «Почему так?».
export function fromWhyQuestion(q, rand = Math.random) {
  if (q.type === 'build') return buildPhrase(q.en, q.ru, rand);
  if (q.type === 'listen') {
    return {
      type: 'listen', title: 'Послушай и выбери транскрипцию', audio: { id: q.audio, text: q.say },
      options: shuffle([q.answer, ...q.wrong], rand), answer: q.answer, ipaOptions: true,
    };
  }
  if (q.type === 'read') {
    return {
      type: 'choice', title: 'Прочитай транскрипцию', prompt: q.prompt, ipaPrompt: true,
      options: shuffle([q.answer, ...q.wrong], rand), answer: q.answer, answerAudio: { id: q.audio, text: q.say },
    };
  }
  return {
    type: 'choice', title: 'Выбери вариант', prompt: q.prompt, hint: q.ru,
    options: shuffle([q.answer, ...q.wrong], rand), answer: q.answer, fill: true,
  };
}

// Диалог: «что ответить?» на реплику собеседника.
export function replyChoice(dlg, lineIdx, otherLines, rand = Math.random) {
  const prev = dlg.lines[lineIdx - 1];
  const right = dlg.lines[lineIdx];
  const wrong = sample(otherLines.filter((l) => normalize(l.en) !== normalize(right.en)), 2, rand).map((l) => l.en);
  return {
    type: 'choice', title: 'Что ответить?', prompt: prev.en, promptAudio: textOf(prev), hint: prev.ru,
    options: shuffle([right.en, ...wrong], rand), answer: right.en, answerAudio: textOf(right),
  };
}

// Проверка ответа. Для диктанта прощаем мелкую опечатку (1 буква на ~10).
export function checkAnswer(ex, given) {
  if (ex.type === 'build') return normalize(given) === normalize(ex.answer);
  if (ex.type === 'typein') {
    const a = normalize(given);
    const b = normalize(ex.answer);
    if (!a) return false;
    return a === b || editDistance(a, b) <= Math.max(1, Math.floor(b.length / 10));
  }
  return given === ex.answer;
}
