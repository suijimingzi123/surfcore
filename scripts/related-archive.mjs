#!/usr/bin/env node
/**
 * 相关消息存档（独立脚本，不依赖桥接、不需要她参与）
 *
 * 做什么：从 OneBot 拉群/私聊历史，把**和她有关**的消息挑出来，原文长期存进
 * `state/related/YYYY-MM-DD.jsonl`（按天分文件，**不自动删**，用内存换 token）。
 *
 * 什么算"和她有关"（只看"是不是冲她来的"，不看内容重要性）：
 *   · 私聊：全部
 *   · 主人说的：全部
 *   · @她 / 正文叫她名字 / 命中唤醒关键词
 *   · 引用她的消息
 *   · 她自己的发言（权重脚本要用它算"她回了谁"）
 *   · 她发言之后的 2 条上下文（让"她回了什么"能读懂）
 *
 * 为什么单独一个脚本：存档是"只写不读"的原料层，坏了不能影响聊天；
 * 权重脚本和门禁都只读它，不碰 OneBot、不碰桥接。
 *
 * 用法：
 *   node scripts/related-archive.mjs                 # 跑一次（默认）
 *   node scripts/related-archive.mjs --loop 120      # 每 120 秒跑一次
 *   node scripts/related-archive.mjs --dry-run       # 只打印不落盘
 *   node scripts/related-archive.mjs --chat group:123456789 --limit 50
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STATE_DIR = path.join(ROOT, 'state');
/**
 * 原文放哪（2026-11-22 主人拍板搬走）：
 * 以前写 `state/related/`——那是桥接仓库内部目录，而**检索（qq_memory_search）只扫 `<记忆目录>`**，
 * 于是"原文一直在采、她去文件夹翻却翻不到"，11-21 起彻底断了。
 * 现在主存储跟记忆放一起，`.md` 视图由 `scripts/qq-raw-export.mjs` 从同一份 jsonl 生成。
 */
const ARCHIVE_ROOT = process.env.QQ_ARCHIVE_ROOT || (fs.existsSync('D:\\大肥鱼记忆') ? 'D:\\大肥鱼记忆' : path.join(os.homedir(), '大肥鱼记忆'));
// 2026-11-22 主人要求：QQ 的全部记忆都在 `大肥鱼记忆\QQ` 里，所以原文也搬进去。
const RELATED_DIR = process.env.QQ_RELATED_DIR || path.join(ARCHIVE_ROOT, 'QQ', '_原文');
const LEGACY_DIR = path.join(STATE_DIR, 'related');   // 老位置：只读兜底，不再写入
const INDEX_FILE = path.join(RELATED_DIR, '_index.json');
const CONFIG_FILE = path.join(ROOT, 'config.json');
const SOCIAL_FILE = path.join(STATE_DIR, 'social-v2.json');
const SELF_FILE = path.join(STATE_DIR, 'self-identity.json');

const DEFAULTS = Object.freeze({
  limit: 100,          // 每次拉多少条历史
  contextAfterSelf: 2, // 她发言后额外保留几条上下文
  relatedKeepDays: 0,  // 0 = 永久保留
});

function readJson(file, fallback = null) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}

