/**
 * 地图文档数据模型 —— 纯函数模块，不依赖 obsidian，可被单元测试直接覆盖。
 *
 * 设计要点（见设计文档 §6 与 §2 ADR-2）：
 * - 地形以六边形**轴向坐标**存储（键 `"q_r"`），而不是像素坐标；
 * - 标记 / 区域 / 路径 / 文字标注保留**世界坐标**；
 * - **未知字段必须原样保留**：旧版本插件打开新版本写的地图时，不得丢字段；
 * - 校验策略是「结构性错误拒绝加载，单条目错误跳过并告警」——
 *   手写的地图不该因为一个坏条目而整份打不开。
 */

import { parseCellKey, type GridSpec } from '../core/hex.ts'
import type { GeometryMode } from '../core/hexEdges.ts'
import { normalizeElevationCalibration, type ElevationCalibration } from '../render/elevationUnits.ts'
import { normalizeDataDefaults, type DataDefaults } from '../render/dataDefaults.ts'


/** 当前插件支持的文档版本 */
export const MAP_DOCUMENT_VERSION = 2

/**
 * 地图文件里的**定义集**（v2 新增）—— "这张地图用到的自定义定义 + 对内置参数的覆盖"。
 *
 * ## 为什么进地图文件（方案 B，用户 m01845 裁定）
 *
 * 把一张用了自定义地形的图分享给别人，对方打开时不该出现"未定义类型"。
 * 定义是**这个世界的事实**，不是使用者的偏好 —— 判据见 `UI-REORG-PLAN.md` §1 第 9 条。
 *
 * ## 什么进、什么不进
 *
 * - **内置定义仍留在代码里**（`TERRAIN_STYLES` / `MARKER_ICONS` / `BUILTIN_REGION_TYPES`…），
 *   这里只放"自定义的" + "参数被用户改过的内置项"；
 * - 地形 / 标记 / 生物群系三类的目录里**本来就只有自定义项**，所以直接整表带走；
 * - 路径类型 / 区域类型的目录里**含内置项**（它们的参数可由用户改），所以整表带走 ——
 *   这样"这张图用的是哪套线宽 / 填充色"在文件里是完整的，不依赖打开者本机的设置；
 * - **不重复存颜色覆盖表**：`pathColors` / `regionColors` 是上一代的只读兼容字段，
 *   颜色本事就住在 `pathTypes[].params.color` / `regionTypes[].params.*` 里
 *   （两处都存就是"一个设置两个来源"，`PLAN.md` §4 明确禁止）。
 *
 * ## 与解析层的关系
 *
 * 这里只做**结构**约束（每类是一个数组）；条目级校验交给 `data/mapDefinitions.ts`
 * —— 那一层才 import 各目录的 `normalize*`，避免 `data/` 与 `render/` 相互 import 成环。
 */
export interface MapDefinitions {
  // 五类都写成 `readonly unknown[]`：**文件里的形状是"待校验的数据"，不是已规范化的目录**。
  // 写成 `CustomTerrain[]` 会逼着解析层在还没有校验时就假装它是合法的（那正是"用类型掩盖风险"）。
  // 真正带类型的那一份在 `data/mapDefinitions.ts` 的 `MapDefinitionSet`。
  terrains?: readonly unknown[]
  markers?: readonly unknown[]
  biomes?: readonly unknown[]
  pathTypes?: readonly unknown[]
  regionTypes?: readonly unknown[]
  /** 本插件未知的定义分类，原样保留（与顶层 `extra` 同一条口径，给未来的数据类型留窗口） */
  extra?: Record<string, unknown>
}

export type TerrainType =
  | 'mountain'
  | 'forest'
  | 'water'
  | 'desert'
  | 'plains'
  | 'swamp'
  | 'hills'
  | 'tundra'
  | 'volcanic'

export const TERRAIN_TYPES: readonly TerrainType[] = [
  'mountain',
  'forest',
  'water',
  'desert',
  'plains',
  'swamp',
  'hills',
  'tundra',
  'volcanic',
]

export type MarkerIcon =
  | 'city'
  | 'town'
  | 'fortress'
  | 'ruin'
  | 'port'
  | 'temple'
  | 'mountain-peak'
  | 'cave'
  | 'tower'

export const MARKER_ICONS: readonly MarkerIcon[] = [
  'city',
  'town',
  'fortress',
  'ruin',
  'port',
  'temple',
  'mountain-peak',
  'cave',
  'tower',
]

/**
 * 标记图标标识。
 *
 * 刻意**不是** `MarkerIcon` 的字面量联合，理由与 `TerrainId` 完全相同：文件里可能出现
 * - 内置 9 种（`city` …）；
 * - 本插件的自定义标记（`custom:xxx`，由用户在设置里定义）；
 * - 别的库/别的版本写下的、本机设置里没有的 ID。
 *
 * 第三种必须能**原样通读通写**：把不认识的图标名替换成 `town`，用户一保存就永久改写了
 * 自己的数据（而且没有任何报错）。所以这里放宽成字符串，回退视觉由绘制层负责
 * （见 `markerCatalog.ts` 的 `resolveMarkerStyle`）。
 */
export type MarkerId = string

/** 内置路径类型（出厂 4 种）—— 只有它们有出厂样式（见 `shapeStyle.PATH_STYLES`） */
export type BuiltinPathType = 'river' | 'road' | 'trade-route' | 'border'
export const PATH_TYPES: readonly BuiltinPathType[] = ['river', 'road', 'trade-route', 'border']

/**
 * 路径类型标识。
 *
 * 刻意**不是** `BuiltinPathType` 的字面量联合，理由与 `TerrainId` / `MarkerId` 完全相同：
 * 文件里可能出现
 * - 内置 4 种（`river` …）；
 * - 本插件的自定义路径类型（`custom:xxx`，由用户在设置里定义）；
 * - 别的库/别的版本写下的、本机设置里没有的 ID。
 *
 * 第三种必须能**原样通读通写**。旧版本这里是一个字面量联合，`parsePath` 遇到不认识的值会把
 * `type` 置为 `null` 并**跳过整条路径** —— 用户只要打开一次别人的文件再保存，
 * 那条路径就永久消失了（而且只有一条 warning）。这与地形/标记图标曾经的问题同类，
 * 只是后果更重：丢的是**整个对象**而不是一个字段。现在一律保留，回退视觉由绘制层负责
 * （见 `pathTypeCatalog.resolvePathType`，它永不返回空）。
 */
export type PathType = string

/**
 * 区域类型标识。与 `PathType` 同口径：刻意**不是**内置 id 的字面量联合，
 * 因为文件里可能出现本机没有定义的 ID（别的库、别的版本、用户删掉了自定义定义）。
 */
export type RegionType = string

/**
 * 内置区域类型（6 种），顺序 = 工具条下拉与图例的顺序。
 *
 * 与 `PATH_TYPES` 一样放在数值图层：解析层要据此判断"这个 ID 认不认识"，
 * 而显示名与颜色在 `shapeStyle.REGION_TYPE_STYLES`（与 `PATH_STYLES` 的分工一致）。
 */
export const BUILTIN_REGION_TYPES = [
  'realm',
  'empire',
  'duchy',
  'diocese',
  'wilderness',
  'sea',
] as const

