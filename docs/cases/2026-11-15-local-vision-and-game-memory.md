# 2026-11-15 · 本地视觉 + 屏幕操作 + 游戏记忆卡

> 主人目标：让肥鱼「像人一样看屏幕、玩游戏」，且尽量不花钱、不外传画面。

## 1. 为什么最后是这套

| 尝试 | 结果 | 结论 |
| --- | --- | --- |
| Ollama 0.40（最新） | 文本能跑，**图片必崩** | ❌ 它带 `cudart64_13.dll`，CUDA 13 已不支持 Pascal（GTX 10 系） |
| Ollama 0.6.8（降级） | 模型格式不兼容 | ❌ 新格式模型旧版读不了 |
| LM Studio 0.4.28 | 装好但**启动即退出** | ❌ 原因不明，放弃 |
| **llama.cpp Vulkan + Qwen2.5-VL-3B** | ✅ 能跑 | **最终方案** |

### 关键坑：Vulkan ICD 没注册

驱动目录里其实有 `nv-vk64.json`（`C:\Windows\System32\DriverStore\FileRepository\nv_dispi.inf_*`），
但注册表 `HKLM\SOFTWARE\Khronos\Vulkan\Drivers` **不存在** → Vulkan loader 找不到显卡。

补一条注册表（值名 = json 绝对路径，值 = 0）后：

```
Vulkan0: NVIDIA GeForce GTX 1050 Ti (4218 MiB, 3586 MiB free)
```

**不需要重装驱动。**

## 2. 性能（GTX 1050 Ti，4GB）

| 模式 | 图宽 | 字数上限 | 实测 |
| --- | --- | --- | --- |
| quick | 480 | 70 | 3~5 秒 |
| **game**（游戏内） | 480（裁窗口） | 30 | **4 秒** |
| loading | 760 | 50 | 6~9 秒 |
| fine | 760 | 160 | 8~12 秒 |
| read | 1200 | 200 | 15~20 秒 |

截图用**编译版 `screenshot.exe`**（0.6 秒），不要用 PowerShell 脚本（4 秒）。
模型服务 `llama-server`（Vulkan）常驻 8080。

## 3. 工具

| 工具 | 作用 |
| --- | --- |
| `screen_look(mode, region, question)` | 看画面（5 档） |
| `screen_ocr(window, maxLines)` | **Tesseract 读字，返回屏幕绝对坐标**（1.6~2.4 秒） |
| `mouse_control(action, x, y, ...)` | 移动/点击/双击/右键/长按/拖拽/打字/按键 |
| `game_note(text, game)` | 写游戏记忆卡 |

### 点歪的根因

窗口在屏幕上的位置是 (1010,138)，她拿 480 宽的缩略图按比例算坐标 → 必然偏。
修法：`screen_ocr` 直接给**屏幕绝对坐标**；`screen_look` 返回换算公式。

## 4. 进程归属（重要教训）

从 DSH 的 shell 里 `Start-Process` 拉起的东西（游戏、模型服务）会挂在 **DSH 的进程树**里，
**关 DSH 会一起被杀**（llama-server 之前“反复崩”就是这个）。

修法：
- 常驻服务 → **计划任务**（`LocalVLM-守护` 每分钟检查 + `vlm-loop.cmd` 崩溃重启）
- 一次性长活（游戏）→ **WMI `Win32_Process Create`**（父进程 WmiPrvSE，与 DSH 无关）

## 5. 游戏记忆卡（独立遗忘）

```
~/.dsh/surfcore/characters/<char>/memory/
├─ memory-card-game.md          完整版
├─ memory-card-game-prompt.md   注入摘要（≤800 字）
└─ state/game-notes.jsonl       原始记录
```

- 遗忘：7 天模糊 / 60 天遗忘 / 每天 04:05 整理（`SurfCore-游戏卡整理`）
- 注入：插件 `memoryCardPromptBlock` 在生活卡后追加游戏卡；**生活卡与游戏卡各自记账**
- 写作：`game_note` 工具，一句话一条
- 检索：`qq_memory_search(source="game")`

## 6. 游戏资料

`<记忆目录>\游戏\明日方舟\`：
- 8 个职业文件，**438 名干员**（官方 `character_table` + `skill_table` 转，满级数值/天赋/技能黑盒参数已代入）
- `操作手册.md`、`关卡与活动.md`、`索引.md`

## 7. 费用控制

| 改动 | 内容 |
| --- | --- |
| 超 ¥7 弹窗 | **已关**（`state/token-alert-off`，删文件即恢复） |
| 5 天观察任务 | 每天 23:15，估算「游戏区」花费，>¥3 给原因和建议 |
| 预估新增 | 游戏卡摘要 ≈ ¥0.01~0.05/天；玩游戏模型回合 ≈ ¥0.3~1.5/天（1~2 小时） |

## 8. 验证

- [x] Vulkan 设备可见，模型加载成功
- [x] `screen_look` quick 3.5s / game 4s（720×480 窗口）
- [x] `screen_ocr` 读出「清除缓存」「网络检测」，坐标正确
- [x] `mouse_control` 点击“开始唤醒”→ 游戏进入加载（**点击被游戏接受**）
- [x] 干员搜索：能天使 / 史尔特尔 / 银灰 命中
- [x] 游戏卡记录 + 摘要重建
- [ ] 长按/拖拽在游戏内实测（待做）
- [ ] 端到端试玩（待做）

## 9. 回滚

- 删 `state/token-alert-off` → 弹窗恢复
- 删 `memory-card-game*` + 还原插件 `memoryCardPromptBlock` 的 4 行 → 游戏卡消失
- 停 `LocalVLM-守护` 任务、删 `D:\llama` → 本地视觉下线（工具会返回错误，不影响 QQ）
