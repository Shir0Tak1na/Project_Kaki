/**
 * `History` 的**只读查询**与 `jumpTo`（历史面板的数据来源）。
 *
 * 这里只测"撤销 / 重做到第 N 步"与"新操作清空重做栈"两条口径 ——
 * 既有的撤销语义不能因为面板而改变，所以断言写得很直白。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { History, applyOp, type MapOp } from '../src/editor/history.ts'
import type { MapDocument } from '../src/data/mapDocument.ts'

function makeDocument(): MapDocument {
  return {
    version: 1,
    grid: { kind: 'hex', orientation: 'pointy', size: 40, origin: [0, 0] },
    terrain: { '0_0': { t: 'v0' } },
    paths: [],
    regions: [],
    markers: [],
    labels: [],
  }
}

/** 造一条"把 0_0 的地形改成 value"的历史并立刻应用 */
function pushSet(history: History, document: MapDocument, from: string, to: string): void {
  const ops: MapOp[] = [
    { kind: 'setTerrain', q: 0, r: 0, previous: { t: from }, next: { t: to } },
  ]
  history.push({ label: `${from} → ${to}`, ops })
  for (const op of ops) applyOp(document, op)
}

test('entries / cursor：时间正序 + 当前生效标记 + 上限', () => {
  const history = new History(100)
  const document = makeDocument()
  for (let index = 1; index <= 5; index += 1) {
    pushSet(history, document, `v${index - 1}`, `v${index}`)
  }
  const entries = history.entries()
  assert.equal(entries.length, 5)
  assert.equal(history.cursor(), 5)
  assert.equal(history.getLimit(), 100)
  assert.deepEqual(entries.map((entry) => entry.step), [1, 2, 3, 4, 5])
  assert.ok(entries.every((entry) => entry.applied))
})

test('jumpTo：跳回第 2 步 ⇒ 文档状态与游标都对上（等价于连按 3 次撤销）', () => {
  const history = new History(100)
  const document = makeDocument()
  for (let index = 1; index <= 5; index += 1) {
    pushSet(history, document, `v${index - 1}`, `v${index}`)
  }
  const moved = history.jumpTo(2, document)
  assert.equal(moved, 3)
  assert.equal(history.cursor(), 2)
  assert.equal(document.terrain['0_0']?.t, 'v2')
  assert.deepEqual(
    history.entries().map((entry) => entry.applied),
    [true, true, false, false, false],
  )

  // 再跳回最后一步：等价于连按 3 次重做
  assert.equal(history.jumpTo(5, document), 3)
  assert.equal(document.terrain['0_0']?.t, 'v5')
  assert.equal(history.cursor(), 5)
})

test('jumpTo 之后发生新操作：后面的步骤被砍掉（与既有 redo 栈清空一致）', () => {
  const history = new History(100)
  const document = makeDocument()
  for (let index = 1; index <= 5; index += 1) {
    pushSet(history, document, `v${index - 1}`, `v${index}`)
  }
  history.jumpTo(2, document)
  pushSet(history, document, 'v2', 'v9')

  const entries = history.entries()
  assert.equal(entries.length, 3, '第 3 步之后的历史被砍掉')
  assert.equal(history.cursor(), 3)
  assert.deepEqual(entries.map((entry) => entry.label), ['v0 → v1', 'v1 → v2', 'v2 → v9'])
  assert.equal(document.terrain['0_0']?.t, 'v9')
})

test('上限：超出上限时最早的一条被丢弃（既有行为不变）', () => {
  const history = new History(2)
  const document = makeDocument()
  for (let index = 1; index <= 3; index += 1) {
    pushSet(history, document, `v${index - 1}`, `v${index}`)
  }
  assert.equal(history.entries().length, 2)
  assert.equal(history.getLimit(), 2)
  // 最早那条（v0→v1）已经被挤掉：跳回 0 只能退到 v1
  assert.equal(history.jumpTo(0, document), 2)
  assert.equal(document.terrain['0_0']?.t, 'v1')
})
