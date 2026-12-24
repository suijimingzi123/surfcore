// SPDX-License-Identifier: MIT
import { withRegion, REGIONS } from './region.js';
import { dueProspective, matchEventProspective } from './prospective.js';
import { matchLessons } from './lessons.js';
import { currentMood } from './affect.js';
// Copyright (c) 2026 Derpyu520 and qq-bridge / QSH contributors
// Part of the surfcore project.
﻿/**
 * memory-prompt-layered.js —— 分层/命中式注入（P2，2026-12-12）
 *
 * 设计依据（详见 `记忆系统-人脑模型设计-2026-12-12.md` 第 11 节）：
 *   人平时说话不会把一整串记忆读一遍，靠的是「经验片段被场景触发」；
 *   只有深度思考时才一次性调很多东西。所以注入拆成：
 *
 *     [索引]   我会什么（一行，只知道"有这回事"，不展开）
 *     [命中]   当前场景/话题真正用得上的技能（默认最多 2 条）
 *     [近期]   最近 1~2 天发生的事（一小段）
 *
 * 为什么单独一个文件：这是新架构的试验田。出问题时删掉这个文件即可，
 * 不会波及 `memory-card.js` 里的老渲染逻辑。
 *
 * 注意：本模块**不写文件、不改状态**，只负责"算出一段文本"；
 * 落盘/切换由调用方决定（见 scripts/preview-layered-prompt.mjs）。
 */
import { hitsOf, strengthOf } from './memory-card.js';

/** 默认预算（字数）。全部可被 options.limits 覆盖。 */
export const LAYERED_DEFAULTS = Object.freeze({
  indexChars: 80,     // 索引行
  indexMaxItems: 4,   // 索引最多列几项
  hitChars: 120,      // 单条命中
  hitMaxItems: 2,     // 最多展开几条命中
  recentChars: 150,   // 近期小结
  recentDays: 2,      // "近期"算几天
  maxChars: 600,      // 整段注入目标上限（软限制：1.5 倍内不强裁）
});

const SCENE_KEYWORDS = Object.freeze({
  game: ['方舟', '部署', '干员', '关卡', '战斗', '放人', '拖', '地图', '敌人', '猎狗', '主道', '绿格', '卡'],
  chat: ['群', '私聊', '聊天', '说话', '聊天记录', '消息', '主人', '称呼'],
  bili: ['B站', '视频', '弹幕', '番剧'],
});

function clip(s, n) {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  if (!t) return '';
  return t.length <= n ? t : `${t.slice(0, Math.max(1, n - 1))}…`;
}

/** 一条记录拿来做"技能"时的标题：优先 title，其次取 text 的前半句。 */
function skillLabel(record) {
  const title = clip(record?.title, 24);
  if (title) return title;
  const first = String(record?.text ?? '').split(/[。；;，,\n]/)[0];
  return clip(first, 24);
}

/** 场景关键词集合：scene + 上下文文本里出现的词。 */
function sceneWords(scene, context) {
  const words = new Set(SCENE_KEYWORDS[scene] ?? []);
  const ctx = String(context ?? '');
  for (const list of Object.values(SCENE_KEYWORDS)) {
    for (const w of list) if (ctx.includes(w)) words.add(w);
  }
  return words;
}

/** 命中判定：**只看 tags + title**，不看正文。
 *  2026-12-12 踩过：正文里出现「主人」这种常用词，会让「卡住别硬猜」在聊天场景里误命中。
 *  触发器就该是显式的（tag/标题），不是"正文里恰好有某个词"。 */
function isHit(record, words) {
  if (!words.size) return false;
  const hay = `${record?.title ?? ''} ${(record?.tags ?? []).join(' ')}`;
  for (const w of words) {
    if (w.length < 2) continue;                       // 单字触发器太吵，忽略
    if (hay.includes(w)) return true;
  }
  return false;
}

