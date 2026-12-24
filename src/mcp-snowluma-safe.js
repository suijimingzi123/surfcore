// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Derpyu520 and qq-bridge / QSH contributors
// Part of surfcore — https://github.com/Derpyu520/surfcore
// 安全版 QQ MCP server（stdio）。由 DSH 的 MCP 客户端 spawn。
//
// 安全设计：
// - 只暴露聊天所需的**安全动作子集**（查状态/查群/查消息/发消息），
//   不暴露任何管理类动作（禁言、踢人、改群设置、文件上传下载等）。
// - 发送类工具强制校验白名单：目标群/私聊必须命中 config.json 的
//   allow.groups / allow.private，否则拒绝 —— agent 只能往被允许的地方发消息。
// - 所有调用走 OneBot HTTP API（httpUrl + accessToken）。
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { createAdapterClient, adapterIdForConfig, callLegacyActionOnOneBot12 } from './platform/adapter-registry.js';
// 出站文本的敏感信息拦截**统一由桥接负责**（bridge.js 的 auditAndSend / 各发送端点的
// SENSITIVE_RE 校验）：所有 QQ 发送都经由桥接 HTTP API，因此 MCP 侧不再重复实现一遍。
// 这里 import 只用于「出站审计口径一致」的说明，不在 MCP 内做拦截——
// 在 MCP 里拦会连「安全拒绝理由」都拿不到，反而让模型无法把话说清楚。
import { SENSITIVE_RE } from './sensitive.js';
import { serializeModelData } from './qq-model-view.js';
import { EMOTION_LABELS } from './sticker-semantics.js';
import { archiveDirOf, searchArchive, listBookshelf, findBooks, readBookChapter } from './memory-archive.js';
import { createBookshelfSearch, defaultIndexFile } from '../memory-core/bookshelf-index.js';
import { look as screenLook } from './screen-vision.js';
import { watchVideo } from './video-watch.js';
import { input as nativeInput } from './input-control.js';
import { readScreen } from './screen-ocr.js';
import { appendGameNote, rebuildGameCard } from '../scripts/game-card.mjs';
import { launchApp, closeApp, listApps } from './app-launcher.js';
import { dragPlace, pauseGame, ocrGame } from './drag-place.js';
import { gameTiles } from './game-tiles.js';
import { saveTerrain, terrainSummary } from './game-terrain.js';
import { gameState, learnState, listStates } from './game-state.js';
import { clickUi, UI } from './game-ui.js';
import { gameSkills } from './game-skills.js';
import { tapText } from './game-find.js';
import { gameMap } from './game-map.js';
import { gameStart, describeSteps } from './game-flow.js';
import { classifyScreen } from './game-screen.js';
import { detectEnemies } from './game-enemies.js';
import { findHighlight } from './game-highlight.js';
import { detectCards } from './game-cards.js';
import { planFacing, screenDeltaToTiles, findOperator } from './game-range.js';
import { locateButton, calibrate, capture } from './game-buttons.js';
import { teachButton, teachScreen, learnedSummary } from './game-learn.js';
import { diffImages } from './img-diff.js';
import { focusIfInside, ensureFocus } from './win-focus.js';
import { assertMouseAllowed } from './game-input.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function loadConfig() {
  try {
    let text = fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8');
    if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
    return JSON.parse(text);
  } catch {
    return {};
  }
}

const cfg = loadConfig();

function getConfig() {
  return loadConfig();
}

function getAccess() {
  const c = getConfig();
  return {
    allowGroups: (c.allow?.groups ?? []).map(String),
    allowPrivate: (c.allow?.private ?? []).map(String),
    denyGroups: (c.deny?.groups ?? []).map(String),
    denyPrivate: (c.deny?.private ?? []).map(String),
    allowAllWhenEmpty: c.allowAllWhenEmpty === true
  };
}


// 与 bridge.allowed 保持一致：allow 列表为空时按 allowAllWhenEmpty 放行
function isAllowed(allowList, denyList, id, allowAllWhenEmpty) {
  const s = String(id);
  if (denyList.includes(s)) return false;
  if (allowList.length > 0) return allowList.includes(s);
  return allowAllWhenEmpty;
}

// 兼容模型把单条消息序列化成 JSON 字符串的情况，例如 "\"你好\"" → "你好"。
function unquoteJsonString(value) {
  if (typeof value !== 'string') return value;
  const t = value.trim();
  if (t.startsWith('"')) {
    try {
      const parsed = JSON.parse(t);
      if (typeof parsed === 'string') return parsed;
    } catch {}
  }
  return value;
}

// 说明：本文件曾经有一对 escapeCqText() / messageSegments()，用于在 MCP 侧构造消息段。
// 它们从来没有被任何工具调用（发送一律走桥接的 /api/send/*，由桥接统一构造文本段并做
// CQ 转义，见 bridge.js 的 onebotSend），属于"看起来在防护、实际是死代码"的假安全。
// 这里直接删除，避免以后有人以为 MCP 侧还有一道 CQ 转义而放松桥接那一层。

async function onebot(action, params = {}) {
  // 2026-12-21：走协议适配器注册表（OneBot11 是第一个 adapter）
  const cfg = getConfig();
  const client = createAdapterClient(cfg, { fetchImpl: fetch });
  if (adapterIdForConfig(cfg) === 'onebot12') return callLegacyActionOnOneBot12(client, action, params);
  return client.call(action, params);
}

// 桥接控制台/内部 Agent API 访问：二代仿真模式的状态工具都通过这里读写桥接内存态。
function agentApiBase() {
  const port = Number(getConfig().consolePort) || 3100;
  return `http://127.0.0.1:${port}`;
}
function readConsoleToken() {
  // 每次请求都重新读取，优先 config.json 里的 consoleToken，其次 state/console-token，
  // 避免 token 变化后 MCP 仍使用启动时缓存的旧值导致一直 401。
  //
  // 必须与桥接的校验口径**完全一致**（bridge.js 的 startConsoleServer：长度 16~128、
  // 只允许 [A-Za-z0-9_-]，不合法就忽略并回退 state/console-token）。否则用户手填一个
  // 短令牌时桥接会正常运行，而 MCP 拿着这个桥接根本不认的值去请求 —— 每个工具都 401，
  // 且错误信息里看不出原因是"config.json 里的令牌格式不合法"。
  try {
    const c = getConfig();
    const configured = String(c.consoleToken ?? '').trim();
    if (/^[A-Za-z0-9_-]{16,128}$/.test(configured)) return configured;
  } catch {}
  try {
    const tokenFile = path.join(ROOT, 'state', 'console-token');
    return fs.readFileSync(tokenFile, 'utf8').trim();
  } catch {
    return '';
  }
}

/**
 * 把桥接返回的 `error` 变成可读文本。
 *
 * 为什么必须有：桥接个别分支会回一个**对象**（例如 `{code, message}`），直接
 * `new Error(obj)` 会把它 String 成 "[object Object]" —— 模型和运维都读不到任何信息。
 * r3 的已知未修项里就记着 `qq_wait_for_messages` 出现过 `error: "\"Error: [object Object]\""`。
 */
function errorText(value, fallback) {
  if (typeof value === 'string' && value.trim()) return value.trim();
  if (value && typeof value === 'object') {
    try {
      const text = JSON.stringify(value);
      if (text && text !== '{}') return text.slice(0, 500);
    } catch {}
    const message = value.message ?? value.msg ?? value.error;
    if (typeof message === 'string' && message.trim()) return message.trim().slice(0, 500);
  }
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return fallback;
}

async function agentApi(path, init = {}) {
  const timeoutMs = init.timeoutMs || 15000;
  const { timeoutMs: _omit, ...rest } = init;
  const headers = agentHeaders(rest.headers);
  const res = await fetch(`${agentApiBase()}${path}`, { ...rest, headers, signal: AbortSignal.timeout(timeoutMs) });
  let body = null;
  try { body = await res.json(); } catch { body = null; }
  if (!res.ok) {
    const err = new Error(errorText(body?.error, `桥接 API HTTP ${res.status}`) + (body?.hint ? `；建议：${body.hint}` : ''));
    if (body?.code) err.code = String(body.code);
    if (body?.hint) err.hint = String(body.hint);
    throw err;
  }
  // 桥接的部分端点会用 200 + {ok:false,error} 表达业务失败（例如发送被审计拦截）。
  // 不检查 body.ok 会把「被拦截」当成「发送成功」上报给模型 —— 模型据此认为消息已发出，
  // 于是不再重试也不告诉用户，是典型的静默错误。
  if (body && typeof body === 'object' && body.ok === false) {
    throw new Error(errorText(body.error, '桥接 API 返回 ok:false（未说明原因）'));
  }
  return body;
}

/**
 * 桥接 API 请求头（含控制台令牌、x-agent-call 与调用方附加头）。
 * 拆出来是为了长轮询通道复用同一套鉴权，避免两条通路口径漂移。
 */
function agentHeaders(extra = {}) {
  const consoleToken = readConsoleToken();
  const headers = {
    'content-type': 'application/json',
    ...(consoleToken ? { 'x-console-token': consoleToken } : {}),
    ...(extra ?? {})
  };
  // 声明「这是一次智能体调用」。桥接据此把「没带会话令牌」判定为**拒绝**，而不是
  // 退化成「管理端全权」——所以这个头绝不能随 token 一起被省略。历史上 331/355/379/877
  // 行用 `...(token ? {headers:{...}} : {})` 把整个头省掉了，于是「模型漏传 token」
  // 不是被拒绝，反而提权成控制台权限（confused deputy）。
  // 令牌本身仍然只在真有时才发：/api/status 的模式探测（legacyReadToolAllowed）本来就是
  // 无令牌调用，桥接对它单独放行并按最小对象返回。
  headers['x-agent-call'] = '1';
  return headers;
}

/**
 * 长轮询专用 POST（`node:http`，不经过 undici）。
 *
 * 为什么必须单独一条：Node 的全局 `fetch` 是 undici，自带 300 秒 `headersTimeout`。
 * 而 `qq_wait_for_messages` 的常规用法就是 `timeoutMs=300000` 的沉睡前观察 ——
 * 客户端会在第 301 秒以 `fetch failed / Headers Timeout Error` 断掉，桥接侧的
 * 长轮询却还在跑满自己的预算：AI 拿不到结果只能重试，而 `activeWaits` 仍占着会话
 * （重新等待被 429），于是空转烧 token（见 issue #24）。`node:http` 没有默认响应超时，
 * 超时完全由这里的计时器按调用方预算控制。
 */
function agentApiLongPoll(path, init = {}) {
  const timeoutMs = Math.max(1000, Number(init.timeoutMs) || 15000);
  const url = new URL(`${agentApiBase()}${path}`);
  const body = init.body == null ? '' : String(init.body);
  const headers = agentHeaders(init.headers);
  headers['content-length'] = Buffer.byteLength(body);
  return new Promise((resolve, reject) => {
    let settled = false;
    let req;
    let res;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error);
      else resolve(value);
    };
    const timer = setTimeout(() => {
      const error = new Error(`等待超时（${Math.round(timeoutMs / 1000)}s）`);
      finish(error);
      req?.destroy(error);
      res?.destroy();
    }, timeoutMs);
    timer.unref?.();
    try {
      req = http.request({
        hostname: url.hostname,
        port: url.port || 80,
        path: url.pathname + url.search,
        method: init.method || 'GET',
        headers,
        timeout: 0
      }, (response) => {
        res = response;
        const chunks = [];
        let size = 0;
        response.on('data', (chunk) => {
          if (settled) return;
          size += chunk.length;
          // 桥接的 wait 响应本来就是小 JSON；超过 4MB 说明对端异常，别把内存吃光。
          if (size > 4 * 1024 * 1024) {
            finish(new Error('等待响应体过大，已中止'));
            response.destroy();
            return;
          }
          chunks.push(chunk);
        });
        response.on('error', (error) => finish(error));
        response.on('aborted', () => finish(new Error('等待响应中断')));
        response.on('close', () => { if (!response.complete) finish(new Error('等待响应中断')); });
        response.on('end', () => {
          if (settled) return;
          let parsed = null;
          try { parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { parsed = null; }
          const status = response.statusCode || 0;
          if (status < 200 || status >= 300) {
            finish(new Error(errorText(parsed?.error, `桥接 API HTTP ${status}`)));
            return;
          }
          if (parsed && typeof parsed === 'object' && parsed.ok === false) {
            finish(new Error(errorText(parsed.error, '桥接 API 返回 ok:false（未说明原因）')));
            return;
          }
          finish(null, parsed);
        });
      });
      req.on('error', (error) => finish(error));
      req.end(body);
    } catch (error) {
      finish(error);
      req?.destroy();
    }
  });
}

async function authorizeRead(key) {
  // 会话令牌必须显式携带：桥接已把空令牌的请求一律拒绝（避免把该端点变成免鉴权入口）。
  // 旧只读工具没有令牌，因此它们改由 legacyReadToolAllowed() 做模式判定，不再调用本函数。
  throw new Error('旧只读工具没有会话令牌；请使用带会话令牌的 v2 读工具');
}

// 旧只读工具（qq_status 之外的 qq_list_groups / qq_get_group_members / qq_get_group_history）
// 没有会话令牌，因此**只能在封闭 agent（管理员私聊）里使用**。
//
// 这里用「确认是 closed-agent 才放行」的白名单写法，而不是「看到 reserved2 就拒绝」的黑名单写法：
// 桥接的 /api/status 在「带 agent 令牌」时返回的是最小状态对象（不含 mode 字段），
// 用 `status?.mode === 'reserved2'` 判断会得到 undefined ⇒ 黑名单判定为假 ⇒ 旧工具被放行，
// 等于在二代仿真模式下把白名单群名、群成员名单注入模型上下文。
async function legacyReadToolAllowed() {
  const status = await agentApi('/api/status');
  return String(status?.mode ?? '') === 'closed-agent';
}

const server = new McpServer({ name: 'snowluma-safe', version: '0.2.0-r4' });

// ── 工具开关必须在**注册期**生效，而不是只在校验期 ──────────────────────────
//
// 为什么：每个工具的描述 + 参数 schema 都会随 system prompt 在**每一次**请求里重发
// （实测 41 个工具约 8.8k token）。只在校验时 403 的话，被关掉的工具依然占着上下文、
// 依然会让模型看见并调用它（然后拿到一个错误），等于「关了个寂寞」。
//
// 这里用一个注册过滤器统一处理：开关关闭 ⇒ 该工具根本不注册 ⇒ 既省 token 又不给模型误调的机会。
// DSH 在启动时读取工具清单，所以关掉/打开后需要重启 DSH 才会刷新（控制台面板已注明）。
//
// 只列**各模式共用的工具不在其中**：qq_send_group_message / qq_send_private_message / qq_reply
// 同时服务 chat / reserved / closed-agent 模式，用 v2 的开关去决定它们是否注册会误伤其它模式，
// 所以这三个仍然只在调用时由桥接校验。
const TOOL_CONFIG_FLAGS = {
  qq_get_prompt: 'getPrompt',
  qq_get_context_snapshot: 'getSnapshot',
  qq_get_unread_messages: 'getUnread',
  qq_get_recent_messages: 'getRecent',
  qq_social_state: 'socialState',
  qq_mark_read: 'markRead',
  qq_close_conversation: 'closeConversation',
  qq_set_wake_config: 'setWakeConfig',
  qq_send_burst: 'sendBurst',
  qq_send_message: 'sendMessage',
  qq_wait_for_messages: 'waitMessages',
  qq_report_feedback: 'feedback',
  qq_get_my_recent_messages: 'getMyRecent',
  qq_get_message_detail: 'getMessageDetail',
  qq_get_active_members: 'getActiveMembers',
  qq_memory_append: 'memory',
  qq_memory_query: 'memory',
  qq_memory_search: 'memory',
  qq_relationship: 'memory',
  qq_prospective: 'memory',
  qq_lessons: 'memory',
  qq_autobio: 'memory',
  qq_metamemory: 'memory',
  qq_attention: 'memory',
  // 肥鱼 ↔ 工作区通道：只用 memory 开关之外的两个独立开关，便于单独关闭。
  workspace_ask: 'workspaceAsk',
  workspace_inbox: 'workspaceInbox',
  qq_memory_remove: 'memory',
  qq_memory_clear: 'memory',
  qq_slang_query: 'slangQuery',
  qq_slang_submit: 'slangSubmit',
  qq_send_voice: 'sendVoice',
  qq_list_voices: 'sendVoice',
  // 下面这些曾经漏登记。漏一个不是"多注册一个工具"那么轻：桥接那边按 `v2ToolEnabled(flag)`
  // 在**调用期**一律 403，而这里不登记就等于"控制台显示已关闭、模型每次请求仍收到它的完整
  // 描述与参数 schema，然后调用它、再拿到 403"——既白烧 token（本文件开头 176 行起就是为省这份
  // token 才改注册期过滤的），又诱导模型误调。`qq_set_sticker_remark` 默认就是 `false`
  // （见 bridge.js 的 socialV2.tools 默认表），所以此前它一直是"默认关闭却仍然可见"。
  qq_send_poke: 'sendPoke',
  qq_get_message_images: 'getImages',
  qq_get_forward_msg: 'getForwardMsg',
  qq_list_stickers: 'listStickers',
  qq_get_sticker_image: 'getStickerImage',
  qq_send_sticker: 'sendSticker',
  qq_collect_sticker: 'collectSticker',
  qq_get_self_image: 'getSelfImage',
  qq_sticker_note: 'stickerNote',
  qq_set_sticker_remark: 'setStickerRemark',
};
const TOOL_PROFILE = String(cfg.socialV2?.toolProfile || (cfg.socialV2?.tools?.getSnapshot === false ? 'full' : 'balanced'));
const PROFILE_HIDDEN = {
  balanced: new Set([
    'qq_get_unread_messages', 'qq_get_recent_messages', 'qq_social_state',
    'qq_get_active_members', 'qq_get_my_recent_messages',
  ]),
  compact: new Set([
    'qq_get_unread_messages', 'qq_get_recent_messages', 'qq_social_state',
    'qq_get_active_members', 'qq_get_my_recent_messages',
    'qq_get_group_members', 'qq_get_group_history',
    'qq_list_stickers', 'qq_list_voices',
  ]),
};
const disabledTools = [];
{
  const registerTool = server.tool.bind(server);
  server.tool = (name, ...rest) => {
    if (TOOL_PROFILE !== 'full' && PROFILE_HIDDEN[TOOL_PROFILE]?.has(name)) {
      disabledTools.push(`${name}(profile:${TOOL_PROFILE})`);
      return undefined;
    }
    const flag = TOOL_CONFIG_FLAGS[name];
    if (flag && cfg.socialV2?.tools?.[flag] === false) {
      disabledTools.push(`${name}(${flag})`);
      return undefined;
    }
    return registerTool(name, ...rest);
  };
}

