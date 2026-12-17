# 关系细节：六个维度与参数依据（2026-12-16）

> 主人说：现在只搜了"冲突/道歉/比例"太粗，区间里相似但细节差异大。
> 这篇把六个维度的文献结论翻译成可落参数；**改不改阈值由主人拍板**。

## 1. 投入模型（Rusbult, 1980；更新元分析 2016：202 样本 / N=50,427）

承诺 = 满意度 + 投资 − 替代质量。同样 intimacy 65，投入多、替代少的一方更不容易离开。
**落地**：关系记录里加 `investment`（累计互动/共同经历），降级判断看「承诺」而不是只看 intimacy。
**软规则**：高投入的关系，冲突后降级幅度打折扣（例如 ×0.7，待定）。

## 2. 自我披露的广度与深度（Altman & Taylor, 1973；纵向研究：人机关系 self-disclosure 2023）

广度 = 话题种类、细节、时间；深度 = 私事/弱点。**去渗透（depenetration）** 先广度收窄、再变浅。
**落地**：`disclosure.depth` 已有；再加 `breadth`（覆盖话题数）。陌生→熟人靠广度，朋友→亲密靠深度。
**软规则**：降级时先降 depth，不直接掉档；掉档要配合长期广度/深度萎缩。

## 3. 依恋风格（Hazan & Shaver, 1987）

安全型 / 焦虑型 / 回避型对冲突的反应不同：回避型冷处理、焦虑型追着问。
**落地**：给关系/角色加 `attachment` 标签（可空）；同样冲突，回避型少掉信任但多掉"回应度"。
**提醒**：别硬贴人格标签——标注为低置信、可被推翻。

## 4. 信任修复（道歉元分析，2017：18 篇/36 样本/N=4731，d=0.44；HRI 元分析 2022：22 研究/N=3763）

道歉有效但只是**中等**；解释/补救更关键。**不能一键归零。**
**落地**：`repaired` 信号给 +1.5~+2.5 的部分修复；单次道歉没有满血；反复道歉边际递减。

## 5. 宽恕/不宽恕的时间过程（N=245 夫妻，5 个时间点 0/3/6/9/12 月）

不宽恕的三个维度随时间下降——**怨恨会慢慢淡**，但不是立刻。
**落地**：负面信号造成的 trust 损失，按天缓慢恢复（例如每日 +0.1，天花板原值），而非永久封顶。
**软规则**：越界（boundaryViolation）不自动恢复，需要对方明确道歉。

## 6. 排斥/冷落 vs 吵架（Williams, 2007 综述：ostracism 触发痛觉与需求威胁）

被忽略/被排除比一次争吵更伤；行为后果分两种：修复关系 or 抽离。
**落地**：衰减把「长期无互动/已读不回」视为比单次 conflict 更强信号；
**本轮先只做「关系衰减」**，不回消息的判定需要更多数据，别急。

## 校准：Gottman 5:1

"约 5:1" 是稳定伴侣冲突对话的**描述性观察**，不是硬定律；计算模型研究也提醒交叉验证。
**用法**：+2.5 / −6 的比例约 1:2.4，偏"记仇"；若按 5:1，等价的负向强度应更高或正向应更低——**先记录、后观察**，不急着改。

## 建议的改动（分层，未实施）

```
A. 简单/安全（可先做）
   · relationship 记录加 investment / breadth / attachment / tags 字段（默认空）
   · recordInteraction 增加 repaired 的部分修复 + trust 时间恢复
B. 需要拍板（复杂）
   · 冲突 -6 是否保留、投入折扣系数、降级阈值与滞后次数
```

## 数据来源

- Rusbult, C. E. (1980). Commitment and satisfaction in romantic associations: A test of the investment model.
- 更新元分析：Commitment in relationships: An updated meta-analysis of the Investment Model (202 样本, N=50,427).
- Altman & Taylor (1973). Social Penetration: The Development of Interpersonal Relationships.
- Hazan & Shaver (1987). Romantic love conceptualized as an attachment process.
- 袁博等 (2017). 道歉在信任修复中的作用：来自元分析的证据.
- HRI trust repair meta-analysis (2022; N=3763).
- Williams, K. D. (2007). Ostracism.
- Gottman & Levenson (1992) 稳定互动 5:1 的观察（描述性，非定律）.
