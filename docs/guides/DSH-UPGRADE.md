# DSH 升级前后清单（2026-12-14）

> 升级会覆盖 `app.asar`（本地补丁消失）、可能摘掉 profile 里的 bundle / MCP 条目。
> 按顺序走，别跳步。

## 升级前（已做）

```bash
node scripts/dsh-upgrade-prep.mjs
```

会备份到 `_backups/dsh-upgrade-<时间>/`：

```
config.json
package.json
plugins/surfcore/package.json
state/dock-tier.json
dsh/profiles/desktop/package.json
dsh/cordis.patch.yml
dsh/surfcore/plugin.log
meta.json（版本、app.asar 大小/哈希、补丁状态）
```

**当前记录**：DSH 0.2.2-rc.1，app.asar 213,202,918 bytes。

## 升级

正常点 DSH 的更新，等它装完。

## 升级后（必跑）

```bash
node scripts/dsh-post-upgrade.mjs
```

它会查 5 项：

```
1. 会话护栏补丁是否还在   → 没了跑 patch-dsh-session-guard.mjs --apply
2. profile 里 surfcore / MCP 5 条  → 缺了跑 setup-dsh.mjs desktop
3. 插件包导出完整
4. pre-restart-check
5. 记忆卡可读
```

全部 ✅ 才重启 DSH。

## 升级后还要看

```
1. 插件日志有没有「已激活 v1.0.0」
2. 浮窗能不能出来、档位能不能切
3. 桥接日志有没有「连接 DSH 事件流」成功
4. 跑 node scripts/token-watch.mjs 看今天用量有没有异常
```

## 如果 DSH 大版本变了（0.2 → 0.3）

插件 `engines.dsh` 是 `>=0.2.1`，大版本仍会加载，但要看：

```
· register 接口是否改名（插件有软兼容检查，会 warn 不会崩）
· webServer.register / sessionController 是否还在
· 先跑 dsh-post-upgrade.mjs，有 ❌ 再动代码
```

## 回滚

```
app.asar 补丁：patch 脚本会自动备份原文件
配置：_backups/dsh-upgrade-<时间>/ 里有完整拷贝
插件：git 仓库随时可 checkout 到升级前的提交
```

## 0.3.0-rc.1 实测（2026-12-14，活例子）

升到 0.3 后踩了三个坑，完整记录见 `docs/cases/2026-12-14-dsh-0.3-upgrade.md`：

| 坑 | 症状 | 修法 |
|---|---|---|
| 插件路由被加鉴权 | 浮窗「401 未经授权」、详情页 `unauthorized` | 改用插件本地服务（`dock-server.js`），不依赖宿主路由 |
| app.asar 补丁被覆盖 | 自检报「补丁丢了」 | 升级后重跑 `patch-dsh-session-guard.mjs --apply` |
| 配置位置变了 | 自检误报 MCP 丢失 | `cordis.patch.yml` 现在在 `profiles/desktop/` 下 |

**判据**：遇到 401 先访问一条不存在的路径——404=鉴权层拦的，403=自己的令牌校验。