// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Derpyu520 and qq-bridge / QSH contributors
// Part of surfcore — https://github.com/Derpyu520/surfcore
// video-watch.js —— 让肥鱼「看视频」：抽帧 → 逐帧问视觉模型 → 拼成时间线。
//
// 为什么这么做（2026-12-04）：
//   她没有视频解码能力，也没有听觉。唯一免费的通道是**在线视觉模型**（glm-4v-flash，0 元）
//   和 ffmpeg 抽帧。所以"看视频"= 按间隔抓若干帧 → 每帧问一句"这秒在发生什么" → 汇总。
//   她本来就是语言模型，拿到时间线后自己会总结，不需要我们再调一次模型。
//
// 成本：glm-4v-flash 免费；瓶颈是**频率**（免费档约 1~2 QPS），所以默认串行 + 间隔 250ms。
//
// 依赖：
//   · ffmpeg：D:\llama\tools\ffmpeg.exe（可用 DS_FFMPEG 覆盖）
//   · yt-dlp：python -m yt_dlp（只在下 URL 时用；可用 DSH_PYTHON 覆盖解释器）
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const FFMPEG = process.env.DSH_FFMPEG || 'D:\\llama\\tools\\ffmpeg.exe';
const PYTHON = process.env.DSH_PYTHON || 'D:\\feiyu\\resources\\runtime\\primary-runtime\\dependencies\\python\\python.exe';
const CONFIG = path.join(REPO, 'config.json');

const MAX_FRAMES_HARD = 240;     // 一次最多看这么多帧（2026-12-05 主人要 2fps，上限放宽）
const DEFAULT_MAX_FRAMES = 120;  // 默认最多 120 帧：1 分钟内能真按 2fps，再长自动放宽间隔
const DEFAULT_INTERVAL = 0.5;    // 秒 —— 每秒两帧（主人 2026-12-05 拍板）
const FRAME_WIDTH = 512;
const ASK_CONCURRENCY = 5;       // 免费档约 5 并发，再多会排队/被限流
const ASK_RETRY = 2;

function readVisionConfig() {
  try {
    const raw = fs.readFileSync(CONFIG, 'utf8').replace(/^\uFEFF/, '');
    const v = JSON.parse(raw)?.vision;
    return v && v.apiKey ? v : null;
  } catch { return null; }
}

/**
 * 「看视频」自己的开关（control.videoWatch）。
 * 2026-12-05 主人要求：和「视觉」（看当前屏幕）拆成两个独立开关，关一个不影响另一个。
 */
function videoWatchDisabled() {
  try {
    const raw = fs.readFileSync(CONFIG, 'utf8').replace(/^\uFEFF/, '');
    return JSON.parse(raw)?.control?.videoWatch === false;
  } catch { return false; }
}

