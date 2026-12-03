/**
 * 调试浮层（F3 式只读小面板）—— 画布右下角。
 *
 * ## 它不是什么
 *
 * 不是设置项：开关只活在**本次会话**（命令 `toggle-debug-overlay`），默认关、不写进设置页 ——
 * 它是排障工具，不是产品功能。关掉时 DOM 节点必须**真的被移除**（不是 display:none），
 * 否则"关了还有残留节点"会让布局与命中测试都说不清。
 *
 * ## 数据从哪来
 *
 * **全部复用渲染管线已经算出来的产物**：
 * - 帧图元 / 裁剪 / placement / 投影来源 → `MapOverlay.getStats()`（它由 `renderPlan` 与
 *   `buildPlacements` 每帧写入）；
 * - 选中格数 → 编辑器状态；
 * - 文档规模 → 已加载的 `MapDocument`。
 *
 * 这里**不重新跑** `buildRenderPlan` / `buildPlacements` —— 另算一份必然与画面不一致，
 * 而且把本该零成本的排障工具变成第二个性能问题。
 *
 * ## 结构
 *
 * 节点只建一次（`setEnabled(true)` 时），`update()` 之后**只改文字**，不重建 DOM。
 * 整个面板 `pointer-events: none`（样式在 `styles.css`），不拦画布手势。
 */

export interface DebugOverlaySnapshot {
  /** 本帧画出来的地形格数 */
  frameCells: number
  framePaths: number
  frameRegions: number
  /** 视口外被裁掉的地形格数（与 `frameCells` 相加 = 有地形且与视口相关的总数） */
  culledCells: number
  /** 可见标记 / 文字标注的 placement 数 */
  markers: number
  labels: number
  /** 当前选中的格数 */
  selectedCells: number
  /** 文档规模摘要（地形 N 格 · 标记 M …） */
  documentSummary: string
  /** 投影来源（`anchorSource / scaleSource`）；还没有画过一帧时为 `null` */
  projectionSource: string | null
}

/** 面板上的行（顺序固定；`update` 按下标改文字） */
const LINE_COUNT = 6

export class DebugOverlay {
  private readonly container: HTMLElement
  private root: HTMLElement | null = null
  private lines: HTMLElement[] = []

  constructor(container: HTMLElement) {
    this.container = container
  }

  isEnabled(): boolean {
    return this.root !== null
  }

  /**
   * 开 / 关。
   *
   * 关 = **真的移除节点**（验收要求"DOM 里浮层节点真的增删"）；
   * 开 = 建一次结构，之后只更新文字。
   */
  setEnabled(enabled: boolean): void {
    if (enabled) {
      if (this.root !== null) return
      const doc = this.container.ownerDocument ?? globalThis.document
      const root = doc.createElement('div')
      root.className = 'fc-debug-overlay'
      root.dataset.fcDebugOverlay = '1'
      for (let index = 0; index < LINE_COUNT; index += 1) {
        const line = doc.createElement('div')
        line.className = 'fc-debug-line'
        root.appendChild(line)
        this.lines.push(line)
      }
      this.container.appendChild(root)
      this.root = root
      return
    }
    if (this.root === null) return
    this.root.remove()
    this.root = null
    this.lines = []
  }

  /** 更新数字（节点不存在时什么也不做；只改文字，不重建 DOM） */
  update(snapshot: DebugOverlaySnapshot): void {
    if (this.root === null) return
    const totalCells = snapshot.frameCells + snapshot.culledCells
    const ratio = totalCells > 0 ? `${((snapshot.culledCells / totalCells) * 100).toFixed(1)}%` : '—'
    const texts = [
      `帧图元：地形 ${snapshot.frameCells} · 路径 ${snapshot.framePaths} · 区域 ${snapshot.frameRegions}`,
      `裁剪比：地形 ${ratio}（裁掉 ${snapshot.culledCells}）`,
      `placement：标记 ${snapshot.markers} · 文字 ${snapshot.labels}`,
      `选中格：${snapshot.selectedCells}`,
      `文档：${snapshot.documentSummary}`,
      `投影：${snapshot.projectionSource ?? '（还没有画过一帧）'}`,
    ]
    for (let index = 0; index < this.lines.length && index < texts.length; index += 1) {
      this.lines[index]!.textContent = texts[index]!
    }
  }

  destroy(): void {
    this.setEnabled(false)
  }
}
