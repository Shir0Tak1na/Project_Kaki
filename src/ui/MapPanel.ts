/**
 * 地图面板：右侧边栏里的一个视图，把常用动作变成按钮。
 *
 * 为什么需要它：常用命令原本只能走 `Ctrl+P` 再搜一次，用起来很累。
 * 面板把动作按用途分组排好，点一下就等于执行命令 —— 而且**只在开发者模式**下
 * 才显示开发用探针，避免误触（命令面板里的探针同样会被隐藏，见 `registerActions`）。
 *
 * 这个类刻意不认识具体命令：它只拿"动作清单"并把它们画成按钮，
 * 因此命令面板与面板永远一致（同一份定义，`main.ts` 的 `buildActions`）。
 *
 * ## 关于"挤"和"卡"（第一版的真实反馈）
 *
 * 第一版每个按钮都带一行描述，侧边栏一窄就换行成三四行，又挤又乱；而且每次
 * 布局变化都整块重建 DOM。现在：
 * - **一行一个动作**：描述文字移到 `title`（悬停提示），只保留顶部一块状态区；
 * - **状态签名**：把「顶部状态 + 每个动作的可用性 + 开发者模式」压成一个字符串，
 *   签名不变就**直接跳过重绘** —— 切视图/改布局时通常什么都不会变，于是什么也不做；
 * - **只在可见时重绘**，并且同一帧内的多次请求合并成一次（`requestAnimationFrame`）。
 */

import {
  MODAL_ACTIONS,
  PANEL_EMPTY_HINTS,
  PANEL_QUICK_START_TITLE,
  PANEL_SECTION_TITLES,
  PANEL_SUMMARY,
  PANEL_TAB_LABELS,
  PANEL_TITLES,
  SELECTION_TEXT,
  devToolsSectionTitle,
  unknownTypeLabel,
} from './strings.ts'
import { ItemView, setIcon, type WorkspaceLeaf } from 'obsidian'
import {
  formatSelectionFieldValue,
  SELECTION_EMPTY_HINT,
  type ObjectBatchInfo,
  type SelectionActionId,
  type SelectionInfo,
} from '../editor/selection.ts'
import {
  LAYER_KEYS,
  LAYER_TABLE,
  isLayerVisible,
  type LayerKey,
  type LayerSpec,
  type LayerVisibility,
} from '../render/layerVisibility.ts'
import {
  OVERLAY_FIELDS,
  type CategoryOverlayFieldSpec,
  type FieldId,
  type OverlayStyle,
  type OverlayStyles,
} from '../render/overlayFields.ts'
import { createCollapsibleGroup } from './collapsible.ts'
import { QUICK_START_PANEL } from './quickStart.ts'
import {
  renderOverlayFieldSection,
  type CategoryUsageRow,
  type OverlaySectionHost,
} from './settingsSections.ts'
import {
  renderBrushSection,
  renderSelectionModeSection,
  renderToolSection,
  toolControlsSignature,
  type ToolControlsHost,
  type ToolSectionOptions,
} from './toolSections.ts'

export const MAP_PANEL_VIEW_TYPE = 'fictional-cartographer-panel'

type MapPanelTab = keyof typeof PANEL_TAB_LABELS
const PANEL_TAB_ORDER: readonly MapPanelTab[] = ['edit', 'inspect', 'layers']

export type PanelActionGroup = 'panel' | 'map' | 'edit' | 'def' | 'file' | 'dev'

export interface PluginAction {
  /** 命令 id（不含插件前缀） */
  id: string
  name: string
  icon?: string
  group: PanelActionGroup
  /** 仅在开发者模式下可见（面板与命令面板同时隐藏） */
  devOnly?: boolean
  /**
   * **不进地图面板**（命令面板与设置页照旧能用）。
   *
   * 用于"归设置页、不常用"的文件级动作：导入 / 导出定义文件不依赖地图层，
   * 摆在画布侧栏里既占位置，又容易被当成"导出当前这张地图"（那是 `export-map…`）。
   */
  panelHidden?: boolean
  /** 现在是否可以执行（面板据此禁用按钮） */
  available?: () => boolean
  /**
   * 命令面板里是否**出现**（不是灰掉）。
   *
   * 用户口径：没有选区 / 没有剪贴板时，"复制 / 粘贴 / 旋转"这些命令不该占着命令面板 ——
   * 它们连"点了报错"的价值都没有（用户还没有要复制的东西）。返回 false 时 Obsidian 直接隐藏。
   */
  visible?: () => boolean
  /** 悬停提示里的状态说明 */
  describe?: () => string
  run: () => void | Promise<void>
}

export interface MapPanelDeps {
  getActions: () => PluginAction[]
  /** 顶部状态行：当前地图与地图层 */
  getSummary: () => string
  /**
   * 当前选中的对象（检查器要显示的信息）；`null` = 没选中。
   *
   * 与 `getActions` / `getLayerVisibility` 同一思路：面板不认识编辑器，
   * 它只拿"要显示什么"，改状态全部回到外面执行。
   */
  getSelection: () => SelectionInfo | null
  /** 改名（文字标注改的是它的文字）；空串 = 清空名字 */
  onRenameSelection: (name: string) => void
  /** 改链接（空串 = 清除链接） */
  onSetSelectionLink: (link: string) => void
  /** 打开"从库里选笔记"的选择器 */
  onPickSelectionNote: () => void
  /** 删除当前选中项（走既有删除实现，可撤销） */
  onDeleteSelection: () => void
  /**
   * 「类型」下拉的候选清单（内置 + 自定义，由 `main.ts` 按 `SelectionInfo.typeSource` 去查目录）。
   *
   * 面板不认识任何目录：它只知道"给我当前选中项该有的候选项"。当前值不在候选里时
   * （本机没有这个定义），面板会自己补一条「未知（ID）」——用户因此**有办法改掉它**，
   * 而不是看着一个改不动、也看不懂的值。
   */
  getSelectionTypeOptions: () => ReadonlyArray<{ value: string; label: string }>
  /** 改类型（值就是候选里的 `value`） */
  onSetSelectionType: (value: string) => void
  /**
   * 改当前选中项的某个字段。**传原始文本**，解析与范围检查都在外面（编辑器那一层）做：
   * 面板不认识"虚线"该怎么解析，也不该认识 —— 否则同一套规则会出现两份。
   * 空串 = 清除该字段（`null`，例如"清除单格叠加色"）。
   */
  onSetSelectionField: (field: string, rawValue: string) => void
  /** 给点对象（标记 / 名称）设坐标；面板已经把两个输入框解析成数字 */
  onSetSelectionPosition: (x: number, y: number) => void
  /** 把当前选中项整体移到视口中心（形状按包围盒中心平移） */
  onMoveSelectionToViewportCenter: () => void
  /**
   * 现在有没有"要操作的画布"（有活动画布 ⇒ `true`）。
   *
   * 与 `getLayerVisibility` 同一理由由外部注入：面板不认识工作区，"谁在前台"是宿主的事。
   * 它为假时（用户切到了一篇笔记 / PDF，或一张画布都没开）：三节控件显示
   * 「当前没有打开的地图」，图层开关与图例置灰 —— 面板**整块**都不可操作（ISSUE-007）。
   */
  hasActiveCanvas: () => boolean
  /**
   * 六个图层当前的可见性。
   *
   * 为什么由外部注入、而不是面板自己去读插件设置（以及为什么这两个依赖是**必填**的）：
   * - 面板是 `ItemView`，它不认识插件实例。动作清单已经是这个思路（`getActions`），
   *   图层开关沿用同一套 —— 面板只负责"画出来"，状态与副作用都在外面。
   * - **必填而不是可选 + 兜底**：上一批刚因为"两处状态 + 可选兜底"吃过亏
   *   （`ENGINEERING-NOTES.md` §5.12：名称可见性曾在编辑器和设置里各存一份）。
   *   改成必填之后，"忘了接线"会在编译期报错，而不是变成一个点了没反应的按钮。
   */
  getLayerVisibility: () => LayerVisibility
  /**
   * 切换某一层：写插件设置 → 广播 → 画布立刻变（面板随后自己刷新）。
   *
   * 注意面板**不**自己改状态：它连"状态存在哪里"都不该知道。
   */
  onToggleLayer: (key: LayerKey, value: boolean) => void
  /**
   * 面板顶部那份「快速上手」清单**现在要不要显示**（两份引导各管各的，`A3`）。
   *
   * 与 `getLayerVisibility` 同一理由：面板不认识插件设置，只拿"要显示什么"，
   * 隐藏 / 恢复都交回外面执行（写设置 + 落盘都在 `main.ts`）。
   */
  getQuickStartVisible: () => boolean
  /** 隐藏面板这份引导（落盘；设置页那份不受影响） */
  onHideQuickStart: () => void
  /**
   * 重新显示面板这份引导。
   *
   * 隐藏之后面板仍留一行「显示」可点回来 —— 引导本身是"找不到入口"的解法，
   * 做成单向门就自相矛盾了（用户明确要求"必须可关闭且可逆"）。
   */
  onShowQuickStart: () => void
  /**
   * **整批编辑**要显示的数据（§C.5）；`null` = 当前不是多选（这一节整块不出现）。
   *
   * 与 `getSelection` 同一思路：面板不认识编辑器与文档，它只拿"要显示什么"。
   * 选中 ≥ 2 格时返回一份带字段混合状态的清单；恰好 1 格时仍走既有检查器
   * （那时它就是"一个地块对象"，逐字段编辑已经够用）。
   */
  getBatchEdit: () => BatchEditInfo | null
  /**
   * 「数据显示」里那几行**只读读数**（§2.6 形态 3）：单选一格时的温度 / 深度 / 生物群系，
   * 已经按**当前展示单位**格式化好（与画布信息卡同一份 `describeCellReadings`）。
   *
   * `null` = 不是"恰好一格"这种情形（对象 / 多格 / 没选中），这几行就不出现。
   * 与 `getBatchEdit` 同一思路：面板只画，格式化与目录解析全在外面。
   */
  getSelectionReadings: () => ReadonlyArray<{ label: string; value: string }> | null
  /**
   * 「数据显示」的**多对象形态**（§2.6「多个**同类**对象」）：`null` = 当前不是多选对象。
   *
   * 由编辑器现算（文档 + 目录解析 + 那张表都在它那儿），面板只画。异类混选在编辑器里
   * 就被归一化掉了，所以面板拿到的这一份**一定同类** —— 公共字段（类型 / 链接）因此成立。
   */
  getObjectBatch: () => ObjectBatchInfo | null
  /** 把某一项**移出**这次选择（不删除对象；选择不进撤销栈） */
  onRemoveObjectItem: (id: string) => void
  /** 给选中的**全部**对象设同一个类型（图标 / 路径类型 / 区域类型）；一次提交 = 一条历史 */
  onSetObjectsType: (value: string) => void
  /** 给选中的**全部**对象设同一个链接（空串 = 清除） */
  onSetObjectsLink: (link: string) => void
  /** 删除选中的**全部**对象（一次提交 = 一条历史，Ctrl+Z 一次全回来） */
  onRemoveObjects: () => void
  /**
   * 给当前选择的每一格写同一个字段。**传原始文本**：解析与范围检查都在外面做
   * （与 `onSetSelectionField` 同一条纪律）。空串 = 清除该字段。
   */
  onSetCellsField: (field: string, rawValue: string) => void
  /**
   * 一键清空选择（对象选中 + 格选择）。
   *
   * 选择**不进撤销栈**（§C.3），所以这个动作也没有"撤销"可言 —— 它是"取消看我选的那些"。
   */
  onClearSelection: () => void
  /**
   * 「显示图例」当前是否打开（来自插件设置）。
   *
   * 图例属于**地物**那一组（它列的是"地图上有什么"），与图层开关同一处出现一次 ——
   * 不再在别处重复挂一个同名开关（§5.12）。
   */
  getShowLegend: () => boolean
  /** 切换图例显示（写设置 + 广播） */
  onToggleLegend: () => void
  /**
   * ---- 数值图层参数（§F.1 第三组）----
   *
   * 这一组的控件与**设置页**是**同一份渲染**（`settingsSections.ts`）：
   * 用户的诉求是"不想每次都去设置界面，尽可能利用侧边栏"，而两处各写一遍必然分叉。
   * 面板因此只提供"读写方式"，不认识设置本身（同 `getLayerVisibility` 的思路）。
   */
  getOverlayStyles: () => OverlayStyles
  onSetOverlayStyle: (field: FieldId, patch: Partial<OverlayStyle>) => void
  onResetOverlayRamp: (field: FieldId) => void
  onSetOverlayCategoryColor: (field: FieldId, categoryId: string, color: string) => void
  /** 当前地图上真的用到过的分类（面板只列这些；由插件层现算） */
  getCategoryUsage: (spec: CategoryOverlayFieldSpec) => ReadonlyArray<CategoryUsageRow>
  /**
   * ---- 工具 / 笔刷 / 选择方式（§F.2）----
   *
   * 这三节控件是**从画布浮窗搬来的**（ISSUE-002「找不到生物群系笔刷」、
   * ISSUE-004「筛选和绘制在同一个框里」）。搬家的意义是"要改什么就在侧栏改"，
   * 浮窗因此只留下状态与撤销/重做（见 `MapToolbar`）。
   *
   * 面板照旧不认识编辑器与目录：控件怎么画在 `toolSections.ts`，读写全部走这个宿主。
   */
  getToolControls: () => ToolControlsHost
}