function run(bin, args, { timeoutMs = 120000 } = {}) {
  return new Promise((resolve) => {
    const p = spawn(bin, args, { windowsHide: true });
    let out = '';
    let err = '';
    p.stdout.on('data', (d) => { out += d.toString(); });
    p.stderr.on('data', (d) => { err += d.toString(); });
    p.on('error', (e) => resolve({ code: -1, out, err: String(e?.message ?? e) }));
    const t = setTimeout(() => { try { p.kill(); } catch {} }, timeoutMs);
    p.on('close', (code) => { clearTimeout(t); resolve({ code, out, err }); });
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 读时长（ffmpeg -i 把信息打到 stderr）。 */
export async function probeDuration(file) {
  const r = await run(FFMPEG, ['-hide_banner', '-i', file], { timeoutMs: 30000 });
  const m = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(r.err);
  if (!m) return null;
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}

/**
 * 抽帧。
 * @param {string} file 视频文件
 * @param {{interval?:number, maxFrames?:number, mode?:'interval'|'scene', dir?:string}} opts
 * @returns {Promise<{dir:string, frames:{sec:number, file:string}[], interval:number, mode:string}>}
 */
export async function extractFrames(file, { interval = DEFAULT_INTERVAL, maxFrames = DEFAULT_MAX_FRAMES, mode = 'interval', dir } = {}) {
  const outDir = dir || fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-video-'));
  fs.mkdirSync(outDir, { recursive: true });
  const duration = await probeDuration(file);
  let iv = Number(interval) > 0 ? Number(interval) : DEFAULT_INTERVAL;
  const cap = Math.max(1, Math.min(MAX_FRAMES_HARD, Number(maxFrames) || DEFAULT_MAX_FRAMES));
  // 视频太长、间隔太密 → 自动放宽间隔，保证不超过 maxFrames
  if (duration && duration / iv > cap) iv = Math.max(iv, Math.ceil(duration / cap));

  const pattern = path.join(outDir, 'f%04d.jpg');
  let vf;
  if (mode === 'scene') {
    // 画面明显变化时才抓（切镜头/换场景），比死间隔更省也更抓得住重点
    vf = `select='gt(scene,0.25)',scale=${FRAME_WIDTH}:-2`;
  } else {
    vf = `fps=1/${iv},scale=${FRAME_WIDTH}:-2`;
  }
  // ffmpeg 9 用 -fps_mode（老参数 -vsync 在新版已弃用）
  const args = ['-hide_banner', '-y', '-i', file, '-vf', vf, '-q:v', '4',
    ...(mode === 'scene' ? ['-fps_mode', 'vfr'] : []), pattern];
  await run(FFMPEG, args, { timeoutMs: 180000 });

  const names = fs.readdirSync(outDir).filter((n) => /^f\d+\.jpg$/.test(n)).sort();
  const picked = names.slice(0, cap);
  const frames = picked.map((n, i) => ({ sec: mode === 'scene' ? null : Math.round(i * iv), file: path.join(outDir, n) }));
  return { dir: outDir, frames, interval: iv, mode, duration };
}

/** 调一次视觉模型（线上 glm-4v-flash，免费）。 */
async function askVision(imagePath, prompt, maxTokens = 120) {
  const v = readVisionConfig();
  if (!v) throw new Error('config.json 里没有可用的 vision.apiKey');
  const b64 = fs.readFileSync(imagePath).toString('base64');
  const models = [v.model, v.fallbackModel].filter(Boolean);
  let lastErr;
  for (const model of models) {
    try {
      const res = await fetch(v.baseUrl, {
        method: 'POST',
        headers: { authorization: `Bearer ${v.apiKey}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          model,
          messages: [{
            role: 'user',
            content: [
              { type: 'text', text: prompt },
              { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${b64}` } },
            ],
          }],
          max_tokens: maxTokens,
          temperature: 0,
        }),
        signal: AbortSignal.timeout(Number(v.timeoutMs) || 45000),
      });
      const j = await res.json();
      if (!res.ok || j.error) throw new Error(j?.error?.message ?? `HTTP ${res.status}`);
      const text = String(j.choices?.[0]?.message?.content ?? '').trim();
      if (!text) throw new Error('空回答');
      return text;
    } catch (e) { lastErr = e; }
  }
  throw lastErr ?? new Error('视觉模型失败');
}

/** 下载视频（B站等），返回本地文件路径。 */
export async function downloadVideo(url, { dir, maxHeight = 720 } = {}) {
  const outDir = dir || fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-video-'));
  fs.mkdirSync(outDir, { recursive: true });
  const outTpl = path.join(outDir, 'src.%(ext)s');
  const args = [
    '-m', 'yt_dlp',
    '-f', `bv*[height<=${maxHeight}]+ba/b[height<=${maxHeight}]/b`,
    '--merge-output-format', 'mp4',
    '--ffmpeg-location', path.dirname(FFMPEG),
    '--no-playlist', '--no-warnings',
    '-o', outTpl, url,
  ];
  const r = await run(PYTHON, args, { timeoutMs: 600000 });
  const names = fs.readdirSync(outDir).filter((n) => /^src\.(mp4|mkv|webm|flv)$/i.test(n));
  if (!names.length) throw new Error(`下载失败：${(r.err || r.out).trim().split('\n').slice(-3).join(' / ').slice(0, 300)}`);
  return path.join(outDir, names[0]);
}

