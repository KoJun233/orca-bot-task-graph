export interface DisplayPrefs {
  showCrossBotLines: boolean
  hideIdleBots: boolean
  autoCollapseLeftSidebar: boolean
  showInlineGlossaryHints: boolean
  showBottomLegend: boolean
}

export const DISPLAY_PREFS_STORAGE_KEY = 'btg.displayPrefs.v2'
export const PREF_AUTO_COLLAPSE_LEFT_SIDEBAR_STORAGE_KEY = 'pref.autoCollapseLeftSidebar'

export const DEFAULT_DISPLAY_PREFS: Readonly<DisplayPrefs> = Object.freeze({
  showCrossBotLines: true,
  hideIdleBots: false,
  autoCollapseLeftSidebar: false,
  showInlineGlossaryHints: false,
  showBottomLegend: false
})

export function isDefaultDisplayPrefs(prefs: DisplayPrefs): boolean {
  return (
    prefs.showCrossBotLines === DEFAULT_DISPLAY_PREFS.showCrossBotLines &&
    prefs.hideIdleBots === DEFAULT_DISPLAY_PREFS.hideIdleBots &&
    prefs.autoCollapseLeftSidebar === DEFAULT_DISPLAY_PREFS.autoCollapseLeftSidebar &&
    prefs.showInlineGlossaryHints === DEFAULT_DISPLAY_PREFS.showInlineGlossaryHints &&
    prefs.showBottomLegend === DEFAULT_DISPLAY_PREFS.showBottomLegend
  )
}

export function normalizeDisplayPrefs(raw: unknown): DisplayPrefs {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_DISPLAY_PREFS }
  }
  const obj = raw as Record<string, unknown>
  const showCrossBotLines: boolean =
    typeof obj.showCrossBotLines === 'boolean'
      ? obj.showCrossBotLines
      : DEFAULT_DISPLAY_PREFS.showCrossBotLines
  const hideIdleBots: boolean =
    typeof obj.hideIdleBots === 'boolean'
      ? obj.hideIdleBots
      : DEFAULT_DISPLAY_PREFS.hideIdleBots
  // Intentionally ignore legacy v1.2.0 `autoCollapseSidebars` so upgrading users start with
  // zero-flash default `false` until they explicitly opt into `autoCollapseLeftSidebar`.
  const autoCollapseLeftSidebar: boolean =
    typeof obj.autoCollapseLeftSidebar === 'boolean'
      ? obj.autoCollapseLeftSidebar
      : DEFAULT_DISPLAY_PREFS.autoCollapseLeftSidebar
  const showInlineGlossaryHints: boolean =
    typeof obj.showInlineGlossaryHints === 'boolean'
      ? obj.showInlineGlossaryHints
      : DEFAULT_DISPLAY_PREFS.showInlineGlossaryHints
  const showBottomLegend: boolean =
    typeof obj.showBottomLegend === 'boolean'
      ? obj.showBottomLegend
      : DEFAULT_DISPLAY_PREFS.showBottomLegend
  return {
    showCrossBotLines,
    hideIdleBots,
    autoCollapseLeftSidebar,
    showInlineGlossaryHints,
    showBottomLegend
  }
}

export function loadDisplayPrefs(
  storage?: Pick<Storage, 'getItem'> | null
): DisplayPrefs {
  try {
    const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : null)
    if (!store) return { ...DEFAULT_DISPLAY_PREFS }
    const raw = store.getItem(DISPLAY_PREFS_STORAGE_KEY)
    if (!raw) return { ...DEFAULT_DISPLAY_PREFS }
    return normalizeDisplayPrefs(JSON.parse(raw))
  } catch {
    return { ...DEFAULT_DISPLAY_PREFS }
  }
}

export function saveDisplayPrefs(
  prefs: DisplayPrefs,
  storage?: Pick<Storage, 'setItem'> | null
): void {
  try {
    const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : null)
    if (!store) return
    store.setItem(DISPLAY_PREFS_STORAGE_KEY, JSON.stringify(normalizeDisplayPrefs(prefs)))
  } catch {
    // ignore storage write errors in restricted webviews
  }
}
