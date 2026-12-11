'use strict';

function findPotentialRecurrences(memories, now = Date.now()) {
  const groups = new Map();
  memories.forEach((item) => {
    const key = item.text.trim().toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ');
    if (!key) return;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  });

  const day = 86400000;
  const predictions = [];
  groups.forEach((items) => {
    if (items.length < 3) return;
    const timestamps = items.map((item) => Date.parse(item.createdAt)).filter(Number.isFinite).sort((a, b) => a - b);
    if (timestamps.length < 3) return;
    const gaps = timestamps.slice(1).map((value, index) => (value - timestamps[index]) / day);
    const orderedGaps = [...gaps].sort((a, b) => a - b);
    const medianGap = orderedGaps[Math.floor(orderedGaps.length / 2)];
    if (medianGap < 7 || medianGap > 90 || !gaps.every((gap) => Math.abs(gap - medianGap) <= Math.max(3, medianGap * 0.35))) return;
    const nextDate = timestamps[timestamps.length - 1] + medianGap * day;
    if (nextDate > now && nextDate <= now + 90 * day) {
      predictions.push({ text: items[0].text, nextDate, medianGap });
    }
  });
  return predictions.sort((a, b) => a.nextDate - b.nextDate).slice(0, 3);
}

globalThis.SovereignInsights = { findPotentialRecurrences };
if (typeof module !== 'undefined' && module.exports) module.exports = { findPotentialRecurrences };
