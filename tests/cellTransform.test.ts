/**
 * `TerrainCell.f` → 绘制变换的纯函数测试。
 *
 * 这些位语义是**已经写进用户文件的格式**，所以这里既测"换算对不对"，
 * 也测"每个位只影响它自己该影响的东西"（例如镜像位不能顺手改旋转角）。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import {
  CELL_FLAG_MIRROR,
  CELL_FLAG_ROTATE,
  VARIANT_OFFSETS,
  flagsToMirror,
  flagsToRotation,
  flagsToTransform,
  flagsToVariant,
  isIdentityTransform,
  variantOffsetFor,
} from '../src/render/cellTransform.ts'

test('旋转位：f=1 ⇒ 60°；f=0 / 缺省 ⇒ 0°', () => {
  assert.equal(flagsToRotation(0), 0)
  assert.equal(flagsToRotation(undefined), 0)
  assert.equal(flagsToRotation(CELL_FLAG_ROTATE), 60)
  // 只带镜像位不旋转
  assert.equal(flagsToRotation(CELL_FLAG_MIRROR), 0)
})

test('镜像位：只认 2；旋转位不会顺手把镜像打开', () => {
  assert.equal(flagsToMirror(0), false)
  assert.equal(flagsToMirror(undefined), false)
  assert.equal(flagsToMirror(CELL_FLAG_MIRROR), true)
  assert.equal(flagsToMirror(CELL_FLAG_ROTATE), false)
  assert.equal(flagsToMirror(3), true)
})

test('变体号：f >> 2；越界回退到无偏移', () => {
  assert.equal(flagsToVariant(0), 0)
  assert.equal(flagsToVariant(3), 0, '低两位是旋转/镜像，不是变体')
  assert.equal(flagsToVariant(4), 1)
  assert.equal(flagsToVariant(12), 3)
  // 目前表里只有 1 项：任何变体都是无偏移
  assert.equal(VARIANT_OFFSETS.length, 1)
  assert.deepEqual(variantOffsetFor(0), { dx: 0, dy: 0 })
  assert.deepEqual(variantOffsetFor(999), { dx: 0, dy: 0 })
})

test('组合：f=3 ⇒ 既转又镜像；恒等判断只对 f=0 成立', () => {
  const combined = flagsToTransform(3)
  assert.equal(combined.rotationDegrees, 60)
  assert.equal(combined.mirrored, true)
  assert.equal(combined.variant, 0)

  assert.equal(isIdentityTransform(flagsToTransform(0)), true)
  assert.equal(isIdentityTransform(flagsToTransform(undefined)), true)
  assert.equal(isIdentityTransform(flagsToTransform(1)), false)
  assert.equal(isIdentityTransform(flagsToTransform(2)), false)
  assert.equal(isIdentityTransform(flagsToTransform(4)), true, '变体 1 目前偏移为 0 ⇒ 仍视为恒等')
})

test('坏值防御：NaN / Infinity / 负数按"什么都不做"', () => {
  for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    assert.equal(flagsToRotation(bad), 0)
    assert.equal(flagsToMirror(bad), false)
    assert.equal(flagsToVariant(bad), 0)
  }
  assert.equal(flagsToVariant(-4), 0)
})