server.tool(
  'qq_status',
  '查询 QQ 机器人登录状态与账号信息（只读）。',
  {},
  async () => {
    try {
      const login = await onebot('get_login_info');
      let status = {};
      try { status = await onebot('get_status'); } catch {}
      return { content: [{ type: 'text', text: serializeModelData({ ...login, online: status.online, good: status.good }) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `查询失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

// 2026-12-15：关系的读取/打标签/备注——让她在聊天里有权限维护关系表（不绝对，可被推翻）。
server.tool(
  'qq_relationship',
  '读取或维护关系表（只读写 state/relationships.json）：action=get 列出/看一个人；tag 给某人加标签；note 写备注。标签是软的、可被后续聊天推翻；机器人（幽幽子这类）不进表。',
  {
    action: z.enum(['get', 'tag', 'note']).optional().default('get'),
    personId: z.string().optional().describe('QQ 号（personId）'),
    name: z.string().optional().describe('名字（给名字时可凭名字找人）'),
    value: z.string().optional().describe('tag 的标签内容 / note 的备注正文'),
  },
  async ({ action, personId, name, value }) => {
    try {
      const fs = await import('node:fs');
      const base = new URL('../state', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
      const store = await import(new URL('../memory-core/relationship-store.js', import.meta.url).href);
      const data = store.loadRelationships(base);
      let rel = null;
      if (personId) rel = (data.relations || []).find((r) => r.personId === String(personId)) || null;
      if (!rel && name) rel = (data.relations || []).find((r) => r.name === String(name)) || null;
      if (action === 'get') {
        if (rel) return { content: [{ type: 'text', text: `${rel.name || rel.personId}：tier=${rel.tier} intimacy=${rel.intimacy} trust=${rel.trust} tags=${JSON.stringify(rel.tags || [])}` }] };
        const list = (data.relations || []).map((r) => `${r.name || r.personId}（${r.tier}）`).join('、') || '（空）';
        return { content: [{ type: 'text', text: '关系表：' + list }] };
      }
      if (!personId && !name) return { content: [{ type: 'text', text: '要改谁？给 personId 或 name。' }] };
      if (!rel) rel = store.ensureRelation(data, { personId: personId || name, name: name || '', platform: 'qq', now: Date.now() });
      if (action === 'tag' && value) rel.tags = [...new Set([...(rel.tags || []), String(value)])];
      if (action === 'note') rel.note = String(value || '');
      store.saveRelationships(base, data, Date.now());
      return { content: [{ type: 'text', text: `已更新：${rel.name || rel.personId} tags=${JSON.stringify(rel.tags || [])} note=${JSON.stringify(rel.note || '')}` }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `关系操作失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

// 2026-12-19：注意力接收箱（手机式）：list / open / ignore / downgrade / silent / block / important
server.tool(
  'qq_attention',
  '注意力接收箱：list 看最近消息；open/ignore/downgrade/silent/block/important 用 match（id 或关键词）。默认新消息都是重要，可查看后降级/静默/屏蔽。',
  {
    action: z.enum(['list', 'digest', 'open', 'ignore', 'downgrade', 'silent', 'block', 'important']).optional().default('list'),
    match: z.string().optional().describe('id 或文本关键词'),
    limit: z.number().optional().default(12),
  },
  async ({ action, match, limit }) => {
    try {
      const repo = new URL('../', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
      const { loadAttentionStore, saveAttentionStore } = await import(new URL('../memory-core/attention-store.js', import.meta.url).href);
      const { applyAction, pickInteresting } = await import(new URL('../memory-core/attention.js', import.meta.url).href);
      const state = loadAttentionStore(repo);
      if (action === 'list') {
        const items = (state.items || []).filter((x) => x.state === 'unread' || x.state === 'seen');
        const lines = items.slice(-limit).reverse().map((x) => '- [' + x.id.slice(0, 10) + '] ' + (x.tier === 0 ? '静默' : 't' + x.tier) + ' ' + String(x.channel || x.source).slice(0, 16) + ' ' + String(x.senderName || x.senderId || '') + ': ' + String(x.text || '').slice(0, 40));
        return { content: [{ type: 'text', text: '接收箱 ' + items.length + ' 条待看:\n' + (lines.join('\n') || '（空）') }] };
      }
      if (action === 'digest') {
        const picks = pickInteresting(state, { limit: Number(limit) || 5 });
        const lines = picks.map((x) => '- [' + x.id.slice(0, 10) + '] ' + String(x.channel || x.source).slice(0, 16) + ' ' + String(x.senderName || x.senderId || '') + ': ' + String(x.text || '').slice(0, 44));
        return { content: [{ type: 'text', text: '捡漏（可能值得看的 ' + picks.length + ' 条，规则版）:\n' + (lines.join('\n') || '（空）') }] };
      }
      if (!match) return { content: [{ type: 'text', text: '要操作哪条？给 match（id 或关键词）' }] };
      const item = (state.items || []).slice().reverse().find((x) => String(x.id) === match || String(x.text || '').includes(match));
      if (!item) return { content: [{ type: 'text', text: '没找到匹配的消息：' + match }] };
      const r = applyAction(state, item.id, action, { now: Date.now() });
      if (r.ok) saveAttentionStore(repo, state);
      return { content: [{ type: 'text', text: r.ok ? ('已把消息设为 ' + action) : ('操作失败：' + r.reason) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: '注意力操作失败：' + (error?.message ?? error) }], isError: true };
    }
  }
);

// 2026-12-19：教训列表
server.tool(
  'qq_lessons',
  '查看教训记忆（踩过的坑）：list 列出；remove 按 id/关键词删除一条。',
  { action: z.enum(['list', 'remove']).optional().default('list'), match: z.string().optional() },
  async ({ action, match }) => {
    try {
      const fs = await import('node:fs'); const pathMod = await import('node:path');
      const base = process.env.USERPROFILE || process.env.HOME || '.';
      let cardPath = process.env.SURFCORE_CARD;
      if (!cardPath) { const dir = pathMod.join(base, '.dsh', 'surfcore', 'characters'); let ch = ''; try { ch = fs.readdirSync(dir).filter((d) => d.startsWith('char-'))[0] || ''; } catch {} if (ch) cardPath = pathMod.join(dir, ch, 'memory', 'memory-card.json'); }
      if (!cardPath) return { content: [{ type: 'text', text: '找不到记忆卡' }] };
      const raw = JSON.parse(fs.readFileSync(cardPath, 'utf8')); const recs = raw.records || [];
      if (action === 'remove') {
        if (!match) return { content: [{ type: 'text', text: '要删哪条？给 match（id 或关键词）' }] };
        const before = recs.length;
        raw.records = recs.filter((r) => !((String(r.id) === match || String(r.text || '').includes(match)) && (r.region === 'lessons' || (Array.isArray(r.tags) && r.tags.includes('教训')))));
        const n = before - raw.records.length;
        if (n) fs.writeFileSync(cardPath, JSON.stringify(raw, null, 2), 'utf8');
        return { content: [{ type: 'text', text: n ? '已删除 ' + n + ' 条教训' : '没找到匹配的教训' }] };
      }
      const list = recs.filter((r) => r.region === 'lessons' || (Array.isArray(r.tags) && r.tags.includes('教训')));
      const lines = list.slice(0, 15).map((r) => '- ' + String(r.text || '').slice(0, 50) + (r.fix ? '  → 下次：' + String(r.fix).slice(0, 30) : ''));
      return { content: [{ type: 'text', text: '教训 ' + list.length + ' 条:\n' + (lines.join('\n') || '（空）') }] };
    } catch (error) { return { content: [{ type: 'text', text: '教训操作失败：' + (error?.message ?? error) }], isError: true }; }
  }
);

server.tool(
  'qq_autobio',
  '查看自传体里程碑（第一次/初识这类）：list 列出。',
  { action: z.enum(['list']).optional().default('list') },
  async () => {
    try {
      const fs = await import('node:fs'); const pathMod = await import('node:path');
      const base = process.env.USERPROFILE || process.env.HOME || '.';
      let cardPath = process.env.SURFCORE_CARD;
      if (!cardPath) { const dir = pathMod.join(base, '.dsh', 'surfcore', 'characters'); let ch = ''; try { ch = fs.readdirSync(dir).filter((d) => d.startsWith('char-'))[0] || ''; } catch {} if (ch) cardPath = pathMod.join(dir, ch, 'memory', 'memory-card.json'); }
      if (!cardPath) return { content: [{ type: 'text', text: '找不到记忆卡' }] };
      const raw = JSON.parse(fs.readFileSync(cardPath, 'utf8'));
      const list = (raw.records || []).filter((r) => r.region === 'autobio' || (Array.isArray(r.tags) && r.tags.includes('里程碑')));
      const lines = list.slice(0, 15).map((r) => '- ' + String(r.milestone || r.text || '').slice(0, 60));
      return { content: [{ type: 'text', text: '里程碑 ' + list.length + ' 条:\n' + (lines.join('\n') || '（空）') }] };
    } catch (error) { return { content: [{ type: 'text', text: '自传体查询失败：' + (error?.message ?? error) }], isError: true }; }
  }
);

server.tool(
  'qq_metamemory',
  '元记忆：stats 看置信度统计；verify 确认某条；refute 否证某条（否证的不再进注入）。',
  { action: z.enum(['stats', 'verify', 'refute']).optional().default('stats'), match: z.string().optional() },
  async ({ action, match }) => {
    try {
      const fs = await import('node:fs'); const pathMod = await import('node:path');
      const base = process.env.USERPROFILE || process.env.HOME || '.';
      let cardPath = process.env.SURFCORE_CARD;
      if (!cardPath) { const dir = pathMod.join(base, '.dsh', 'surfcore', 'characters'); let ch = ''; try { ch = fs.readdirSync(dir).filter((d) => d.startsWith('char-'))[0] || ''; } catch {} if (ch) cardPath = pathMod.join(dir, ch, 'memory', 'memory-card.json'); }
      if (!cardPath) return { content: [{ type: 'text', text: '找不到记忆卡' }] };
      const raw = JSON.parse(fs.readFileSync(cardPath, 'utf8'));
      const mod = await import(new URL('../memory-core/metamemory.js', import.meta.url).href);
      if (action === 'stats') return { content: [{ type: 'text', text: JSON.stringify(mod.epistemicStats(raw.records || [])) }] };
      if (!match) return { content: [{ type: 'text', text: '要给 match（id 或关键词）' }] };
      const n = action === 'verify' ? mod.markVerified(raw.records || [], match, { now: Date.now() }) : mod.markRefuted(raw.records || [], match, Date.now());
      if (!n) return { content: [{ type: 'text', text: '没找到匹配的记忆：' + match }] };
      fs.writeFileSync(cardPath, JSON.stringify(raw, null, 2), 'utf8');
      return { content: [{ type: 'text', text: '已' + (action === 'verify' ? '确认' : '否证') + ' ' + n + ' 条' }] };
    } catch (error) { return { content: [{ type: 'text', text: '元记忆操作失败：' + (error?.message ?? error) }], isError: true }; }
  }
);

// 2026-12-18：前瞻记忆（提醒/承诺）：查看 / 完成 / 推迟 / 恢复。
server.tool(
  'qq_prospective',
  '前瞻记忆（提醒/承诺）：list 查看；done 完成；snooze 推迟；reopen 恢复 pending。用 match 传 id 或关键词。',
  {
    action: z.enum(['list', 'done', 'snooze', 'reopen']).optional().default('list'),
    match: z.string().optional().describe('id 或文本关键词'),
  },
  async ({ action, match }) => {
    try {
      const fs = await import('node:fs');
      const pathMod = await import('node:path');
      const base = process.env.USERPROFILE || process.env.HOME || '.';
      let cardPath = process.env.SURFCORE_CARD;
      if (!cardPath) {
        const dir = pathMod.join(base, '.dsh', 'surfcore', 'characters');
        let charDir = '';
        try { charDir = fs.readdirSync(dir).filter((d) => d.startsWith('char-'))[0] || ''; } catch {}
        if (charDir) cardPath = pathMod.join(dir, charDir, 'memory', 'memory-card.json');
      }
      if (!cardPath) return { content: [{ type: 'text', text: '找不到记忆卡（可用环境变量 SURFCORE_CARD 指定）' }] };
      const raw = JSON.parse(fs.readFileSync(cardPath, 'utf8'));
      const recs = raw.records || [];
      if (action === 'list') {
        // 只列真正的待办：有 status=pending，或打过「前瞻候选」标签；老的裸承诺不算（避免 69 条噪音）
        const ps = recs.filter((r) => r.kind === 'promise' && r.status === 'pending' || (r.kind === 'promise' && Array.isArray(r.tags) && r.tags.includes('前瞻候选') && (!r.status || r.status === 'pending')));
        const lines = ps.slice(0, 15).map((r) => '- ' + (r.status || 'pending') + '  ' + String(r.text || '').slice(0, 40));
        return { content: [{ type: 'text', text: '待办/承诺 ' + ps.length + ' 条:\n' + (lines.join('\n') || '（空）') }] };
      }
      if (!match) return { content: [{ type: 'text', text: '要标记哪条？用 match 传 id 或关键词' }] };
      const { setProspectiveStatus } = await import(new URL('../memory-core/prospective.js', import.meta.url).href);
      const st = action === 'done' ? 'done' : action === 'snooze' ? 'snoozed' : 'pending';
      const n = setProspectiveStatus(recs, match, st);
      if (!n) return { content: [{ type: 'text', text: '没找到匹配的承诺：' + match }] };
      fs.writeFileSync(cardPath, JSON.stringify(raw, null, 2), 'utf8');
      return { content: [{ type: 'text', text: '已把 ' + n + ' 条前瞻承诺设为 ' + st }] };
    } catch (error) {
      return { content: [{ type: 'text', text: '前瞻操作失败：' + (error?.message ?? error) }], isError: true };
    }
  }
);

server.tool(
  'qq_list_groups',
  '列出机器人所在的全部 QQ 群（只读）：群号、群名。',
  {},
  async () => {
    // 旧只读工具没有 agent token：只允许在封闭 agent（管理员私聊）里使用。
    // 判定失败一律拒绝（fail-closed），不依赖「看到某个模式才拒绝」的黑名单写法。
    try {
      if (!(await legacyReadToolAllowed())) {
        return { content: [{ type: 'text', text: '旧只读工具仅在封闭 agent（管理员私聊）模式可用；其它模式请使用带会话令牌的 v2 读工具' }], isError: true };
      }
    } catch (error) {
      return { content: [{ type: 'text', text: `无法确认当前模式，拒绝执行：${error?.message ?? error}` }], isError: true };
    }
    try {
      const a = getAccess();
      const data = await onebot('get_group_list');
      const list = (Array.isArray(data) ? data : (data?.data ?? []))
          .filter((g) => isAllowed(a.allowGroups, a.denyGroups, g.group_id, a.allowAllWhenEmpty))
          .map((g) => ({ group_id: g.group_id, group_name: g.group_name }));
      return { content: [{ type: 'text', text: serializeModelData(list) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `查询失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'qq_get_group_members',
  '列出指定群的成员列表（只读）：QQ 号、昵称、群名片。',
  { groupId: z.union([z.number(), z.string()]).describe('群号') },
  async ({ groupId }) => {
    const g = String(groupId);
    try {
      if (!(await legacyReadToolAllowed())) {
        return { content: [{ type: 'text', text: '旧只读工具仅在封闭 agent（管理员私聊）模式可用；其它模式请使用带会话令牌的 v2 读工具' }], isError: true };
      }
    } catch (error) {
      return { content: [{ type: 'text', text: `无法确认当前模式，拒绝读取：${error?.message ?? error}` }], isError: true };
    }
    const a = getAccess();
    if (!isAllowed(a.allowGroups, a.denyGroups, g, a.allowAllWhenEmpty)) {
      return { content: [{ type: 'text', text: `拒绝：群 ${g} 不在只读白名单中` }], isError: true };
    }
    try {
      const data = await onebot('get_group_member_list', { group_id: Number(g) });
      const list = (Array.isArray(data) ? data : (data?.data ?? [])).map((m) => ({ user_id: m.user_id, nickname: m.nickname, card: m.card }));
      return { content: [{ type: 'text', text: serializeModelData(list) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `查询失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'qq_get_group_history',
  '获取指定群的最近消息历史（只读）。messageSeq 可选：从该消息序号往前取。注意：是否可用取决于 SnowLuma 是否实现 get_group_msg_history。',
  { groupId: z.union([z.number(), z.string()]).describe('群号'), messageSeq: z.number().optional().describe('起始消息序号（可选）') },
  async ({ groupId, messageSeq }) => {
    const g = String(groupId);
    try {
      if (!(await legacyReadToolAllowed())) {
        return { content: [{ type: 'text', text: '旧只读工具仅在封闭 agent（管理员私聊）模式可用；其它模式请使用带会话令牌的 v2 读工具' }], isError: true };
      }
    } catch (error) {
      return { content: [{ type: 'text', text: `无法确认当前模式，拒绝读取：${error?.message ?? error}` }], isError: true };
    }
    const a = getAccess();
    if (!isAllowed(a.allowGroups, a.denyGroups, g, a.allowAllWhenEmpty)) {
      return { content: [{ type: 'text', text: `拒绝：群 ${g} 不在只读白名单中` }], isError: true };
    }
    try {
      const params = { group_id: Number(g) };
      if (messageSeq !== undefined) params.message_seq = messageSeq;
      const data = await onebot('get_group_msg_history', params);
      return { content: [{ type: 'text', text: serializeModelData(data) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `查询失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'qq_send_group_message',
  '向指定 QQ 群发送一条纯文本消息；如需引用某条消息，可传 replyToMessageId（非零整数，可为负数），可先用 qq_get_recent_messages / qq_get_message_detail 查询。二代模式（reserved2）下这是可用的发送工具之一，但优先使用 qq_send_message；reserved2 下调用时必须携带会话令牌 token，否则会被拒绝。不要在发送后输出“已发送”类汇报。目标群必须命中系统白名单（config.json 的 allow.groups），否则拒绝。',
  {
    groupId: z.union([z.number(), z.string()]).describe('群号（必须在白名单内）'),
    message: z.string().describe('消息文本，纯文本，不要用 Markdown 或 CQ 码'),
    replyToMessageId: z.union([z.number(), z.string()]).optional().describe('要引用/回复的消息 id（非零整数，可为负数，可选）'),
    token: z.string().optional().describe('二代会话令牌（reserved2 模式下必填；closed-agent 模式不需要）')
  },
  async ({ groupId, message, replyToMessageId, token }) => {
    try {
      const cleanMessage = unquoteJsonString(message);
      const data = await agentApi('/api/send/group', {
        method: 'POST',
        // token 既放 body（兼容旧调用）又放 header：桥接的「agent 流量」判定基于 header，
        // 只带 body 会让这条请求在桥接眼里像控制台请求，绕过 agent 专用的闸门与审计。
        ...(token ? { headers: { 'x-agent-token': token } } : {}),
        body: JSON.stringify({ groupId: String(groupId), message: cleanMessage, replyToMessageId, token: token || undefined })
      });
      return { content: [{ type: 'text', text: serializeModelData(data) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `发送失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'qq_reply',
  '在指定 QQ 群里引用/回复某条消息，并发送一条文本。适合群消息很多、需要明确“我回的是哪条”时使用；replyToMessageId 是被引用消息的 id（非零整数，QQ 消息 id 可能为负数），可先用 qq_get_recent_messages / qq_get_unread_messages / qq_get_message_detail 查到具体消息内容和 id。发送前桥接会校验该 id 存在且属于当前会话。二代模式下这是你正常可用的引用工具，但不要每条都引用。只有以下情况才需要引用：① 你这条消息指向的人或消息并非最新一条别人的消息（也就是你在回更早的某条）；② 你连续几句话里不同消息指代的是不同的消息或不同的人。其他情况（上下文唯一、刚在接同一条最新消息）不要引用，别让对方猜，也别为了用工具而用。reserved2 下调用时必须携带会话令牌 token。目标群必须命中系统白名单（config.json 的 allow.groups），否则拒绝。',
  {
    groupId: z.union([z.number(), z.string()]).describe('群号（必须在白名单内）'),
    replyToMessageId: z.union([z.number(), z.string()]).describe('被引用/回复的消息 id（非零整数，可为负数）'),
    message: z.string().describe('要发送的文本，纯文本，不要用 Markdown 或 CQ 码'),
    token: z.string().optional().describe('二代会话令牌（reserved2 模式下必填；closed-agent 模式不需要）')
  },
  async ({ groupId, replyToMessageId, message, token }) => {
    try {
      const cleanMessage = unquoteJsonString(message);
      const data = await agentApi('/api/send/reply', {
        method: 'POST',
        ...(token ? { headers: { 'x-agent-token': token } } : {}),
        body: JSON.stringify({ groupId: String(groupId), replyToMessageId, message: cleanMessage, token: token || undefined })
      });
      return { content: [{ type: 'text', text: serializeModelData(data) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `发送失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'qq_send_private_message',
  '向指定 QQ 好友发送一条私聊消息。若提供 replyToMessageId，会以 QQ 引用/回复形式发出（引用条 + 文本）。replyToMessageId 必须是非零整数消息 id（QQ 消息 id 可能为负数），可先用 qq_get_message_detail 查询。二代模式（reserved2）下这是可用的发送工具之一，但优先使用 qq_send_message；调用时必须携带会话令牌 token，否则会被拒绝。不要在发送后输出“已发送”类汇报。目标 QQ 必须命中系统白名单（config.json 的 allow.private），否则拒绝。',
  {
    userId: z.union([z.number(), z.string()]).describe('好友 QQ 号（必须在白名单内）'),
    message: z.string().describe('消息文本，纯文本，不要用 Markdown 或 CQ 码'),
    replyToMessageId: z.union([z.number(), z.string()]).optional().describe('要引用/回复的消息 id（非零整数，可为负数，可选）'),
    token: z.string().optional().describe('二代会话令牌（reserved2 模式下必填；closed-agent 模式不需要）')
  },
  async ({ userId, message, replyToMessageId, token }) => {
    try {
      const cleanMessage = unquoteJsonString(message);
      const data = await agentApi('/api/send/private', {
        method: 'POST',
        ...(token ? { headers: { 'x-agent-token': token } } : {}),
        body: JSON.stringify({ userId: String(userId), message: cleanMessage, replyToMessageId, token: token || undefined })
      });
      return { content: [{ type: 'text', text: serializeModelData(data) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `发送失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

// ── 二代仿真模式（reserved2）工具 ─────────────────────────────────────────
server.tool(
  'qq_get_prompt',
  '查看当前二代仿真模式的提示词/角色/推荐值/可用工具/当前唤醒配置（只读）。',
  {
    key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
    token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
    mode: z.enum(['tone', 'full']).optional().describe('默认群聊 tone（只语气/场景/日常），私聊 full；需要完整核心时显式传 full'),
    sections: z.array(z.enum(['role', 'wake', 'memory', 'stickers', 'slang', 'closure', 'voices'])).optional().describe('默认 role/wake/memory；需要表情/黑话/收尾/语音库时显式加'),
  },
  async ({ key, token, mode, sections }) => {
    try {
      const q = new URLSearchParams({ key });
      if (mode) q.set('mode', mode);
      if (Array.isArray(sections) && sections.length) q.set('sections', sections.join(','));
      const data = await agentApi(`/api/socialV2/prompt?${q}`, { headers: { 'x-agent-token': token } });
      return { content: [{ type: 'text', text: serializeModelData(data) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `获取提示词失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'qq_get_context_snapshot',
  '一次读取会话上下文：未读 + 最近 + 会话状态 + 活跃成员。默认只返回最近少量摘要，带 truncated/refs；需要精确正文再用 qq_get_message_detail。避免连续调用 unread/recent/social/activeMembers。',
  {
    key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
    token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
    include: z.array(z.enum(['unread', 'recent', 'social', 'activeMembers'])).optional().describe('默认四类都取；只取需要的可减少结果'),
    unreadLimit: z.number().int().min(1).max(100).optional().describe('未读最多返回条数，默认 12'),
    recentLimit: z.number().int().min(1).max(100).optional().describe('最近消息最多返回条数，默认 10'),
    afterSeq: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional().describe('只取本地 seq 大于该水位的未读；用于补读'),
    textChars: z.number().int().min(40).max(2000).optional().describe('每条正文最多字符，默认 200'),
  },
  async ({ key, token, include, unreadLimit, recentLimit, afterSeq, textChars }) => {
    try {
      const q = new URLSearchParams({ key });
      if (Array.isArray(include) && include.length) q.set('include', include.join(','));
      if (unreadLimit) q.set('unreadLimit', String(unreadLimit));
      if (recentLimit) q.set('recentLimit', String(recentLimit));
      if (afterSeq) q.set('afterSeq', String(afterSeq));
      if (textChars) q.set('textChars', String(textChars));
      const data = await agentApi('/api/socialV2/snapshot?' + q.toString(), { headers: { 'x-agent-token': token } });
      return { content: [{ type: 'text', text: serializeModelData(data) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: '获取上下文快照失败：' + String(error?.message ?? error) }], isError: true };
    }
  }
);
server.tool(
  'qq_read',
  '一次读全当前会话（2026-11-04 复合工具）：等于 qq_get_context_snapshot 的常用形态，一次调用就能拿到未读 + 最近 + 社交状态 + 活跃成员。**优先用它**，不要连着调 unread + recent + social + activeMembers —— 每多调一次就多付一遍整段上下文。部分未读被截断（partial=true）时，用 afterSeq=返回里的 readThroughSeq 继续补读。',
  {
    key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
    token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
    afterSeq: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional().describe('只取本地 seq 大于该水位的未读；补读时传上一条返回的 readThroughSeq'),
  },
  async ({ key, token, afterSeq }) => {
    try {
      const q = new URLSearchParams({ key });
      if (afterSeq !== undefined) q.set('afterSeq', String(afterSeq));
      const data = await agentApi('/api/socialV2/snapshot?' + q.toString(), { headers: { 'x-agent-token': token } });
      return { content: [{ type: 'text', text: serializeModelData(data) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: '读取失败：' + String(error?.message ?? error) }], isError: true };
    }
  }
);

server.tool(
  'qq_reply_and_finish',
  '一次做完「回话 + 收尾」（2026-11-04 复合工具）：发完消息顺手把这段对话收掉，省掉单独调 qq_close_conversation 的那一步（少一步就少付一遍上下文）。适合：你回完这句就该结束的情况（对方说完收尾语、话题闭环、道别）。还在聊、要等对方补充时不要用它，改用 qq_send_message。对方明确在提问/求助时先用 qq_send_message 回完，桥接也会拒绝这种收尾。',
  {
    key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
    token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
    messages: z.union([z.array(z.string()).min(1), z.string()]).describe('要发送的内容：字符串=一条，数组=多条（一次最多 8 条）'),
    summary: z.string().max(200).optional().describe('这次收在哪（一句话，给下次的自己看）'),
    nextOpening: z.string().max(120).optional().describe('下次可以怎么自然接（一句话，可选）'),
    throughSeq: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional().describe('已读水位，用已查看结果里的 readThroughSeq')
  },
  async ({ key, token, messages, summary, nextOpening, throughSeq }) => {
    try {
      let finalMessages = messages;
      if (typeof finalMessages === 'string') {
        const trimmed = finalMessages.trim();
        if (trimmed.startsWith('[')) {
          try {
            const parsed = JSON.parse(trimmed);
            if (Array.isArray(parsed)) finalMessages = parsed.map(String);
          } catch {}
        }
      }
      const isBurst = Array.isArray(finalMessages);
      const sent = await agentApi(isBurst ? '/api/socialV2/send-burst' : '/api/socialV2/send-message', {
        method: 'POST',
        body: JSON.stringify(isBurst ? { key, messages: finalMessages } : { key, message: String(finalMessages) }),
        headers: { 'x-agent-token': token },
        timeoutMs: 300000
      });
      let closed = null;
      let closeError = '';
      try {
        closed = await agentApi('/api/socialV2/close', {
          method: 'POST',
          body: JSON.stringify({ key, throughSeq, summary, nextOpening }),
          headers: { 'x-agent-token': token }
        });
      } catch (error) {
        // 发都发出去了，收尾失败不能把整次调用判成失败（否则模型会以为没发出去而重发）。
        closeError = String(error?.message ?? error);
      }
      return { content: [{ type: 'text', text: serializeModelData({ sent, closed, closeError: closeError || undefined }) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `发送失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'qq_get_unread_messages',
  '查看未读消息，不自动标记已读。大量积压或快照 partial=true 时，用 afterSeq=readThroughSeq 从水位后按时间顺序补读；从最早未读开始传 0。',
  {
    key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
    token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
    limit: z.number().optional().describe('最多返回条数，默认 30，最大 100'),
    afterSeq: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional().describe('读取本地 seq 大于此水位的最早一页；省略则沿用返回最新一页的旧行为')
  },
  async ({ key, token, limit, afterSeq }) => {
    try {
      const data = await agentApi(`/api/socialV2/unread?key=${encodeURIComponent(key)}&limit=${limit ?? 30}${afterSeq === undefined ? '' : `&afterSeq=${afterSeq}`}`, { headers: { 'x-agent-token': token } });
      return { content: [{ type: 'text', text: serializeModelData(data) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `获取未读消息失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'qq_get_recent_messages',
  '查看指定会话的最近消息（只读），支持 offset 扩大范围。',
  {
    key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
    token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
    limit: z.number().optional().describe('最多返回条数，默认 20，最大 100'),
    offset: z.number().optional().describe('跳过最近 N 条，用于向前翻看更早消息，默认 0')
  },
  async ({ key, token, limit, offset }) => {
    try {
      const data = await agentApi(`/api/socialV2/recent?key=${encodeURIComponent(key)}&limit=${limit ?? 20}&offset=${offset ?? 0}`, { headers: { 'x-agent-token': token } });
      return { content: [{ type: 'text', text: serializeModelData(data) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `获取最近消息失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'qq_social_state',
  '查看指定会话的二代仿真状态：WakeConfig、未读数、上次唤醒原因、上次发言时间等（只读）。',
  { key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'), token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）') },
  async ({ key, token }) => {
    try {
      const data = await agentApi(`/api/socialV2/state?key=${encodeURIComponent(key)}`, { headers: { 'x-agent-token': token } });
      return { content: [{ type: 'text', text: serializeModelData(data) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `获取状态失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'qq_mark_read',
  '将指定会话已查看的未读消息标记为已读。throughSeq 使用最近读取结果的 readThroughSeq，避免清除读取后才到达的新消息；省略 throughSeq 会按旧行为清空当前全部未读，因此推荐始终带上水位。注意：每次设置潜水/下一次唤醒前，桥接要求先用 qq_wait_for_messages(timeoutMs=300000) 完成一次沉睡前观察：5 分钟内没人说话可 mark_read 收尾沉睡；期间有人发新消息则先查看 newMessages，判断不需要你参与也可直接 mark_read 收尾；若你参与了回复，则下次想睡需重新等待观察窗口。',
  {
    key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
    token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
    throughSeq: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional().describe('本次确认已读的消息水位，使用已查看结果中的 readThroughSeq；不会清除更晚到达的消息')
  },
  async ({ key, token, throughSeq }) => {
    try {
      const data = await agentApi('/api/socialV2/mark-read', { method: 'POST', body: JSON.stringify({ key, throughSeq }), headers: { 'x-agent-token': token } });
      return { content: [{ type: 'text', text: serializeModelData(data) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `标记已读失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'qq_close_conversation',
  '自然结束当前这段对话：不再发消息，只记下这次收在哪、下次可以怎么接。结束后仍保持唤醒（被 @/叫到/私聊/开新话题会照常醒），不是潜水，不需要沉睡前观察。适合：双方都已收尾、没有新内容、或你不想硬接一句。对方明确在提问/求助时不要用它逃避，先用 qq_send_message 回完；桥接也会直接拒绝。和 qq_mark_read 的区别：mark_read 只是划走消息，close 会留下结束点，让下次接得自然。不要每轮都收尾。',
  {
    key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
    token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
    throughSeq: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional().describe('可同时确认已读水位：使用已查看结果中的 readThroughSeq；不传则只确认已经展示给你的那部分'),
    reason: z.enum(['natural', 'topic-done', 'explicit-end', 'busy', 'tired', 'other']).optional().describe('收尾原因：natural=自然收尾 / topic-done=话题聊完 / explicit-end=对方道别 / busy=各自去忙 / tired=聊累了 / other=其它'),
    summary: z.string().max(200).optional().describe('这次收在哪（一句话，给下次的自己看）'),
    nextOpening: z.string().max(120).optional().describe('下次可以怎么自然接（一句话，可选）')
  },
  async ({ key, token, throughSeq, reason, summary, nextOpening }) => {
    try {
      const data = await agentApi('/api/socialV2/close', {
        method: 'POST',
        body: JSON.stringify({ key, throughSeq, reason, summary, nextOpening }),
        headers: { 'x-agent-token': token }
      });
      return { content: [{ type: 'text', text: serializeModelData(data) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `收尾失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'qq_set_wake_config',
  '设置指定会话的二代唤醒配置：mode/无限期或有限时间/提前唤醒条件（@、名字、关键词、提问、拍一拍、概率、anyMessage、指定成员）。triggers.speakerIds 是可选的“指定群友发言唤醒”：填一个或多个群友 QQ 号后，只要其中任意一位在群里发言就会唤醒你；不设置则不启用。适合在等某个人回复、或某人反应慢怕错过时使用。triggers.poke 开启后，群里有人拍一拍（包括拍你或拍别人）会唤醒你。注意：每次设置潜水/下一次唤醒前需先用 qq_wait_for_messages(timeoutMs=300000) 完成一次沉睡前观察：5 分钟内没人说话可设置并沉睡；期间有人发新消息则先查看 newMessages，判断不需要你参与可直接设置并沉睡；若你参与了回复，则下次想睡需重新等待观察窗口。',
  {
    key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
    token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
    throughSeq: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional().describe('可同时确认已读：使用已查看结果中的 readThroughSeq，省去额外 qq_mark_read；不传则只设置唤醒配置。若 markRead 工具被关闭，该水位会被忽略，本工具只设置唤醒配置'),
    config: z.object({
      mode: z.enum(['diving', 'active']).optional().describe('diving=潜水，active=活跃（anyMessage 开启）'),
      infinite: z.boolean().optional().describe('true=无限期，只有条件命中才唤醒；false=有限时间'),
      sleepMs: z.number().optional().describe('有限潜水毫秒数（从当前时间起算）'),
      sleepUntil: z.string().optional().describe('有限潜水截止时间 ISO 字符串，优先级高于 sleepMs'),
      triggers: z.object({
        atMention: z.boolean().optional().describe('被 @ 或引用自己时唤醒'),
        nameMention: z.boolean().optional().describe('被叫名字/昵称时唤醒'),
        speakerIds: z.array(z.union([z.number(), z.string()])).max(20).optional().describe('指定群友 QQ 号数组：这些群友中任意一位发言时唤醒（可选，最多 20 个，不设置则不启用；私聊不适用，设置会被桥接清除；可从 qq_get_active_members / qq_get_group_members / qq_get_message_detail 的 userId/user_id 获取）'),
        keywords: z.array(z.string()).optional().describe('出现任意关键词时唤醒'),
        question: z.boolean().optional().describe('被直接提问/点名挑战时唤醒'),
        poke: z.boolean().optional().describe('有人拍一拍时唤醒（群聊包括拍你和拍别人，私聊为对方拍你）'),
        anyMessage: z.boolean().optional().describe('任意新消息都唤醒（活跃模式）'),
        probability: z.number().optional().describe('普通消息按该概率随机唤醒（0~1）')
      }).optional(),
      batchWindowMs: z.number().optional().describe('多条消息合并唤醒窗口（毫秒，>=1000）')
    }).describe('要设置的唤醒配置，缺省字段保留原值')
  },
  async ({ key, token, config, throughSeq }) => {
    try {
      const data = await agentApi('/api/socialV2/wake-config', { method: 'POST', body: JSON.stringify({ key, config, throughSeq }), headers: { 'x-agent-token': token } });
      return { content: [{ type: 'text', text: serializeModelData(data) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `设置唤醒配置失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'qq_send_burst',
  '在指定 QQ 群分多条发送消息（二代仿真模式专用），桥接会按真人化随机间隔发送。暂不支持引用，需要引用请用 qq_reply。注意：数组里的每个字符串就是一条 QQ 消息，字符串内部不要用空格分隔中文短句，需要多条请用数组元素；每条消息要读起来完整，不要把同一句话拆到两条里。一次最多 8 条（桥接硬拦）；内容太长先总结/挑重点，不要拆成 10 条刷屏。',
  {
    groupId: z.union([z.number(), z.string()]).describe('群号（必须在白名单内）'),
    token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
    messages: z.union([z.array(z.string()).min(1), z.string()]).describe('要发送的消息数组，每条为纯文本；也兼容传入 JSON 数组字符串')
  },
  async ({ groupId, token, messages }) => {
    try {
      const key = `group:${groupId}`;
      let finalMessages = messages;
      if (typeof finalMessages === 'string') {
        const trimmed = finalMessages.trim();
        // 兼容模型把数组序列化成 JSON 字符串传入的情况，例如 "[...]"。
        if (trimmed.startsWith('[')) {
          try {
            const parsed = JSON.parse(trimmed);
            if (Array.isArray(parsed)) finalMessages = parsed.map(String);
          } catch {}
        } else if (trimmed.startsWith('"')) {
          // 兼容模型把单条消息序列化成 JSON 字符串的情况，例如 "\"你好\"" → "你好"。
          try {
            const parsed = JSON.parse(trimmed);
            if (typeof parsed === 'string') finalMessages = parsed;
            else if (Array.isArray(parsed)) finalMessages = parsed.map(String);
          } catch {}
        }
      }
      const data = await agentApi('/api/socialV2/send-burst', {
        method: 'POST',
        body: JSON.stringify({ key, messages: finalMessages }),
        headers: { 'x-agent-token': token },
        timeoutMs: 300000
      });
      return { content: [{ type: 'text', text: serializeModelData(data) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `分条发送失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'qq_send_message',
  '统一发送工具：可发一条或多条，可引用某条消息，可自定义/按字数计算条间时间差。二代仿真模式专用。注意：字符串=一条消息，数组=多条消息；每个字符串内部不要用空格分隔中文短句，需要多条请用数组元素；每条消息要读起来完整，不要把同一句话拆到两条里。一次最多 8 条（数组按条数算，桥接硬拦）；内容太长先总结/挑重点，不要拆成 10 条刷屏。只有以下情况才需要传 replyToMessageId 引用：① 你这条消息指向的人或消息并非最新一条别人的消息（也就是你在回更早的某条）；② 你连续几句话里不同消息指代的是不同的消息或不同的人。其他情况（上下文唯一、刚在接同一条最新消息）不要引用，别让对方猜，也别为了用工具而用。',
  {
    key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
    token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
    messages: z.union([z.string(), z.array(z.string()).min(1)]).describe('要发送的内容：字符串=一条；数组=分多条'),
    replyToMessageId: z.union([z.number(), z.string()]).optional().describe('要引用/回复的消息 id（非零整数，可为负数，可选）'),
    atUserId: z.union([z.number(), z.string()]).optional().describe('要 @ 的群成员 QQ 号（群聊中用于点名某个人；与引用二选一即可，不要滥用）'),
    gapMode: z.enum(['auto', 'fixed', 'byLength']).optional().describe('auto=桥接随机；fixed=固定间隔；byLength=按字数计算'),
    gapMs: z.number().optional().describe('fixed 模式下的统一间隔（毫秒）'),
    gaps: z.array(z.number()).optional().describe('fixed 模式下逐条间隔（长度=条数-1）')
  },
  async ({ key, token, messages, replyToMessageId, atUserId, gapMode, gapMs, gaps }) => {
    try {
      let finalMessages = messages;
      if (typeof finalMessages === 'string') {
        const trimmed = finalMessages.trim();
        // 兼容模型把数组序列化成 JSON 字符串传入的情况，例如 "[...]"。
        if (trimmed.startsWith('[')) {
          try {
            const parsed = JSON.parse(trimmed);
            if (Array.isArray(parsed)) finalMessages = parsed.map(String);
          } catch {}
        } else if (trimmed.startsWith('"')) {
          // 兼容模型把单条消息序列化成 JSON 字符串的情况，例如 "\"你好\"" → "你好"。
          try {
            const parsed = JSON.parse(trimmed);
            if (typeof parsed === 'string') finalMessages = parsed;
            else if (Array.isArray(parsed)) finalMessages = parsed.map(String);
          } catch {}
        }
      }
      const data = await agentApi('/api/socialV2/send-message', {
        method: 'POST',
        body: JSON.stringify({ key, messages: finalMessages, replyToMessageId, atUserId: atUserId ?? null, gapMode, gapMs, gaps }),
        headers: { 'x-agent-token': token },
        timeoutMs: 300000
      });
      return { content: [{ type: 'text', text: serializeModelData(data) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `发送失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

if (cfg.socialV2?.tools?.sendPoke !== false) {
  server.tool(
    'qq_send_poke',
    '发送 QQ 拍一拍（群聊/私聊）。适合用“戳一下”代替一句废话、提醒对方、自然回应别人的拍一拍，或偶尔主动戳一下正在聊的人/熟人——这样更拟真；但别频繁，真人不会一直戳人。群聊必须传 targetUserId（要拍的群友 QQ 号，可从 qq_get_active_members / qq_get_message_detail 的 userId 获取）；私聊可不传 targetUserId（默认拍当前私聊对象）。reserved2 下必须携带会话令牌 token，发送会受桥接白名单与发送频率限制。',
    {
      key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
      token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
      targetUserId: z.union([z.number(), z.string()]).optional().describe('要拍的群友 QQ 号（群聊必填；私聊可选）')
    },
    async ({ key, token, targetUserId }) => {
      try {
        const data = await agentApi('/api/socialV2/send-poke', {
          method: 'POST',
          body: JSON.stringify({ key, targetUserId: targetUserId != null ? String(targetUserId) : '' }),
          headers: { 'x-agent-token': token },
          timeoutMs: 60000
        });
        return { content: [{ type: 'text', text: serializeModelData(data) }] };
      } catch (error) {
        return { content: [{ type: 'text', text: `拍一拍失败：${error?.message ?? error}` }], isError: true };
      }
    }
  );
}

server.tool(
  'qq_wait_for_messages',
  '等待分两种用途。首答前已读消息、只想确认有没有补充：用 purpose="reply"，按最后来信时间补足 quietMs 静默，已安静足够就立即返回；读取/思考时新到的消息（含本轮开始后、调用前到的）也会返回，新消息重算静默。timeoutMs 是最长预算，不要求等满；预算到但 quiet=false 不代表对方已说完。此用途绝不代替沉睡前观察。等对方继续说、等回复或睡前观察：用默认 purpose="messages"；已有本轮没看过的消息会立即返回，没有才等新消息，收到后才按 quietMs 等静默，没有新消息会等到 timeoutMs，单传 quietMs 不会缩短总等待。静默下限由后台配置，默认 10000ms。直接看 newMessages、unreadCount 和 readThroughSeq，返回消息无需重复查询；仍有未展示未读才补读。决定潜水/收尾时才用默认用途加 timeoutMs=300000 完成沉睡前观察，不能把 5 分钟观察放在首答之前；短等待不能代替。全程无人说话返回 preSleepWaitSatisfied=true；观察期间来了新消息返回 preSleepWaitObserved=true，读后不需参与可收尾，参与回复则下次收尾重新观察。preSleepWaitRemainingMs 仅供准备收尾时参考。积压消息按配置有界交付（默认最多 20 条/4000 字）；超出部分用 foldedCount/foldedPreview 标记，不要要求一次性倒出全部历史。',
  {
    key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
    token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
    purpose: z.enum(['messages', 'reply']).optional().describe('默认 messages：等新消息/回复/睡前观察；reply：回复前短静默，计入最后来信后已过去的时间，绝不授予睡前观察资格'),
    timeoutMs: z.number().optional().describe('等待预算毫秒数，默认 30000、最大 600000；reply 达到静默即返回，不必等满；沉睡前观察用 messages 并传 300000'),
    minNewMessages: z.number().optional().describe('仅 messages 用途：至少等到多少条新消息才进入静默窗口，默认 1；reply 用途会忽略它'),
    quietMs: z.number().optional().describe('静默窗口毫秒数，建议 10000~12000；reply 从最后来信开始计时，messages 只在等到新消息后计时；后台默认至少 10000')
  },
  async ({ key, token, purpose, timeoutMs, minNewMessages, quietMs }) => {
    try {
      // 必须走长轮询通道：全局 fetch（undici）有 300s headersTimeout，
      // 而沉睡前观察的预算就是 300s（见 agentApiLongPoll 的说明）。
      const data = await agentApiLongPoll('/api/socialV2/wait', {
        method: 'POST',
        body: JSON.stringify({ key, purpose, timeoutMs, minNewMessages, quietMs }),
        headers: { 'x-agent-token': token },
        timeoutMs: Math.min(725000, (Number(timeoutMs) || 30000) + Math.max(Number(quietMs) || 0, 10000) + 20000)
      });
      return { content: [{ type: 'text', text: serializeModelData(data) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `等待失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'qq_report_feedback',
  '向控制台/管理端反馈 AI 遇到的问题、困惑或需要管理员介入的情况。',
  {
    key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
    token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
    level: z.enum(['info', 'warning', 'error']).optional().describe('反馈级别，默认 info'),
    message: z.string().describe('反馈内容')
  },
  async ({ key, token, level, message }) => {
    try {
      const data = await agentApi('/api/socialV2/feedback', {
        method: 'POST',
        body: JSON.stringify({ key, level, message }),
        headers: { 'x-agent-token': token }
      });
      return { content: [{ type: 'text', text: serializeModelData(data) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `反馈失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'qq_get_my_recent_messages',
  '查看自己最近发过的消息（只读），避免重复/保持人设。',
  {
    key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
    token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
    limit: z.number().optional().describe('最多返回条数，默认 10，最大 50')
  },
  async ({ key, token, limit }) => {
    try {
      const data = await agentApi(`/api/socialV2/my-recent?key=${encodeURIComponent(key)}&limit=${limit ?? 10}`, { headers: { 'x-agent-token': token } });
      return { content: [{ type: 'text', text: serializeModelData(data) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `获取自己消息失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'qq_get_message_detail',
  '按 message_id / 本地 seq 查看单条消息的发送者、引用信息与正文（只读）。注意：正文最多返回 200 字符，textTruncated=true 表示被截断，这里不是读取长消息全文的入口。',
  {
    key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
    token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
    messageId: z.union([z.number(), z.string()]).describe('要查看的消息 id（QQ 消息 id 可能为负数）')
  },
  async ({ key, token, messageId }) => {
    try {
      const data = await agentApi(`/api/socialV2/message-detail?key=${encodeURIComponent(key)}&messageId=${encodeURIComponent(String(messageId))}`, { headers: { 'x-agent-token': token } });
      return { content: [{ type: 'text', text: serializeModelData(data) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `获取消息详情失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'qq_get_active_members',
  '查看最近活跃成员列表（只读），帮助判断话题参与者。',
  {
    key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
    token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
    limit: z.number().optional().describe('最多返回人数，默认 10，最大 20')
  },
  async ({ key, token, limit }) => {
    try {
      const data = await agentApi(`/api/socialV2/active-members?key=${encodeURIComponent(key)}&limit=${limit ?? 10}`, { headers: { 'x-agent-token': token } });
      return { content: [{ type: 'text', text: serializeModelData(data) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `获取活跃成员失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'qq_memory_append',
  '记录一条轻量记忆：activeTopic=进行中的话题；pendingThought=你想说但还没说的话；memberImpression=对某位群友的印象。记忆会持久化，并在后续唤醒/qq_get_prompt 中自动出现。',
  {
    key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
    token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
    category: z.enum(['activeTopic', 'pendingThought', 'memberImpression']).describe('记忆类别'),
    content: z.string().describe('记忆内容，例如话题、想说的话、对某人的印象标签'),
    extra: z.object({
      target: z.string().optional().describe('memberImpression 时的群友名字/昵称'),
      participants: z.array(z.string()).optional().describe('activeTopic 的参与者列表'),
      pendingQuestion: z.string().optional().describe('activeTopic 里还没问出口的问题'),
      motivation: z.string().optional().describe('pendingThought 的动机，如 curiosity/sociability'),
      expiresAtMs: z.number().optional().describe('pendingThought 过期毫秒数，默认 2 小时')
    }).optional().describe('附加信息')
  },
  async ({ key, token, category, content, extra }) => {
    try {
      const data = await agentApi('/api/socialV2/memory-append', {
        method: 'POST',
        body: JSON.stringify({ key, category, content, extra: extra || {} }),
        headers: { 'x-agent-token': token }
      });
      return { content: [{ type: 'text', text: serializeModelData(data) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `记忆写入失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'qq_memory_query',
  '查看当前会话的轻量记忆：进行中的话题、你想说但还没说的话、对群友的印象（只读）。',
  {
    key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
    token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
    category: z.enum(['activeTopic', 'pendingThought', 'memberImpression']).optional().describe('可选：只看某一类记忆')
  },
  async ({ key, token, category }) => {
    try {
      const q = new URLSearchParams({ key });
      if (category) q.set('category', category);
      const data = await agentApi(`/api/socialV2/memory?${q.toString()}`, { headers: { 'x-agent-token': token } });
      return { content: [{ type: 'text', text: serializeModelData(data) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `记忆读取失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'qq_memory_search',
  '检索长期记忆存档（txt 书架，只读）：按关键词找过去几天的原文记录。记忆卡只有摘要，细节原文都在这里——不确定某件事时先搜一下再回答。',
  {
    query: z.string().optional().describe('关键词，空格分隔多个（命中任意一个就算）。用 book/chapter 时可以省略。'),
    days: z.number().optional().describe('只看最近 N 天（省略或 0 = 全部）'),
    limit: z.number().optional().describe('最多返回几条（默认 5，上限 20）'),
    book: z.string().optional().describe('书名（可只写一部分）：给出后列这本书的章节；配合 chapter 直接读某一章'),
    chapter: z.string().optional().describe('章节：序号（如 "12"）或标题里的词（如 "水门"）；配合 book 使用'),
    source: z.enum(['auto', 'qq', 'bili', 'slang', 'book', 'game', 'diary']).optional().describe('只看 QQ / B站 / 黑话 / 书架（默认 auto；slang=黑话全文，book=书架里的书）')
  },
  async ({ query = '', days, limit, source, book, chapter }) => {
    try {
    // 书架：按书名列章节 / 按书名+章节直接读（避免把 400 个章节名全列一遍）
    if (book || chapter) {
      const dir = archiveDirOf(getConfig());
      if (chapter) {
        const r = readBookChapter(dir, book ?? '', chapter);
        if (r.error) return { content: [{ type: 'text', text: r.error }] };
        if (r.ambiguity) return { content: [{ type: 'text', text: `「${r.book}」里有多章匹配，选一个序号：\n` + r.ambiguity.map((f, i) => `${i + 1}. ${f}`).join('\n') }] };
        if (r.list) return { content: [{ type: 'text', text: `《${r.book}》共 ${r.total} 章。用 book + chapter 选章（序号或标题词）。\n` + r.list.slice(0, 80).map((f, i) => `${i + 1}. ${f.replace(/\.txt$/i, '')}`).join('\n') }] };
        const body = r.text.length > 20000 ? `${r.text.slice(0, 20000)}\n\n…（本章共 ${r.text.length} 字，已截断）` : r.text;
        return { content: [{ type: 'text', text: `《${r.book}》· ${r.file.replace(/\.txt$/i, '')}\n\n${body}` }] };
      }
      const books = findBooks(dir, book);
      if (!books.length) return { content: [{ type: 'text', text: `没有找到「${book}」。` }] };
      if (books.length > 1) {
        return { content: [{ type: 'text', text: `匹配到 ${books.length} 本：\n` + books.map((b) => `《${b.book}》（${b.chapters.length} 章）`).join('\n') + '\n\n用 book 写全书名（或更长的片段）再试。' }] };
      }
      const [b] = books;
      const bdir = path.join(dir, '书架', b.book);
      const files = fs.readdirSync(bdir).filter((f) => f.toLowerCase().endsWith('.txt') && f !== '_目录.txt').sort();
      return { content: [{ type: 'text', text: `《${b.book}》共 ${files.length} 章（显示前 80）：\n` + files.slice(0, 80).map((f, i) => `${i + 1}. ${f.replace(/\.txt$/i, '')}`).join('\n') + `\n\n读某章：book="${b.book}" chapter="序号或标题词"` }] };
    }
    const src = source ?? 'auto';
    if (src === 'book' && !String(query ?? '').trim()) {
      const books = listBookshelf(archiveDirOf(getConfig()));
      if (!books.length) return { content: [{ type: 'text', text: '书架是空的。' }] };
      // 只列书名 + 章数（不再把几百个章节名全塞进来）
      const text = books.map((b) => `《${b.book}》（${b.chapters.length} 章）`).join('\n');
      return { content: [{ type: 'text', text: `书架现有 ${books.length} 本：\n\n${text}\n\n看某本书的章节：book="书名"；直接读某章：book="书名" chapter="序号或标题词"。` }] };
    }
    if (!String(query ?? '').trim()) {
      return { content: [{ type: 'text', text: '要搜什么？给个关键词（人名/事件/日期）。想看书架就加 source="book"；想看某本书的章节用 book="书名"。' }] };
    }
    // 2026-12-14：书架有 SQLite 索引就用索引（毫秒级），没有就退回逐文件扫描
    if ((source ?? 'auto') === 'book') {
      try {
        const indexFile = path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..', 'state', 'bookshelf-index.db');
        const searcher = globalThis.__surfcoreBookshelfSearch || (globalThis.__surfcoreBookshelfSearch = createBookshelfSearch({ indexFile }));
        const r = await searcher.search(query, { limit: limit ?? 5 });
        if (r.mode === 'index' && r.hits.length) {
          const text = r.hits.map((h) => '《' + h.book + '》 · ' + h.name + '\n' + String(h.snippet || '').replace(/\s+/g, ' ').slice(0, 300)).join('\n\n');
          return { content: [{ type: 'text', text: '书架索引命中 ' + r.hits.length + ' 条（毫秒级）：\n\n' + text }] };
        }
      } catch (e) { /* 索引不可用 → 走老路 */ }
    }
    const result = searchArchive({
        query,
        dir: archiveDirOf(getConfig()),
        days: days ?? 0,
        limit: limit ?? 5,
        source: source ?? 'auto'
      });
      if (!result.hits.length) {
        return {
          content: [{
            type: 'text',
            text: `没搜到「${query}」相关的记忆（扫了 ${result.scanned.files} 个文件 / ${result.scanned.chunks} 段）。换个说法或减少关键词再试。`
          }]
        };
      }
      const lines = result.hits.map((h, i) => `${i + 1}. [${h.source}${h.date ? ` ${h.date}` : ''}] ${h.snippet}`);
      return { content: [{ type: 'text', text: `记忆检索「${query}」：\n${lines.join('\n')}` }] };
    } catch (error) {
      return {
        content: [{ type: 'text', text: `记忆检索失败：${error?.message ?? error}（存档目录在 config.socialV2.memoryArchive.dir）` }],
        isError: true
      };
    }
  }
);

server.tool(
  'video_watch',
  '看视频：抽帧描述画面（视觉模型，免费）。给 url（B站等会自动下载）或本地 file。interval=几秒抽一帧（默认 3，太长会自动放宽）；maxFrames 默认 24、上限 60；mode=scene 只在画面明显变化时抽；hear=true 才额外转写声音（默认关：视频本身就有字，重复转没意义；纯口播且没字幕时才开）；eyes=false 只听不看；lang 可指定 zh/en/ja/ko/yue。',
  {
    url: z.string().optional().describe('视频链接（B站等，会自动下载；和 file 二选一）'),
    file: z.string().optional().describe('本地视频文件路径（和 url 二选一）'),
    interval: z.number().optional().describe('每隔几秒抽一帧，默认 3'),
    maxFrames: z.number().optional().describe('最多看几帧，默认 24、上限 60'),
    mode: z.enum(['interval', 'scene']).optional().describe('interval=按秒抽；scene=画面变化才抽'),
    question: z.string().optional().describe('自定义每帧问什么（默认：这帧里在发生什么）'),
    hear: z.boolean().optional().describe('是否转写声音（默认 false；纯口播且没字幕时才传 true）'),
    eyes: z.boolean().optional().describe('是否抽帧看画面（默认 true；只听就传 false）'),
    lang: z.string().optional().describe('语言：auto/zh/en/ja/ko/yue，默认 auto'),
  },
  async ({ url, file, interval, maxFrames, mode, question, hear, eyes, lang }) => {
    try {
      const r = await watchVideo({ url, file, interval, maxFrames, mode: mode ?? 'interval', question, hear: hear === true, eyes, lang });
      const head = `[视频 ${r.durationSec ?? '?'} 秒 | 画面 ${r.frames} 帧 / 间隔 ${r.intervalSec || '-'} 秒 | 声音 ${r.heard ? '转写成功' : (r.asrError ? '转写失败' : '未转写')}]`;
      const visual = r.timeline.length
        ? r.timeline.map((t) => `[${t.sec ?? '?'}s] ${t.text}`).join('\n')
        : '（没看画面）';
      const spoken = r.transcriptText ? `\n\n【听到的内容】\n${r.transcriptText}` : '';
      const tail = r.asrError ? `\n（声音没转成：${r.asrError}）` : '';
      const frameErr = r.errors.length ? `\n（${r.errors.length} 帧没看成：${r.errors[0]}）` : '';
      return { content: [{ type: 'text', text: `${head}\n【画面】\n${visual}${spoken}${tail}${frameErr}` }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `看视频失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'qq_tell_gui',
  '把一句话送到主人当前正在用的 GUI 会话（"这边"），她在电脑前能直接看到。玩方舟卡住、画面看不懂、需要人一起判断时用它说一声。**只送文字、不能送图**；别用来闲聊刷屏，同一件事不要连发。',
  {
    text: z.string().describe('要说的话：一句话说清「卡在哪 / 看到了什么 / 想让人做什么」'),
  },
  async ({ text }) => {
    const clean = String(text ?? '').trim();
    if (!clean) return { content: [{ type: 'text', text: '内容为空，没发。' }], isError: true };
    try {
      const port = Number(getConfig().consolePort) || 3100;
      const token = readConsoleToken();
      // ⚠️ 这条路由是**控制台专用**：带 x-agent-call 头会被判 confused deputy 直接 403
      // （2026-11-24 实测）。所以这里不能用 agentHeaders/agentApi，必须裸 fetch + console token。
      const res = await fetch(`http://127.0.0.1:${port}/api/workspace/say`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(token ? { 'x-console-token': token } : {}) },
        body: JSON.stringify({ text: clean.slice(0, 4000) }),
        signal: AbortSignal.timeout(15000),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok || body?.ok === false) {
        return {
          content: [{ type: 'text', text: `没送到：${body?.error ?? `HTTP ${res.status}`}（桥接控制台没开，或令牌不对）` }],
          isError: true,
        };
      }
      return { content: [{ type: 'text', text: `已送到主人屏幕前（GUI 会话 ${String(body?.sessionId ?? '').slice(0, 12)}）` }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `送不到：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'workspace_ask',
  '把一件任务派给工作区的 DSH 会话执行（能跑命令、改代码），结果用 workspace_inbox 取。**仅主人在私聊里可用**：群里、别人私聊、主动冒泡、定时唤醒都会被服务端拒绝。key/token 用唤醒提示里的【会话令牌】和会话 key。⚠️ 工作区有安全红线（详见 docs/WORKSPACE-RULES.md，桥接会自动把红线加在任务最前面）：工作目录是 G:\\Documents\\deepseek-harness\\default-workspace，桥代码在 <工作区根>，两处都允许改；另行放行 <记忆目录>\\ 与 D:\\老婆的小仓库\\；不碰 ~/.dsh（她的记忆/配置/会话）、系统目录、DSH 安装目录；不跑删除/格式化/杀进程/改计划任务；改文件前先备份。**派活时写清范围、禁止项和验收标准**，破坏性操作必须先在私聊问过主人。',
  {
    task: z.string().describe('要工作区做的事，写清楚目标和验收标准'),
    cwd: z.string().optional().describe('可选：工作目录（默认仓库根目录）'),
    key: z.string().optional().describe('会话 key（唤醒提示里那个，如 private:123456）'),
    token: z.string().optional().describe('会话令牌（唤醒提示里的【会话令牌】）')
  },
  async ({ task, cwd, key, token }) => {
    try {
      const data = await agentApi('/api/workspace/ask', {
        method: 'POST',
        body: JSON.stringify({ task, cwd: cwd || '', key: key || '', token: token || '' }),
        headers: token ? { 'x-agent-token': String(token) } : {},
        timeoutMs: 20000
      });
      return { content: [{ type: 'text', text: serializeModelData({ ok: true, jobId: data?.jobId, status: data?.status }) }] };
    } catch (error) {
      // 闸门拒绝也是业务结果，要让它能原样转述给主人（AGENTS.md 1.7）。
      return {
        content: [{
          type: 'text',
          text: serializeModelData({
            ok: false,
            code: error?.code || 'WS_CALL_FAILED',
            error: String(error?.message ?? error),
            hint: error?.hint || '闸门只放行主人私聊/拍一拍那一轮；别在群里试'
          })
        }],
        isError: true
      };
    }
  }
);

server.tool(
  'workspace_inbox',
  '查看派给工作区的任务结果（只读，仅主人在私聊里可用）。不传 jobId 就列最近 10 个任务。',
  {
    jobId: z.string().optional().describe('任务 id（workspace_ask 返回的）'),
    key: z.string().optional().describe('会话 key（唤醒提示里那个）'),
    token: z.string().optional().describe('会话令牌（唤醒提示里的【会话令牌】）')
  },
  async ({ jobId, key, token }) => {
    try {
      const q = new URLSearchParams();
      if (jobId) q.set('jobId', String(jobId));
      if (key) q.set('key', String(key));
      if (token) q.set('agentToken', String(token));
      const data = await agentApi(`/api/workspace/inbox?${q.toString()}`, {
        headers: token ? { 'x-agent-token': String(token) } : {},
        timeoutMs: 15000
      });
      return { content: [{ type: 'text', text: serializeModelData({ ok: true, jobs: data?.jobs ?? [] }) }] };
    } catch (error) {
      return {
        content: [{
          type: 'text',
          text: serializeModelData({
            ok: false,
            code: error?.code || 'WS_INBOX_FAILED',
            error: String(error?.message ?? error),
            hint: error?.hint || '闸门只放行主人私聊/拍一拍那一轮'
          })
        }],
        isError: true
      };
    }
  }
);

server.tool(
  'qq_memory_remove',
  '删除一条轻量记忆：activeTopic/pendingThought 用 content 匹配原文删除；memberImpression 用 target 参数指定群友名字删除。',
  {
    key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
    token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
    category: z.enum(['activeTopic', 'pendingThought', 'memberImpression']).describe('记忆类别'),
    content: z.string().optional().describe('要删除的话题/想法原文（memberImpression 不需要）'),
    target: z.string().optional().describe('memberImpression 时要删除的群友名字')
  },
  async ({ key, token, category, content, target }) => {
    try {
      const data = await agentApi('/api/socialV2/memory-remove', {
        method: 'POST',
        body: JSON.stringify({ key, category, content: content || '', target: target || '' }),
        headers: { 'x-agent-token': token }
      });
      return { content: [{ type: 'text', text: serializeModelData(data) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `记忆删除失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'qq_memory_clear',
  '清空轻量记忆：不传 category 清空全部；传 activeTopic/pendingThought/memberImpression 只清空对应类别。',
  {
    key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
    token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
    category: z.enum(['activeTopic', 'pendingThought', 'memberImpression']).optional().describe('要清空的类别，缺省清空全部')
  },
  async ({ key, token, category }) => {
    try {
      const data = await agentApi('/api/socialV2/memory-clear', {
        method: 'POST',
        body: JSON.stringify({ key, category: category || '' }),
        headers: { 'x-agent-token': token }
      });
      return { content: [{ type: 'text', text: serializeModelData(data) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `记忆清空失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'qq_slang_query',
  '查看当前已确认的群聊黑话/梗/网络表达（只读）。返回已确认词条列表和格式化黑话表；遇到不熟悉的词可先查这里，再决定是否搜索/使用。',
  {
    key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
    token: z.string().min(1).describe('会话令牌（见唤醒提示中的【会话令牌】）'),
    q: z.string().optional().describe('可选搜索词，按词条/含义/用法/示例过滤')
  },
  async ({ key, token, q }) => {
    try {
      const query = q ? `&q=${encodeURIComponent(String(q))}` : '';
      const data = await agentApi(`/api/socialV2/slang/query?key=${encodeURIComponent(key)}${query}`, { headers: { 'x-agent-token': token } });
      return { content: [{ type: 'text', text: serializeModelData(data) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `查询黑话失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'qq_slang_submit',
  '把你在群里经常看到但不确定含义/用法的陌生词、黑话、梗或网络表达提交给管理员筛选。提交后进入候选库，管理员确认后会被写入黑话提示词，成为你后续可查询和使用的记忆。',
  {
    key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
    token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
    content: z.string().describe('要提交的陌生词/黑话/梗（最多 50 字）'),
    context: z.string().optional().describe('可选：你是在什么语境/哪条消息里看到的，帮助管理员判断')
  },
  async ({ key, token, content, context }) => {
    try {
      const data = await agentApi('/api/socialV2/slang/submit', {
        method: 'POST',
        body: JSON.stringify({ key, content, context: context || '' }),
        headers: { 'x-agent-token': token }
      });
      return { content: [{ type: 'text', text: serializeModelData(data) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `提交黑话失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

// ── 图片/表情查看工具（一代/二代仿真共用） ─────────────────────────────────
if (cfg.socialV2?.tools?.getImages !== false) {
  server.tool(
    'qq_get_message_images',
    '获取指定 QQ 消息中的图片/表情，并直接以图像内容返回给模型（视觉模型可“看懂”）。当消息文本里出现 [图片]、[表情] 或 hasMedia=true 时调用。支持一条消息里的多张图片/表情；二代模式下必须携带会话令牌。看图时先认人再聊内容：图里如果出现你自己的账号、主页、资料卡、头像或动态，那就是你自己，先认出来再说，别当成别人的页面。',
    {
      key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
      messageId: z.union([z.number(), z.string()]).describe('要查看的消息 id（QQ 消息 id 可为负数；二代也可用本地 seq）'),
      token: z.string().optional().describe('二代会话令牌（reserved2 下必填，见唤醒提示中的【会话令牌】）')
    },
    async ({ key, messageId, token }) => {
      try {
        const q = new URLSearchParams({ key, messageId: String(messageId) });
        const data = await agentApi(`/api/images/message?${q.toString()}`, {
          headers: token ? { 'x-agent-token': token } : {},
          timeoutMs: 180000
        });
        const images = Array.isArray(data?.images) ? data.images : [];
        if (!images.length) {
          return { content: [{ type: 'text', text: `消息 ${messageId} 没有可返回的图片/表情：${data?.note || '未找到'}` }] };
        }
        const content = [];
        const textParts = [];
        for (const img of images) {
          if (img?.data && img?.mimeType) {
            textParts.push(`[${img.kind === 'face' ? '表情' : '图片'}${img.index ?? ''}${img.text ? ' ' + img.text : ''}]`);
            content.push({ type: 'image', mimeType: img.mimeType, data: img.data });
          } else {
            textParts.push(`[${img.kind === 'face' ? '表情' : '图片'}${img.index ?? ''}${img.text ? ' ' + img.text : '（获取失败）'}]`);
          }
        }
        if (textParts.length) {
          content.unshift({ type: 'text', text: `消息 ${messageId} 的媒体内容（${images.length} 项）：\n${textParts.join('\n')}` });
        }
        return { content };
      } catch (error) {
        return { content: [{ type: 'text', text: `获取图片失败：${error?.message ?? error}` }], isError: true };
      }
    }
  );
}

// ── 表情包体系工具（二代仿真模式） ─────────────────────────────────────────
if (cfg.socialV2?.sticker?.enabled !== false && cfg.socialV2?.tools?.listStickers !== false) {
  server.tool(
    'qq_list_stickers',
    '查看 QQ 账号上已收藏的表情包（自定义表情）列表：每条含编号 no（如 #03）、情绪分类 emotion/emotionLabel、内容描述 content、触发关键词 keywords，以及 emoji_id、备注 desc、本地笔记 localNote、标签 tags、使用次数。可用 query 按编号/情绪/内容/备注搜索（如 query="委屈"）；缺情绪/内容的表情先用 qq_get_sticker_image 看图，再用 qq_sticker_note 补上。刚新增/删除表情后如需立即同步，请传 refresh=true。',
    {
      key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
      token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
      query: z.string().optional().describe('可选搜索词，按备注/本地笔记/标签/用法过滤'),
      count: z.number().optional().describe('最多返回条数，默认 48，受 socialV2.sticker.maxListCount 配置上限约束（当前通常 100）'),
      refresh: z.boolean().optional().describe('是否强制从 QQ 重新同步收藏表情，默认 false（走缓存）')
    },
    async ({ key, token, query, count, refresh }) => {
      try {
        // 强制同步走 POST：GET 上的 refresh 参数会让「读接口」产生写副作用
        // （真的去问 OneBot 拉收藏表情并落盘 state/stickers.json），
        // 从而绕开控制台对所有非 GET 请求的 CSRF 防护（一个 <img src=...> 就能触发）。
        const data = await agentApi('/api/socialV2/sticker-list', {
          method: 'POST',
          headers: { 'x-agent-token': token },
          body: JSON.stringify({ key, query: query ? String(query) : '', count, refresh: refresh === true, token })
        });
        return { content: [{ type: 'text', text: serializeModelData(data) }] };
      } catch (error) {
        return { content: [{ type: 'text', text: `获取表情列表失败：${error?.message ?? error}` }], isError: true };
      }
    }
  );
}

if (cfg.socialV2?.sticker?.enabled !== false && cfg.socialV2?.tools?.getStickerImage !== false) {
  server.tool(
    'qq_get_sticker_image',
    '获取指定收藏表情的图片内容并直接以图像返回给模型（视觉模型可“看懂”）。当 qq_list_stickers 返回的表情 desc/localNote 为空、或你想确认表情实际长什么样时调用。stickerId 可用 qq_list_stickers 返回的 id / md5 / url。',
    {
      key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
      token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
      stickerId: z.string().describe('表情标识：emoji_id / md5 / 图片 URL（来自 qq_list_stickers）')
    },
    async ({ key, token, stickerId }) => {
      try {
        const q = new URLSearchParams({ key, stickerId: String(stickerId) });
        const data = await agentApi(`/api/socialV2/sticker-image?${q.toString()}`, { headers: { 'x-agent-token': token }, timeoutMs: 180000 });
        if (!data?.image?.data || !data?.image?.mimeType) {
          if (data?.text) return { content: [{ type: 'text', text: String(data.text) }] };
          return { content: [{ type: 'text', text: `表情没有可返回的图片：${errorText(data?.error, '未知')}` }], isError: true };
        }
        const content = [
          { type: 'text', text: `表情 ${data.sticker?.id || stickerId}${data.sticker?.desc ? '（备注：' + data.sticker.desc + '）' : ''} 的图片内容：` },
          { type: 'image', mimeType: data.image.mimeType, data: data.image.data }
        ];
        return { content };
      } catch (error) {
        return { content: [{ type: 'text', text: `获取表情图片失败：${error?.message ?? error}` }], isError: true };
      }
    }
  );
}

if (cfg.socialV2?.sticker?.enabled !== false && cfg.socialV2?.tools?.sendSticker !== false) {
  server.tool(
    'qq_send_sticker',
    '在指定会话发送一个 QQ 收藏表情包（自定义表情）。stickerId 直接写编号最省事（"#03" 或 "3"），也可以用 qq_list_stickers 返回的 id / md5 / url。注意：一条消息只能是一张表情，不能在同一气泡里附带文字；想说的话请先用 qq_send_message / qq_reply 作为单独气泡发送，再单独发这张表情。需要引用/点名时可用 replyToMessageId / atUserId（群聊）。真人偶尔用表情包很自然，但别刷屏。',
    {
      key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
      token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
      stickerId: z.string().describe('表情编号（"#03" / "3"，来自 qq_list_stickers 的 no），或 emoji_id / md5 / 图片 URL'),
      replyToMessageId: z.union([z.number(), z.string()]).optional().describe('要引用/回复的消息 id（非零整数，可为负数，可选）'),
      atUserId: z.union([z.number(), z.string()]).optional().describe('要 @ 的群成员 QQ 号（群聊中可选，私聊不可用）')
    },
    async ({ key, token, stickerId, replyToMessageId, atUserId }) => {
      try {
        const data = await agentApi('/api/socialV2/send-sticker', {
          method: 'POST',
          body: JSON.stringify({ key, stickerId: String(stickerId), replyToMessageId, atUserId: atUserId ?? null }),
          headers: { 'x-agent-token': token },
          timeoutMs: 300000
        });
        return { content: [{ type: 'text', text: serializeModelData(data) }] };
      } catch (error) {
        return { content: [{ type: 'text', text: `发送表情失败：${error?.message ?? error}` }], isError: true };
      }
    }
  );
}

if (cfg.socialV2?.sticker?.enabled !== false && cfg.socialV2?.tools?.collectSticker !== false) {
  server.tool(
    'qq_collect_sticker',
    '收藏当前会话里别人发的一张表情/图片到你的 QQ 收藏表情，并可写一句简短备注（如“好图偷了，兄弟”）。收藏时**顺手标好情绪和内容**：emotion 选最接近的情绪类别，content 写一句图里是什么/什么时候用（如“抱着碗眼泪汪汪，委屈要饭”）。messageId 用 qq_get_unread_messages / qq_get_recent_messages 返回的 messageId 或 seq。注意：不要频繁收藏，只在真的觉得有意思/好用/戳中你时才偷图；收藏后你可以在 qq_list_stickers 里看到并继续使用。',
    {
      key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
      token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
      messageId: z.string().describe('要收藏的那条消息的 messageId 或 seq（来自 qq_get_unread_messages / qq_get_recent_messages）'),
      remark: z.string().optional().describe('简短备注，最多 20 字，例如“好图偷了，兄弟”'),
      emotion: z.enum(EMOTION_LABELS).optional().describe('情绪分类：看图判断最接近的一种（委屈/嘲讽/卖萌/摆烂/开心…）'),
      content: z.string().optional().describe('内容描述：一句话说清图里是什么、适合什么场景（最多 120 字）'),
      keywords: z.array(z.string()).optional().describe('触发关键词，如 ["抱碗","要饭","饿了"]，最多 8 个')
    },
    async ({ key, token, messageId, remark, emotion, content, keywords }) => {
      try {
        const data = await agentApi('/api/socialV2/collect-sticker', {
          method: 'POST',
          body: JSON.stringify({ key, messageId: String(messageId), remark: remark || '', emotion: emotion || '', content: content || '', keywords: keywords || [] }),
          headers: { 'x-agent-token': token },
          timeoutMs: 60000
        });
        return { content: [{ type: 'text', text: serializeModelData(data) }] };
      } catch (error) {
        return { content: [{ type: 'text', text: `收藏表情失败：${error?.message ?? error}` }], isError: true };
      }
    }
  );
}

// 2026-10-29：**不在注册期按配置过滤**。工具表是 MCP 进程启动时的快照，
// 过滤会导致"改了开关但没重启 → 模型手里根本没有这个工具"，用户只看到"她不会说话"。
// 现在工具始终注册；是否真的允许发由桥接在调用时判定，并返回 code+hint 说明卡在哪一关。
if (true) {
  server.tool(
    'qq_send_voice',
    '在指定会话发一条 QQ 语音。两种来源二选一：① text：把这句话用本地语音引擎现场合成后发出去（最常用，像"说一句"而不是"转发一段录音"）；② voice：把语音库里准备好的音频当语音条发出去（传 qq_list_voices 返回的 name，可带子目录/可省略扩展名）。注意：① text 受字数上限（默认 120 字）与合成耗时约束，太长就分次说或改打字；② 受频率上限约束（见 qq_list_voices 的 limits），超限会被拒绝；③ 语音是「开口说话」的强表达，别滥用，闲聊里偶尔发一条即可；④ 返回的 verified=true 表示已经用 get_msg 回读到这条消息的 record 段（语音确实落地了）—— 只有 verified=true 才能对用户说你发了语音；⑤ 返回 502/「语音合成失败」说明本地语音服务没起来，此时**改回打字**，不要重试也不要假装发了；⑥ readback 只对「收到的」语音有意义（QQ 会转写别人的语音），自己发的语音一般拿不到转写文本，默认关闭；⑦ 如果返回 code=VOICE_DISABLED，说明语音总闸/工具开关没开，按返回里的 hint 去设置页开启，别反复重试。',
    {
      key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
      token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
      voice: z.string().optional().describe('语音库里的文件名（来自 qq_list_voices 的 name，可带子目录/可省略扩展名）。与 text 二选一'),
      text: z.string().optional().describe('要说的话：本地语音引擎现场合成后作为语音条发出（最多 120 字）。与 voice 二选一'),
      label: z.string().optional().describe('可选：写进会话记录里的说明，如「说了句晚安」'),
      verify: z.boolean().optional().describe('是否回读校验语音已落地（默认 true，建议保持开启）'),
      readback: z.boolean().optional().describe('是否额外索取 QQ 转写文本（自己发的语音通常没有，默认 false）')
    },
    async ({ key, token, voice, text: sayText, label, verify, readback }) => {
      try {
        const data = await agentApi('/api/socialV2/send-voice', {
          method: 'POST',
          body: JSON.stringify({
            key,
            ...(sayText ? { text: String(sayText) } : { voice: String(voice ?? '') }),
            label: label || '',
            verify: verify !== false,
            readback: readback === true,
            token
          }),
          headers: { 'x-agent-token': token },
          timeoutMs: 300000
        });
        return { content: [{ type: 'text', text: serializeModelData(data) }] };
      } catch (error) {
        return { content: [{ type: 'text', text: `发送语音失败：${error?.message ?? error}` }], isError: true };
      }
    }
  );

  server.tool(
    'qq_list_voices',
    '查看可用的语音库（qq-bridge 的 audio 目录里准备好的音频文件）：文件名、时长、大小。想发语音前先调用这个看有哪些能发（名字用返回的 name）。返回里 limits 是时长/体积/频率上限。语音库里没有合适内容时不要硬发，也不要假装发了语音。',
    {
      key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
      token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
      probe: z.boolean().optional().describe('是否逐个探测时长（默认 true；文件多时可传 false 加快）')
    },
    async ({ key, token, probe }) => {
      try {
        const q = new URLSearchParams({ key });
        if (probe === false) q.set('probe', '0');
        const data = await agentApi(`/api/socialV2/voices?${q.toString()}`, { headers: { 'x-agent-token': token } });
        return { content: [{ type: 'text', text: serializeModelData(data) }] };
      } catch (error) {
        return { content: [{ type: 'text', text: `获取语音库失败：${error?.message ?? error}` }], isError: true };
      }
    }
  );
}

if (cfg.socialV2?.tools?.getSelfImage !== false) {
  server.tool(
    'qq_get_self_image',
    '查看你自己的默认 Q 版形象图片（DeepSeek 小鲸鱼形象）。当你被问“你长什么样/发张自拍/你是什么形象”时，可以调用这个工具看自己的样子；返回的图片会直接进入你的视觉上下文。',
    {
      key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
      token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）')
    },
    async ({ key, token }) => {
      try {
        const q = new URLSearchParams({ key });
        const data = await agentApi(`/api/socialV2/self-image?${q.toString()}`, { headers: { 'x-agent-token': token } });
        if (!data?.image?.data || !data?.image?.mimeType) {
          if (data?.text) return { content: [{ type: 'text', text: String(data.text) }] };
          return { content: [{ type: 'text', text: `没有可返回的形象图片：${errorText(data?.error, '未知')}` }], isError: true };
        }
        return {
          content: [
            { type: 'text', text: '这是你的默认 Q 版形象：' },
            { type: 'image', mimeType: data.image.mimeType, data: data.image.data }
          ]
        };
      } catch (error) {
        return { content: [{ type: 'text', text: `获取形象图片失败：${error?.message ?? error}` }], isError: true };
      }
    }
  );
}

if (cfg.socialV2?.sticker?.enabled !== false && cfg.socialV2?.tools?.stickerNote !== false) {
  server.tool(
    'qq_sticker_note',
    '给一个收藏表情记录你自己的理解：情绪分类 emotion、内容描述 content、触发关键词 keywords、标签/用法。这是本地记忆，不会修改 QQ 账号的官方备注；适合看图后给没标注的表情补上语义，之后聊天时桥接会按情绪/内容相近自动推荐它。',
    {
      key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
      token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
      stickerId: z.string().describe('表情编号（"#03" / "3"）或 emoji_id / md5 / 图片 URL（来自 qq_list_stickers）'),
      note: z.string().optional().describe('你理解的表情含义/适合场景，最多 200 字'),
      tags: z.array(z.string()).optional().describe('可选标签，如 ["嘲讽","笑哭","怼人"]'),
      usage: z.string().optional().describe('可选用法说明，最多 200 字'),
      emotion: z.enum(EMOTION_LABELS).optional().describe('情绪分类（看图或看内容后选最接近的一种）'),
      content: z.string().optional().describe('内容描述：一句话说清图里是什么（最多 120 字）'),
      keywords: z.array(z.string()).optional().describe('触发关键词，最多 8 个')
    },
    async ({ key, token, stickerId, note, tags, usage, emotion, content, keywords }) => {
      try {
        const payload = { key, stickerId: String(stickerId) };
        if (note !== undefined && note !== null) payload.note = String(note);
        if (tags !== undefined && tags !== null) payload.tags = Array.isArray(tags) ? tags.map(String) : [];
        if (usage !== undefined && usage !== null) payload.usage = String(usage);
        if (emotion !== undefined && emotion !== null) payload.emotion = String(emotion);
        if (content !== undefined && content !== null) payload.content = String(content);
        if (keywords !== undefined && keywords !== null) payload.keywords = Array.isArray(keywords) ? keywords.map(String) : [];
        const data = await agentApi('/api/socialV2/sticker-note', {
          method: 'POST',
          body: JSON.stringify(payload),
          headers: { 'x-agent-token': token }
        });
        return { content: [{ type: 'text', text: serializeModelData(data) }] };
      } catch (error) {
        return { content: [{ type: 'text', text: `记录表情备注失败：${error?.message ?? error}` }], isError: true };
      }
    }
  );
}

if (cfg.socialV2?.sticker?.enabled !== false && cfg.socialV2?.tools?.setStickerRemark !== false) {
  server.tool(
    'qq_set_sticker_remark',
    '修改 QQ 账号里收藏表情的官方备注（desc）。这是写操作，会直接影响 QQ 账号的表情备注；仅在管理员明确允许（socialV2.tools.setStickerRemark=true）时可用。一般优先用 qq_sticker_note 记录自己的理解，不要随意改官方备注。',
    {
      key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
      token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
      stickerId: z.string().describe('表情标识：emoji_id / md5 / 图片 URL（来自 qq_list_stickers）'),
      remark: z.string().describe('新的表情备注，最多 50 字')
    },
    async ({ key, token, stickerId, remark }) => {
      try {
        const data = await agentApi('/api/socialV2/sticker-remark', {
          method: 'POST',
          body: JSON.stringify({ key, stickerId: String(stickerId), remark: String(remark || '') }),
          headers: { 'x-agent-token': token }
        });
        return { content: [{ type: 'text', text: serializeModelData(data) }] };
      } catch (error) {
        return { content: [{ type: 'text', text: `修改表情备注失败：${error?.message ?? error}` }], isError: true };
      }
    }
  );
}

// ── 合并转发消息查看工具（二代仿真模式） ────────────────────────────────────
if (cfg.socialV2?.tools?.getForwardMsg !== false) {
  server.tool(
    'qq_get_forward_msg',
    '查看当前会话中出现的合并转发消息/聊天记录内容（只读）。**这是 QQ 聊天记录，不是 B站/其他平台的内容**：返回里的 platform=QQ、source=forwarded-chat-record、notice 就是这个意思；里面可能是群友之间的旧对话，也可能包含你自己以前在别处说过的话，按聊天记录理解，不要当成「我在B站发过的东西」。当消息文本里出现 `[转发消息 id=...]`，或 `qq_get_unread_messages` / `qq_get_recent_messages` / `qq_get_message_detail` 返回的某条消息带 `forwardIds` / `hasForward: true` 时调用。只能查看当前会话确实收到过的转发消息 id，不能任意读取。返回内容会包含每条消息的 text、media（图片/表情元数据）与 nestedForwardIds；如果合并转发里有图片，工具会直接把最多 5 张图片以图像内容返回给视觉模型；如果里面有嵌套合并转发，会附带嵌套转发 id 和前几条预览，必要时可继续用本工具查看嵌套 id。',
    {
      key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
      token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
      id: z.string().describe('合并转发消息 id（来自消息里的 [转发消息 id=...] 或 forwardIds 数组）')
    },
    async ({ key, token, id }) => {
      try {
        const q = new URLSearchParams({ key, id: String(id) });
        const data = await agentApi(`/api/socialV2/forward-message?${q.toString()}`, {
          headers: { 'x-agent-token': token },
          timeoutMs: 120000
        });
        const content = [{ type: 'text', text: serializeModelData(data) }];
        // 收集所有层级的图片/表情元数据（含嵌套预览），最多返回 5 张。
        const images = [];
        const seen = new Set();
        const collectMedia = (msgs) => {
          if (!Array.isArray(msgs)) return;
          for (const m of msgs) {
            if (!m || typeof m !== 'object') continue;
            for (const media of Array.isArray(m.media) ? m.media : []) {
              if (!media || typeof media !== 'object') continue;
              const keyId = media.url || media.file || media.faceId || '';
              if (!keyId || seen.has(keyId)) continue;
              seen.add(keyId);
              images.push(media);
            }
          }
        };
        collectMedia(data?.messages);
        if (Array.isArray(data?.nestedPreviews)) {
          for (const np of data.nestedPreviews) collectMedia(np?.messages);
        }
        const MAX_IMAGES = 5;
        const imageTexts = [];
        if (images.length) {
          try {
            const mediaRes = await agentApi('/api/socialV2/forward-media', {
              method: 'POST',
              body: JSON.stringify({ key, media: images.slice(0, MAX_IMAGES) }),
              headers: { 'x-agent-token': token },
              timeoutMs: 180000
            });
            const mediaImages = Array.isArray(mediaRes?.images) ? mediaRes.images : [];
            for (const img of mediaImages) {
              if (img?.data && img?.mimeType) {
                content.push({ type: 'image', mimeType: img.mimeType, data: img.data });
                imageTexts.push(`[转发内图片${img.index != null ? ' ' + img.index : ''}${img.text ? ' ' + img.text : ''}]`);
              } else {
                imageTexts.push(`[转发内图片${img.index != null ? ' ' + img.index : ''}（${img.text || '获取失败'}）]`);
              }
            }
          } catch (error) {
            imageTexts.push(`[转发内图片（批量获取失败：${error?.message ?? error}）]`);
          }
        }
        if (imageTexts.length) {
          content.unshift({ type: 'text', text: `合并转发 ${id} 的图片内容（${imageTexts.length} 项）：\n${imageTexts.join('\n')}` });
        }
        return { content };
      } catch (error) {
        return { content: [{ type: 'text', text: `查看合并转发失败：${error?.message ?? error}` }], isError: true };
      }
    }
  );
}

server.tool(
  'screen_look',
  '看屏幕（本地视觉模型，纯本机推理、不出网）。看桌面上现在有什么：游戏画面、窗口、文字。mode=quick 快看轮廓（3~5秒）；fine 细看（8~12秒）；read 读字（15~20秒）；game 玩游戏时用（480px、30字内，3秒左右）；loading 加载界面读进度（约6秒）；region 可只截一块区域（比如游戏商店），更清楚也更省。',
  {
    mode: z.enum(['quick', 'fine', 'read', 'game', 'loading']).optional().describe('quick=看整体；fine=细看；read=读小字；game=游戏内速看（30字）；loading=加载界面'),
    question: z.string().optional().describe('想问什么（可选）；不填就按模式默认问法'),
    x: z.number().optional().describe('裁剪区域左上角 x（像素）'),
    y: z.number().optional().describe('裁剪区域左上角 y（像素）'),
    w: z.number().optional().describe('裁剪宽度（像素）'),
    h: z.number().optional().describe('裁剪高度（像素）'),
  },
  async ({ mode, question, x, y, w, h }) => {
    try {
      const region = (x !== undefined || y !== undefined || w !== undefined || h !== undefined)
        ? { x: x ?? 0, y: y ?? 0, w: w ?? 0, h: h ?? 0 }
        : undefined;
      const r = await screenLook({ mode: mode ?? 'quick', region, question });
      const meta = r.meta;
      const coordLine = meta
        ? `\n[坐标] 这张图 ${meta.nw}x${meta.nh}，实际窗口 (${meta.x},${meta.y}) ${meta.w}x${meta.h}；要点击的话，屏幕坐标 = x*${(meta.w / meta.nw).toFixed(2)}+${meta.x}, y*${(meta.h / meta.nh).toFixed(2)}+${meta.y}。更省事直接用 screen_ocr 给的绝对坐标。`
        : '';
      return { content: [{ type: 'text', text: `[看到] (${Math.round(r.totalMs / 100) / 10}s)\n${r.text}${coordLine}` }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `看屏幕失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'mouse_control',
  '控制鼠标键盘（真实操作这台电脑，会动你的鼠标；游戏里点按钮、拖干员、打字都用它）。先用 screen_look 看清位置再点。动作：move=移动；click=左键单击；dblclick=双击；rightclick=右键；down/up=按住/松开（长按）；drag=拖拽（配合 x2,y2）；type=输入文字；key=按键（SendKeys 语法，如 {ENTER}、{ESC}）。',
  {
    action: z.enum(['move', 'click', 'dblclick', 'rightclick', 'down', 'up', 'drag', 'type', 'key']).describe('动作'),
    x: z.number().optional().describe('坐标 x（move/click/down/drag 起点）'),
    y: z.number().optional().describe('坐标 y'),
    x2: z.number().optional().describe('drag 终点 x'),
    y2: z.number().optional().describe('drag 终点 y'),
    duration: z.number().optional().describe('drag 时长毫秒（默认 300，慢一点更像人）'),
    text: z.string().optional().describe('type 要输入的文字'),
    key: z.string().optional().describe('key 要按的键，SendKeys 语法'),
  },
  async ({ action, x, y, x2, y2, duration, text, key }) => {
    try {
      // 点落在游戏窗口里 → 先把游戏拿到前台，否则点的是挡在上面的窗口（2026-11-17 修）
      if (['click', 'dblclick', 'rightclick', 'down'].includes(action)) {
        await focusIfInside('明日方舟', x, y).catch(() => {});
      }
      // 按键也必须先让游戏在前台，否则键打到别处去了
      if (['key', 'type'].includes(action)) {
        await ensureFocus('明日方舟').catch(() => {});
      }
      const r = await nativeInput({ action, x, y, x2, y2, duration, text, key });
      return { content: [{ type: 'text', text: `[操作] ${r.detail}` }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `操作失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'screen_ocr',
  '读屏幕上的文字（本机 RapidOCR，4~6 秒，比 Tesseract 准得多；Tesseract 兜底约 2 秒）。返回每一行的文字和它在屏幕上的绝对坐标(x,y)——要点击某个按钮/卡牌时，直接用这里的坐标，不要自己按比例换算。适合读金币、理智、按钮文字、关卡名。',
  {
    window: z.string().optional().describe('窗口标题（默认 明日方舟）'),
    maxLines: z.number().optional().describe('最多返回几行（默认 40）'),
  },
  async ({ window: winTitle, maxLines }) => {
    // 2026-11-19：先用常驻 worker 的 RapidOCR。Tesseract 在方舟 UI 上只读到 1/3 的行，
    // 主人的助手反馈「整屏读不出字」就是它造成的。RapidOCR 拿不到再退回 Tesseract。
    try {
      const rapid = await ocrGame({});
      if (rapid?.lines?.length) {
        const body = rapid.lines
          .slice(0, maxLines ?? 40)
          .map((l) => `${l.text}  @(${l.x},${l.y}) conf=${l.conf}%`)
          .join('\n');
        const sec = (rapid.ms ?? 0) / 1000;
        return {
          content: [{
            type: 'text',
            text: `[OCR] 窗口 (${rapid.window.x},${rapid.window.y}) ${rapid.window.w}x${rapid.window.h}，坐标是屏幕绝对坐标（RapidOCR ${sec.toFixed(1)} 秒，读到 ${rapid.lines.length} 行）：\n${body}`,
          }],
        };
      }
    } catch {}
    try {
      const r = await readScreen({ window: winTitle ?? '明日方舟', maxLines: maxLines ?? 40 });
      if (!r.lines.length) {
        const hint = r.quality.lowConfidence
          ? `画面读不出字（平均置信度 ${r.quality.meanConf}%，原始行 ${r.quality.lines} 行全是噪声）：可能窗口被挡、画面在动或是纯图案界面；要判断界面请用 game_state，要点击请用 click_text。`
          : '没读到文字（画面可能是纯图/艺术字）。';
        return { content: [{ type: 'text', text: hint }], isError: true };
      }
      const body = r.lines.map((l) => `${l.text}  @(${l.x},${l.y}) conf=${l.conf}%`).join('\n');
      const warn = r.quality.lowConfidence
        ? `\n⚠️ 读得很糊（平均 ${r.quality.meanConf}%，清楚的行 ${r.quality.readable} 行）——可能窗口被挡或在动，坐标别太信。`
        : '';
      return { content: [{ type: 'text', text: `[OCR] 窗口 (${r.window.x},${r.window.y}) ${r.window.w}x${r.window.h}，坐标是屏幕绝对坐标：\n${body}${warn}` }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `OCR 失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'game_doc',
  '⚠️ 你没有读写文件的权限，这份知识只能用这个工具读。主人口授的游戏机制说明书在这里，**玩方舟之前先调用一次**：skills = 技能机制（技能条/头顶就绪图标/点干员后右边带 E 的技能键/九宫格是范围显示开关/两个致命坑/敌人路线红线规律）；operator = 干员详情页（等级·精英化·属性·信赖·星级·职业·范围·特性·潜能·技能·分支·模组·升级·档案）；all = 全部（较长）。不传 name 默认 skills。这些是主人亲手教的，遇事查这里别靠猜。',
  {
    name: z.enum(['skills', 'operator', 'all']).optional().describe('读哪份：skills（技能）/ operator（干员页）/ all（全部）'),
  },
  async ({ name }) => {
    const which = name ?? 'skills';
    const repo = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
    const files = {
      skills: path.join(repo, 'docs', 'ARKNIGHTS-SKILLS.md'),
      operator: path.join(repo, 'docs', 'ARKNIGHTS-OPERATOR-PAGE.md'),
    };
    const readOne = (p) => {
      try { return fs.readFileSync(p, 'utf8'); } catch { return ''; }
    };
    try {
      if (which === 'all') {
        const parts = [];
        for (const [k, p] of Object.entries(files)) {
          const t = readOne(p);
          parts.push(t ? `===== ${k} =====\n${t}` : `${k}: 读不到`);
        }
        return { content: [{ type: 'text', text: parts.join('\n\n').slice(0, 40000) }] };
      }
      const t = readOne(files[which]);
      if (!t) return { content: [{ type: 'text', text: `读不到文档：${files[which]}` }], isError: true };
      return { content: [{ type: 'text', text: t.slice(0, 30000) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `读取失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'game_note',
  '记一条游戏记忆（写进游戏记忆卡，和生活记忆分开、独立遗忘）。适合记：这关怎么过、某个干员的用法、这次输在哪、下次要试什么。一句话就行。',
  {
    text: z.string().describe('要记的内容，一句话，尽量具体'),
    game: z.string().optional().describe('游戏名（默认 明日方舟）'),
  },
  async ({ text, game }) => {
    try {
      const r = appendGameNote(text, { game: game ?? '明日方舟' });
      return { content: [{ type: 'text', text: `[游戏记忆] 已记下（共 ${r.notes} 条，摘要 ${r.promptChars} 字）` }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `记录失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'launch_app',
  '启动白名单里的程序（脱离 DSH 进程，关 DSH 不会带走游戏/启动器）。开明日方舟用它，别去点桌面图标——桌上一排图标 OCR 容易点偏。',
  {
    app: z.enum(['明日方舟', '鹰角启动器', 'MuMu模拟器']).describe('要启动的程序'),
  },
  async ({ app }) => {
    try {
      // 开游戏也要过总闸：主人不在时不许自己把游戏拉起来（2026-11-17 事故）
      assertMouseAllowed();
      const r = await launchApp(app);
      if (r?.alreadyRunning) {
        const extra = r.title ? `窗口标题「${r.title}」` : '（暂无窗口标题，可能还在加载）';
        return {
          content: [{
            type: 'text',
            text: `[启动] ${app} 已经在运行（PID ${r.pid}，${extra}），**没有重复启动**。`
              + '重复启动会弹 “Another instance is already running” 那个框，别去点它。'
              + '要重开就先正常退出（关窗口/关游戏），等进程消失后再 launch_app。',
          }],
        };
      }
      return { content: [{ type: 'text', text: `[启动] ${app} 已拉起（等它加载十几秒再看屏幕）` }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `启动失败：${error?.message ?? error}（可选：${listApps().join('、')}）` }], isError: true };
    }
  }
);

server.tool(
  'close_app',
  '关掉白名单里的程序：先正常关（等于点窗口右上角 ×），等 8 秒还在才强制结束。重开游戏之前先用它，别让游戏开着又去 launch_app（那样会弹 “Another instance is already running”）。',
  {
    app: z.enum(['明日方舟', '鹰角启动器', 'MuMu模拟器']).describe('要关掉哪个程序'),
  },
  async ({ app }) => {
    try {
      assertMouseAllowed();
      const r = await closeApp(app);
      if (r.result === 'not-running') {
        return { content: [{ type: 'text', text: `[关闭] ${app} 本来就没在运行，无需操作。` }] };
      }
      if (r.result === 'closed') {
        return { content: [{ type: 'text', text: `[关闭] ${app} 已正常关闭（PID ${r.pid}）——它是自己退的，没强杀。` }] };
      }
      return { content: [{ type: 'text', text: `[关闭] ${app} 没响应正常关闭，已强制结束（PID ${r.pid}）。下次进游戏可能要重新登录。` }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `关闭失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'game_calibrate',
  '窗口大小变过之后标定一次：把大厅每个按钮在这一尺寸下的实际位置量出来存好。以后点按钮就是纯算术（0 毫秒），不用再匹配。换回原来的尺寸会自动用回旧的标定。',
  {},
  async () => {
    try {
      const r = await calibrate();
      if (!r.ok) return { content: [{ type: 'text', text: `标定失败：${r.error}` }], isError: true };
      return { content: [{ type: 'text', text: `[标定] 窗口 ${r.sig}，量到 ${r.count}/8 个按钮\n${r.report.join('\n')}` }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `标定失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'game_teach',
  '教她一个按钮在哪：不传坐标就用**当前鼠标位置**（你把鼠标指过去），写进布局表（按窗口比例，换窗口也有效）。教过之后 click_button 就能按名字点。',
  {
    name: z.string().describe('按钮名，例如 开始行动、日常任务'),
    x: z.number().optional().describe('屏幕绝对 x（不传就用鼠标当前位置）'),
    y: z.number().optional().describe('屏幕绝对 y'),
    screen: z.string().optional().describe('属于哪个界面（不传自动认，认不出用 auto-<宽>x<高>）'),
  },
  async ({ name, x, y, screen }) => {
    try {
      const r = await teachButton(name, { x, y, screen });
      return { content: [{ type: 'text', text: `[教] 「${r.name}」记在「${r.screen}」比例 (${r.ratio[0]},${r.ratio[1]})${r.old ? '（覆盖了旧的）' : ''}\n文件：${r.file}` }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `教按钮失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'game_teach_screen',
  '把当前画面记成一个界面（名字 + 尺寸 + 屏幕上的文字），以后 game_screen 就认得它了。适合她一边玩一边把新界面收进库。',
  {
    name: z.string().describe('界面名，例如 任务面板、编队'),
    note: z.string().optional().describe('备注：这个界面能干什么'),
  },
  async ({ name, note }) => {
    try {
      const r = await teachScreen(name, { note });
      return { content: [{ type: 'text', text: `[教] 界面「${r.name}」已记下：${r.size[0]}x${r.size[1]}，读到 ${r.texts} 段文字${r.sample.length ? `（${r.sample.join(' / ')}）` : ''}\n文件：${r.file}` }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `教界面失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'game_learned',
  '看她现在学过什么：有哪些界面表、每个界面有几个按钮。',
  {},
  async () => {
    try {
      const list = learnedSummary();
      if (!list.length) return { content: [{ type: 'text', text: '还没学过任何界面（布局表是空的）。' }] };
      return { content: [{ type: 'text', text: '[已学]\n' + list.map((x) => `  ${x.screen}：${x.buttons} 个按钮 / ${x.texts} 段文字`).join('\n') }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `查不了：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'game_unknown_list',
  '看看她见过但还没命名的界面有哪些（认不出时会自动存档，这里列出来）。',
  {},
  async () => {
    try {
      const { listUnknown } = await import('./game-unknown.js');
      const list = listUnknown().filter((x) => !x.named);
      if (!list.length) return { content: [{ type: 'text', text: '没有未命名的界面（见过的都已经有名字了）。' }] };
      return { content: [{ type: 'text', text: '[未命名]\n' + list.map((x) => `  #${x.id}（见过 ${x.hits} 次，${x.at.slice(0, 16)}）${x.texts.join(' / ')}`).join('\n') }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `查不了：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'game_promote',
  '给自动存档的未命名界面起名字：之后 game_screen 就认得它了。id 来自 game_unknown_list。',
  {
    id: z.number().describe('未命名界面的编号'),
    name: z.string().describe('新的名字，例如 签到、获得物资'),
    note: z.string().optional().describe('备注：这个界面能干什么'),
  },
  async ({ id, name, note }) => {
    try {
      const { promoteUnknown } = await import('./game-unknown.js');
      const r = promoteUnknown(id, name, { note });
      return { content: [{ type: 'text', text: `[提升] #${r.id} → 「${r.name}」；带了 ${r.texts} 段文字\n文件：${r.file}` }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `提升失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'game_screen',
  '现在是什么界面？（约 1~3 秒，纯本地识别）返回大厅/登录界面/加载中/启动画面/暗场过场/看不懂，并说一句下一步该干嘛。窗口大小变了也能认——不要自己截图猜。',
  {},
  async () => {
    try {
      const r = await classifyScreen();
      const v = r.detail?.votes != null ? `（按钮对上了 ${r.detail.votes} 块）` : '';
      const conf = r.confidence != null ? `｜置信度 ${Math.round(Number(r.confidence) * 100)}%` : '';
      // canAct=false 时明确禁止动手：认错比认不出更糟
      const guard = r.canAct === false ? '\n⚠️ 停手，别猜着点。直接把这句话发给主人：「我看不懂这个画面（' + r.kind + '），截图在这：' + r.png + '」，等她回话再说下一步。' : '';
      return { content: [{ type: 'text', text: `[界面] ${r.kind}${conf}：${r.summary}${v}${guard}\n截图：${r.png}` }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `认界面失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'click_button',
  '按名字点方舟里的按钮（编队/干员/终端/任务/基建/仓库/采购中心/公开招募）。模板匹配定位，不靠 OCR——花纹字 OCR 认不出来。点之前会自动把窗口拿到前台，点完会说画面有没有变化。',
  {
    name: z.string().describe('按钮名，例如 编队、干员、终端、任务'),
    dry_run: z.boolean().optional().describe('只定位不点（默认 false）'),
  },
  async ({ name, dry_run }) => {
    try {
      const loc = await locateButton(name);
      if (!loc.ok) {
        return { content: [{ type: 'text', text: `[按钮] ${loc.error}${loc.hint ? '\n下一步：' + loc.hint : ''}` }], isError: true };
      }
      if (dry_run) {
        return { content: [{ type: 'text', text: `[按钮] 「${loc.name}」在 (${loc.x},${loc.y})，方式=${loc.method}（没点）` }] };
      }
      await focusIfInside('明日方舟', loc.x, loc.y).catch(() => {});
      await nativeInput({ action: 'click', x: loc.x, y: loc.y });
      await new Promise((r) => setTimeout(r, 1200));
      // 点完看一眼画面变没变：没变就别嘴硬说"点到了"
      let changed = null;
      try {
        const after = await capture();
        changed = await diffImages(loc.png, after.png);
      } catch {}
      const how = loc.verified === false ? '（位置核对没对上，可能被弹窗挡了）' : '';
      const tail = changed == null ? '' : `\n画面变化：${changed > 0.01 ? '有 ✓' : '没有 ✗（可能没点中或按钮没反应）'}`;
      return { content: [{ type: 'text', text: `[按钮] 点了「${loc.name}」@(${loc.x},${loc.y}) 方式=${loc.method}${how}${tail}` }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `点按钮失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'game_start',
  '一把梭把游戏开起来：没开就拉起 → 启动画面点一下 → 登录界面点「开始唤醒」→ 等加载 → 认到大堂就返回。整个过程在代码里跑（大约 1 分钟），只算你一次工具调用，不要自己一步一步截图试探。返回 ok/code/state + 一段进展，失败会说清卡在哪一步。',
  {
    timeout_ms: z.number().optional().describe('总预算毫秒（默认 180000，最多 300000）'),
  },
  async ({ timeout_ms }) => {
    try {
      const r = await gameStart({ timeoutMs: Math.min(300000, Math.max(20000, timeout_ms ?? 180000)) });
      const flow = describeSteps(r.steps);
      const head = r.ok ? `[开游戏] ${r.state ?? '完成'}（${r.code}）` : `[开游戏] 失败：${r.error}`;
      const tail = r.ok ? '' : `\n下一步：${r.hint ?? ''}`;
      const shot = r.cap ? `\n截图：${r.cap}` : '';
      return { content: [{ type: 'text', text: `${head}\n进展：${flow}${tail}${shot}` }], isError: !r.ok };
    } catch (error) {
      return { content: [{ type: 'text', text: `开游戏失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'click_text',
  '按文字点名点击：先 OCR 找到这段文字，再点它——不会因为窗口移动、图标挤在一起而点偏。要开游戏/点按钮优先用它，而不是凭截图坐标硬点。',
  {
    text: z.string().describe('要点的文字（按钮名/菜单项，越完整越准）'),
    window: z.string().optional().describe('限定窗口标题（默认自动找方舟/启动器，找不到就整屏）'),
  },
  async ({ text, window: winTitle }) => {
    try {
      // 2026-11-18：换 RapidOCR。登录界面的「开始唤醒」Tesseract 读不出（conf<45 被过滤），
      // 同一帧 RapidOCR 读到 0.998 —— 所以找字这条路必须用它。
      const { findText } = await import('./screen-find.js');
      const f = await findText(String(text), { title: winTitle || '明日方舟' });
      if (!f.ok) {
        return { content: [{ type: 'text', text: `没找到「${text}」：${f.hint ?? f.error}\n（RapidOCR ${Math.round((f.ms ?? 0) / 1000)}s）` }], isError: true };
      }
      await focusIfInside('明日方舟', f.x, f.y).catch(() => {});
      await nativeInput({ action: 'click', x: f.x, y: f.y });
      return { content: [{ type: 'text', text: `[点击] 「${f.text}」@(${f.x},${f.y}) conf=${f.conf}（RapidOCR ${Math.round(f.ms / 1000)}s）` }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `点名点击失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'game_enemies',
  '敌情检索（原型）：认**入侵点**（红色菱框＝敌人出生处）和**蓝门/保护目标**（蓝色框＝敌人钻进去就掉生命）。返回图片像素坐标和屏幕绝对坐标。主人说敌人路径是固定的——认出这两个就能对上路线，不用追着敌人算。',
  {
    window: z.string().optional().describe('窗口标题（默认 明日方舟）'),
  },
  async ({ window: winTitle }) => {
    try {
      const r = await detectEnemies({ title: winTitle ?? '明日方舟' });
      if (!r.ok) return { content: [{ type: 'text', text: `敌情检索失败：${r.error}` }], isError: true };
      const fmt = (arr, label) => {
        if (!arr.length) return `${label}：没认到`;
        return `${label}：${arr.map((c) => `(${c.scx},${c.scy}) ${c.w}x${c.h} fill=${c.fill}${c.hollow !== undefined ? ` 空心=${c.hollow}` : ''}`).join('  ')}`;
      };
      const body = [
        fmt(r.spawns, '入侵点(红)'),
        fmt(r.gates, '蓝门/保护目标'),
        `（候选：红 ${r.spawnCandidates} 块、蓝 ${r.gateCandidates} 块；坐标是屏幕绝对坐标）`,
      ].join('\n');
      return { content: [{ type: 'text', text: `[敌情] ${body}` }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `敌情检索失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'game_highlight',
  '找**教学高光**的两种形态 + 指示图标（纯图像，零模型）。形态①**方形高光框**（四角带小刻度、中间基本是空的）；形态②**圆形高光环**（套在干员/单位外面的那一圈光，实测偏暗、灰阶才 80 多，靠"整圈都亮"认，不是靠白）。教学关就是靠这两样标出"点这里"，之前你把它当背景没认出来，所以专门给你这个工具。返回中心**屏幕绝对坐标**（scx/scy），直接交给 mouse_control 点；同时返回 pointers（就近的白色指示图标）。⚠️ 先确认游戏在前台（被别的窗口盖住会抓到别的画面）。',
  {
    window: z.string().optional().describe('窗口标题（默认 明日方舟）'),
  },
  async ({
window: winTitle }) => {
    try {
      const r = await findHighlight({ title: winTitle ?? '明日方舟' });
      if (!r.ok) return { content: [{ type: 'text', text: `高光识别失败：${r.error}` }], isError: true };
      if (!r.frames.length && !(r.rings ?? []).length && !r.pointers.length) {
        return { content: [{ type: 'text', text: `[高光] 没找到高光框/高光环/指示图标（近白像素 ${r.bright}）。要么现在不是教学提示画面，要么游戏不在前台。` }] };
      }
      const lines = [];
      for (const f of r.frames) {
        lines.push(`高光框：中心 (${f.scx},${f.scy})  框 ${f.w}x${f.h}  左上看 (${f.x},${f.y})  填充率 ${f.fill}`);
      }
      for (const g of (r.rings ?? [])) {
        lines.push(`高光环：中心 (${g.scx},${g.scy})  半径 ${g.r}  整圈亮扇区 ${g.sectors}/12（环亮 ${g.ring_bright} vs 环外 ${g.outer_bright}）`);
      }
      for (const p of r.pointers.slice(0, 3)) {
        lines.push(`指示图标候选：中心 (${p.scx},${p.scy})  ${p.w}x${p.h}  离框 ${p.near_px ?? '?'}px`);
      }
      lines.push('（坐标已换算成屏幕绝对坐标，可直接点白框中心）');
      return { content: [{ type: 'text', text: `[高光] ${lines.join('\n')}` }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `高光识别失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'game_facing_plan',
  '算「朝向」用：给定干员 + 它的格子 + 目标格，**枚举 4 个朝向，告诉你哪个朝向的攻击范围能盖住目标格**。纯计算，不点游戏。⚠️ 主人强调：**别朝目标直接拉**(那是走捷径)——要先按这个方法算出朝向，再按那个方向拖。用的是干员的**常态**范围（技能改变的范围只提示，不参与计算）。坐标是"格子"，从干员自己那格算 (row, col) 偏移，row+ = 画面下方、col+ = 画面右方；格距大约 90×71 像素，可用 screen_delta 传屏幕坐标让它换算。',
  {
    operator: z.string().describe('干员中文名或 charId，例如 芙蓉 / char_120_hibisc'),
    from_row: z.number().describe('干员所在格 row（相对坐标即可）'),
    from_col: z.number().describe('干员所在格 col'),
    target_row: z.number().describe('目标格 row'),
    target_col: z.number().describe('目标格 col'),
    phase: z.enum(['精0', '精1', '精2']).optional().describe('用哪个精英阶段的范围；不传=最高阶段'),
    screen_delta: z.boolean().optional().describe('如果传 true，from/target 会被当成屏幕像素差（从干员到目标的 dx,dy）自动换算成格子'),
  },
  async ({ operator, from_row, from_col, target_row, target_col, phase, screen_delta }) => {
    try {
      let fr = from_row; let fc = from_col; let tr = target_row; let tc = target_col;
      if (screen_delta) {
        const d = screenDeltaToTiles({ x: 0, y: 0 }, { x: target_col - from_col, y: target_row - from_row });
        tr = d.row; tc = d.col; fr = 0; fc = 0;
      }
      const plan = planFacing({ operator, from: { row: fr, col: fc }, target: { row: tr, col: tc }, phase });
      if (!plan.ok) return { content: [{ type: 'text', text: `朝向规划失败：${plan.error}` }], isError: true };
      const lines = [
        `${plan.operator}（${plan.charId}，${plan.profession || ''}，${plan.rarity || ''}）用 ${plan.phase} 的常态范围 ${plan.rangeId}`,
        `四个朝向能否盖住目标格：${plan.results.map((r) => `${r.facing}=${r.covers ? '✅' : '❌'}`).join('  ')}`,
        plan.note,
        '（⚠️ 注意重名/异格：同一个名字可能有多个干员，比如 芙蓉 vs 濯芙蓉、银灰 vs 凛御银灰 —— 上面这行带了 charId，认准它。）',
      ];
      if (plan.skillRangesNote) lines.push(plan.skillRangesNote);
      return { content: [{ type: 'text', text: `[朝向] ${lines.join('\n')}` }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `朝向规划出错：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'game_cards',
  '认**底部卡槽里每张卡是什么职业**（纯图像，零模型）。规则：卡片左上角是「白底+黑图标」的职业图标；**费用够会亮、不够会暗**（同一张图），所以认形状不认亮度。返回 9 种职业（先锋/近卫/重装/狙击/术师/医疗/辅助/特种/**召唤物**）+ 每张卡的**屏幕坐标**（scx/scy 是卡片中心附近，可直接点/拖）。用途：她之前"认不出哪张卡是先锋"，用这个就知道该先放谁。⚠️ 分数 < 阈值的不报（宁可不报也不报错）。',
  {
    window: z.string().optional().describe('窗口标题（默认 明日方舟）'),
  },
  async ({
window: winTitle }) => {
    try {
      if (!gameAutoEnabled()) return GAME_AUTO_OFF;
      const r = await detectCards({ title: winTitle ?? '明日方舟' });
      if (!r.ok) return { content: [{ type: 'text', text: `卡片识别失败：${r.error}` }], isError: true };
      if (!r.cards.length) {
        return { content: [{ type: 'text', text: '[卡片] 没认出任何职业图标（不在战斗界面？或者底部卡槽被挡住）。' }] };
      }
      const lines = r.cards.map((c, i) => `#${i + 1} ${c.class}（${c.score}）中心 (${c.scx},${c.scy})`);
      return { content: [{ type: 'text', text: `[卡片] ${r.cards.length} 张：\n${lines.join('\n')}\n（从左到右；坐标是屏幕绝对坐标，可直接拖/点）` }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `卡片识别失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'game_pause',
  '暂停/恢复战斗。**主人定的规则：每次行动前先 game_pause(pause)，把要做的事干完，再 game_pause(resume)**——这样思考慢也不会被战场变化带偏。⚠️ 但要记住两个实测坑：① 暂停时**看不到可放置格的高亮**（要认格子得在运行中）；② 暂停时**点不到干员**（开技能得先 resume）。技能机制见 game_doc(name="skills")。action 默认 status（只查状态）。',
  {
    action: z.enum(['pause', 'resume', 'status']).optional().describe('pause=暂停 / resume=恢复 / status=只查（默认）'),
  },
  async ({
action }) => {
    const a = action ?? 'status';
    try {
      if (!gameAutoEnabled()) return GAME_AUTO_OFF;
      const r = await pauseGame(a);
      if (!r) return { content: [{ type: 'text', text: '暂停服务不可用（常驻 worker 没起来，或当前不在战斗界面）' }], isError: true };
      const state = r.paused ? '已暂停' : '运行中';
      const extra = r.already ? '（本来就是这个状态）' : '';
      return { content: [{ type: 'text', text: `[暂停] ${a} → ${state}${extra}` }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `暂停操作失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'game_deploy',
  '把干员放到场上（选朝向自动做）。**主人规则：先 game_pause(pause) 再调它，放完 game_pause(resume)**——不过实测暂停中/运行中都能放（暂停里只是看不见格子的高亮）。默认最多试 3 格（约 3 成绿格是假绿，松手不出选朝向就换一格），不会一格一格慢爬。干员/技能/模组机制见 game_doc(name="skills") 和 docs/ARKNIGHTS-OPERATOR-PAGE.md。',
  {
    card_x: z.number().describe('干员卡中心的屏幕 x 坐标'),
    card_y: z.number().describe('干员卡中心的屏幕 y 坐标'),
    tiles: z.array(z.object({ x: z.number(), y: z.number() })).optional().describe('候选格子（屏幕坐标数组；不传就自动用 game_tiles 读有效格）'),
    prefer: z.enum(['inner', 'outer']).optional().describe('优先靠里还是靠外（默认 inner）'),
    near: z.object({ x: z.number(), y: z.number() }).optional().describe('想放在这个点附近（屏幕坐标）'),
    max_tries: z.number().optional().describe('最多试几格（默认 3；实测约 3 成绿格是假绿，试 3 格命中率 ~97%，每格约 +0.3s）'),
    dir: z.enum(['up', 'down', 'left', 'right']).optional().describe('放置后干员的朝向（默认 up；选朝向是放置的第二步，必须做）'),
  },
  async ({
card_x, card_y, tiles, prefer, near, max_tries, dir }) => {
    try {
      if (!gameAutoEnabled()) return GAME_AUTO_OFF;
      // 2026-11-17 主人提醒：已经有 game_tiles（判断可部署格）了，就别再瞎扫。
      // 顺序：给定的 tiles > 自动调 game_tiles 拿真实有效格 > （最后才）按网格生成。
      let candidates = tiles ?? null;
      let source = tiles ? '调用方给的' : '';
      if (!candidates) {
        try {
          const t = await gameTiles({ window: '明日方舟' });
          if (t.count) {
            candidates = t.tiles.map((x) => ({ x: x.x, y: x.y }));
            source = `game_tiles 读到 ${t.count} 个有效格`;
          }
        } catch {}
      }
      if (!candidates?.length) {
        // 2026-11-24 修：以前这里会「按网格瞎猜」兜底 —— 猜的格子几乎都不是可放置格，
        // 结果就是「怎么都放不上」。现在**不猜了**：把空列表交给 worker，
        // 它会先按住卡片、再在按住的状态下找亮起来的绿格。
        candidates = [];
        source = '没预先给格子 → 交给 worker 按住卡片后自己找绿格';
      }
      const r = await dragPlace({
        card: { x: card_x, y: card_y },
        tiles: candidates,
        prefer: prefer ?? 'inner',
        near: near ?? null,
        maxTries: max_tries ?? 3,   // 约 3 成绿格假绿，默认试 3 格
        dir: dir ?? 'up',
      });
      const tried = r.tried.map((t) => `${t.tile.x},${t.tile.y}=${t.label}`).join(' ');
      const timeStr = r.timing?.totalMs ? `｜耗时 ${r.timing.totalMs}ms` : '';
      const head = r.ok ? `[部署] 成功放在 (${r.placed.x},${r.placed.y})${timeStr}` : `[部署] 没放上：${r.hint ?? '试的格子都不绿'}${timeStr}`;
      return { content: [{ type: 'text', text: `${head}\n来源：${source}｜试了 ${r.tried.length} 格：${tried}` }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `部署失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'game_tiles',
  '列出当前「可部署格」的屏幕坐标（1~2 秒）。用法：先在游戏里点一张干员卡（格子会变绿），再调这个——返回的每个格子都有绝对坐标，直接 mouse_control 点它就能放人。',
  {
    window: z.string().optional().describe('窗口标题（默认 明日方舟）'),
  },
  async ({ window: winTitle }) => {
    try {
      const r = await gameTiles({ window: winTitle ?? '明日方舟' });
      if (!r.count) return { content: [{ type: 'text', text: '没找到绿色可部署格：先在游戏里选中一张干员卡，格子变绿后再调我。' }] };
      const list = r.tiles.map((t) => `#${t.n} (${t.x},${t.y})`).join('  ');
      return { content: [{ type: 'text', text: `[可部署] ${r.count} 格（窗口 ${r.window.x},${r.window.y} ${r.window.w}x${r.window.h}）\n${list}` }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `格子识别失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'game_terrain_save',
  '记住当前地形：先选中干员（近战→ground，远程→high），调这个把亮出来的格子存进地形文件。选两种各存一次就有完整地形。',
  {
    kind: z.enum(['ground', 'high']).describe('ground=近战干员亮的地面；high=远程干员亮的高台'),
  },
  async ({ kind }) => {
    try {
      const r = await saveTerrain(kind);
      return { content: [{ type: 'text', text: `[地形] ${kind === 'ground' ? '地面' : '高台'} 存了 ${r.saved} 格｜现在地面 ${r.ground} / 高台 ${r.high}` }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `存地形失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'game_terrain_show',
  '查看已保存的地形统计（地面/高台各多少格）。',
  {},
  async () => {
    const s = terrainSummary();
    return { content: [{ type: 'text', text: `[地形] 地面 ${s.ground} 格｜高台 ${s.high} 格｜更新 ${s.at ?? '从未'}` }] };
  }
);

server.tool(
  'game_state',
  '判断现在是什么界面（约1秒、本地判断不花钱）：battle=战斗中 / story=剧情 / loading=加载 / 其它=库里学过的标签。返回 unknown 时用 game_state_learn 教它。',
  { window: z.string().optional().describe('窗口标题（默认 明日方舟）') },
  async ({ window: winTitle }) => {
    try {
      const s = await gameState({ window: winTitle ?? '明日方舟' });
      const hint = s.label === 'battle' ? '可以 game_tiles / 点击 / 放干员'
        : s.label === 'story' ? '点屏幕推进或点跳过'
        : s.label === 'loading' ? '等几秒再判断'
        : s.label === 'unknown' ? '用 game_state_learn("标签") 教它这是什么界面'
        : '按这个界面的常规操作来';
      return { content: [{ type: 'text', text: `[界面] ${s.label}（最近: ${s.best} 距离 ${s.dist}）\n${hint}` }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `判断失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'game_state_learn',
  '自学：把当前界面记成某个标签（比如 formation 编队 / menu 主界面 / result 结算 / shop 商店）。以后 game_state 就能认出它。',
  {
    label: z.string().describe('标签名，建议用英文短语，如 formation / menu / result / shop'),
    note: z.string().optional().describe('备注（可选）'),
  },
  async ({ label, note }) => {
    try {
      const r = await learnState(label, note ?? '');
      const dists = Object.entries(r.dists || {}).map(([k, v]) => `${k}=${v}`).join(' ');
      return { content: [{ type: 'text', text: `[自学] 「${label}」已记（该类 ${r.samples} 个样本）\n与其他类距离：${dists}` }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `学习失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'game_state_list',
  '看界面库里已经学会哪些界面、各有多少样本。',
  {},
  async () => {
    const l = await listStates();
    const list = Object.entries(l.labels || {}).map(([k, v]) => `${k}×${v}`).join('  ');
    return { content: [{ type: 'text', text: `[界面库] ${list || '（空）'}（共 ${l.total ?? 0} 个样本）` }] };
  }
);

server.tool(
  'game_click_ui',
  `点游戏里固定位置的按钮（按窗口比例算坐标，不会点歪；点完会验证画面有没有变化，没变化就微调位置重试）。可用：${Object.keys(UI).join('、')}`,
  {
    name: z.enum(Object.keys(UI)).describe('要点的按钮'),
  },
  async ({ name }) => {
    try {
      const r = await clickUi(name);
      if (!r.ok) return { content: [{ type: 'text', text: `[点击] 「${name}」没效果：${r.hint}` }], isError: true };
      const tried = (r.attempts || []).map((a) => `${a.x},${a.y}(${a.diff})`).join(' ');
      return { content: [{ type: 'text', text: `[点击] 「${name}」→ (${r.x},${r.y}) 画面变化 ${r.diff ?? '未验证'}\n尝试记录：${tried}` }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `点击失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'game_skills',
  '找出所有「技能已就绪」的按钮坐标（红色爆发图标 + 绿色 READY 条，约1秒）。开技能就点这里给的坐标，不要用鼠标在屏幕上一点点挪着找。**⚠️ 这个键只属于你「点中的那个已部署干员」**：所以先点目标干员，中间别去点未部署的干员（右边技能键不会跟着变，会开错人）。技能机制详见 game_doc(name="skills")。',
  { window: z.string().optional().describe('窗口标题（默认 明日方舟）') },
  async ({ window: winTitle }) => {
    try {
      const r = await gameSkills({ window: winTitle ?? '明日方舟' });
      if (!r.count) return { content: [{ type: 'text', text: '现在没有技能就绪的按钮（或者不在战斗界面）。' }] };
      const list = r.skills.map((s) => `#${s.n} (${s.x},${s.y})`).join('  ');
      return { content: [{ type: 'text', text: `[技能] ${r.count} 个就绪：${list}\n直接 mouse_control 点它。` }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `技能识别失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'game_tap_text',
  '按文字找按钮并点击（OCR 全文找，找到就点，点完验证画面变化）。适合 SKIP / 跳过 / 确认 / 开始行动 这类有文字按钮。截图时会把游戏窗口切到前台，所以不会点到别的窗口上。',
  {
    text: z.string().describe('要点的文字，如 SKIP、跳过、确认、开始行动'),
  },
  async ({ text }) => {
    try {
      const r = await tapText(text);
      if (!r.ok) return { content: [{ type: 'text', text: `没找到「${text}」：屏幕上可能没有这个按钮，或者字体太艺术 OCR 认不出（那就用 game_click_ui 点固定按钮）。` }], isError: true };
      return { content: [{ type: 'text', text: `[点击] 「${r.text}」@(${r.x},${r.y}) 置信 ${Math.round(r.conf)}%｜画面变化 ${r.changed}` }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `找按钮失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'game_map',
  '查关卡地图（MAA 离线数据集，约 1 秒）：传 stageId（如 a001_01）或代号（如 GT-1），返回文字棋盘。符号：. 地面 / H 高台 / x 墙 / 空格 不可放 / S 敌人出生点 / E 蓝门。',
  {
    query: z.string().describe('关卡 stageId（如 a001_01）或代号（如 GT-1）'),
  },
  async ({ query }) => {
    try {
      const j = await gameMap(query);
      return { content: [{ type: 'text', text: `[地图] ${j.code ?? ''} ${j.name ?? ''}（${j.stageId}）${j.width}x${j.height}\n` + '```\n' + j.map + '\n```' }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `查地图失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

await server.connect(new StdioServerTransport());/** 2026-11-24：游戏自动化总开关（开关面板「游戏自动化」那一格）。
 *  读的是仓库 config.json 的 control.gameAuto；缺省视为开。关掉时所有**动作类**游戏工具直接拒绝。 */
function gameAutoEnabled() {
  try {
    const c = JSON.parse(fs.readFileSync(new URL('../config.json', import.meta.url), 'utf8'));
    return c?.control?.gameAuto !== false;
  } catch { return true; }
}
const GAME_AUTO_OFF = { content: [{ type: 'text', text: '游戏自动化总开关是关的（开关面板里那个「游戏自动化」）。要玩先让主人在 http://127.0.0.1:3100/switches 打开它。' }], isError: true };