export type BuiltinRegionType = (typeof BUILTIN_REGION_TYPES)[number]

/**
 * 路径端点样式（存进文件的画法参数之一）。
 *
 * 为什么这组词表定义在**数值图层**：它要被写进 `.map.md`（`paths[].cap`），
 * 而"文件里能存什么"由本模块说了算（与 `GeometryMode` 放在 core 里同一个道理）。
 */
export type PathCapStyle = 'butt' | 'round' | 'square'
export const PATH_CAP_STYLES: readonly PathCapStyle[] = ['butt', 'round', 'square']

/** 路径连接样式 */
export type PathJoinStyle = 'miter' | 'round' | 'bevel'
export const PATH_JOIN_STYLES: readonly PathJoinStyle[] = ['miter', 'round', 'bevel']

/** 位标志：1=旋转，2=镜像，4=变体（比独立字段省体积） */
/**
 * 地形标识。
 *
 * 刻意**不是** `TerrainType` 的字面量联合：文件里可能出现
 * - 内置 9 种（`forest` …）；
 * - 本插件的自定义地形（`custom:xxx`，由用户在设置里定义）；
 * - 别的库/别的版本写下的、本机设置里没有的 ID。
 *
 * 第三种必须能**原样通读通写**：把不认识的格子丢掉，等于用户一保存就永久删掉自己的数据
 * （而且没有任何报错）。所以这里放宽成字符串，由绘制层负责回退视觉（见 `terrainCatalog.ts`）。
 */
export type TerrainId = string

export interface TerrainCell {
  /**
   * 地形 ID；**可以没有**。
   *
   * 没有 `t` = 这一格**没有地形**，但格子本身是合法的 —— 因为格上可以只挂别的值
   * （温度、深度…，"一格多值"）。解析层**不许**因为缺 `t` 就把整格丢掉：
   * 那会把同一格上的其它字段一起删掉，属于静默数据丢失（见 §5.11 的口径）。
   */
  t?: TerrainId
  f?: number
  c?: string
  /**
   * 温度（℃）——「一格多值」的第一个**正式**字段（温度带覆盖层用）。
   *
   * 与 `t` 的关系：一格可以只有温度、没有地形（见 `t` 的说明）。
   * 缺省 = **这一格没有温度数据**，不是 0 ℃ —— 0 是一个合法的温度值。
   *
   * **没有取值范围**：任何有限数都是合法数据。配色的上下限只决定"带内怎么插值"，
   * 带外的值用 `under` / `over` 的纯色画出来（并写出数值）—— 边界属于配色，不属于数据。
   */
  temp?: number
  /**
   * 深度 / 海拔 —— 与温度同源的第二个字段：**0 = 海平面，正 = 向下（深度），负 = 向上（海拔）**。
   *
   * 为什么只用一个字段：深度就是海拔的表示形式（用户 2026-09-27 定的），
   * 分成两个字段会出现"两个值互相矛盾"而这种矛盾没有天然答案。
   * 单位固定存米；米 / 千米 / 相对值只是**读法**（见 `render/elevationUnits.ts` 与设计草案 §2.2）。
   */
  depth?: number
  /**
   * **生物群系 ID**（分类字段，不是数）：值来自生物群系分类表（见 `docs/BIOMES.md`）。
   *
   * 为什么不设范围：分类表是"可整表替换"的配置（§D），写死一份枚举会在用户换表后把数据判成非法。
   * 认不出的 ID 一律**原样保留**（与地形 / 图标同一条承诺），只由绘制层回退视觉。
   */
  biome?: string
  /**
   * 格上**不认识的字段**（原样保留，序列化时摊平写回，不是嵌套的 `extra`）。
   *
   * 为什么要留这一手：以后会往格上加值（温度带、深度分层…）。如果解析层只认 `t/f/c`，
   * 那么"新版本写的格 + 老版本打开一次再保存"就等于**永久删掉那些值** ——
   * 与我们修过多次的"白名单改坏用户数据"是同一类问题，只是这次发生在格这一层。
   *
   * 保证：**认识什么不影响保留什么**。解析认不出的键进这里，写回时按原键名摊平输出，
   * 于是文件里的形状不变（依旧是平铺的键），别的版本看到的就是它自己写下的东西。
   */
  extra?: Record<string, unknown>
}

export interface MapMarker {
  id: string
  label: string
  p: [number, number]
  icon: MarkerId
  c?: string
  link?: string
  desc?: string
}

export interface MapPath {
  id: string
  type: PathType
  pts: Array<[number, number]>
  width: number
  color: string
  /** 可选关联笔记；未设置时 Base 导航回地图文档 */
  link?: string
  /** 名称（河流名/道路名），渲染在折线中点旁边 */
  label?: string
  dash?: number[]
  taper?: boolean
  smooth?: boolean
  /**
   * 端点样式 / 连接样式。
   *
   * 与 `width` / `color` / `dash` 同一口径：**画的时候就把当时的设置存进文件**，
   * 之后改设置不会改动这条路径。缺字段 = 老数据 = 绘制层用 `round`，
   * 那正是升级前硬编码的值，所以旧地图的观感逐像素不变。
   */
  cap?: PathCapStyle
  join?: PathJoinStyle
  /**
   * 绘制模式：`interior`（默认，点哪连哪的折线）/ `edge`（沿六边形边）/
   * `center`（沿格心走，落点吸附到格心）/
   * `edge-step`（格步进）/ `free`（自由绘制，按指针轨迹落点、没有锚点）。
   *
   * ⚠️ **几何本身在提交时就已经转换好了**（`pts` 就是沿网格线的顶点序列），
   * 这个字段记录"当初按哪种模式画的"，用于界面回显（与将来的"重新吸附"）；
   * 渲染不需要读它。缺省即 `interior`，因此旧地图完全兼容 ——
   * 老数据里曾经"一种模式干两件事"（过格心折线 + 随手画），一律按 `interior` 读，
   * **不迁移、不改写**（ISSUE-005）；`free` 与 `center` 都只是新增取值。
   */
  mode?: GeometryMode
}

export interface MapRegion {
  id: string
  label: string
  pts: Array<[number, number]>
  color: string
  opacity: number
  borderColor?: string
  borderWidth?: number
  /** 边界虚线（世界单位，成对）；缺省 = 实线。语义与 `MapPath.dash` 一致 */
  borderDash?: number[]
  link?: string
  /** 见 `MapPath.mode` */
  mode?: GeometryMode
  /**
   * 区域类型 ID（内置 `realm`… 或自定义 `custom:xxx`）。
   *
   * ⚠️ **可选**字段，而且刻意如此：升级前画的区域没有它，读取时保持"没有"，
   * 写回时也不补 —— 于是老地图的文件**逐字节不变**，图例也仍按颜色反查预设名
   * （见 `legend.buildLegendEntries` 与 `regionTypeCatalog.regionLabelForColor`）。
   *
   * 与 `MapPath.type` 同口径：不认识的 ID **原样保留 + 告警**，绝不改写成某个内置类型，
   * 也绝不丢掉整个区域（那等于用户一保存就永久丢数据）。
   */
  type?: RegionType
}