/** 整批编辑那一节要显示的一份数据（由插件层从"当前选择 + 文档"现算） */
export interface BatchEditInfo {
  /** 选中的格数 */
  count: number
  /**
   * 头部那**一行摘要**（§2.6：多格 ⇒ 整批编辑 + **摘要 1 行进侧栏头部**）。
   *
   * 用户追加口径原话（m01930）：「多选模式，侧栏里稍微加一行显示，**不要裸着**」——
   * 形态照施工文件给的例子：`苔原 30 · 雪原 12 · 3 格无数据`。
   * 由插件层格式化（面板不认识文档与目录，只画这一行字）。
   */
  summary: string
  /**
   * 这批格的**统计行**（坐标范围 / 温度众数 / 温度平均 / 缺数据与兜底格 / 生物群系清单 / 已不存在）。
   *
   * §C.4 那份统计原来长在画布信息卡上；W2-3 把卡片降级成"只做进行中的事"之后，
   * 它**必须搬进侧栏**（用户验收时当场指出："并没有收进侧栏里"）。
   * 与卡片共用 `selectionStatRows`，不在这里另算一份。
   */
  details: ReadonlyArray<{ label: string; value: string }>
  /** 每个可批量写的字段：标签 / 单位 / 这批里混不混（有的有值、有的没有）/ 有几格没数据 */
  fields: ReadonlyArray<{
    key: string
    label: string
    unit: string
    /** 这批格里**既有有值的、也有没有值的** → 输入框留空，且提示"不猜共同值" */
    mixed: boolean
    /** 有几格没有这个字段的值 */
    missing: number
  }>
  /** 选择里"地图里已经没有了"的格数（撤销 / 重载之后可能出现，§C.3） */
  missing: number
}

/**
 * 面板**尾部**那几个动作组的顺序（UI 整理 W1④ · 施工文件 §2.4 的定稿顺序）。
 *
 * 「编辑」组**不在这里**：它要画在面板上部、紧贴数据显示面板
 * （用户口径"编辑部分要放在数据显示面板下面，不然是反直觉的"），
 * 所以由 `renderEditSection` 单独渲染，见 `EDIT_GROUP_TITLE`。
 */
const GROUP_ORDER: ReadonlyArray<{ group: PanelActionGroup; title: string }> = [
  // 「panel」只含「打开地图面板」，而它已 `panelHidden`（面板里点它必然没反应）⇒ 这一组通常是空的
  { group: 'panel', title: '' },
  { group: 'map', title: PANEL_SECTION_TITLES.mapLayers },
  // 定义管理（增删改自定义地形/标记/路径类型/区域类型）：从设置页搬来之后单独成组，
  // 摆在地图层之后 —— 它既不是画布操作，也不是文件导入导出
  { group: 'def', title: PANEL_SECTION_TITLES.definitions },
  { group: 'file', title: PANEL_SECTION_TITLES.fileExport },
  { group: 'dev', title: devToolsSectionTitle() },
]

/** 「编辑」那一组的标题（位置由 `renderEditSection` 决定，不在 `GROUP_ORDER` 里） */
const EDIT_GROUP_TITLE: string = PANEL_SECTION_TITLES.edit

/**
 * 按 `dataset` 的键值找第一个后代元素（面板用来在重建后认回"同一个控件"）。
 *
 * 与 `collectByClass` 那类选择器不同：这里认的是**数据身份**而不是样式类 ——
 * 样式可以随排版改，`dataset.fcFocusKey` 是契约。
 */
function findByDataset(root: HTMLElement | null | undefined, key: string, value: string): HTMLElement | null {
  if (root === null || root === undefined) return null
  const walk = (node: HTMLElement): HTMLElement | null => {
    if (node.dataset?.[key] === value) return node
    for (const child of (node.children ?? []) as unknown as HTMLElement[]) {
      const found = walk(child)
      if (found !== null) return found
    }
    return null
  }
  return walk(root)
}

/**
 * 给 `ToolControlsHost` 换上**面板自己的**"请求重绘"。
 *
 * 为什么不在 `main.ts` 里直接写 `refreshPanel()`：面板的重绘是**签名门控**的
 * （状态没变就跳过），而"用户点了一个控件"这件事本身不在签名里 ——
 * 只清签名 + 排帧，才能保证这一帧一定重建。
 */
function toolControlHostWithRerender(
  host: ToolControlsHost,
  requestRerender: () => void,
  createSection: (parent: HTMLElement, options: ToolSectionOptions) => HTMLElement,
): ToolControlsHost {
  // `createSection` 也换成面板自己的实现 —— 只有它拿得到 `openGroups` / `userToggledGroups`
  return { ...host, requestRerender, createSection }
}

/** 渲染一个动作时拿得到的东西（面板只画界面，写入全部回 `deps`） */
interface SelectionActionContext {
  block: HTMLElement
  info: SelectionInfo
  deps: MapPanelDeps
}

/**
 * 检查器的**动作渲染表**：一个动作一个渲染函数。
 *
 * 这里只负责"画出控件 + 把用户的输入交回 `deps`"；**实现仍然复用既有代码**
 * （`main.ts` → `MapEditor.setSelectionLink / setSelectionName / removeSelection`，
 * 都走既有的撤销栈与落盘路径）。为表格另写一份实现，就等于把"可撤销"这件事
 * 复制成两份、迟早分叉。
 *
 * ### 加一个新 kind 时这里**不用改**（面板读的是 `SELECTION_KINDS[kind].actions`）
 * 只有当你需要一种**全新的动作**（例如"改温度带"）时，才在这里加一行，
 * 并在 `main.ts` / `MapEditor` 里给那个动作一个复用既有路径的实现。
 */
const SELECTION_ACTION_RENDERERS: Record<SelectionActionId, (context: SelectionActionContext) => void> = {
  rename: ({ block, info, deps }) => {
    const row = block.createEl('div', { cls: 'fc-selection-row' })
    const input = row.createEl('input', { cls: 'fc-selection-input' })
    input.type = 'text'
    input.value = info.name
    input.placeholder = '名称（留空 = 不显示名字）'
    input.dataset.fcRole = 'name'
    const commit = (): void => {
      if (input.value === info.name) return
      deps.onRenameSelection(input.value)
    }
    input.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter') return
      event.preventDefault()
      commit()
    })
    input.addEventListener('blur', commit)
    block.createEl('div', { cls: 'fc-selection-hintline', text: '名称：显示在地图上的文字' })
  },

  link: ({ block, info, deps }) => {
    const row = block.createEl('div', { cls: 'fc-selection-row' })
    const input = row.createEl('input', { cls: 'fc-selection-input' })
    input.type = 'text'
    input.value = info.link
    input.placeholder = '链接的笔记（留空 = 不链接）'
    input.dataset.fcRole = 'link'
    const commit = (): void => {
      if (input.value === info.link) return
      deps.onSetSelectionLink(input.value)
    }
    input.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter') return
      event.preventDefault()
      commit()
    })
    input.addEventListener('blur', commit)

    const buttons = block.createEl('div', { cls: 'fc-selection-buttons' })
    const pickButton = buttons.createEl('button', { cls: 'fc-panel-button fc-selection-button' })
    pickButton.dataset.fcRole = 'pick-note'
    pickButton.createEl('span', { cls: 'fc-panel-button-label', text: '选择笔记…' })
    pickButton.addEventListener('click', () => deps.onPickSelectionNote())

    const clearButton = buttons.createEl('button', { cls: 'fc-panel-button fc-selection-button' })
    clearButton.dataset.fcRole = 'clear-link'
    clearButton.createEl('span', { cls: 'fc-panel-button-label', text: '清除链接' })
    // 本来就没链接时按不动：点了也不会有任何变化（灰掉比"点了没反应"清楚）
    clearButton.disabled = info.link.length === 0
    clearButton.addEventListener('click', () => deps.onSetSelectionLink(''))

    block.createEl('div', {
      cls: 'fc-selection-hintline',
      text: '链接：在画布上点这个对象时会跳回那篇笔记',
    })
  },

  delete: ({ block, deps }) => {
    const row = block.createEl('div', { cls: 'fc-selection-buttons' })
    const button = row.createEl('button', { cls: 'fc-panel-button fc-selection-button mod-warning' })
    button.dataset.fcRole = 'delete'
    button.createEl('span', { cls: 'fc-panel-button-label', text: MODAL_ACTIONS.delete })
    button.addEventListener('click', () => deps.onDeleteSelection())
  },
}

