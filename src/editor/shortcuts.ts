import type { FitBox, UnifiedCanvasGraph, UnifiedTaskNode } from '../layout.ts'

export type CanvasShortcutAction =
  | 'focus_search'
  | 'next_attention'
  | 'fit_all'
  | 'toggle_zen'
  | 'escape'

export interface ShortcutKeyLike {
  key: string
  ctrlKey?: boolean
  metaKey?: boolean
  altKey?: boolean
  target?: unknown
}

export function isEditableTarget(target: unknown): boolean {
  if (!target || typeof target !== 'object') return false
  const el = target as {
    tagName?: string
    isContentEditable?: boolean
    getAttribute?: (name: string) => string | null
  }
  const tag = typeof el.tagName === 'string' ? el.tagName.toUpperCase() : ''
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
    return true
  }
  if (el.isContentEditable) return true
  if (typeof el.getAttribute === 'function') {
    const ce = el.getAttribute('contenteditable')
    if (ce !== null && ce !== 'false') return true
  }
  return false
}

/**
 * Classifies single-key canvas navigation shortcuts while strictly respecting text inputs
 * and system modifier combos (Cmd/Ctrl/Alt).
 */
export function classifyCanvasShortcut(ev: ShortcutKeyLike): CanvasShortcutAction | null {
  if (ev.key === 'Escape') {
    return 'escape'
  }
  if (ev.ctrlKey || ev.metaKey || ev.altKey) {
    return null
  }
  if (isEditableTarget(ev.target)) {
    return null
  }
  if (ev.key === '/') {
    return 'focus_search'
  }
  if (ev.key === 'n' || ev.key === 'N') {
    return 'next_attention'
  }
  if (ev.key === 'f' || ev.key === 'F' || ev.key === '0') {
    return 'fit_all'
  }
  if (ev.key === 'z' || ev.key === 'Z') {
    return 'toggle_zen'
  }
  return null
}

export interface NextAttentionPick {
  kind: 'needs_you' | 'working'
  task: UnifiedTaskNode
  index: number
  total: number
}

/**
 * Cycles through visible `needs_you` tasks first; when none exist, falls back to cycling
 * visible `working` tasks. Returns null when neither exists in the current view.
 */
export function pickNextAttentionTask(
  graph: Pick<UnifiedCanvasGraph, 'tasks'> | null,
  currentTaskId: string | null
): NextAttentionPick | null {
  if (!graph || graph.tasks.length === 0) return null

  const immediateNeedsYou = graph.tasks.filter((t) => t.status === 'needs_you' && !t.isSnoozed)
  if (immediateNeedsYou.length > 0) {
    const curIdx = currentTaskId
      ? immediateNeedsYou.findIndex((t) => t.taskId === currentTaskId)
      : -1
    const nextIdx = (curIdx + 1) % immediateNeedsYou.length
    return {
      kind: 'needs_you',
      task: immediateNeedsYou[nextIdx],
      index: nextIdx + 1,
      total: immediateNeedsYou.length
    }
  }

  const working = graph.tasks.filter((t) => t.status === 'working')
  if (working.length > 0) {
    const curIdx = currentTaskId ? working.findIndex((t) => t.taskId === currentTaskId) : -1
    const nextIdx = (curIdx + 1) % working.length
    return {
      kind: 'working',
      task: working[nextIdx],
      index: nextIdx + 1,
      total: working.length
    }
  }

  const snoozedNeedsYou = graph.tasks.filter((t) => t.status === 'needs_you' && t.isSnoozed)
  if (snoozedNeedsYou.length > 0) {
    const curIdx = currentTaskId
      ? snoozedNeedsYou.findIndex((t) => t.taskId === currentTaskId)
      : -1
    const nextIdx = (curIdx + 1) % snoozedNeedsYou.length
    return {
      kind: 'needs_you',
      task: snoozedNeedsYou[nextIdx],
      index: nextIdx + 1,
      total: snoozedNeedsYou.length
    }
  }

  return null
}

export type EscapeAction =
  | 'close_filter_popover'
  | 'close_display_popover'
  | 'close_qa_popover'
  | 'close_cross_popover'
  | 'dismiss_tooltip'
  | 'blur_editable'
  | 'close_drawer'
  | 'none'

export interface EscapeContext {
  filterPopoverOpen?: boolean
  displayPopoverOpen?: boolean
  qaPopoverOpen?: boolean
  crossPopoverOpen?: boolean
  tooltipPinned?: boolean
  activeEditableTarget?: boolean
  drawerOpen?: boolean
}

/**
 * Deterministic Esc key priority:
 * 1. Inner floating popovers / pinned tooltips close first
 * 2. Focused editable inputs (search input, inline quick-decision textarea) blur before closing drawer
 * 3. Open right detail drawer closes cleanly when no inner layer or input is active
 */
export function resolveEscapeAction(ctx: EscapeContext): EscapeAction {
  if (ctx.filterPopoverOpen) return 'close_filter_popover'
  if (ctx.displayPopoverOpen) return 'close_display_popover'
  if (ctx.qaPopoverOpen) return 'close_qa_popover'
  if (ctx.crossPopoverOpen) return 'close_cross_popover'
  if (ctx.tooltipPinned) return 'dismiss_tooltip'
  if (ctx.activeEditableTarget) return 'blur_editable'
  if (ctx.drawerOpen) return 'close_drawer'
  return 'none'
}

/**
 * Computes camera transform (scale, tx, ty) to smoothly fly and center a target box
 * inside the visible canvas viewport (accounting for an open right drawer).
 */
export function computeCenterFlyCamera(
  box: FitBox,
  viewportWidth: number,
  viewportHeight: number,
  currentScale: number,
  options?: { drawerInset?: number; minScale?: number; maxScale?: number }
): { scale: number; tx: number; ty: number } {
  const drawerInset = options?.drawerInset ?? 0
  const visibleW = Math.max(240, viewportWidth - drawerInset)
  const visibleH = Math.max(180, viewportHeight)
  const minScale = options?.minScale ?? 0.86
  const maxScale = options?.maxScale ?? 1.08

  // Gently zoom into readable range if user is zoomed far out, while fitting wide boxes cleanly
  const fitScale = Math.min((visibleW - 88) / Math.max(160, box.width), (visibleH - 96) / Math.max(96, box.height))
  const desiredScale = Math.max(minScale, Math.min(maxScale, currentScale))
  const targetScale = Math.max(0.56, Math.min(desiredScale, fitScale))

  const boxCenterX = box.x + box.width / 2
  const boxCenterY = box.y + box.height / 2
  return {
    scale: targetScale,
    tx: visibleW / 2 - boxCenterX * targetScale,
    ty: visibleH / 2 - boxCenterY * targetScale
  }
}
