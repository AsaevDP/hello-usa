// Hello USA — экраны приложения. Вся логика (курс, тест, повторение, прогресс)
// живёт в соседних модулях, здесь только показ и реакция на нажатия.
import { LEVELS, dayNumber, escapeHtml as h, shuffle } from './util.js';
import { buildCourse, lessonSteps, nextLesson } from './course.js';
import { checkAnswer } from './exercises.js';
import { createPlacement, isFinished, makeQuestion, placementResult, recordAnswer, TOTAL_QUESTIONS } from './placement.js';
import { dueIds, srsStats } from './srs.js';
import { addXp, completeLesson, currentStreak, emptyProgress, reviewCard, sanitizeProgress } from './progress.js';
import { cloudAvailable, loadProgress, resetProgress, saveProgress } from './storage.js';
import {
  canRecord, clearRecording, initAudio, mp3Count, play, playRecording, startRecording, stopAudio, stopRecording,
} from './audio.js';
import { setSfx, sfxBad, sfxDone, sfxOk } from './sfx.js';

const VERSION = '0.5.0';
const DAILY_GOAL = 20; // XP в день — цель «кольца» на главной
const tg = window.Telegram && window.Telegram.WebApp && window.Telegram.WebApp.initData ? window.Telegram.WebApp : null;
const $app = document.getElementById('app');

let C = null;        // база (content.json)
let P = null;        // прогресс
let course = null;   // курс под уровень
let tab = 'learn';
let actions = {};    // обработчики кнопок текущего экрана: data-act="имя"

const today = () => dayNumber();
const TOPIC_ICON = { core: '⭐', smalltalk: '💬', docs: '🏦', housing: '🏠', work: '💼', daily: '🛒', why: '💡', known: '🎁', rescue: '🆘', formulas: '🧩', ipa: '📖' };
// Блоки «стартового потока»: не меняют баннер уровня на тропе.
const START_TOPICS = new Set(['core', 'known', 'ipa', 'rescue', 'formulas']);
// Транскрипция под словом (можно выключить в профиле).
const ipaHtml = (it) => (it.ipa && P.settings.ipa !== false ? `<div class="ipa">${h(it.ipa)}</div>` : '');
const KIND_ICON = { vocab: '📘', why: '💡', dialogue: '🗣️' };
const LEVEL_INFO = {
  A1: 'Начальный. Начнём с самых нужных слов и простых фраз.',
  A2: 'Элементарный. Ты знаешь основы: будем расширять словарь и понимать живую речь.',
  B1: 'Средний. Можешь объясниться — будем работать над свободой и сложными ситуациями.',
  B2: 'Выше среднего. Отполируем нюансы, идиомы и сложные разговоры.',
};

// ------------------------------------------------------------ общие помощники
$app.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (el && actions[el.dataset.act]) actions[el.dataset.act](el, e);
});

function render(html, acts = {}) {
  actions = acts;
  $app.innerHTML = html;
  window.scrollTo(0, 0);
}

function haptic(kind) {
  const hf = tg && tg.HapticFeedback;
  if (!hf) return;
  if (kind === 'ok' || kind === 'bad') hf.notificationOccurred(kind === 'ok' ? 'success' : 'error');
  else hf.impactOccurred('light');
}

function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (t.hidden = true), 2500);
}

function confirmBox(msg) {
  return new Promise((resolve) => {
    if (tg && tg.showConfirm && tg.isVersionAtLeast('6.2')) tg.showConfirm(msg, resolve);
    else resolve(window.confirm(msg));
  });
}

// Кнопка «Назад»: в Telegram — системная, в браузере — стрелка в шапке.
let backFn = null;
function setBack(fn) {
  if (tg && tg.BackButton) {
    if (backFn) tg.BackButton.offClick(backFn);
    backFn = fn;
    fn ? (tg.BackButton.onClick(fn), tg.BackButton.show()) : tg.BackButton.hide();
  } else backFn = fn;
}
const backArrow = () => (!tg && backFn ? '<button class="back" data-act="back" aria-label="Назад">←</button>' : '');

function save() {
  saveProgress(P);
}

function rebuildCourse() {
  course = P.level ? buildCourse(C, P.level) : null;
}

const itemById = (id) => C.items.find((x) => x.id === id);
const speakBtn = (src, cls = '', label = '🔊') =>
  `<button class="speak ${cls}" data-act="say" data-id="${h(src.id || '')}" data-text="${h(src.text)}" data-slow="${cls.includes('slow') ? 1 : ''}" aria-label="Прослушать">${label}</button>`;
const sayAct = { say: (el) => play({ id: el.dataset.id, text: el.dataset.text }, !!el.dataset.slow) };

function confetti() {
  const box = document.createElement('div');
  box.className = 'confetti';
  const colors = ['#2fbf5b', '#2e8cf0', '#ff9a1f', '#ff5a5f', '#8a5cf6'];
  for (let i = 0; i < 60; i++) {
    const c = document.createElement('i');
    c.style.left = Math.random() * 100 + '%';
    c.style.background = colors[i % colors.length];
    c.style.animationDuration = 1.6 + Math.random() * 1.6 + 's';
    c.style.animationDelay = Math.random() * 0.4 + 's';
    box.appendChild(c);
  }
  document.body.appendChild(box);
  setTimeout(() => box.remove(), 3800);
}

