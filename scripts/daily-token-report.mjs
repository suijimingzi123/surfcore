#!/usr/bin/env node
/**
 * 每日 token 日报（零 token，不经过模型）。
 *
 * 为什么要有这个脚本：
 *   23:00 那个 LLM 分析任务可能因为额度/网络/会话问题整轮失败 —— 那时你什么都看不到。
 *   这个脚本只算数字、只写文件：不调用模型、不联网、不需要 DSH 活着，**失败率接近零**。
 *   它产出的 `state/token-daily-report.md` 是"一定会有"的那一份；LLM 任务只负责解读它。
 *
 * 输出：
 *   state/token-daily-report.md    人看的日报（每次覆盖）
 *   state/token-daily-report.json  机器读的结构化结果
 *
 * 退出码：0=正常；2=发现异常（Windows 计划任务里会显示非 0，一眼能看见）
 *
 * 用法：node scripts/daily-token-report.mjs [--now "2026-11-09T23:05:00+08:00"]
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { priceUsage, totalTokensOf } from '../src/model-prices.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STATE = path.join(ROOT, 'state');
const USAGE = path.join(STATE, 'token-usage.jsonl');
const BALANCE = path.join(STATE, 'account-balance.json');
const BALANCE_LOG = path.join(STATE, 'balance-log.jsonl');
const OUT_MD = path.join(STATE, 'token-daily-report.md');
const OUT_JSON = path.join(STATE, 'token-daily-report.json');

/** 异常阈值（超过任意一条就变色）。 */
export const LIMITS = Object.freeze({
  turnTokens: 2_000_000,   // 单回合 token 上限
  missRatio: 0.10,         // cacheMiss 占比上限
  dayCostMultiple: 2.0,    // 今日花费 / 昨日花费 的倍数
  dayCostAbs: 7.0,         // 单日花费绝对告警线：超过就弹窗（2026-11-14 主人定）
  balanceDrop: 5.0         // 一天掉超过 ¥5 也算异常
});

const dayStart = (ms) => {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};
const fmt = (n) => Number(n).toLocaleString('en-US');
const money = (n) => `¥${Number(n).toFixed(2)}`;

function readTurns() {
  let raw = '';
  try { raw = fs.readFileSync(USAGE, 'utf8'); } catch { return []; }
  const out = [];
  for (const line of raw.split('\n')) {
    if (!line) continue;
    let r; try { r = JSON.parse(line); } catch { continue; }
    if (r?.k === 'turn') out.push(r);
  }
  return out;
}

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}

/** 算一天（[from, to)）的汇总。 */
export function summarize(rows, { from, to }) {
  const day = rows.filter((r) => Number(r.t) >= from && Number(r.t) < to);
  const byKey = {};
  let tokens = 0;
  let cost = 0;
  let hit = 0;
  let miss = 0;
  let output = 0;
  const turns = [];
  for (const r of day) {
    const b = r.b ?? {};
    const t = totalTokensOf(b);
    const c = priceUsage(b, { model: r.model || 'deepseek-flash', at: r.t }).cost.total;
    tokens += t;
    cost += c;
    hit += Number(b.cacheHit) || 0;
    miss += Number(b.cacheMiss) || 0;
    output += Number(b.output) || 0;
    const key = r.key || '?';
    byKey[key] = byKey[key] || { tokens: 0, cost: 0, steps: 0 };
    byKey[key].tokens += t;
    byKey[key].cost += c;
    byKey[key].steps += 1;
    turns.push({ key, turn: r.turn, step: r.step, tokens: t, cost: c });
  }
  turns.sort((a, b) => b.tokens - a.tokens);
  const totalIn = hit + miss;
  return {
    steps: day.length,
    tokens,
    cost,
    costByKey: byKey,
    cacheHit: hit,
    cacheMiss: miss,
    output,
    hitRatio: totalIn ? hit / totalIn : 0,
    missRatio: totalIn ? miss / totalIn : 0,
    topTurns: turns.slice(0, 5),
    avgStep: day.length ? Math.round(tokens / day.length) : 0
  };
}

