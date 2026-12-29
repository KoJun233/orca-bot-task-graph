import type { QaDisplayMode, SpineWrapMode, WorkerGroupingMode } from '../protocol.ts'

export interface DisplayPrefs {
  workerGrouping: WorkerGroupingMode
  qaDisplay: QaDisplayMode
  wrapMode: SpineWrapMode
  showCrossBotLines: boolean
}

export const DISPLAY_PREFS_STORAGE_KEY = 'btg.displayPrefs.v2'

export const DEFAULT_DISPLAY_PREFS: Readonly<DisplayPrefs> = Object.freeze({
  workerGrouping: 'grouped',
  qaDisplay: 'compact',
  wrapMode: 'none',
  showCrossBotLines: true
})

export function isDefaultDisplayPrefs(prefs: DisplayPrefs): boolean {
  return (
    prefs.workerGrouping === DEFAULT_DISPLAY_PREFS.workerGrouping &&
    prefs.qaDisplay === DEFAULT_DISPLAY_PREFS.qaDisplay &&
    prefs.wrapMode === DEFAULT_DISPLAY_PREFS.wrapMode &&
    prefs.showCrossBotLines === DEFAULT_DISPLAY_PREFS.showCrossBotLines
  )
}

export function normalizeDisplayPrefs(raw: unknown): DisplayPrefs {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_DISPLAY_PREFS }
  }
  const obj = raw as Record<string, unknown>
  const workerGrouping: WorkerGroupingMode =
    obj.workerGrouping === 'flat' || obj.workerGrouping === 'grouped'
      ? obj.workerGrouping
      : DEFAULT_DISPLAY_PREFS.workerGrouping
  const qaDisplay: QaDisplayMode =
    obj.qaDisplay === 'expanded' || obj.qaDisplay === 'compact'
      ? obj.qaDisplay
      : DEFAULT_DISPLAY_PREFS.qaDisplay
  const wrapMode: SpineWrapMode =
    obj.wrapMode === 'none' || obj.wrapMode === 'viewport' || obj.wrapMode === 'decision'
      ? obj.wrapMode
      : DEFAULT_DISPLAY_PREFS.wrapMode
  const showCrossBotLines: boolean =
    typeof obj.showCrossBotLines === 'boolean'
      ? obj.showCrossBotLines
      : DEFAULT_DISPLAY_PREFS.showCrossBotLines
  return { workerGrouping, qaDisplay, wrapMode, showCrossBotLines }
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