function dayKey(ms) {
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** 把 OneBot 的 message 段数组拼成纯文本，并抽出 at/reply 标记。 */
export function parseSegments(segments = []) {
  let text = '';
  const at = [];
  const replyIds = [];
  for (const seg of Array.isArray(segments) ? segments : []) {
    const type = String(seg?.type ?? '');
    const data = seg?.data ?? {};
    if (type === 'text') text += String(data.text ?? '');
    else if (type === 'at') at.push(String(data.qq ?? ''));
    else if (type === 'reply') replyIds.push(String(data.id ?? ''));
    else if (type === 'image') text += '[图片]';
    else if (type === 'face') text += '[表情]';
    else if (type === 'record') text += '[语音]';
    else if (type === 'video') text += '[视频]';
    else if (type === 'forward') text += '[转发]';
  }
  return { text: text.trim(), at, replyIds };
}

/** 一条 OneBot 历史消息 → 统一记录（不含"是否相关"的判定）。 */
export function normalizeMessage(msg, { key, selfId, ownerQQ } = {}) {
  if (!msg || typeof msg !== 'object') return null;
  const sender = msg.sender ?? {};
  const uid = String(msg.user_id ?? sender.user_id ?? '');
  const { text, at, replyIds } = parseSegments(msg.message);
  const msgId = String(msg.message_id ?? msg.messageId ?? '');
  if (!msgId) return null;
  return {
    t: Number(msg.time) > 1e12 ? Number(msg.time) : Math.round(Number(msg.time) * 1000) || Date.now(),
    msgId,
    seq: Number.isFinite(Number(msg.message_seq ?? msg.real_seq)) ? Number(msg.message_seq ?? msg.real_seq) : null,
    key: String(key ?? ''),
    who: String(sender.card || sender.nickname || uid || '?'),
    uid,
    self: uid === String(selfId ?? ''),
    owner: uid === String(ownerQQ ?? ''),
    atMe: at.includes(String(selfId ?? '')),
    replyIds,
    text
  };
}

/**
 * 判定一条消息是否"和她有关"。
 * 注意：**只看"是不是冲她来的"，不看内容重要性**（2026-11-09 主人强调）。
 */
export function isRelated(record, { key, selfNicknames = [], keywords = [] } = {}) {
  if (!record) return false;
  if (String(key ?? record.key).startsWith('private:')) return true; // 私聊全收
  if (record.owner) return true;                                    // 主人说的全收
  if (record.self) return true;                                     // 她自己的发言（权重要用）
  if (record.atMe) return true;
  const text = String(record.text ?? '');
  if (selfNicknames.some((n) => n && text.includes(n))) return true;
  if (keywords.some((k) => k && text.includes(k))) return true;
  return false;
}

/** 从 social-v2.json + config 里收集判定用到的名字/关键词。 */
export function collectMatchers({ config = {}, social = {}, self = null } = {}) {
  const selfInfo = self ?? readJson(SELF_FILE, {}) ?? {};
  const nicknames = new Set([String(selfInfo.nickname ?? ''), '肥鱼', '小肥鱼']);
  const keywords = new Set();
  for (const conv of Object.values(social?.conversations ?? {})) {
    const trig = conv?.wakeConfig?.triggers ?? {};
    for (const k of trig.keywords ?? []) if (String(k ?? '').trim()) keywords.add(String(k).trim());
  }
  for (const k of config?.socialV2?.wake?.keywords ?? []) if (String(k ?? '').trim()) keywords.add(String(k).trim());
  return {
    selfId: String(selfInfo.userId ?? ''),
    ownerQQ: String(config?.ownerQQ ?? ''),
    nicknames: [...nicknames].filter(Boolean),
    keywords: [...keywords].filter(Boolean)
  };
}

function oneBotTarget(config) {
  const base = String(config?.snowluma?.httpUrl ?? 'http://127.0.0.1:3000').replace(/\/+$/, '');
  return { base, token: String(config?.snowluma?.accessToken ?? '') };
}

/** 单次请求的安全上限：SnowLuma 在 count 过大时会**静默返回 0 条**（2026-11-09 实测：私聊 200/300 都返回空）。 */
export const MAX_COUNT = Object.freeze({ group: 200, private: 100 });
/** 群历史翻页最多几次（每页 200，够拉几天）。 */
const MAX_PAGES = 5;

/** 拉一个会话的历史（OneBot v11）。失败抛可读错误。 */
export async function fetchChatHistory({ config, key, limit = 100, fetchImpl = fetch } = {}) {
  const { base, token } = oneBotTarget(config);
  const [kind, id] = String(key).split(':');
  const action = kind === 'group' ? 'get_group_msg_history' : 'get_friend_msg_history';
  const cap = MAX_COUNT[kind] ?? 100;
  const want = Math.max(1, Math.min(Number(limit) || cap, cap * MAX_PAGES));
  const collected = [];
  let anchor = null;
  for (let page = 0; page < MAX_PAGES && collected.length < want; page += 1) {
    const count = Math.min(cap, want - collected.length);
    const body = kind === 'group'
      ? { group_id: Number(id), count, ...(anchor ? { message_seq: anchor } : {}) }
      : { user_id: Number(id), count };
    const res = await fetchImpl(`${base}/${action}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {})
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15000)
    });
    if (!res.ok) throw new Error(`OneBot ${action} HTTP ${res.status}`);
    const json = await res.json().catch(() => null);
    if (!json || (json.status && json.status !== 'ok')) {
      throw new Error(`OneBot ${action} 失败：${json?.wording || json?.retcode || '未知错误'}`);
    }
    const list = json.data?.messages ?? json.data ?? [];
    if (!Array.isArray(list) || !list.length) break;
    const oldest = Number(list[0]?.message_seq ?? list[0]?.real_seq);
    if (kind === 'group') {
      if (!Number.isFinite(oldest) || oldest <= 0) { collected.push(...list); break; }
      if (anchor !== null && oldest >= anchor) break; // 没有更早的了，防死循环（先判再收，避免重复）
      collected.push(...list);
      anchor = oldest;
    } else {
      collected.push(...list);
      break; // 私聊接口不支持翻页（没有稳定的 message_seq 语义）
    }
  }
  return collected;
}

/** 读当天文件里已有的 msgId，避免重连/重拉时重复写。 */
export function loadSeenIds(dir, days = 2) {
  const seen = new Set();
  for (let i = 0; i < days; i += 1) {
    const file = path.join(dir, `${dayKey(Date.now() - i * 86400000)}.jsonl`);
    let raw = '';
    try { raw = fs.readFileSync(file, 'utf8'); } catch { continue; }
    for (const line of raw.split('\n')) {
      if (!line) continue;
      try { const rec = JSON.parse(line); if (rec?.msgId) seen.add(String(rec.msgId)); } catch {}
    }
  }
  return seen;
}

/** 追加一条记录（按天分文件）。 */
export function appendRecord(dir, record, { dryRun = false } = {}) {
  if (dryRun) return false;
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${dayKey(record.t)}.jsonl`);
  fs.appendFileSync(file, `${JSON.stringify(record)}\n`, 'utf8');
  return true;
}

/**
 * 跑一轮：拉取 → 判定 → 落盘。
 * @returns {{key:string, fetched:number, kept:number, error?:string}[]}
 */
export async function runOnce({
  config = readJson(CONFIG_FILE, {}) ?? {},
  social = readJson(SOCIAL_FILE, {}) ?? {},
  self = null,
  chats = null,
  dir = RELATED_DIR,
  limit = DEFAULTS.limit,
  dryRun = false,
  fetchImpl = fetch,
  log = console.log
} = {}) {
  const matchers = collectMatchers({ config, social, self });
  if (!matchers.selfId) throw new Error('拿不到自己的 QQ（state/self-identity.json 里没有 userId）');
  const targets = chats ?? [
    ...(config?.allow?.groups ?? []).map((g) => `group:${g}`),
    ...(config?.allow?.private ?? []).map((u) => `private:${u}`)
  ];
  const seen = loadSeenIds(dir, 2);
  const results = [];
  for (const key of targets) {
    try {
      const history = await fetchChatHistory({ config, key, limit, fetchImpl });
      const records = history
        .map((m) => normalizeMessage(m, { key, selfId: matchers.selfId, ownerQQ: matchers.ownerQQ }))
        .filter(Boolean)
        .sort((a, b) => a.t - b.t);
      let kept = 0;
      for (let i = 0; i < records.length; i += 1) {
        const rec = records[i];
        if (seen.has(rec.msgId)) continue;
        // 引用她：被引用的 id 是她的发言（本轮历史里能查到）
        const quoteMe = rec.replyIds.some((id) => records.some((m) => m.msgId === id && m.self));
        const related = quoteMe || isRelated(rec, { key, selfNicknames: matchers.nicknames, keywords: matchers.keywords });
        // 她发言之后 N 条上下文也保留（让"她回了什么"读得懂）
        let contextOf = null;
        for (let back = 1; back <= DEFAULTS.contextAfterSelf && i - back >= 0; back += 1) {
          if (records[i - back].self) { contextOf = records[i - back].msgId; break; }
        }
        if (!related && !contextOf) continue;
        appendRecord(dir, { ...rec, replyIds: undefined, related, quoteMe, contextOf }, { dryRun });
        seen.add(rec.msgId);
        kept += 1;
      }
      results.push({ key, fetched: records.length, kept });
      // 0 条不要静默：SnowLuma 在 count 过大时会返回空列表，看上去像"没有相关消息"。
      if (!records.length) log(`${key}: ⚠️ 拉到 0 条（接口可能限流/不支持该 count，或会话真的没历史）`);
      else log(`${key}: 拉到 ${records.length} 条，留下 ${kept} 条`);
    } catch (error) {
      results.push({ key, fetched: 0, kept: 0, error: String(error?.message ?? error) });
      log(`${key}: 失败 —— ${error?.message ?? error}`);
    }
  }
  return results;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  const args = process.argv.slice(2);
  const flag = (name, fallback) => {
    const i = args.indexOf(name);
    return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
  };
  const dryRun = args.includes('--dry-run');
  const chat = flag('--chat', '');
  const limit = Number(flag('--limit', DEFAULTS.limit)) || DEFAULTS.limit;
  const loopSec = Number(flag('--loop', 0)) || 0;
  const run = async () => {
    try {
      const out = await runOnce({ chats: chat ? [chat] : null, limit, dryRun });
      const ok = out.filter((r) => !r.error).length;
      console.log(`\n完成：${ok}/${out.length} 个会话${dryRun ? '（dry-run，未落盘）' : ''}`);
      // 全部失败要以非 0 退出：定时任务里"静默什么都没抓到"必须看得见（1.7）
      if (out.length > 0 && ok === 0) process.exitCode = 1;
    } catch (error) {
      console.error('失败：', error?.message ?? error);
      process.exitCode = 1;
    }
  };
  await run();
  if (loopSec > 0) {
    console.log(`每 ${loopSec}s 跑一次（Ctrl+C 退出）`);
    setInterval(run, loopSec * 1000);
  }
}
