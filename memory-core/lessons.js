// SPDX-License-Identifier: MIT
// 教训记忆（lessons）——2026-12-19：把「失败 + 改进」的对话变成可复用的教训（纯函数，不写盘）。
export const LESSON_FAIL_RE = /失败|错了|搞砸|崩了|卡住|卡死|打不过|踩坑|翻车|忘了|忘记了|没成功|不行|出问题|报错/;
export const LESSON_FIX_RE = /下次|以后|别再|下次别|记住|应该|要记得|教训|不能再|改成|改用|记得先|先.+再/;

function splitSentences(text) {
  return String(text ?? '').split(/[。；;！!？?\n]/).map((s) => s.trim()).filter(Boolean);
}

/** 识别一句话里的教训：必须同时有失败词 + 改进词。 */
export function detectLesson(text) {
  const s = String(text ?? '').trim();
  if (!s || !LESSON_FAIL_RE.test(s) || !LESSON_FIX_RE.test(s)) return null;
  const parts = splitSentences(s);
  const cause = (parts.find((p) => LESSON_FAIL_RE.test(p)) || s).slice(0, 120);
  const fix = (parts.find((p) => LESSON_FIX_RE.test(p)) || s).slice(0, 120);
  const scene = /方舟|干员|部署|关卡|战斗|打不过/.test(s) ? 'game'
    : /插件|脚本|工具|代码|报错|命令/.test(s) ? 'tool'
    : /群|私聊|聊天|说话/.test(s) ? 'chat' : 'chat';
  return { cause, fix, scene, confidence: 0.4 };
}

/** 生成一条教训记录字段（交给 addMemoryRecord）。 */
export function extractLesson(text, now = Date.now()) {
  const d = detectLesson(text);
  if (!d) return null;
  return {
    text: String(text ?? '').trim().slice(0, 120), kind: 'event', region: 'lessons',
    tags: ['教训', 'lessons'], cause: d.cause, fix: d.fix, lessonScene: d.scene, confidence: d.confidence,
    createdAt: new Date(now).toISOString(), lastSeenAt: new Date(now).toISOString(),
  };
}

/** 选择当前场景/上下文用得上的教训（最多 2 条）。 */
export const LESSON_MATCH_DEFAULTS = { sceneBonus: 100, triggerBonus: 80, minScore: 80, limit: 2 };

export function matchLessons(records, { scene = '', context = '', recipe } = {}) {
  const cfg = { ...LESSON_MATCH_DEFAULTS, ...(recipe || {}) };
  const hay = String(context ?? '');
  const all = (Array.isArray(records) ? records : []).filter((r) => r && (r.region === 'lessons' || (Array.isArray(r.tags) && r.tags.includes('教训'))) && !r.dormant);
  const scored = all.map((r) => {
    let s = Number(r.importance) || 0;
    if (scene && (r.lessonScene === scene || (scene === 'chat' && r.lessonScene === 'tool'))) s += Number(cfg.sceneBonus) || 0;
    if (r.triggerKey && hay.includes(String(r.triggerKey))) s += Number(cfg.triggerBonus) || 0;
    return { r, s };
  }).filter((x) => x.s >= (Number(cfg.minScore) || 80)).sort((a, b) => b.s - a.s);
  return scored.slice(0, Number(cfg.limit) || 2).map((x) => x.r);
}
