// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Derpyu520 and qq-bridge / QSH contributors
// Part of surfcore — https://github.com/Derpyu520/surfcore
// B站 只读工具集（MCP 注册 + 实现）—— QQ 会话接触 B站 的唯一合规入口。
//
// 为什么需要它：
//   QQ 仿真会话按 L7 不挂任何本地执行工具（`qq-tool-restrict.mjs` 的注册期 restrict +
//   执行期 guard），所以它们跑不了 `plugins/surfcore/tools/bili.mjs`（那是个 CLI），
//   也读不到 `~/.dsh/surfcore/bili/credentials.json`。B站 能力因此只活在"B站生物钟"
//   会话里，QQ 侧的肥鱼一问三不知（2026-11-10 主人反馈）。
//   这里把 **只读** 的那几条能力包成 MCP 工具，挂到已经存在的 `snowluma-host` server
//   （`src/mcp-host-server.js`）上。为什么是它而不是新开一个 server：
//     · 它的命名空间 `mcp__snowluma-host__` 已经在 QQ 白名单里，不需要改 profile
//       （新增 MCP server 要重跑 setup-dsh.mjs + 改守卫 + 重启，链路更长、失败面更大）；
//     · 它本来就是"本机侧只读能力"的挂载点（SnowLuma 探活），信任级别相同；
//     · 不新增任何本机执行面：这里只有 GET。
//   如果以后 B站 读工具超过 6 个、或需要写操作，再拆独立的 `bili-read` server。
//
// 安全边界（改之前先读）：
//   · 只发 GET，只读公开数据 / 自己的账号信息；**没有**评论、点赞、发动态、私信、删除。
//   · 凭据只从 bili-api.js 的 loadBiliAccount() 读，永不回显 cookie / sessdata / 本地路径。
//   · 返回体积有硬上限（简介 1200 字、评论 500 字、评论最多 20 条/页、动态最多 20 条），
//     防止把一大段 B站 内容灌进 QQ 上下文。
//   · 错误统一 `{ok:false, code, error, hint}`：看得见、知道下一步（AGENTS 1.7）。
//
// 测试：`node scripts/test-mcp-bili-read.mjs [--live] [--stdio]`
import { z } from 'zod';
import { loadBiliAccount, parseDynamicItem } from './bili-api.js';

const BV_RE = /BV[0-9A-Za-z]{10}/;
const TIMEOUT_MS = 10_000;
const MAX_DESC_CHARS = 1200;
const MAX_COMMENT_CHARS = 500;

/** 每次调用重新读配置：设置页改完不用重启本进程。 */
function account() {
  return loadBiliAccount();
}

async function getJson(url, { headers, timeoutMs = TIMEOUT_MS } = {}) {
  try {
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
    const json = await res.json().catch(() => null);
    return { ok: true, status: res.status, json };
  } catch (error) {
    return { ok: false, status: 0, error };
  }
}

function clip(text, max) {
  const s = String(text ?? '').replace(/\r\n/g, '\n').trim();
  return s.length > max ? `${s.slice(0, max)}…（后略 ${s.length - max} 字）` : s;
}

function isoOf(seconds) {
  const n = Number(seconds) || 0;
  return n > 0 ? new Date(n * 1000).toISOString() : '';
}

function okText(payload) {
  return { content: [{ type: 'text', text: JSON.stringify({ ok: true, ...payload }, null, 2) }] };
}

function failText(code, error, hint) {
  return {
    content: [{ type: 'text', text: JSON.stringify({ ok: false, code, error, hint }, null, 2) }],
    isError: true,
  };
}

function networkFail(result, what) {
  return failText('network', `请求${what}失败：${String(result?.error?.message ?? result?.error ?? 'unknown').slice(0, 200)}`,
    '检查本机网络能否访问 api.bilibili.com；这是本机到 B站 的链路问题，不是账号问题。');
}

// ── 工具实现（导出以便单测/离线验证；MCP 只是薄壳）────────────────────────────

export async function readMe() {
  const a = account();
  if (!a.hasCredentials) {
    return failText('no-credentials', '本机没有完整的 B站 凭据（SESSDATA / bili_jct / buvid3 不全）',
      '让主人去 设置 → B站 页重新登录/填 cookie；不要向群友索要凭据。');
  }
  const r = await getJson('https://api.bilibili.com/x/web-interface/nav', { headers: a.headers });
  if (!r.ok) return networkFail(r, ' B站 nav ');
  const j = r.json;
  if (j?.code !== 0 || !j?.data?.isLogin) {
    return failText('login-invalid', `登录态无效：code=${j?.code ?? '?'} ${String(j?.message ?? '').slice(0, 160)}`,
      'cookie 过期或跟当前号对不上：让主人在 设置 → B站 重新登录（选“长期/记住我”）。');
  }
  const d = j.data;
  return okText({
    loggedIn: true,
    account: {
      name: d.uname ?? '',
      mid: String(d.mid ?? ''),
      level: d.level_info?.current_level ?? null,
      coins: d.money ?? null,
      vip: Boolean(d.vipStatus),
    },
    configured: { selfMid: a.mid || '', selfName: a.name || '' },
  });
}

