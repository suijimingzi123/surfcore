# SurfCore 使用说明书（1.0）

> 给第一次接触的人看：这是什么、怎么装、怎么用、**哪些事绝对不能做**。
> 更细的开发文档在 `docs/`，这里只讲“用”。

---

## 1. 这是什么

SurfCore 是一个跑在 **DeepSeek Harness（DSH）** 里的本地插件 + 一套独立记忆核心，做两件事：

1. **给角色一套像人脑的记忆**：分五区、会忘、会复习、分得清“事实”和“闲聊”；
2. **把这些记忆用在 QQ 聊天里**：让角色记得住你说过的事，而不是每次从零开始。

它**不是**：
- 不是 QQ 机器人框架（QQ 收发靠第三方 SnowLuma，我们不打包、不分发）；
- 不是云端服务（默认全本地，没有遥测）；
- 不是“一键托管”（要自己配 DSH、SnowLuma、模型）。

---

## 2. 需要什么

| 必需 | 说明 |
|---|---|
| Windows 10/11 | 只在 Windows 上验证过 |
| Node.js ≥ 22.5 | 22.5 以下也能跑，但书架索引加速不可用（自动退回扫描） |
| DeepSeek Harness（DSH） | 插件宿主；版本 0.2.x / 0.3.x 实测可用 |
| 模型额度 | 聊天要花 token，见第 6 节 |
| QQ 网关（可选） | 想接 QQ 才需要；SnowLuma 是第三方，自己装、自己登录 |
| B站账号（可选） | 想用 B站 相关功能才需要 |

---

## 3. 安装

```bash
# 1. 解压/克隆到任意目录（路径含中文、空格都可以）
# 2. 装依赖
npm install
# 3. 把插件装进 DSH profile
node scripts/setup-dsh.mjs desktop
# 4. 重启 DSH
```

装完检查：

```bash
node scripts/pre-restart-check.mjs   # 必须全绿
node scripts/dsh-post-upgrade.mjs    # 升级过 DSH 才需要
```

---

## 4. 配置

复制 `config.example.json` 为 `config.json`（没有示例就参考 `config.json` 里的字段），最少要改：

```jsonc
{
  "ownerQQ": "你的QQ号",          // 管理员，也是私聊对象
  "allow": {
    "groups": [群号],             // 允许回消息的群
    "private": [QQ号]             // 允许私聊的人
  },
  "snowluma": {
    "httpUrl": "http://127.0.0.1:3000",
    "wsUrl": "ws://127.0.0.1:3001",
    "accessToken": "SnowLuma 的令牌"
  }
}
```

**注意**：`config.json` 里有令牌，**不要提交到 git、不要发群里**。仓库的 `.gitignore` 已忽略它。

---

## 5. 使用流程

### 5.1 第一次跑起来

```
1. 启动 SnowLuma（QQ 网关）→ 它的 launcher 窗口别关
2. 启动 DSH
3. 看插件日志：~/.dsh/surfcore/plugin.log 出现「已激活」
4. 看浮窗：桌面右下角出现「记忆系统」，档位显示「标准」
```

### 5.2 日常使用

```
QQ 私聊/群聊   角色自动回；白名单外的消息一律忽略
浮窗           看状态、切档位（省/标准/高）
浮窗「详情」   大窗口看数值、分区、关系、算法说明
桌面浮窗       DSH 最小化时自动出现，关掉 DSH 它也会藏
```

### 5.3 记忆怎么工作（用户视角）

```
记忆卡     日常注入的摘要（默认 600 字以内）
书架       全文资料库（书/章节），按需检索
刀         每天整理：去重、标休眠、抽复盘；不删原文
```

手动操作：

```bash
node scripts/knife-admin.mjs check        # 自检
node scripts/knife-admin.mjs budget       # 看注入预算
node scripts/knife-admin.mjs snapshot     # 拍快照（改数据前先拍）
node scripts/knife-admin.mjs rollback <快照文件名>
```

### 5.4 书架（长期记忆）

```
位置：<记忆目录>/书架/<书名>/*.txt
检索：QQ 里让她 qq_memory_search(book="书名", chapter="章节") 按需读
加速：node scripts/bookshelf-index.mjs   # 可选；不建也能用，只是慢
```

---

### 5.5 关系表（社交分区）

```
文件：state/relationships.json（每联系人一条）
字段：tier（陌生人→熟人→朋友→亲密→挚友）、intimacy、trust、tags、investment、attachment
更新：聊天里有冲突/安慰/越界信号会变；信任每天缓慢回升（软上限 40）
工具：qq_relationship get / tag / note（聊天里让角色自己维护）
```

机器人（群里的 QQ 机器人）不进关系表；标签是软的、可被后续聊天推翻。

### 5.6 团队协作的 token 监控

`node scripts/team-token-watch.mjs --days=1` 读 DSH 会话日志里的 `assistant/message.usage`，
覆盖团队队友/内部会话（原有的 token-watch 只覆盖 QQ 会话）。计费含义同 token-watch（cacheRead 单列）。