export interface MapLabel {
  id: string
  text: string
  p: [number, number]
  size?: number
  color?: string
  bold?: boolean
  italic?: boolean
  rotation?: number
  link?: string
}

export interface MapDocument {
  version: number
  grid: GridSpec
  /**
   * 地图级**海拔标定**（与 `grid` 同级）：最深深度 / 最高高度（都是正数，单位见 `unit`）。
   *
   * 为什么写在地图文件里而不是插件设置：它是**这个世界的事实**（这张海图最深一万米），
   * 不是"我现在想怎么看"。展示单位（米 / 千米 / 相对值）才是偏好，住在插件设置。
   * 缺省 = **未标定** —— 老地图没有这一段，因此逐字节不变；
   * 未标定时相对值拒绝计算（见 `elevationUnits.ts`），而不是拿编造的尺度凑数。
   */
  elevation?: ElevationCalibration
  /**
   * **每格默认值**（与 `elevation` 同级，也是"这个世界的事实"）：键 = 字段的 `cellKey`
   * （`temp` / `depth`），值在字段的权威单位下（℃ / 米）。
   *
   * 语义是"**兜底只影响渲染**"：格上有真值就用真值，没有才用这里；**文件里的格一个字节都不改**，
   * 所以改默认值立刻全图生效（见 `render/dataDefaults.ts` 与施工文件 §B）。
   * 缺省 = 不兜底 —— 老地图因此逐字节不变；全表为空时**必须没有这个键**
   * （序列化时也不写空对象，§B.5）。
   */
  dataDefaults?: DataDefaults
  /** 键为 `"q_r"` 的稀疏地形表 */
  terrain: Record<string, TerrainCell>
  paths: MapPath[]
  regions: MapRegion[]
  markers: MapMarker[]
  labels: MapLabel[]
  settings?: { colorPalette?: Record<string, string> }
  /**
   * 这张地图的**定义集**（v2 新增，见 `MapDefinitions`）。
   *
   * 缺省 = **v1 老文件**：读的时候用"当时库级设置那一份"做内存里的快照，
   * **不写回文件**；只有用户真的改了定义才写回并升到 v2
   * （避免"打开一张老图就批量重写文件"，见 `UI-REORG-PLAN.md` §5.1）。
   */
  definitions?: MapDefinitions
  /** 本插件未知的顶层字段，原样保留以便前向兼容 */
  extra?: Record<string, unknown>
}

export type IssueLevel = 'error' | 'warning'

export interface MapDocumentIssue {
  level: IssueLevel
  /** 出问题的字段路径，便于在报告里精确定位 */
  path: string
  message: string
}

export interface ParseResult {
  ok: boolean
  document: MapDocument | null
  issues: MapDocumentIssue[]
}

// ---------------------------------------------------------------- 基础判断

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}

function readPoint2(value: unknown): [number, number] | null {
  if (Array.isArray(value) && value.length >= 2 && isFiniteNumber(value[0]) && isFiniteNumber(value[1])) {
    return [value[0], value[1]]
  }
  if (isRecord(value) && isFiniteNumber(value.x) && isFiniteNumber(value.y)) {
    return [value.x, value.y]
  }
  return null
}

function readPointList(value: unknown): Array<[number, number]> | null {
  if (!Array.isArray(value)) return null
  const out: Array<[number, number]> = []
  for (const item of value) {
    const point = readPoint2(item)
    if (point === null) return null
    out.push(point)
  }
  return out.length > 0 ? out : null
}

/** `definitions` 里五个已知分类（顺序 = 写盘顺序，固定以便 Git diff 稳定） */
const DEFINITION_LIST_KEYS = ['terrains', 'markers', 'biomes', 'pathTypes', 'regionTypes'] as const

/**
 * 读定义集：**只做结构约束**（每类是一个数组、项是对象）。
 *
 * 条目级校验交给 `data/mapDefinitions.ts` 的 `normalize*`（那一层才 import 各目录，
 * 见 `MapDefinitions` 的说明）—— 那里沿用既有口径："整份结构性错误拒绝加载，
 * 单条目错误跳过并告警"。
 *
 * 坏形状（不是对象）给一条 warning 并按"没有这一节"处理：猜一份定义只会把用户的图改样，
 * 宁可退回内置默认 —— 与 `elevation` 的处理同一口径。
 */
function readDefinitions(value: unknown, issues: MapDocumentIssue[]): MapDefinitions | undefined {
  if (value === undefined) return undefined
  if (!isRecord(value)) {
    issues.push({ level: 'warning', path: 'definitions', message: 'definitions 不是对象，已按"没有这一节"处理' })
    return undefined
  }
  const lists: Record<string, unknown[]> = {}
  for (const key of DEFINITION_LIST_KEYS) {
    const list = value[key]
    if (list === undefined) continue
    if (!Array.isArray(list)) {
      issues.push({ level: 'warning', path: `definitions.${key}`, message: `definitions.${key} 不是数组，已忽略` })
      continue
    }
    // 非对象项在这里先拦一道（`normalize*` 那一层还会再兜一次）
    const entries = list.filter((item) => isRecord(item))
    if (entries.length !== list.length) {
      issues.push({
        level: 'warning',
        path: `definitions.${key}`,
        message: `definitions.${key} 里有 ${list.length - entries.length} 条不是对象，已跳过`,
      })
    }
    lists[key] = entries
  }
  const extra: Record<string, unknown> = {}
  for (const [key, item] of Object.entries(value)) {
    if ((DEFINITION_LIST_KEYS as readonly string[]).includes(key)) continue
    extra[key] = item
  }
  // 项已按结构收好，条目级类型由 `mapDefinitions.ts` 的 `normalize*` 保证
  const out = lists as unknown as MapDefinitions
  if (Object.keys(extra).length > 0) out.extra = extra
  return out
}

const KNOWN_TOP_LEVEL_KEYS = new Set([
  'version',
  'grid',
  'elevation',
  'dataDefaults',
  'terrain',
  'paths',
  'regions',
  'markers',
  'labels',
  'settings',
  'definitions',
])

// ---------------------------------------------------------------- 解析

function parseGrid(value: unknown, issues: MapDocumentIssue[]): GridSpec | null {
  if (!isRecord(value)) {
    issues.push({ level: 'error', path: 'grid', message: '缺少 grid 或不是对象' })
    return null
  }
  if (value.kind !== 'hex') {
    issues.push({ level: 'error', path: 'grid.kind', message: `只支持 kind="hex"，实际为 ${JSON.stringify(value.kind)}` })
    return null
  }
  const orientation = value.orientation
  if (orientation !== 'pointy' && orientation !== 'flat') {
    issues.push({
      level: 'error',
      path: 'grid.orientation',
      message: `orientation 必须是 "pointy" 或 "flat"，实际为 ${JSON.stringify(orientation)}`,
    })
    return null
  }
  const size = value.size
  if (!isFiniteNumber(size) || size <= 0) {
    issues.push({ level: 'error', path: 'grid.size', message: `size 必须是正数，实际为 ${JSON.stringify(size)}` })
    return null
  }
  const origin = readPoint2(value.origin) ?? [0, 0]
  return { kind: 'hex', orientation, size, origin }
}

