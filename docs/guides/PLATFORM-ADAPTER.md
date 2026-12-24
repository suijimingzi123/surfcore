# 平台适配器：不要绑死 SnowLuma（2026-12-19）

> 背景：现在（以及以后）用户可能用别的 OneBot 实现（NapCat、Lagrange、其他）。
> 代码如果写死 SnowLuma 的路径/进程/接口，别人下载了也用不了。
> 目标：**换平台 = 换一个 adapter + 配置**，不是改核心代码。

## 原则

1. **协议层只认 OneBot v11**：通用接口来自协议，不来自某家产品。
2. **平台私有能力降级为可选项**：启动器/扫码登录/账号加载/SnowLuma WebUI —— 有就用，没有也能运行。
3. **配置向后兼容**：旧 `snowluma` 配置照常读；新 `onebot` 别名并存，逐步迁移。
4. **不改行为的第一步**：先把调用收口到接口，实现仍指向 SnowLuma；之后再换实现。

## 现状耦合（大致）

| 位置 | 耦合 |
|---|---|
| `src/bridge.js` | 281 处 snowluma/onebot 字样；地址/鉴权/发消息/事件处理散在其中 |
| `plugins/surfcore/lib/index.js` | 160 处：启动、状态、桥接控制 |
| `plugins/surfcore/lib/client.js` | 81 处：设置页、启动/登录/安装 SnowLuma |
| `snowluma-install.js` / `snowluma-conn.js` | SnowLuma 安装、WebUI 连接、账号加载 |
| `mcp-snowluma-safe.js` / `mcp-host-server.js` | QQ 工具名与 OneBot 调用 |

## 适配器接口草案（OneBot v11）

核心只需要这些方法：

```
sendPrivateMessage(userId, message)
sendGroupMessage(groupId, message)
sendPoke(target)
getLoginInfo()
getGroupList() / getGroupMembers(groupId)
getGroupHistory(groupId, count)
getFriendList()
setGroupBan? / recallMessage? （按需）
```

事件：OneBot 事件 → 内部标准 inbound：

```
{ platform:'onebot', channelId, senderId, senderName, text, at, messageId,
  atSelf:boolean, quoteSelf:boolean, media:[...] }
```

差异要在 adapter 内吃掉：消息段格式（segment vs CQ 码）、at/图片/语音/文件、token 头、正向/反向 WS、HTTP 地址。

SnowLuma 专属（optional）：

```
launch / install / webui / loadAccount / QR login …
```

## 配置兼容

```
旧：  config.snowluma = { httpUrl, accessToken, ... }   ← 照常读
新：  config.onebot   = { httpUrl, accessToken, ... }   ← 平台无关命名
规则：读 onebot 优先，snowluma 兜底；设置页可二选一/帮助迁移
```

## 迁移步骤（先不执行）

```
0. 文档：告诉用户“支持任意 OneBot v11 实现；SnowLuma 只是推荐/自带安装的那个”
1. 抽 provider 层：src/platform/onebot-client.js（只做 HTTP/WS + 方法名映射）
2. mcp-snowluma-safe → 改名/别名（工具名保持 qq_* 兼容；底层走 provider）
3. bridge 里的 snowluma 调用改走 provider（行为不变）
4. SnowLuma 启动/安装/扫码/账号加载 → plugins/surfcore/lib/platforms/snowluma-adapter（optional）
5. 配置：加 onebot，保留 snowluma 兼容；UI 增加“平台”选择
6. 用假的 OneBot HTTP/WS 服务跑测试（无需真的连 QQ）
```

## 用户怎么知道

- README 写清楚：支持 OneBot v11 实现列表（自己接的也行），SnowLuma 只是其中一种；
- 安装指南给“不用 SnowLuma 时怎么填 OneBot 地址/令牌”的最短步骤；
- 设置页里每条 SnowLuma 专属选项旁标注“可选（仅 SnowLuma）”。

## 测试（建议）

- 假 OneBot server：sendPrivate/sendGroup 参数正确、token 校验、断线重连
- 换 provider 后核心 bridge 的 inbound/outbound 行为不变
- 配置兼容：只有 snowluma 旧配置 → 能启动；只有 onebot 新配置 → 能启动


