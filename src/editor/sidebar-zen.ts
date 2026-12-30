import type { SidebarSide, ToggleSidebarResult } from '../protocol.ts'

export const SIDEBAR_WIDTH_DELTA_THRESHOLD = 36
export const SIDEBAR_SETTLE_DELAY_MS = 150

export type SidebarSideOutcome = 'collapsed' | 'reverted' | 'unchanged' | 'failed'
export type SidebarRestoreOutcome = 'restored' | 'reverted' | 'unchanged' | 'failed'

export interface SidebarZenDeps {
  toggleSidebar(side: SidebarSide): Promise<ToggleSidebarResult>
  getViewportWidth(): number
  getOuterWidth?: () => number
  waitForLayoutStable?: () => Promise<void>
}

export interface AutoCollapseResult {
  skipped: boolean
  collapsedSides: SidebarSide[]
  revertedSides: SidebarSide[]
  unchangedSides: SidebarSide[]
  failedSides: SidebarSide[]
}

export interface ZenToggleResult {
  skipped: boolean
  action: 'collapsed' | 'restored' | 'unchanged'
  affectedSides: SidebarSide[]
  revertedSides: SidebarSide[]
}

export interface SidebarZenController {
  autoCollapseBoth(): Promise<AutoCollapseResult>
  toggleZenMode(): Promise<ZenToggleResult>
  getCollapsedSides(): SidebarSide[]
  isZenActive(): boolean
  isBusy(): boolean
}

function defaultWaitForLayoutStable(): Promise<void> {
  return new Promise((resolvePromise) => {
    setTimeout(() => {
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => resolvePromise())
      } else {
        resolvePromise()
      }
    }, SIDEBAR_SETTLE_DELAY_MS)
  })
}

/**
 * Idempotent sidebar collapse & Zen focus controller.
 *
 * Orca's official `commands.run` only exposes `sidebar.left.toggle` and `sidebar.right.toggle`
 * (no explicit close/open verbs). This controller verifies `window.innerWidth` before and after
 * each toggle so a sidebar that was already closed and got inadvertently opened is immediately
 * reverted back to closed, guaranteeing idempotent collapse and restore.
 */
