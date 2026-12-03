/**
 * 地形格位标志（`TerrainCell.f`）→ 绘制变换。
 *
 * ## 位语义（**不要改**）
 *
 * 这是已经写进用户文件的格式：
 * - `1` = 旋转（60°）；
 * - `2` = 镜像（左右）；
 * - `4` 起的位 = 变体索引（`flags >> 2`）。
 *
 * 所以 `f = 3` 就是"既转又镜像"，`f = 0` / 缺省就是"什么都不做"。
 * 改语义等于改用户的存档含义，任何"顺手优化"都必须先过用户。
 *
 * ## 为什么单独一个纯函数模块
 *
 * 角度换算 / 镜像判断 / 变体查表都是**纯布尔与算术**，可以单测；
 * 而绘制层只该拿到"转多少、要不要镜像、图元偏移多少"这三件事，
 * 不该在 Canvas 调用旁边现算位运算（那会变成两处各有一份 bit 语义）。
 *
 * ## 变体表
 *
 * 第一版只有 1 项（偏移 0）。等美术资源进来时**只加行**：
 * 每一项表示"变体号 → 图元在格子里的偏移"，单位是**格半径**。
 * 未知变体号一律回退到 0 —— 与"未知地形 ID 原样保留、按回退样式画"同一条口径。
 */

/** 旋转位（60°，一个方向） */
export const CELL_FLAG_ROTATE = 1
/** 镜像位（左右） */
export const CELL_FLAG_MIRROR = 2
/** 变体索引的起始位（`flags >> 2`） */
export const CELL_FLAG_VARIANT_SHIFT = 2

/** 变体号 → 图元在格子里的偏移（单位：格半径） */
export interface VariantOffset {
  dx: number
  dy: number
}

/**
 * 变体表。**目前只有 1 项**（无偏移）。
 *
 * 加新变体的方式：在末尾追加一行，例如 `{ dx: 0, dy: -0.08 }`；
 * 不需要改任何绘制代码，也不需要改 `f` 的位语义。
 */
export const VARIANT_OFFSETS: ReadonlyArray<VariantOffset> = [{ dx: 0, dy: 0 }]

/** 一格地形的绘制变换（由 `f` 推导，纯数据） */
export interface CellTransform {
  /** 顺时针旋转角度（度）。当前只有 0 / 60 两种取值 */
  rotationDegrees: number
  /** 是否左右镜像 */
  mirrored: boolean
  /** 变体号（`flags >> 2`） */
  variant: number
  /** 变体对应的图元偏移（查表；越界回退 0） */
  offset: VariantOffset
}

/** 旋转角：`f` 的旋转位 → 度数（0 或 60） */
export function flagsToRotation(flags: number | undefined): number {
  if (typeof flags !== 'number' || !Number.isFinite(flags)) return 0
  return (Math.trunc(flags) & CELL_FLAG_ROTATE) !== 0 ? 60 : 0
}

/** 镜像：`f` 的镜像位 → 布尔 */
export function flagsToMirror(flags: number | undefined): boolean {
  if (typeof flags !== 'number' || !Number.isFinite(flags)) return false
  return (Math.trunc(flags) & CELL_FLAG_MIRROR) !== 0
}

/** 变体号：`f >> 2`（负数与小数都按 0 处理，避免画出莫名其妙的位置） */
export function flagsToVariant(flags: number | undefined): number {
  if (typeof flags !== 'number' || !Number.isFinite(flags)) return 0
  const shifted = Math.trunc(flags) >> CELL_FLAG_VARIANT_SHIFT
  return shifted > 0 ? shifted : 0
}

/** 变体偏移查表；没有对应项时回退到"无偏移"（与未知地形回退同一条口径） */
export function variantOffsetFor(variant: number): VariantOffset {
  if (!Number.isInteger(variant) || variant < 0) return { dx: 0, dy: 0 }
  return VARIANT_OFFSETS[variant] ?? { dx: 0, dy: 0 }
}

/** 一次算完：位标志 → 绘制变换 */
export function flagsToTransform(flags: number | undefined): CellTransform {
  const variant = flagsToVariant(flags)
  return {
    rotationDegrees: flagsToRotation(flags),
    mirrored: flagsToMirror(flags),
    variant,
    offset: variantOffsetFor(variant),
  }
}

/**
 * 是否是"恒等变换"（不转、不镜像、无偏移）。
 *
 * 绘制层用它走**完全没变**的旧路径：`f` 缺失 / 为 0 的老图必须逐像素一致，
 * 不能因为多包了一层 `save/translate/rotate/restore` 而引入半像素差。
 */
export function isIdentityTransform(transform: CellTransform): boolean {
  return (
    transform.rotationDegrees === 0 &&
    !transform.mirrored &&
    transform.offset.dx === 0 &&
    transform.offset.dy === 0
  )
}
