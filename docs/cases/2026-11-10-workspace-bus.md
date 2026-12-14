# 2026-11-10 · 肥鱼 ↔ 工作区双向通道（主人闸门版）

## 1. 需求（主人原话要点）

她在**私聊**里被主人要求后，能把任务直接投给工作区的一个 DSH 会话执行（可跑命令、改代码），结果回到她手里。
闸门必须**服务端硬拦**：只放行 `key === private:<ownerQQ>` 且本轮唤醒原因 ∈ `private|poke` 的调用；
群聊、别人私聊、主动冒泡、定时唤醒一律拒绝，且拒绝要回人话 + 写日志。

## 2. 链路（完整逻辑）

```
主人在 QQ 私聊说「让她改 xxx」
  → SnowLuma → 桥接：private 唤醒（reason='private'）
  → DSH 会话里她看到 workspace_ask 工具
  → MCP workspace_ask(task, token) → POST /api/workspace/ask
  → 桥接闸门：token→会话、key 必须 private:<ownerQQ>、reason ∈ {private,poke}、30 分钟内
  → 建 job（state/workspace-bus/jobs/<uuid>.json）→ 后台队列
  → 工作区会话（写一次 session.json，cwd=仓库根）收到 prompt
  → 轮次结束收集答案 → job.status=done / failed（超时 180s 也写人话）
  → 她用 workspace_inbox 取结果 → 回给主人
```

## 3. 改动清单

| 文件 | 改了什么 |
| --- | --- |
| `src/workspace-bus.js`（新） | 闸门纯函数 + 任务模型（19 项单测） |
| `src/bridge.js` | ① import；② `deliverPromptNow` 记录 `lastWakeReason/lastWakeAt`；③ 状态序列化加 `lastWakeAt`（3 处）；④ 工作区会话/任务队列（复用 `learnerSessions`/`waitLearnerTurn`）；⑤ 端点 `POST /api/workspace/ask`、`GET /api/workspace/inbox`；⑥ agent 白名单放行 `/api/workspace/`；⑦ `loadConfig` 增加 `workspaceBus` 段 |
| `src/mcp-snowluma-safe.js` | 两个工具 `workspace_ask` / `workspace_inbox` + 开关映射 |
| `config.json` | `socialV2.tools.workspaceAsk/workspaceInbox=true`；`workspaceBus{...}` |
| `scripts/test-workspace-bus.mjs` | 闸门 9 条（含 8 条拒绝/边界）+ 任务模型，共 19 项 |

## 4. 冲突分析（grep 结果）

| 被影响方 | 检查结果 |
| --- | --- |
| `sendWakePromptV2` / `deliverPromptNow` | 新增两个字段写入，不影响原逻辑；`lastWakeReason` 字段原本存在但从未被写入（死字段），现在开始有值 |
| `social-v2.json` 序列化 | 只加 `lastWakeAt`，旧文件缺字段时读成 `undefined` → 闸门判 `WS_REASON_STALE`，安全 |
| 黑话学习 | 复用了 `learnerSessions`/`waitLearnerTurn`，但用独立 session id 与队列；互不干扰 |
| 控制台鉴权 | 只增加 `agentAllowed` 白名单一项 `/api/workspace/`；其余端点不变 |
| MCP 工具表 | 新增 2 个工具；`tools.workspaceAsk=false` 时不会注册（沿用 flag 机制） |
| 既有配置 | `workspaceBus` 为新增顶层键；`loadConfig` 显式合并，缺省值兜底 |

## 5. 遗漏/本次不做（明确说）

- **不做**群聊入口、不做远程/跨机器访问。
- **不做**流式进度推送：任务只能 pending/running/done/failed 四态，`inbox` 轮询。
- **不做**多工作区/多仓库：只有一个 `workspaceBus.cwd`。
- **不做**任务取消接口（本次范围外）。
- **未验证**：`standard` preset 下工作区会话是否有权限跑命令（取决于 DSH 会话权限；失败会写人话错误）。

## 6. 验证

```bash
node scripts/test-workspace-bus.mjs     # 19 项
npm run test:audit                      # 不回归
curl -s -X POST http://127.0.0.1:3100/api/workspace/ask \
  -H "x-console-token: <token>" -H "x-agent-call: 1" -H "x-agent-token: <群会话 token>" \
  -H "content-type: application/json" -d '{"task":"x","key":"group:123456789"}'
# 预期：403 {ok:false, code:"WS_NOT_OWNER_PRIVATE", error, hint}
```

## 7. 回滚

- `src/bridge.js` → `_backups/bridge.js.after-proactive-1109192759`（本功能前的版本）
- `src/mcp-snowluma-safe.js` → 0.8.9 原始文件（新增代码集中在两个 `server.tool` 块与 flag 两行，可手工删）
- `config.json` → `_backups/config.json.bak-rollbackstop-1109184616` 之前的状态 + 本次新增两个 flag 可关闭
- 工作区状态：`state/workspace-bus/` 整个目录可删（无外部依赖）

## 8. 验收状态

| # | 项 | 状态 |
| --- | --- | --- |
| 1 | 主人私聊派活 → 工作区执行 → 结果回来 | ⏳ 待主人私聊实测 |
| 2 | 群聊调用被拒 + 人话 | ✅ curl 实测 |
| 3 | proactiveCheck 自调被拒 | ✅ 单测（真机待一次主动唤醒后验） |
| 4 | 超时回"超时" | ✅ 单测（`humanJobError`） |
| 5 | 每次调用有审计 | ✅ `state/workspace-bus/audit.jsonl` |
| 6 | ≥8 条闸门单测 + audit 不回归 | ✅ 19 项 |
