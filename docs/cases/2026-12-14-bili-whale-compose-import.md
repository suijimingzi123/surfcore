# Case：B站叫醒失败 —— 第三次「用了却没 import」（2026-12-14）

## 现象

```
~/.dsh/surfcore/plugin.log
[bili-whale] 叫醒失败：composePersonaLayers is not defined（下一 tick 重试）
每分钟一条，B站叫醒完全不工作
```

同一时段还有 `[bili-whale] 监听失败：reply code=-101 账号未登录`（B站 cookie 过期，另一件事）。

## 根因

`plugins/surfcore/lib/scheduler.js` 第 95 行调用 `composePersonaLayers(...)`，
但文件顶部只有：

```js
import { activePlatformStateDir, readPersonaLayerText } from '../../../src/character-persona.js'
```

没有从 `src/persona-layers.js` import。ESM 下顶层调用才报 ReferenceError，
`node --check` 查不出来，静态测试只检查字符串也不报，只有运行时才炸。

## 这已经是第三次同类

| # | 时间 | 缺的 import | 在哪 | 后果 |
|---|---|---|---|---|
| 1 | 2026-12-14 | `activePlatformStateDir` | 某模块 | 启动/路径报错 |
| 2 | 2026-12-14 | `readPersonaLayerText` | scheduler | bili-whale 动态提醒失败 |
| 3 | 2026-12-14 | `composePersonaLayers` | scheduler | bili-whale 叫醒每分钟失败 |

## 修法

```js
// plugins/surfcore/lib/scheduler.js
import { activePlatformStateDir, readPersonaLayerText } from '../../../src/character-persona.js'
import { composePersonaLayers } from '../../../src/persona-layers.js'
```

测试加固：`scripts/test-persona-layers.mjs` 末尾读 scheduler 源码，断言行
`scheduler 用了 composePersonaLayers 就必须 import`。

## 验证

```
node scripts/test-persona-layers.mjs   → ✅ 通过
node scripts/test-audit.mjs            → 189/189
node scripts/release-manifest.mjs --verify-ref HEAD → 一致
重启 DSH 后：plugin.log 不再出现「composePersonaLayers is not defined」
```

## 教训（写给以后）

1. **同一文件里「用了没 import」是会连续发生的**——不是偶发，是流程漏洞。
   凡是给既有模块加新调用，必须同时补 import。
2. **`node --check` 测不出undefined引用**，ESM 顶层没调用就不会在解析期报错。
   最好有一个运行时/冒烟测试把 scheduler 模块真正 import 一遍（仅做 import 即可暴露）。
3. 目前静态测试只能钉住「已知用到的函数必须在 import 里」；更彻底的是
   **导入即加载 + 依赖检查**，作为以后重构方向（本次未做）。
