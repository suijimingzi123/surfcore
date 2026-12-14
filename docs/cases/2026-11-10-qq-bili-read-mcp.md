# QQ 侧助手拿不到 B站 能力（B站 只有 CLI，没有 MCP 入口）

## 现象

- 主人在 QQ 私聊里问 B站 的事，肥鱼回：
  「我手上这些工具里没有能进 B站 的口子，能搜网页、能翻方舟剧情，就是摸不到那边。」
- 群里让它看一条视频 / 读评论 / 看动态，它只能说没有工具。
- 对比：B站 侧本身是好的 —— `bili.mjs session` 凭据有效（账号「找到一只肥鱼出来」，mid 350704280），
  B站生物钟会话 `bili-whale-char-mvtlbkwp` 一直在跑（`plugin.log` 里每 60s 有 tick）。
  ⇒ 不是 cookie 过期、不是 UID 没填、不是模块缺失。

## 环境

| 项 | 值 |
| --- | --- |
| 系统 / DSH | Windows 11 / DSH 0.2.1-rc.5（profile `desktop`） |
| SurfCore | 0.8.9（junction：`~/.dsh/plugins/surfcore` → 本工作区 `plugins/surfcore`） |
| 模式 | `reserved2`（二代仿真）→ QQ 会话用 `qq-chat-v2` preset |
| 沙箱 | 本会话 `workspace-write`（影响"验证"一节：不能 spawn 子进程） |

## 根因

**不是缺模块、不是缺凭据，是"B站 能力存在、但没有挂到 QQ 会话"——缺的是 MCP 入口。**

1. QQ 的两个 preset（`qq-chat` / `qq-chat-v2`）只挂：
   `persona` / `tool-web`（search=false、fetch=false）/ `tool-ask-user` / `tool-todo` /
   `qq-tool-restrict` / `compaction`。**没有任何本地执行工具**（铁律 L7）。
2. `qq-tool-restrict.mjs` 执行期白名单只放行 `mcp__snowluma__` / `mcp__snowluma-host__` /
   `mcp__web-search-safe__` 三个前缀 + `ask_user_question` / `todo_write`。
3. DSH profile 里只挂了三个 MCP server（`snowluma` / `snowluma-host` / `web-search-safe`，
   另有手挂的 `story-safe`），**没有任何 B站 命名空间**。
4. B站 的全部能力是 CLI：`plugins/surfcore/tools/bili.mjs`（session / video / debrief /
   comment-digest / search / watch-history …）。它只有"B站生物钟"那个
   `danger-full-access` 会话能跑；QQ 会话既没有 `pwsh`、也没有 bili 工具。

## 完整逻辑（给用户看的那一遍）

- **链路**：QQ 消息 → `src/bridge.js` → DSH `sessionController`（qq-chat-v2 preset）
  → 模型可见的工具 = preset 自挂工具 + 全局 MCP 工具；模型调工具 → MCP server（stdio）。
  B站 CLI 是另一个进程，只能由 B站生物钟会话（`plugins/surfcore/lib/scheduler.js`）用 `pwsh` 启动。
- **机制**：`qq-tool-restrict` 在**注册期**用 `tools.restrict` 把本地工具从 schema 里隐藏、
  在**执行期**用 `tools.guard` 精确白名单兜底（2026-09 实测 `working_directory` 被拒即此）。
  所以"给 QQ 开 pwsh"不可行；要加能力，只能加一个白名单里已有的 MCP 命名空间下的工具。
- **爆炸半径**：新增 1 个 MCP server 的工具注册（进程数不变，仍是 `snowluma-host` 那个）；
  读者 = 所有 QQ 会话 + 工作区会话；全部只读 GET，不碰密钥输出、不写用户数据、不花钱。
- **取舍**：
  | 路线 | 收益 | 成本 | 风险 | 结论 |
  | --- | --- | --- | --- | --- |
  | A 新开 `bili-read` server | 命名干净 | 改 setup-dsh + profile + 守卫 + 4 处文档 + 重启 | profile 重写面大 | 先不选 |
  | B 挂进已有 `snowluma-host` | 只重启 DSH 就生效；前缀已放行 | server 职责变宽 | 低（只读） | **选 B** |
  | C 给 QQ 开 `pwsh` | 什么都能干 | 0 | 违反 L7，等于把整台机器交给群友 | 拒绝 |
  | D 用 `workspace_ask` 派给工作区 | 0 代码 | 异步、只有主人私聊、每次起一个完整 agent | 慢/贵 | 留作兜底 |
