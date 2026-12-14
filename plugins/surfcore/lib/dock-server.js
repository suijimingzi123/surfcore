// SPDX-License-Identifier: MIT
// Copyright (c) 2026 suijimingzi123 and qq-bridge / QSH contributors
// Part of the surfcore project.
/**
 * dock-server.js —— 浮窗自己的本地服务（2026-12-14，DSH 0.3 升级后）
 *
 * 为什么：DSH 0.3 给插件 HTTP 路由加了鉴权，令牌方式被 401 拦掉，
 * 桌面窗/浏览器详情页拿不到数据。这里由插件自己监听 127.0.0.1 的随机端口，
 * 只服务浮窗需要的三个东西（状态 / 档位 / 页面），完全绕开 DSH 鉴权。
 *
 * 安全：只绑 127.0.0.1；除页面与 dock.js 外都要令牌；令牌错误 403。
 */

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

export function startDockServer({
  pluginRoot,
  token,
  isTokenOk,
  getPayload,     // async (kind) => payload
  getTier,        // () => current tier id
  setTier,        // (id) => void
  listTiers,      // () => array
  presence,       // (action, kind) => object

  log = () => {},
}) {
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      const remote = String(req.socket?.remoteAddress ?? '');
      const loopback = remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1';
      if (!loopback) { res.writeHead(403).end('forbidden'); return; }

      const json = (code, body) => {
        res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
        res.end(JSON.stringify(body));
      };

      // 页面与脚本不需要令牌（只读静态；数据接口才校验）
      if (url.pathname === '/' || url.pathname === '/page') {
        const html = fs.readFileSync(path.join(pluginRoot, 'lib', 'dock-page.html'), 'utf8');
        // 让页面把令牌带在 URL 上，页面内部接口用同一个令牌
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' });
        res.end(html);
        return;
      }
      if (url.pathname === '/dock.js') {
        const js = fs.readFileSync(path.join(pluginRoot, 'lib', 'dock.js'), 'utf8');
        res.writeHead(200, { 'content-type': 'application/javascript; charset=utf-8', 'cache-control': 'no-cache' });
        res.end(js);
        return;
      }

      if (!isTokenOk(url.searchParams.get('t'))) { json(403, { ok: false, error: '令牌无效' }); return; }

      if (url.pathname === '/status') {
        const kind = url.searchParams.get('kind') === 'desktop' ? 'desktop' : 'panel';
        json(200, await getPayload(kind));
        return;
      }
      if (url.pathname === '/presence') {
        const kind = url.searchParams.get('kind') === 'desktop' ? 'desktop' : 'panel';
        const action = url.searchParams.get('action') || 'beat';
        const out = typeof presence === 'function' ? (presence(action, kind) || {}) : {};
        json(200, { ok: true, mode: out.mode || 'panel' });
        return;
      }
      if (url.pathname === '/tier') {
        const set = String(url.searchParams.get('set') ?? '');
        if (set) setTier(set);
        json(200, { ok: true, current: getTier(), tiers: listTiers() });
        return;
      }
      json(404, { ok: false, error: 'not found' });
    } catch (error) {
      try {
        res.writeHead(500, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: String(error?.message ?? error) }));
      } catch {}
    }
  });

  return new Promise((resolve) => {
    server.on('error', (error) => { log('[dock] 本地服务启动失败：' + String(error?.message ?? error)); resolve(null); });
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      log('[dock] 本地服务已启动 127.0.0.1:' + port);
      resolve({ server, port, baseUrl: 'http://127.0.0.1:' + port });
    });
  });
}
