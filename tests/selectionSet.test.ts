/**
 * 格选择集合与统计的单测（`src/render/selectionSet.ts`）。
 *
 * 这一组盯五件事：
 * 1. **集合运算**（替换 / 并入 / 移出 / 交集）与规范形式（去重 + 排序，断言才稳定）；
 * 2. **规则筛选**只遍历文件里真实存在的格（空白区不在其中），三种动作各对一次；
 * 3. **同地形连通扩展**：只走同地形、跨过异地形就断、没有地形的种子不扩；
 * 4. **统计口径**（施工文件 §C.4 写死）：众数并列取值较小者、平均数只算有值的格、
 *    兜底格单独计数、找不到的格只计 `missing` 不进统计；
 * 5. 邻域表**自检**：每个方向的距离必须是 1（表写错时当场抓住）。
 */

import test from 'node:test'
import assert from 'node:assert/strict'

import type { MapDocument } from '../src/data/mapDocument.ts'
import { hexDistance } from '../src/core/hex.ts'
import { AXIAL_NEIGHBORS } from '../src/core/hexEdges.ts'
import { DEFAULT_OVERLAY_STYLES } from '../src/render/overlayFields.ts'
import {
  addToSelection,
  applyRuleToSelection,
  buildStampClipboard,
  compareCellKeys,
  describeCellDetails,
  expandSelectionByTerrain,
  intersectSelection,
  normalizeSelection,
  removeFromSelection,
  replaceSelection,
  rotateSelection,
  rotateSelectionWithSources,
  stampCellOnto,
  stampOffsetTo,
  stampPlacements,
  summarizeSelection,
  translateSelection,
} from '../src/render/selectionSet.ts'
import { emptyRuleGroup, type RuleGroup } from '../src/render/selectionRules.ts'
import { SELECTION_TEXT } from '../src/ui/strings.ts'

function makeDocument(): MapDocument {
  return {
    version: 1,
    grid: { kind: 'hex', orientation: 'pointy', size: 40, origin: [0, 0] },
    terrain: {
      '0_0': { t: 'forest', temp: 20, depth: 0 },
      '1_0': { t: 'forest', temp: 20, depth: 100 },
      '2_0': { t: 'forest', temp: 30 },
      '3_0': { t: 'water', temp: 10, depth: 200 },
      '4_0': { t: 'water' },
      '5_0': { temp: 5 },
    },
    paths: [],
    regions: [],
    markers: [],
    labels: [],
  }
}

test('邻域表自检：六个方向的距离必须都是 1（表写错时当场抓住，而不是等连通扩展出怪结果）', () => {
  assert.equal(AXIAL_NEIGHBORS.length, 6)
  for (const [dq, dr] of AXIAL_NEIGHBORS) {
    assert.equal(hexDistance({ q: 0, r: 0 }, { q: dq, r: dr }), 1, `方向 (${dq},${dr}) 应当相邻`)
  }
})

test('规范形式与集合运算：去重、排序（先 r 后 q）、坏键丢弃；移出**不是取补**', () => {
  assert.deepEqual(normalizeSelection(['1_0', '0_0', '1_0']), ['0_0', '1_0'])
  assert.deepEqual(normalizeSelection(['1_1', '0_0']), ['0_0', '1_1'], '先 r 后 q')
  assert.deepEqual(normalizeSelection(['0_0', 'not-a-key', '0_0']), ['0_0'], '坏键丢掉')
  assert.equal(compareCellKeys('0_1', '1_0'), 1, 'r 小的在前')
  assert.deepEqual(replaceSelection(['0_0', '1_0']), ['0_0', '1_0'])
  assert.deepEqual(addToSelection(['0_0'], ['1_0', '0_0']), ['0_0', '1_0'])
  assert.deepEqual(removeFromSelection(['0_0', '1_0', '2_0'], ['1_0']), ['0_0', '2_0'])
  // 移出只影响名单里的格 —— "取消单格"绝不该变成"选中其余全部"
  assert.deepEqual(removeFromSelection(['0_0', '1_0'], ['9_9']), ['0_0', '1_0'])
  const document = makeDocument()
  assert.deepEqual(
    intersectSelection(document, ['0_0', '3_0'], (_key, cell) => cell?.t === 'forest'),
    ['0_0'],
    '在当前选择内再筛 = 交集',
  )
})

test('规则筛选：三种动作 + 只遍历文件里存在的格', () => {
  const document = makeDocument()
  const forest: RuleGroup = { join: 'and', negate: false, clauses: [{ key: 'terrain', op: '=', value: 'forest' }] }
  assert.deepEqual(applyRuleToSelection([], document, forest, 'replace'), ['0_0', '1_0', '2_0'])
  assert.deepEqual(applyRuleToSelection(['5_0'], document, forest, 'add'), ['0_0', '1_0', '2_0', '5_0'])
  assert.deepEqual(applyRuleToSelection(['0_0', '3_0'], document, forest, 'remove'), ['3_0'])
  // 规则不匹配任何格时：replace 清空、add/remove 原样
  assert.deepEqual(applyRuleToSelection(['0_0'], document, emptyRuleGroup(), 'replace'), [])
  assert.deepEqual(applyRuleToSelection(['0_0'], document, emptyRuleGroup(), 'add'), ['0_0'])
  // 只遍历文件里存在的格：地图上没画的格不会因为规则被"选出来"
  assert.deepEqual(
    applyRuleToSelection([], document, { join: 'and', negate: false, clauses: [{ key: 'temp', op: 'exists', value: true }] }, 'replace'),
    ['0_0', '1_0', '2_0', '3_0', '5_0'],
  )
})

