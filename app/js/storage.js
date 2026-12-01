// Где хранится прогресс.
//  • Внутри Telegram — Telegram CloudStorage: у каждого аккаунта свой, переживает
//    смену телефона и переустановку.
//  • Всегда дополнительно — localStorage браузера (запасная копия и режим отладки
//    в обычном браузере).
// При загрузке берём ту копию, которая новее.
import { emptyProgress, fromChunks, sanitizeProgress, toChunks } from './progress.js';

const tg = () => window.Telegram && window.Telegram.WebApp;
const userId = () => tg()?.initDataUnsafe?.user?.id || 'guest';
const localKey = () => `hellousa_progress_${userId()}`; // свой ключ на каждый аккаунт

export function cloudAvailable() {
  const w = tg();
  return !!(w && w.initData && w.CloudStorage && w.isVersionAtLeast && w.isVersionAtLeast('6.9'));
}

function cloudCall(method, ...args) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), 5000);
    tg().CloudStorage[method](...args, (err, res) => {
      clearTimeout(timer);
      err ? reject(err) : resolve(res);
    });
  });
}

async function loadCloud() {
  const meta = await cloudCall('getItem', 'p_meta');
  if (!meta) return null;
  const { n } = JSON.parse(meta);
  lastChunks = n;
  const keys = Array.from({ length: n }, (_, i) => `p_${i}`);
  const vals = await cloudCall('getItems', keys);
  return sanitizeProgress(fromChunks(keys.map((k) => vals[k] || '')));
}

function loadLocal() {
  try {
    return sanitizeProgress(JSON.parse(localStorage.getItem(localKey())));
  } catch {
    return null;
  }
}

export async function loadProgress() {
  const local = loadLocal();
  let cloud = null;
  if (cloudAvailable()) {
    try {
      cloud = await loadCloud();
    } catch (e) {
      console.warn('CloudStorage недоступен, берём локальную копию', e);
    }
  }
  const best = [cloud, local].filter(Boolean).sort((a, b) => b.updated - a.updated)[0];
  return best || emptyProgress();
}

let timer = null;
let lastChunks = 0;
let status = 'ok';
export const saveStatus = () => status;

// Сохраняем сразу локально и с небольшой задержкой в облако (чтобы не дёргать его на каждый клик).
export function saveProgress(p) {
  p.updated = Date.now();
  try {
    localStorage.setItem(localKey(), JSON.stringify(p));
  } catch (e) {
    console.warn('localStorage недоступен', e);
  }
  if (!cloudAvailable()) return;
  clearTimeout(timer);
  timer = setTimeout(() => saveCloud(p), 800);
}

async function saveCloud(p) {
  const chunks = toChunks(p);
  try {
    for (let i = 0; i < chunks.length; i++) await cloudCall('setItem', `p_${i}`, chunks[i]);
    await cloudCall('setItem', 'p_meta', JSON.stringify({ n: chunks.length, updated: p.updated }));
    if (lastChunks > chunks.length) {
      const extra = Array.from({ length: lastChunks - chunks.length }, (_, i) => `p_${chunks.length + i}`);
      await cloudCall('removeItems', extra);
    }
    lastChunks = chunks.length;
    status = 'ok';
  } catch (e) {
    status = 'error';
    console.warn('Не удалось сохранить в CloudStorage', e);
  }
}

export async function resetProgress() {
  try {
    localStorage.removeItem(localKey());
  } catch {}
  if (cloudAvailable()) {
    try {
      const keys = await cloudCall('getKeys');
      if (keys.length) await cloudCall('removeItems', keys);
    } catch (e) {
      console.warn(e);
    }
  }
}
