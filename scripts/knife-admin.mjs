// SPDX-License-Identifier: MIT
// Copyright (c) 2026 suijimingzi123 and qq-bridge / QSH contributors
// Part of the surfcore project.
/**
 * knife-admin.mjs —— 刀的管理命令（P3 操作台，0 token）
 *
 *   node scripts/knife-admin.mjs check               # 自检
 *   node scripts/knife-admin.mjs budget [档位]        # 预算报告（只读）
 *   node scripts/knife-admin.mjs snapshot [标签]      # 拍快照到 state/knife-backups
 *   node scripts/knife-admin.mjs snapshots           # 列快照
 *   node scripts/knife-admin.mjs rollback <文件名>    # 回滚（会先自动再拍一张）
 *   node scripts/knife-admin.mjs switches            # 看能力开关
 *
 * 全部只读/本地；rollback 写盘前自动备份当前卡。
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { snapshotCard, rollbackCard, budgetReport, normalizeSwitches, selfCheck, scaleForTier, planSlim } from '../memory-core/knife-v2.js';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const CARD = process.env.NIGHT_KNIFE_CARD
  || path.join(os.homedir(), '.dsh', 'surfcore', 'characters', 'char-mvtlbkwp', 'memory', 'memory-card.json');
const BACKUP_DIR = path.join(REPO, 'state', 'knife-backups');
const cfgPath = path.join(REPO, 'config.json');

function readCard() {
  const raw = fs.readFileSync(CARD, 'utf8').replace(/^\uFEFF/, '');
  return JSON.parse(raw);
}
function writeCard(card) {
  fs.mkdirSync(path.dirname(CARD), { recursive: true });
  fs.writeFileSync(CARD, JSON.stringify(card, null, 2), 'utf8');
}
function cmd() {
  return String(process.argv[2] || 'check').toLowerCase();
}

const command = cmd();
const arg = process.argv[3] || '';

if (command === 'check') {
  const chk = selfCheck(readCard());
  console.log('自检：' + (chk.ok ? '✅ 通过' : '❌ 有问题') + '（' + chk.count + ' 条）');
  console.log('分区：' + JSON.stringify(chk.regions));
  for (const i of chk.issues) console.log('  [' + i.level + '] ' + i.code + ' ' + i.message);
  process.exit(chk.ok ? 0 : 1);
}

if (command === 'budget') {
  const rep = budgetReport(readCard(), { tier: arg || 'standard' });
  console.log('档位：' + rep.label + '（' + rep.tier + '）  ' + rep.advice);
  console.log('记录：' + rep.count + ' 条，共 ' + rep.chars + ' 字，平均 ' + rep.charsPerRecord + ' 字/条');
  console.log('分区：' + JSON.stringify(rep.byRegion) + '  技能：' + rep.skills);
  if (rep.over.length) console.log('超预算：' + rep.over.map((o) => o.key + ' ' + o.used + '/' + o.limit).join('，'));
  process.exit(0);
}

if (command === 'snapshot') {
  const card = readCard();
  const snap = snapshotCard(card, { label: arg });
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const name = 'snapshot-' + new Date().toISOString().replace(/[:.]/g, '-') + '.json';
  fs.writeFileSync(path.join(BACKUP_DIR, name), JSON.stringify(snap, null, 1), 'utf8');
  // 只留最近 10 张
  const all = fs.readdirSync(BACKUP_DIR).filter((f) => f.startsWith('snapshot-')).sort();
  for (const old of all.slice(0, Math.max(0, all.length - 10))) {
    try { fs.rmSync(path.join(BACKUP_DIR, old), { force: true }); } catch {}
  }
  console.log('已拍快照：' + name + '（' + snap.count + ' 条）');
  process.exit(0);
}

if (command === 'snapshots') {
  if (!fs.existsSync(BACKUP_DIR)) { console.log('还没有快照'); process.exit(0); }
  const all = fs.readdirSync(BACKUP_DIR).filter((f) => f.startsWith('snapshot-')).sort();
  for (const f of all) {
    const st = fs.statSync(path.join(BACKUP_DIR, f));
    console.log('  ' + f + '  ' + Math.round(st.size / 1024) + ' KB  ' + st.mtime.toLocaleString());
  }
  process.exit(0);
}

if (command === 'rollback') {
  if (!arg) { console.log('用法：rollback <快照文件名>'); process.exit(2); }
  const snapPath = path.join(BACKUP_DIR, path.basename(arg));
  if (!fs.existsSync(snapPath)) { console.log('找不到快照：' + snapPath); process.exit(2); }
  const snap = JSON.parse(fs.readFileSync(snapPath, 'utf8'));
  const current = readCard();
  const safety = snapshotCard(current, { label: 'rollback-auto' });
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  fs.writeFileSync(path.join(BACKUP_DIR, 'snapshot-auto-before-rollback-' + Date.now() + '.json'), JSON.stringify(safety, null, 1), 'utf8');
  const res = rollbackCard(current, snap);
  if (!res.ok) { console.log('回滚失败：' + res.error + '（' + res.hint + '）'); process.exit(1); }
  writeCard(res.card);
  console.log('已回滚到 ' + snap.at + '：' + res.restored + ' 条（回滚前已自动备份）');
  process.exit(0);
}

if (command === 'slim') {
  const apply = process.argv.includes('--apply');
  const days = Number(process.argv.find((a) => /^--days=/.test(a))?.split('=')[1] || 30);
  const card = readCard();
  const plan = planSlim(card, { days, now: Date.now() });
  console.log('精简计划（只看 >' + days + ' 天、低重要性、非保护类）：');
  console.log('  将移出卡: ' + plan.count + ' 条，卡内剩余: ' + plan.remaining);
  for (const r of plan.drop.slice(0, 10)) console.log('    - ' + String(r.id).slice(0, 18) + '  ' + String(r.text || '').slice(0, 40));
  if (!apply) {
    console.log('  （dry-run：没写任何东西；加 --apply 才执行）');
    process.exit(0);
  }
  // 写前快照
  const snap = snapshotCard(card, { label: 'before-slim' });
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  fs.writeFileSync(path.join(BACKUP_DIR, 'snapshot-auto-before-slim-' + Date.now() + '.json'), JSON.stringify(snap, null, 1), 'utf8');
  // 原文进全量档案（只增）
  const fullFile = path.join(path.dirname(CARD), 'memory-card-full.jsonl');
  const lines = plan.drop.map((r) => JSON.stringify({ archivedAt: new Date().toISOString(), reason: 'slim', record: r })).join('\n') + (plan.drop.length ? '\n' : '');
  if (lines) fs.appendFileSync(fullFile, lines, 'utf8');
  card.records = plan.keep;
  writeCard(card);
  console.log('  ✅ 已移出 ' + plan.count + ' 条（原文已追加到 memory-card-full.jsonl，快照在 state/knife-backups）');
  process.exit(0);
}
if (command === 'switches') {
  let cfg = {};
  try { cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8').replace(/^\uFEFF/, '')); } catch {}
  const sw = normalizeSwitches(cfg.features || {});
  console.log('能力开关：');
  for (const [k, v] of Object.entries(sw)) console.log('  ' + (v ? '开' : '关') + '  ' + k);
  const scale = scaleForTier(cfg.tier || 'standard');
  console.log('当前档位预算：' + JSON.stringify(scale.budgets));
  process.exit(0);
}

console.log('未知命令：' + command);
process.exit(2);
