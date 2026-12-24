// SPDX-License-Identifier: MIT
// onebot12-ws.js —— OneBot12 正向 WebSocket 事件源（2026-12-21）
// OneBot12 事件是对象：{id,time,type,detail_type,self,...}；动作响应是 {status,retcode,data,echo}。
import WebSocket, { WebSocketServer } from 'ws';
import { resolveOneBot12Config } from './onebot12-client.js';

export function createOneBot12EventSource({ url, token = '', onEvent, onOpen, onClose, reconnect = false } = {}) {
  const target = String(url || '');
  if (!target) throw new Error('onebot12: 缺少 wsUrl');
  let ws = null;
  let stopped = false;
  function connect() {
    if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return Promise.resolve();
    ws = new WebSocket(target, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
    return new Promise((resolve, reject) => {
      let settled = false;
      ws.once('open', () => { settled = true; try { onOpen?.(); } catch {} resolve(); });
      ws.once('error', (error) => { if (!settled) { settled = true; reject(error); } });
      ws.on('message', (data) => {
        let msg; try { msg = JSON.parse(String(data)); } catch { return; }
        if (!msg || typeof msg !== 'object') return;
        // 事件：有 type + self；动作响应有 status/retcode/echo
        if (msg.type && msg.self) { try { onEvent?.(msg); } catch {} }
      });
      ws.on('close', () => { try { onClose?.(); } catch {} if (reconnect && !stopped) setTimeout(() => { connect().catch(() => {}); }, 1000); });
      ws.on('error', () => {});
    });
  }
  return {
    connect,
    close() { stopped = true; try { ws?.close(1000, 'client closing'); } catch {} },
    get connected() { return ws?.readyState === WebSocket.OPEN; },
  };
}

export function onebot12EventSourceFromConfig(config = {}, opts = {}) {
  const c = resolveOneBot12Config(config);
  return createOneBot12EventSource({ url: c.wsUrl, token: c.token, ...opts });
}


function extractToken(req) {
  const auth = String(req.headers?.authorization || '');
  if (auth.startsWith('Bearer ')) return auth.slice(7);
  try {
    const u = new URL(String(req.url || '/'), 'http://localhost');
    return u.searchParams.get('access_token') || u.searchParams.get('token') || '';
  } catch { return ''; }
}

/** OneBot12 反向 WebSocket 接收端：由 OneBot12 实现连过来推事件。只收事件，动作仍走 HTTP。 */
export function createOneBot12ReverseServer({ host = '127.0.0.1', port = 0, token = '', path = '/onebot12', onEvent, onConnect } = {}) {
  const wss = new WebSocketServer({
    host, port,
    ...(path ? { path } : {}),
    verifyClient: (info, cb) => {
      if (!token) return cb(true);
      if (extractToken(info.req) === token) return cb(true);
      cb(false, 401, 'Unauthorized');
    },
  });
  const clients = new Set();
  wss.on('connection', (ws, req) => {
    clients.add(ws);
    try { onConnect?.(ws, req); } catch {}
    ws.on('message', (data) => {
      let msg; try { msg = JSON.parse(String(data)); } catch { return; }
      // OneBot12 事件有 type + self；动作响应/请求不在这里处理
      if (msg && typeof msg === 'object' && msg.type && msg.self) { try { onEvent?.(msg, ws); } catch {} }
    });
    ws.on('close', () => clients.delete(ws));
    ws.on('error', () => clients.delete(ws));
  });
  return {
    server: wss,
    get port() { const a = wss.address(); return typeof a === 'object' && a ? a.port : port; },
    get clients() { return clients.size; },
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