test('同地形连通扩展：只走同地形、跨过异地形就断、没有地形的种子不扩', () => {
  const document = makeDocument()
  // 0_0 / 1_0 / 2_0 是 forest；3_0 / 4_0 是 water；5_0 没地形
  assert.deepEqual(expandSelectionByTerrain(document, ['2_0']), ['0_0', '1_0', '2_0'], '整片 forest 都扩进来')
  assert.deepEqual(expandSelectionByTerrain(document, ['3_0']), ['3_0', '4_0'], 'water 那两格')
  assert.deepEqual(expandSelectionByTerrain(document, ['5_0']), ['5_0'], '没有地形的格不参与连通')
  // 隔离：把中间一格改成别的类型，连通就断开
  const split = makeDocument()
  split.terrain['1_0'] = { t: 'mountain' }
  assert.deepEqual(expandSelectionByTerrain(split, ['0_0']), ['0_0'], '被 mountain 隔开')
  // 已有选择并入结果（不替换）
  assert.deepEqual(expandSelectionByTerrain(document, ['3_0', '0_0']), ['0_0', '1_0', '2_0', '3_0', '4_0'])
  // 空选择 → 空
  assert.deepEqual(expandSelectionByTerrain(document, []), [])
})

test('统计：格数 / 坐标范围 / 地形种类 / 众数与平均数 / 兜底格 / 生物群系清单 / 已不存在的格', () => {
  const document = makeDocument()
  document.terrain['0_0'] = { t: 'forest', temp: 20, depth: 0, biome: 'temperate_forest' }
  document.terrain['1_0'] = { t: 'forest', temp: 20, depth: 100, biome: 'temperate_forest' }
  document.terrain['3_0'] = { t: 'water', temp: 10, depth: 200, biome: 'deep_ocean' }
  const summary = summarizeSelection(document, ['0_0', '1_0', '3_0', '9_9', '4_0'])

  assert.equal(summary.count, 5, '含"已不存在"的格')
  assert.equal(summary.missing, 1, '9_9 不在文件里')
  assert.deepEqual(summary.range, { minQ: 0, maxQ: 4, minR: 0, maxR: 0 })
  assert.deepEqual(summary.terrains, [
    { id: 'forest', count: 2 },
    { id: 'water', count: 2 },
  ], '4_0 只有地形也算进地形种类')
  assert.deepEqual(summary.biomes, ['deep_ocean', 'temperate_forest'], '生物群系列**清单**（各有哪些），排序稳定')

  const temp = summary.fields.find((entry) => entry.key === 'temp')!
  assert.equal(temp.mode, 20, '20 出现两次 → 众数（并列取小值的那条单测见下）')
  assert.equal(temp.average, (20 + 20 + 10) / 3)
  assert.equal(temp.missing, 1, '4_0 没有温度')
  const depth = summary.fields.find((entry) => entry.key === 'depth')!
  assert.equal(depth.missing, 1, '4_0 没有深度（9_9 不存在，不进统计）')
  assert.equal(depth.fallback, 0, '这张图没有设默认值 → 兜底格 0')

  // 众数并列取**值较小**者（可预测）
  const tie = makeDocument()
  tie.terrain = { '0_0': { temp: 30 }, '1_0': { temp: 10 }, '2_0': { temp: 30 }, '3_0': { temp: 10 } }
  assert.equal(summarizeSelection(tie, ['0_0', '1_0', '2_0', '3_0']).fields[0]!.mode, 10)

  // 兜底格单独计数（§B：颜色 = 有数据 的直觉会被兜底打破，卡片必须说明）
  const withDefaults = makeDocument()
  withDefaults.dataDefaults = { temp: 15 }
  const fallback = summarizeSelection(withDefaults, ['4_0', '5_0'])
  const tempStat = fallback.fields.find((entry) => entry.key === 'temp')!
  assert.equal(tempStat.missing, 1, '4_0 没有温度')
  assert.equal(tempStat.fallback, 1, '而它**用了默认值兜底** → 单独计数')
  assert.equal(tempStat.mode, 5, '5_0 的真值照旧参与统计')

  // 空选择
  const empty = summarizeSelection(makeDocument(), [])
  assert.equal(empty.count, 0)
  assert.equal(empty.range, null)
  assert.deepEqual(empty.terrains, [])
  assert.deepEqual(empty.biomes, [])
})

