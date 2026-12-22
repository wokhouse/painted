import { deck } from './data/daily-1.js';
import { deOfColors, paintColor, scoreFor, tierFor } from './engine.js';

/** @import { Hex } from './vendor/spectral.js' */
/** @import { Result } from './types/game.js' */

const start = Date.parse('2026-12-21T00:00:00Z');
const span = 1000;
// Append only for a future 1,000-day block. If a block starts without a
// new edition, reserve that slot with the first deck before extending.
const editions = [deck];

/** @param {number} now @param {readonly (typeof deck)[]} [blocks] */
export function dailyAt(now, blocks = editions) {
  const date = new Date(now);
  if (!(date.getTime() >= start)) return null;
  const offset = Math.floor((now - start) / 86400000);
  const edition = blocks[Math.floor(offset / span)] ?? deck;
  const [hex, recipe] = edition[offset % span];
  return { day:date.toISOString().slice(0, 10), target:{ hex, recipe, difficulty:recipe.length } };
}

/** @param {Hex} goal @param {Hex} hex @returns {Result} */
export function judge(goal, hex) {
  const delta = deOfColors(paintColor(goal), paintColor(hex));
  const score = scoreFor(delta);
  return { score, delta, hex, tier:tierFor(score) };
}

/** @param {unknown} value @returns {value is Hex} */
function isHex(value) {
  return typeof value === 'string' && /^#[0-9A-F]{6}$/.test(value);
}

// One transaction per attempt, keyed by the inspected UTC day. Overlapping
// read/write transactions serialize across tabs. Never replace a record,
// even if it is unreadable, and don't reveal a score until commit.
/** @param {string} day @param {Hex} goal @param {Hex} [mix] @returns {Promise<Result | null>} */
export function dailyResult(day, goal, mix) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('painted.daily', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('scores');
    open.onerror = open.onblocked = () => {
      // A blocked open can still succeed later. Don't claim after reporting failure.
      open.onsuccess = () => open.result.close();
      reject(Error('Cannot open Daily scores'));
    };
    open.onsuccess = () => {
      const db = open.result;
      try {
        const tx = db.transaction('scores', mix ? 'readwrite' : 'readonly');
        const store = tx.objectStore('scores');
        const read = store.get(day);
        /** @type {Result | null} */
        let result = null;
        read.onsuccess = () => {
          /** @type {unknown} */
          const saved = read.result;
          if (saved === undefined) {
            if (!mix) return;
            result = judge(goal, mix);
            store.add({ goal, hex:mix, score:result.score }, day);
          } else if (saved && typeof saved === 'object' && 'goal' in saved && saved.goal === goal &&
                     'hex' in saved && isHex(saved.hex) && 'score' in saved) {
            result = judge(goal, saved.hex);
            if (saved.score !== result.score) tx.abort();
          } else tx.abort();
        };
        tx.onabort = () => reject(Error('Cannot verify Daily score'));
        tx.oncomplete = () => resolve(result);
      } catch (error) {
        reject(error);
      } finally {
        db.close();
      }
    };
  });
}