## 进展（2026-12-21，第 1 步）

- 已加 `src/platform/onebot-client.js`：纯 Node 的 OneBot v11 HTTP 客户端
  (getLoginInfo/getGroupList/sendPrivateMessage/sendGroupMessage/sendPoke/…)
- 配置兼容已做：`config.onebot` 优先，`config.snowluma` 旧名兜底（httpUrl/accessToken 兼容别名）
- 测试 `scripts/test-onebot-client.mjs`：假 OneBot 服务、鉴权头、失败码、配置兼容
- 尚未改 bridge/MCP（下一步才接）；现有行为不变


## 进展（2026-12-21，宿主 OS 层）

- 新增 `src/platform/paths.js`：homeDir / dshHome / surfcoreHome / stateDir /
  characterStoreDir / safeJoin / toPosix / platformLabel（纯 Node、可注入 env/osHome/platform）
- 测试 `scripts/test-platform-paths.mjs`
- 尚未替换旧代码里的固定路径（下一步逐步接入）


## 换别的 OneBot 实现怎么用（当前进度）

```
config.json 里加（或改）：
"onebot": {
  "wsUrl": "ws://127.0.0.1:3001",
  "httpUrl": "http://127.0.0.1:3000",
  "accessToken": "你的 token"
}
```

- 有 onebot 就用 onebot；没有就继续读旧的 snowluma 配置（向后兼容）
- 你的平台（NapCat / Lagrange / 其他 OneBot v11）需要开：
  **正向 WebSocket**（事件）和 **HTTP API**（发送/查询），token 与 config 一致
- SnowLuma 专属功能（启动器/扫码登录/账号加载/WebUI/端点自动发现）不需要；
  设置页里它们只是不可用，不影响收发消息
- 发送与事件目前仍走 @snowluma/sdk 的 OneBot 协议客户端（它本身是 OneBot 实现，不是 SnowLuma 专属服务）
- 只对假 OneBot HTTP 服务做过测试；真实第三方平台尚未实测


## 进展（2026-12-21，事件通道验证）

- 新增 `scripts/test-onebot-ws.mjs`：起一个假 OneBot v11 WebSocket 服务，
  验证 @snowluma/sdk 的 WS 客户端能连任意 wsUrl、token 通过 URL query 传、群事件能到达
  → 说明事件通道本身是 OneBot 协议，不依赖 SnowLuma 服务
- 仍未实测真实第三方实现（NapCat/Lagrange 等）；它们的 WS 鉴权方式需与 access_token/query 或兼容


## 生态现状（2026-12-21 查证）与决定

- NapCat 官方仓库（NapNeko/NapCatQQ）已于 2026-11 删除，Release 清空；
  GitHub 上只剩社区存档/复活仓（第三方恢复包，非官方原件）
- Lagrange.OneBot（v1）已归档；Lagrange V2 明确放弃 OneBot 11，改推 Milky 协议
- 少数新项目（如 revived QQbot）仍提供 OneBot 11，但很新、未经验证
- 结论：**只押 OneBot 11 不够**；协议适配层必须留成多协议（OneBot11 / OneBot12 / Milky…）

决定（2026-12-21，主人选）：

- 暂不安装真实第三方 OneBot 去登 QQ 号（社区存档二进制风险）
- 继续用假的 OneBot HTTP/WS 服务做测试（已覆盖发送、事件、配置兼容）
- 以后要接别的协议，按同一 ports 形状新增 adapter，不改 core/bridge 逻辑

## 以后加一个新协议 adapter 的接口形状

```js
// 客户端（出站）
getLoginInfo() / getStatus()
sendPrivateMessage(userId, message) / sendGroupMessage(groupId, message)
getGroupList() / getGroupMembers(groupId) / getGroupHistory(groupId, opts) / getFriendList()

// 事件（入站，统一 normalize 成）
{ platform, channelId, senderId, senderName, text, at, messageId,
  atSelf, quoteSelf, media }
```

约定：core / bridge 只认这个形状；不同协议之间的差异（消息段格式、token 方式、正/反向 WS）在 adapter 内消化。


