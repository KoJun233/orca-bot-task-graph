import type { SidebarSide, ToggleSidebarResult } from '../protocol.ts'

export const LEFT_SIDEBAR_WIDTH_GAP_THRESHOLD = 140

export interface SidebarZenViewState {
  autoCollapsedLeft?: boolean
  zenActive?: boolean
}

export interface SidebarZenDeps {
  toggleSidebar(side: SidebarSide): Promise<ToggleSidebarResult>
  getViewportWidth(): number
  getOuterWidth?: () => number
  getViewState?: () => SidebarZenViewState | null | undefined
  setViewState?: (next: SidebarZenViewState) => void
}

export interface AutoCollapseLeftResult {
  skipped: boolean
  reason?: 'in_flight' | 'already_collapsed_tab' | 'full_width_or_unknown' | 'failed'
  collapsed: boolean
}

export interface ZenToggleResult {
  skipped: boolean
  action: 'collapsed' | 'restored' | 'failed'
  side: 'left'
}

export interface SidebarZenController {
  autoCollapseLeftOnOpen(): Promise<AutoCollapseLeftResult>
  toggleZenMode(): Promise<ZenToggleResult>
  isZenActive(): boolean
  isBusy(): boolean
}

/**
 * Zero-flash left-sidebar focus controller.
 *
 * Orca's official `commands.run` only exposes `sidebar.left.toggle` and `sidebar.right.toggle`
 * (no explicit close/open verbs or sidebar state query). Speculatively toggling and reverting
 * after a delay caused visible double-flashes whenever a sidebar was already closed.
 *
 * This controller NEVER performs speculative toggle-and-revert probes and NEVER touches the
 * right sidebar automatically:
 * - Optional auto-collapse on open (off by default) issues at most ONE `sidebar.left.toggle`
 *   only when `outerWidth - innerWidth > 140` and this tab has not already auto-collapsed.
 * - Explicit `Z` focus mode toggles the left sidebar once cleanly and tracks `zenActive`
 *   (persisted via tab viewState when supported).
 */
export function createSidebarZenController(deps: SidebarZenDeps): SidebarZenController {
  const readViewState = (): SidebarZenViewState | null => {
    try {
      const raw = deps.getViewState?.()
      if (!raw || typeof raw !== 'object') return null
      return raw
    } catch {
      return null
    }
  }

  const writeViewState = (patch: SidebarZenViewState): void => {
    if (!deps.setViewState) return
    try {
      const current = readViewState() ?? {}
      deps.setViewState({ ...current, ...patch })
    } catch {
      // ignore if host does not support viewState
    }
  }

  let hasAutoCollapsedThisTab = Boolean(readViewState()?.autoCollapsedLeft)
  let zenActive = Boolean(readViewState()?.zenActive)
  let inFlight = false

  const hasOpenSidebarGap = (): boolean => {
    const inner = deps.getViewportWidth()
    const outer = deps.getOuterWidth ? deps.getOuterWidth() : 0
    if (!Number.isFinite(inner) || !Number.isFinite(outer) || inner <= 0 || outer <= 0) {
      return false
    }
    return outer > inner && outer - inner > LEFT_SIDEBAR_WIDTH_GAP_THRESHOLD
  }

  const autoCollapseLeftOnOpen = async (): Promise<AutoCollapseLeftResult> => {
    if (inFlight) {
      return { skipped: true, reason: 'in_flight', collapsed: false }
    }
    if (hasAutoCollapsedThisTab || Boolean(readViewState()?.autoCollapsedLeft)) {
      hasAutoCollapsedThisTab = true
      return { skipped: true, reason: 'already_collapsed_tab', collapsed: false }
    }
    if (!hasOpenSidebarGap()) {
      hasAutoCollapsedThisTab = true
      writeViewState({ autoCollapsedLeft: true })
      return { skipped: true, reason: 'full_width_or_unknown', collapsed: false }
    }

    inFlight = true
    try {
      const res = await deps.toggleSidebar('left')
      if (!res?.ok) {
        return { skipped: false, reason: 'failed', collapsed: false }
      }
      hasAutoCollapsedThisTab = true
      zenActive = true
      writeViewState({ autoCollapsedLeft: true, zenActive: true })
      return { skipped: false, collapsed: true }
    } catch {
      return { skipped: false, reason: 'failed', collapsed: false }
    } finally {
      inFlight = false
    }
  }

  const toggleZenMode = async (): Promise<ZenToggleResult> => {
    if (inFlight) {
      return { skipped: true, action: 'failed', side: 'left' }
    }
    inFlight = true
    try {
      const res = await deps.toggleSidebar('left')
      if (!res?.ok) {
        return { skipped: false, action: 'failed', side: 'left' }
      }
      zenActive = !zenActive
      writeViewState({ zenActive })
      return {
        skipped: false,
        action: zenActive ? 'collapsed' : 'restored',
        side: 'left'
      }
    } catch {
      return { skipped: false, action: 'failed', side: 'left' }
    } finally {
      inFlight = false
    }
  }

  return {
    autoCollapseLeftOnOpen,
    toggleZenMode,
    isZenActive: () => zenActive,
    isBusy: () => inFlight
  }
}