/**
 * 文件里的地形 ID 能长什么样 —— 比"用户能新建什么"**宽松得多**。
 *
 * 这里只挡住真正不可能当 ID 的东西（空串、空白、控制字符、超长），
 * 因为解析的职责是**尽量别丢数据**：设置里删掉一个自定义地形之后，
 * 旧地图里的 `custom:xxx` 仍然要能被读出来、原样写回去（只是画成回退视觉）。
 * 严格规则（前缀 + `^[a-z][a-z0-9_-]{1,31}$`）只用于用户新建，见 `terrainCatalog.ts`。
 */
function isStorableTerrainId(value: unknown): value is string {
  if (typeof value !== 'string') return false
  if (value.length === 0 || value.length > 64) return false
  // eslint-disable-next-line no-control-regex
  return !/[\s\u0000-\u001f\u007f]/.test(value)
}

/**
 * 格上"我们认识"的键：其余一律进 `extra` 原样保留（见 `TerrainCell.extra`）。
 *
 * 导出给选区图章（复制 / 粘贴 / 旋转）：粘贴是"整格替换认识的字段、保留目标格的未知键"，
 * 两边都用这一份键表判断"哪些算认识"，避免两处各写一份而漂移。
 */
export const KNOWN_CELL_KEYS = new Set(['t', 'f', 'c', 'temp', 'depth', 'biome', 'extra'])

// 这里曾经有 `TEMP_RANGE` / `DEPTH_RANGE`（-100~100 / -12000~12000）—— **已删除**（2026-09-28）。
// 它们只被侧栏检查器拿去**拒绝**超范围的输入，而那是设计上不存在的限制：
// 任何有限数都是合法数据，"超出范围"只发生在颜色这一层（配色的 `under` / `over` 纯色 + 数值文字）。
// 边界归配色（用户可调），不归数据模型 —— 留着它就会有人再按它去校验一次。

function parseTerrain(value: unknown, issues: MapDocumentIssue[]): Record<string, TerrainCell> {
  const out: Record<string, TerrainCell> = {}
  if (value === undefined) return out
  if (!isRecord(value)) {
    issues.push({ level: 'warning', path: 'terrain', message: 'terrain 不是对象，已忽略' })
    return out
  }
  /** 一份文档里出现过的"不认识的格字段"，用于**只告警一次**（每格一条会刷屏） */
  const unknownCellKeys = new Set<string>()
  /** 温度 / 深度里"不是有限数"的那些字段（同样只告警一次） */
  const invalidNumericFields = new Set<string>()
  for (const [key, raw] of Object.entries(value)) {
    if (parseCellKey(key) === null) {
      issues.push({ level: 'warning', path: `terrain.${key}`, message: '键不是 "q_r" 形式的整数格，已跳过' })
      continue
    }
    if (!isRecord(raw)) {
      issues.push({ level: 'warning', path: `terrain.${key}`, message: '不是对象，已跳过' })
      continue
    }
    const type = raw.t
    // `t` **可以没有**（这一格只有温度 / 深度这类值），也**可能是坏值**（别的版本、手工编辑）。
    // 两种都不许把整格丢掉：丢一格 = 连同格的其它字段一起永久删掉，而且没有任何补救入口。
    // 坏值本身**原样保留**（放进 `extra.t`，写回时仍旧写回键名 `t`），与"认不出的标识一律保留"同一口径。
    const hasTerrain = isStorableTerrainId(type)
    let invalidTerrain: unknown = undefined
    if (!hasTerrain && type !== undefined) invalidTerrain = type
    if (invalidTerrain !== undefined) {
      issues.push({
        level: 'warning',
        path: `terrain.${key}.t`,
        message: `地形标识 ${JSON.stringify(invalidTerrain)} 不是合法字符串，已保留该格（按无地形处理，原值原样保留）`,
      })
    }
    // 不认识的 ID **保留**（只告警）：丢掉它 = 用户一保存就永久删数据。
    // 绘制层对未知 ID 有回退视觉，所以保留是安全的，而丢弃是不可逆的。
    //
    // 只对"既不是内置、也不是 custom: 命名空间"的 ID 告警：解析层读不到用户设置，
    // 因此它**无权**判断某个 `custom:xxx` 是否已定义（那是设置的事），
    // 而"自定义地形被用户删掉了"这种情况由绘制层一次性告警（见 MapOverlay）。
    if (hasTerrain && !TERRAIN_TYPES.includes(type as TerrainType) && !type.startsWith('custom:')) {
      issues.push({
        level: 'warning',
        path: `terrain.${key}.t`,
        message: `未知地形 ${JSON.stringify(type)}，已保留该格（按回退样式绘制；内置类型：${TERRAIN_TYPES.join('/')}）`,
      })
    }
    const cell: TerrainCell = {}
    if (hasTerrain) cell.t = type
    if (isFiniteNumber(raw.f) && raw.f !== 0) cell.f = Math.trunc(raw.f)
    if (isNonEmptyString(raw.c)) cell.c = raw.c
    // 温度 / 深度：合法（有限数）就进正式字段；0 是合法值（0 ℃ / 海平面），所以**不**像 `f` 那样把 0 当缺省
    if (isFiniteNumber(raw.temp)) cell.temp = raw.temp
    if (isFiniteNumber(raw.depth)) cell.depth = raw.depth
    // 生物群系：**非空字符串**才进正式字段；认不出的 ID 由绘制层回退（分类表可整表替换，见 TerrainCell.biome）
    if (isNonEmptyString(raw.biome)) cell.biome = raw.biome
    // 不认识的键**原样留下**（只记名字，最后统一告警一次）
    const extra: Record<string, unknown> = {}
    for (const [unknownKey, unknownValue] of Object.entries(raw)) {
      if (KNOWN_CELL_KEYS.has(unknownKey)) continue
      extra[unknownKey] = unknownValue
      unknownCellKeys.add(unknownKey)
    }
    // 坏掉的 `t` 原样留着：键名不变，写回时仍写成 `"t"`（见 `canonicalCellJson`）
    if (invalidTerrain !== undefined) extra.t = invalidTerrain
    // 温度 / 深度给的不是有限数（字符串、NaN…）也一样**不丢**：原值留在同名键里，键名不变
    for (const field of ['temp', 'depth'] as const) {
      const value = raw[field]
      if (value === undefined || isFiniteNumber(value)) continue
      extra[field] = value
      invalidNumericFields.add(field)
    }
    // 生物群系给的不是非空字符串（数字 / 空串…）同样**不丢**：原值留在同名键里
    if (raw.biome !== undefined && !isNonEmptyString(raw.biome)) {
      extra.biome = raw.biome
      invalidNumericFields.add('biome')
    }
    if (Object.keys(extra).length > 0) cell.extra = extra
    out[key] = cell
  }
  if (unknownCellKeys.size > 0) {
    const names = [...unknownCellKeys].sort()
    issues.push({
      level: 'warning',
      path: 'terrain',
      message: `格上出现不认识的字段 ${names.map((name) => JSON.stringify(name)).join('、')}，已原样保留（可能是更新版本或其它插件写的）`,
    })
  }
  if (invalidNumericFields.size > 0) {
    const names = [...invalidNumericFields].sort()
    issues.push({
      level: 'warning',
      path: 'terrain',
      message: `格上的 ${names
        .map((name) => JSON.stringify(name))
        .join('、')} 不是可用的值（温度 / 深度要有限数、生物群系要非空字符串），已原样保留（这一版按"没有数据"处理：不参与颜色与统计，值本身一个字符都不改）`,
    })
  }
  return out
}