## OneBot 12 适配器（2026-12-21，先有骨架 + 假服务测试）

- 新增 `src/platform/onebot12-client.js`：
  动作请求 POST 到配置地址（标准为 /），body 为 `{action, params, echo}`
  · getLoginInfo → get_self_info
  · sendPrivateMessage/sendGroupMessage → send_message(detail_type + user_id/group_id)
  · getGroupList / getGroupMembers / getFriendList
  · normalizeOneBot12Event：type/detail_type/self/message[] → 标准 inbound
- 注册到 adapter-registry：`onebot12`
- 使用：config 里显式写 `"adapter": "onebot12"` 再配 `onebot12.httpUrl/token`
  （只写 onebot12 段不会自动切换，避免动作名发错协议）
- 限制：bridge/MCP 工具还没按 OneBot12 的 action 名做完整映射；
  真 SnowLuma 只支持 OneBot 11，测不了真 OB12。SnowCat 等真 OB12 平台未安装。


## 真实平台实测（2026-12-21）

- 平台：LuckyLillia Bot 9.0.13（原 LLOneBot 继任；独立目录 `onebot-test/LuckyLillia`）；
  CLI zip SHA256 与 GitHub release digest 一致；用 NTQQ 协议插件 + OneBot 11 插件
- 流程：Auth Token（LuckyLillia auth）→ 绑定备用 QQ 号登录成功 → 开启 OneBot11 正向 WS/HTTP（127.0.0.1:3011 / 3010）
- 用 SurfCore 的 ports 层实测通过：
  · HTTP get_login_info / get_friend_list / get_group_list / get_status 正常
  · WebSocket 正向连接成功，收到 meta_event（心跳）
  · 真实发送一条私聊消息成功（send_private_message 返回 message_id）
- 未做：把 SnowLuma 的正式 config/bridge 切到这个平台（避免打断当前机器人）；
  只是协议层真机验证。SnowLuma 侧不受影响。
- 结论：OneBot 11 实现的“正向 WS + HTTP”通用路径在真实第三方平台上可用。


## 补充：真实事件收发（2026-12-21）

- 升级 LuckyLillia 9.0.13 → 9.1.0（npmmirror tarball，保留旧数据；插件市场要求 host sdk 1.3.0，9.0.13 不兼容）
- 备用号重新扫码登录后，用 SurfCore 的 WS(SDK)+HTTP ports 层监听真实 OneBot11：
  · 收到主人 QQ 发来的真实私聊事件（"111"）
  · 用 send_private_msg 回了一条，返回 message_id、对方可见
- 证明：真实第三方 OneBot11 的「收事件 + 发消息」整条链在我们的协议层可用
- 之后已停 LLBot，备用号离线；SnowLuma/正式配置全程未改


## 进展：反向 WS 接收侧（2026-12-21）

- 新增依赖 `ws`（package.json/lock）
- 新增 `src/platform/onebot11-reverse-ws.js`：
  OneBot 实现主动连我们（反向 WS）；token 校验支持 Authorization: Bearer 与 ?access_token=；
  仅接受事件（post_type），动作仍走 HTTP onebot-client；
  可设 path；onEvent 收到原始 OneBot11 事件
- 测试 `scripts/test-onebot-reverse-ws.mjs`（Bearer/query/无 token 拒绝/事件到达）
- 尚未接进 bridge（现有 bridge 仍只有正向 WS/HTTP；接入是下一步）


## 桥接里的反向 WS 配置（2026-12-21）

bridge 启动时若 config 里有下面这段，就会在本机监听反向 WS，把收到的 OneBot11 事件
（message/private、message/group、notice/notify）交给现有的 handleIncoming/handlePokeNotice：

```jsonc
"onebot": {
  "wsUrl": "ws://127.0.0.1:3001",      // 正向 WS（可留空/不用）
  "httpUrl": "http://127.0.0.1:3000",  // HTTP 动作
  "accessToken": "…",
  "reverse": {
    "enabled": true,
    "host": "127.0.0.1",
    "port": 6700,
    "path": "/onebot11",               // 可选
    "token": "…"                        // 与 OneBot 实现填的 token 一致
  }
}
```

