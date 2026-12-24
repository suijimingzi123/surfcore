// SPDX-License-Identifier: MIT
// 元记忆（metamemory）——2026-12-19：记录「我知道什么/有多确定/是否被否证」。
export function markVerified(records, match, { now = Date.now(), confidence = 0.9 } = {}) {
  const key = String(match ?? '').trim(); if (!key) return 0;
  let n = 0;
  for (const r of (Array.isArray(records) ? records : [])) {
    if (!r) continue;
    if (String(r.id) === key || String(r.text ?? '').includes(key)) {
      r.verifiedAt = new Date(now).toISOString(); r.refuted = false;
      r.confidence = Math.max(0, Math.min(1, Number(confidence) || 0.9)); n += 1;
    }
  }
  return n;
}
export function markRefuted(records, match, now = Date.now()) {
  const key = String(match ?? '').trim(); if (!key) return 0;
  let n = 0;
  for (const r of (Array.isArray(records) ? records : [])) {
    if (!r) continue;
    if (String(r.id) === key || String(r.text ?? '').includes(key)) {
      r.verifiedAt = new Date(now).toISOString(); r.refuted = true; r.confidence = 0.1; n += 1;
    }
  }
  return n;
}
export function epistemicStats(records) {
  const all = Array.isArray(records) ? records.filter(Boolean) : [];
  let high = 0, mid = 0, low = 0, refuted = 0;
  for (const r of all) {
    if (r.refuted === true) refuted += 1;
    const c = Number(r.confidence);
    if (!Number.isFinite(c)) continue;
    if (c >= 0.7) high += 1; else if (c >= 0.4) mid += 1; else low += 1;
  }
  return { total: all.length, high, mid, low, refuted };
}