function parseArrayField<T>(
  value: unknown,
  field: string,
  issues: MapDocumentIssue[],
  parseOne: (raw: Record<string, unknown>, path: string, issues: MapDocumentIssue[]) => T | null,
): T[] {
  if (value === undefined) return []
  if (!Array.isArray(value)) {
    issues.push({ level: 'warning', path: field, message: `${field} 不是数组，已忽略` })
    return []
  }
  const out: T[] = []
  const seenIds = new Set<string>()
  value.forEach((item, index) => {
    const path = `${field}[${index}]`
    if (!isRecord(item)) {
      issues.push({ level: 'warning', path, message: '不是对象，已跳过' })
      return
    }
    const id = item.id
    if (isNonEmptyString(id)) {
      if (seenIds.has(id)) {
        issues.push({ level: 'warning', path: `${path}.id`, message: `id "${id}" 重复，已跳过该条目` })
        return
      }
      seenIds.add(id)
    }
    const parsed = parseOne(item, path, issues)
    if (parsed !== null) out.push(parsed)
  })
  return out
}

/**
 * 见 `isStorableTerrainId`：解析层只判断"能不能存成字符串"，不判断"认不认识"。
 *
 * 严格规则（前缀 + `^[a-z][a-z0-9_-]{1,31}$`）只用于用户新建自定义标记，
 * 见 `markerCatalog.ts` 的 `markerIdProblem`。
 */
function isStorableMarkerId(value: unknown): value is string {
  if (typeof value !== 'string') return false
  if (value.length === 0 || value.length > 64) return false
  // eslint-disable-next-line no-control-regex
  return !/[\s\u0000-\u001f\u007f]/.test(value)
}

/**
 * 读取标记图标标识。
 *
 * **不认识的图标名一律保留**（只告警）：把未知值改写成内置 `town`，
 * 等于用户一保存就永久抹掉自己（或别的插件）写下的图标，且不可逆。
 * 绘制层对未知 ID 有回退视觉（`resolveMarkerStyle` 永远返回非空），所以保留是安全的。
 *
 * 只对"既不是内置、也不在 `custom:` 命名空间"的 ID 告警：解析层读不到用户设置，
 * 无权判断某个 `custom:xxx` 是否已定义；"自定义标记被用户删掉了"由绘制层告警。
 */
function readMarkerId(value: unknown, path: string, issues: MapDocumentIssue[]): MarkerId {
  if (isStorableMarkerId(value)) {
    if (!MARKER_ICONS.includes(value as MarkerIcon) && !value.startsWith('custom:')) {
      issues.push({
        level: 'warning',
        path: `${path}.icon`,
        message: `未知图标 ${JSON.stringify(value)}，已保留（按回退样式绘制；内置图标：${MARKER_ICONS.join('/')}）`,
      })
    }
    return value
  }
  if (value !== undefined) {
    issues.push({
      level: 'warning',
      path: `${path}.icon`,
      message: `图标标识 ${JSON.stringify(value)} 不是合法字符串，已回退为 town`,
    })
  }
  return 'town'
}

function parseMarker(raw: Record<string, unknown>, path: string, issues: MapDocumentIssue[]): MapMarker | null {
  const id = isNonEmptyString(raw.id) ? raw.id : null
  const label = isNonEmptyString(raw.label) ? raw.label : null
  const p = readPoint2(raw.p)
  if (id === null || label === null || p === null) {
    issues.push({ level: 'warning', path, message: '标记缺少 id / label / 有效坐标 p，已跳过' })
    return null
  }
  const icon = readMarkerId(raw.icon, path, issues)
  const marker: MapMarker = { id, label, p, icon }
  if (isNonEmptyString(raw.c)) marker.c = raw.c
  if (isNonEmptyString(raw.link)) marker.link = raw.link
  if (isNonEmptyString(raw.desc)) marker.desc = raw.desc
  return marker
}

/**
 * 读取绘制模式。
 *
 * 认得的五个取值原样返回；**其余一律回退为 `interior`**（过格心的折线）：
 * 那既是旧地图的缺省语义，也是新老地图都能渲染的安全默认，
 * 不会因为手工编辑写错一个词就让形状消失。
 *
 * ⚠️ 老数据里的 `interior` 就是 `interior` —— 这里**不做任何迁移**（ISSUE-005 的硬口径：
 * 文件里已有的写法一个字节都不动）。同理，新增 `center` 只是**多认一个词**：
 * 旧地图里没有它，也永远不会被改写成它。
 */
function readGeometryMode(value: unknown): GeometryMode {
  if (value === 'edge' || value === 'center' || value === 'edge-step' || value === 'free') return value
  return 'interior'
}

/**
 * 见 `isStorableTerrainId`：解析层只判断"能不能存成字符串"，不判断"认不认识"。
 *
 * 严格规则（前缀 + `^[a-z][a-z0-9_-]{1,31}$`）只用于用户新建自定义类型，
 * 见 `pathTypeCatalog.normalizePathTypeId`。
 */
function isStorablePathTypeId(value: unknown): value is string {
  if (typeof value !== 'string') return false
  if (value.length === 0 || value.length > 64) return false
  // eslint-disable-next-line no-control-regex
  return !/[\s\u0000-\u001f\u007f]/.test(value)
}

/**
 * 读取路径类型。
 *
 * **不认识的类型一律保留**（只告警）：旧版本遇到这种情况会把整条路径丢掉
 * （`type = null` → `return null`），用户打开一次别人的地图再保存就永久丢数据。
 * 绘制层对未知 ID 有回退视觉（`resolvePathType` 永不返回空），所以保留是安全的，丢弃不是。
 *
 * 只对"既不是内置、也不在 `custom:` 命名空间"的 ID 告警：解析层读不到用户设置，
 * 无权判断某个 `custom:xxx` 是否已定义；"自定义类型被用户删掉了"由绘制层告警。
 */
function readPathType(value: unknown, path: string, issues: MapDocumentIssue[]): PathType {
  if (isStorablePathTypeId(value)) {
    if (!PATH_TYPES.includes(value as BuiltinPathType) && !value.startsWith('custom:')) {
      issues.push({
        level: 'warning',
        path: `${path}.type`,
        message: `未知路径类型 ${JSON.stringify(value)}，已保留（按回退样式绘制；内置类型：${PATH_TYPES.join('/')}）`,
      })
    }
    return value
  }
  if (value !== undefined) {
    issues.push({
      level: 'warning',
      path: `${path}.type`,
      message: `路径类型 ${JSON.stringify(value)} 不是合法字符串，已回退为 river`,
    })
  }
  return 'river'
}

/** 读取端点 / 连接样式：未知取值不写进结果（绘制层回退到 `round`），并给出原因 */
function readCap(value: unknown, path: string, issues: MapDocumentIssue[]): PathCapStyle | undefined {
  if (value === undefined || value === null) return undefined
  if (PATH_CAP_STYLES.includes(value as PathCapStyle)) return value as PathCapStyle
  issues.push({
    level: 'warning',
    path: `${path}.cap`,
    message: `端点样式 ${JSON.stringify(value)} 不可识别，已回退为 round（可用：${PATH_CAP_STYLES.join('/')}）`,
  })
  return undefined
}