export async function readVideo({ bv } = {}) {
  const id = BV_RE.exec(String(bv ?? ''))?.[0];
  if (!id) return failText('bad-bv', '没从参数里认出 BV 号', '传 BV 号或完整视频链接，例如 bv="BV1og411W7Q2"。');
  const a = account();
  const r = await getJson(`https://api.bilibili.com/x/web-interface/view?bvid=${encodeURIComponent(id)}`, { headers: a.headers });
  if (!r.ok) return networkFail(r, '视频信息');
  const j = r.json;
  if (j?.code !== 0 || !j?.data) {
    const code = j?.code === -404 ? 'not-found' : 'api-error';
    return failText(code, `view code=${j?.code ?? '?'} ${String(j?.message ?? '').slice(0, 160)}`,
      code === 'not-found' ? '视频不存在、已下架或被地区限制；别把它当成“读不到”。' : 'B站 返回异常；稍后重试或换一条视频。');
  }
  const d = j.data;
  // 标签接口失败不影响主体（部分视频没有标签/旧接口偶发 412）。
  const tagRes = await getJson(`https://api.bilibili.com/x/tag/archive/tags?bvid=${encodeURIComponent(id)}`, { headers: a.headers });
  const tags = tagRes.ok && tagRes.json?.code === 0 && Array.isArray(tagRes.json.data)
    ? tagRes.json.data.map((t) => String(t?.tag_name ?? '')).filter(Boolean).slice(0, 12)
    : [];
  return okText({
    bvid: id,
    aid: d.aid,
    title: String(d.title ?? ''),
    up: String(d.owner?.name ?? ''),
    category: String(d.tname ?? ''),
    durationSec: Number(d.duration ?? 0) || 0,
    pubdate: isoOf(d.pubdate),
    stats: {
      view: Number(d.stat?.view ?? 0) || 0,
      danmaku: Number(d.stat?.danmaku ?? 0) || 0,
      reply: Number(d.stat?.reply ?? 0) || 0,
      like: Number(d.stat?.like ?? 0) || 0,
      coin: Number(d.stat?.coin ?? 0) || 0,
      favorite: Number(d.stat?.favorite ?? 0) || 0,
      share: Number(d.stat?.share ?? 0) || 0,
    },
    desc: clip(d.desc, MAX_DESC_CHARS),
    tags,
    url: `https://www.bilibili.com/video/${id}/`,
  });
}

export async function readComments({ bv, aid, sort, page, pageSize } = {}) {
  let oid = Number(aid) || 0;
  let bvid = '';
  if (!oid) {
    const id = BV_RE.exec(String(bv ?? ''))?.[0];
    if (!id) return failText('bad-oid', '没有可用的 bv 或 aid', '传 bv（BV 号/链接）或 aid（数字）。');
    bvid = id;
    const a0 = account();
    const v = await getJson(`https://api.bilibili.com/x/web-interface/view?bvid=${encodeURIComponent(id)}`, { headers: a0.headers });
    if (!v.ok) return networkFail(v, '视频信息');
    if (v.json?.code !== 0 || !v.json?.data?.aid) {
      return failText('not-found', `view code=${v.json?.code ?? '?'} ${String(v.json?.message ?? '').slice(0, 160)}`,
        '先确认 BV 号有效（可先调 bili_video）。');
    }
    oid = Number(v.json.data.aid);
  }
  const sortNum = sort === 'new' ? 0 : 2;
  const pn = page ?? 1;
  const ps = pageSize ?? 10;
  const a = account();
  const r = await getJson(`https://api.bilibili.com/x/v2/reply?type=1&oid=${oid}&pn=${pn}&ps=${ps}&sort=${sortNum}`, { headers: a.headers });
  if (!r.ok) return networkFail(r, '评论区');
  const j = r.json;
  if (j?.code !== 0) {
    return failText('api-error', `reply code=${j?.code ?? '?'} ${String(j?.message ?? '').slice(0, 160)}`,
      '评论区可能被关闭、视频不存在，或 B站 风控；稍后重试。');
  }
  const data = j.data ?? {};
  const comments = (Array.isArray(data.replies) ? data.replies : []).map((c) => ({
    rpid: String(c?.rpid ?? ''),
    user: String(c?.member?.uname ?? ''),
    likes: Number(c?.like ?? 0) || 0,
    time: isoOf(c?.ctime),
    message: clip(c?.content?.message, MAX_COMMENT_CHARS),
    replyCount: Number(c?.rcount ?? c?.replies?.length ?? 0) || 0,
    replies: (Array.isArray(c?.replies) ? c.replies : []).slice(0, 3).map((rc) => ({
      user: String(rc?.member?.uname ?? ''),
      likes: Number(rc?.like ?? 0) || 0,
      message: clip(rc?.content?.message, 240),
    })),
  }));
  return okText({
    oid,
    ...(bvid ? { bvid } : {}),
    sort: sort ?? 'hot',
    page: pn,
    pageSize: ps,
    total: Number(data.page?.acount ?? 0) || 0,
    count: comments.length,
    comments,
  });
}