- **生效与重启**：DSH 的 MCP 客户端在**启动时**拉工具清单并 spawn server；
  改完必须**重启 DSH**。QQ 桥接本身不用重启。

## 修法

- 新增 `src/bili-read-tools.js`：四个只读工具 + `registerBiliReadTools(server)`。
  - `bili_me`：nav（自己的昵称/mid/等级/硬币/VIP）
  - `bili_video`：view + tags（标题/UP/分区/时长/播放/弹幕/评论/简介/标签）
  - `bili_comments`：`x/v2/reply`（热度/时间、页码 1~5、每页 ≤20、楼中楼前 3 条）
  - `bili_dynamics`：`feed/space`（默认自己，mid 可选，≤20 条）
  - 全部只读 GET；凭据只经 `src/bili-api.js#loadBiliAccount()` 读，不回显；
    错误统一 `{ok:false, code, error, hint}`；返回体积有硬上限。
- `src/mcp-host-server.js`：`registerBiliReadTools(server)`，头注释说明为什么挂这里、什么情况下拆出去。
- `scripts/test-mcp-bili-read.mjs`：离线断言注册面 + 失败路径；`--live` 真读。
- `scripts/test-audit.mjs`：把新测试加进门禁。
- 文档：`docs/guides/AGENT-TOOLS-AND-PRESETS.md`、`docs/guides/SECURITY_BASELINE.md`、`README.md`。

**回滚**：删掉 `mcp-host-server.js` 里的 `registerBiliReadTools(server)` 与 import 即可；
`bili-read-tools.js` 留着不加载也无副作用。不需要改 profile / 数据库。

## 验证

- 自动化（离线）：

  ```text
  node scripts/test-mcp-bili-read.mjs
  ✅ bili-read 通过（离线）
  ```

- 真实只读调用（`--live`，贴 `bili_me` 原始返回）：

  ```json
  {
    "ok": true,
    "loggedIn": true,
    "account": { "name": "找到一只肥鱼出来", "mid": "350704280", "level": 5, "coins": 1927.6, "vip": true },
    "configured": { "selfMid": "350704280", "selfName": "找到一只肥鱼出来" }
  }
  ```

  另外三个工具也都返回 `ok:true`（`bili_video` 读到 BV1og411W7Q2 的标题/UP/播放 12033/评论 4；
  `bili_comments` 读到 4 条热评；`bili_dynamics` 读到自己的 3 条动态）。

- **真实 MCP 协议**（用 PowerShell 管道喂 JSON-RPC，等价于 DSH 的 stdio 客户端）：

  ```text
  TOOLS: snowluma_status, bili_me, bili_video, bili_comments, bili_dynamics
  CALL RESULT:
  { "ok": true, "bvid": "BV1og411W7Q2", "aid": 519929774, "title": "YY是什么梗", ... }
  ```

- 全量门禁：`node scripts/test-audit.mjs` → **150/158**。
  8 个失败全部是本会话沙箱限制，与本次改动无关：
  `test-audit-setup` / `test-qq-model-view` / `test-bili-prefix-config` / `test-bili-state-paths` /
  `test-update-apply-result` / `test-update-version-fallback` 报 `spawn EPERM`；
  `test-release-manifest` / `test-release-manifest-verify` 报 `spawnSync git EPERM`（本机 PATH 没有 git）。

- **没验证到的部分（老实写）**：运行中的 QQ 会话里肥鱼真的看到并会调用这四个工具
  —— 工具已按 DSH 的 spawn 方式加载并列出来了，但 MCP 工具清单是 DSH **启动时**拉的，
  必须重启 DSH 才会进已有会话。

## 遗留 / 后续

- 重启 DSH 后，在 QQ 里让肥鱼试一次「看下 BV1og411W7Q2 讲什么」。
- 写操作（评论/点赞/发动态）这次**没有**开；要开得另做审批链（不能直接复用只读入口）。
- 提示词没加"你有 B站 工具"的说明：工具描述已足够；若实测她不用，再补 persona 并重生成 preset patch。
- 若 B站 读工具增长到 >6 个，按文件头注释拆独立 `bili-read` server（那时再动 setup-dsh/守卫/文档）。