function readJoin(value: unknown, path: string, issues: MapDocumentIssue[]): PathJoinStyle | undefined {
  if (value === undefined || value === null) return undefined
  if (PATH_JOIN_STYLES.includes(value as PathJoinStyle)) return value as PathJoinStyle
  issues.push({
    level: 'warning',
    path: `${path}.join`,
    message: `连接样式 ${JSON.stringify(value)} 不可识别，已回退为 round（可用：${PATH_JOIN_STYLES.join('/')}）`,
  })
  return undefined
}

function parsePath(raw: Record<string, unknown>, path: string, issues: MapDocumentIssue[]): MapPath | null {
  const id = isNonEmptyString(raw.id) ? raw.id : null
  const type = readPathType(raw.type, path, issues)
  const pts = readPointList(raw.pts)
  if (id === null || pts === null) {
    issues.push({ level: 'warning', path, message: '路径缺少 id / 至少两个有效点，已跳过' })
    return null
  }
  const width = isFiniteNumber(raw.width) && raw.width > 0 ? raw.width : 4
  if (!isFiniteNumber(raw.width)) {
    issues.push({ level: 'warning', path: `${path}.width`, message: '缺少或非法 width，已回退为 4' })
  }
  const path2: MapPath = {
    id,
    type,
    pts,
    width,
    color: isNonEmptyString(raw.color) ? raw.color : '#8ab4f8',
  }
  if (isNonEmptyString(raw.label)) path2.label = raw.label
  if (isNonEmptyString(raw.link)) path2.link = raw.link
  if (Array.isArray(raw.dash) && raw.dash.every(isFiniteNumber)) path2.dash = raw.dash as number[]
  if (raw.taper === true) path2.taper = true
  if (raw.smooth === true) path2.smooth = true
  const cap = readCap(raw.cap, path, issues)
  if (cap !== undefined) path2.cap = cap
  const join = readJoin(raw.join, path, issues)
  if (join !== undefined) path2.join = join
  path2.mode = readGeometryMode(raw.mode)
  return path2
}

/**
 * 读取区域类型。
 *
 * 三条刻意的选择（与 `readPathType` 完全同口径）：
 * 1. 认不出的 ID **原样保留** —— 它在文件里是用户的数据，改写它等于篡改；
 * 2. **绝不因为类型有问题而丢掉整个区域**（旧版本对路径就是这么丢的，是数据保全事故）；
 * 3. 只有"完全不可能当 ID"的值（非字符串 / 空串 / 含空白或控制字符）才当作"没有类型"，
 *    并给出可读原因 —— 这时区域仍然保留，只是回到升级前那种"按颜色认身份"的状态。
 */
function readRegionType(value: unknown, path: string, issues: MapDocumentIssue[]): RegionType | undefined {
  if (value === undefined || value === null) return undefined
  if (isStorablePathTypeId(value)) {
    if (!(BUILTIN_REGION_TYPES as readonly string[]).includes(value) && !value.startsWith('custom:')) {
      issues.push({
        level: 'warning',
        path: `${path}.type`,
        message: `未知区域类型 ${JSON.stringify(value)}，已保留（按回退样式绘制；内置类型：${BUILTIN_REGION_TYPES.join('/')}）`,
      })
    }
    return value
  }
  issues.push({
    level: 'warning',
    path: `${path}.type`,
    message: `区域类型 ${JSON.stringify(value)} 不是合法字符串，已忽略该字段（区域本身仍保留）`,
  })
  return undefined
}

function parseRegion(raw: Record<string, unknown>, path: string, issues: MapDocumentIssue[]): MapRegion | null {
  const id = isNonEmptyString(raw.id) ? raw.id : null
  const pts = readPointList(raw.pts)
  if (id === null || pts === null || pts.length < 3) {
    issues.push({ level: 'warning', path, message: '区域缺少 id 或有效顶点（至少 3 个），已跳过' })
    return null
  }
  const region: MapRegion = {
    id,
    label: isNonEmptyString(raw.label) ? raw.label : '',
    pts,
    color: isNonEmptyString(raw.color) ? raw.color : '#44cf6e',
    opacity: isFiniteNumber(raw.opacity) ? Math.min(1, Math.max(0, raw.opacity)) : 0.2,
  }
  if (isNonEmptyString(raw.borderColor)) region.borderColor = raw.borderColor
  if (isFiniteNumber(raw.borderWidth)) region.borderWidth = raw.borderWidth
  if (Array.isArray(raw.borderDash) && raw.borderDash.every(isFiniteNumber)) {
    region.borderDash = raw.borderDash as number[]
  }
  if (isNonEmptyString(raw.link)) region.link = raw.link
  region.mode = readGeometryMode(raw.mode)
  // `type` 放在最后写入：字段顺序决定序列化后的字节顺序，而"没有 type"的旧区域
  // 必须一个字节都不变（见 MapRegion.type 的注释）。
  const type = readRegionType(raw.type, path, issues)
  if (type !== undefined) region.type = type
  return region
}

function parseLabel(raw: Record<string, unknown>, path: string, issues: MapDocumentIssue[]): MapLabel | null {
  const id = isNonEmptyString(raw.id) ? raw.id : null
  const text = isNonEmptyString(raw.text) ? raw.text : null
  const p = readPoint2(raw.p)
  if (id === null || text === null || p === null) {
    issues.push({ level: 'warning', path, message: '文字标注缺少 id / text / 有效坐标，已跳过' })
    return null
  }
  const label: MapLabel = { id, text, p }
  if (isFiniteNumber(raw.size)) label.size = raw.size
  if (isNonEmptyString(raw.color)) label.color = raw.color
  if (raw.bold === true) label.bold = true
  if (raw.italic === true) label.italic = true
  if (isFiniteNumber(raw.rotation)) label.rotation = raw.rotation
  if (isNonEmptyString(raw.link)) label.link = raw.link
  return label
}

/**
 * 解析地图文档。
 *
 * - `ok: false` 表示结构性问题（版本不可识别、grid 不可用）——调用方应拒绝加载；
 * - `ok: true` 且带 warning 时，问题条目已被跳过，其余数据可用。
 */
