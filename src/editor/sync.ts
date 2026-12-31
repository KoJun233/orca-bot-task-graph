import type {
  BotGraphDocument,
  CanvasViewMode,
  FilterFeatureKey,
  FilterStatusKey,
  TimeRange
} from '../protocol.ts'

export const DEFAULT_BOTGRAPH_DOC: BotGraphDocument = {
  kind: 'bot-task-graph',
  version: 1,
  mode: 'live'
}

const VALID_TIME_RANGES = new Set<string>(['active_24h', 'active', 'today', '7d', '30d', 'all'])
const VALID_FILTER_STATUSES = new Set<string>(['working', 'needs_you', 'snoozed', 'waiting', 'done'])
const VALID_FILTER_FEATURES = new Set<string>(['has_mr', 'has_cross_bot', 'has_qa'])

function normalizeTimeRange(raw: unknown): TimeRange | undefined {
  return typeof raw === 'string' && VALID_TIME_RANGES.has(raw) ? (raw as TimeRange) : undefined
}

function normalizeViewMode(raw: unknown): CanvasViewMode | undefined {
  if (raw === 'task' || raw === 'topology') return raw
  // Legacy v0.2.0 files saved with "overview" map cleanly to the global 2D topology view
  if (raw === 'overview') return 'topology'
  return undefined
}

function normalizeStringArray(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const out = raw.filter((v): v is string => typeof v === 'string' && v.length > 0)
  return out
}

export function decodeBotGraphDoc(rawText: string): BotGraphDocument {
  const trimmed = rawText.trim()
  if (!trimmed) return { ...DEFAULT_BOTGRAPH_DOC }
  try {
    const parsed = JSON.parse(trimmed) as Partial<BotGraphDocument> & { view?: unknown }
    if (parsed && typeof parsed === 'object') {
      return {
        kind: 'bot-task-graph',
        version: typeof parsed.version === 'number' ? parsed.version : 1,
        mode: parsed.mode === 'snapshot' ? 'snapshot' : 'live',
        view: normalizeViewMode(parsed.view),
        range: normalizeTimeRange(parsed.range),
        themeOverride:
          parsed.themeOverride === 'dark' || parsed.themeOverride === 'light'
            ? parsed.themeOverride
            : undefined,
        activeTaskId: parsed.activeTaskId,
        expandedTaskIds: normalizeStringArray(parsed.expandedTaskIds),
        collapsedBotIds: normalizeStringArray(parsed.collapsedBotIds),
        focusNodeId: parsed.focusNodeId,
        focusBotId: parsed.focusBotId,
        selectedNodeId: parsed.selectedNodeId,
        sidebarCollapsed: typeof parsed.sidebarCollapsed === 'boolean' ? parsed.sidebarCollapsed : undefined,
        searchQuery: typeof parsed.searchQuery === 'string' ? parsed.searchQuery : undefined,
        fitMode: parsed.fitMode === 'focus' || parsed.fitMode === 'all' ? parsed.fitMode : undefined,
        pinnedTooltipTerm: typeof parsed.pinnedTooltipTerm === 'string' ? parsed.pinnedTooltipTerm : undefined,
        previewQaNodeId: typeof parsed.previewQaNodeId === 'string' ? parsed.previewQaNodeId : undefined,
        workerGrouping:
          parsed.workerGrouping === 'grouped' || parsed.workerGrouping === 'flat'
            ? parsed.workerGrouping
            : undefined,
        wrapMode:
          parsed.wrapMode === 'none' ||
          parsed.wrapMode === 'decision' ||
          parsed.wrapMode === 'viewport'
            ? parsed.wrapMode
            : undefined,
        qaDisplay:
          parsed.qaDisplay === 'compact' || parsed.qaDisplay === 'expanded'
            ? parsed.qaDisplay
            : undefined,
        showCrossBotLines:
          typeof parsed.showCrossBotLines === 'boolean' ? parsed.showCrossBotLines : undefined,
        showDisplaySettings:
          typeof parsed.showDisplaySettings === 'boolean' ? parsed.showDisplaySettings : undefined,
        showBottomLegend:
          typeof parsed.showBottomLegend === 'boolean' ? parsed.showBottomLegend : undefined,
        showInlineGlossaryHints:
          typeof parsed.showInlineGlossaryHints === 'boolean'
            ? parsed.showInlineGlossaryHints
            : undefined,
        showFilterPopover:
          typeof parsed.showFilterPopover === 'boolean' ? parsed.showFilterPopover : undefined,
        filterStatuses: Array.isArray(parsed.filterStatuses)
          ? parsed.filterStatuses.filter(
              (v): v is FilterStatusKey =>
                typeof v === 'string' && VALID_FILTER_STATUSES.has(v)
            )
          : undefined,
        filterBotIds: normalizeStringArray(parsed.filterBotIds),
        filterFeatures: Array.isArray(parsed.filterFeatures)
          ? parsed.filterFeatures.filter(
              (v): v is FilterFeatureKey =>
                typeof v === 'string' && VALID_FILTER_FEATURES.has(v)
            )
          : undefined,
        hideIdleBots:
          typeof parsed.hideIdleBots === 'boolean' ? parsed.hideIdleBots : undefined,
        drawerWidth:
          typeof parsed.drawerWidth === 'number' && Number.isFinite(parsed.drawerWidth)
            ? parsed.drawerWidth
            : undefined,
        minimapCollapsed:
          typeof parsed.minimapCollapsed === 'boolean' ? parsed.minimapCollapsed : undefined,
        drawerStepFilter:
          parsed.drawerStepFilter === 'all' ||
          parsed.drawerStepFilter === 'qa' ||
          parsed.drawerStepFilter === 'events'
            ? parsed.drawerStepFilter
            : undefined,
        drawerExpandedStepId:
          typeof parsed.drawerExpandedStepId === 'string'
            ? parsed.drawerExpandedStepId
            : undefined,
        drawerTechOpen:
          typeof parsed.drawerTechOpen === 'boolean' ? parsed.drawerTechOpen : undefined,
        snapshot: parsed.snapshot
      }
    }
  } catch {
    // fallback to live default if anchor file is empty or malformed
  }
  return { ...DEFAULT_BOTGRAPH_DOC }
}

export function encodeBotGraphDoc(doc: BotGraphDocument): string {
  return `${JSON.stringify(doc, null, 2)}\n`
}

export function mergeBotGraphDoc(
  base: BotGraphDocument,
  outside: BotGraphDocument,
  mine: BotGraphDocument
): BotGraphDocument {
  if (JSON.stringify(mine) === JSON.stringify(base)) return outside
  if (JSON.stringify(outside) === JSON.stringify(base)) return mine
  return {
    ...outside,
    view: mine.view ?? outside.view,
    range: mine.range ?? outside.range,
    activeTaskId: mine.activeTaskId ?? outside.activeTaskId,
    focusBotId: mine.focusBotId ?? outside.focusBotId,
    focusNodeId: mine.focusNodeId ?? outside.focusNodeId,
    sidebarCollapsed: mine.sidebarCollapsed ?? outside.sidebarCollapsed
  }
}

export function startDocumentSession() {
  const documentApi = orca.document
  if (!documentApi) {
    throw new Error('bot-task-graph canvas must run inside a custom editor frame')
  }
  return documentApi.session<BotGraphDocument>({
    decode: (content) =>
      content.kind === 'text' ? decodeBotGraphDoc(content.text) : { ...DEFAULT_BOTGRAPH_DOC },
    encode: (doc) => ({ kind: 'text', text: encodeBotGraphDoc(doc) }),
    merge: mergeBotGraphDoc
  })
}
