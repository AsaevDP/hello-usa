// Интервальное повторение (система «коробок» Лейтнера).
//
// Каждая карточка лежит в «коробке» 0..6. Ответил «знаю» — карточка переезжает
// в следующую коробку и вернётся позже. «Не знаю» — обратно в коробку 0, на сегодня.
// Через сколько дней карточка вернётся из коробки N:
export const INTERVALS = [0, 1, 3, 7, 16, 35, 90];
export const MAX_BOX = INTERVALS.length - 1;
export const LEARNED_BOX = 3; // с этой коробки слово считаем выученным (держится неделю+)

// В прогрессе карточка хранится компактно: [коробка, день следующего показа].
export function newCard(today, knownAlready = false) {
  return knownAlready ? [1, today + INTERVALS[1]] : [0, today];
}

export function review(card, known, today) {
  const box = card ? card[0] : 0;
  if (known) {
    const next = Math.min(box + 1, MAX_BOX);
    return [next, today + INTERVALS[next]];
  }
  return [0, today];
}

export const isDue = (card, today) => card[1] <= today;

// Карточки на сегодня: сначала самые «просроченные», потом самые слабые.
export function dueIds(srs, today, limit = Infinity) {
  return Object.entries(srs)
    .filter(([, c]) => isDue(c, today))
    .sort((a, b) => a[1][1] - b[1][1] || a[1][0] - b[1][0])
    .slice(0, limit)
    .map(([id]) => id);
}

export function srsStats(srs, today) {
  const cards = Object.values(srs);
  return {
    total: cards.length,
    due: cards.filter((c) => isDue(c, today)).length,
    learned: cards.filter((c) => c[0] >= LEARNED_BOX).length,
  };
}
