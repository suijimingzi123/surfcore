// SPDX-License-Identifier: MIT
// 自传体（autobio）——2026-12-19：里程碑/初识/第一次这类身份连续性的锚点。
export const MILESTONE_RE = /(?:第一次|初次|头一次)(?:一起|和你|与我|见到|见|认识|聊|说话|见面)|初识|初见|第一次见面|里程碑|从今天起|记住这一天|正式(?:开始|成为|上线)/;
export function detectMilestone(text) { return MILESTONE_RE.test(String(text ?? '')); }
export function extractMilestone(text, now = Date.now()) {
  const s = String(text ?? '').trim();
  if (!s || !detectMilestone(s)) return null;
  return { text: s.slice(0, 100), kind: 'event', region: 'autobio', tags: ['自传体', '里程碑'], milestone: s.slice(0, 60), importance: 90, createdAt: new Date(now).toISOString(), lastSeenAt: new Date(now).toISOString() };
}
export function listMilestones(records) {
  return (Array.isArray(records) ? records : []).filter((r) => r && (r.region === 'autobio' || (Array.isArray(r.tags) && r.tags.includes('里程碑'))) && !r.dormant);
}