export function buildReport({ now = Date.now() } = {}) {
  const rows = readTurns();
  const todayStart = dayStart(now);
  const yesterdayStart = dayStart(now - 86400000);
  const today = summarize(rows, { from: todayStart, to: todayStart + 86400000 });
  const yesterday = summarize(rows, { from: yesterdayStart, to: todayStart });
  const balance = readJson(BALANCE, null);
  const balanceLog = (() => {
    try {
      const lines = fs.readFileSync(BALANCE_LOG, 'utf8').trim().split('\n').filter(Boolean);
      return lines.slice(-2).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
    } catch { return []; }
  })();

  const anomalies = [];
  const big = today.topTurns.find((t) => t.tokens > LIMITS.turnTokens);
  if (big) anomalies.push(`单回合 ${fmt(big.tokens)} token（>${fmt(LIMITS.turnTokens)}）：${big.key} turn ${big.turn}`);
  if (today.missRatio > LIMITS.missRatio) anomalies.push(`cacheMiss 占比 ${(today.missRatio * 100).toFixed(1)}%（>${LIMITS.missRatio * 100}%）`);
  if (yesterday.cost > 0 && today.cost > yesterday.cost * LIMITS.dayCostMultiple) {
    anomalies.push(`今日花费 ${money(today.cost)} 是昨日的 ${(today.cost / yesterday.cost).toFixed(1)} 倍`);
  }
  if (today.cost > LIMITS.dayCostAbs) {
    anomalies.push(`今日花费 ${money(today.cost)} 超过 ${money(LIMITS.dayCostAbs)} 告警线`);
  }
  if (balanceLog.length >= 2) {
    // 只在"最新那条是今天"时才比：否则拿的是两三天前的掉幅，会误报（2026-11-09 实测踩到）。
    const p = (n) => String(n).padStart(2, '0');
    const d = new Date(now);
    const todayKey = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
    const latest = balanceLog[balanceLog.length - 1];
    const drop = Number(balanceLog[balanceLog.length - 2].balance) - Number(latest.balance);
    if (latest.date === todayKey && Number.isFinite(drop) && drop > LIMITS.balanceDrop) {
      anomalies.push(`钱包一天掉了 ${money(drop)}（>${money(LIMITS.balanceDrop)}）`);
    }
  }

  return { now, today, yesterday, balance, balanceLog: balanceLog.slice(-1)[0] ?? null, anomalies, ok: anomalies.length === 0 };
}

function renderMarkdown(r) {
  const { today, yesterday, anomalies } = r;
  const lines = [];
  lines.push(`# Token 日报 ${new Date(r.now).toLocaleDateString('zh-CN')}`);
  lines.push('');
  lines.push(`**状态：${r.ok ? '✅ 正常' : '⚠️ 异常'}**`);
  lines.push('');
  // GUI 会话（DSH 界面里的工作）与 QQ 桥接分开算
  if (r.gui) {
    const g = r.gui.today;
    const gy = r.gui.yesterday;
    lines.push(`- **合计**：${money(today.cost + (g?.cost ?? 0))}（QQ ${money(today.cost)} + GUI ${money(g?.cost ?? 0)}）`);
    if (g) lines.push(`  - GUI 今日：**${money(g.cost)}** / ${fmt(g.tokens)} tok（${g.steps} 步）`);
    if (gy) lines.push(`  - GUI 昨日：${money(gy.cost)} / ${fmt(gy.tokens)} tok（${gy.steps} 步）`);
    lines.push('');
  }
  lines.push(`- 今日（QQ）：**${fmt(today.tokens)}** token / **${money(today.cost)}**（${today.steps} 步，单步均值 ${fmt(today.avgStep)}）`);
  const keys = Object.entries(today.costByKey).sort((a, b) => b[1].cost - a[1].cost).slice(0, 5);
  for (const [k, v] of keys) lines.push(`  - ${k}：${money(v.cost)} / ${fmt(v.tokens)} tok（${v.steps} 步）`);
  lines.push(`- 昨日：${fmt(yesterday.tokens)} token / ${money(yesterday.cost)}（${yesterday.steps} 步）`);
  lines.push(`- cacheHit：${(today.hitRatio * 100).toFixed(1)}%　cacheMiss：${(today.missRatio * 100).toFixed(1)}%`);
  if (today.topTurns.length) {
    const t = today.topTurns[0];
    lines.push(`- 最大回合：${t.key} turn ${t.turn}，**${fmt(t.tokens)}** token / ${money(t.cost)}`);
  }
  if (r.balanceLog) lines.push(`- 钱包：${money(r.balanceLog.balance)}（${r.balanceLog.date} ${r.balanceLog.at} 读数）`);
  lines.push('');
  if (anomalies.length) {
    lines.push('## ⚠️ 异常');
    for (const a of anomalies) lines.push(`- ${a}`);
  } else {
    lines.push('无异常。');
  }
  lines.push('');
  lines.push('> 本文件由 `scripts/daily-token-report.mjs` 生成（零 token，不经过模型）。');
  return lines.join('\n');
}

