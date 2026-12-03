# Phase 6：移动端与触控笔适配方案

> 版本：草稿 2026-12-03 · 状态：**只出方案，不写实现**。下一轮才按这里做。
> 作者：基于现有代码口径 + `Platform.isMobile` API 的可行性分析。

## 0. 现状

- `manifest.json:8` —— `"isDesktopOnly": false`。插件目前**允许移动端安装**，但 README.md:592 写着「桌面向：手势假设鼠标（双击、右键、中键），移动端尚未适配」。
- `src/editor/MapInteraction.ts` 全部手势判断写死在"左键 / 右键 / 中键 / 滚轮"这套鼠标模型上，**没有一处能被移动端复用**。
- Obsidian 提供 `Platform.isMobile`（boolean）和 `Platform.isMobileApp`（boolean），足够做能力开关。

## 1. 现有手势清单

按"功能"视角列出 —— 表格最后一列 = 在移动端**没有对应物**的。

| # | 手势 | 代码位置 | 功能 | 触屏对应物 |
|---|---|---|---|---|
| 1 | 左键 click | `MapInteraction.ts` ~345 | 选中对象 / 点格子 | ✅ 单指轻点 |
| 2 | 左键 drag（选择模式） | `MapInteraction.ts` ~271+ | 框选 / 笔迹选择 | ✅ 单指滑动 |
| 3 | 左键 drag（绘制模式） | `MapInteraction.ts` 全文 | 刷地形 / 画形状 | ✅ 单指滑动 |
| 4 | 左键 click 绘制中 | `MapInteraction.ts` 多 | 路径逐点 / 区域逐点 | ✅ 单指轻点 |
| 5 | **右键** | `MapInteraction.ts:216` | 结束草稿 / 删除形状 | ❌ **长按**（需新增识别） |
| 6 | 中键 drag | `MapInteraction.ts:242` 放行 | Canvas 原生平移 | ✅ 双指拖拽（原生） |
| 7 | **滚轮** | 全放行 | 缩放 | ✅ 双指捏合（原生） |
| 8 | **双击形状** | `MapInteraction.ts` ~246 | 重命名形状 | ⚠️ 触屏双击与 Obsidian 放大冲突 |
| 9 | Space 拖拽 | 全放行 | Canvas 平移 | ✅ 双指拖拽（原生） |
| 10 | **Ctrl/Cmd+Z** | `main.ts` Scope | 撤销 | ❌ 按钮（键盘不完整） |
| 11 | **D 键** | `main.ts` Scope | 切换绘制/选择模式 | ❌ 按钮 |
| 12 | **Shift+Click** | 多 | 加选 / 多点 | ❌ 触屏 Shift 不便 |

**结论**：12 条里 6 条（#5, #8, #10–#12）需要移动端方案；其余直接复用或原生接管。

## 2. 映射建议

### 2.1 核心手势

| 桌面 | 移动端 | 备注 |
|---|---|---|
| 单击 / 拖动 | **单指轻点 / 滑动** | 左键的 100% 职责归它 |
| 右键（结束草稿 / 删除形状） | **长按** | 需要手势识别层区分"移动中 vs 长按停住" |
| 中键拖拽 | **双指拖拽** | 全放行给 Canvas 原生，不拦 |
| 滚轮 | **双指捏合** | 同上 |
| 双击重命名 | **长按 + 弹快捷菜单** | 触屏双击与 Obsidian 放大冲突，不用它 |

### 2.2 关键约束：双指时绝不落笔

移动端最大陷阱 —— 用户用双指捏合缩放时，第一根手指的 `pointerdown` 会让我们的绘制/选择逻辑启动；然后捏合导致第一根手指 `pointermove`，我们就把"缩放"当成了"刷地形"。

解法：`pointerdown` 之后立刻检查 `event.pointerType === 'touch'`，并读取 `event.buttons === 1`（单指）。一旦检测到双指（`buttons >= 2`，或后续 `pointerdown` 又来一个），**立刻退出** —— 让原生接管。

这条必须放在手势识别层里做，宿主只负责"接好 / 退出"。

### 2.3 命令面板弱化

- 快捷键在触屏上大部分失效（`Ctrl/Cmd+Z`、`D`、`Shift+Click` 都靠硬件键）。
- 侧栏面板按钮成为移动端主要入口。已有的 `plugin.buildActions()` → 面板按钮的分发链**天然能在触屏上工作**，不需要改。
- 需要做的只是"移动端的面板按钮文案加后缀"（例如"撤销 [Ctrl/Cmd+Z]"在移动端改成"撤销"）。

## 3. 代码里要改的点

> 不是这些文件行直接改 —— 是**从这里拆出手势识别层**再做。宿主层只做薄适配。

### 3.1 新建：手势识别层（纯函数 + 单测）

**`src/editor/gestureRecognizer.ts`**（新文件）

职责：接收一串 PointerEvent，输出语义化手势事件。不 import Obsidian。