- 实现端要配“反向 WebSocket”，地址填 `ws://<本机>:6700/onebot11`（token 一致）
- 动作（发消息/查询）目前仍走 HTTP onebot-client；只开反向 WS、不开 HTTP 的实现还接不了发送
- 正向 WS 与反向 WS 可同时开（事件可能重复，实现端只选一种事件上报即可）


## 反向 WS 接线验证（2026-12-21）

- 发现并修复：bridge 的 loadConfig 原先没带 `onebot` 键 → config.onebot 在桥接里会丢
  （现在 loadConfig 保留 file.onebot）
- 新增集成测试 `scripts/test-onebot-reverse-bridge.mjs`：
  bridgeHarness 开 config.onebot.reverse，用假 OneBot 客户端连入发一条私聊事件
  → handleIncoming 处理、产出 prompt（"反测-集成测试"）→ 通过
- 说明：这是本地假客户端集成测试，不是真实第三方平台复测（测试平台当时已删）
- 仍未做：只开反向 WS、无 HTTP 的实现（动作仍走 HTTP）；真实平台复测


## 真实反向 WS 复测（2026-12-21）

- 重装 LuckyLillia 9.1.0 + 插件 1.3.0/1.3.1，备用号重新授权/扫码
- 用 SurfCore 的 `createOneBot11ReverseServer` 在 6700 开接收端；
  LLBot 配置 `--onebot-ws-reverse-url ws://127.0.0.1:6700/onebot11`（token 一致）
- 实测：LLBot 主动连入 → 大号发私聊 "111" → SurfCore 反向服务器收到 message.private 事件 →
  用 HTTP 回 "✅ SurfCore 反向WS收到: 111" 成功（message_id 返回，对方可见）
- 说明：真实第三方平台的反向 WS 事件通道可用；测试目录保留，未动 SnowLuma


## 进展：OneBot12 事件源（2026-12-21）

- 新增 `src/platform/onebot12-ws.js`：OneBot12 正向 WebSocket 事件源
  （Bearertoken；只把带 type+self 的事件交给 onEvent，忽略动作响应）
- 测试 `scripts/test-onebot12-ws.mjs`
- config.example.json 增加 onebot12 段（默认不用；要启用需显式写 "adapter":"onebot12"）
- 仍未接进 bridge（bridge 事件/发送仍是 OneBot11）


## 设置页里的 OneBot 通用组（2026-12-21）

- 插件 QQ 设置页新增「OneBot（通用，可替代 SnowLuma）」分组：
  adapter / onebot.wsUrl / httpUrl / accessToken / reverse.enabled/host/port/path/token
- 填了 onebot 就优先于 snowluma；改完需要重启桥接/DSH
- bridge loadConfig 现在也保留 adapter / onebot / onebot12（之前会丢）
- 注意：adapter=onebot12 目前只到 MCP 读取层；bridge 事件仍只支持 OneBot11


## OneBot12 接进 bridge（2026-12-21）

- config 里设 `adapter: "onebot12"` + `onebot12: { wsUrl, httpUrl, accessToken }`
- 事件：bridge 启动 OneBot12 正向 WS 事件源（onebot12-ws）→ onebot12EventToV11 →
  现有 handleIncoming（private/group 文本消息）
- 发送：sendToQQ 文本、onebotSend 文本/reply/at 走 adapter client（send_message）；
  媒体/语音/表情等其它发送路径还没改，仍走 OneBot11
- 本地集成测试：`scripts/test-onebot12-bridge.mjs`（假 OB12 WS + fake fetch）
  → 事件进入 handleIncoming 产出 prompt，发送调用 send_message（参数正确）
- 限制：OneBot12 事件无昵称/富媒体映射不完整；没有真实 OneBot12 平台实测；
  bridge 默认仍 onebot11


## 2026-12-21：launchSnowLuma 的 onebot 守卫

- 配置了 config.onebot 时，插件的「启动 SnowLuma」按钮/平台启动直接返回 skipped；
  不再尝试打开 SnowLuma，提示用户自行运行 OneBot 实现
