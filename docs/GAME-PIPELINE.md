# 游戏自动化流水线（2026-11-17 整理后）

> 这张图的唯一目的：以后改一个地方，知道它属于哪一层、会影响谁。
> 之前出过「两套截图、两套模板、两套 OCR、三处坐标来源」并存的乱局，这份文档就是防复发。

## 一、四层，各管一件事

```
① 截图     screenshot.exe（PrintWindow 抓客户区）
② 识别     RapidOCR（文字+框，主力） / Tesseract（兜底）
③ 坐标     ui-calibration > layouts/*.json > buttons.json.center
④ 动作     game-input.js（唯一出口，带总闸）
```

### ① 截图

- **`D:\llama\tools\screenshot.exe`**（C#，`ScreenShot.cs`）：PrintWindow 画整窗 → 裁到客户区。
  修掉了「含标题栏导致点击下偏 33px」和「窗口被挡时截到遮挡物」两个 bug。
- 抓不到会 `exit 3` + `OBSCURED`，**不允许再返回乱码**。
- 另有一套 PowerShell 的 `capture()`（`screen-vision.js` + `crop.ps1`），只给 `screen_look` / `drag-place` / `grounding` 用。
  两套并存但职责不同：**游戏坐标一律走 exe 那套**。

### ② 识别

| 引擎 | 位置 | 状态 |
| --- | --- | --- |
| **RapidOCR** | `scripts/ocr-rapid.py`（装到 `D:\llama\pyocr`） | **主力**：大厅 8/8 按钮，conf 0.90~1.00；9~12s/张 |
| Tesseract | `src/screen-ocr.js` 内嵌 | **兜底**：2~5s，但花纹字（编队/干员）认不出 |

**规矩**：要准 → RapidOCR；要快且只是"有没有字" → Tesseract。
`screen_ocr` 工具目前仍走 Tesseract，**RapidOCR 尚未接线**（这是已知的技术债，不是遗漏）。

### ③ 坐标（三处来源，优先级从高到低）

1. `state/ui-calibration.json` —— 按窗口尺寸实测，最准
2. `assets/game/layouts/lobby.json` —— 布局表（可来自手绘、也可来自 OCR）
3. `assets/game/buttons.json` 的 `center` —— 初值

代码在 `src/game-buttons.js` 的 `locateButton()`：`calibrated(sig) ?? layoutRatio(name) ?? def.center`。

### ④ 动作

- **唯一出口 `src/game-input.js`**：`clickAt()` / `mouseAction()`，每次现读 `config.json`
- 总闸 `control.mouseEnabled=false` → 所有点击路径抛 `mouse-disabled`
- `launch_app` 同一道闸（重启后生效）
- 点之前自动抢前台（`win-focus.js` 的 `focusIfInside`）

**2026-11-17 事故**：闸只装在 `input-control.js`，而 `click_text` / `game_tap_text` / `game_click_ui` / `game_deploy`
四条路直接 spawn `mouse.exe`，`launch_app` 更是没门 → 主人去洗澡时肥鱼自己开方舟并开始点。

## 二、脚本清单（正式 vs 实验）

**正式（会被调用）**

```
scripts/flow-probe.py        看亮度/暗部/logo/灰按钮 → 判「加载/登录/启动画面」
scripts/ocr-rapid.py         RapidOCR：文字+框
scripts/ocr-prep.py          OCR 前裁剪放大（替掉 powershell crop.ps1，快 5 倍）
scripts/layout-from-ocr.py   OCR 结果 → 布局表
scripts/match-multiscale.py  多尺度模板匹配（带 ROI / 比例修正）
scripts/scene-text.py        点阵 + 红点 + 角色名 + 图例
scripts/scene-glyphs.py      字符场（九宫格 + 颜色区分边界）
scripts/scene-seams.py       内容落差切线（"抽刀断水"，最有希望的全自动切块方向）
scripts/imgdiff.py           两张图差异度
```

**实验（`scripts/experiments/`，没接线，不冲突）**

```
scene-blocks.py / scene-segments.py / scene-contours.py / scene-runs.py   四种切块尝试，都不可靠
match-template.py            旧的单尺度匹配，被 match-multiscale 取代
```

## 三、还没解决的

1. **全自动切区块**没通：颜色/黑线/阴影/Canny 四种都试过，卡片是半透明渐变+阴影，不稳
2. 当前最佳方向：`scene-seams.py` 的切线（竖 5 条 / 横 6 条位置对）+ 尺寸一致性
3. RapidOCR 未接进 `screen_ocr`
4. 布局表过期问题：游戏热更新会换 UI（主人 2026-11-17 亲见"下载内容后变样子"）
## 五、识别失败的行为约定（2026-11-18 主人要求）

**看不懂 ≠ 可以猜**。四种情况一律 canAct=false，并且必须**停下来问她**：

- 疑似X（对不准）
- 未命名#N（见过但没命名）
- 新界面#N（第一次见）
- 看不懂（只读到 <3 段字，多半是过渡帧）

动作：把「我看不懂这个画面（类型）+ 截图路径」发给她，等她回话；**不许自己猜坐标硬点**。