/** 往 balance-log 追加今天的余额记录（零 token；同一天只写一次）。 */
export function appendBalanceLog({ now = Date.now(), report } = {}) {
  const cfgHome = process.env.USERPROFILE || process.env.HOME || '.';
  const dailyFile = path.join(cfgHome, '.dsh', 'surfcore', 'token-usage-daily.json');
  const balance = readJson(BALANCE, null);
  if (!balance || !Number.isFinite(Number(balance.cny))) return { ok: false, skipped: 'no-balance' };
  const p = (n) => String(n).padStart(2, '0');
  const d = new Date(now);
  const date = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  let lines = [];
  try { lines = fs.readFileSync(BALANCE_LOG, 'utf8').trim().split('\n').filter(Boolean); } catch {}
  const last = lines.length ? (() => { try { return JSON.parse(lines[lines.length - 1]); } catch { return null; } })() : null;
  if (last?.date === date) return { ok: true, skipped: 'already-logged' };
  const plugin = readJson(dailyFile, null);
  const sameDay = plugin?.day === date;
  const entry = {
    date,
    at: `${p(d.getHours())}:${p(d.getMinutes())}`,
    cost: sameDay ? Number(plugin.total?.cost ?? 0) : Number(report?.today?.cost ?? 0),
    tokens: sameDay ? Number(plugin.total?.tokens ?? 0) : Number(report?.today?.tokens ?? 0),
    balance: Number(balance.cny),
    qq: Number(sameDay ? plugin.qq?.cost ?? 0 : 0),
    bili: Number(sameDay ? plugin.bili?.cost ?? 0 : 0),
    other: Number(sameDay ? plugin.other?.cost ?? 0 : 0),
  };
  fs.mkdirSync(path.dirname(BALANCE_LOG), { recursive: true });
  fs.appendFileSync(BALANCE_LOG, `${JSON.stringify(entry)}\n`, 'utf8');
  return { ok: true, entry };
}

/**
 * 超过单日花费告警线时弹一个 Windows 窗口。
 * 为什么用 wscript + vbs：计划任务本来就用 wscript（run-hidden.vbs）跑，GUI 子系统宿主不闪黑框；
 * PowerShell 的 COM 弹窗在部分环境会被拦，wscript 更稳。失败只记日志，绝不影响日报落盘。
 */
