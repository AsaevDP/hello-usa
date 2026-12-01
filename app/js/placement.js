// Адаптивный тест уровня (~20 вопросов).
//
// Как работает: начинаем с A2. Ответил верно — следующий вопрос сложнее,
// ошибся — проще. Шаг постепенно уменьшается, и тест «нащупывает» уровень.
// Итог: самый высокий уровень, где верных ответов не меньше 60% (минимум 2 вопроса).
import { LEVELS, levelIndex } from './util.js';
import { choiceEnRu, fromWhyQuestion, listenChoice } from './exercises.js';

export const TOTAL_QUESTIONS = 20;
const PASS_RATE = 0.6;

export function createPlacement() {
  return { theta: 1, step: 1, history: [] };
}

export function currentLevel(state) {
  return LEVELS[Math.min(3, Math.max(0, Math.round(state.theta)))];
}

export function isFinished(state) {
  return state.history.length >= TOTAL_QUESTIONS;
}

export function recordAnswer(state, correct) {
  state.history.push({ level: currentLevel(state), correct });
  state.theta = Math.min(3, Math.max(0, state.theta + (correct ? state.step : -state.step)));
  state.step = Math.max(0.35, state.step * 0.85);
  return state;
}

export function placementResult(state) {
  const by = {};
  for (const h of state.history) {
    const r = (by[h.level] ||= { asked: 0, right: 0 });
    r.asked++;
    if (h.correct) r.right++;
  }
  let best = 0;
  LEVELS.forEach((lv, i) => {
    const r = by[lv];
    if (r && r.asked >= 2 && r.right / r.asked >= PASS_RATE) best = Math.max(best, i);
  });
  return { level: LEVELS[best], byLevel: by };
}

// Вопрос нужного уровня. Чередуем: слово → грамматика → аудирование.
export function makeQuestion(content, state, rand = Math.random) {
  const level = currentLevel(state);
  const n = state.history.length;
  const kind = ['vocab', 'grammar', 'listen'][n % 3];
  const items = content.items.filter((x) => x.level === level && (level === 'A1' || x.topic !== 'core'));
  if (kind === 'grammar') {
    const qs = content.why
      .filter((w) => w.level === level)
      .flatMap((w) => w.q.filter((q) => q.type === 'choose'));
    if (qs.length) {
      const q = qs[Math.floor(rand() * qs.length)];
      return { ...fromWhyQuestion(q, rand), level };
    }
  }
  const item = items[Math.floor(rand() * items.length)];
  const pool = content.items.filter((x) => Math.abs(levelIndex(x.level) - levelIndex(level)) <= 1);
  if (kind === 'listen') return { ...listenChoice(item, pool, rand), level };
  return { ...choiceEnRu(item, pool, rand), level };
}

// Для автотестов: прогон теста «виртуальным учеником». answerFn(вопрос) -> верно ли ответил.
export function simulate(content, answerFn, rand = Math.random) {
  const st = createPlacement();
  while (!isFinished(st)) {
    const q = makeQuestion(content, st, rand);
    recordAnswer(st, answerFn(q));
  }
  return placementResult(st);
}