export class MapPanelView extends ItemView {
  private readonly deps: MapPanelDeps
  /** 上次渲染时的状态签名：相同就跳过重绘（这是"卡"的主要对策） */
  private lastSignature: string | null = null
  /** 当前 tab 只影响面板布局，不写设置、不进地图文件 */
  private activeTab: MapPanelTab = 'edit'
  /** 每个 tab 各自的滚动位置；普通重绘仍共用 captureScrollTop / restoreScrollTop */
  private readonly tabScrollTops = new Map<MapPanelTab, number>()
  /** 点 tab 后、下一次重建前的旧 tab：这次重建不能再把旧 DOM 的滚动位置记到新 tab 上 */
  private tabSwitchFrom: MapPanelTab | null = null
  /** 上一次渲染出来的折叠组（role → 元素）：重建前用它把"哪些是展开的"读回来 */
  private readonly groupEls = new Map<string, HTMLDetailsElement>()
  /**
   * 用户当前展开着的组（role 集合）。
   *
   * 为什么要有它：改一个字段就会整块重建面板，而重建出来的 `<details>` 一律收起 ——
   * 真实库里的反馈是"每次调整完格的信息就自动收在一起了，每一次都要点一下"。
   * 状态**从 DOM 读**（`<details>.open` 是浏览器改的，我没法从事件里可靠得知），
   * 重建前记下来、重建时再传回去（`collapsible.ts` 的 `open` 选项）。
   */
  private readonly openGroups = new Set<string>()
  /**
   * 用户**手动**开合过的那几组（role 集合）。
   *
   * `openGroups` 记的是"现在开着"，而三节（工具 / 笔刷 / 选择方式）还多一层"默认跟当前工具走"：
   * 笔刷那一节默认只在使用笔刷时展开。只看 `openGroups` 的话，用户手动收起笔刷之后再切回
   * 笔刷工具，它又会自己弹开 —— 手动决定必须盖过默认，所以另记一份"谁被手动动过"。
   */
  private readonly userToggledGroups = new Set<string>()
  /**
   * 是否已经画过至少一次。
   *
   * 用它而不是 `contentEl.childElementCount > 0` 来判断"DOM 是不是空的"：
   * 一是自明（"我画过没有"比"别人有没有塞东西"更贴近意图），
   * 二是假 DOM/精简环境里 `childElementCount` 未必存在，一旦缺失，
   * `undefined > 0` 恒为假 —— 跳过重绘的策略会静默失效，只表现为"莫名卡顿"。
   */
  private rendered = false
  private frameHandle: number | null = null
  /**
   * 重建前记下的"用户正在打字的那个输入框"（`dataset.fcFocusKey` 作身份）。
   *
   * 为什么需要：面板是**整块重建**式重绘，而 §E 要求"键入即把笔刷打回未确认"——
   * 那一步会写编辑器状态、触发重绘，输入框被换成新的：用户打到一半的数字和焦点一起没了，
   * 表现就是"数字打不进去"。浮窗时期靠"有焦点就不改它的字"绕开，面板没有那个余地
   * （旧元素已经不在 DOM 里），所以改成"重建后放回去"。
   * 与 `openGroups` 是同一类处理：把用户正在做的操作从 DOM 读出来再还原。
   */
  private focusedInput: { key: string; value: string; start: number | null; end: number | null } | null = null

  constructor(leaf: WorkspaceLeaf, deps: MapPanelDeps) {
    super(leaf)
    this.deps = deps
  }

  override getViewType(): string {
    return MAP_PANEL_VIEW_TYPE
  }

  /** 标签页标题（`View` 的抽象成员叫 getDisplayText，不是 getDisplayName） */
  override getDisplayText(): string {
    return '地图'
  }

  override getIcon(): string {
    return 'map'
  }

  override async onOpen(): Promise<void> {
    this.contentEl.addClass('fc-panel-root')
    this.render(true)
  }

  override async onClose(): Promise<void> {
    if (this.frameHandle !== null) {
      window.cancelAnimationFrame(this.frameHandle)
      this.frameHandle = null
    }
  }

  /** 视图当前是否可见（不可见就根本不用重绘） */
  private isVisible(): boolean {
    const el = this.containerEl
    if (typeof el?.isShown === 'function') return el.isShown()
    return el?.offsetParent !== null
  }

  /**
   * 请求重绘：同一帧内多次请求只重绘一次，且**不可见时直接跳过**。
   *
   * 调用方（切视图、改布局）不必关心频率 —— 密集调用在这里被吸收掉。
   */
  requestRender(): void {
    if (this.frameHandle !== null) return
    if (!this.isVisible()) return
    const schedule =
      typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function'
        ? window.requestAnimationFrame.bind(window)
        : (callback: () => void) => globalThis.setTimeout(callback, 16)
    this.frameHandle = schedule(() => {
      this.frameHandle = null
      this.render()
    }) as unknown as number
  }

  /**
   * 重绘面板。
   *
   * `force` 为真时忽略签名比较（例如 `onOpen` 时 DOM 还是空的）。
   */
  render(force = false): void {
    const actions = this.deps.getActions()
    const summary = this.deps.getSummary()
    const visibility = this.deps.getLayerVisibility()
    const selection = this.deps.getSelection()
    const quickStartVisible = this.deps.getQuickStartVisible()
    const rows = actions.map((action) => ({
      action,
      available: action.available ? action.available() : true,
      description: action.describe?.() ?? '',
    }))
    // 状态签名：这些东西没变就没必要重建 DOM。
    // 图层开关必须进签名（它决定六个按钮的亮/暗）；但**不要**把每帧都在变的值放进来 ——
    // 上一版把"本帧画了多少格地形"写进签名，结果平移画布时面板每帧重建 DOM（§5.9）。
    const layerSignature = LAYER_KEYS.map((key) => `${key}:${isLayerVisible(visibility, key) ? 1 : 0}`).join(',')
    // 选中项也进签名：否则"选中了另一个对象"时面板不重绘，检查器会一直显示上一个对象的信息。
    // 只放**稳定**字段（名称/链接是用户改的，不是每帧变化的），不要放坐标这类每帧都变的值。
    const selectionSignature =
      selection === null
        ? 'none'
        : `${selection.kind}:${selection.id}:${selection.name}:${selection.link}:${selection.detail}`
    const batch = this.deps.getBatchEdit()
    const readings = this.deps.getSelectionReadings()
    const objectBatch = this.deps.getObjectBatch()
    const batchSignature =
      batch === null
        ? 'batch:none'
        : `batch:${batch.count}:${batch.missing}:${batch.summary}:${batch.details.map((row) => `${row.label}=${row.value}`).join('|')}:${batch.fields.map((field) => `${field.key}/${field.mixed ? 1 : 0}/${field.missing}`).join(',')}`
    /**
     * 「显示」那一组（§F.1 三组）也要进签名：
     * - 数值图层的样式（配色锚点 / 分类配色 / 不透明度 / 显示方式 / 单位）**就是控件里的值**，
     *   不进签名就会出现"在设置页改了配色，面板里还是旧控件"（§5.9 的老毛病）；
     * - 分类字段还多一样：**地图上出现过哪些群系**决定列哪几行，所以把清单也压进签名。
     */
    const overlays = this.deps.getOverlayStyles()
    const overlaySignature = OVERLAY_FIELDS.map((spec) => {
      const usage = spec.numeric
        ? ''
        : this.deps
            .getCategoryUsage(spec)
            .map((row) => `${row.id}/${row.count}`)
            .join(',')
      return `${spec.id}:${JSON.stringify(overlays[spec.id])}:${usage}`
    }).join('|')
    /**
     * 「工具 / 笔刷 / 选择方式」三节（§F.2）也一样要进签名：那三节画的就是编辑器状态本身
     * （当前工具、刷哪一层、半径、框选方式…），漏掉就会出现"点了没反应 / 还高亮着上一个"
     * 这类静默不更新（§5.9）。目录签名由 `toolControlsSignature` 一并算进去。
     */
    const toolControls = toolControlHostWithRerender(
      this.deps.getToolControls(),
      () => {
        // 控件改完状态后要"这一帧一定重绘"：写状态走的是插件层，签名未必马上变，
        // 所以先清签名再排帧（否则点了按钮面板可能停在旧值上，§5.9）
        this.lastSignature = null
        this.requestRender()
      },
      (parent, options) => this.createSection(parent, options),
    )
    const toolSignature = toolControlsSignature(toolControls)
    const signature = [
      summary,
      layerSignature,
      selectionSignature,
      // 整批编辑那一节的内容也要进签名：否则"框选的范围变了"时面板不重绘，
      // 卡片上写着 14 格而侧栏还写着 12 格（同一类"签名漏了状态就静默不更新"，§5.9）
      batchSignature,
      // 「显示图例」的当前状态进签名：否则点了之后签名没变，面板会跳过重绘，
      // 按钮上的 ●/○ 停在旧状态（同 §5.9）
      `legend:${this.deps.getShowLegend() ? 1 : 0}`,
      // 「数据显示」里那几行只读读数也要进签名：否则"在画布上刷了一格温度"之后，
      // 侧栏那行还写着旧值（同一类"签名漏了状态就静默不更新"，§5.9）
      `readings:${readings === null ? 'none' : readings.map((row) => `${row.label}=${row.value}`).join(',')}`,
      // 多对象那一段同理：选了另一个对象 / 改完公共字段之后，签名不变就会停在旧值（§5.9）
      `objects:${
        objectBatch === null
          ? 'none'
          : `${objectBatch.count}:${objectBatch.items.map((item) => item.id).join(',')}:${objectBatch.typeValue ?? '×'}:${objectBatch.link ?? '×'}`
      }`,
      `overlays:${overlaySignature}`,
      `tools:${toolSignature}`,
      `tab:${this.activeTab}`,
      // 引导的可见性也要进签名：否则点了「不再显示」之后签名没变，面板会**跳过重绘**，
      // 清单看起来"点了没反应"（同 §5.9 那条"签名漏了状态就会静默不更新"）。
      quickStartVisible ? 'qs:1' : 'qs:0',
      ...rows.map((row) => `${row.action.id}:${row.available ? 1 : 0}:${row.description}`),
    ].join('|')
    if (!force && this.rendered && signature === this.lastSignature) return
    this.lastSignature = signature

    const root = this.contentEl
    // 重建前先把"哪些组是展开的"读回来 —— 否则每次改完字段所有组都收起，
    // 用户改一个值就要重新点开一次（真实库里的反馈）
    this.captureOpenGroups()
    // 同理："正在打字的那个框"也要能还原（见 `focusedInput` 的说明）
    this.focusedInput = this.captureFocusedInput()
    // 还有滚动位置：`empty()` 会把 scrollTop 钳回 0 = 点一下控件就被弹回顶部（用户实测）
    const scrollTop = this.captureScrollTop()
    const switchingTab = this.tabSwitchFrom !== null
    if (!switchingTab && scrollTop !== null) this.tabScrollTops.set(this.activeTab, scrollTop)
    this.groupEls.clear()
    root.empty()
    root.addClass('fc-panel-root')

    this.renderPanelHeader(root, summary, quickStartVisible, selection, batch, readings, objectBatch)
    this.renderTabNavigation(root)

    // 三个容器都保留原控件；非当前 tab 只隐藏，既不复制控件，也不改变既有 dataset 抓取语义
    const editPanel = this.renderTabPanel(root, 'edit')
    this.renderEditTab(editPanel, rows, toolControls)
    const inspectPanel = this.renderTabPanel(root, 'inspect')
    this.renderInspectTab(inspectPanel, selection, batch, readings, objectBatch)
    const layersPanel = this.renderTabPanel(root, 'layers')
    this.renderLayersTab(layersPanel, rows, visibility)
    this.renderSecondaryActions(root, rows)

    this.restoreFocusedInput()
    this.restoreScrollTop(switchingTab ? (this.tabScrollTops.get(this.activeTab) ?? 0) : scrollTop)
    this.tabSwitchFrom = null
    this.rendered = true
  }