---

## 6. 消耗（重要）

实测（标准档，只算 cacheMiss + output）：

```
记忆注入      196 字 ≈ 137 tokens，只占单轮 2~5%
私聊一轮      约 2,750 tokens
群聊一轮      约 6,400 tokens
按天：私聊 100 轮 ≈ 27 万；群聊 200 轮 ≈ 128 万
```

**关键**：省/标准/高只改注入字数（320/480/720），放进单轮 2,700+ tokens 里几乎看不见。
真正决定账单的是**轮数 × 上下文长度**，不是记忆注入。

监控：

```bash
node scripts/token-watch.mjs     # 今天 > 日均×3 或单会话占 70% 会告警
```

---

## 7. 严格注意事项（请逐条看）

### 7.1 隐私与联网

1. **默认全本地**：记忆卡、日志、配置都在你自己的电脑上；没有遥测、不上传。
2. 只有你主动开的功能才会出网：B站、联网搜索、检查更新、模型调用。
3. `state/`、`config.json`、`~/.dsh/` 里有令牌和聊天记录，**不要截图外发、不要提交 git**。
4. 记忆卡里有你和角色的聊天原文，**分享前先脱敏**。

### 7.2 数据安全

5. `memory-card.json` 是唯一真相；**改之前先 `knife-admin snapshot`**。
6. 任何“清理/压缩”脚本都先跑 `--dry`（默认就是 dry），看报告再 `--apply`。
7. 不要手动删 `state/` 里的 `token-usage.jsonl`（账单和监控靠它）。
8. 书架是纯文本，随便备份；索引（`.surfcore-index/`）删了会自动重建/退回扫描。

### 7.3 QQ 与第三方

9. **SnowLuma 是第三方**，不随本项目分发；它的 EULA、登录、风控都由你自己负责。
10. **不做 QQ 风控绕过**：频率、内容限制我们只做正常收发，不提供对抗手段。
11. 白名单务必配好；`ownerQQ` 是唯一管理员，别填错。
12. 群聊是公开场合：角色说的话所有人可见，**别在群里让它说隐私**。

### 7.4 安全软件

13. 本程序会读写本地文件、启动子进程（浮窗、桥接、书架索引），
    杀软可能提示；实测 Kaspersky / Defender 放行，360/腾讯管家未测。
14. 如果杀软拦截，先看它拦的是哪个行为（文件/进程/网络），别直接关杀软。

### 7.5 版本与升级

15. DSH 升级会覆盖 `app.asar`（本地补丁消失）、可能摘掉插件/MCP 条目。
    **升级前**：`node scripts/dsh-upgrade-prep.mjs`；
    **升级后**：`node scripts/dsh-post-upgrade.mjs`，全绿再重启。
16. 插件按 DSH 0.2/0.3 写，带软兼容检查；大版本升级后先看日志再改代码。
17. 升级后必做：`node scripts/patch-dsh-session-guard.mjs --apply`（会话护栏补丁）。

### 7.6 1.0 已知限制

18. 语义记忆（长期事实）目前**只允许手动录入**，防止把闲聊误判成事实。
19. 技能命中只覆盖技能层；普通记忆的“复习变牢”还没完全生效。
20. 群聊里的事实识别靠规则，会有漏判/误判。
21. **短消息（<12 字）不进注入**（当噪声过滤），不是丢了。
22. 书架关键词检索：有索引 30~50ms；没索引退回逐文件扫描（冷启动十几秒）。

---

## 8. 常见问题

**Q：浮窗显示「读取失败：401/404」？**
A：DSH 升级后插件路由被鉴权拦了。1.0 已改成插件本地服务；若仍出现，看
`~/.dsh/surfcore/plugin.log` 里有没有「浮窗本地服务」，没有就重启 DSH。

**Q：桌面浮窗不出来？**
A：它只在 DSH 不可见时出现；被关掉后看门狗 60 秒内会拉起。看 `state/dock-widget-beat.json` 是否在更新。

**Q：QQ 不回消息？**
A：按顺序查——SnowLuma 在线？白名单？`state/bridge.log` 有没有「忽略未授权会话」。

**Q：token 突然涨很多？**
A：跑 `node scripts/token-watch.mjs`，看是哪个会话；多数是群聊轮数或内部任务。

---

## 9. 卸载

```
1. 关 DSH
2. 从 profile 里移除插件：node scripts/setup-dsh.mjs desktop --remove（如有该参数）
   或手动删 ~/.dsh/profiles/desktop 里的 surfcore 条目
3. 记忆数据不会自动删；要删自己删 <记忆目录>（先备份）
```

---

## 10. 许可

MIT。保留版权声明即可商用/修改/分发。
第三方组件（SnowLuma、MAA 数据等）各自遵循其许可，见 `docs/CREDITS.md`。