// ------------------------------------------------------------ запуск
async function main() {
  if (tg) {
    tg.ready();
    tg.expand();
    // Свайп вниз в Telegram сворачивает приложение — в уроке это мешает, отключаем.
    if (tg.isVersionAtLeast('7.7') && tg.disableVerticalSwipes) tg.disableVerticalSwipes();
    const applyTheme = () => {
      const dark = tg.colorScheme === 'dark';
      document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
      // Шапка и фон Telegram в цвет приложения.
      if (tg.isVersionAtLeast('6.1')) {
        const bg = dark ? '#15181d' : '#ffffff';
        tg.setHeaderColor(bg);
        tg.setBackgroundColor(bg);
      }
    };
    applyTheme();
    tg.onEvent('themeChanged', applyTheme);
  } else if (window.matchMedia('(prefers-color-scheme: dark)').matches) {
    document.documentElement.setAttribute('data-theme', 'dark');
  }
  try {
    const r = await fetch(`data/content.json?v=${VERSION}`);
    C = await r.json();
  } catch (e) {
    $app.innerHTML = '<div class="welcome"><h1>Ой!</h1><p>Не удалось загрузить уроки. Проверь интернет и открой приложение ещё раз.</p></div>';
    return;
  }
  await initAudio();
  P = await loadProgress();
  setSfx(P.settings.sound !== false);
  rebuildCourse();
  P.level ? showHome() : showWelcome();
}

// ------------------------------------------------------------ приветствие и тест уровня
function showWelcome() {
  setBack(null);
  render(`
    <div class="welcome">
      <div class="logo-big">🗽</div>
      <h1>Hello USA!</h1>
      <p>Английский для жизни в Америке: small talk, банк, аренда, работа и магазины.<br>
      Сначала определим твой уровень — это около 5 минут, 20 вопросов.</p>
      <div class="stack">
        <button class="btn" data-act="test">Пройти тест уровня</button>
        <button class="btn ghost" data-act="zero">Я новичок, начать с нуля</button>
      </div>
    </div>`, {
    test: () => startPlacement(),
    zero: () => setLevel('A1', null),
  });
}

// Внутри урока Telegram спросит «закрыть?», чтобы случайно не потерять урок.
function guardClose(on) {
  if (!tg || !tg.isVersionAtLeast('6.2')) return;
  on ? tg.enableClosingConfirmation() : tg.disableClosingConfirmation();
}