/**
 * 看视频：抽帧 → 逐帧描述 → 时间线。
 * @param {{file?:string, url?:string, interval?:number, maxFrames?:number, mode?:'interval'|'scene', question?:string}} opts
 */
// hear 默认 **false**：2026-12-04 主人拍板——视频本身就有字（字幕/画面文字），
// 把声音再转一遍是重复劳动。只有"没字幕的纯口播"才需要显式传 hear=true。
export async function watchVideo({ file, url, interval, maxFrames, mode = 'interval', question, hear = false, eyes = true, lang = 'auto' } = {}) {
  if (videoWatchDisabled()) throw new Error('看视频已关（开关面板「视频」关闭中；要开就打开 http://127.0.0.1:3199 的「看视频」）');
  if (!file && !url) throw new Error('要 file 或 url');
  if (!fs.existsSync(FFMPEG)) throw new Error(`找不到 ffmpeg：${FFMPEG}`);
  let video = file;
  let downloaded = null;
  if (!video && url) { video = await downloadVideo(url); downloaded = video; }
  if (!fs.existsSync(video)) throw new Error(`视频不存在：${video}`);

  const duration = await probeDuration(video);

  // ① 看画面（可选）
  let frames = [];
  let usedInterval = 0;
  let dir = null;
  if (eyes !== false) {
    const got = await extractFrames(video, { interval, maxFrames, mode });
    frames = got.frames;
    usedInterval = got.interval;
    dir = got.dir;
  }

  // ② 听声音（可选；失败不致命，画面描述仍返回）
  let transcript = null;
  let asrError = null;
  if (hear !== false) {
    try {
      const { transcribe } = await import('./asr.js');
      transcript = await transcribe(video, { lang });
    } catch (e) {
      asrError = String(e?.message ?? e ?? '转写失败');
    }
  }

  const ask = question || '这是视频中的一帧。用一两句话具体描述画面里发生了什么：谁、在哪、在做什么、屏幕上有什么字。别评价，只描述。';
  // 逐帧描述改成并发（5 路）——2fps 下单帧排队会慢到没法用
  const results = new Array(frames.length).fill(null);
  const errors = [];
  let cursor = 0;
  async function worker() {
    for (;;) {
      const i = cursor;
      cursor += 1;
      if (i >= frames.length) return;
      const f = frames[i];
      let lastErr = null;
      for (let attempt = 0; attempt <= ASK_RETRY; attempt += 1) {
        try {
          results[i] = { sec: f.sec, text: await askVision(f.file, ask, 130) };
          break;
        } catch (e) {
          lastErr = e;
          if (attempt < ASK_RETRY) await sleep(400 * (attempt + 1));
        }
      }
      if (!results[i]) errors.push(`第 ${i + 1} 帧：${lastErr?.message ?? lastErr}`);
    }
  }
  await Promise.all(Array.from({ length: Math.min(ASK_CONCURRENCY, frames.length) }, () => worker()));
  const timeline = results.filter(Boolean);

  // 清理抽出来的帧（下载的源文件留着，方便她再看）
  try { for (const f of frames) fs.unlinkSync(f.file); } catch {}
  try { if (dir) fs.rmdirSync(dir); } catch {}

  // 把转写稿压成 "mm:ss 文本"
  let transcriptText = '';
  if (transcript) {
    try {
      const { renderTranscript } = await import('./asr.js');
      transcriptText = renderTranscript(transcript, { maxChars: 5000 });
    } catch { transcriptText = String(transcript.text ?? '').slice(0, 5000); }
  }

  return {
    ok: !asrError && errors.length < Math.max(1, frames.length),
    video,
    downloaded: Boolean(downloaded),
    durationSec: duration ? Math.round(duration) : null,
    mode,
    intervalSec: usedInterval,
    frames: frames.length,
    described: timeline.length,
    errors: errors.slice(0, 5),
    timeline,
    heard: Boolean(transcript),
    asrError,
    transcript,
    transcriptText,
  };
}
