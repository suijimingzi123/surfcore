# 记忆与注意力框架（不是写死的模板）

> 目标：发的是**框架**，不是一套固定参数。基础结构固定，复杂、会随数据变化的部分用「简陋但能跑」的骨架 + 引用依据 + 扩展通道；使用者让自己的 DSH 随使用数据逐渐完善它。

## 一、布局：摩天大楼 + 空中廊道

每个分区是独立的「楼」：自己的数据、自己的衰减/保留规则、自己的注入/门控；彼此不直接改对方数据，只通过**空中廊道（channel）**交换摘要/事件。

```
分区（脑子）：
  wm 工作记忆 · em 情景 · sm 语义 · pm 程序性 · so 社交/关系（独立文件 state/relationships.json）
  预留：prospective 前瞻 · lessons 教训 · metamemory 元记忆 · affect 心境 · autobio 自传体
注意力（手机）：
  attention inbox（state/attention-state.json）：所有被动接收的信息先入这里，
  通知 / 预览 / 点开 / 降级 / 静默 / 屏蔽；通知 ≠ 加载进上下文
整理（刀，离线）：
  knife / knife-v2：衰减、去重、休眠、归档、预算；纯代码、可回滚
廊道：
  · bridge → attention inbox（新消息）
  · 分层注入：分区各自出块，拼进 prompt（不互相读状态）
  · feedback events（点开/回复/忽略）→ 兴趣画像（后续可换模型）
  · 刀 ↔ 关系 / 分区：只通过摘要/引用对象
```

## 二、简陋版 ≠ 定死

原则：

1. **规则先行**：先用零 token 的显性特征与规则跑起来（例：显性突显 + 词偏好）。
2. **依据可追溯**：每个阈值/权重的来源是文献或明标注的「工程猜值」；不假装精确。
3. **可替换**：权重、阈值、特征、模型放在一处；以后有数据直接替换而不改接口。
4. **数据反馈**：她的点开/回复/忽略会写 events，被画像/排序吸收；小错不影响，阈值可松。
5. **测试先行**：每个区至少带一个 `scripts/test-*.mjs`。

## 三、模块地图

| 区/通道 | 文件 | 入口 | 注入/用途 |
|---|---|---|---|
| 分区注册表 | `memory-core/region.js` | `REGIONS`、`inferRegion` | 每个区的 label/decay/inject/tags |
| 前瞻 | `memory-core/prospective.js` | `parseIntent`, `dueProspective`, `matchEventProspective`, `extractProspective` | 到期/线索命中才注入 |
| 教训 | `memory-core/lessons.js` | `detectLesson`, `extractLesson`, `matchLessons` | 场景命中才注入 |
| 元记忆 | `memory-core/metamemory.js` | `markVerified`, `markRefuted` | 否证记录不进注入 |
| 心境 | `memory-core/affect.js` | `detectMood`, `extractAffect`, `currentMood` | 6h 内最近一条进注入 |
| 自传体 | `memory-core/autobio.js` | `detectMilestone`, `extractMilestone` | 里程碑记录（暂不自动注入） |
| 注意力 | `memory-core/attention.js` + `attention-store.js` | `addItem`, `tierOf`, `applyAction`, `prune`, `pickInteresting` | 接收箱、预览、门控、捡漏 |
| 注入拼装 | `memory-core/memory-prompt-layered.js` | `renderLayeredPrompt` | 各块按顺序拼接；新的区在此加通道 |
| 分层测试 | `scripts/test-*.mjs` | — | 每区至少一套 |

## 四、扩一个新区的步骤

1. `REGIONS` 加条目（`id/label/decay/quotaChars/priority/enabled/inject/tags`）
2. 新建 `memory-core/<区>.js`：纯函数（解析/匹配/统计），不写盘、不联网
3. `memory-card.js` 的 normalizeRecord 与 makeRecord 白名单补字段
4. `memory-prompt-layered.js` 加一个拼接块（或先 `inject:false` 不出块）
5. `ingestInboxLines` 加自动抽取钩子（如适用；仅规则，失败不影响消息）
6. MCP 工具（`qq_*`）加查看/操作入口，权限挂 memory
7. 写测试 + 在文档中写**文献依据**与「工程猜值」标注

## 五、文献/依据（摘录）

- 记忆：Ebbinghaus 幂律（PLOS ONE 2015 复现 a≈0.523）、ACT-R 基级激活、Generative Agents（检索=recency+importance+relevance）、MemGPT（分层/分页检索）、MemoryBank（按遗忘曲线更新）
- 关系：Rusbult 投资模型；Altman & Taylor 社会渗透；Hazan & Shaver 依恋；信任修复元分析；Williams ostracism；Gottman 5:1（只作校准）
- 前瞻：Einstein & McDaniel 事件/时间型；多过程理论；Gollwitzer 执行意图；认知卸载
- 注意力（潜意识）：Evans & Stanovich 双过程；Treisman & Gelade 前注意；Corbetta & Shulman 突显/目标系统；Iqbal & Horvitz 通知中断；Pirolli & Card 信息觅食；Green & Swets 信号检测；通知偏好/疲劳研究
- 饱足/成瘾：sensory-specific satiety（Weenen 等）；习惯化（Bonetti 等）；Laestadius 等 AI 陪伴依赖；变率强化（Skinner；Fiorillo 等）

> 这些是方向依据；具体数值（权重、阈值、保留天数）都是**工程起点**，应由使用数据与反馈迭代。

## 六、已知未完成/限制（诚实标注）

- 注意力「通知 ≠ 加载」的最后一层：目前只有 `silent/block` 会在投递前拦截；`tier` 尚未决定是否加载进会话
- 心境是从对方消息抽取的情绪信号（代理），不是她自己的生理心境
- 元记忆的 verify/refute 需要用户主动使用；无自动置信度估计
- 自传体只做规则匹配 + 记录，暂不参与注入
- 注意力状态文件有多个写入者（bridge / 插件维护 / MCP 工具）——并发时以最后写入为准（待加锁）
- 兴趣画像是简单的字频交集，没有分词/语义模型；等 events 多了再升级
- 「保留策略」：3 天完整 / 3–7 天折叠 / 7 天清理；重要（tier≥2）30 天；可配置


## 七、小基础能力 + 配方（试点）

- `memory-core/salience-recipe.js`：注意力显性特征拆成 7 个小基因
  （at/direct/keyword/sender/question/safety/todo），每个带版本/权重/依据；
  默认配方保持 `attention.salienceOf()` 原行为（分数、理由顺序）不变
- 配方可裁剪/覆盖权重：`{ recipe: ['at'] }`、`{ recipe: [{ id:'at', weight:7 }] }`
- 紧凑是常态（直接执行配方）；解压/摘要降级只在空间/预算不够时用
- 不做随机变异/自改写；调权/加特征只改配方与外周数据
- 配方可由状态数据提供：attention prefs.salienceRecipe（数组，缺省用默认配方）
- attention prefs 还可覆盖：tierThreshold（默认 45）、subconsciousWeights { interest:6, repliedSender:2 }
- 关系信号：数据文件 data.config.relationship = { weights:{support:…}, trust:{positiveRate:…} } 可覆盖 SIGNAL_WEIGHTS/TRUST_DELTAS 的默认值（缺省不变）
- 教训匹配：LESSON_MATCH_DEFAULTS（sceneBonus 100 / triggerBonus 80 / minScore 80 / limit 2），matchLessons 可传 recipe 覆盖
- 前瞻：PROSPECTIVE_CONFIDENCE（eventDirect .7 / eventWait .5 / time .4 / none .2），parseIntent 可传 recipe 覆盖