export function notifyOverBudget(report, { seconds = 600 } = {}) {
  const t = report.today;
  const top = Object.entries(t.costByKey ?? {}).sort((a, b) => b[1].cost - a[1].cost)[0];
  const maxTurn = t.topTurns?.[0];
  const lines = [
    `今日 token 花费 ${money(t.cost)}，超过 ${money(LIMITS.dayCostAbs)} 告警线。`,
    '',
    `token ${fmt(t.tokens)} / ${t.steps} 步 / 单步均值 ${fmt(t.avgStep)}`,
  ];
  if (top) lines.push(`最贵会话 ${top[0]}：${money(top[1].cost)} / ${fmt(top[1].tokens)} tok（${top[1].steps} 步）`);
  if (maxTurn) lines.push(`最大回合 ${maxTurn.key} turn ${maxTurn.turn}：${fmt(maxTurn.tokens)} token`);
  lines.push('', '详情：state\\token-daily-report.md');
  const alertFile = path.join(STATE, 'token-alert.txt');
  try {
    fs.mkdirSync(STATE, { recursive: true });
    fs.writeFileSync(alertFile, `${lines.join('\r\n')}\r\n\r\n生成时间：${new Date(report.now).toLocaleString('zh-CN')}\r\n`, 'utf8');
  } catch (error) {
    console.error('[alert] 写告警文本失败', error?.message ?? error);
  }
  const script = path.join(ROOT, 'scripts', 'token-alert.vbs');
  try {
    const child = spawn('wscript.exe', ['//nologo', script, alertFile, String(Number(seconds) || 600)], { detached: true, stdio: 'ignore' });
    child.on('error', (error) => console.error('[alert] 弹窗失败', error?.message ?? error));
    child.unref();
    return { ok: true, file: alertFile };
  } catch (error) {
    console.error('[alert] 弹窗失败', error?.message ?? error);
    return { ok: false, error: String(error?.message ?? error) };
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  const args = process.argv.slice(2);
  const at = args.indexOf('--now');
  const now = at >= 0 && args[at + 1] ? Date.parse(args[at + 1]) : Date.now();
  const report = buildReport({ now: Number.isFinite(now) ? now : Date.now() });
  // 附带 GUI 会话用量（脚本 gui-usage.mjs 生成），让「合计」跟官方账单对得上
  try {
    const guiPath = path.join(STATE, 'gui-usage-daily.json');
    if (fs.existsSync(guiPath)) {
      const gui = JSON.parse(fs.readFileSync(guiPath, 'utf8'));
      const d = new Date(report.now);
      const dayKey = (dt) => `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
      const todayKey = dayKey(d);
      const yest = new Date(d.getTime() - 86400000);
      const yKey = dayKey(yest);
      report.gui = {
        today: gui.daily?.[todayKey] ? { cost: gui.daily[todayKey].cost, tokens: gui.daily[todayKey].tokens, steps: gui.daily[todayKey].steps } : null,
        yesterday: gui.daily?.[yKey] ? { cost: gui.daily[yKey].cost, tokens: gui.daily[yKey].tokens, steps: gui.daily[yKey].steps } : null,
      };
    }
  } catch {}
  fs.mkdirSync(STATE, { recursive: true });
  fs.writeFileSync(OUT_JSON, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  fs.writeFileSync(OUT_MD, `${renderMarkdown(report)}\n`, 'utf8');
  console.log(renderMarkdown(report));
  const logged = appendBalanceLog({ now: report.now, report });
  console.log(`\n余额记账：${logged.ok ? (logged.skipped || '已写入 balance-log') : `跳过（${logged.skipped}）`}`);
  console.log(`已写：${path.relative(ROOT, OUT_MD)} / ${path.relative(ROOT, OUT_JSON)}`);
  const alertDisabled = process.env.TOKEN_ALERT_DISABLED === '1' || fs.existsSync(path.join(STATE, 'token-alert-off'));
  if (!alertDisabled && report.today.cost > LIMITS.dayCostAbs) {
    const alerted = notifyOverBudget(report);
    console.log(`超支弹窗：${alerted.ok ? '已弹出' : `失败（${alerted.error}）`}`);
  }
  if (!report.ok) process.exitCode = 2;
}
