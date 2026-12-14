// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Derpyu520 and qq-bridge / QSH contributors
// Part of surfcore — https://github.com/Derpyu520/surfcore
// asr.js —— 把视频/音频里的「说话内容」转成带时间点的文字（FunASR + SenseVoice）。
//
// 为什么不用 whisper：模型在 HuggingFace，这台机器连不上；ModelScope（国内）可达，
// 而且 SenseVoice 的中文识别质量更好、自带标点、CPU 就能跑。
//
// 链路：视频 → ffmpeg 抽音轨（16k 单声道 wav） → scripts/asr-run.py → {text, segments}
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const FFMPEG = process.env.DSH_FFMPEG || 'D:\\llama\\tools\\ffmpeg.exe';
const PYTHON = process.env.DSH_PYTHON || 'D:\\feiyu\\resources\\runtime\\primary-runtime\\dependencies\\python\\python.exe';
const ASR_PY = path.join(REPO, 'scripts', 'asr-run.py');

function run(bin, args, { timeoutMs = 180000 } = {}) {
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

/** 抽音轨成 16k 单声道 wav（FunASR 要求）。 */
export async function extractAudio(videoFile, { out, maxSeconds = 1200 } = {}) {
  const wav = out || path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-asr-')), 'audio.wav');
  fs.mkdirSync(path.dirname(wav), { recursive: true });
  const args = ['-hide_banner', '-y', '-i', videoFile, '-vn', '-ac', '1', '-ar', '16000', '-t', String(maxSeconds), wav];
  const r = await run(FFMPEG, args, { timeoutMs: 300000 });
  if (!fs.existsSync(wav) || fs.statSync(wav).size < 1000) {
    throw new Error(`抽音轨失败：${(r.err || r.out).trim().split('\n').slice(-2).join(' / ').slice(0, 200)}`);
  }
  return wav;
}

const ASR_SERVER = path.join(REPO, 'scripts', 'asr-server.py');
const ASR_PORT = Number(process.env.DSH_ASR_PORT) || 18760;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function ping(timeoutMs = 1200) {
  try {
    const r = await fetch(`http://127.0.0.1:${ASR_PORT}/health`, { signal: AbortSignal.timeout(timeoutMs) });
    if (!r.ok) return null;
    return await r.json();
  } catch { return null; }
}

/**
 * 确保常驻识别服务在跑（模型只加载一次）。
 * 第一次调用要等模型加载（约 15~25 秒），之后每次只花推理时间。
 */
let starting = null;
export async function ensureWorker({ waitMs = 180000 } = {}) {
  const h = await ping();
  if (h?.ready) return true;
  if (!starting) {
    starting = (async () => {
      const alive = Boolean(h);
      if (!alive) {
        const p = spawn(PYTHON, [ASR_SERVER, '--port', String(ASR_PORT)], { detached: true, stdio: 'ignore', windowsHide: true });
        p.unref();
      }
      const deadline = Date.now() + waitMs;
      while (Date.now() < deadline) {
        await sleep(600);
        const j = await ping();
        if (j?.ready) return true;
        if (j?.error) throw new Error(`语音服务加载模型失败：${j.error}`);
      }
      throw new Error('语音服务启动超时（可以手动跑 scripts/asr-server.py 看日志）');
    })().finally(() => { starting = null; });
  }
  return starting;
}

/**
 * 转写一个视频/音频文件。
 * @returns {Promise<{ok:boolean, text:string, segments:{start:number|null,end:number|null,text:string}[], ms?:number}>}
 */
export async function transcribe(file, { lang = 'auto', maxSeconds = 1200 } = {}) {
  if (!fs.existsSync(file)) throw new Error(`文件不存在：${file}`);
  if (!fs.existsSync(ASR_SERVER)) throw new Error(`缺少语音服务脚本：${ASR_SERVER}`);
  const t0 = Date.now();
  const wav = await extractAudio(file, { maxSeconds });
  try {
    // ① 首选：常驻服务（快）
    try {
      await ensureWorker();
      const res = await fetch(`http://127.0.0.1:${ASR_PORT}/transcribe`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ wav, lang }),
        signal: AbortSignal.timeout(900000),
      });
      const j = await res.json().catch(() => null);
      if (res.ok && j?.ok) return { ...j, ms: Date.now() - t0 };
      throw new Error(j?.error || `语音服务 HTTP ${res.status}`);
    } catch (e) {
      // ② 兜底：一次性脚本（慢，但要能用）
      const r = await run(PYTHON, [path.join(REPO, 'scripts', 'asr-run.py'), wav, '--lang', lang], { timeoutMs: 1800000 });
      const lines = String(r.out ?? '').trim().split('\n').filter(Boolean);
      for (let i = lines.length - 1; i >= 0; i -= 1) {
        try {
          const j = JSON.parse(lines[i]);
          if (j && typeof j.ok === 'boolean') {
            if (!j.ok) throw new Error(j.error || '识别失败（无错误信息）');
            return { ...j, ms: Date.now() - t0, fallback: true };
          }
        } catch (err) {
          if (String(err?.message || '').includes('识别失败')) throw err;
          continue;
        }
      }
      throw new Error(`常驻服务失败（${e?.message ?? e}），兜底脚本也没返回结果`);
    }
  } finally {
    try { fs.unlinkSync(wav); } catch {}
  }
}

/** 把 segments 压成 "mm:ss 文本" 的行，方便塞进提示词。 */
export function renderTranscript({ segments = [], text = '' }, { maxChars = 4000 } = {}) {
  const lines = [];
  let chars = 0;
  for (const seg of segments) {
    const mmss = seg.start == null
      ? ''
      : `${String(Math.floor(seg.start / 60000)).padStart(2, '0')}:${String(Math.floor((seg.start % 60000) / 1000)).padStart(2, '0')} `;
    const line = `${mmss}${seg.text}`;
    if (chars + line.length > maxChars) { lines.push('…（后面还有，已截断）'); break; }
    lines.push(line);
    chars += line.length + 1;
  }
  if (!lines.length && text) lines.push(text.slice(0, maxChars));
  return lines.join('\n');
}
