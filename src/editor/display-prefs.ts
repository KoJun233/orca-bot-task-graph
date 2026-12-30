export interface DisplayPrefs {
  showCrossBotLines: boolean
  autoCollapseSidebars: boolean
}

export const DISPLAY_PREFS_STORAGE_KEY = 'btg.displayPrefs.v2'
export const PREF_AUTO_COLLAPSE_SIDEBARS_STORAGE_KEY = 'pref.autoCollapseSidebars'

export const DEFAULT_DISPLAY_PREFS: Readonly<DisplayPrefs> = Object.freeze({
  showCrossBotLines: true,
  autoCollapseSidebars: true
})

export function isDefaultDisplayPrefs(prefs: DisplayPrefs): boolean {
  return (
    prefs.showCrossBotLines === DEFAULT_DISPLAY_PREFS.showCrossBotLines &&
    prefs.autoCollapseSidebars === DEFAULT_DISPLAY_PREFS.autoCollapseSidebars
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
  const autoCollapseSidebars: boolean =
    typeof obj.autoCollapseSidebars === 'boolean'
      ? obj.autoCollapseSidebars
      : DEFAULT_DISPLAY_PREFS.autoCollapseSidebars
  return { showCrossBotLines, autoCollapseSidebars }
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