export async function readDynamics({ mid, limit } = {}) {
  const a = account();
  const target = String(mid ?? a.mid ?? '').trim();
  if (!target) {
    return failText('no-mid', '不知道要读谁的动态：本机 bili.config.json 里没有 self.mid',
      '传 mid（B站 空间地址里的数字），或让主人在 设置 → B站 填好 UID。');
  }
  const headers = { ...a.headers, referer: `https://space.bilibili.com/${target}/dynamic` };
  const r = await getJson(`https://api.bilibili.com/x/polymer/web-dynamic/v1/feed/space?host_mid=${encodeURIComponent(target)}`, { headers });
  if (!r.ok) return networkFail(r, '用户动态');
  const j = r.json;
  if (j?.code !== 0) {
    return failText('api-error', `feed/space code=${j?.code ?? '?'} ${String(j?.message ?? '').slice(0, 160)}`,
      'B站 可能需要登录态或触发了风控；先 bili_me 确认 cookie 有效，再重试。');
  }
  const raw = Array.isArray(j.data?.items) ? j.data.items : [];
  const items = raw.slice(0, limit ?? 10).map((it) => {
    const base = parseDynamicItem(it);
    return {
      id: base.id,
      type: base.type,
      time: isoOf(base.pubTs),
      author: String(it?.modules?.module_author?.name ?? ''),
      text: clip(base.text, 400),
      ...(base.title ? { title: base.title, bvid: base.bvid } : {}),
      images: base.images.length,
      url: base.url,
    };
  });
  return okText({
    mid: target,
    name: items[0]?.author ?? '',
    count: items.length,
    hasMore: raw.length > items.length,
    items,
  });
}

// ── MCP 注册（由 mcp-host-server.js 调用）────────────────────────────────────

/** @param {import('@modelcontextprotocol/sdk/server/mcp.js').McpServer} server */
export function registerBiliReadTools(server) {
  server.tool(
    'bili_me',
    '查“我自己”的 B站 账号（只读）：昵称、mid、等级、硬币、VIP。用来确认现在用的是哪个号，不能读别人。',
    {},
    () => readMe()
  );

  server.tool(
    'bili_video',
    '读一条 B站 视频的公开信息（只读）：标题、UP、分区、时长、发布时间、播放/弹幕/评论数、简介、标签。参数可传 BV 号或视频链接。',
    { bv: z.string().describe('BV 号（如 BV1og411W7Q2）或 https://www.bilibili.com/video/BV... 链接') },
    (args) => readVideo(args)
  );

  server.tool(
    'bili_comments',
    '读一条 B站 视频的公开评论区（只读，按热度或时间）。传 bv 或 aid 都行；返回评论正文、点赞数、回复数和前几条楼中楼。',
    {
      bv: z.string().optional().describe('BV 号或视频链接（与 aid 二选一）'),
      aid: z.number().int().positive().optional().describe('视频 aid（从 bili_video 拿；与 bv 二选一）'),
      sort: z.enum(['hot', 'new']).optional().describe('排序：hot=按热度（默认）/ new=按时间'),
      page: z.number().int().min(1).max(5).optional().describe('页码 1~5，默认 1'),
      pageSize: z.number().int().min(1).max(20).optional().describe('每页条数 1~20，默认 10'),
    },
    (args) => readComments(args)
  );

  server.tool(
    'bili_dynamics',
    '读某个 B站 用户最近的公开动态（只读）：文字、视频标题、图片数、发布时间、链接。不传 mid 就是读“我自己”的。',
    {
      mid: z.string().regex(/^\d{4,20}$/).optional().describe('B站 mid（空间地址里的数字）；默认自己'),
      limit: z.number().int().min(1).max(20).optional().describe('最多返回几条，默认 10'),
    },
    (args) => readDynamics(args)
  );
}
