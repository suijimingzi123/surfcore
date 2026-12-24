// SPDX-License-Identifier: MIT
// onebot11-reverse-ws.js —— 反向 WebSocket：由 OneBot 实现主动连过来（2026-12-21）
// 为什么需要：很多 OneBot 11 实现只开/默认开“反向 WS”（实现端作为客户端连应用端），
// 我们原先只有正向 WS 客户端 + HTTP；这个模块提供接收侧。
// 纯 Node + ws；只负责鉴权/连接/事件分发；HTTP 动作仍走 onebot-client。

import { WebSocketServer } from 'ws';

function extractToken(req) {
  const auth = String(req.headers?.authorization || '');
  if (auth.startsWith('Bearer ')) return auth.slice(7);
  try {
    const u = new URL(String(req.url || '/'), 'http://localhost');
    return u.searchParams.get('access_token') || u.searchParams.get('token') || '';
  } catch { return ''; }
}

/**
 * @param {object} opts
 * @param {string} [opts.host='127.0.0.1']
 * @param {number} [opts.port=0] 0 = 随机端口（测试）
 * @param {string} [opts.token=''] 空 = 不校验（只应绑定本机）
 * @param {string} [opts.path] 只接受这个路径（如 /onebot/v11/ws）
 * @param {(event:object, ws:any)=>void} [opts.onEvent] 收到 OneBot 事件
 * @param {(ws:any, req:any)=>void} [opts.onConnect]
 */
export function createOneBot11ReverseServer({ host = '127.0.0.1', port = 0, token = '', path, onEvent, onConnect } = {}) {
  const wss = new WebSocketServer({
    host, port,
    ...(path ? { path } : {}),
    verifyClient: (info, cb) => {
      if (!token) return cb(true);
      const got = extractToken(info.req);
      if (got === token) return cb(true);
      cb(false, 401, 'Unauthorized');
    },
  });
  const clients = new Set();
  wss.on('connection', (ws, req) => {
    clients.add(ws);
    try { onConnect?.(ws, req); } catch {}
    ws.on('message', (data) => {
      let msg;
      try { msg = JSON.parse(String(data)); } catch { return; }
      // 事件包（OneBot11 事件必有 post_type）；动作响应（有 echo/status）暂不处理
      if (msg && typeof msg === 'object' && msg.post_type) {
        try { onEvent?.(msg, ws); } catch {}
      }
    });
    ws.on('close', () => clients.delete(ws));
    ws.on('error', () => clients.delete(ws));
  });
  return {
    server: wss,
    get port() { const a = wss.address(); return typeof a === 'object' && a ? a.port : port; },
    get clients() { return clients.size; },
    /** 等监听就绪（测试/启动用）。 */
    ready() {
      return new Promise((resolve, reject) => {
        if (wss.address()) return resolve(this);
        wss.once('listening', () => resolve(this));
        wss.once('error', reject);
      });
    },
    close() {
      return new Promise((resolve) => {
        for (const ws of clients) { try { ws.close(1001, 'server closing'); } catch {} }
        wss.close(() => resolve());
      });
    },
  };
}
