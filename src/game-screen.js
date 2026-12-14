// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Derpyu520 and qq-bridge / QSH contributors
// Part of surfcore — https://github.com/Derpyu520/surfcore
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { capture, loadManifest } from './game-buttons.js';
import { ensureFocus } from './win-focus.js';
const REPO_ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const HOME_DIR = process.env.USERPROFILE || process.env.HOME || '';

/**
 * game-screen.js —— 「现在是什么界面？」（2026-11-17）
 *
 * 主人的原话：她读屏本来就是截图，那做一个能认界面的不就行了，分清是啥直接告诉她不更好。
 * 所以这里不给坐标，只回答「你人在哪」：
 *   1. 加载中 / 登录界面 / 启动画面：flow-probe 的亮度+暗部+logo 就能判，0.3 秒，不用模板；
 *   2. 大厅：靠「按钮投票」——编队/干员/终端/任务 里有两块能对上就算在大厅。
 *      为什么不用一整块大厅模板：底部那排按钮上盖着活动角标（联合行动/限时寻访会换），
 *      整块模板的分数会从 0.98 掉到 0.73；按钮本身是稳定的，而且窗口放大到 1512×832 还认得出（0.88）。
 *   3. 都不是就老实说「看不懂」，并把每块按钮的分数摆出来。
 */

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const PY = path.join(HOME_DIR, ".dsh//dsh-runtimes//dsh-primary-runtime//dependencies//python//python.exe");
const PROBE = path.join(REPO, 'scripts', 'flow-probe.py');
const MATCH = path.join(REPO, 'scripts', 'match-multiscale.py');
const ASSETS = path.join(REPO, 'assets', 'game');
const SCALES = '0.90,0.95,0.99,1.03,1.08';
/** 投票用的按钮：选四角各一个，位置分散，误判概率低。 */
const VOTERS = ['编队', '干员', '终端', '任务'];
const VOTE_MIN = 0.62;
const VOTE_NEED = 3;   // 2026-11-17：编队界面有「编队」字样，2 票会被误判成大厅

function run(bin, args, timeout = 40000) {
  return new Promise((resolve) => {
    const p = spawn(bin, args, { windowsHide: true, env: { ...process.env, PYTHONIOENCODING: 'utf-8' } });
    let out = '';
    let err = '';
    p.stdout.on('data', (d) => { out += d.toString(); });
    p.stderr.on('data', (d) => { err += d.toString(); });
    p.on('error', (e) => resolve({ code: -1, out, err: String(e?.message ?? e) }));
    const t = setTimeout(() => { try { p.kill(); } catch {} resolve({ code: -1, out, err: 'timeout' }); }, timeout);
    p.on('close', (code) => { clearTimeout(t); resolve({ code, out, err }); });
  });
}

function lastJson(out) {
  try { return JSON.parse(out.trim().split('\n').pop()); } catch { return null; }
}

async function matchTempl(png, relTempl, roi) {
  const args = [MATCH, png, path.join(ASSETS, relTempl), '720', SCALES];
  if (roi) args.push(roi.join(','));
  return lastJson((await run(PY, args)).out);
}

/**
 * 认现在是什么界面。
 * @param {object} o
 * @param {string} [o.png] 复用已截好的图（省一次截屏）
 * @returns {Promise<{kind:string, summary:string, score?:number, detail:object, png:string}>}
 */