export function parseMapDocument(input: unknown): ParseResult {
  const issues: MapDocumentIssue[] = []

  if (!isRecord(input)) {
    issues.push({ level: 'error', path: '', message: '地图数据不是对象' })
    return { ok: false, document: null, issues }
  }

  const version = input.version
  if (!isFiniteNumber(version) || !Number.isInteger(version) || version < 1) {
    issues.push({ level: 'error', path: 'version', message: `缺少合法的整数 version，实际为 ${JSON.stringify(version)}` })
    return { ok: false, document: null, issues }
  }
  if (version > MAP_DOCUMENT_VERSION) {
    issues.push({
      level: 'error',
      path: 'version',
      message: `文档版本 ${version} 高于本插件支持的 ${MAP_DOCUMENT_VERSION}：将只读打开，绝不写回（避免丢弃新版字段）`,
    })
    return { ok: false, document: null, issues }
  }

  const grid = parseGrid(input.grid, issues)
  if (grid === null) return { ok: false, document: null, issues }

  const extra: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(input)) {
    if (!KNOWN_TOP_LEVEL_KEYS.has(key)) extra[key] = value
  }

  let settings: MapDocument['settings']
  if (isRecord(input.settings)) {
    const palette = input.settings.colorPalette
    settings = isRecord(palette)
      ? { colorPalette: Object.fromEntries(Object.entries(palette).filter(([, v]) => typeof v === 'string')) as Record<string, string> }
      : {}
  }

  const document: MapDocument = {
    version,
    grid,
    terrain: parseTerrain(input.terrain, issues),
    paths: parseArrayField(input.paths, 'paths', issues, parsePath),
    regions: parseArrayField(input.regions, 'regions', issues, parseRegion),
    markers: parseArrayField(input.markers, 'markers', issues, parseMarker),
    labels: parseArrayField(input.labels, 'labels', issues, parseLabel),
  }
  // 定义集（v2）：**只有文件里真的有这一段才带上** —— 与海拔标定同一条口径，
  // v1 老图因此逐字节不变（迁移是"读的时候用库级设置做内存快照"，见 `MapDefinitions`）。
  const definitions = readDefinitions(input.definitions, issues)
  if (definitions !== undefined) document.definitions = definitions

  // 海拔标定：**只有文件里真的有这一段才带上**（老地图因此逐字节不变）。
  // 坏形状（不是对象）给一条 warning 并按未标定处理 —— 标定是"读法"的锚，猜一个只会更糟。
  if (input.elevation !== undefined) {
    if (isRecord(input.elevation)) document.elevation = normalizeElevationCalibration(input.elevation)
    else issues.push({ level: 'warning', path: 'elevation', message: 'elevation 不是对象，已忽略（按未标定处理）' })
  }
  // 每格默认值：同样"只有文件里真的有这一段才带上"。空表 = 没有这一段（文件里不留 `{}`）。
  // 键只认文档已知的格键（`KNOWN_CELL_KEYS`）：写错的键**原样保留**（§5.11）但要说一声，
  // 否则用户改完没效果却不知道为什么。注意这条网只拦"拼错的键"，
  // 拦不住"把结构键当数据键"（`t` 之类）—— 那一层由弹窗按字段表把关。
  if (input.dataDefaults !== undefined) {
    if (!isRecord(input.dataDefaults)) {
      issues.push({ level: 'warning', path: 'dataDefaults', message: 'dataDefaults 不是对象，已忽略（按不兜底处理）' })
    } else {
      const defaults = normalizeDataDefaults(input.dataDefaults)
      if (defaults === null) {
        issues.push({ level: 'warning', path: 'dataDefaults', message: 'dataDefaults 里没有可用的数值（只认有限数），已忽略' })
      } else {
        document.dataDefaults = defaults
        const unknownKeys = Object.keys(defaults)
          .filter((key) => !KNOWN_CELL_KEYS.has(key))
          .sort()
        if (unknownKeys.length > 0) {
          issues.push({
            level: 'warning',
            path: 'dataDefaults',
            message: `不认识的默认值键已原样保留：${unknownKeys.join('、')}`,
          })
        }
      }
    }
  }
  if (settings !== undefined) document.settings = settings
  if (Object.keys(extra).length > 0) document.extra = extra

  return { ok: true, document, issues }
}

// ---------------------------------------------------------------- 序列化

/** 地形按键排序（先 r 后 q），让 Git diff 稳定且人类可读 */
function sortedTerrainEntries(terrain: Record<string, TerrainCell>): Array<[string, TerrainCell]> {
  const entries = Object.entries(terrain).map(([key, cell]) => {
    const axial = parseCellKey(key)
    return { key, cell, q: axial?.q ?? 0, r: axial?.r ?? 0 }
  })
  entries.sort((a, b) => (a.r === b.r ? a.q - b.q : a.r - b.r))
  return entries.map((entry) => [entry.key, entry.cell])
}

/**
 * 定义集：**紧凑一行**、键序固定（五个分类按 `DEFINITION_LIST_KEYS`，未知分类按字典序跟在后面）。
 *
 * 为什么不像地形那样"一项一行"：定义集只有几条到几十条，一行足够读；
 * 而且它整块要么没有、要么一次换掉，逐行 diff 的价值不如"顺序绝对稳定"。
 *
 * **五类都写**（空的也写 `[]`）：见 `mapDefinitions.definitionsBlockOf` —— 缺一个键
 * 就会被读取侧理解成"沿用库级快照"，那样"删掉最后一个自定义地形"就删不掉。
 */
function serializeDefinitions(definitions: MapDefinitions): string {
  const out: Record<string, unknown> = {}
  for (const key of DEFINITION_LIST_KEYS) {
    const list = definitions[key]
    // 已归一化的定义集里五类都在；`undefined` 只可能来自"别的版本写下的手写块"，
    // 那种情况按"这一类没有"写一个空表，形状才稳定
    out[key] = Array.isArray(list) ? list : []
  }
  if (definitions.extra) {
    for (const key of Object.keys(definitions.extra).sort()) {
      if (key in out) continue
      out[key] = definitions.extra[key]
    }
  }
  return JSON.stringify(out)
}

/** 数组：每项一行（便于 diff），项内紧凑 */
function serializeArray(items: readonly unknown[], indent: number): string {
  if (items.length === 0) return '[]'
  const inner = ' '.repeat(indent + 2)
  const lines = items.map((item, index) => `${inner}${JSON.stringify(item)}${index === items.length - 1 ? '' : ','}`)
  return ['[', ...lines, `${' '.repeat(indent)}]`].join('\n')
}

/**
 * 地形表：**每格一行、格内紧凑**。
 *
 * 为什么不用 `JSON.stringify(x, null, 2)`：实测那样每格要 42.6 字节，
 * 6400 格就有 273 KB。这里的写法去掉格内的 `": "` 与换行缩进后约 28 字节/格，
 * 同时仍然是"一格一行"——Git diff 能精确到格，手工改一个格也只动一行。
 * 格的键只有 `q_r`（数字/负号/下划线），值用 JSON.stringify 保证转义正确。
 */
function serializeTerrain(terrain: Record<string, TerrainCell>, indent: number): string {
  const entries = sortedTerrainEntries(terrain)
  if (entries.length === 0) return '{}'
  const inner = ' '.repeat(indent + 2)
  const lines = entries.map(
    ([key, cell], index) => `${inner}${JSON.stringify(key)}: ${canonicalCellJson(cell)}${index === entries.length - 1 ? '' : ','}`,
  )
  return ['{', ...lines, `${' '.repeat(indent)}}`].join('\n')
}

/**
 * 把一个格序列化成 JSON：已知键在前（`t` / `f` / `c`，顺序固定以便 diff 稳定），
 * **不认识的键按原键名摊平接在后面**。
 *
 * 必须摊平而不是写成 `"extra": {...}`：文件里的形状是"格上直接挂着那些键"，
 * 嵌套一层会让别的版本（以及任何手工看文件的人）认不出来，等于把数据搬到了一个它不认的位置。
 *
 * ⚠️ 这个函数同时是**另一件事的唯一真相**：编辑器判断"这一格到底有没有变化"
 * （见 `history.ts` 的 `opsFromPreviousOf`）。判断依据与写盘形状**必须是同一个函数** ——
 * 一旦分成两份，就会出现"判断说没变、实际写下去少了一个字段"这类只有用户才会发现的损失。
 */