/**
 * 算出分层注入文本。
 * @param {{records:Array}} card 记忆卡
 * @param {{scene?:'game'|'chat'|'bili'|'', context?:string, now?:number, limits?:object}} options
 * @returns {{text:string, stats:{indexItems:number, hitItems:number, recentItems:number, chars:number, matched:string[]}}}
 */
export function renderLayeredPrompt(card, options = {}) {
  const now = Number.isFinite(Number(options.now)) ? Number(options.now) : Date.now();
  const limits = { ...LAYERED_DEFAULTS, ...(options.limits ?? {}) };
  const scene = ['game', 'chat', 'bili'].includes(options.scene) ? options.scene : '';
  const words = sceneWords(scene, options.context);
  // 2026-12-14：盘上卡可能没有 region（旧卡/被别的写入路径洗掉），读取时补算，保证注入用它
  const records = (Array.isArray(card?.records) ? card.records.filter(Boolean) : []).map((r) => (r.region ? r : withRegion(r)));

  // ── ① 技能池：**只认 layer==='skill'**（晋级出来的），外加调用方显式传入的。
  // 2026-12-12：以前还按 /要点|必须|别|先/ 猜"看起来像做法"，结果把「别扯什么画风」这种闲聊
  // 也当成技能了 —— 伪阳性太严重。宁可一开始是空的，也不能把闲聊塞进"我会的本事"。
  const explicit = Array.isArray(options.skills) ? options.skills : [];
  const skillPool = [
    ...records.filter((r) => r.layer === 'skill').map((r) => ({ record: r })),
    ...explicit.map((r) => ({ record: { layer: 'skill', ...r } })),
  ]
    .map((x) => ({ ...x, strength: strengthOf(x.record, now) }))
    .sort((a, b) => b.strength - a.strength);

  // ── ② 索引：只列标签，不展开 ──
  const indexItems = [];
  for (const { record } of skillPool) {
    const label = skillLabel(record);
    if (!label || indexItems.includes(label)) continue;
    indexItems.push(label);
    if (indexItems.length >= limits.indexMaxItems) break;
  }
  let indexLine = indexItems.length
    ? `## 我会的本事（只是索引，需要时再展开）\n- ${indexItems.join(' / ')}`
    : '';
  if (indexLine.length > limits.indexChars + 20) {
    indexLine = clip(indexLine, limits.indexChars + 20);
  }

  // ── ③ 命中：当前场景真正用得上的 ──
  const hits = [];
  const matched = [];
  const matchedIds = [];   // 命中的记录 id（供 touchMatchedSkills 记一次使用）
  for (const { record } of skillPool) {
    if (!isHit(record, words)) continue;
    const label = skillLabel(record);
    const body = clip(record.text, limits.hitChars - (label ? label.length + 3 : 0));
    if (!body) continue;
    hits.push(label ? `- **${label}**：${body}` : `- ${body}`);
    matched.push(label || body);
    if (record?.id) matchedIds.push(String(record.id));
    if (hits.length >= limits.hitMaxItems) break;
  }
  const hitBlock = hits.length ? `## 现在用得上的\n${hits.join('\n')}` : '';

  // ── ④ 近期：最近 N 天的事。**按场景优先**（游戏场景别塞私聊寒暄），不够再补 ──
  const since = now - limits.recentDays * 86_400_000;
  const candidates = records
    .filter((r) => {
      if (r.layer === 'skill') return false;
      // 2026-12-16：休眠标记终于被读到——休眠的不进注入（原文仍在卡里，检索还能查）
      if (r.dormant === true) return false;
      if (r.refuted === true) return false;
      if (REGIONS[r.region] && REGIONS[r.region].inject === false) return false;
      // 2026-12-14：语义/程序性区不进"最近"（事实走长期块，技能走索引）
      if (r.region === 'sm' || r.region === 'pm') return false;
      // 太短的是「没有啊」「好」这类复读，放进去只占预算没有信息量
      const body = String(r.text ?? '').trim();
      if (body.length < 12) return false;
      // 2026-12-13：图片/表情/@ 开头的是纯噪声，不占工作记忆
      if (/\[图片\]|\[表情\]|\[CQ:/.test(body)) return false;
      if (/^@/.test(body)) return false;
      const t = hitsOf(r)[hitsOf(r).length - 1] ?? 0;
      return t >= since;
    })
    .sort((a, b) => {
      // 2026-12-13 评测发现：注入里全是闲聊，**事实一条都进不去**。
      // 事实（kind=fact）比闲聊重要——同样新，优先带事实。
      const fa = a.kind === 'fact' ? 1 : 0;
      const fb = b.kind === 'fact' ? 1 : 0;
      if (fa !== fb) return fb - fa;
      const ta = hitsOf(a)[hitsOf(a).length - 1] ?? 0;
      const tb = hitsOf(b)[hitsOf(b).length - 1] ?? 0;
      return tb - ta;
    });
  // 与场景相关的排前面（用 tags/title/正文做宽松匹配，这里允许看正文——只是排序，不是命中判定）
  const sceneRelevant = (r) => {
    if (!words.size) return true;
    const hay = `${r.title ?? ''} ${r.text ?? ''} ${(r.tags ?? []).join(' ')}`;
    for (const w of words) if (w.length >= 2 && hay.includes(w)) return true;
    return false;
  };
  // 2026-12-13 实测问题：4 条"场景相关"的旧碎片会把**刚记的新事**挤出去，
  // 表现是"明明说了它记住了，下次却想不起来"。修法：
  //   ① 场景相关的排前面，但按强度（不是只按时间）排序；
  //   ② **最新一条无条件占一个位**（新记忆必须能被看见）。
  // 2026-12-13：事实优先于"场景相关"——评测里 4 条闲聊把事实全挤掉了。
  const factRows = candidates.filter((r) => r.kind === 'fact');
  const otherRows = [...candidates.filter((r) => r.kind !== 'fact' && sceneRelevant(r)), ...candidates.filter((r) => r.kind !== 'fact' && !sceneRelevant(r))];
  const picked = [...factRows, ...otherRows].slice(0, 4);
  const latest = candidates[0];
  if (latest && !picked.includes(latest)) {
    if (picked.length >= 4) picked[picked.length - 1] = latest;
    else picked.push(latest);
  }
  const recent = picked.map((r) => `- ${clip(r.text, 60)}`).filter(Boolean);
  // 2026-12-16：复习变牢扩到普通记忆——进了注入的（近期/长期事实）也算"被用到"，记 hits
  for (const r of picked) if (r?.id && !matchedIds.includes(String(r.id))) matchedIds.push(String(r.id));
  let recentBlock = recent.length ? `## 最近这些天\n${recent.join('\n')}` : '';
  // 注意：这里**不能**用 clip()——它会把换行压成空格，导致几条记录粘成一行。
  // 只按字数截断，保留换行结构。
  if (recentBlock.length > limits.recentChars + 60) {
    recentBlock = `${recentBlock.slice(0, limits.recentChars + 59)}…`;
  }

  // ── ⑤ 长期事实：**不受 7 天限制**（2026-12-14 修正）
  // 之前只看最近 7 天，结果"她喜欢紫色/生日是哪天"这种事实过了 7 天就彻底消失。
  // 事实和偏好应该常驻，直到被新事实覆盖。
  const seenAt = (r) => {
    const t = Date.parse(String(r.lastSeenAt ?? r.createdAt ?? ''));
    return Number.isFinite(t) ? t : 0;
  };
  const longFacts = records
    .filter((r) => (r.region === 'sm' || r.manual === true) && r.dormant !== true && r.refuted !== true && !(REGIONS[r.region] && REGIONS[r.region].inject === false) && r.layer !== 'skill' && r.region !== 'pm' && String(r.text ?? '').trim().length <= 48
      && !/\[图片\]|\[表情\]|\[CQ:|^@/.test(String(r.text ?? '')))
    .slice()
    .sort((a, b) => (Number(b.importance) || 0) - (Number(a.importance) || 0) || seenAt(b) - seenAt(a))
    .slice(0, 3);
  // 2026-12-16：长期事实进注入也算一次使用（同样记 hits）
  for (const r of longFacts) if (r?.id && !matchedIds.includes(String(r.id))) matchedIds.push(String(r.id));
  const factBlock = longFacts.length
    ? '## 长期记住的事\n' + longFacts.map((r) => '- ' + clip(String(r.text ?? ''), 42)).join('\n')
    : '';

  // 2026-12-18：前瞻记忆触发块（只出现到期/线索命中的 pending 承诺；没命中不占字）
  const proDue = dueProspective(records, now);
  const proEvt = matchEventProspective(records, options.context);
  const proItems = [...proDue, ...proEvt].filter((r, i, arr) => arr.indexOf(r) === i).slice(0, 2);
  // 2026-12-19：教训记忆块（场景/线索命中才出现，最多 2 条）
  const lessonItems = matchLessons(records, { scene, context: options.context });
  const lessonsBlock = lessonItems.length ? '## 踩过的坑（教训）\n' + lessonItems.map((r) => '- 当时：' + clip(String(r.cause ?? r.text ?? ''), 34) + ' → 下次：' + clip(String(r.fix ?? ''), 34)).join('\n') : '';
  const prospectiveIds = proItems.map((r) => r?.id).filter(Boolean).map(String);
  const prospectiveBlock = proItems.length ? '## 之前答应过/要记得的\n' + proItems.map((r) => '- ' + clip(String(r.text ?? ''), 60)).join('\n') : '';

  // 2026-12-19：心境（最近 6h 内的 affect 记录）——只作状态提示
  const moodRec = currentMood(records, { now });
  const moodBlock = moodRec ? '## 此刻心情\n- ' + clip(String(moodRec.mood ?? ''), 20) : '';
  // 2026-12-19：接收箱的“锁屏预览”（只列最近未读 3 条，点开/回复用 qq_attention）
  const attItems = Array.isArray(options.attentionItems) ? options.attentionItems.slice(0, 3) : [];
  const attentionBlock = attItems.length ? '## 接收箱（未读提示；用法：qq_attention list / digest 看；open|ignore|important|silent|block 用 id 或关键词；silent=整个频道，block=这个发信人）\n' + attItems.map((it) => '- [' + String(it.id || '').slice(0, 10) + '] ' + clip(String(it.channel || it.source || ''), 16) + ' ' + clip(String(it.senderName || it.senderId || ''), 10) + '：' + clip(String(it.text || ''), 34)).join('\n') : '';

  let parts = [indexLine, hitBlock, recentBlock, factBlock, prospectiveBlock, lessonsBlock, moodBlock, attentionBlock].filter(Boolean);
  let text = parts.join('\n\n');
  // 总预算：长期事实比"近期碎片"重要，超限先砍近期
  if (text.length > limits.maxChars && recentBlock) {
    parts = [indexLine, hitBlock, factBlock, prospectiveBlock, lessonsBlock, moodBlock, attentionBlock].filter(Boolean);
    text = parts.join('\n\n');
  }
  // 2026-12-14：软限制——超过目标 1.5 倍才硬裁（避免把命中/事实切掉）
  const softCap = Math.round((Number(limits.maxChars) || 600) * 1.5);
  if (text.length > softCap) {
    text = text.slice(0, softCap - 1) + '…';
  }
  return {
    text,
    stats: {
      indexItems: indexItems.length,
      hitItems: hits.length,
      recentItems: recent.length,
      chars: text.length,
      matched,
      matchedIds,
      prospectiveItems: proItems.length,
      prospectiveIds,
      lessonItems: lessonItems.length,
      mood: moodRec ? moodRec.mood : undefined,
      attentionItems: attItems.length,
    },
  };
}


