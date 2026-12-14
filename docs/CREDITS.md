# 致谢与来源（CREDITS）

> 这份文件的作用：说清楚 **哪些是我们写的、哪些是别人的**，避免误认成抄袭，也方便别人追溯。

## 一、我们依赖的第三方（不是我们做的）

| 组件 | 用途 | 许可/说明 |
|---|---|---|
| **SnowLuma** | QQ / OneBot 网关（收消息、发消息、B站 相关能力） | 第三方专有运行时，**不随本项目分发**；需自行安装并遵守其 EULA |
| **MAA（MaaAssistantArknights）数据集** | 明日方舟关卡地图数据（`src/game-map.js`） | 上游开源项目；数据版权归其项目与游戏方 |
| **bilibili-API-collect（社区文档）** | B站 Web API 的字段/接口参考 | 社区整理的接口文档，仅作参考，未复制代码 |
| **DeepSeek Harness（DSH）** | 插件宿主、会话、模型调用 | 上游产品；本项目只写插件 |
| **Node.js** | 运行时；书架索引用到内置 `node:sqlite` | MIT 类许可 |

**没有打包、没有转售、没有改它们的授权条款。**

## 二、学术依据（记忆模型不是拍脑袋）

设计里的参数和分区参考了这些公开研究（只引用结论，不复制文本）：

- **遗忘曲线**：Ebbinghaus (1885)；PLOS ONE (2015) 的复现研究（幂函数拟合 a≈0.523）
- **工作记忆容量 4**：Cowan (2001), *The magical number 4 in short-term memory*
- **自我参照效应**：Rogers, Kuiper & Kirker (1977)
- **情景/语义记忆区分**：Tulving (1972)
- **社会渗透理论（关系分层/披露深度）**：Altman & Taylor (1973)
- **邓巴数（关系圈层）**：Dunbar (1992)

具体取值与出处写在 `docs/` 的设计文档和 `docs/cases/` 里。

## 三、同类先行项目（思路层面，代码独立）

> 2026-12-14 检索确认：这些项目**先做过**类似的事。我们没有复制它们的代码，
> 但功能概念上确实可能“英雄所见略同”。发布时必须列出来，避免被误认为抄袭。

| 项目 | 先做了什么 | 链接 |
|---|---|---|
| **MaiBot（麦麦）** | 长期记忆 A_Memorix（段落/实体/关系/来源/向量/图谱）、中期摘要压缩 | https://github.com/Mai-with-u/MaiBot |
| **AstrBot**（B站 UP：**SoulterL**） | 插件化机器人框架；记忆插件 livingmemory / memory_companion 做分层记忆包、衰减、关键词+语义+图谱召回 | https://astrbot.app/ · https://github.com/Soulter/astrbot_plugin_bilibili |
| **sanw** | L1 原始对话 / L2 艾宾浩斯半衰期衰减 / L3 向量索引；**复习增益半衰期 ×1.55** | https://github.com/A7225204/sanw |
| **dsh-qqbot-muu** | DSH 生态 QQ 插件：双层记忆 + 类海马体检索 + 人格养成 + 桌宠 | https://github.com/wuwo1979/dsh-qqbot-muu |
| **qfish** | DSH 的 QQ 插件：控制台统一管会话/记忆/社交 | https://www.npmjs.com/package/qfish |
| **dsh-feiyu（大肥鱼·私享版）** | DSH 插件：情绪状态机 / 三层记忆 / 风控闸门 × B站通道 | https://github.com/baishuyue/dsh-feiyu |
| 腾讯云社区《给 QQ 机器人做长期记忆（二）：让人真的会忘》 | 衰减 + 重要性 + 钉住 + 调度拆分的工程写法 | https://cloud.tencent.com.cn/developer/article/2780226 |

**我们的差异**（写清楚，免得被说换皮）：
- 记忆分区是**五区**（wm/em/sm/pm/so）+ 语义准入严格限制（只手动/硬事实），不是向量库优先；
- 注入是**分层预算**（索引/命中/近期/长期事实），有档位与 token 方程；
- 刀 v2 是**纯代码管理面**（快照/回滚/预算/自检/开关/缩放），不依赖模型；
- 书架检索提供**可选 SQLite 索引 + 无索引自动退回扫描**的双模式。

## 四、UP 主致谢（视频简介用）

```
· @SoulterL —— AstrBot 作者，插件化机器人与记忆插件的先行者
· MaiBot（麦麦）团队 —— 长期记忆 A_Memorix 与中期摘要
· 以及所有在 B站 分享 QQ 机器人记忆玩法的人
```

如果还有具体某期视频给过灵感，在发布前补充「@昵称 的《标题》」；**没有就不写，别编**。

## 五、我们自己的部分

- `memory-core/`：记忆卡、分区、强度/衰减、通道、关系、预算、档位、刀 v2、书架索引
- `plugins/surfcore/`：DSH 插件（浮窗、详情页、设置页、维护任务）
- `src/bridge.js`、`src/mcp-*.js`：QQ 桥接、MCP 工具
- `scripts/`：测试、体检、发布、升级工具
- 文档与视频脚本：`docs/`

许可：MIT（见 `LICENSE`），版权归 `suijimingzi123` 及贡献者。
