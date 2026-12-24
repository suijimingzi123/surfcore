// SPDX-License-Identifier: MIT
// 前瞻记忆管理（2026-12-17）：给承诺记录打候选标签，默认 dry-run，--apply 才写。
// 用法：node scripts/prospective-admin.mjs [--apply]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { planProspective, prospectiveStats, parseIntent, enrichProspective } from '../memory-core/prospective.js';
import { loadMemoryCard } from '../memory-core/memory-card.js';
import { characterMemoryFiles } from '../src/platform/character-store.js';

const cardPath = process.env.SURFCORE_CARD || characterMemoryFiles().card;
const apply = process.argv.includes('--apply');
const raw = JSON.parse(fs.readFileSync(cardPath, 'utf8'));
const card = loadMemoryCard({ json: cardPath }) || raw;
const plan = planProspective(card.records || []);
plan.candidates = plan.candidates.filter((r) => parseIntent(r.text).confidence >= 0.4 && parseIntent(r.text).triggerType !== 'none');
console.log('承诺总数: ' + plan.promises + '  前瞻候选: ' + plan.candidates.length + '  统计=' + JSON.stringify(prospectiveStats(card.records || [])));
for (const r of plan.candidates.slice(0, 15)) { const pi = parseIntent(r.text); console.log('  · [' + pi.triggerType + ' ' + pi.confidence + '] ' + String(r.createdAt || '').slice(0, 10) + '  ' + String(r.text || '').slice(0, 55) + (pi.triggerKey ? '  (key=' + pi.triggerKey + ')' : '')); }
if (!apply) { console.log('（dry-run：没写；加 --apply 才打标签）'); process.exit(0); }

const backup = cardPath + '.bak-prospective-' + Date.now();
fs.copyFileSync(cardPath, backup);
const ids = new Set(plan.candidates.map((r) => r.id));
const enriched = enrichProspective(raw.records || []);
for (const r of raw.records || []) if (ids.has(r.id)) { r.tags = [...new Set([...(r.tags || []), '前瞻候选'])]; if (!r.status) r.status = 'pending'; }
for (const e of enriched) { const r = (raw.records || []).find((x) => x.id === e.id); if (r) Object.assign(r, e.patch); }
// reconcile: 以前打过标签但字段被老进程洗掉的，重新补字段
const taggedNow = (raw.records || []).filter((r) => Array.isArray(r.tags) && r.tags.includes('前瞻候选'));
  for (const r of taggedNow) { if (r.region !== 'prospective') r.region = 'prospective'; if (!r.status) r.status = 'pending'; }
const clone = taggedNow.map((r) => ({ ...r, tags: (r.tags || []).filter((x) => x !== '前瞻候选') }));
for (const e of enrichProspective(clone)) { const r = (raw.records || []).find((x) => x.id === e.id); if (r) { Object.assign(r, e.patch); if (!r.status) r.status = 'pending'; if (r.region !== 'prospective') r.region = 'prospective'; } }
fs.writeFileSync(cardPath, JSON.stringify(raw, null, 2), 'utf8');
console.log('✅ 已给 ' + ids.size + ' 条打上「前瞻候选」标签，备份: ' + backup);