  /** 常驻头部：地图摘要 + 选择摘要 + 快速上手，都不随 tab 切换消失（画在 tab 条上方） */
  private renderPanelHeader(
    root: HTMLElement,
    summary: string,
    quickStartVisible: boolean,
    selection: SelectionInfo | null,
    batch: BatchEditInfo | null,
    readings: ReadonlyArray<{ label: string; value: string }> | null,
    objectBatch: ObjectBatchInfo | null,
  ): void {
    this.renderPersistentSummary(root, summary)
    this.renderSelectionSummary(root, selection, batch, readings, objectBatch)
    this.renderQuickStart(root, quickStartVisible)
  }

  /** 顶部地图绑定摘要（只读一行）；选择摘要的拆分见 `renderSelectionSummary` */
  private renderPersistentSummary(root: HTMLElement, summary: string): void {
    const summaryEl = root.createEl('div', { cls: 'fc-panel-summary' })
    summaryEl.createEl('div', { cls: 'fc-panel-summary-body', text: summary })
  }

  /**
   * UI-02B 常驻选择摘要（只读，在 tab 条上方）—— 回答「我现在在看什么」。
   * 五种状态：无选择 / 单格 / 单对象 / 多格 / 多对象同类。**不渲染任何可编辑控件**，
   * 「清空选择」按钮只留在检查器里（`renderSelection`），这里不重复造。
   *
   * 依赖的数据**全部**已在 `render()` 的 signature 里：
   *   - 单格   → `selectionSignature` + `readings:`
   *   - 单对象 → `selectionSignature`
   *   - 多格   → `batchSignature`（count / summary / details 里的「坐标范围」）
   *   - 多对象 → `objects:`（count / typeValue / link）
   * 把上面任一片段从签名里摘掉，摘要就会**静默不刷新**（面板不重绘，文本停在旧值）。
   */
  private renderSelectionSummary(
    root: HTMLElement,
    selection: SelectionInfo | null,
    batch: BatchEditInfo | null,
    readings: ReadonlyArray<{ label: string; value: string }> | null,
    objectBatch: ObjectBatchInfo | null,
  ): void {
    const block = root.createDiv({ cls: 'fc-panel-selection-summary' })
    block.dataset.fcSelectionSummary = 'panel'

    // 无选择
    if (selection === null && batch === null && objectBatch === null) {
      block.createDiv({ text: PANEL_SUMMARY.empty })
      return
    }
    // 多格：格数 + 坐标范围 + 地形种类分布，全部来自 BatchEditInfo 现成字段，不自己再算
    if (batch !== null) {
      const range = batch.details.find((row) => row.label === SELECTION_TEXT.rangeLabel)
      const parts: string[] = [SELECTION_TEXT.multiTitle(batch.count)]
      if (range !== undefined) parts.push(`${PANEL_SUMMARY.rangeLabel} ${range.value}`)
      parts.push(batch.summary)
      block.createDiv({ text: parts.join(PANEL_SUMMARY.separator) })
      return
    }
    // 多对象同类：已选 N 个<类型> + 共同字段是否一致（typeValue / link 为 null 即各不相同）
    if (objectBatch !== null) {
      block.createDiv({ text: PANEL_TITLES.objectBatch(objectBatch.count, objectBatch.kindLabel) })
      if (objectBatch.typeField !== null) {
        block.createDiv({ text: objectBatch.typeValue === null ? PANEL_SUMMARY.typeMixed : PANEL_SUMMARY.typeConsistent })
      }
      if (objectBatch.canLink) {
        block.createDiv({ text: objectBatch.link === null ? PANEL_SUMMARY.linkMixed : PANEL_SUMMARY.linkConsistent })
      }
      return
    }
    // 单对象：类型 + 名称（标记 / 文字 / 路径 / 区域）
    if (selection !== null && selection.kind !== 'cell') {
      block.createDiv({ text: PANEL_SUMMARY.object(selection.kindLabel, selection.name) })
      return
    }
    // 单格：坐标 + 地形（selection.detail）+ 温度 / 深度 / 群系（readings，未填写「未填」，不猜）
    if (selection !== null) {
      block.createDiv({ text: selection.detail })
      if (readings !== null) {
        for (const row of readings) {
          block.createDiv({ text: `${row.label} ${row.value}` })
        }
      }
    }
  }

