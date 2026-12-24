# 前瞻记忆（prospective memory）文献与设计依据（2026-12-18）

> 起因：主人说「宝啊，要不也去搜搜相关函数（文献）」。给 prospectve 分区找依据。

## 一、文献要点

1. **Einstein & McDaniel (1990)**：前瞻记忆分两类——
   - **事件型（event-based）**：有外部线索（看到某人/某人说某词）时想起要做的事
   - **时间型（time-based）**：没有外部线索，靠自我发起的检查（更费认知）
   https://www.sciencedirect.com/topics/immunology-and-microbiology/prospective-memory

2. **多过程理论（McDaniel & Einstein, 2000；动态多过程框架）**
   - 线索"焦点性"（focal）→ 可以**自动/自发检索**（与当前任务处理重合时想起）
   - 非焦点 → 需要持续监控（费资源，且常常失败）
   - ERP 综述也支持：焦点线索的自发检索 vs 非焦点线索的战略监控
   https://europepmc.org/article/PPR/PPR1204118

3. **执行意图（implementation intentions，Gollwitzer 1993-1999；元分析）**
   - 格式：**如果（if）——遇到某个时机** → **就（then）——做某动作**
   - 元分析：前瞻记忆（如按时吃药）有小到中等效应，且完成更快更准；对"坚持完成"也有帮助
   https://www.sciencedirect.com/science/article/abs/pii/S0165178115000360

4. **认知卸载（cognitive offloading；2026 实验）**
   - 用外部提醒能提升被卸载任务的表现，但**不能**提升同时进行的另一件前瞻任务
   - 提醒移除后，表现甚至低于从不用提醒的人（卸载还会减少学习）
   - → 提醒可以，但不能把所有"记着"都外包；**一部分要靠她自己想起来**
   https://psycnet.apa.org/doiLanding?doi=10.1037/xlm0001630

5. **柴嘉尼效应（Zeigarnik, 1927）**：
   - 未完成的任务比完成的更容易被记住（但复现有好有坏；Seifert & Patalano 等批评过不稳定的复现）
   - → 未完成（pending）的承诺可以保持较高的可及性，完成（done）后释放

## 二、映射到我们的前瞻记忆

### 字段设计（在第一步基础上）

```
文本（已有）
trigger: { type: 'time' | 'event' | 'none', key?: '某词/某人/某话题', at?: ISO 时间 }
action: 要做什么（如果原句已含，可省）
status: pending | done | expired | snoozed
confidence: 0~1（低置信度的先当候选，不乱标）
sourceId: 原消息记录 id（可追溯）
```

### 触发与检索（对齐文献）

```
· 时间型 → 定时检查（把"到点"做成至少成本；自己检查而不是每次聊天都扫）
· 事件型 → 字段 key 与当前会话文本/场景做规则匹配（"看到/听到 X 时想起"）
  · 只对焦点线索做（自动想起），不做全量监控（nonfocal 很费）
· 实现意图：写入时尽量抽成「如果 X 就 Y」，比纯陈述更容易被触发
· 认知卸载：提醒（我们替她记）要限制数量；她也要保留内部线索，
  不能全靠外部定时器 → 否则一直不靠记忆，容量会退化（实验里卸载组更差）
```

### 生命周期

```
pending → done（明确完成）/ expired（过去很久没动）/ snoozed（推迟）
到期不自动删；过期转 dormant（保留证据），可手动恢复
每天最多提醒/触发几次，防刷屏（类似"提醒配额"）
```

### 与注入的关系

- 不在"最近这些天"里占位（prospective 区 inject:false）；
- 只在**触发时**作为一个短块进注入（"你之前答应过：…"）；
- 触发词/线索要在注入前检查，避免每轮全扫。

## 三、下一步（未做）

1. 给 `memory-core/prospective.js` 加 `trigger/action/confidence/sourceId` 解析
2. 把"如果…就…"抽取做成规则（零 token），先 dry-run
3. 接现有 purpose 引擎或定时唤醒（时间型）；事件型在注入构建前做 key 匹配
4. 测试：触发一次后不重复刷、过期不报、完成释放