export function createSidebarZenController(deps: SidebarZenDeps): SidebarZenController {
  const waitStable = deps.waitForLayoutStable ?? defaultWaitForLayoutStable
  const collapsedByUs = new Set<SidebarSide>()
  let assumedBothClosed = false
  let inFlight = false

  const isNearFullWindowWidth = (): boolean => {
    const inner = deps.getViewportWidth()
    const outer = deps.getOuterWidth ? deps.getOuterWidth() : 0
    if (inner <= 0 || outer <= 0) return false
    return inner >= outer - 96
  }

  const collapseSideIdempotently = async (side: SidebarSide): Promise<SidebarSideOutcome> => {
    const wBefore = deps.getViewportWidth()
    let firstRes: ToggleSidebarResult
    try {
      firstRes = await deps.toggleSidebar(side)
    } catch {
      return 'failed'
    }
    if (!firstRes?.ok) return 'failed'

    await waitStable()
    const wAfter = deps.getViewportWidth()

    if (wAfter > wBefore + SIDEBAR_WIDTH_DELTA_THRESHOLD) {
      // Viewport grew noticeably -> sidebar was open and is now collapsed
      return 'collapsed'
    }
    if (wAfter < wBefore - SIDEBAR_WIDTH_DELTA_THRESHOLD) {
      // Viewport shrank -> sidebar was ALREADY closed and just got mistakenly opened -> revert!
      try {
        await deps.toggleSidebar(side)
        await waitStable()
      } catch {
        // best-effort revert
      }
      return 'reverted'
    }
    return 'unchanged'
  }

  const restoreSideIdempotently = async (side: SidebarSide): Promise<SidebarRestoreOutcome> => {
    const wBefore = deps.getViewportWidth()
    let firstRes: ToggleSidebarResult
    try {
      firstRes = await deps.toggleSidebar(side)
    } catch {
      return 'failed'
    }
    if (!firstRes?.ok) return 'failed'

    await waitStable()
    const wAfter = deps.getViewportWidth()

    if (wAfter < wBefore - SIDEBAR_WIDTH_DELTA_THRESHOLD) {
      // Viewport shrank noticeably -> sidebar was closed and is now restored/open
      return 'restored'
    }
    if (wAfter > wBefore + SIDEBAR_WIDTH_DELTA_THRESHOLD) {
      // Viewport grew -> sidebar was ALREADY open and just got mistakenly closed -> revert!
      try {
        await deps.toggleSidebar(side)
        await waitStable()
      } catch {
        // best-effort revert
      }
      return 'reverted'
    }
    return 'unchanged'
  }

  const autoCollapseBoth = async (): Promise<AutoCollapseResult> => {
    if (inFlight) {
      return {
        skipped: true,
        collapsedSides: [],
        revertedSides: [],
        unchangedSides: [],
        failedSides: []
      }
    }
    inFlight = true
    const collapsedSides: SidebarSide[] = []
    const revertedSides: SidebarSide[] = []
    const unchangedSides: SidebarSide[] = []
    const failedSides: SidebarSide[] = []

    try {
      for (const side of ['left', 'right'] as const) {
        const outcome = await collapseSideIdempotently(side)
        if (outcome === 'collapsed') {
          collapsedSides.push(side)
          collapsedByUs.add(side)
        } else if (outcome === 'reverted') {
          revertedSides.push(side)
        } else if (outcome === 'unchanged') {
          unchangedSides.push(side)
        } else {
          failedSides.push(side)
        }
      }
      if (collapsedSides.length > 0 || revertedSides.length > 0) {
        assumedBothClosed = true
      }
      return {
        skipped: false,
        collapsedSides,
        revertedSides,
        unchangedSides,
        failedSides
      }
    } finally {
      inFlight = false
    }
  }

  const toggleZenMode = async (): Promise<ZenToggleResult> => {
    if (inFlight) {
      return {
        skipped: true,
        action: 'unchanged',
        affectedSides: [],
        revertedSides: []
      }
    }

    const shouldRestore =
      collapsedByUs.size > 0 || assumedBothClosed || isNearFullWindowWidth()

    if (!shouldRestore) {
      const res = await autoCollapseBoth()
      if (res.collapsedSides.length > 0) {
        return {
          skipped: false,
          action: 'collapsed',
          affectedSides: res.collapsedSides,
          revertedSides: res.revertedSides
        }
      }
      return {
        skipped: false,
        action: 'unchanged',
        affectedSides: [],
        revertedSides: res.revertedSides
      }
    }

    inFlight = true
    const restoredSides: SidebarSide[] = []
    const revertedSides: SidebarSide[] = []
    try {
      const targets: SidebarSide[] =
        collapsedByUs.size > 0 ? [...collapsedByUs] : ['left', 'right']
      for (const side of targets) {
        const outcome = await restoreSideIdempotently(side)
        if (outcome === 'restored') {
          restoredSides.push(side)
          collapsedByUs.delete(side)
        } else if (outcome === 'reverted') {
          revertedSides.push(side)
          collapsedByUs.delete(side)
        }
      }
      assumedBothClosed = false
      if (restoredSides.length > 0) {
        return {
          skipped: false,
          action: 'restored',
          affectedSides: restoredSides,
          revertedSides
        }
      }
    } finally {
      inFlight = false
    }

    // Fallback: if restoring saw both sides already open (all reverted), user wanted Zen collapse!
    if (revertedSides.length > 0) {
      const collapseRes = await autoCollapseBoth()
      if (collapseRes.collapsedSides.length > 0) {
        return {
          skipped: false,
          action: 'collapsed',
          affectedSides: collapseRes.collapsedSides,
          revertedSides: collapseRes.revertedSides
        }
      }
    }

    return {
      skipped: false,
      action: 'unchanged',
      affectedSides: [],
      revertedSides
    }
  }

  return {
    autoCollapseBoth,
    toggleZenMode,
    getCollapsedSides: () => [...collapsedByUs],
    isZenActive: () => collapsedByUs.size > 0 || assumedBothClosed,
    isBusy: () => inFlight
  }
}