- SnowLuma 专属的其它入口（扫码/账号/WebUI/自动发现）仍是 SnowLuma 模式使用


## 完整 bridge 真机 E2E（2026-12-22）

- 临时把 config.json 的 onebot 指向 LuckyLillia（备用号，ws 3011/http 3010）；
  重启 bridge（手动 detached）；
- LLBot 日志：15:06:43 收到大号私聊 "111" → 事件上报 message.private（正向 WS）
  → bridge（完整记忆/人格/会话）处理 → 15:06:52 HTTP send_private_msg 回复
  （文本以 "哟，又开始拿 111 试…" 开头）→ 大号收到回复；15:07:26 又收到 "嗯"
- 随后立即还原：config.json 备份恢复（onebot=false，snowluma 原值）、bridge 重启回 SnowLuma、
  LLBot 停止；验证 SnowLuma get_login_info nickname=肥鱼、3000/3001/3100 正常
- 结论：OneBot11 平台切换后，SurfCore 完整 chat 链路（事件→记忆/人格→回复）真实可用


## 2026-12-22 小优化

- bridge 里判断 OneBot12 的条件统一为 isOneBot12Config()：
  `adapter: "onebot12"` 或 `onebot12.protocol: "onebot12"` 都认（大小写不敏感）
- sendToQQ / onebotSend / 事件源启动 都用同一个判断，避免配置写两处不一致


## 2026-12-23：diagnoseSnowLuma 的 onebot 守卫

- 配置了 config.onebot 时，插件的 SnowLuma 体检返回 state='onebot-generic' 并提示检查 OneBot 的 wsUrl/httpUrl/token
  不再误报“OneBot 端口在监听但桥接连不上（SnowLuma）”
- scripts/test-audit.mjs 单脚本超时 60s→180s（test-update-apply-result 单独跑 85s，60s 会误报超时）


## 2026-12-23：OneBot12 媒体（get_file）

- OneBot12 标准有 get_file（file_id → type=url 的 url）；无历史消息动作
- onebot12-client 新增 getFile(fileId, type='url') → call('get_file', {file_id, type})
- bridge 在 OB12 事件进 handleIncoming 前，对 image/video/audio/record/file 段中
  "有 file_id 且没有 url" 的段调用 get_file；拿到 url 写回段里，再转 V11 交现有媒体流程
- get_file 失败静默跳过（媒体可能显示为占位/跳过，不影响文字）
- 集成测试：假 OB12 WS 发带 image 段的事件 → 断言 http 调用 get_file（file_id=img1）
- 仍未做：OneBot12 历史消息（标准无此动作）；真实 OneBot12 平台实测


## 2026-12-23：OneBot12 昵称补全

- OneBot12 消息事件不带 sender 昵称；bridge 在转 V11 前：
  群消息 → get_group_member_info(group_id,user_id)；私聊 → get_user_info(user_id)
  取 card/user_displayname/user_name 填 sender.nickname，10 分钟缓存，失败用数字 ID
- 集成测试断言私有消息会发 get_user_info(user_id=123)
- 仍未做：历史消息（标准无动作）、真实 OneBot12 平台实测


## 2026-12-23：OneBot12 真机验证（受阻）

- Walle-Q v0.3.0（2023 年、原生 OneBot12）已试用：
  Windows x86_64 exe 可启动（HTTP 3020 / WS 3021），但备用号扫码后
  QQ 返回 LoginUnknownStatus { status: 45 } → 未真正登录；HTTP get_self_info 403
  Walle-Q 协议库较旧，QQ 已不接受
- SnowCatQQ（NapCat + SnowLuma，OneBot12 默认协议）：
  需要 QQ 9.9.37-54395；当前安装的是 9.9.38-55723，版本不匹配
  且仓库没有现成 release 资产，需精确版本 QQ 或从源码构建 → 本次不做
- 结论：OneBot12 目前仍只有假服务（本地 WS +fake fetch）测试；
  真机验证等有匹配的 OneBot12 平台再做。SnowLuma 测试后已恢复 3000/3001


## 2026-12-23：OneBot12 反向 WS + 设置页

