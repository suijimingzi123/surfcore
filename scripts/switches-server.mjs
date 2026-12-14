// switches-server.mjs —— 开关面板的小服务（独立运行，不动桥接、不用重启 DSH）。
//
// 为什么单独做：桥接里也能加路由，但那要重启桥接/DSH；主人已经被重启折腾够了。
// 这个进程只干一件事：把 public/switches.html 发出去，并读写 config.json 里的四个开关。
// 只监听 127.0.0.1，必须带 ?token=（和桥接同一个 consoleToken）。

import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import crypto from 'node:crypto';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const CONFIG = path.join(REPO, 'config.json');
const PAGE = path.join(REPO, 'public', 'switches.html');
const PORT = 3199;

function readConfig() {
  let raw = fs.readFileSync(CONFIG, 'utf8');
  if (raw.charCodeAt(0) === 0xFEFF) raw = raw.slice(1);
  return JSON.parse(raw);
}

function writeConfig(file) {
  try { fs.copyFileSync(CONFIG, CONFIG.replace(/\.json$/, `.bak-switch-${Date.now()}.json`)); } catch {}
  fs.writeFileSync(CONFIG, JSON.stringify(file, null, 2), 'utf8');
}

function state() {
  const c = readConfig();
  let today = null;
  try {
    const rj = JSON.parse(fs.readFileSync(path.join(REPO, 'state', 'token-daily-report.json'), 'utf8'));
    today = {
      qq: rj?.today?.cost ?? null,
      steps: rj?.today?.steps ?? null,
      total: rj?.gui?.today ? Number(rj.today.cost) + Number(rj.gui.today.cost) : null,
    };
  } catch {}
  return {
    ok: true,
    vision: c?.vision?.enabled !== false,
    mouse: c?.control?.mouseEnabled !== false,
    gameAuto: c?.control?.gameAuto !== false,
    // 2026-11-20 主人要求：本地模型干的三件事拆成独立开关，关一个不影响另一个。
    memoryDiary: c?.control?.memoryDiary !== false,
    gameCard: c?.control?.gameCard !== false,
    // 2026-12-05 主人要求：看视频单独一个开关（和「视觉」分开，互不影响）
    video: c?.control?.videoWatch !== false,
    teach: c?.control?.teachMode === true,
    today,
  };
}

const token = (() => { try { return String(readConfig().consoleToken ?? ''); } catch { return ''; } })();

function authOk(url) {
  if (!token) return false;
  const given = String(url.searchParams.get('token') ?? '');
  const a = Buffer.from(given);
  const b = Buffer.from(token);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
  const send = (obj, code = 200) => {
    res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    res.end(JSON.stringify(obj));
  };

  if (!authOk(url)) {
    if (url.pathname === '/switches' || url.pathname === '/') {
      res.writeHead(401, { 'content-type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><meta charset="utf-8"><title>需要令牌</title><p>请用带 token 的地址打开：/switches?token=…</p>');
      return;
    }
    send({ ok: false, error: '未授权' }, 401);
    return;
  }

  if (url.pathname === '/switches' || url.pathname === '/') {
    try {
      const html = fs.readFileSync(PAGE, 'utf8').replace('__CONSOLE_TOKEN__', token);
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      res.end(html);
    } catch (e) {
      res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('读不到 public/switches.html：' + String(e?.message ?? e));
    }
    return;
  }

  if (url.pathname === '/api/switches') {
    if (req.method === 'GET') { send(state()); return; }
    if (req.method === 'POST') {
      const want = {};
      for (const [q, k] of [['vision', 'vision'], ['mouse', 'mouse'], ['game', 'gameAuto'], ['diary', 'memoryDiary'], ['gameCard', 'gameCard'], ['video', 'videoWatch'], ['teach', 'teach']]) {
        const v = url.searchParams.get(q);
        if (v === '0' || v === '1') want[k] = v === '1';
      }
      if (!Object.keys(want).length) { send({ ok: false, error: '没给参数（vision/mouse/game/diary/gameCard/video/teach 用 0 或 1）' }, 400); return; }
      const file = readConfig();
      file.vision = { ...(file.vision ?? {}) };
      file.control = { ...(file.control ?? {}) };
      if ('vision' in want) file.vision.enabled = want.vision;
      if ('mouse' in want) file.control.mouseEnabled = want.mouse;
      if ('gameAuto' in want) file.control.gameAuto = want.gameAuto;
      if ('memoryDiary' in want) file.control.memoryDiary = want.memoryDiary;
      if ('gameCard' in want) file.control.gameCard = want.gameCard;
      if ('videoWatch' in want) file.control.videoWatch = want.videoWatch;
      if ('teach' in want) file.control.teachMode = want.teach;
      writeConfig(file);
      console.log(new Date().toISOString(), '开关：', Object.entries(want).map(([k, v]) => `${k}=${v ? '开' : '关'}`).join(' '));
      send(state());
      return;
    }
    send({ ok: false, error: '只支持 GET/POST' }, 405);
    return;
  }

  send({ ok: false, error: '没有这个路径' }, 404);
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`开关面板：http://127.0.0.1:${PORT}/switches?token=…（已就绪）`);
});