// Числа на экране итога «набегают» от 0.
function countUp() {
  document.querySelectorAll('[data-count]').forEach((el) => {
    const target = +el.dataset.count;
    const t0 = performance.now();
    const tick = (t) => {
      const k = Math.min(1, (t - t0) / 900);
      el.textContent = `${el.dataset.prefix || ''}${Math.round(target * (1 - Math.pow(1 - k, 3)))}${el.dataset.suffix || ''}`;
      if (k < 1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

function setLevel(level, placementLevel) {
  P.level = level;
  if (placementLevel) P.placement = { day: today(), level: placementLevel };
  save();
  rebuildCourse();
  showHome();
}

function startPlacement() {
  const st = createPlacement();
  setBack(() => (P.level ? showProfile() : showWelcome()));
  const next = () => {
    if (isFinished(st)) return showPlacementResult(placementResult(st).level);
    const q = makeQuestion(C, st);
    const n = st.history.length;
    const prompt = q.type === 'listen'
      ? `<div class="speakers">${speakBtn(q.audio, 'huge')}${speakBtn(q.audio, 'slow', '🐢')}</div>`
      : `<div class="prompt">${q.promptAudio ? speakBtn(q.promptAudio) : ''}<div class="txt">${fillBlank(q)}</div></div>`;
    render(`
      <div class="lesson">
        <div class="lesson-top">${backArrow()}<div class="progress"><i style="width:${(n / TOTAL_QUESTIONS) * 100}%"></i></div>
          <span class="pill lv">${n + 1}/${TOTAL_QUESTIONS}</span></div>
        <div class="lesson-body">
          <div class="q-title">${h(q.title)}</div>
          ${prompt}
          ${q.hint ? `<div class="hint">${h(q.hint)}</div>` : ''}
          <div class="options">${q.options.map((o, i) => `<button class="opt" data-act="pick" data-i="${i}">${h(o)}</button>`).join('')}</div>
          <button class="btn flat" data-act="skip">Не знаю</button>
        </div>
      </div>`, {
      ...sayAct,
      back: () => backFn && backFn(),
      pick: (el) => { haptic('tap'); recordAnswer(st, q.options[+el.dataset.i] === q.answer); next(); },
      skip: () => { recordAnswer(st, false); next(); },
    });
    if (q.type === 'listen') play(q.audio);
  };
  next();
}

function showPlacementResult(level) {
  setBack(null);
  confetti();
  render(`
    <div class="result">
      <div class="trophy">🎯</div>
      <p class="muted">Твой уровень</p>
      <div class="level-big">${level}</div>
      <p class="muted">${h(LEVEL_INFO[level])}</p>
      <p class="muted small">Ядро из 100 главных слов всё равно будет в курсе — для уверенности.</p>
    </div>
    <div class="footer"><div class="footer-in"><button class="btn" data-act="go">Начать обучение</button></div></div>`, {
    go: () => setLevel(level, level),
  });
}

function fillBlank(q) {
  const t = h(q.prompt);
  if (q.ipaPrompt) return `<span class="ipa big">${t}</span>`;
  return q.fill ? t.replace('___', '<span class="blank"></span>') : t;
}

// ------------------------------------------------------------ главный экран
function header() {
  const st = currentStreak(P, today());
  return `
    <div class="top">
      <div class="brand">🗽 Hello USA</div>
      <span class="pill lv">${P.level}</span>
      <span class="pill fire ${st ? '' : 'off'}">🔥 ${st}</span>
      <span class="pill xp">⚡ ${P.xp}</span>
    </div>`;
}

function nav() {
  const due = dueIds(P.srs, today()).length;
  const b = (id, ico, label) => `<button class="${tab === id ? 'on' : ''}" data-act="tab" data-tab="${id}"><span>${ico}</span>${label}${id === 'review' && due ? `<i class="badge">${due}</i>` : ''}</button>`;
  return `<div class="nav"><div class="nav-in">${b('learn', '🏠', 'Учиться')}${b('review', '🔁', 'Повторять')}${b('profile', '👤', 'Профиль')}</div></div>`;
}

const navActs = {
  tab: (el) => {
    tab = el.dataset.tab;
    ({ learn: showHome, review: showReviewIntro, profile: showProfile })[tab]();
  },
};

let showAllPath = false;
const WEEK = ['Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'];
const ZIGZAG = [0, 44, 66, 44, 0, -44, -66, -44]; // сдвиг кружков тропы, px
const KIND_NAME = { vocab: 'Слова и фразы', why: 'Почему так?', dialogue: 'Диалог' };

// Кольцо цели дня (SVG): сколько XP набрано из DAILY_GOAL.
function goalRing(xpToday) {
  const pct = Math.min(1, xpToday / DAILY_GOAL);
  const r = 26, c = 2 * Math.PI * r;
  return `<svg class="ring" viewBox="0 0 64 64" aria-hidden="true">
    <circle cx="32" cy="32" r="${r}" class="ring-bg"/>
    <circle cx="32" cy="32" r="${r}" class="ring-fg ${pct >= 1 ? 'full' : ''}" stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - pct)}"/>
    <text x="32" y="37" text-anchor="middle">${pct >= 1 ? '✓' : Math.round(pct * 100) + '%'}</text></svg>`;
}

// Полоска недели: в какие из последних 7 дней занимался.
function weekStrip() {
  const d0 = today();
  const now = new Date();
  let out = '';
  for (let i = 6; i >= 0; i--) {
    const d = d0 - i;
    const wd = WEEK[(now.getDay() - i + 70) % 7];
    const on = (P.days[d] || 0) > 0;
    out += `<div class="wday ${on ? 'on' : ''} ${i === 0 ? 'today' : ''}"><span>${on ? '🔥' : '·'}</span><small>${wd}</small></div>`;
  }
  return `<div class="week">${out}</div>`;
}

function showHome() {
  tab = 'learn';
  setBack(null);
  guardClose(false);
  const next = nextLesson(course, P.done);
  const due = dueIds(P.srs, today()).length;
  const xpToday = P.days[today()] || 0;
  const nextIdx = next ? course.path.indexOf(next) : course.path.length;
  // Показываем кусок тропы вокруг текущего урока, остальное — по кнопке.
  const from = showAllPath ? 0 : Math.max(0, nextIdx - 3);
  const to = showAllPath ? course.path.length : Math.min(course.path.length, nextIdx + 9);

  let unit = null;
  const nodes = course.path.slice(from, to).map((l, k) => {
    const i = from + k;
    let head = '';
    // Баннер раздела: меняется вместе с уровнем (ядро идёт внутри первого раздела).
    const lv = START_TOPICS.has(l.topic) ? unit || P.level : l.level;
    if (lv !== unit) {
      unit = lv;
      head = `<div class="unit lv-${lv}"><div><small>Уровень ${lv}</small><b>${h(UNIT_TITLE[lv])}</b></div><span>${{ A1: '🌱', A2: '🌿', B1: '🌳', B2: '🏆' }[lv]}</span></div>`;
    }
    const done = !!P.done[l.id];
    const cur = l === next;
    const cls = done ? 'done' : cur ? 'current' : 'todo';
    const ico = done ? '✓' : TOPIC_ICON[l.topic] || KIND_ICON[l.kind];
    return `${head}<div class="step" style="--x:${ZIGZAG[i % ZIGZAG.length]}px">
      ${cur ? '<div class="start-tip">НАЧАТЬ</div>' : ''}
      <button class="circle ${cls} kind-${l.kind}" data-act="open" data-id="${l.id}" aria-label="${h(l.title)}">${ico}</button>
      <div class="step-label">${h(l.title)}<small>${KIND_NAME[l.kind]}</small></div></div>`;
  }).join('');

  const topicRows = C.topics.filter((t) => C.items.some((x) => x.topic === t.id)).map((t) => {
    const ids = C.items.filter((x) => x.topic === t.id);
    const seen = ids.filter((x) => P.srs[x.id]).length;
    const pct = Math.round((seen / ids.length) * 100);
    return `<div class="topic-row"><span class="t-ico">${TOPIC_ICON[t.id]}</span><div class="t-main"><div class="t-name"><span>${h(t.title)}</span><span class="muted">${seen}/${ids.length}</span></div><div class="bar"><i style="width:${pct}%"></i></div></div></div>`;
  }).join('');

  const doneCount = course.path.filter((l) => P.done[l.id]).length;
  render(`
    ${header()}
    <div class="page">
      <div class="card today-card">
        ${goalRing(xpToday)}
        <div class="grow"><b>Цель дня: ${DAILY_GOAL} XP</b>
          <div class="small muted">${xpToday >= DAILY_GOAL ? 'Цель выполнена — так держать!' : `Сегодня ${xpToday} XP · ещё ${DAILY_GOAL - xpToday}`}</div>
          ${weekStrip()}</div>
      </div>
      ${due ? `<div class="card review-card">
        <span class="big-ico">🔁</span>
        <div class="grow"><b>Повторение</b><div class="small muted">${due} ${plural(due, 'слово ждёт', 'слова ждут', 'слов ждут')}</div></div>
        <button class="btn blue" data-act="review">Повторить</button>
      </div>` : ''}
      ${next ? '' : '<div class="card hero"><h2>🏆 Весь курс пройден!</h2><p class="muted">Повторяй карточки, чтобы слова не забывались.</p></div>'}
      ${from > 0 ? '<button class="btn flat" data-act="all">↑ Показать пройденные</button>' : ''}
      <div class="trail">${nodes}</div>
      ${to < course.path.length ? `<button class="btn flat" data-act="all">Весь путь: ${doneCount} из ${course.path.length} уроков ↓</button>` : ''}
      ${course.base.length ? `<button class="btn ghost" data-act="base">📚 База ниже уровня ${P.level} (${course.base.length})</button>` : ''}
      <div class="card"><h3 style="margin-bottom:12px">Слова по темам</h3><div class="topics">${topicRows}</div></div>
    </div>
    ${nav()}`, {
    ...navActs,
    open: (el) => startLesson(findLesson(el.dataset.id)),
    review: () => startReview(),
    all: () => { showAllPath = !showAllPath; showHome(); },
    base: () => showBase(),
  });
  // Прокрутка к текущему уроку.
  const curEl = document.querySelector('.circle.current');
  if (curEl && from > 0) curEl.scrollIntoView({ block: 'center' });
}

const UNIT_TITLE = {
  A1: 'Первые шаги: ядро и выживание',
  A2: 'Бытовые ситуации и живая речь',
  B1: 'Уверенный разговор',
  B2: 'Как местный',
};

function findLesson(id) {
  return course.path.find((l) => l.id === id) || course.base.find((l) => l.id === id);
}

function showBase() {
  setBack(showHome);
  const nodes = course.base.map((l) => {
    const ico = P.done[l.id] ? '✓' : TOPIC_ICON[l.topic] || KIND_ICON[l.kind];
    return `<button class="node ${P.done[l.id] ? 'done' : ''}" data-act="open" data-id="${l.id}"><span class="dot">${ico}</span><span class="t">${h(l.title)}<small>${l.level}</small></span></button>`;
  }).join('');
  render(`<div class="top">${backArrow()}<div class="brand">📚 База</div></div>
    <div class="page"><p class="muted">Уроки ниже твоего уровня. Проходить не обязательно, но полезно, если что-то кажется незнакомым.</p>
    <div class="path">${nodes}</div></div>`, {
    back: showHome,
    open: (el) => startLesson(findLesson(el.dataset.id)),
  });
}

function plural(n, one, few, many) {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 10 || m100 >= 20)) return few;
  return many;
}

// ------------------------------------------------------------ урок
function startLesson(lesson) {
  const queue = lessonSteps(C, lesson);
  const scored = queue.filter((s) => s.answer !== undefined).length;
  const L = { lesson, queue, pos: 0, total: queue.length, mistakes: 0, right: 0, scored, results: {} };
  guardClose(true);
  setBack(async () => {
    if (await confirmBox('Выйти из урока? Прогресс этого урока не сохранится.')) { stopAudio(); showHome(); }
  });
  showStep(L);
}

function lessonFrame(L, body, footer) {
  const pct = Math.min(100, (L.pos / L.total) * 100);
  return `
    <div class="lesson">
      <div class="lesson-top"><button class="x" data-act="quit" aria-label="Выйти">✕</button><div class="progress"><i style="width:${pct}%"></i></div></div>
      <div class="lesson-body">${body}</div>
    </div>
    <div class="footer" id="footer"><div class="footer-in">${footer}</div></div>`;
}

function showStep(L) {
  clearRecording();
  if (L.pos >= L.queue.length) return finishLesson(L);
  const s = L.queue[L.pos];
  const base = { ...sayAct, quit: () => backFn && backFn() };
  const advance = () => { L.pos++; showStep(L); };

  if (s.type === 'intro') {
    const it = s.item;
    render(lessonFrame(L, `
      <div class="card word-card">
        <span class="chip new">Новое${it.topic === 'core' ? ' · ядро' : ''}</span>
        <div class="en">${h(it.en)}</div>
        ${ipaHtml(it)}
        <div class="speakers" style="padding:0">${speakBtn({ id: it.audio, text: it.en })}${speakBtn({ id: it.audio, text: it.en }, 'slow', '🐢')}</div>
        <div class="ru" style="margin-top:10px">${h(it.ru)}</div>
        ${it.ex.map((ex) => `<div class="example">${speakBtn({ id: ex.audio, text: ex.en })}<div><p class="en">${h(ex.en)}</p><p class="ru">${h(ex.ru)}</p></div></div>`).join('')}
      </div>`, '<button class="btn" data-act="next">Дальше</button>'), { ...base, next: advance });
    if (P.settings.autoplay) play({ id: it.audio, text: it.en });
    return;
  }

  if (s.type === 'explain') {
    const w = s.why;
    render(lessonFrame(L, `
      <span class="chip">💡 Почему так? · ${w.level}</span>
      <div class="q-title">${h(w.title)}</div>
      <div class="why-key">${h(w.key)}</div>
      ${w.text.map((t) => `<p class="why-text">${h(t)}</p>`).join('')}
      <div class="card ex-list">${w.ex.map((ex) => `<div class="ex-item">${speakBtn({ id: ex.audio, text: ex.en })}<div><b>${h(ex.en)}</b><span>${h(ex.ru)}</span></div></div>`).join('')}</div>
    `, '<button class="btn" data-act="next">Понятно, к заданиям</button>'), { ...base, next: advance });
    return;
  }

  if (s.type === 'dialogue') return showDialogue(L, s.dialogue, base, advance);
  if (s.type === 'shadow') return showShadow(L, s, base, advance);
  if (s.type === 'build') return showBuild(L, s, base, advance);
  if (s.type === 'typein') return showTypeIn(L, s, base, advance);
  return showChoice(L, s, base, advance);
}

// Итог ответа: окрашиваем нижнюю панель, ошибку ставим в конец очереди.
function verdict(L, s, ok, advance, shownAnswer) {
  haptic(ok ? 'ok' : 'bad');
  ok ? sfxOk() : sfxBad();
  if (s.key) L.results[s.key] = (L.results[s.key] ?? true) && ok;
  L.combo = ok ? (L.combo || 0) + 1 : 0;
  const combo = [3, 5, 8, 12, 16, 20].includes(L.combo) ? `<span class="combo">🔥 ${L.combo} подряд!</span>` : '';
  if (ok) {
    if (!s.retry) L.right++;
    if (s.answerAudio) setTimeout(() => play(s.answerAudio), 350); // после звука «верно»
    const bar = document.querySelector('.progress > i');
    if (bar) bar.style.width = `${Math.min(100, ((L.pos + 1) / L.total) * 100)}%`;
  } else {
    L.mistakes++;
    if (!s.retry) {
      L.queue.push({ ...s, retry: true, options: s.options ? shuffle(s.options) : undefined, tiles: s.tiles ? shuffle(s.tiles) : undefined });
      L.total++;
    }
  }
  const praise = ['Отлично!', 'Верно!', 'Супер!', 'Так держать!', 'Великолепно!'];
  const f = document.getElementById('footer');
  f.className = `footer ${ok ? 'ok' : 'bad'}`;
  f.innerHTML = `<div class="footer-in">
    <div class="verdict"><span class="ico">${ok ? '✅' : '❌'}</span><div>
      <h3>${ok ? praise[Math.floor(Math.random() * praise.length)] : 'Правильный ответ:'} ${combo}</h3>
      ${ok ? (s.ru ? `<p>${h(s.ru)}</p>` : '') : `<p>${h(shownAnswer ?? s.answer)}</p>${s.ru ? `<p class="muted small">${h(s.ru)}</p>` : ''}`}
    </div></div>
    <button class="btn ${ok ? '' : 'red'}" data-act="next">Дальше</button></div>`;
  actions.next = advance;
}

function showChoice(L, s, base, advance) {
  const isListen = s.type === 'listen';
  const prompt = isListen
    ? `<div class="speakers">${speakBtn(s.audio, 'huge')}${speakBtn(s.audio, 'slow', '🐢')}</div>`
    : `<div class="prompt">${s.promptAudio ? speakBtn(s.promptAudio) : ''}<div class="txt">${fillBlank(s)}</div></div>`;
  let answered = false;
  render(lessonFrame(L, `
    <div class="q-title">${h(s.title)}</div>
    ${prompt}
    ${s.hint ? `<div class="hint">${h(s.hint)}</div>` : ''}
    <div class="options">${s.options.map((o, i) => `<button class="opt${s.ipaOptions ? ' ipa-opt' : ''}" data-act="pick" data-i="${i}">${h(o)}</button>`).join('')}</div>
  `, '<p class="muted small" style="text-align:center">Выбери вариант</p>'), {
    ...base,
    pick: (el) => {
      if (answered) return;
      answered = true;
      const given = s.options[+el.dataset.i];
      const ok = checkAnswer(s, given);
      document.querySelectorAll('.opt').forEach((b) => {
        const v = s.options[+b.dataset.i];
        b.classList.add(v === s.answer ? 'right' : b === el ? 'wrong' : 'dim');
      });
      verdict(L, s, ok, advance);
    },
  });
  if (isListen) play(s.audio);
  else if (s.promptAudio && P.settings.autoplay) play(s.promptAudio);
}

function showBuild(L, s, base, advance) {
  const picked = [];
  let answered = false;
  const draw = () => {
    document.getElementById('line').innerHTML = picked.map((i, k) => `<button class="tile" data-act="unpick" data-k="${k}">${h(s.tiles[i])}</button>`).join('');
    document.querySelectorAll('.bank .tile').forEach((t) => t.classList.toggle('used', picked.includes(+t.dataset.i)));
    document.getElementById('check').disabled = !picked.length;
  };
  render(lessonFrame(L, `
    <div class="q-title">${h(s.title)}</div>
    <div class="prompt"><div class="txt">${h(s.ru)}</div></div>
    <div class="answer-line" id="line"></div>
    <div class="bank">${s.tiles.map((t, i) => `<button class="tile" data-act="pick" data-i="${i}">${h(t)}</button>`).join('')}</div>
  `, '<button class="btn" id="check" data-act="check" disabled>Проверить</button>'), {
    ...base,
    pick: (el) => { if (answered) return; haptic('tap'); picked.push(+el.dataset.i); draw(); },
    unpick: (el) => { if (answered) return; picked.splice(+el.dataset.k, 1); draw(); },
    check: () => {
      if (answered || !picked.length) return;
      answered = true;
      const given = picked.map((i) => s.tiles[i]).join(' ');
      const ok = checkAnswer(s, given);
      if (ok) setTimeout(() => play({ text: s.answer }), 350);
      verdict(L, s, ok, advance);
    },
  });
}

function showTypeIn(L, s, base, advance) {
  let answered = false;
  render(lessonFrame(L, `
    <div class="q-title">${h(s.title)}</div>
    <div class="speakers">${speakBtn(s.audio, 'huge')}${speakBtn(s.audio, 'slow', '🐢')}</div>
    <textarea class="text-in" id="typed" placeholder="Напиши по-английски…" autocapitalize="off" autocomplete="off" spellcheck="false"></textarea>
  `, '<div class="row"><button class="btn ghost" data-act="cant">Не могу слушать</button><button class="btn" data-act="check">Проверить</button></div>'), {
    ...base,
    check: () => {
      if (answered) return;
      const given = document.getElementById('typed').value;
      if (!given.trim()) return toast('Напиши, что услышал');
      answered = true;
      verdict(L, s, checkAnswer(s, given), advance);
    },
    // Нельзя включить звук (например, в транспорте) — пропускаем без штрафа.
    cant: () => { L.pos++; showStep(L); },
  });
  play(s.audio);
}

function showShadow(L, s, base, advance) {
  const rec = canRecord();
  render(lessonFrame(L, `
    <div class="q-title">🎙️ ${h(s.title)}</div>
    <p class="muted">Послушай и повтори вслух 2–3 раза, копируя интонацию.${rec ? ' Можешь записать себя и сравнить.' : ''}</p>
    <div class="card shadow-box">
      <div class="en">${h(s.en)}</div>
      <div class="muted">${h(s.ru)}</div>
      <div class="speakers">${speakBtn(s.audio)}${speakBtn(s.audio, 'slow', '🐢')}</div>
      ${rec ? `<button class="mic" id="mic" data-act="rec" aria-label="Записать">🎤</button>
      <p class="small muted" id="rec-hint">Нажми, чтобы записать себя</p>
      <button class="btn ghost" id="mine" data-act="mine" hidden>▶ Послушать себя</button>` : ''}
    </div>
  `, '<button class="btn" data-act="next">Готово</button>'), {
    ...base,
    next: () => { stopRecording(); advance(); },
    rec: async (el) => {
      if (el.classList.contains('rec')) { stopRecording(); return; }
      try {
        stopAudio();
        const done = startRecording();
        el.classList.add('rec');
        el.textContent = '⏹';
        document.getElementById('rec-hint').textContent = 'Идёт запись… нажми, чтобы остановить';
        await done;
        el.classList.remove('rec');
        el.textContent = '🎤';
        document.getElementById('rec-hint').textContent = 'Записать ещё раз';
        document.getElementById('mine').hidden = false;
      } catch {
        toast('Нет доступа к микрофону — просто повтори вслух');
        el.remove();
      }
    },
    mine: () => playRecording(),
  });
  play(s.audio);
}

function showDialogue(L, d, base, advance) {
  let shown = 0;
  const draw = () => {
    document.getElementById('chat').innerHTML = d.lines.slice(0, shown).map((ln, i) =>
      `<div class="bubble ${ln.s}" data-act="line" data-i="${i}"><span class="who">${ln.s === 'A' ? 'Собеседник' : 'Ты'}</span>${h(ln.en)}<span class="tr" ${P.settings.showTr ? '' : 'hidden'}>${h(ln.ru)}</span></div>`).join('');
    const btn = document.getElementById('dnext');
    btn.textContent = shown < d.lines.length ? 'Следующая реплика' : 'К упражнениям';
    window.scrollTo(0, document.body.scrollHeight);
  };
  render(lessonFrame(L, `
    <span class="chip">🗣️ Диалог · ${d.level}</span>
    <div class="q-title">${h(d.title)}</div>
    <p class="muted small">Слушай по одной реплике. Нажми на реплику, чтобы увидеть перевод и прослушать ещё раз.</p>
    <div class="chat" id="chat"></div>
  `, '<button class="btn" id="dnext" data-act="more">Начать</button>'), {
    ...base,
    more: () => {
      if (shown >= d.lines.length) return advance();
      const ln = d.lines[shown++];
      draw();
      play({ id: ln.audio, text: ln.en });
    },
    line: (el) => {
      const ln = d.lines[+el.dataset.i];
      el.querySelector('.tr').hidden = false;
      play({ id: ln.audio, text: ln.en });
    },
  });
  actions.more();
}

function finishLesson(L) {
  stopAudio();
  const day = today();
  const before = currentStreak(P, day);
  const xp = completeLesson(P, L.lesson.id, L.results, L.mistakes, day);
  save();
  const after = currentStreak(P, day);
  const acc = L.scored ? Math.round((L.right / L.scored) * 100) : 100;
  showResult({ title: L.mistakes ? 'Урок пройден!' : 'Без единой ошибки!', xp, acc, streak: after, streakUp: after > before });
}

const CHEERS = [
  'Ты на шаг ближе к жизни в США!',
  'Каждый день по чуть-чуть — и заговоришь.',
  'Отличная работа! Американцы оценят.',
  'Так держать! Завтра продолжим.',
  'Ещё немного — и small talk будет лёгким.',
];

function showResult({ title, xp, acc, streak, streakUp }) {
  setBack(null);
  guardClose(false);
  confetti();
  haptic('ok');
  sfxDone();
  const xpToday = P.days[today()] || 0;
  const goalHit = xpToday >= DAILY_GOAL && xpToday - xp < DAILY_GOAL;
  render(`
    <div class="result">
      <div class="trophy">${streakUp ? '🔥' : acc === 100 ? '🌟' : '🏆'}</div>
      <h1>${h(title)}</h1>
      <p class="muted">${streakUp ? `Серия: ${streak} ${plural(streak, 'день', 'дня', 'дней')} подряд!` : CHEERS[Math.floor(Math.random() * CHEERS.length)]}</p>
      <div class="stats">
        <div class="stat o"><b data-count="${xp}" data-prefix="+">+0</b><small>XP</small></div>
        <div class="stat g"><b data-count="${acc}" data-suffix="%">0%</b><small>Точность</small></div>
        <div class="stat b"><b>🔥 ${streak}</b><small>Серия</small></div>
      </div>
      ${goalHit ? '<div class="goal-hit">🎯 Цель дня выполнена!</div>' : `<p class="small muted">${xpToday >= DAILY_GOAL ? `Цель дня выполнена ✓ · сегодня ${xpToday} XP` : `Цель дня: ${xpToday} из ${DAILY_GOAL} XP`}</p>`}
    </div>
    <div class="footer"><div class="footer-in"><button class="btn" data-act="home">Продолжить</button></div></div>`, {
    home: showHome,
  });
  countUp();
}

// ------------------------------------------------------------ повторение (карточки)
function showReviewIntro() {
  tab = 'review';
  setBack(null);
  const s = srsStats(P.srs, today());
  render(`
    ${header()}
    <div class="page">
      <div class="card flash">
        <div style="font-size:56px">🔁</div>
        <h2>${s.due ? `${s.due} ${plural(s.due, 'карточка', 'карточки', 'карточек')} на сегодня` : 'На сегодня всё!'}</h2>
        <p class="muted">${s.due ? 'Карточки, которые пора освежить в памяти.' : 'Новые карточки появятся, когда подойдёт срок повторения. Пройди урок, чтобы добавить слова.'}</p>
      </div>
      ${s.due ? '<button class="btn blue" data-act="go">Начать повторение</button>' : ''}
      <div class="card">
        <div class="kv"><span>Слов в повторении</span><b>${s.total}</b></div>
        <div class="kv"><span>Выучено (держатся неделю и больше)</span><b>${s.learned}</b></div>
      </div>
      <p class="small muted">Как это работает: «Знаю» — карточка вернётся через 1, 3, 7, 16, 35, 90 дней. «Не знаю» — повторим сегодня ещё раз.</p>
    </div>
    ${nav()}`, { ...navActs, go: startReview });
}

function startReview() {
  const ids = dueIds(P.srs, today(), 20);
  if (!ids.length) return showReviewIntro();
  const R = { queue: ids.map((id) => ({ id, again: false })), pos: 0, total: ids.length, known: 0 };
  guardClose(true);
  setBack(() => { stopAudio(); showHome(); });
  reviewCardScreen(R);
}

function reviewCardScreen(R) {
  if (R.pos >= R.queue.length) return finishReview(R);
  const q = R.queue[R.pos];
  const it = itemById(q.id);
  if (!it) { delete P.srs[q.id]; R.pos++; return reviewCardScreen(R); } // слово удалили из базы
  const reverse = (P.srs[q.id][0] >= 2) && Math.random() < 0.5; // окрепшие слова — иногда с русского
  const src = { id: it.audio, text: it.en };
  const front = reverse
    ? `<div class="en">${h(it.ru)}</div><p class="muted">Вспомни по-английски</p>`
    : `<div class="en">${h(it.en)}</div><div class="speakers" style="padding:0">${speakBtn(src)}</div>`;
  render(lessonFrame({ pos: R.pos, total: R.queue.length }, `
    <div class="card flash" id="flash">${front}</div>
  `, '<button class="btn blue" data-act="show">Показать ответ</button>'), {
    ...sayAct,
    quit: () => backFn && backFn(),
    show: () => {
      document.getElementById('flash').innerHTML = `
        <div class="en">${h(it.en)}</div>
        ${ipaHtml(it)}
        <div class="speakers" style="padding:0">${speakBtn(src)}${speakBtn(src, 'slow', '🐢')}</div>
        <div class="ru">${h(it.ru)}</div>
        <div class="example">${speakBtn({ id: it.ex[0].audio, text: it.ex[0].en })}<div><p class="en">${h(it.ex[0].en)}</p><p class="ru">${h(it.ex[0].ru)}</p></div></div>`;
      document.getElementById('footer').innerHTML = `<div class="footer-in"><div class="row">
        <button class="btn red" data-act="no">Не знаю</button><button class="btn" data-act="yes">Знаю</button></div></div>`;
      play(src);
    },
    yes: () => answerReview(R, q, true),
    no: () => answerReview(R, q, false),
  });
  if (!reverse && P.settings.autoplay) play(src);
}

function answerReview(R, q, known) {
  haptic(known ? 'ok' : 'tap');
  // В расписание идёт только первый ответ за сессию; повтор «не знаю» — для закрепления.
  if (!q.again) {
    reviewCard(P, q.id, known, today());
    if (known) R.known++;
    save();
  }
  if (!known && !q.again) R.queue.push({ id: q.id, again: true });
  R.pos++;
  reviewCardScreen(R);
}

function finishReview(R) {
  stopAudio();
  const day = today();
  const before = currentStreak(P, day);
  const xp = Math.max(1, R.total);
  addXp(P, xp, day);
  save();
  const after = currentStreak(P, day);
  showResult({ title: 'Повторение завершено!', xp, acc: Math.round((R.known / R.total) * 100), streak: after, streakUp: after > before });
}

// ------------------------------------------------------------ профиль и настройки
// ID пользователя Telegram (нужен для напоминаний). Вне Telegram — null.
const tgUserId = () => (tg && tg.initDataUnsafe && tg.initDataUnsafe.user ? tg.initDataUnsafe.user.id : null);

// Столбики XP за последние 7 дней; линия — цель дня.
function weekChart() {
  const d0 = today();
  const now = new Date();
  const vals = Array.from({ length: 7 }, (_, k) => P.days[d0 - 6 + k] || 0);
  const max = Math.max(DAILY_GOAL * 1.5, ...vals);
  const bars = vals.map((v, k) => {
    const wd = WEEK[(now.getDay() - 6 + k + 70) % 7];
    return `<div class="wbar ${v >= DAILY_GOAL ? 'hit' : ''}"><span class="v">${v || ''}</span><i style="height:${(v / max) * 100}%"></i><small>${wd}</small></div>`;
  }).join('');
  return `<div class="chart"><div class="goal-line" style="bottom:${Math.round((DAILY_GOAL / max) * 110)}px"></div>${bars}</div>`;
}

function showProfile() {
  tab = 'profile';
  setBack(null);
  const s = srsStats(P.srs, today());
  const lessons = Object.keys(P.done).length;
  const where = cloudAvailable() ? '☁️ В Telegram (облако твоего аккаунта)' : '💻 В этом браузере (режим проверки)';
  render(`
    ${header()}
    <div class="page">
      <div class="card">
        <h3 style="margin-bottom:6px">Статистика</h3>
        <div class="kv"><span>Всего XP</span><b>⚡ ${P.xp}</b></div>
        <div class="kv"><span>Серия сейчас / лучшая</span><b>🔥 ${currentStreak(P, today())} / ${P.streak.best}</b></div>
        <div class="kv"><span>Пройдено уроков</span><b>${lessons}</b></div>
        <div class="kv"><span>Слов в повторении</span><b>${s.total}</b></div>
        <div class="kv"><span>Выучено слов</span><b>${s.learned}</b></div>
      </div>

      <div class="card">
        <h3 style="margin-bottom:12px">XP за неделю</h3>
        ${weekChart()}
      </div>

      <div class="card stack">
        <h3>Уровень</h3>
        <div class="seg">${LEVELS.map((lv) => `<button class="${P.level === lv ? 'on' : ''}" data-act="lv" data-lv="${lv}">${lv}</button>`).join('')}</div>
        <p class="small muted">${P.placement ? `По тесту: ${P.placement.level}. ` : ''}Пройденные уроки сохраняются при смене уровня.</p>
        <button class="btn ghost" data-act="retest">Пройти тест уровня заново</button>
      </div>

      <div class="card stack">
        <h3>Настройки</h3>
        <label class="switch">Автоматически озвучивать <input type="checkbox" id="autoplay" ${P.settings.autoplay ? 'checked' : ''} data-act="autoplay"></label>
        <label class="switch">Звуки «верно / ошибка» <input type="checkbox" ${P.settings.sound !== false ? 'checked' : ''} data-act="sound"></label>
        <label class="switch">Показывать транскрипцию <input type="checkbox" ${P.settings.ipa !== false ? 'checked' : ''} data-act="ipa"></label>
        <label class="switch">Сразу показывать перевод в диалогах <input type="checkbox" id="showtr" ${P.settings.showTr ? 'checked' : ''} data-act="showtr"></label>
        <button class="btn ghost" data-act="voice">🔊 Проверить звук</button>
        <p class="small muted">Озвучка: ${mp3Count() ? `${mp3Count()} записей диктора, остальное — голос телефона` : 'голос телефона (записи диктора ещё не добавлены)'}.</p>
      </div>

      <div class="card stack">
        <h3>🔔 Напоминания в Telegram</h3>
        ${tgUserId() ? `
        <p class="small muted">Бот пишет в 09:00, 13:30 и 20:30. Чтобы он писал тебе, твой ID должен быть в настройках (см. инструкцию).</p>
        <div class="kv"><span>Твой Telegram ID</span><b class="sel" id="myid">${tgUserId()}</b></div>
        <button class="btn ghost" data-act="copyid">Скопировать ID</button>` : `
        <p class="small muted">Открой приложение через бота в Telegram — здесь появится твой Telegram ID для напоминаний.</p>`}
      </div>

      <div class="card stack">
        <h3>Сохранение прогресса</h3>
        <p class="small muted">Где хранится: ${where}. Сохраняется автоматически после каждого урока.</p>
        <div class="row"><button class="btn ghost" data-act="export">Экспорт</button><button class="btn ghost" data-act="import">Импорт</button></div>
        <div id="io"></div>
      </div>

      <button class="btn flat" data-act="reset">Сбросить весь прогресс</button>
      <p class="small muted" style="text-align:center">Hello USA v${VERSION}</p>
    </div>
    ${nav()}`, {
    ...navActs,
    lv: (el) => { P.level = el.dataset.lv; save(); rebuildCourse(); showProfile(); toast(`Уровень: ${P.level}`); },
    retest: () => startPlacement(),
    copyid: () => {
      const id = String(tgUserId());
      const done = () => toast('ID скопирован');
      if (navigator.clipboard) navigator.clipboard.writeText(id).then(done, () => toast('Выдели число и скопируй вручную'));
      else toast('Выдели число и скопируй вручную');
    },
    autoplay: (el) => { P.settings.autoplay = el.checked; save(); },
    sound: (el) => { P.settings.sound = el.checked; setSfx(el.checked); save(); if (el.checked) sfxOk(); },
    ipa: (el) => { P.settings.ipa = el.checked; save(); },
    showtr: (el) => { P.settings.showTr = el.checked; save(); },
    voice: () => play({ id: null, text: 'Hello! Welcome to the United States. How are you doing today?' }),
    export: () => exportProgress(),
    import: () => importUi(),
    reset: async () => {
      if (!(await confirmBox('Удалить весь прогресс? Это нельзя отменить. Сначала можно сделать экспорт.'))) return;
      await resetProgress();
      P = emptyProgress();
      rebuildCourse();
      showWelcome();
    },
  });
}

function exportProgress() {
  const json = JSON.stringify(P);
  const io = document.getElementById('io');
  io.innerHTML = `<p class="small muted">Это твой прогресс. Сохрани текст (например, отправь себе в «Избранное» Telegram).</p>
    <textarea class="io" readonly>${h(json)}</textarea>`;
  const ta = io.querySelector('textarea');
  ta.focus();
  ta.select();
  if (navigator.clipboard) navigator.clipboard.writeText(json).then(() => toast('Скопировано в буфер'), () => {});
  if (!tg) {
    // В обычном браузере ещё и скачиваем файл.
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    a.download = `hello-usa-progress-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
}

function importUi() {
  const io = document.getElementById('io');
  io.innerHTML = `<p class="small muted">Вставь текст экспорта или выбери файл. Текущий прогресс будет заменён.</p>
    <textarea class="io" id="imp" placeholder='{"v":1,...}'></textarea>
    <input type="file" id="impfile" accept=".json,application/json">
    <button class="btn" data-act="doimport">Загрузить прогресс</button>`;
  document.getElementById('impfile').onchange = async (e) => {
    const f = e.target.files[0];
    if (f) document.getElementById('imp').value = await f.text();
  };
  actions.doimport = async () => {
    let data = null;
    try { data = sanitizeProgress(JSON.parse(document.getElementById('imp').value)); } catch {}
    if (!data) return toast('Это не похоже на файл прогресса Hello USA');
    if (!(await confirmBox('Заменить текущий прогресс загруженным?'))) return;
    P = data;
    save();
    rebuildCourse();
    toast('Прогресс загружен');
    P.level ? showProfile() : showWelcome();
  };
}

main();
