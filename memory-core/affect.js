// SPDX-License-Identifier: MIT
// 心境（affect）——2026-12-19：短时情绪状态（不是事实；不进关系/不拿来做奖励）。
export const MOODS = [
  ['开心', /开心|高兴|好耶|哈哈|快乐|激动/], ['难过', /难过|伤心|失落|想哭|唉/],
  ['生气', /生气|气死|火大|愤怒|烦/], ['委屈', /委屈|冤枉|不公平/],
  ['紧张', /紧张|害怕|担心|慌/], ['无聊', /无聊|没意思/], ['安心', /安心|放松|舒服/],
];
export function detectMood(text) {
  const s = String(text ?? '');
  for (const [label, re] of MOODS) if (re.test(s)) return { mood: label, intensity: 0.5 };
  return null;
}
export function extractAffect(text, now = Date.now()) {
  const d = detectMood(text); if (!d) return null;
  return { text: String(text ?? '').trim().slice(0, 80), kind: 'emotion', region: 'affect', tags: ['心境', 'affect'], mood: d.mood, intensity: d.intensity, createdAt: new Date(now).toISOString(), lastSeenAt: new Date(now).toISOString() };
}
export function currentMood(records, { now = Date.now(), windowMs = 6 * 3600_000 } = {}) {
  const rs = (Array.isArray(records) ? records : []).filter((r) => r && r.region === 'affect' && r.mood && !r.dormant);
  let best = null, bt = 0;
  for (const r of rs) { const t = Date.parse(r.createdAt || r.lastSeenAt || ''); if (Number.isFinite(t) && now - t <= windowMs && t > bt) { best = r; bt = t; } }
  return best;
}
