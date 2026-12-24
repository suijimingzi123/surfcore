// SPDX-License-Identifier: MIT
// 前瞻记忆（prospective）——2026-12-17 框架：只做候选判定与统计，不改注入。
// 主人：先建框架打标签，慢慢补。

/** 像"以后/下次/到时候"这类承诺 → 前瞻候选（时间词只是线索，不是保证）。 */
export const PROSPECTIVE_HINT_RE = /明天|后天|今晚|明早|下周|下个月|过几天|到时候|下次|等我|回头|下班回去|到家以后/;

export function isProspectiveCandidate(record) {
  if (!record || record.kind !== 'promise') return false;
  if (record.status) return false;
  if (Array.isArray(record.tags) && record.tags.includes('前瞻候选')) return false;
  const text = String(record.text ?? '');
  if (text.length > 80) return false;
  if (/^@/.test(text) || /[?？]\s*$/.test(text)) return false;
  return PROSPECTIVE_HINT_RE.test(text);
}

export function planProspective(records) {
  const all = Array.isArray(records) ? records : [];
  const promises = all.filter((r) => r && r.kind === 'promise');
  const candidates = promises.filter(isProspectiveCandidate);
  return { promises: promises.length, candidates };
}

export function prospectiveStats(records) {
  const all = Array.isArray(records) ? records : [];
  const ps = all.filter((r) => r && r.kind === 'promise');
  const byStatus = {};
  for (const r of ps) { const k = r.status || 'none'; byStatus[k] = (byStatus[k] || 0) + 1; }
  return { promises: ps.length, byStatus, withDue: ps.filter((r) => r.dueAt).length };
}


const TIME_WORDS = /(明天|后天|今晚|明早|下周|下个月|过几天|下班回去|到家以后|明天见)/;
const IF_THEN_RE = /(?:如果|要是)(.+?)(?:就|那么|那就)(.+)/;
const EVENT_RE = /(?:下次|下回|等到)(.{1,16}?)(?:的时候|时|就)/;

/** 规则解析「如果…就…」/ 时间词 / 事件线索。纯启发式，低置信度，不自动写卡。 */
const CN_NUM = { '零':0,'一':1,'二':2,'两':2,'三':3,'四':4,'五':5,'六':6,'七':7,'八':8,'九':9,'十':10 };

/** 解析“明天下午三点 / 今晚八点半 / 后天 20:00”等 → ISO；没明确钟点返回 null。 */
export function parseDueAt(text, now = Date.now()) {
  const s = String(text ?? '');
  const m = s.match(/(今天|今晚|明天|明早|后天)\s*(上午|早上|下午|晚上)?\s*([0-9]{1,2}|[一二两三四五六七八九十]{1,3})\s*(?:点|:|时)\s*([0-9]{1,2}|半)?/);
  if (!m) return null;
  const dayWord = m[1], period = m[2] || '', hRaw = m[3], minRaw = m[4];
  const parseNum = (x) => { if (/^[0-9]+$/.test(x)) return Number(x); if (x === '十') return 10; if (x.length === 2 && x[0] === '十') return 10 + (CN_NUM[x[1]] || 0); if (x.length === 2 && x[1] === '十') return (CN_NUM[x[0]] || 0) * 10; return CN_NUM[x] ?? NaN; };
  let h = parseNum(hRaw); const min = minRaw === '半' ? 30 : (parseNum(minRaw || '0') || 0);
  if (!Number.isFinite(h)) return null;
  if ((period === '下午' || period === '晚上') && h < 12) h += 12;
  const base = new Date(now);
  let add = 0;
  if (dayWord === '明天' || dayWord === '明早') add = 1;
  if (dayWord === '后天') add = 2;
  const d = new Date(base.getFullYear(), base.getMonth(), base.getDate() + add, h, min, 0, 0);
  return Number.isFinite(d.getTime()) ? d.toISOString() : null;
}

/** 从一句消息抽前瞻意图（只有“提醒我/记得/别忘”等才收；不写盘）。 */
export function extractProspective(text, now = Date.now()) {
  const s = String(text ?? '').trim();
  if (!/提醒我|记得|别忘|答应|待办|别让我忘/.test(s)) return null;
  const pi = parseIntent(s, now);
  if (pi.triggerType === 'none') return null;
  const dueAt = parseDueAt(s, now) || undefined;
  return { text: s.slice(0, 120), kind: 'promise', region: 'prospective', status: 'pending', triggerType: pi.triggerType, triggerKey: pi.triggerKey || undefined, action: pi.action || undefined, dueAt, confidence: pi.confidence, tags: ['前瞻候选'] };
}

