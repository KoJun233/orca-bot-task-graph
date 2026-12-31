import type {
  FilterFeatureKey,
  FilterStatusKey,
  GraphFilterState,
  TimeRange
} from '../protocol.ts'

export const FILTER_STATE_STORAGE_KEY = 'btg.filterState.v1'

export const FILTER_STATUS_KEYS: readonly FilterStatusKey[] = [
  'working',
  'needs_you',
  'snoozed',
  'waiting',
  'done'
]

export const FILTER_FEATURE_KEYS: readonly FilterFeatureKey[] = [
  'has_mr',
  'has_cross_bot',
  'has_qa'
]

export const DEFAULT_FILTER_STATE: Readonly<GraphFilterState> = Object.freeze({
  statuses: [],
  botIds: [],
  features: [],
  hideIdleBots: false
})

const VALID_STATUS_SET = new Set<string>(FILTER_STATUS_KEYS)
const VALID_FEATURE_SET = new Set<string>(FILTER_FEATURE_KEYS)

function dedupeStrings(arr: unknown): string[] {
  if (!Array.isArray(arr)) return []
  const seen = new Set<string>()
  const out: string[] = []
  for (const item of arr) {
    if (typeof item === 'string' && item.length > 0 && !seen.has(item)) {
      seen.add(item)
      out.push(item)
    }
  }
  return out
}

export function createDefaultFilterState(): GraphFilterState {
  return {
    statuses: [],
    botIds: [],
    features: [],
    hideIdleBots: false
  }
}

export function normalizeFilterState(raw: unknown): GraphFilterState {
  if (!raw || typeof raw !== 'object') {
    return createDefaultFilterState()
  }
  const obj = raw as Record<string, unknown>
  const statuses = dedupeStrings(obj.statuses).filter((s): s is FilterStatusKey =>
    VALID_STATUS_SET.has(s)
  )
  const botIds = dedupeStrings(obj.botIds)
  const features = dedupeStrings(obj.features).filter((f): f is FilterFeatureKey =>
    VALID_FEATURE_SET.has(f)
  )
  const hideIdleBots = typeof obj.hideIdleBots === 'boolean' ? obj.hideIdleBots : false
  return { statuses, botIds, features, hideIdleBots }
}

export function countActiveFilters(state: GraphFilterState): number {
  return (
    state.statuses.length +
    state.botIds.length +
    state.features.length +
    (state.hideIdleBots ? 1 : 0)
  )
}

export function isDefaultFilterState(state: GraphFilterState): boolean {
  return countActiveFilters(state) === 0
}

export function hasAnyActiveCriteria(
  state: GraphFilterState,
  searchQuery: string,
  range: TimeRange
): boolean {
  return (
    countActiveFilters(state) > 0 ||
    searchQuery.trim().length > 0 ||
    range !== 'active_24h'
  )
}

export function pruneFilterBotIds(
  state: GraphFilterState,
  validBotIds: ReadonlySet<string>
): GraphFilterState {
  if (state.botIds.length === 0) return state
  const kept = state.botIds.filter((id) => validBotIds.has(id))
  if (kept.length === state.botIds.length) return state
  return { ...state, botIds: kept }
}

export function loadFilterState(
  storage?: Pick<Storage, 'getItem'> | null
): GraphFilterState {
  try {
    const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : null)
    if (!store) return createDefaultFilterState()
    const raw = store.getItem(FILTER_STATE_STORAGE_KEY)
    if (!raw) return createDefaultFilterState()
    return normalizeFilterState(JSON.parse(raw))
  } catch {
    return createDefaultFilterState()
  }
}

export function saveFilterState(
  state: GraphFilterState,
  storage?: Pick<Storage, 'setItem'> | null
): void {
  try {
    const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : null)
    if (!store) return
    store.setItem(FILTER_STATE_STORAGE_KEY, JSON.stringify(normalizeFilterState(state)))
  } catch {
    // ignore storage write errors in restricted webviews
  }
}