```ts
// 只识别"这段事件序列是什么手势"，不碰 DOM 不碰 Editor
type GestureSemantics =
  | { kind: 'tap'; point: Point }           // 单指轻点（短距短时长）
  | { kind: 'drag'; start: Point; end: Point } // 拖动（超过阈值）
  | { kind: 'longPress'; point: Point }     // 长按（>300ms 停住）
  | { kind: 'twoFinger'; action: 'pan' | 'pinch' } // 双指 → 交给原生
```

这个文件要：
- 只接受 PointerEvent 字段（不 import Obsidian）
- 维护内部状态机（idle → pressed → dragging | longPressing | twoFinger）
- 每条 transition 纯函数、可单测

### 3.2 宿主层：三处薄适配

**`src/editor/MapInteraction.ts`**（改）

- 第 216 行 `event.button === 2`（右键）→ 移动端改读 `gesture.kind === 'longPress'`
- 第 242 行 `event.button !== 0`（只接管左键）→ 移动端改读 `gesture.kind !== 'tap' && gesture.kind !== 'drag'`
- 第 246 行 双击判定 → 移动端走"长按弹快捷菜单"

### 3.3 命令层：不写死"有桌面快捷键"

**`src/main.ts`**（改 buildActions 的 describe）

- 移动端的 describe 不要写 `Ctrl/Cmd+Z 可撤销` —— 改成 `可在面板点击撤销`
- 用 `Platform.isMobile` 做能力开关

### 3.4 不改的（直接放行）

- `manifest.json`：`isDesktopOnly` 已经是 `false`。允许移动端安装，但**不承诺交互可用**是对的。等适配完再补 README。
- 覆盖层的 `pointer-events: none`：不变（移动端同样需要底层覆盖层不拦事件）
- `getUiExclusions()`：工具条 / 卡片等原生控件排除逻辑，触屏同样适用

## 4. 验收（可判伪）

三条都能用自动化断言钉住，不靠目测。

### 4.1 双指缩放时画布不误落笔

**场景**：移动端 Canvas 里先刷一片 A 地形，然后启动双指捏合缩放（模拟两条 pointer），结束后断言地形数据零变化。

**实现**：冒烟脚本里 `Platform.isMobile = true` 分支 → 模拟 pointerdown 两次 + pointermove（捏合）→ 断言 `terrain` 所有键值与缩放前完全相同。

### 4.2 长按 = 右键：结束草稿 / 删除形状

**场景**：草稿一段路径 → 长按 400ms → 草稿被删掉（或路径命名被弹起）。

**实现**：冒烟脚本里构造"多点 pointerdown 停住 400ms → pointerup"序列，断言 editor 的 draft 被结束、`onShapeDeleted` 回调被触发。

### 4.3 桌面端行为逐字节不变

**场景**：同一组事件序列（点击 / 拖动 / 右键 / 滚轮）在 `Platform.isMobile = false` 分支下的输出，与**当前 commit** 的冒烟结果逐字节对比。

**实现**：手势识别层在桌面端返回"tap"（左键轻点）→ 宿主分支完全走老逻辑，terrain/op/history 数字**必须**与当前基线一致。任何一行漂移都是回归。

## 5. 这一版**不做**的（写进 T6 的 next 字段）

- 触屏笔（Apple Pencil / S-Pen）的压感适配 —— 需要硬件 API，放得更远
- 自定义快捷手势（画一个圈 = 闭合路径）— 复杂度高，等手势识别层跑稳
- 完整的"移动端 UI"（底部工具栏、大按钮等）— 是下一个需求池，不在 Phase 6

## 6. 实施顺序（给下一轮的 TODO）

1. **建手势识别层** `src/editor/gestureRecognizer.ts` —— 纯函数 + 单测（先写断言让它红）
2. **宿主薄适配** `MapInteraction.ts` —— 在 PointerEvent 入口处接识别层，`button === 2` 等分支换成 `gesture.kind`
3. **命令面板 describe 能力开关** —— `Platform.isMobile ? '面板点击' : 'Ctrl/Cmd+Z'`
4. **四道门 + 破坏性验证** —— 桌面行为逐字节不变那条要红一次再还原
5. **部署到 test-vault + 真机验证** —— Android 上装 Obsidian Mobile 实测

## 附：manifest.json 现状

```json
{
  "id": "project-kaki",
  "version": "1.4.3",
  "isDesktopOnly": false   // ← 保持不动
}
```

要不要改 `isDesktopOnly`？**不要**。理由：
- 改成 `true` 会让移动端用户在 Obsidian 里搜不到这个插件 —— 即使命令面板 / 侧栏面板里的 UI 组件**本来就能在移动端用**（那些是 DOM，不是画布）。
- 保持 `false` + README 里补一行"画布交互需等移动端适配"，比强行锁住合理。
- 等手势识别层跑稳了，README 里的「桌面向」那行再改掉。