export async function classifyScreen({ title = '明日方舟', png = null } = {}) {
  // 失焦时游戏会画成模糊的 → 先抢焦点再抓，否则判据全是糊的
  if (!png) { await ensureFocus(title).catch(() => {}); await new Promise((r) => setTimeout(r, 250)); }
  const cap = png ? { png, x: 0, y: 0, w: 0, h: 0 } : await capture(title);
  const probe = lastJson((await run(PY, [PROBE, cap.png])).out) ?? { kind: 'unknown' };
  const detail = { probe: { kind: probe.kind, mean: probe.mean, dark: probe.dark_ratio, button: !!probe.button } };

  // 0) 先用老的界面库/启发式看一眼：战斗、加载这些它认得（模板投票只覆盖大厅）
  try {
    const st = await run(PY, [path.join(REPO, 'scripts', 'state-lib.py'), 'predict', cap.png], 30000);
    const j = JSON.parse(st.out.trim().split('\n').pop());
    const label = String(j?.label ?? '');
    const dist = Number(j?.dist ?? 9);
    const hb = j?.heuristic ?? {};
    detail.heuristic = { label, dist, bottomRuns: hb.bottom_runs, bottomBright: hb.bottom_bright };
    if (label === 'battle' && dist < 0.6) {
      return { kind: '战斗中', canAct: true, summary: '在战斗里（底部有干员卡、右上角有暂停/倍速）', detail, png: cap.png };
    }
    // 2026-11-19：**暂停/演习中的战斗**跟采样差得远（dist 0.85），会被下面的「剧情」判据误吞
    // （暗场 dark=0.396 / bright=0.026 正好命中）。战斗的硬特征：底部一排干员卡 →
    // 底部亮条多（实测 37 条）且够亮（97）。剧情是一个对话面板，条数少得多。
    if ((hb.bottom_runs ?? 0) >= 20 && (hb.bottom_bright ?? 0) >= 60) {
      return { kind: '战斗中', canAct: true, summary: `在战斗里（底部有 ${hb.bottom_runs} 条干员卡；暂停/演习也算战斗）`, detail, png: cap.png };
    }
  } catch {}

  // 1) 纯图像就能定的三种
  if (probe.kind === 'loading') {
    return { kind: '加载中', canAct: false, summary: '游戏在加载（黑屏/星河动画），等它自己过去', detail, png: cap.png };
  }
  if (probe.kind === 'login') {
    return { kind: '登录界面', canAct: true, summary: '在登录界面，点「开始唤醒」就能进游戏', detail, png: cap.png };
  }
  // 剧情：暗场但不是全黑、也没有大片亮块。
  // 2026-11-18：教程剧情帧实测 dark=0.381 / bright=0.016，之前会被「启动画面」误吞。
  // 区分点：启动画面的罗德岛 logo 是亮的（bright≈0.11），剧情只有几行字（bright<0.02）。
  if (probe.kind === 'dark' && probe.dark_ratio > 0.2 && probe.dark_ratio < 0.72 && probe.bright_ratio < 0.05) {
    return { kind: '剧情', canAct: true, summary: '在剧情/对话界面（底部有对话文字），点一下屏幕继续', detail, png: cap.png };
  }
  if (probe.kind === 'dark' && probe.dark_ratio > 0.18 && probe.dark_ratio < 0.45 && probe.logo_score > 0.15 && probe.bright_ratio > 0.05) {
    return { kind: '启动画面', summary: '启动画面（罗德岛 logo），点一下屏幕中间偏下继续', detail, png: cap.png };
  }

  // 2) 大厅：按钮投票
  const mf = loadManifest();
  const lobby = mf.screens?.['大厅'];
  if (!lobby) return { kind: '看不懂', summary: '按钮表里没有大厅（assets/game/buttons.json）', detail, png: cap.png };

  const scores = {};
  let votes = 0;
  for (const name of VOTERS) {
    const def = lobby.buttons?.[name];
    if (!def) continue;
    const res = await matchTempl(cap.png, def.templ, def.roi);
    const sc = res?.score ?? 0;
    scores[name] = sc;
    if (sc >= VOTE_MIN) votes++;
  }
  detail.scores = scores;
  detail.votes = votes;

  if (votes >= VOTE_NEED) {
    const hitNames = Object.entries(scores).filter(([, v]) => v >= VOTE_MIN).map(([k]) => k);
    return {
      kind: '大厅',
      canAct: true,
      summary: `在大厅（认出了 ${hitNames.join('、')}；编队/干员/终端/任务/基建/仓库/采购中心/公开招募都能点）`,
      score: Math.max(...Object.values(scores)),
      detail,
      png: cap.png,
    };
  }

  // 2.5) 认不出：用 OCR 文字去比"教过的界面"（教一次就能认，这才是 teach 的意义）
  //      只有走到这里才 OCR（6~10 秒），所以常见界面不受影响。
  try {
    const { readTextRapid } = await import('./screen-find.js');
    const r = await readTextRapid({ png: cap.png });
    if (r.ok && r.items.length) {
      const now = r.items.map((i) => i.norm).filter((t) => t.length >= 2);
      const dir = path.join(ASSETS, 'layouts');
      let best = null;
      for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json') && !x.includes('.bak-'))) {
        let d;
        try { d = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8').replace(/^\uFEFF/, '')); } catch { continue; }
        const known = (d.screen?.texts ?? []).map((t) => String(t).replace(/\s+/g, '')).filter((t) => t.length >= 2);
        if (!known.length) continue;
        const hit = known.filter((t) => now.some((n) => n.includes(t) || t.includes(n))).length;
        const score = hit / Math.max(known.length, now.length || 1);
        if (!best || score > best.score) best = { name: f.replace(/\.json$/, ''), score, hit, total: known.length };
      }
      // 2.6) 先看是不是以前见过但还没命名的
      try {
        const { matchUnknown, rememberUnknown } = await import('./game-unknown.js');
        const seen = matchUnknown(now);
        if (seen) {
          detail.unknown = { id: seen.id, hits: seen.hits };
          return { kind: `未命名#${seen.id}`, canAct: false, confidence: 0.5, summary: `又见到没命名的界面 #${seen.id}（已见过 ${seen.hits} 次，文字：${(seen.texts ?? []).slice(0, 3).join(' / ')}）——我还不认识它，别让我乱点。`, detail, png: cap.png };
        }
      } catch {}

      // 2026-11-18 收紧阈值：之前 0.34/2 段会把手势误判成界面（例：暂停战斗只靠 11/26 段通用词
      // 就被认成「任务面板」42%）。真正同一界面文字重合度要 ≥0.55 才敢说"就是它"，否则只算疑似。
      if (best && best.score >= 0.55 && best.hit >= 3) {
        detail.ocrMatch = { ...best, read: now.slice(0, 8) };
        return { kind: best.name, canAct: true, confidence: best.score, summary: `在「${best.name}」（按屏幕文字对上的，${best.hit}/${best.total} 段）`, score: best.score, detail, png: cap.png };
      }
      // 疑似：文字对上一部分但不够肯定 → 只说"像是"，不许动手，也不新建档
      if (best && best.hit >= 2 && best.score >= 0.3) {
        detail.ocrMatch = { ...best, read: now.slice(0, 8), unsure: true };
        return { kind: `疑似${best.name}`, canAct: false, confidence: best.score, summary: `看不清：像是「${best.name}」但对不准（${best.hit}/${best.total} 段）。先别动，等画面稳定。`, detail, png: cap.png };
      }
      detail.ocrRead = now.slice(0, 8);
    }
  } catch {}

  // 3) 还是认不出 → 自动存档，下次就认得（这是"看见新东西就记录保存"）
  try {
    const readNow = detail.ocrRead ?? [];
    if (readNow.length < 3) {
      // 文字太少多半是过渡帧/加载收尾，存进去会污染未命名库
      return { kind: '看不懂', canAct: false, confidence: 0, summary: `看不清（只读到 ${readNow.length} 段文字，可能还在过渡）。先别动，等我再看一次。`, detail, png: cap.png };
    }
    const { rememberUnknown } = await import('./game-unknown.js');
    const saved = rememberUnknown({ png: cap.png, texts: readNow, size: [cap.w || null, cap.h ?? null] });
    detail.unknown = { id: saved.id, hits: saved.hits, shot: saved.shot };
    return {
      kind: `新界面#${saved.id}`,
      canAct: false,
      confidence: 0,
      summary: `没见过（已自动存下 #${saved.id}，文字：${(detail.ocrRead ?? []).slice(0, 3).join(' / ') || '没读到字'}）。下次同一画面就认得；想给它起名字再说一声。`,
      detail,
      png: cap.png,
    };
  } catch {}

  // 3) 认不出来就老实说，别瞎猜
  const best = Object.entries(scores).sort((a, b) => b[1] - a[1])[0];
  if (best && best[1] <= 0.5 && probe.mean < 110 && probe.dark_ratio > 0.2) {
    return {
      kind: '暗场过场',
      summary: '暗色过场画面（启动/剧情/加载收尾），没有大厅按钮；等两秒再看，或点一下屏幕中间偏下',
      score: best[1],
      detail,
      png: cap.png,
    };
  }
  return {
    kind: '看不懂',
    summary: best && best[1] > 0.35
      ? `认不出这是哪个界面（最像的按钮是「${best[0]}」，只有 ${best[1]}）`
      : '认不出这是哪个界面（一块按钮都没对上）',
    score: best?.[1] ?? 0,
    detail,
    png: cap.png,
  };
}

/** 大厅里有哪些按钮能点（给模型看的名字表）。 */
export function lobbyButtons() {
  const mf = loadManifest();
  return Object.keys(mf.screens?.['大厅']?.buttons ?? {});
}