export const PROSPECTIVE_CONFIDENCE = { empty: 0, eventDirect: 0.7, eventWait: 0.5, time: 0.4, none: 0.2 };

export function parseIntent(text, now = Date.now(), recipe = {}) {
  const conf = { ...PROSPECTIVE_CONFIDENCE, ...(recipe || {}) };
  const s = String(text ?? '').trim();
  if (!s) return { triggerType: 'none', triggerKey: '', action: '', confidence: conf.empty };
  const it = s.match(IF_THEN_RE);
  if (it) return { triggerType: 'event', triggerKey: it[1].trim().slice(0, 40), action: it[2].trim().slice(0, 80), confidence: conf.eventDirect };
  const ev = s.match(EVENT_RE);
  if (ev) return { triggerType: 'event', triggerKey: ev[1].trim().slice(0, 40), action: s.slice(0, 80), confidence: conf.eventWait };
  if (TIME_WORDS.test(s)) return { triggerType: 'time', triggerKey: '', action: s.slice(0, 80), confidence: conf.time, dueAt: parseDueAt(s, now) || undefined };
  return { triggerType: 'none', triggerKey: '', action: s.slice(0, 80), confidence: conf.none };
}


/** 时间型：到期/到提醒时间的 pending 记录（纯函数；检测-only，不改状态）。 */
export function dueProspective(records, now = Date.now(), cooldownMs = 6 * 3600_000) {
  const out = [];
  for (const r of (Array.isArray(records) ? records : [])) {
    if (!r || r.kind !== 'promise' || r.status !== 'pending') continue;
    if (r.triggerType && r.triggerType !== 'time') continue;
    if (r.lastTriggeredAt && now - Date.parse(r.lastTriggeredAt) < cooldownMs) continue;
    const at = Date.parse(String(r.remindAt || r.dueAt || ''));
    if (Number.isFinite(at) && at <= now) out.push(r);
  }
  return out;
}

/** 事件型：当前文本里出现了 triggerKey 的 pending 记录。 */
export function matchEventProspective(records, text, now = Date.now(), cooldownMs = 6 * 3600_000) {
  const hay = String(text ?? '');
  if (!hay) return [];
  const out = [];
  for (const r of (Array.isArray(records) ? records : [])) {
    if (!r || r.kind !== 'promise' || r.status !== 'pending') continue;
    if (r.triggerType !== 'event') continue;
    if (r.lastTriggeredAt && now - Date.parse(r.lastTriggeredAt) < cooldownMs) continue;
    const k = String(r.triggerKey || '').trim();
    if (k && k.length >= 2 && hay.includes(k)) out.push(r);
  }
  return out;
}

/** 解析+回填（只填空，不覆盖已有字段；不写盘）。 */
export function enrichProspective(records) {
  const out = [];
  for (const r of (Array.isArray(records) ? records : [])) {
    if (!isProspectiveCandidate(r)) continue;
    const pi = parseIntent(r.text);
    const patch = {};
    if (!r.triggerType && pi.triggerType !== 'none') patch.triggerType = pi.triggerType;
    if (!r.triggerKey && pi.triggerKey) patch.triggerKey = pi.triggerKey;
    if (!r.action && pi.action) patch.action = pi.action;
    if (r.confidence === undefined) patch.confidence = pi.confidence;
    if (Object.keys(patch).length) out.push({ id: r.id, patch });
  }
  return out;
}


/** 触发后写回 lastTriggeredAt（返回改了几条；不改 status，完成/推迟由用户决定）。 */
export function markProspectiveTriggered(records, ids, now = Date.now()) {
  const wanted = new Set((Array.isArray(ids) ? ids : [ids]).map(String).filter(Boolean));
  if (!wanted.size) return 0;
  let n = 0;
  for (const r of (Array.isArray(records) ? records : [])) {
    if (!r || !wanted.has(String(r.id))) continue;
    r.lastTriggeredAt = new Date(now).toISOString();
    n += 1;
  }
  return n;
}


/** 标记完成/推迟/过期（按 id 或文本子串匹配；返回改了几条）。 */
export function setProspectiveStatus(records, match, status = 'done', now = Date.now()) {
  const key = String(match ?? '').trim();
  if (!key || !['done', 'snoozed', 'expired', 'pending'].includes(status)) return 0;
  let n = 0;
  for (const r of (Array.isArray(records) ? records : [])) {
    if (!r || r.kind !== 'promise') continue;
    if (String(r.id) === key || (r.text || '').includes(key)) {
      r.status = status;
      if (status === 'pending') r.lastTriggeredAt = undefined;
      r.statusAt = new Date(now).toISOString();
      n += 1;
    }
  }
  return n;
}
