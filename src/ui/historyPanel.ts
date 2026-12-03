/**
 * 撤销历史面板：列出最近 N 步（label + 步骤号），点某一条就撤 / 重做到那一步。
 *
 * ## 边界
 *
 * - **只读**：面板只拿到"步骤号 / 标签 / 是否生效"三件事（`HistoryEntryView`），
 *   看不到 ops，也不会改撤销语义；跳转由调用方注入的 `onJump` 完成（内部就是若干次
 *   `undo` / `redo`）。
 * - 不做"历史不设上限"、不做"跨文件撤销"——上限与作用域都还是 `History` 那一份。
 * - 不认识 vault / 编辑器：`getState` 与 `onJump` 都由调用方注入，
 *   所以冒烟里可以注入替身，不必真的打开 DOM 模态框。
 */

import { Modal, type App } from 'obsidian'
import type { HistoryEntryView } from '../editor/history.ts'

export interface HistoryPanelState {
  entries: HistoryEntryView[]
  /** 已经生效的步数（0 = 全部撤销） */
  cursor: number
  total: number
  /** 历史上限（面板顶部写"上限 N"的来源） */
  limit: number
}

export interface HistoryPanelOptions {
  /** 每次重绘前重新读一次（跳转后列表的"已生效"标记要跟着变） */
  getState: () => HistoryPanelState
  /** 跳到"第 step 步完成之后" */
  onJump: (step: number) => void
}

/** 历史面板工厂：可注入替身，便于自动化测试（与 `ReportModalFactory` 同一手法） */
export type HistoryPanelFactory = (app: App, options: HistoryPanelOptions) => { open(): void }

export class HistoryPanelModal extends Modal {
  private readonly options: HistoryPanelOptions
  private listEl: HTMLElement | null = null
  private metaEl: HTMLElement | null = null

  constructor(app: App, options: HistoryPanelOptions) {
    super(app)
    this.options = options
  }

  override onOpen(): void {
    const { contentEl } = this
    contentEl.addClass('fc-history-panel')
    contentEl.createEl('h3', { cls: 'fc-history-title', text: '撤销历史' })
    this.metaEl = contentEl.createEl('div', { cls: 'fc-history-meta' })
    this.listEl = contentEl.createEl('div', { cls: 'fc-history-list' })
    contentEl.createEl('div', {
      cls: 'fc-history-hint',
      text: '点某一步 = 撤销 / 重做到那一步完成后的状态；再产生新操作会清掉它之后的可重做步骤。',
    })
    const footer = contentEl.createEl('div', { cls: 'fc-history-footer' })
    const close = footer.createEl('button', { cls: 'mod-cta', text: '关闭' })
    close.addEventListener('click', () => this.close())
    this.render()
  }

  /** 重绘列表（跳转后调用；只重建列表容器内部，标题与提示不重建） */
  private render(): void {
    if (!this.listEl || !this.metaEl) return
    const state = this.options.getState()
    this.metaEl.setText(
      state.total === 0
        ? `共 0 步（上限 ${state.limit}）`
        : `共 ${state.total} 步，当前在第 ${state.cursor} 步（上限 ${state.limit}）`,
    )
    this.listEl.empty()
    if (state.total === 0) {
      this.listEl.createEl('div', { cls: 'fc-history-empty', text: '还没有可撤销的操作。' })
      return
    }
    for (const entry of state.entries) {
      const row = this.listEl.createEl('button', { cls: 'fc-history-row' })
      if (entry.applied) row.addClass('is-applied')
      row.createEl('span', { cls: 'fc-history-step', text: `第 ${entry.step} 步` })
      row.createEl('span', { cls: 'fc-history-label', text: entry.label })
      row.addEventListener('click', () => {
        this.options.onJump(entry.step)
        this.render()
      })
    }
  }
}