- onebot12-ws 新增 createOneBot12ReverseServer：实现端主动连进来推事件；
  path 默认 /onebot12，token 支持 Bearer / ?access_token= / ?token=
  只收 type+self 的事件，动作响应不处理；发送仍走 HTTP
- bridge：adapter=onebot12 时，若 onebot12.reverse.enabled/port 配置了就监听反向 WS，
  否则连正向 WS（避免两路重复）；事件共用 handleOneBot12Event（补昵称→媒体 get_file→转 V11→handleIncoming）
- 设置页加「OneBot12（可选）」组：wsUrl/httpUrl/accessToken + reverse.enabled/host/port/path/token
- config.example.json 的 onebot12 加 reverse（默认 enabled:false, port 6701, path /onebot12）
- 集成测试 scripts/test-onebot12-reverse-bridge.mjs：WS 客户端连 bridge 反向端口发 OB12 事件 → prompt 通过


## 2026-12-23：OneBot12 检测字段对齐

- bridge isOneBot12Config 现在与 adapter-registry 的 adapterIdForConfig 同源：
  adapter / platformProtocol / onebot.protocol / snowluma.protocol / onebot12.protocol
- bridge loadConfig 补保留 platformProtocol（之前只保留 adapter / onebot / onebot12，会丢）
- 集成测试 test-onebot12-reverse-bridge 改用 platformProtocol:'onebot12' 验证


## 2026-12-23：DSH 端口探测跨系统

- src/dsh-port.js discoverDshBaseUrl 之前非 Windows 直接 return null（只有 Windows 用 netstat/tasklist 枚举）
- 现在：
  Linux：读 /proc/net/tcp + tcp6（LISTEN 回环/通配）→ 用 socket inode 经 /proc/<pid>/fd 映射命令行 → 找 dsh/harness/deepseek
  macOS：lsof -nP -iTCP -sTCP:LISTEN → 命令行匹配 dsh/harness/deepseek
  Windows：原 netstat + tasklist 逻辑不变
- 仍是本机回环才探测；远程 DSH 仍由用户显式配置
- 新增纯函数 parseProcNetTcp + test-dsh-port 解析测试


## 2026-12-23：findNodeExe 跨系统补强

- src/node-path.js：
  · 增加 PATH（按 path.delimiter 拆）里的 node/node.exe 查找
  · 增加 /usr/local/bin/node、/opt/homebrew/bin/node、/usr/bin/node
  · 用户缓存路径补 node（无 .exe）版本
- 安装目录布局仍优先；DSH_NODE 仍最高；找不到仍返回 execPath 让调用方明确报错
- test-node-path 加 PATH 命中用例


## 2026-12-23：更新器解压跨系统

- plugins/surfcore/lib/updates.js：之前解压 ZIP 固定用 powershell Expand-Archive（mac/Linux 自更新必失败）
- 新增 zipExtractCommand(platform, zip, dest)：Windows 用 PowerShell；macOS/Linux 用 unzip -q -o -d
- PowerShell 路径里的单引号做 '' 转义（原来直接拼）
- scripts/test-updater-extract-command.mjs 单测


## 2026-12-24：OneBot11 通用发送补完

- config.onebot 时，所有文本发送（回复、控制台 test-send、管理员通知、记忆卡告警、批量发）统一走 OneBot11 标准 HTTP（send_private_msg/send_group_msg），不再依赖 SDK 的正向 WS
  → 只有反向 WS + HTTP 的平台也能收发文字
- syncTokenToFile 在 cfg.onebot / adapter=onebot12 时跳过（不再把 token 写进 snowluma.accessToken）
- healTokenIfStale 同样跳过 onebot12
- 日志/恢复建议改用平台标签（SnowLuma / OneBot / OneBot12），不再把别家平台报成 SnowLuma
- 测试 scripts/test-onebot11-bridge-send.mjs：通用 OneBot11 文本走 HTTP send_private_msg


## 2026-12-24：通用 OneBot11 收藏表情降级

- fetch_custom_face_detail 是 SnowLuma 私有动作；通用 OneBot11 没有
- syncStickerLibrary 在 cfg.onebot / onebot12 时跳过远端同步，只提示一次；本地表情库仍可用，不再每次启动报错