test('选区旋转：形状真的转了、不重不漏、连转 6 次回到原选区', () => {
  const lShape = ['0_0', '1_0', '2_0', '0_1']
  const once = rotateSelection(lShape, 1)
  assert.equal(once.length, 4)
  assert.notDeepEqual(once, normalizeSelection(lShape), '绕质心转，不是每格原地不动')

  // 旋转映射是一一对应的（两格不许落到同一格）
  const pairs = rotateSelectionWithSources(lShape, 1)
  assert.equal(pairs.length, 4)
  assert.equal(new Set(pairs.map((pair) => pair.to)).size, 4)
  assert.deepEqual(once, normalizeSelection(pairs.map((pair) => pair.to)))

  let current: readonly string[] = lShape
  for (let step = 0; step < 6; step += 1) current = rotateSelection(current, 1)
  assert.deepEqual(current, normalizeSelection(lShape), '6 次 = 恒等变换')

  // 顺时针 1 次与逆时针 1 次（times = 5）互为逆
  assert.deepEqual(rotateSelection(rotateSelection(lShape, 1), 5), normalizeSelection(lShape))
})

test('选区平移 / 图章锚点：锚点是规范化顺序里的第一格', () => {
  assert.deepEqual(translateSelection(['0_0', '1_0'], 2, -1), ['2_-1', '3_-1'])
  assert.deepEqual(stampOffsetTo(['0_0', '1_0'], '5_2'), { dq: 5, dr: 2 })
  // 锚点跟着规范化走：传入顺序不影响结果
  assert.deepEqual(stampOffsetTo(['1_0', '0_0'], '5_2'), { dq: 5, dr: 2 })
  assert.equal(stampOffsetTo([], '5_2'), null)
  assert.equal(stampOffsetTo(['bad'], '5_2'), null)
})

test('图章剪贴板：只收真实存在的格、与文档脱钩（改剪贴板不会改地图）', () => {
  const document = makeDocument()
  const clipboard = buildStampClipboard(document, ['0_0', '1_0', '9_9'])
  assert.ok(clipboard !== null)
  assert.deepEqual(
    clipboard.map((stamp) => [stamp.dq, stamp.dr]),
    [
      [0, 0],
      [1, 0],
    ],
  )
  clipboard[0]!.cell.t = 'desert'
  assert.equal(document.terrain['0_0']!.t, 'forest', '剪贴板是拷贝，不是文档里的同一个对象')
  assert.equal(buildStampClipboard(document, ['9_9']), null)
})

test('图章粘贴：整格替换认识的字段，保留目标格原有的未知键（§5.11）', () => {
  const source = { t: 'forest', temp: 12, biome: 'custom:a', extra: { srcOnly: 1 } }
  const target = { t: 'desert', temp: 99, depth: 5, extra: { keep: 'yes', t: '坏掉的地形值' } }
  const merged = stampCellOnto(source, target)
  assert.deepEqual(merged, {
    t: 'forest',
    temp: 12,
    biome: 'custom:a',
    extra: { keep: 'yes' },
  })
  // 模板没有的字段（depth）不会留着目标格的旧值 —— "整格替换"而不是"合并"
  assert.equal(Object.hasOwn(merged, 'depth'), false)
  // 模板的未知键不跨格搬运；没有目标格时就是模板的已知字段
  assert.deepEqual(stampCellOnto({ t: 'water' }, undefined), { t: 'water' })
})

test('图章落点：按目标锚点平移，只产生剪贴板里有的格', () => {
  const document = makeDocument()
  const clipboard = buildStampClipboard(document, ['0_0', '1_0'])!
  const placements = stampPlacements(clipboard, '5_2')
  assert.ok(placements !== null)
  assert.deepEqual(
    placements.map((item) => item.key),
    ['5_2', '6_2'],
  )
  assert.equal(placements.length, clipboard.length)
  assert.equal(stampPlacements(clipboard, 'bad'), null)
})

test('单格详情：没有的字段写"未填"（不猜 0），读数与图例同源（跟随展示单位）', () => {
  const document = makeDocument()
  const rows = describeCellDetails(document, '0_0', DEFAULT_OVERLAY_STYLES)
  const byLabel = new Map(rows.map((row) => [row.label, row.value]))
  assert.equal(byLabel.get('坐标'), '(0, 0)')
  assert.equal(byLabel.get('地形'), 'forest')
  assert.equal(byLabel.get('温度'), '20℃')
  assert.equal(byLabel.get('深度 / 海拔'), '0 m', '后缀与图例同源（带单位的写法有一个前导空格）')
  assert.equal(byLabel.get('生物群系'), SELECTION_TEXT.unfilled, '没有生物群系 → 未填，而不是空串或 0')

  // 换成千米后读数跟着变（读数只有一个来源：`formatFieldReading`）
  const km = describeCellDetails(
    { ...document, terrain: { '0_0': { t: 'forest', depth: 5000 } } },
    '0_0',
    { ...DEFAULT_OVERLAY_STYLES, depth: { ...DEFAULT_OVERLAY_STYLES.depth, unit: 'km' } },
  )
  assert.equal(new Map(km.map((row) => [row.label, row.value])).get('深度 / 海拔'), '5 km')
  // 没有温度 → 未填
  assert.equal(new Map(km.map((row) => [row.label, row.value])).get('温度'), SELECTION_TEXT.unfilled)
})