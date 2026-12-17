# 模型升级准备（2026-12-15）

> 主人说「新模型更强更便宜，做好准备万一升级以后别的问题更简单了呢」。
> 这里列出换模型后要检查/可能要改的东西，换之前照着看。

## 一、代码里跟模型绑定的地方（很少）

| 位置 | 绑定了什么 | 新模型要做什么 |
|---|---|---|
| `src/model-prices.js` | 价目表：`deepseek-flash` / `deepseek-v4-flash` / `deepseek-v4-flash-vision-exp` / `deepseek-v4-pro` / `deepseek-pro`，fallback=`deepseek-flash` | 新模型名如果不在表里 → **费用按 fallback 算**（不崩，但贵/便宜会算错）。要新增一条价格；改后把 `PRICE_TABLE_VERSION` 改成新日期 |
| `memory-core/tiers.js` | `TOKENS_PER_CHAR = 0.7`（中文约 0.7 token/字，**粗估**） | token 数只用于浮窗/详情的「约 X tokens/次」展示，模型换词表会漂；实际扣费看 `token-usage.jsonl` 的权威桶，不受影响 |
| 提示词 | 没有写死模型名 | 不用改 |
| 模型配置 | 在 DSH 设置里，不在本项目 config.json | 换完从 DSH 设置里确认当前模型名 |

## 二、换模型后要跑一遍的检查

```
1. node scripts/token-watch.mjs          # 用量/费用跟得上吗
2. node scripts/preview-layered-prompt.mjs # 注入有没有变奇怪
3. 看插件日志 10 分钟：
   ~/.dsh/surfcore/plugin.log
   关注：[bili-whale] / [updates] / 记忆卡整理 / 任何 "is not defined"
4. QQ 私聊 2~3 句 → 确认回复正常、工具调用正常（这是新模型最大的变数）
5. 看工具调用是否还按格式走（qq_send_message / 记忆搜索）
```

## 三、已知风险

- **工具调用格式漂移**：强模型不一定更守旧格式，换完先聊几句看它是否还调用 MCP 工具。
- **费用估算**：新模型不在价目表里时，`billing-report` 用 fallback 价格 → 显示的费用不准（token 数仍准）。
- **截断/上下文长度**：本项目的分层注入很短（196 字），基本不受上下文长度影响。
- **输出风格**：角色卡里没有绑定模型，但新模型的语气可能变，必要时在角色卡里微调。

## 四、回滚

```
· 模型在 DSH 设置里切回去即可（本项目不存模型配置）
· 代码没有因模型升级产生数据迁移，记忆数据不受影响
```

## 五、换模型前的备份（一次性）

```
node scripts/dsh-upgrade-prep.mjs   # 已经建过 _backups/dsh-upgrade-<时间>
```