export function canonicalCellJson(cell: TerrainCell): string {
  const out: Record<string, unknown> = {}
  // 只有真的是字符串才写 `t`：没有地形（或值不合法）的格不该被写成一个 `"t": ""` 之类的东西
  if (typeof cell.t === 'string') out.t = cell.t
  // 坏掉的原始 `t` 值原样写回（解析时被收进 `extra.t`，见 `parseTerrain`）：
  // 键名依旧是 `t`，位置也在最前 —— "认不出的标识一律保留"在格这一层同样成立
  else if (cell.extra !== undefined && 't' in cell.extra) out.t = cell.extra.t
  if (cell.f !== undefined) out.f = cell.f
  if (cell.c !== undefined) out.c = cell.c
  // 温度 / 深度同理：正式字段优先；如果它是"坏值被原样保留"进 `extra` 的，就按**原键名**写回去
  // （键名与位置都固定 —— 写盘顺序稳定，Git diff 才不会因为多打了个字就整行变红）
  for (const field of ['temp', 'depth'] as const) {
    const value = cell[field] !== undefined ? cell[field] : cell.extra?.[field]
    if (value !== undefined) out[field] = value
  }
  // 生物群系：同上（正式字段优先；坏值按原键名写回）—— 位置固定在温度 / 深度之后
  if (cell.biome !== undefined) out.biome = cell.biome
  else if (cell.extra !== undefined && 'biome' in cell.extra) out.biome = cell.extra.biome
  if (cell.extra !== undefined) {
    for (const key of Object.keys(cell.extra).sort()) {
      if (KNOWN_CELL_KEYS.has(key)) continue
      out[key] = cell.extra[key]
    }
  }
  return JSON.stringify(out)
}

/**
 * 两格内容是否完全相同（含"这一版不认识的键"）。
 *
 * 用途是"这次编辑算不算一次变化"，因此口径必须与写盘一致：**不认识的键也算内容**，
 * 否则"只改了未知键"的编辑会被当成没变化而丢掉撤销点。
 */
export function cellsEqual(a: TerrainCell | null, b: TerrainCell | null): boolean {
  if (a === null || b === null) return a === b
  return canonicalCellJson(a) === canonicalCellJson(b)
}

/**
 * 序列化为 JSON 文本。
 *
 * 结构保持缩进可读（每格/每个标记一行），格内与数组项内紧凑以控制体积。
 * 顺序固定：未知顶层字段在前、随后是已知字段、地形按键排序 —— 让 Git diff 稳定。
 * 「地图状态」命令会报告实际体积。
 */
export function serializeMapDocument(document: MapDocument, indent = 2): string {
  const pad = ' '.repeat(indent)
  const body: string[] = []
  const push = (key: string, value: string): void => {
    body.push(`${pad}${JSON.stringify(key)}: ${value}`)
  }

  // 未知字段先写，已知字段后写：保证已知字段不会被同名的未知字段覆盖
  if (document.extra) {
    for (const [key, value] of Object.entries(document.extra)) {
      if (KNOWN_TOP_LEVEL_KEYS.has(key)) continue
      push(key, JSON.stringify(value))
    }
  }
  push('version', JSON.stringify(document.version))
  push('grid', JSON.stringify(document.grid))
  // 海拔标定紧跟 grid：它也是"这张地图级别的事实"，且老地图没有这一段 → 一个字节都不多写
  if (document.elevation) push('elevation', JSON.stringify(document.elevation))
  // 每格默认值紧随其后：也是"这张地图级别的事实"。**空表不写键**（§B.5）——
  // 即便内存里是 `{}`（例如清空后忘了删字段），文件里也不该出现 `"dataDefaults": {}`。
  // 键按字典序写：让 Git diff 稳定（与地形那一段同一条理由）。
  if (document.dataDefaults && Object.keys(document.dataDefaults).length > 0) {
    const sorted = Object.keys(document.dataDefaults).sort()
    const ordered: Record<string, number> = {}
    for (const key of sorted) ordered[key] = document.dataDefaults[key]!
    push('dataDefaults', JSON.stringify(ordered))
  }
  // 定义集（v2）：位置紧跟"这张地图级别的事实"那几段之后、内容之前。
  // v1 老图没有这一段 ⇒ 一个字节都不多写（迁移只在用户真的改了定义时才升版，见 §5.1）。
  if (document.definitions) {
    const block = serializeDefinitions(document.definitions)
    if (block !== '{}') push('definitions', block)
  }
  push('terrain', serializeTerrain(document.terrain, indent))
  push('paths', serializeArray(document.paths, indent))
  push('regions', serializeArray(document.regions, indent))
  push('markers', serializeArray(document.markers, indent))
  push('labels', serializeArray(document.labels, indent))
  if (document.settings) push('settings', JSON.stringify(document.settings))

  return `{\n${body.join(',\n')}\n}`
}

export function createEmptyMapDocument(options: {
  orientation?: GridSpec['orientation']
  size?: number
  origin?: [number, number]
  /**
   * 新建时写进文件的**定义集**（v2；由调用方从库级设置快照出来，见 `data/mapDefinitions.ts`）。
   *
   * 为什么新建就写而老图不写：新文件本来就要从头写一遍，把定义一起装进去才是方案 B
   * （"分享即完整"）；而**老图**一个字节都不该被我们动 —— 那条路走的是"读时快照 + 改定义才回写"。
   */
  definitions?: MapDefinitions
}): MapDocument {
  const document: MapDocument = {
    version: MAP_DOCUMENT_VERSION,
    grid: {
      kind: 'hex',
      orientation: options.orientation ?? 'pointy',
      size: options.size ?? 40,
      origin: options.origin ?? [0, 0],
    },
    terrain: {},
    paths: [],
    regions: [],
    markers: [],
    labels: [],
  }
  if (options.definitions) document.definitions = options.definitions
  return document
}

/** 粗略统计，供「地图状态」命令与诊断报告使用 */
export function summarizeMapDocument(document: MapDocument): {
  cells: number
  markers: number
  paths: number
  regions: number
  labels: number
  terrainBreakdown: Array<{ type: TerrainId; count: number }>
} {
  const breakdown = new Map<TerrainId, number>()
  for (const cell of Object.values(document.terrain)) {
    // 没有地形（或地形标识不合法）的格不进分布表：它们是"有值但没有地形"的格，
    // 混进地形统计会让"每种地形各多少格"这个数字对不上（见 `TerrainCell.t`）
    if (typeof cell.t !== 'string') continue
    breakdown.set(cell.t, (breakdown.get(cell.t) ?? 0) + 1)
  }
  const terrainBreakdown = [...breakdown.entries()]
    .map(([type, count]) => ({ type, count }))
    .sort((a, b) => b.count - a.count)
  return {
    cells: Object.keys(document.terrain).length,
    markers: document.markers.length,
    paths: document.paths.length,
    regions: document.regions.length,
    labels: document.labels.length,
    terrainBreakdown,
  }
}