  /** 三个 tab 共用同一组中文标签；原生 button 保证 Tab / Enter / Space 可达 */
  private renderTabNavigation(root: HTMLElement): void {
    const navigation = root.createEl('div', { cls: 'fc-panel-tabs' })
    navigation.setAttribute('role', 'tablist')
    for (const tab of PANEL_TAB_ORDER) {
      const button = navigation.createEl('button', { cls: 'fc-panel-tab', text: PANEL_TAB_LABELS[tab] })
      button.type = 'button'
      button.id = `fc-panel-tab-${tab}`
      button.dataset.fcPanelTab = tab
      button.setAttribute('role', 'tab')
      button.setAttribute('aria-selected', String(this.activeTab === tab))
      button.setAttribute('aria-controls', `fc-panel-tabpanel-${tab}`)
      button.addEventListener('click', () => this.setActiveTab(tab))
      button.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          this.setActiveTab(tab)
          return
        }
        // ← / → 切到相邻 tab（tablist 键盘惯例；Enter / Space 已在上面处理）。
        // 重建后按钮是新元素，所以下一帧再把焦点还给新按钮。
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
          event.preventDefault()
          const index = PANEL_TAB_ORDER.indexOf(tab)
          const nextIndex =
            event.key === 'ArrowRight'
              ? (index + 1) % PANEL_TAB_ORDER.length
              : (index - 1 + PANEL_TAB_ORDER.length) % PANEL_TAB_ORDER.length
          const next = PANEL_TAB_ORDER[nextIndex]
          if (next === undefined) return
          this.setActiveTab(next)
          const schedule =
            typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function'
              ? window.requestAnimationFrame.bind(window)
              : (cb: () => void) => globalThis.setTimeout(cb, 16)
          schedule(() => {
            findByDataset(this.contentEl, 'fcPanelTab', next)?.focus?.()
          })
        }
      })
    }
  }

  /** tab 内容容器：只换可见性，三个容器里的控件实现一字不改 */
  private renderTabPanel(root: HTMLElement, tab: MapPanelTab): HTMLElement {
    const panel = root.createEl('div', { cls: 'fc-panel-tab-panel' })
    panel.id = `fc-panel-tabpanel-${tab}`
    panel.dataset.fcPanelTabPanel = tab
    panel.setAttribute('role', 'tabpanel')
    panel.setAttribute('aria-labelledby', `fc-panel-tab-${tab}`)
    panel.hidden = this.activeTab !== tab
    panel.setAttribute('aria-hidden', String(this.activeTab !== tab))
    return panel
  }

  /** 点 tab 只改布局状态；编辑器、选择、工具与历史都不经过这里 */
  private setActiveTab(tab: MapPanelTab): void {
    if (this.activeTab === tab) return
    // 切走前先把焦点从当前面板里挪开：不 blur 的话，重建会把焦点还给记住的那个输入框，
    // 而它此刻在**将被隐藏**的 tab 里 —— 用户接着打字就看不见任何反馈（UI-02A-fix ③）。
    const doc = this.contentEl.ownerDocument ?? globalThis.document
    const active = doc?.activeElement as HTMLElement | null | undefined
    if (
      active !== null &&
      active !== undefined &&
      typeof this.contentEl.contains === 'function' &&
      this.contentEl.contains(active)
    ) {
      active.blur?.()
    }
    const scrollTop = this.captureScrollTop()
    if (scrollTop !== null) this.tabScrollTops.set(this.activeTab, scrollTop)
    this.tabSwitchFrom = this.activeTab
    this.activeTab = tab
    this.requestRender()
  }

  private renderEditTab(
    root: HTMLElement,
    rows: ReadonlyArray<{ action: PluginAction; available: boolean; description: string }>,
    toolControls: ToolControlsHost,
  ): void {
    this.renderEditSection(root, rows, toolControls)
  }

  private renderInspectTab(
    root: HTMLElement,
    selection: SelectionInfo | null,
    batch: BatchEditInfo | null,
    readings: ReadonlyArray<{ label: string; value: string }> | null,
    objectBatch: ObjectBatchInfo | null,
  ): void {
    this.renderSelection(root, selection, batch, readings, objectBatch)
  }

  private renderLayersTab(
    root: HTMLElement,
    rows: ReadonlyArray<{ action: PluginAction; available: boolean; description: string }>,
    visibility: LayerVisibility,
  ): void {
    this.renderViewSection(root, visibility)
    this.renderActionGroup(root, rows, 'map', PANEL_SECTION_TITLES.mapLayers)
  }

  /** 地图定义 / 文件与导出 / 开发工具：默认收起，开合仍走既有 openGroups 记忆 */
  private renderSecondaryActions(
    root: HTMLElement,
    rows: ReadonlyArray<{ action: PluginAction; available: boolean; description: string }>,
  ): void {
    const group = createCollapsibleGroup(root, {
      title: PANEL_SECTION_TITLES.secondaryActions,
      role: 'panel-secondary',
      open: this.openGroups.has('panel-secondary'),
      cls: 'fc-panel-group fc-panel-secondary',
      titleCls: 'fc-panel-group-title',
    })
    group.dataset.fcPanelSecondary = 'secondary'
    this.groupEls.set('panel-secondary', group)
    for (const { group: actionGroup, title } of GROUP_ORDER) {
      if (actionGroup === 'map') continue
      this.renderActionGroup(group, rows, actionGroup, title)
    }
  }

  /**
   * 一个动作组（标题 + 若干按钮 + 悬停说明）。
   *
   * 没有可见动作时**整组不出现**（而不是留一个空标题）：`panelHidden` 的两个文件级动作
   * 与开发者模式过滤都会让某几组为空。
   */
  private renderActionGroup(
    root: HTMLElement,
    rows: ReadonlyArray<{ action: PluginAction; available: boolean; description: string }>,
    group: PanelActionGroup,
    title: string,
  ): void {
    const items = rows.filter((row) => row.action.group === group)
    if (items.length === 0) return
    const list = root.createEl('div', { cls: 'fc-panel-group' })
    if (title.length > 0) list.createEl('div', { cls: 'fc-panel-group-title', text: title })
    for (const row of items) this.renderAction(list, row.action, row.available, row.description)
  }

  /**
   * 「编辑」区（§2.4 第 3 项）：工具 → 笔刷 → 选择方式 → 「编辑」动作组。
   *
   * 两条口径都写死在这里：
   * - **紧贴数据显示面板下面** —— 用户原话"编辑部分要放在数据显示面板下面，不然是反直觉的"：
   *   选中一个对象之后的下一件事就是改它；
   * - **筛选属于编辑** —— 用户原话"筛选错误的放进了地图层里面，这个应该是编辑工具"
   *   ⇒ 动作 `filter-selection` 的组已改成 `edit`（见 `main.ts`），不再挂在地图层那组下面。
   *
   * 三节控件都排在动作列表**之前**：它们是"边看画布边调"的东西，让用户先滚过一屏命令按钮
   * 才够到笔刷是本末倒置（ISSUE-002 那句话就是"找不到笔刷"）。
   */
  private renderEditSection(
    root: HTMLElement,
    rows: ReadonlyArray<{ action: PluginAction; available: boolean; description: string }>,
    toolControls: ToolControlsHost,
  ): void {
    renderToolSection(root, toolControls)
    renderBrushSection(root, toolControls)
    renderSelectionModeSection(root, toolControls)
    this.renderActionGroup(root, rows, 'edit', EDIT_GROUP_TITLE)
  }

  /** 重建前：当前焦点是不是落在面板里某个"有身份"的输入框上（`dataset.fcFocusKey`） */
  private captureFocusedInput(): { key: string; value: string; start: number | null; end: number | null } | null {
    const doc = this.contentEl.ownerDocument ?? globalThis.document
    const active = doc?.activeElement as HTMLInputElement | null | undefined
    if (active === null || active === undefined) return null
    if (typeof this.contentEl.contains === 'function' && !this.contentEl.contains(active)) return null
    const key = active.dataset?.fcFocusKey
    if (typeof key !== 'string' || key.length === 0) return null
    return {
      key,
      value: String(active.value ?? ''),
      start: typeof active.selectionStart === 'number' ? active.selectionStart : null,
      end: typeof active.selectionEnd === 'number' ? active.selectionEnd : null,
    }
  }

  /** 目标元素是不是落在当前 activeTab 那个面板里（沿父链找 `data-fc-panel-tab-panel`） */
  private isElementInActiveTab(element: HTMLElement): boolean {
    let node: HTMLElement | null = element
    while (node !== null) {
      const tab = node.dataset?.fcPanelTabPanel
      if (typeof tab === 'string' && tab.length > 0) return tab === this.activeTab
      node = (node.parentElement ?? null) as HTMLElement | null
    }
    // 不在任何 tab 面板里（常驻摘要 / tab 条 / 次级动作）：总是可见，允许还焦点
    return true
  }

  /** 重建后：把焦点、文字与光标位置放回同名的新元素上（找不到就什么都不做） */
  private restoreFocusedInput(): void {
    const captured = this.focusedInput
    this.focusedInput = null
    if (captured === null) return
    const target = findByDataset(this.contentEl, 'fcFocusKey', captured.key)
    if (target === null) return
    // 目标输入框若在**非当前 tab** 的面板里，就不还焦点 —— 宁可丢焦点，也不要把光标
    // 留在一块被 `hidden` 藏起来的区域里（UI-02A-fix ③）。
    if (!this.isElementInActiveTab(target)) return
    const input = target as HTMLInputElement
    input.value = captured.value
    input.focus?.()
    if (captured.start !== null && typeof input.setSelectionRange === 'function') {
      input.setSelectionRange(captured.start, captured.end ?? captured.start)
    }
  }

  /**
   * 「选中的对象」检查器。
   *
   * 用户的原话是：「每次先选中一个对象，然后再决定对他的操作……在侧边栏中显示对象的信息……
   * 我希望不用每次都去设置界面，而是尽可能利用侧边栏的功能」。
   *
   * 四条设计约束：
   * - **没选中时也要说一句怎么办**（用户还抱怨过"功能引导不清晰"）—— 这一行就是那个最小修复；
   * - **每个可编辑字段配一句人话**（链接是干什么的），但**不写教程**：用户嫌 UI 太多；
   * - 改完**必须落到文档并进撤销栈**：所以这里只调 `deps` 里的回调，
   *   真正的写入在编辑器/历史那一层（面板不认识文档，也不该认识）；
   * - **动作按表渲染**：这一节渲染哪些动作，读的是 `SelectionInfo.actions`
   *   （它来自 `selection.ts` 的 `SELECTION_KINDS`）。**加新对象种类时这里一行都不用改** ——
   *   这是那个"长期开放"要求里最容易退化成 if/else 的地方。
   */
  /**
   * 「类型 / 位置 / 外观」三组就地编辑（A2）。
   *
   * 用户的话是："在侧边栏中显示对象的信息，**方便调整位置，类型等等信息**……尽可能利用侧边栏"，
   * 同时反复强调"UI 有点多、功能引导不清晰"。所以这一节的做法是：
   *
   * - **默认收起**（`<details>`），面板首屏仍然只有"是什么 + 能干什么"；
   * - 三组**都从表里读**：有没有类型下拉看 `typeSource`，位置怎么表达看 `position`，
   *   外观有哪些字段看 `fields` —— 面板里**没有任何 `kind === 'xxx'` 判断**；
   * - 控件的写入全部交回 `deps`（解析、范围检查、历史与落盘都在编辑器那一层）。
   */
  private renderSelectionGroups(block: HTMLElement, info: SelectionInfo): void {
    if (info.typeField !== null && info.typeSource !== null) {
      const group = this.openGroup(block, '类型', 'type')
      const select = group.createEl('select', { cls: 'fc-selection-select dropdown' })
      select.dataset.fcField = 'type'
      const options = [...this.deps.getSelectionTypeOptions()]
      const current = info.typeValue ?? ''
      // 当前值不在候选里（本机没有这个定义）：补一条「未知（ID）」，否则下拉会显示成第一项，
      // 用户以为类型被改掉了。**保留原值**（§5.11：不认识的东西属于用户的数据）。
      if (current.length > 0 && !options.some((option) => option.value === current)) {
        options.unshift({ value: current, label: unknownTypeLabel(current) })
      }
      for (const option of options) {
        const optionEl = select.createEl('option', { text: option.label })
        optionEl.value = option.value
      }
      select.value = current
      select.addEventListener('change', () => {
        this.lastSignature = null
        this.deps.onSetSelectionType(select.value)
        this.requestRender()
      })
      group.createEl('div', { cls: 'fc-selection-hintline', text: '类型：决定它长什么样（改这一个对象，不影响别的）' })
    }

    if (info.position !== 'none' && info.positionValue !== null) {
      const group = this.openGroup(block, '位置', 'position')
      const value = info.positionValue
      if (value.kind === 'point') {
        const row = group.createEl('div', { cls: 'fc-selection-row' })
        const commit = (): void => {
          const x = Number(xInput.value)
          const y = Number(yInput.value)
          if (!Number.isFinite(x) || !Number.isFinite(y)) {
            // 输入不是数字：把框子改回当前值，**不做任何写入**（静默夹取会让界面与文件不一致）
            xInput.value = String(value.x)
            yInput.value = String(value.y)
            return
          }
          this.lastSignature = null
          this.deps.onSetSelectionPosition(x, y)
          this.requestRender()
        }
        const xInput = row.createEl('input', { cls: 'fc-selection-input fc-selection-number' })
        xInput.type = 'number'
        xInput.value = String(value.x)
        xInput.dataset.fcField = 'x'
        const yInput = row.createEl('input', { cls: 'fc-selection-input fc-selection-number' })
        yInput.type = 'number'
        yInput.value = String(value.y)
        yInput.dataset.fcField = 'y'
        for (const input of [xInput, yInput]) {
          input.addEventListener('keydown', (event) => {
            if (event.key !== 'Enter') return
            event.preventDefault()
            commit()
          })
          input.addEventListener('blur', commit)
        }
        group.createEl('div', { cls: 'fc-selection-hintline', text: '坐标：世界单位，回车或点别处后生效（可撤销）' })
      } else if (value.kind === 'cell') {
        group.createEl('div', { cls: 'fc-selection-readonly', text: `格 ${value.q}, ${value.r}（地块不能搬动）` })
      } else {
        group.createEl('div', { cls: 'fc-selection-readonly', text: `${value.points} 个顶点` })
      }

      // 点对象用坐标表达位置，形状与地块用"整体移动"更合理：只有形状给这个按钮
      if (value.kind === 'shape' || value.kind === 'point') {
        const row = group.createEl('div', { cls: 'fc-selection-buttons' })
        const button = row.createEl('button', { cls: 'fc-panel-button fc-selection-button' })
        button.dataset.fcField = 'center'
        button.createEl('span', { cls: 'fc-panel-button-label', text: '移到视口中心' })
        button.addEventListener('click', () => {
          this.lastSignature = null
          this.deps.onMoveSelectionToViewportCenter()
          this.requestRender()
        })
      }
    }

    // 字段按表里的 `group` 分两组：**外观**（这个对象自己长什么样）与
  // **数值图层**（格上的数值，覆盖层拿去上色 —— 混进外观组会让提示变成假话）
  const fieldGroups = [
    {
      title: '外观',
      role: 'appearance',
      hint: '外观：存在地图文件里，只影响这一个对象（改设置里的默认值不会动它）',
      fields: info.fields.filter((field) => (field.group ?? 'appearance') === 'appearance'),
    },
    {
      title: '数值图层',
      role: 'data',
      hint: '数值图层：覆盖层按这些数值上色。留空 = 这一格没有数据（与写 0 是两回事：0 ℃ / 海平面都是合法值）',
      fields: info.fields.filter((field) => field.group === 'data'),
    },
  ]
  for (const spec of fieldGroups) {
    if (spec.fields.length === 0) continue
    const group = this.openGroup(block, spec.title, spec.role)
    const values = info.fieldValues
    for (const field of spec.fields) {
      const row = group.createEl('div', { cls: 'fc-selection-row' })
      row.createEl('span', { cls: 'fc-selection-field-label', text: field.label })
      const current = values[field.field] ?? null
      if (field.control === 'color') {
        const picker = row.createEl('input', { cls: 'fc-selection-color' })
        picker.type = 'color'
        picker.value = typeof current === 'string' && current.length > 0 ? current : '#888888'
        picker.dataset.fcField = `field-${field.field}`
        picker.addEventListener('change', () => {
          this.lastSignature = null
          this.deps.onSetSelectionField(field.field, picker.value)
          this.requestRender()
        })
        const clear = row.createEl('button', { cls: 'fc-selection-mini' })
        clear.dataset.fcField = `clear-${field.field}`
        clear.setText('清除')
        clear.disabled = current === null
        clear.addEventListener('click', () => {
          this.lastSignature = null
          this.deps.onSetSelectionField(field.field, '')
          this.requestRender()
        })
        continue
      }
      const input = row.createEl('input', { cls: 'fc-selection-input' })
      input.type = field.control === 'number' ? 'number' : 'text'
      if (field.min !== undefined) input.min = String(field.min)
      if (field.max !== undefined) input.max = String(field.max)
      input.value = formatSelectionFieldValue(field, current)
      input.placeholder = field.control === 'dash' ? '例如 12,4；留空 = 清除这一项' : ''
      input.dataset.fcField = `field-${field.field}`
      const commit = (): void => {
        if (input.value === formatSelectionFieldValue(field, current)) return
        this.lastSignature = null
        this.deps.onSetSelectionField(field.field, input.value)
        this.requestRender()
      }
      input.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter') return
        event.preventDefault()
        commit()
      })
      input.addEventListener('blur', commit)
    }
    group.createEl('div', { cls: 'fc-selection-hintline', text: spec.hint })
  }
  }

  /** 建一个默认收起的组（`<details>`）：首屏只留"是什么 + 能干什么" */
  private openGroup(parent: HTMLElement, title: string, role: string): HTMLDetailsElement {
    // 折叠组的实现在 `collapsible.ts`（设置页与「地图定义」弹窗也用它）——
    // 三处共用一份，避免"某处忘了显式 open = false"导致"默认收起"的断言静默失效
    // 展开状态要说回来：改一个字段就整块重建，重建时若一律收起，用户就要重新点开一次
    const group = createCollapsibleGroup(parent, { title, role, open: this.openGroups.has(role) })
    this.groupEls.set(role, group)
    return group
  }

  /**
   * 把"当前哪些组是展开的"从**已经渲染出来的那些元素**上读回来。
   *
   * 读 DOM 而不是自己监听 `toggle` 事件：开合是浏览器改的 `open` 属性，
   * 直接读它最可靠，而且假 DOM 里也能测（只要测试改 `el.open` 即可）。
   */
  private captureOpenGroups(): void {
    for (const [role, element] of this.groupEls) {
      if (element.open === true) this.openGroups.add(role)
      else this.openGroups.delete(role)
    }
  }

  /**
   * 建一个可折叠的一节（`ToolControlsHost.createSection` 的面板版实现）。
   *
   * 开合状态由面板保管（`openGroups` / `userToggledGroups`），三节的默认开合跟当前工具走
   * （`defaultOpen` 由各 `render*Section` 按状态算好传进来），而**用户手动开合过就听用户的**。
   */
  private createSection(parent: HTMLElement, options: ToolSectionOptions): HTMLElement {
    const open = this.userToggledGroups.has(options.role)
      ? this.openGroups.has(options.role)
      : options.defaultOpen
    const group = createCollapsibleGroup(parent, {
      title: options.title,
      role: options.role,
      open,
      cls: `fc-panel-group ${options.cls}`,
      titleCls: 'fc-panel-group-title',
    })
    group.dataset[options.dataKey] = 'group'
    // 手动开合要留痕：浏览器只在用户点 summary 时发 `toggle`，程序设 `open` 不发
    group.addEventListener('toggle', () => this.userToggledGroups.add(options.role))
    this.groupEls.set(options.role, group)
    return group
  }

  /**
   * 重建前记下侧栏滚到哪儿了。
   *
   * 与 `openGroups` / `focusedInput` 同一类处理：重建第一步是 `root.empty()`，内容被清空时
   * 滚动容器的 `scrollHeight` 变成 0，浏览器随即把 `scrollTop` **钳回 0** —— 表现就是
   * "按一下工具按钮就跳回最上面"（用户实测）。设置页早就踩过同一个坑，那边的入口是
   * `CartographerSettingTab.rerenderKeepingScroll()`（`.fc-panel-root` 自己就是那个滚动容器，
   * CSS 里写着 `overflow: auto`，所以这里不需要像设置页那样往上找祖先）。
   */
  private captureScrollTop(): number | null {
    const value = (this.contentEl as unknown as { scrollTop?: unknown }).scrollTop
    return typeof value === 'number' && Number.isFinite(value) ? value : null
  }

  /** 重建后把滚动位置放回去（新内容更短时浏览器会自己夹到最大值，这是对的） */
  private restoreScrollTop(previous: number | null): void {
    if (previous === null || previous === 0) return
    const root = this.contentEl as unknown as { scrollTop: number }
    root.scrollTop = previous
    // 刚重建时新内容的高度可能还没算出来，这一次赋值会被夹成 0 —— 下一帧再补一次
    // （幂等：真写进去了就不会再进这里）
    if (root.scrollTop === previous) return
    if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') return
    window.requestAnimationFrame(() => {
      root.scrollTop = previous
    })
  }

  /**
   * 顶部那份「快速上手」清单（A3）。
   *
   * 与设置页那份**不是同一份文案**（`QUICK_START_PANEL` vs `QUICK_START_SETTINGS`）：
   * 这一份讲"画的时候能干什么"，设置页那份讲"怎么开始画"。
   *
   * 可关闭、也可逆：隐藏后面板仍留一行「显示」——引导是"找不到入口"的解法，不能做成单向门。
   */
  private renderQuickStart(root: HTMLElement, visible: boolean): void {
    if (!visible) {
      const row = root.createEl('div', { cls: 'fc-quickstart-restore' })
      row.dataset.fcQuickStart = 'panel-hidden'
      row.createEl('span', { cls: 'fc-quickstart-restore-text', text: '快速上手已隐藏。' })
      const show = row.createEl('button', { cls: 'fc-quickstart-action' })
      show.dataset.fcRole = 'quickstart-show'
      show.textContent = '显示'
      show.addEventListener('click', () => {
        this.lastSignature = null
        this.deps.onShowQuickStart()
        this.requestRender()
      })
      return
    }

    // 折进默认收起的 <details>：首屏要让用户**不滚动就看见 tab 条**（UI-02A-fix ①）。
    // 不删内容、不改文案 —— 只把整块从 div 换成 details，summary 顶替旧标题；
    // 开合记忆与其它折叠组共用 `openGroups`（key 'quickstart'），captureOpenGroups 会读它的 .open。
    const block = root.createEl('details', { cls: 'fc-quickstart' })
    block.dataset.fcQuickStart = 'panel'
    // 显式赋值 open：假 DOM 里没有 open 属性时，"默认收起"断言会空转（同 collapsible.ts 的口径）
    block.open = this.openGroups.has('quickstart')
    block.createEl('summary', { text: PANEL_QUICK_START_TITLE(QUICK_START_PANEL.length) })
    this.groupEls.set('quickstart', block)
    const list = block.createEl('ol', { cls: 'fc-quickstart-list' })
    for (const item of QUICK_START_PANEL) {
      const row = list.createEl('li', { cls: 'fc-quickstart-item' })
      row.createEl('span', { cls: 'fc-quickstart-item-title', text: item.title })
      row.createEl('span', { cls: 'fc-quickstart-item-hint', text: item.hint })
    }
    const hide = block.createEl('button', { cls: 'fc-quickstart-action' })
    hide.dataset.fcRole = 'quickstart-hide'
    hide.textContent = '不再显示'
    hide.addEventListener('click', () => {
      // 先清签名：可见性马上会变，直接告诉面板"下次一定要重绘"
      this.lastSignature = null
      this.deps.onHideQuickStart()
      this.requestRender()
    })
  }

  /**
   * 「整批编辑」那一节（§C.5）。
   *
   * 只在**选中 ≥ 2 格**时出现（`getBatchEdit()` 返回 null 就不渲染）：
   * 恰好一格时它就是一个普通的地块对象，既有的检查器逐字段编辑已经够用，
   * 再摆一份"整批"只会让人以为会有两种写法。
   *
   * 两条口径直接写在界面上：
   * - **跨越"有值 / 无值"混合时输入框留空**并写明"这批里有 N 格没有数据" —— **不猜共同值**
   *   （猜一个"大家可能都是它"的值，会让用户按一下回车就把一半的格改成错的数据）；
   * - 每行旁边有「清除该值」：`null` 与 0 是两件事（0 ℃ / 海平面都是合法读数）。
   */
  private renderBatchEdit(root: HTMLElement, info: BatchEditInfo): void {
    const block = root.createEl('div', { cls: 'fc-panel-group fc-panel-batch' })
    block.dataset.fcBatch = 'group'
    block.createEl('div', { cls: 'fc-panel-group-title', text: PANEL_TITLES.batchEdit(info.count) })
    // 头部**一行摘要**：否则这一节进去就是一片输入框（用户原话"不要裸着"）
    const summaryLine = block.createEl('div', { cls: 'fc-batch-summary', text: info.summary })
    summaryLine.dataset.fcBatchSummary = '1'
    // §C.4 那份统计（卡片降级后搬进侧栏）：坐标范围 / 众数 / 平均 / 缺数据 / 群系清单 / 已不存在
    if (info.details.length > 0) {
      const details = block.createEl('div', { cls: 'fc-selection-readings fc-batch-details' })
      details.dataset.fcBatchDetails = '1'
      for (const row of info.details) {
        // 刻意用**独立的 class**（不是 `fc-selection-reading`）：那样"单格三行读数"与
        // "整批统计"才分得开 —— 否则"多格时不该有单格读数"那条断言会被这一块误伤
        const line = details.createEl('div', { cls: 'fc-batch-detail-row' })
        line.dataset.fcBatchDetailRow = row.label
        line.createEl('span', { cls: 'fc-batch-detail-label', text: row.label })
        line.createEl('span', { cls: 'fc-batch-detail-value', text: row.value })
      }
    }

    if (info.missing > 0) {
      // 生命周期那条（§C.3）：撤销 / 重载之后选择里可能留着地图里已经没有的格
      block.createEl('div', {
        cls: 'fc-selection-hintline',
        text: `其中 ${info.missing} 格已不存在（不会被改动）`,
      })
    }

    for (const field of info.fields) {
      const row = block.createEl('div', { cls: 'fc-selection-row' })
      row.dataset.fcBatchField = field.key
      const input = row.createEl('input', { cls: 'fc-selection-input' })
      input.type = 'text'
      input.dataset.fcRole = 'batch-input'
      input.dataset.fcField = field.key
      // **留空**（不预填共同值）：混合状态与"全都没有值"都不该猜
      input.value = ''
      input.placeholder = `${field.label}（留空 = 不改）`
      const commit = (): void => {
        const raw = input.value.trim()
        if (raw.length === 0) return
        this.lastSignature = null
        this.deps.onSetCellsField(field.key, raw)
        input.value = ''
        this.requestRender()
      }
      input.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter') return
        event.preventDefault()
        commit()
      })
      input.addEventListener('blur', commit)

      const clear = row.createEl('button', { cls: 'fc-panel-button fc-selection-button' })
      clear.dataset.fcRole = 'batch-clear'
      clear.dataset.fcField = field.key
      clear.setText('清除该值')
      clear.addEventListener('click', () => {
        this.lastSignature = null
        this.deps.onSetCellsField(field.key, '')
        this.requestRender()
      })

      if (field.missing > 0) {
        block.createEl('div', {
          cls: 'fc-selection-hintline',
          text: field.mixed
            ? `${field.label}：这批里有 ${field.missing} 格没有数据（留空 = 不猜共同值）`
            : `${field.label}：这批里有 ${field.missing} 格没有数据`,
        })
      }
    }

    // 「清空选择」**不在这里**：它已经升到「数据显示」的标题行上（§2.6"侧栏是选择的唯一家"），
    // 同一件事挂两处正是 §1 第 1 条要消掉的缺陷。
  }

  /**
   * 数据显示面板（§2.4 第 1 项）：**常驻、置顶、整块高度不上下缩动**。
   *
   * 用户原话：「在单选状态下，提供最简洁的信息和修改数据（类型、值、引用）的面板，
   * 面板不要动来动去（尤其是上下缩动），所以提前留好整个窗口。」
   * 于是这一节**永远存在** —— 没选择时也留一块（写清"怎么办"），
   * 而且内容区有固定最小高度（`styles.css` 的 `.fc-selection-body`）：
   * 从"没选"切到"选中一个对象"时面板不会突然长高，把下面整段推走。
   *
   * 标题固定为「数据显示」，内容区随选择换成四种形态之一（无选择 / 对象 / 单个地块 /
   * 整批编辑，见 `docs/UI-REORG-PLAN.md` §2.6）。
   */
  private renderSelection(
    root: HTMLElement,
    selection: SelectionInfo | null,
    batch: BatchEditInfo | null,
    readings: ReadonlyArray<{ label: string; value: string }> | null,
    objectBatch: ObjectBatchInfo | null,
  ): void {
    const block = root.createEl('div', { cls: 'fc-panel-group fc-panel-selection' })
    block.dataset.fcSelectionPanel = '1'
    const titleRow = block.createEl('div', { cls: 'fc-selection-title-row' })
    titleRow.createEl('div', { cls: 'fc-panel-group-title', text: PANEL_SECTION_TITLES.data })
    /**
     * 「清空选择」**在侧栏**（§2.6：侧栏是"选择"的唯一家）。
     *
     * 它原来是画布信息卡上那个按钮；卡片降级成"只做进行中的事"之后，那一个入口就靠不住了，
     * 所以把它挪到这里 —— 没选择时**灰掉**（点了不会有任何变化），而不是消失（§F.2 那条口径）。
     */
    const clearButton = titleRow.createEl('button', { cls: 'fc-selection-clear' })
    clearButton.dataset.fcSelectionClear = '1'
    clearButton.textContent = '清空选择'
    clearButton.title = '取消"我在看这些"（对象与格一起清；选择不进撤销栈）'
    clearButton.disabled = selection === null && batch === null && objectBatch === null
    clearButton.addEventListener('click', () => {
      this.lastSignature = null
      this.deps.onClearSelection()
      this.requestRender()
    })
    const body = block.createEl('div', { cls: 'fc-selection-body' })

    if (batch !== null) {
      this.renderBatchEdit(body, batch)
      return
    }

    // 多个同类对象（§2.6）：整段换成"逐项一行 + 公共字段"，不再显示第一个对象的检查器 ——
    // 五个选中项里只有第一个有完整检查器、其余没有，比"一屏都是同一套控件"更让人困惑
    if (objectBatch !== null) {
      this.renderObjectBatch(body, objectBatch)
      return
    }

    if (selection === null) {
      body.createEl('div', { cls: 'fc-selection-hint', text: SELECTION_EMPTY_HINT })
      return
    }

    const head = body.createEl('div', { cls: 'fc-selection-head' })
    head.createEl('span', { cls: 'fc-selection-kind', text: selection.kindLabel })
    head.createEl('span', { cls: 'fc-selection-detail', text: selection.detail })

    // ID 是"信息"不是"动作"：它是写在地图文件里的标识，改名要用设置页的「改 ID…」
    body.createEl('div', { cls: 'fc-selection-id', text: `ID：${selection.id}` })

    // 只读读数（单选一格才有）：先"看得见值"，再往下才是"改它"的那些控件
    if (readings !== null && readings.length > 0) {
      const list = body.createEl('div', { cls: 'fc-selection-readings' })
      list.dataset.fcSelectionReadings = '1'
      for (const row of readings) {
        const line = list.createEl('div', { cls: 'fc-selection-reading' })
        line.createEl('span', { cls: 'fc-selection-reading-label', text: row.label })
        line.createEl('span', { cls: 'fc-selection-reading-value', text: row.value })
      }
    }

    for (const action of selection.actions) {
      SELECTION_ACTION_RENDERERS[action]({ block: body, info: selection, deps: this.deps })
    }

    // 三组就地编辑放在动作之后、且**默认收起**：首屏仍然是"是什么 + 能干什么"
    this.renderSelectionGroups(body, selection)
  }

  /**
   * 「视图」（§2.4 第 4 项）：把原来散在「底图」「地物」两组里的视图类开关**整个折进一节**，
   * 但**保留原有的二分类**（底图 / 地物）—— 用户 m01803 原话：
   * 「视图按钮现在有相当多个建议整个按照现在的二分类折叠到「视图」里面。」
   *
   * ```
   * 视图
   * ├─ 底图    地形 · 温度 ▸画法 · 深度 ▸画法 · 生物群系 ▸画法 · 网格   ← 这片地方长什么样
   * └─ 地物    区域 · 路径 · 标记 · 名称  +「显示图例」                  ← 这片地方上有什么
   * ```
   *
   * 两条纪律：
   * - **分组来自图层登记表的一列**（`displayGroup`），不在这里按 id 硬编码 ——
   *   加一层仍然只加一行；
   * - **顺序 = 表里的行序**，所以九个开关的先后与登记表完全一致（有断言钉着）。
   *
   * UI-02A 起位于「图层」tab，默认**收起**：自动展开只留给编辑 tab 的三节；
   * 用户手动开合仍跨重建保留（§5.64）。
   */
  private renderViewSection(root: HTMLElement, visibility: LayerVisibility): void {
    const group = this.createSection(root, {
      title: PANEL_SECTION_TITLES.view,
      role: 'panel-view',
      cls: 'fc-panel-view',
      dataKey: 'fcView',
      defaultOpen: false,
    })
    /**
     * 没有当前画布（用户在看别的文档 / 一张画布都没开）⇒ 这一节整块置灰。
     *
     * 与三节控件同一条闸（ISSUE-007）：这些开关改的是"我眼前这张图想怎么看"（颜色 / 显隐），
     * 没有图在眼前时它们既没有对象、点下去也会写错地方。这里**保留控件、置灰并写清原因**
     * （§F.2 那条"一节整个消失会让人以为功能没了"），不去把整节删掉。
     */
    const enabled = this.deps.hasActiveCanvas()
    group.createEl('div', {
      cls: 'fc-panel-hint',
      text: enabled
        ? '每一行管"看不看"；带「画法」的层可以展开调它怎么画（配色 / 不透明度 / 显示方式）。'
        : PANEL_EMPTY_HINTS.noActiveMap,
    })
    this.renderLayerGroup(group, visibility, 'base', '底图', enabled)
    this.renderLayerGroup(group, visibility, 'feature', '地物', enabled)
  }

  /**
   * 一组里的图层开关：**一行一层**（数量与名字都来自图层登记表）。
   *
   * 这些按钮刻意用**独立的 class**（`fc-layer-toggle`）而不是复用 `fc-panel-button`：
   * 两者语义不同（一个执行动作、一个切换状态），样式与测试选择器都该分得开。
   *
   * 数值图层的**「画法」跟着它那一层走**（用户本轮口径）：温度 / 深度 / 生物群系三行
   * 各带一个展开项，点开就是这一层的配色 / 配色 / 不透明度 / 显示方式 ——
   * 于是不再有"开关在上面、画法在下面另一组"这种要来回滚的拆法。
   */
  private renderLayerGroup(
    parent: HTMLElement,
    visibility: LayerVisibility,
    group: 'base' | 'feature',
    title: string,
    enabled: boolean,
  ): void {
    const list = parent.createEl('div', { cls: 'fc-panel-layers' })
    list.dataset.fcDisplayGroup = group
    list.createEl('div', { cls: 'fc-panel-group-title', text: title })
    // `LAYER_TABLE` 是 `as const` 的字面量联合（`overlay` 只写在那三条数值图层的行上），
    // 按接口读它才能安全地问"这一层有没有 overlay"。注意这里要的是**行序 = 界面顺序**，
    // 与 `LAYERS_BY_DRAW_ORDER`（画布上的叠加次序）不是同一个顺序。
    const specs: readonly LayerSpec[] = LAYER_TABLE
    for (const spec of specs) {
      if (spec.displayGroup !== group) continue
      const row = list.createEl('div', { cls: 'fc-layer-row' })
      row.dataset.fcLayerRow = spec.id
      const visible = isLayerVisible(visibility, spec.id)
      const button = row.createEl('button', { cls: 'fc-layer-toggle' })
      button.dataset.layer = spec.id
      button.disabled = !enabled
      if (visible) button.addClass('is-active')
      button.title = `${spec.label}：${spec.hint}（点一下${visible ? '隐藏' : '显示'}）`
      // 用 ●/○ 而不是图标：状态一眼可辨，也不依赖图标库是否有这个名字
      button.createEl('span', { cls: 'fc-layer-toggle-mark', text: visible ? '●' : '○' })
      button.createEl('span', { cls: 'fc-layer-toggle-label', text: spec.label })
      button.addEventListener('click', () => {
        // 先清签名：状态马上会变，直接告诉面板"下次一定要重绘"
        this.lastSignature = null
        this.deps.onToggleLayer(spec.id, !visible)
        this.requestRender()
      })
      // 表里声明了 `overlay` 的层才有「画法」（温度 / 深度 / 生物群系）
      if (spec.overlay !== undefined) this.renderLayerDraw(row, spec.overlay, enabled)
    }

    // 「显示图例」跟着**地物**那一组（它列的就是"地图上有什么"）：图例的可见性也是图层设置，
    // 属于"看不看"这一类；这里出现一次，别处不再重复挂同名开关（§5.12）。
    if (group !== 'feature') return
    const showLegend = this.deps.getShowLegend()
    const legendRow = list.createEl('div', { cls: 'fc-layer-row' })
    legendRow.dataset.fcLayerRow = 'legend'
    const legendButton = legendRow.createEl('button', { cls: 'fc-legend-toggle' })
    legendButton.dataset.fcLegendToggle = '1'
    legendButton.disabled = !enabled
    if (showLegend) legendButton.addClass('is-active')
    legendButton.title = `显示图例：在画布右下角列出地图上实际有的地形 / 群系 / 路径 / 区域（点一下${showLegend ? '隐藏' : '显示'}）`
    legendButton.createEl('span', { cls: 'fc-legend-toggle-mark', text: showLegend ? '●' : '○' })
    legendButton.createEl('span', { cls: 'fc-legend-toggle-label', text: '显示图例' })
    legendButton.addEventListener('click', () => {
      this.lastSignature = null
      this.deps.onToggleLegend()
      this.requestRender()
    })
  }

  /**
   * 一层底下那个「画法」展开项（用户本轮口径：数值图层的参数跟着它那一层走）。
   *
   * 展开状态**不用 `<details>`**：这一节本身已经是一个折叠组，而"展开"只要记住一个 role ——
   * 直接存在 `openGroups` 里（与折叠组同一个集合，同样跨整块重建保留）。
   * 展开时整行会独占一行（`styles.css` 的 `.fc-layer-row[data-fc-draw-open]`）：
   * 配色那条轴（含两端端帽与检视行）在半格宽里排不下。
   *
   * 控件本体仍然走 `renderOverlayFieldSection` —— 与设置页**共用同一份渲染**（§5.12）。
   */
  private renderLayerDraw(row: HTMLElement, fieldId: FieldId, enabled: boolean): void {
    const spec = OVERLAY_FIELDS.find((item) => item.id === fieldId)
    // 登记表写了 `overlay` 却没有对应的字段定义：不画这一项，而不是拿 undefined 去渲染
    if (spec === undefined) return
    const role = `layer-draw-${fieldId}`
    const open = this.openGroups.has(role)
    if (open) row.dataset.fcDrawOpen = '1'
    const toggle = row.createEl('button', { cls: 'fc-layer-draw-toggle' })
    toggle.dataset.fcDrawToggle = fieldId
    toggle.disabled = !enabled
    toggle.textContent = open ? '画法 ▾' : '画法 ▸'
    toggle.title = `${spec.label}这一层怎么上色：配色锚点与两端越界色（其余画法在设置页）`
    toggle.addEventListener('click', () => {
      if (open) this.openGroups.delete(role)
      else this.openGroups.add(role)
      this.lastSignature = null
      this.requestRender()
    })
    // 置灰时（没有当前画布）连"展开过的"画法正文也不画：那里面是一整片控件，
    // 逐个置灰要穿透 `renderOverlayFieldSection`，而且它们此刻本来就没有对象可改（ISSUE-007）
    if (!open || !enabled) return
    const body = row.createEl('div', { cls: 'fc-layer-draw-body fc-panel-data-field' })
    body.dataset.fcDrawBody = fieldId
    body.dataset.fcOverlayField = fieldId
    renderOverlayFieldSection(body, spec, this.overlaySectionHost())
  }

  /**
   * 「数据显示」的**多对象形态**（§2.6）：`已选 3 个标记` + 逐项一行（可移除）+ 公共字段。
   *
   * 三条口径：
   * - **逐项一行**：名称 + 一行补充信息（位置 / 顶点数）+「移除」——移除只把它移出这次选择，
   *   **不删对象**（选择不进撤销栈，所以这一步没有"撤销"可言）；
   * - **公共字段只有三项**：类型（图标 / 路径类型 / 区域类型）、链接、删除。这三样是
   *   "所有选中项都有"的（`ObjectBatchInfo` 里已经按表算好 canLink / canDelete）；
   * - **共同的才预填**：各不相同（`null`）时输入框留空 + 一行说明，**不猜共同值** ——
   *   猜了以后一提交就把一半对象改成错的（与 §C.5 的整批编辑同一条理由）。
   */
  private renderObjectBatch(root: HTMLElement, info: ObjectBatchInfo): void {
    const head = root.createEl('div', { cls: 'fc-selection-head' })
    head.createEl('span', { cls: 'fc-selection-kind', text: PANEL_TITLES.objectBatch(info.count, info.kindLabel) })
    head.createEl('span', { cls: 'fc-selection-detail', text: 'Shift 点选加进来 · Alt 点选移出去' })

    const list = root.createEl('div', { cls: 'fc-object-items' })
    list.dataset.fcObjectItems = '1'
    for (const item of info.items) {
      const row = list.createEl('div', { cls: 'fc-object-item' })
      row.dataset.fcObjectItem = item.id
      const text = row.createEl('div', { cls: 'fc-object-item-text' })
      text.createEl('div', { cls: 'fc-object-item-name', text: item.label })
      text.createEl('div', { cls: 'fc-object-item-detail', text: item.detail })
      const remove = row.createEl('button', { cls: 'fc-selection-mini fc-object-remove' })
      remove.dataset.fcObjectRemove = item.id
      remove.setText('移除')
      remove.title = '把它移出这次选择（不删除对象）'
      remove.addEventListener('click', () => {
        this.lastSignature = null
        this.deps.onRemoveObjectItem(item.id)
        this.requestRender()
      })
    }

    // ---- 公共字段：类型 ----
    if (info.typeField !== null && info.typeSource !== null) {
      const row = root.createEl('div', { cls: 'fc-selection-row' })
      const select = row.createEl('select', { cls: 'fc-selection-select dropdown' })
      select.dataset.fcField = 'objects-type'
      const options = [...this.deps.getSelectionTypeOptions()]
      // 各不相同：留空并写清"各不相同"，**不猜**（首个选项是一句占位，不是可提交的值）
      if (info.typeValue === null) {
        const placeholder = select.createEl('option', { text: PANEL_TITLES.typeMixed })
        placeholder.value = ''
      } else if (options.every((option) => option.value !== info.typeValue)) {
        // 当前值不在候选里（本机没有这个定义）：补一条「未知（ID）」，用户因此改得掉它
        options.unshift({ value: info.typeValue, label: unknownTypeLabel(info.typeValue) })
      }
      for (const option of options) {
        const optionEl = select.createEl('option', { text: option.label })
        optionEl.value = option.value
      }
      select.value = info.typeValue ?? ''
      select.addEventListener('change', () => {
        if (select.value.length === 0) return
        this.lastSignature = null
        this.deps.onSetObjectsType(select.value)
        this.requestRender()
      })
      root.createEl('div', { cls: 'fc-selection-hintline', text: `类型：一次改这 ${info.count} 个（可撤销）` })
    }

    // ---- 公共字段：链接 ----
    if (info.canLink) {
      const row = root.createEl('div', { cls: 'fc-selection-row' })
      const input = row.createEl('input', { cls: 'fc-selection-input' })
      input.type = 'text'
      input.dataset.fcRole = 'objects-link'
      input.placeholder = info.link === null ? '链接各不相同（留空这里 = 不动）' : '链接的笔记（留空 = 清除）'
      input.value = info.link ?? ''
      const commit = (): void => {
        this.lastSignature = null
        this.deps.onSetObjectsLink(input.value)
        this.requestRender()
      }
      input.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter') return
        event.preventDefault()
        commit()
      })
      input.addEventListener('blur', () => {
        // 各不相同又没改：什么都不做（否则"点一下别处"就把它们统一成了空）
        if (info.link === null && input.value.length === 0) return
        commit()
      })
      root.createEl('div', { cls: 'fc-selection-hintline', text: '链接：在画布上点这个对象时会跳回那篇笔记' })
    }

    // ---- 公共字段：删除 ----
    if (info.canDelete) {
      const buttons = root.createEl('div', { cls: 'fc-selection-buttons' })
      const button = buttons.createEl('button', { cls: 'fc-panel-button fc-selection-button mod-warning' })
      button.dataset.fcRole = 'objects-delete'
      button.createEl('span', { cls: 'fc-panel-button-label', text: PANEL_TITLES.deleteMany(info.count) })
      button.title = '一次提交 = 一条历史（Ctrl/Cmd+Z 一次全回来）'
      button.addEventListener('click', () => {
        this.lastSignature = null
        this.deps.onRemoveObjects()
        this.requestRender()
      })
    }
  }

  /** 数值图层控件那一节要的读写入口（**面板版**：改完请求面板重绘） */
  private overlaySectionHost(): OverlaySectionHost {
    return {
      getOverlayStyles: () => this.deps.getOverlayStyles(),
      setOverlayStyle: (field, patch) => {
        this.lastSignature = null
        this.deps.onSetOverlayStyle(field, patch)
        this.requestRender()
      },
      resetOverlayRamp: (field) => {
        this.lastSignature = null
        this.deps.onResetOverlayRamp(field)
        this.requestRender()
      },
      setOverlayCategoryColor: (field, categoryId, color) => {
        this.lastSignature = null
        this.deps.onSetOverlayCategoryColor(field, categoryId, color)
        this.requestRender()
      },
      getCategoryUsage: (spec) => this.deps.getCategoryUsage(spec),
      // 「画法」那一行已经写着是哪一层的（就在它的层名正下方），再写一个标题就是重复的
      heading: false,
      // 侧栏只画配色的轴；出厂数值类（不透明度 / 显示方式 / 单位 / 等值线 / 写数值）在设置页（m01430 第二项）
      rampOnly: true,
      requestRerender: () => {
        this.lastSignature = null
        this.requestRender()
      },
    }
  }

  private renderAction(container: HTMLElement, action: PluginAction, available: boolean, description: string): void {
    const button = container.createEl('button', { cls: 'fc-panel-button' })
    button.disabled = !available
    if (!available) button.addClass('is-disabled')
    // 描述移到悬停提示：侧边栏很窄，多一行文字就会挤成三四行
    button.title = description.length > 0 ? `${action.name} — ${description}` : action.name

    if (action.icon) {
      const iconEl = button.createEl('span', { cls: 'fc-panel-button-icon' })
      try {
        setIcon(iconEl, action.icon)
      } catch {
        iconEl.setText('•')
      }
    }
    button.createEl('span', { cls: 'fc-panel-button-label', text: action.name })

    button.addEventListener('click', () => {
      // 执行后重绘：动作多半改变了状态（地图层开/关、模式切换、撤销步数…）
      void Promise.resolve(action.run()).finally(() => {
        this.lastSignature = null
        this.requestRender()
      })
    })
  }
}
