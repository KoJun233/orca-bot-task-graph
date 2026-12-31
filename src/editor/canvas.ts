import type {
  BotGraphDocument,
  CrossBotRelationKind,
  FilterFeatureKey,
  FilterStatusKey,
  FocusIntent,
  GraphEdge,
  GraphFilterState,
  GraphNode,
  GraphSnapshot,
  LanguagePref,
  NodeDetailResult,
  PendingDecision,
  ResolvedLocale,
  SidebarSide,
  TaskGraph,
  TimeRange,
  WorkerCollabMode,
  WorkerContainerItem,
  WorkerRole,
  WorkerSessionSummary,
  WorkerStepTransition
} from '../protocol.ts'
import { getWorkerVisualSlot } from '../worker-collab.ts'
import {
  computeFilterOptionCounts,
  computeUnifiedFocusViewport,
  L2_TRUNK_OFFSET_X,
  layoutUnifiedCanvas,
  pickDefaultTaskId,
  pickPriorityTaskFromList,
  shouldShowEdgeLabel,
  type FitBox,
  type UnifiedBotNode,
  type UnifiedCanvasGraph,
  type UnifiedEdge,
  type UnifiedTaskNode
} from '../layout.ts'
import {
  botInitials,
  crossRelationLabel,
  edgeKindLabel,
  escapeHtml,
  formatClockTime,
  formatDuration,
  formatRelativeTime,
  formatSnoozeBadgeLabel,
  formatSnoozeCountdown,
  formatSnoozeHoverTitle,
  formatSnoozeUntilFull,
  isHttpUrl,
  localizeActorLabel,
  localizeEdgeLabel,
  localizeTimelineSummary,
  nodeKindLabel,
  statusLabel,
  validateExternalHttpUrl
} from '../shared/format.ts'
import {
  crossRelationToGlossaryTerm,
  edgeKindToGlossaryTerm,
  nodeToGlossaryTerm
} from '../shared/glossary.ts'
import {
  formatDecisionSuccessMessage,
  formatEmptyQueryTitle,
  formatFilterHitSummary,
  formatIdleDividerLabel,
  formatSingleSessionCountLabel,
  formatTopbarStats,
  formatTruncatedBanner,
  formatWorkerFoldPillLabel,
  formatWorkerParticipationSummary,
  LOCAL_LANGUAGE_STORAGE_KEY,
  normalizeLanguagePref,
  pluralEn,
  PREF_LANGUAGE_STORAGE_KEY,
  resolveLocale,
  t
} from '../shared/i18n.ts'
import { startDocumentSession } from './sync.ts'
import {
  DEFAULT_DISPLAY_PREFS,
  isDefaultDisplayPrefs,
  loadDisplayPrefs,
  PREF_AUTO_COLLAPSE_LEFT_SIDEBAR_STORAGE_KEY,
  saveDisplayPrefs,
  type DisplayPrefs
} from './display-prefs.ts'
import { createSidebarZenController, type SidebarZenViewState } from './sidebar-zen.ts'
import {
  buildExportFilename,
  buildReviewMarkdown,
  renderGraphToPngArrayBuffer
} from './export.ts'
import {
  countActiveFilters,
  createDefaultFilterState,
  FILTER_FEATURE_KEYS,
  FILTER_STATUS_KEYS,
  hasAnyActiveCriteria,
  loadFilterState,
  normalizeFilterState,
  pruneFilterBotIds,
  saveFilterState
} from './filter-state.ts'
import {
  computeMinimapGeometry,
  minimapPointToCamera,
  renderMinimapSvg,
  type MinimapGeometry
} from './minimap.ts'
import { createQaPopoverController, formatQaCompactLabel } from './qa-popover.ts'
import {
  classifyCanvasShortcut,
  computeCenterFlyCamera,
  pickNextAttentionTask
} from './shortcuts.ts'
import {
  createTooltipController,
  renderHelpDot,
  renderHtmlEdgePill,
  renderLegendBarHtml,
  resolveTooltipClickTrigger
} from './tooltip-ui.ts'
import { computeWheelCameraAction, isScrollableOverlayTarget } from './wheel-nav.ts'
import {
  renderNodeIcon,
  renderSemanticSvg,
  renderStatusIcon,
  renderWorkerRoleIcon
} from './icons.ts'

// ==================== DOM References ====================
const brandTitleEl = document.getElementById('brand-title') as HTMLElement
const statsPillEl = document.getElementById('stats-pill') as HTMLElement
const topbarStatsTextEl = document.getElementById('topbar-stats-text') as HTMLElement
const rangeSegmentEl = document.getElementById('range-segment') as HTMLElement
const searchInput = document.getElementById('search-input') as HTMLInputElement
const btnClearSearch = document.getElementById('btn-clear-search') as HTMLButtonElement

// Topbar Multi-Facet Filter Popover DOM
const filterAnchorEl = document.getElementById('filter-anchor') as HTMLElement
const btnFilter = document.getElementById('btn-filter') as HTMLButtonElement
const filterBtnLabelEl = document.getElementById('filter-btn-label') as HTMLElement
const filterCountBadgeEl = document.getElementById('filter-count-badge') as HTMLElement
const btnQuickResetFilters = document.getElementById('btn-quick-reset-filters') as HTMLButtonElement
const filterPopoverEl = document.getElementById('filter-popover') as HTMLElement
const filterPopTitleEl = document.getElementById('filter-pop-title') as HTMLElement
const filterPopSubEl = document.getElementById('filter-pop-sub') as HTMLElement
const filterGroupStatusLabelEl = document.getElementById('filter-group-status-label') as HTMLElement
const filterGroupStatusNoteEl = document.getElementById('filter-group-status-note') as HTMLElement
const filterGroupBotsLabelEl = document.getElementById('filter-group-bots-label') as HTMLElement
const filterGroupBotsNoteEl = document.getElementById('filter-group-bots-note') as HTMLElement
const filterGroupFeaturesLabelEl = document.getElementById('filter-group-features-label') as HTMLElement
const filterGroupFeaturesNoteEl = document.getElementById('filter-group-features-note') as HTMLElement
const filterHideIdleLabelEl = document.getElementById('filter-hide-idle-label') as HTMLElement
const filterHideIdleHintEl = document.getElementById('filter-hide-idle-hint') as HTMLElement
const filterStatusChipsEl = document.getElementById('filter-status-chips') as HTMLElement
const filterBotChipsEl = document.getElementById('filter-bot-chips') as HTMLElement
const filterFeatureChipsEl = document.getElementById('filter-feature-chips') as HTMLElement
const btnToggleHideIdle = document.getElementById('btn-toggle-hide-idle') as HTMLButtonElement
const filterHitSummaryEl = document.getElementById('filter-hit-summary') as HTMLElement
const btnResetAllFilters = document.getElementById('btn-reset-all-filters') as HTMLButtonElement

const zoomGroupEl = document.getElementById('zoom-group') as HTMLElement
const btnZoomOut = document.getElementById('btn-zoom-out') as HTMLButtonElement
const btnZoomReset = document.getElementById('btn-zoom-reset') as HTMLButtonElement
const btnZoomIn = document.getElementById('btn-zoom-in') as HTMLButtonElement
const btnFitView = document.getElementById('btn-fit-view') as HTMLButtonElement
const btnRefresh = document.getElementById('btn-refresh') as HTMLButtonElement

// Topbar Display Settings DOM (cross-Bot toggle + Language 3-way switch + expand actions + export)
const displaySettingsAnchorEl = document.getElementById('display-settings-anchor') as HTMLElement
const btnDisplaySettings = document.getElementById('btn-display-settings') as HTMLButtonElement
const displayBtnLabelEl = document.getElementById('display-btn-label') as HTMLElement
const displaySettingsPopoverEl = document.getElementById('display-settings-popover') as HTMLElement
const displayPopTitleEl = document.getElementById('display-pop-title') as HTMLElement
const btnResetDisplayPrefs = document.getElementById('btn-reset-display-prefs') as HTMLButtonElement
const displayCrossBotLabelEl = document.getElementById('display-cross-bot-label') as HTMLElement
const btnToggleCrossBot = document.getElementById('btn-toggle-cross-bot') as HTMLButtonElement
const crossBotHintEl = document.getElementById('cross-bot-hint') as HTMLElement
const displayAutoCollapseLabelEl = document.getElementById('display-auto-collapse-label') as HTMLElement
const btnToggleAutoCollapseSidebars = document.getElementById(
  'btn-toggle-auto-collapse-sidebars'
) as HTMLButtonElement
const autoCollapseHintEl = document.getElementById('auto-collapse-hint') as HTMLElement
const displayInlineHintsLabelEl = document.getElementById('display-inline-hints-label') as HTMLElement
const btnToggleInlineHints = document.getElementById(
  'btn-toggle-inline-hints'
) as HTMLButtonElement
const inlineHintsHintEl = document.getElementById('inline-hints-hint') as HTMLElement
const displayBottomLegendLabelEl = document.getElementById('display-bottom-legend-label') as HTMLElement
const btnToggleBottomLegend = document.getElementById(
  'btn-toggle-bottom-legend'
) as HTMLButtonElement
const bottomLegendHintEl = document.getElementById('bottom-legend-hint') as HTMLElement
const displayLangLabelEl = document.getElementById('display-lang-label') as HTMLElement
const languageSegmentEl = document.getElementById('language-segment') as HTMLElement
const btnKeepSingleExpanded = document.getElementById('btn-keep-single-expanded') as HTMLButtonElement
const btnCollapseAllChains = document.getElementById('btn-collapse-all-chains') as HTMLButtonElement
const exportPngLabelEl = document.getElementById('export-png-label') as HTMLElement
const exportMdLabelEl = document.getElementById('export-md-label') as HTMLElement

// Full-Width 2D Canvas DOM
const workspaceBodyEl = document.getElementById('workspace-body') as HTMLElement
const viewportEl = document.getElementById('viewport') as HTMLElement
const stageEl = document.getElementById('stage') as HTMLElement
const lanesLayer = document.getElementById('lanes-layer') as HTMLElement
const edgesLayer = document.getElementById('edges-layer') as unknown as SVGSVGElement
const nodesLayer = document.getElementById('nodes-layer') as HTMLElement
const edgeLabelsLayer = document.getElementById('edge-labels-layer') as HTMLElement
const truncationBannerEl = document.getElementById('truncation-banner') as HTMLElement | null
const canvasEmptyEl = document.getElementById('canvas-empty') as HTMLElement
const canvasEmptyTitleEl = document.getElementById('canvas-empty-title') as HTMLElement
const canvasEmptyDescEl = document.getElementById('canvas-empty-desc') as HTMLElement
const btnEmptyAction = document.getElementById('btn-empty-action') as HTMLButtonElement
const legendBarEl = document.getElementById('legend-bar') as HTMLElement

// Auto Show/Hide Eagle-Eye Minimap & Toast DOM
const minimapEl = document.getElementById('minimap') as HTMLElement
const minimapTitleEl = document.getElementById('minimap-title') as HTMLElement
const btnMinimapToggle = document.getElementById('btn-minimap-toggle') as HTMLButtonElement
const minimapBodyEl = document.getElementById('minimap-body') as HTMLElement
const toastEl = document.getElementById('btg-toast') as HTMLElement

// Right Overlay Inspector Drawer DOM
const inspectorEl = document.getElementById('inspector') as HTMLElement
const inspKindWrapEl = document.getElementById('insp-kind-wrap') as HTMLElement
const inspStatusEl = document.getElementById('insp-status') as HTMLElement
const btnCloseInspector = document.getElementById('btn-close-inspector') as HTMLButtonElement
const inspectorBodyEl = document.getElementById('inspector-body') as HTMLElement

// Global Fixed Body-Mounted Overlays (Zero Clipping!)
const tooltipEl = document.getElementById('btg-tooltip') as HTMLElement
const tooltipDotEl = document.getElementById('btg-tooltip-dot') as HTMLElement
const tooltipTitleEl = document.getElementById('btg-tooltip-title') as HTMLElement
const tooltipBodyEl = document.getElementById('btg-tooltip-body') as HTMLElement
const qaPopoverEl = document.getElementById('btg-qa-popover') as HTMLElement
const crossPopoverEl = document.getElementById('btg-cross-popover') as HTMLElement

// ==================== Application State ====================
const INSPECTOR_WIDTH = 356

function loadLocalLanguagePref(): LanguagePref {
  try {
    if (typeof localStorage === 'undefined') return 'auto'
    return normalizeLanguagePref(localStorage.getItem(LOCAL_LANGUAGE_STORAGE_KEY))
  } catch {
    return 'auto'
  }
}

function saveLocalLanguagePref(pref: LanguagePref): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(LOCAL_LANGUAGE_STORAGE_KEY, pref)
    }
  } catch {
    // ignore restricted storage
  }
}

let snapshot: GraphSnapshot | null = null
let activeRange: TimeRange = 'active_24h'
let searchQuery = ''
let filterState: GraphFilterState = loadFilterState()
let languagePref: LanguagePref = loadLocalLanguagePref()
let expandedTaskIds = new Set<string>()
let autoExpandedTaskId: string | null = null
let userCollapsedAll = false
let lastInteractedTaskId: string | null = null
let lastAttentionTaskId: string | null = null
let collapsedBotIds = new Set<string>()
let expandedWorkerContainerIds = new Set<string>()
let collapsedWorkerContainerIds = new Set<string>()
let selectedNodeId: string | null = null
let hoveredNodeId: string | null = null
let hoveredCrossEdgeId: string | null = null
let isSnapshotMode = false
let hasAutoCollapsedOnOpen = false
let currentUnifiedGraph: UnifiedCanvasGraph | null = null
let displayPrefs: DisplayPrefs = loadDisplayPrefs()
let displayPopoverOpen = false
let filterPopoverOpen = false
let minimapCollapsed = false
let lastMinimapGeom: MinimapGeometry | null = null
let isMinimapDragging = false
let minimapDragMoved = false

interface DecisionDraftState {
  selectedByQuestion: Record<number, string[]>
  customText: string
  submitting: boolean
  status: 'idle' | 'success' | 'error'
  feedbackText?: string
}

const decisionDrafts = new Map<string, DecisionDraftState>()
let decisionRefreshTimer: ReturnType<typeof setTimeout> | undefined
const nodeDetailCache = new Map<string, NodeDetailResult>()
let nodeDetailCacheRevision = -1
let nodeDetailFetchSeq = 0
let lastFetchHadError = false

function getEditorViewState(): SidebarZenViewState | null {
  if (typeof orca === 'undefined' || !orca.document) return null
  const docApi = orca.document as unknown as {
    getViewState?: () => unknown
  }
  if (typeof docApi.getViewState !== 'function') return null
  try {
    const raw = docApi.getViewState()
    if (!raw || typeof raw !== 'object') return null
    const obj = raw as Record<string, unknown>
    return {
      ...(typeof obj.autoCollapsedLeft === 'boolean'
        ? { autoCollapsedLeft: obj.autoCollapsedLeft }
        : {}),
      ...(typeof obj.zenActive === 'boolean' ? { zenActive: obj.zenActive } : {})
    }
  } catch {
    return null
  }
}

function setEditorViewState(next: SidebarZenViewState): void {
  if (typeof orca === 'undefined' || !orca.document) return
  const docApi = orca.document as unknown as {
    getViewState?: () => unknown
    setViewState?: (state: Record<string, unknown>) => void
  }
  if (typeof docApi.setViewState !== 'function') return
  try {
    const existing =
      typeof docApi.getViewState === 'function' ? docApi.getViewState() : null
    const base =
      existing && typeof existing === 'object' && !Array.isArray(existing)
        ? (existing as Record<string, unknown>)
        : {}
    docApi.setViewState({ ...base, ...next })
  } catch {
    // ignore if host does not support setViewState
  }
}

const sidebarZen = createSidebarZenController({
  toggleSidebar: async (side: SidebarSide) => {
    if (typeof orca === 'undefined' || !orca.plugin?.request) {
      return { ok: false, side, ran: false, error: 'orca.plugin.request unavailable' }
    }
    return orca.plugin.request('toggleSidebar', { side })
  },
  getViewportWidth: () => window.innerWidth,
  getOuterWidth: () => window.outerWidth,
  getViewState: getEditorViewState,
  setViewState: setEditorViewState
})

// Camera Pan & Zoom State
let tx = 48
let ty = 48
let scale = 1
let hasManualTransform = false
let pendingAutoFit = false
let hasRenderedInitialFit = false
let isPanning = false
let panMoved = false
let panStartX = 0
let panStartY = 0
let panOriginTx = 0
let panOriginTy = 0
let lastViewportW = 0
let lastViewportH = 0
let cameraTimer: ReturnType<typeof setTimeout> | undefined
let toastTimer: ReturnType<typeof setTimeout> | undefined
let flyHighlightTimer: ReturnType<typeof setTimeout> | undefined

function getHostLocale(): string {
  if (typeof orca !== 'undefined' && typeof orca.locale === 'string' && orca.locale.trim()) {
    return orca.locale
  }
  if (typeof navigator !== 'undefined' && typeof navigator.language === 'string') {
    return navigator.language
  }
  return ''
}

function getLocale(): ResolvedLocale {
  return resolveLocale(languagePref, getHostLocale())
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}

// Global Fixed Tooltip Controller (body-mounted, zero clipping, localized dynamically)
const tooltip = createTooltipController({
  doc: document,
  win: window,
  tooltipEl,
  tooltipDotEl,
  tooltipTitleEl,
  tooltipBodyEl,
  getLocale,
  getSearchContainers: () => [edgeLabelsLayer, nodesLayer, legendBarEl],
  stopPointerDownContainers: [edgeLabelsLayer, nodesLayer, legendBarEl, inspectorEl]
})

// Global Fixed Q&A Hover Overview Popover Controller (body-mounted, zero clipping)
const qaPopover = createQaPopoverController({
  win: window,
  popoverEl: qaPopoverEl,
  getLocale,
  getCanvasLeftBound: () => viewportEl.getBoundingClientRect().left,
  onBeforeShow: () => {
    tooltip.hide(false)
    hideCrossPopover()
  }
})

// ==================== Toast, External Links & Static i18n ====================

function showToast(message: string, tone: 'neutral' | 'success' | 'warning' | 'error' = 'neutral'): void {
  if (toastTimer) {
    clearTimeout(toastTimer)
    toastTimer = undefined
  }
  toastEl.textContent = message
  toastEl.dataset.tone = tone
  toastEl.setAttribute('aria-hidden', 'false')
  toastEl.classList.add('visible')
  toastTimer = setTimeout(() => {
    toastEl.classList.remove('visible')
    toastEl.setAttribute('aria-hidden', 'true')
    toastTimer = undefined
  }, 2600)
}

function externalLinkIconSvg(size = 11.5): string {
  return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>`
}

async function openExternalUrl(rawUrl: string): Promise<void> {
  const locale = getLocale()
  const fb = document.getElementById('insp-feedback')
  const showFb = (msg: string, tone: 'neutral' | 'success' | 'warning' | 'error') => {
    showToast(msg, tone)
    if (fb) {
      fb.hidden = false
      fb.textContent = msg
    }
  }

  const check = validateExternalHttpUrl(rawUrl)
  if (!check.ok) {
    showFb(t(locale, 'toastExternalInvalidUrl'), 'error')
    return
  }

  if (typeof orca === 'undefined' || !orca.shell?.openExternal) {
    showFb(t(locale, 'toastExternalDesktopOnly'), 'warning')
    return
  }

  try {
    const res = await orca.shell.openExternal(check.url)
    if (res.opened) {
      showFb(t(locale, 'toastExternalOpened'), 'success')
    } else {
      showFb(
        res.reason === 'cancelled'
          ? t(locale, 'toastExternalCancelled')
          : t(locale, 'toastExternalUnavailable'),
        'warning'
      )
    }
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err)
    showFb(`${t(locale, 'toastExternalFailed')}: ${detail}`, 'error')
  }
}

const FILTER_FEATURE_ICONS: Record<FilterFeatureKey, string> = {
  has_mr: renderSemanticSvg('node_pr_merge', { size: 12 }),
  has_cross_bot: renderSemanticSvg('cross_handoff', { size: 12 }),
  has_qa: renderSemanticSvg('event_decision_seal', { size: 12 })
}

function syncLanguageSegmentUi(): void {
  const locale = getLocale()
  for (const btn of languageSegmentEl.querySelectorAll<HTMLButtonElement>('.lang-btn')) {
    const val = btn.dataset.lang as LanguagePref | undefined
    const isAct = val === languagePref
    btn.classList.toggle('active', isAct)
    btn.setAttribute('aria-checked', String(isAct))
    if (val === 'auto') btn.textContent = t(locale, 'displayLanguageAuto')
    else if (val === 'zh-CN') btn.textContent = t(locale, 'displayLanguageZh')
    else if (val === 'en') btn.textContent = t(locale, 'displayLanguageEn')
  }
}

function syncMinimapToggleButtonUi(): void {
  const locale = getLocale()
  minimapTitleEl.textContent = t(locale, 'minimapTitle')
  const tip = minimapCollapsed ? t(locale, 'minimapShowTitle') : t(locale, 'minimapHideTitle')
  btnMinimapToggle.title = tip
  btnMinimapToggle.setAttribute('aria-label', tip)
  btnMinimapToggle.setAttribute('aria-expanded', String(!minimapCollapsed))
  btnMinimapToggle.innerHTML = minimapCollapsed
    ? `<svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M8 3.5v9M3.5 8h9"></path></svg>`
    : `<svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M3.5 8h9"></path></svg>`
}

function applyLocaleUi(): void {
  const locale = getLocale()
  document.documentElement.lang = locale
  document.title = t(locale, 'appTitle')

  // Topbar Left
  brandTitleEl.textContent = t(locale, 'appTitle')
  statsPillEl.title = t(locale, 'statsPillTitle')
  if (!snapshot) {
    topbarStatsTextEl.textContent = t(locale, 'loading')
  }

  // Time Range Buttons
  rangeSegmentEl.setAttribute('aria-label', t(locale, 'timeRangeAria'))
  for (const btn of rangeSegmentEl.querySelectorAll<HTMLButtonElement>('.range-btn')) {
    const r = btn.dataset.range as TimeRange | undefined
    if (r) {
      btn.textContent = t(locale, `range_${r}`)
    }
  }

  // Composite Filter Trigger & Popover
  btnFilter.title = t(locale, 'filterButtonTitle')
  filterBtnLabelEl.textContent = t(locale, 'filterButton')
  btnQuickResetFilters.title = t(locale, 'filterQuickResetTitle')
  btnQuickResetFilters.setAttribute('aria-label', t(locale, 'filterQuickResetTitle'))
  filterPopoverEl.setAttribute('aria-label', t(locale, 'filterPopoverAria'))
  filterPopTitleEl.textContent = t(locale, 'filterPopoverTitle')
  filterPopSubEl.textContent = t(locale, 'filterPopoverSub')
  filterGroupStatusLabelEl.textContent = t(locale, 'filterGroupStatus')
  filterGroupStatusNoteEl.textContent = t(locale, 'filterNoteMultiAll')
  filterGroupBotsLabelEl.textContent = t(locale, 'filterGroupBots')
  filterGroupBotsNoteEl.textContent = t(locale, 'filterNoteMultiAll')
  filterGroupFeaturesLabelEl.textContent = t(locale, 'filterGroupFeatures')
  filterGroupFeaturesNoteEl.textContent = t(locale, 'filterNoteStack')
  filterHideIdleLabelEl.textContent = t(locale, 'filterHideIdleLabel')
  filterHideIdleHintEl.textContent = t(locale, 'filterHideIdleHint')
  btnToggleHideIdle.setAttribute('aria-label', t(locale, 'filterHideIdleAria'))
  btnResetAllFilters.textContent = t(locale, 'filterResetAll')

  // Search Input
  searchInput.placeholder = t(locale, 'searchPlaceholder')
  btnClearSearch.title = t(locale, 'searchClear')
  btnClearSearch.setAttribute('aria-label', t(locale, 'searchClear'))

  // Zoom & Topbar Right
  zoomGroupEl.setAttribute('aria-label', t(locale, 'zoomGroupAria'))
  btnZoomOut.title = t(locale, 'zoomOutTitle')
  btnZoomReset.title = t(locale, 'zoomResetTitle')
  btnZoomIn.title = t(locale, 'zoomInTitle')
  btnFitView.textContent = t(locale, 'fitView')
  btnFitView.title = t(locale, 'fitViewTitle')
  btnRefresh.title = t(locale, 'refreshTitle')
  btnRefresh.setAttribute('aria-label', t(locale, 'refreshTitle'))

  // Display Settings Popover
  btnDisplaySettings.title = t(locale, 'displayButtonTitle')
  displayBtnLabelEl.textContent = t(locale, 'displayButton')
  displaySettingsPopoverEl.setAttribute('aria-label', t(locale, 'displayPopoverAria'))
  displayPopTitleEl.textContent = t(locale, 'displayPopoverTitle')
  btnResetDisplayPrefs.textContent = t(locale, 'displayReset')
  displayCrossBotLabelEl.textContent = t(locale, 'displayCrossBotLabel')
  btnToggleCrossBot.setAttribute('aria-label', t(locale, 'displayCrossBotAria'))
  displayAutoCollapseLabelEl.textContent = t(locale, 'displayAutoCollapseLabel')
  btnToggleAutoCollapseSidebars.setAttribute('aria-label', t(locale, 'displayAutoCollapseAria'))
  displayInlineHintsLabelEl.textContent = t(locale, 'displayInlineHintsLabel')
  btnToggleInlineHints.setAttribute('aria-label', t(locale, 'displayInlineHintsAria'))
  displayBottomLegendLabelEl.textContent = t(locale, 'displayBottomLegendLabel')
  btnToggleBottomLegend.setAttribute('aria-label', t(locale, 'displayBottomLegendAria'))
  displayLangLabelEl.textContent = t(locale, 'displayLanguageLabel')
  btnKeepSingleExpanded.textContent = t(locale, 'displayKeepSingle')
  btnCollapseAllChains.textContent = t(locale, 'displayCollapseAll')
  exportPngLabelEl.textContent = t(locale, 'displayExportPng')
  exportMdLabelEl.textContent = t(locale, 'displayExportMd')

  // Legend, Minimap & Inspector chrome
  legendBarEl.setAttribute('aria-label', t(locale, 'legendAria'))
  minimapEl.setAttribute('aria-label', t(locale, 'minimapAria'))
  btnCloseInspector.title = t(locale, 'inspectorCloseTitle')
  syncLanguageSegmentUi()
  syncMinimapToggleButtonUi()
  syncDisplaySettingsUi()
  syncFilterUi()
  renderLegendBar()
}

async function setLanguagePref(next: LanguagePref): Promise<void> {
  const normalized = normalizeLanguagePref(next)
  if (normalized === languagePref) return
  languagePref = normalized
  saveLocalLanguagePref(normalized)

  // Persist to plugin's storage:own and update worker status bar locale
  if (typeof orca !== 'undefined') {
    try {
      if (orca.storage?.set) {
        await orca.storage.set(PREF_LANGUAGE_STORAGE_KEY, normalized)
      }
    } catch {
      // ignore if storage unavailable in headless/snapshot mode
    }
    if (!isSnapshotMode && orca.plugin?.request) {
      void orca.plugin
        .request('graph.setPreference', {
          language: normalized,
          resolvedLocale: getLocale()
        })
        .catch(() => {
          // ignore if worker unavailable
        })
    }
  }

  tooltip.hide(true)
  qaPopover.hide()
  hideCrossPopover()
  applyLocaleUi()
  renderUnifiedCanvas()
}

// ==================== Helpers, Filter Popover, Display Settings & Camera ====================

function getEffectiveExpandedSet(): Set<string> {
  const out = new Set<string>(expandedTaskIds)
  if (autoExpandedTaskId) {
    out.add(autoExpandedTaskId)
  }
  return out
}

function syncDisplaySettingsUi(): void {
  const locale = getLocale()
  btnToggleCrossBot.classList.toggle('active', displayPrefs.showCrossBotLines)
  btnToggleCrossBot.setAttribute('aria-checked', String(displayPrefs.showCrossBotLines))
  crossBotHintEl.textContent = displayPrefs.showCrossBotLines
    ? t(locale, 'displayCrossBotHintOn')
    : t(locale, 'displayCrossBotHintOff')

  btnToggleAutoCollapseSidebars.classList.toggle('active', displayPrefs.autoCollapseLeftSidebar)
  btnToggleAutoCollapseSidebars.setAttribute(
    'aria-checked',
    String(displayPrefs.autoCollapseLeftSidebar)
  )
  autoCollapseHintEl.textContent = displayPrefs.autoCollapseLeftSidebar
    ? t(locale, 'displayAutoCollapseHintOn')
    : t(locale, 'displayAutoCollapseHintOff')

  btnToggleInlineHints.classList.toggle('active', displayPrefs.showInlineGlossaryHints)
  btnToggleInlineHints.setAttribute('aria-checked', String(displayPrefs.showInlineGlossaryHints))
  inlineHintsHintEl.textContent = displayPrefs.showInlineGlossaryHints
    ? t(locale, 'displayInlineHintsHintOn')
    : t(locale, 'displayInlineHintsHintOff')

  btnToggleBottomLegend.classList.toggle('active', displayPrefs.showBottomLegend)
  btnToggleBottomLegend.setAttribute('aria-checked', String(displayPrefs.showBottomLegend))
  bottomLegendHintEl.textContent = displayPrefs.showBottomLegend
    ? t(locale, 'displayBottomLegendHintOn')
    : t(locale, 'displayBottomLegendHintOff')

  const expandedCnt = currentUnifiedGraph?.expandedTaskIds.length ?? expandedTaskIds.size
  btnKeepSingleExpanded.disabled = expandedCnt <= 1
  btnCollapseAllChains.disabled = expandedCnt === 0

  btnResetDisplayPrefs.hidden = isDefaultDisplayPrefs(displayPrefs)
  btnDisplaySettings.classList.toggle('has-custom', !isDefaultDisplayPrefs(displayPrefs))
}

function syncFilterUi(): void {
  const locale = getLocale()
  const activeCount = countActiveFilters(filterState)
  btnFilter.classList.toggle('has-filters', activeCount > 0)
  filterCountBadgeEl.hidden = activeCount === 0
  filterCountBadgeEl.textContent = String(activeCount)
  btnQuickResetFilters.hidden = activeCount === 0

  btnToggleHideIdle.classList.toggle('active', filterState.hideIdleBots)
  btnToggleHideIdle.setAttribute('aria-checked', String(filterState.hideIdleBots))

  const counts = snapshot ? computeFilterOptionCounts(snapshot) : null

  filterStatusChipsEl.innerHTML = FILTER_STATUS_KEYS.map((statusKey) => {
    const isAct = filterState.statuses.includes(statusKey)
    const count = counts?.statuses[statusKey] ?? 0
    const cls = ['filter-chip', isAct ? 'active' : '', count === 0 ? 'is-zero' : '']
      .filter(Boolean)
      .join(' ')
    const iconHtml =
      statusKey === 'snoozed'
        ? renderSemanticSvg('status_snoozed', { size: 12 })
        : renderStatusIcon(statusKey, 12)
    const labelText =
      statusKey === 'snoozed'
        ? t(locale, 'snoozedStatusLabel')
        : statusLabel(statusKey, locale)
    return `
      <button type="button"
              class="${cls}"
              data-filter-status="${escapeHtml(statusKey)}"
              aria-pressed="${String(isAct)}">
        <span class="st-ico-wrap" data-status="${escapeHtml(statusKey)}">${iconHtml}</span>
        <span class="filter-chip-label">${escapeHtml(labelText)}</span>
        <span class="filter-chip-count">${count}</span>
      </button>
    `
  }).join('')

  if (snapshot && snapshot.bots.length > 0) {
    filterBotChipsEl.innerHTML = snapshot.bots
      .map((bot) => {
        const isAct = filterState.botIds.includes(bot.id)
        const count = counts?.bots[bot.id] ?? bot.items.length
        const cls = ['filter-chip', isAct ? 'active' : '', count === 0 ? 'is-zero' : '']
          .filter(Boolean)
          .join(' ')
        return `
          <button type="button"
                  class="${cls}"
                  data-filter-bot="${escapeHtml(bot.id)}"
                  aria-pressed="${String(isAct)}"
                  title="${escapeHtml(bot.name)}">
            <span class="st-ico-wrap" data-status="${escapeHtml(bot.status)}">${renderStatusIcon(bot.status, 12)}</span>
            <span class="filter-chip-label">${escapeHtml(bot.name)}</span>
            <span class="filter-chip-count">${count}</span>
          </button>
        `
      })
      .join('')
  } else {
    filterBotChipsEl.innerHTML = `<span class="filter-group-note">${escapeHtml(t(locale, 'filterNoLocalBots'))}</span>`
  }

  filterFeatureChipsEl.innerHTML = FILTER_FEATURE_KEYS.map((featKey) => {
    const isAct = filterState.features.includes(featKey)
    const count = counts?.features[featKey] ?? 0
    const cls = ['filter-chip', isAct ? 'active' : '', count === 0 ? 'is-zero' : '']
      .filter(Boolean)
      .join(' ')
    return `
      <button type="button"
              class="${cls}"
              data-filter-feature="${escapeHtml(featKey)}"
              aria-pressed="${String(isAct)}">
        <span class="filter-chip-icon" aria-hidden="true">${FILTER_FEATURE_ICONS[featKey]}</span>
        <span class="filter-chip-label">${escapeHtml(t(locale, `filterFeature_${featKey}`))}</span>
        <span class="filter-chip-count">${count}</span>
      </button>
    `
  }).join('')

  if (currentUnifiedGraph) {
    filterHitSummaryEl.textContent = formatFilterHitSummary(locale, {
      visibleTaskCount: currentUnifiedGraph.visibleTaskCount,
      taskedBotCount: currentUnifiedGraph.taskedBotCount,
      totalBotCount: currentUnifiedGraph.bots.length
    })
  } else {
    filterHitSummaryEl.textContent = t(locale, 'loading')
  }

  btnResetAllFilters.disabled = !hasAnyActiveCriteria(filterState, searchQuery, activeRange)
}

function setFilterPopoverOpen(open: boolean): void {
  filterPopoverOpen = open
  filterPopoverEl.hidden = !open
  btnFilter.classList.toggle('active', open)
  btnFilter.setAttribute('aria-expanded', String(open))
  if (open) {
    if (displayPopoverOpen) setDisplayPopoverOpen(false)
    qaPopover.hide()
    hideCrossPopover()
    tooltip.hide(false)
    syncFilterUi()
  }
}

function setDisplayPopoverOpen(open: boolean): void {
  displayPopoverOpen = open
  displaySettingsPopoverEl.hidden = !open
  btnDisplaySettings.classList.toggle('active', open)
  btnDisplaySettings.setAttribute('aria-expanded', String(open))
  if (open) {
    if (filterPopoverOpen) setFilterPopoverOpen(false)
    qaPopover.hide()
    hideCrossPopover()
    tooltip.hide(false)
    syncLanguageSegmentUi()
    syncDisplaySettingsUi()
  }
}

function updateDisplayPrefs(patch: Partial<DisplayPrefs>): void {
  const next: DisplayPrefs = {
    showCrossBotLines: patch.showCrossBotLines ?? displayPrefs.showCrossBotLines,
    autoCollapseLeftSidebar:
      patch.autoCollapseLeftSidebar ?? displayPrefs.autoCollapseLeftSidebar,
    showInlineGlossaryHints: patch.showInlineGlossaryHints ?? displayPrefs.showInlineGlossaryHints,
    showBottomLegend: patch.showBottomLegend ?? displayPrefs.showBottomLegend
  }
  const crossChanged = next.showCrossBotLines !== displayPrefs.showCrossBotLines
  const autoCollapseChanged =
    next.autoCollapseLeftSidebar !== displayPrefs.autoCollapseLeftSidebar
  const inlineHintsChanged = next.showInlineGlossaryHints !== displayPrefs.showInlineGlossaryHints
  const bottomLegendChanged = next.showBottomLegend !== displayPrefs.showBottomLegend
  if (!crossChanged && !autoCollapseChanged && !inlineHintsChanged && !bottomLegendChanged) {
    return
  }
  displayPrefs = next
  if (!isSnapshotMode) {
    saveDisplayPrefs(displayPrefs)
    if (autoCollapseChanged && typeof orca !== 'undefined' && orca.storage?.set) {
      void orca.storage
        .set(PREF_AUTO_COLLAPSE_LEFT_SIDEBAR_STORAGE_KEY, displayPrefs.autoCollapseLeftSidebar)
        .catch(() => {
          // ignore if storage unavailable
        })
    }
  }
  syncDisplaySettingsUi()
  if (bottomLegendChanged) {
    if (!displayPrefs.showBottomLegend) {
      tooltip.hide(true)
    }
    renderLegendBar()
  }
  if (crossChanged) {
    qaPopover.hide()
    hideCrossPopover()
    renderUnifiedCanvas({ animateFlip: true })
    if (!hasManualTransform) {
      requestAnimationFrame(() => fitView('focus', { animate: true }))
    }
  } else if (inlineHintsChanged) {
    if (!displayPrefs.showInlineGlossaryHints) {
      tooltip.hide(true)
    }
    renderUnifiedCanvas()
  }
}

async function runAutoCollapseSidebarsOnOpen(): Promise<void> {
  if (isSnapshotMode || hasAutoCollapsedOnOpen || !displayPrefs.autoCollapseLeftSidebar) return
  hasAutoCollapsedOnOpen = true
  // Wait a frame so webview width is accurately settled before checking window width gap
  await new Promise<void>((resolveFrame) => {
    requestAnimationFrame(() => resolveFrame())
  })
  if (window.innerWidth < 120) return
  const res = await sidebarZen.autoCollapseLeftOnOpen()
  if (res.collapsed) {
    showToast(t(getLocale(), 'toastSidebarsCollapsed'), 'neutral')
    if (!hasManualTransform) {
      requestAnimationFrame(() => fitView('focus', { animate: true }))
    }
  }
}

async function handleToggleZenMode(): Promise<void> {
  const locale = getLocale()
  if (isSnapshotMode) return
  const res = await sidebarZen.toggleZenMode()
  if (res.skipped) return
  if (res.action === 'collapsed') {
    showToast(t(locale, 'toastSidebarsCollapsed'), 'neutral')
    if (!hasManualTransform) {
      requestAnimationFrame(() => fitView('focus', { animate: true }))
    }
  } else if (res.action === 'restored') {
    showToast(t(locale, 'toastSidebarsRestored'), 'neutral')
    if (!hasManualTransform) {
      requestAnimationFrame(() => fitView('focus', { animate: true }))
    }
  } else {
    showToast(t(locale, 'toastSidebarsUnchanged'), 'neutral')
  }
}

function reconcileExpansionForCurrentFilters(): void {
  if (!snapshot) {
    autoExpandedTaskId = null
    return
  }
  const q = searchQuery.trim()
  const probe = layoutUnifiedCanvas(snapshot, {
    expandedTaskIds,
    collapsedBotIds,
    expandedWorkerContainerIds,
    collapsedWorkerContainerIds,
    searchQuery: q,
    filter: filterState,
    workerGrouping: 'grouped',
    qaDisplay: 'compact',
    wrapMode: 'none',
    showCrossBotLines: displayPrefs.showCrossBotLines,
    locale: getLocale()
  })
  const hasVisibleExpanded = probe.tasks.some((tItem) => expandedTaskIds.has(tItem.taskId))
  if (hasVisibleExpanded) {
    autoExpandedTaskId = null
    return
  }
  if (probe.tasks.length > 0 && !userCollapsedAll) {
    const bestId = pickPriorityTaskFromList(probe.tasks)
    autoExpandedTaskId = bestId
    if (bestId) {
      const botId = findBotIdForTask(snapshot, bestId)
      if (botId) collapsedBotIds.delete(botId)
    }
  } else {
    autoExpandedTaskId = null
  }
}

function applyFilterStateChange(next: GraphFilterState, options?: { autoFit?: boolean }): void {
  filterState = normalizeFilterState(next)
  if (!isSnapshotMode) {
    saveFilterState(filterState)
  }
  qaPopover.hide()
  hideCrossPopover()
  reconcileExpansionForCurrentFilters()
  renderUnifiedCanvas()
  if (options?.autoFit !== false) {
    hasManualTransform = false
    requestAnimationFrame(() => fitView('focus', { animate: true }))
  }
}

function resetAllFilters(options?: { keepRange?: boolean }): void {
  const rangeChanged = !options?.keepRange && activeRange !== 'active_24h'
  filterState = createDefaultFilterState()
  if (!isSnapshotMode) {
    saveFilterState(filterState)
  }
  searchQuery = ''
  searchInput.value = ''
  btnClearSearch.hidden = true
  autoExpandedTaskId = null
  userCollapsedAll = false
  qaPopover.hide()
  hideCrossPopover()

  if (rangeChanged) {
    activeRange = 'active_24h'
    syncRangeButtons()
    hasManualTransform = false
    if (!isSnapshotMode) {
      void fetchSnapshot(false, { resetExpansion: true, autoFit: true })
      return
    }
  }

  reconcileExpansionForCurrentFilters()
  renderUnifiedCanvas()
  hasManualTransform = false
  requestAnimationFrame(() => fitView('focus', { animate: true }))
}

function syncRangeButtons(): void {
  for (const btn of rangeSegmentEl.querySelectorAll<HTMLButtonElement>('.range-btn')) {
    const isAct = btn.dataset.range === activeRange
    btn.classList.toggle('active', isAct)
    btn.setAttribute('aria-selected', String(isAct))
  }
}

applyLocaleUi()

function findTaskIdForNode(snap: GraphSnapshot, nodeId: string): string | null {
  if (snap.taskGraphs[nodeId]) return nodeId
  for (const [taskId, tg] of Object.entries(snap.taskGraphs)) {
    if (tg.nodes.some((n) => n.id === nodeId)) return taskId
  }
  return null
}

function findBotIdForTask(snap: GraphSnapshot, taskId: string): string | null {
  const tg = snap.taskGraphs[taskId]
  if (tg) return tg.botId
  for (const bot of snap.bots) {
    if (bot.items.some((it) => it.taskId === taskId)) return bot.id
  }
  return null
}

interface ResolvedInspectableNode {
  node: GraphNode
  taskId: string
  container?: GraphNode
  stepIndex?: number
}

function findInspectableNode(
  graph: UnifiedCanvasGraph | null,
  nodeId: string
): ResolvedInspectableNode | null {
  if (!snapshot) return null
  if (graph) {
    for (const cn of graph.chainNodes) {
      if (cn.id === nodeId) {
        return { node: cn.node, taskId: cn.taskId }
      }
      if (cn.node.isWorkerContainer) {
        const allItems = cn.node.allContainerItems ?? cn.node.containerItems ?? []
        for (const item of allItems) {
          if (item.kind === 'collapsed_group') continue
          if (item.nodeId === nodeId) {
            return {
              node: item.node,
              taskId: cn.taskId,
              container: cn.node,
              stepIndex: item.kind === 'step' ? item.index : undefined
            }
          }
        }
      }
    }
  }
  const directTg = snapshot.taskGraphs[nodeId]
  if (directTg) {
    const root = directTg.nodes.find((n) => n.kind === 'item') ?? directTg.nodes[0]
    if (root) return { node: root, taskId: directTg.taskId }
  }
  for (const tg of Object.values(snapshot.taskGraphs)) {
    const hit = tg.nodes.find((n) => n.id === nodeId)
    if (hit) return { node: hit, taskId: tg.taskId }
  }
  return null
}

function resolveTopNodeId(graph: UnifiedCanvasGraph | null, nodeId: string | null): string | null {
  if (!graph || !nodeId) return nodeId
  if (graph.bots.some((b) => b.id === nodeId)) return nodeId
  if (graph.tasks.some((tItem) => tItem.id === nodeId)) return nodeId
  for (const cn of graph.chainNodes) {
    if (cn.id === nodeId) return nodeId
    if (cn.node.isWorkerContainer) {
      const allItems = cn.node.allContainerItems ?? cn.node.containerItems ?? []
      if (allItems.some((item) => item.kind !== 'collapsed_group' && item.nodeId === nodeId)) {
        return cn.id
      }
    }
  }
  return nodeId
}

function getBoxForNodeId(graph: UnifiedCanvasGraph | null, nodeId: string): FitBox | null {
  if (!graph) return null
  const topId = resolveTopNodeId(graph, nodeId)
  if (!topId) return null
  const bot = graph.bots.find((b) => b.id === topId)
  if (bot) return bot
  const task = graph.tasks.find((tItem) => tItem.id === topId)
  if (task) return task
  const cn = graph.chainNodes.find((c) => c.id === topId)
  if (cn) return cn
  return null
}

function getExpandedTaskSubtreeBox(graph: UnifiedCanvasGraph | null, taskId: string): FitBox | null {
  if (!graph) return null
  const task = graph.tasks.find((tItem) => tItem.taskId === taskId)
  if (!task) return null
  let minX = task.x
  let minY = task.y
  let maxX = task.x + task.width
  let maxY = task.y + task.height
  for (const cn of graph.chainNodes) {
    if (cn.taskId !== taskId) continue
    minX = Math.min(minX, cn.x)
    minY = Math.min(minY, cn.y)
    maxX = Math.max(maxX, cn.x + cn.width)
    maxY = Math.max(maxY, cn.y + cn.height)
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY }
}

function getDrawerInset(): number {
  return inspectorEl.classList.contains('collapsed') ? 0 : INSPECTOR_WIDTH
}

// ==================== Auto Show/Hide Eagle-Eye Minimap ====================

function updateMinimap(): void {
  const g = currentUnifiedGraph
  if (!g || g.allBoxes.length === 0) {
    lastMinimapGeom = null
    minimapEl.classList.add('is-auto-hidden')
    minimapEl.setAttribute('aria-hidden', 'true')
    return
  }

  const rect = viewportEl.getBoundingClientRect()
  if (rect.width < 160 || rect.height < 140) {
    lastMinimapGeom = null
    minimapEl.classList.add('is-auto-hidden')
    minimapEl.setAttribute('aria-hidden', 'true')
    return
  }

  const geom = computeMinimapGeometry(
    g.allBoxes,
    rect.width,
    rect.height,
    { tx, ty, scale },
    { drawerInset: getDrawerInset() }
  )
  lastMinimapGeom = geom

  if (!geom || !geom.overflows) {
    minimapEl.classList.add('is-auto-hidden')
    minimapEl.setAttribute('aria-hidden', 'true')
    return
  }

  minimapEl.classList.remove('is-auto-hidden')
  minimapEl.setAttribute('aria-hidden', 'false')
  minimapEl.classList.toggle('is-collapsed', minimapCollapsed)
  if (!minimapCollapsed) {
    minimapBodyEl.innerHTML = renderMinimapSvg(g, geom)
  }
}

function panFromMinimapClientPoint(clientX: number, clientY: number, animate: boolean): void {
  if (!lastMinimapGeom) return
  const mapRect = minimapBodyEl.getBoundingClientRect()
  const vpRect = viewportEl.getBoundingClientRect()
  if (mapRect.width <= 0 || mapRect.height <= 0 || vpRect.width <= 0 || vpRect.height <= 0) return

  const miniX = ((clientX - mapRect.left) / mapRect.width) * lastMinimapGeom.mapWidth
  const miniY = ((clientY - mapRect.top) / mapRect.height) * lastMinimapGeom.mapHeight
  const cam = minimapPointToCamera(
    miniX,
    miniY,
    lastMinimapGeom,
    vpRect.width,
    vpRect.height,
    scale,
    getDrawerInset()
  )
  tx = cam.tx
  ty = cam.ty
  hasManualTransform = true
  applyTransform(animate)
}

function applyTransform(animate = false): void {
  if (cameraTimer) {
    clearTimeout(cameraTimer)
    cameraTimer = undefined
  }
  const useAnim = animate && !prefersReducedMotion()
  if (useAnim) {
    stageEl.classList.add('smooth-camera')
    cameraTimer = setTimeout(() => {
      stageEl.classList.remove('smooth-camera')
      cameraTimer = undefined
    }, 310)
  } else {
    stageEl.classList.remove('smooth-camera')
  }
  stageEl.style.transform = `translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, 0) scale(${scale.toFixed(4)})`
  btnZoomReset.textContent = `${Math.round(scale * 100)}%`

  updateMinimap()

  if (tooltip.isPinned()) {
    if (useAnim) {
      requestAnimationFrame(() => tooltip.repositionPinned())
      setTimeout(() => tooltip.repositionPinned(), 300)
    } else {
      tooltip.repositionPinned()
    }
  }
}

function fitView(
  fitMode: 'focus' | 'fit' | 'reset100' = 'focus',
  options?: { animate?: boolean }
): void {
  if (!currentUnifiedGraph || currentUnifiedGraph.allBoxes.length === 0) return

  const rect = viewportEl.getBoundingClientRect()
  if (rect.width < 120 || rect.height < 120) {
    pendingAutoFit = true
    return
  }

  pendingAutoFit = false
  lastViewportW = Math.round(rect.width)
  lastViewportH = Math.round(rect.height)

  const res = computeUnifiedFocusViewport(currentUnifiedGraph, rect.width, rect.height, fitMode)
  scale = res.scale
  tx = res.tx
  ty = res.ty
  hasManualTransform = fitMode === 'fit' || fitMode === 'reset100'
  hasRenderedInitialFit = true
  applyTransform(Boolean(options?.animate))
}

function zoomAroundPoint(
  nextScale: number,
  clientX: number,
  clientY: number,
  animate = false
): void {
  const clamped = Math.max(0.28, Math.min(2.0, nextScale))
  const rect = viewportEl.getBoundingClientRect()
  const px = clientX - rect.left
  const py = clientY - rect.top
  const worldX = (px - tx) / scale
  const worldY = (py - ty) / scale
  scale = clamped
  tx = px - worldX * scale
  ty = py - worldY * scale
  hasManualTransform = true
  applyTransform(animate)
}

function flyToBox(box: FitBox, highlightNodeId?: string): void {
  const rect = viewportEl.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) return
  const target = computeCenterFlyCamera(box, rect.width, rect.height, scale, {
    drawerInset: getDrawerInset()
  })
  scale = target.scale
  tx = target.tx
  ty = target.ty
  hasManualTransform = true
  applyTransform(true)

  if (highlightNodeId) {
    if (flyHighlightTimer) {
      clearTimeout(flyHighlightTimer)
      flyHighlightTimer = undefined
    }
    for (const prev of nodesLayer.querySelectorAll<HTMLElement>('.btg-fly-target')) {
      prev.classList.remove('btg-fly-target')
    }
    const el = nodesLayer.querySelector<HTMLElement>(
      `.g-node[data-node-id="${CSS.escape(highlightNodeId)}"]`
    )
    if (el) {
      void el.offsetWidth
      el.classList.add('btg-fly-target')
      flyHighlightTimer = setTimeout(() => {
        el.classList.remove('btg-fly-target')
        flyHighlightTimer = undefined
      }, 1250)
    }
  }
}

function panToKeepBoxVisible(box: FitBox): void {
  const rect = viewportEl.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) return
  const drawerInset = getDrawerInset()
  const visibleW = Math.max(260, rect.width - drawerInset)
  const visibleH = Math.max(200, rect.height - 46)
  const pad = 42

  const screenLeft = tx + box.x * scale
  const screenRight = tx + (box.x + box.width) * scale
  const screenTop = ty + box.y * scale
  const screenBottom = ty + (box.y + box.height) * scale

  let nextTx = tx
  let nextTy = ty
  if (box.width * scale <= visibleW - pad * 2) {
    if (screenLeft < pad) {
      nextTx += pad - screenLeft
    } else if (screenRight > visibleW - pad) {
      nextTx -= screenRight - (visibleW - pad)
    }
  } else if (screenLeft < pad || screenLeft > visibleW * 0.4) {
    nextTx = pad - box.x * scale
  }

  if (box.height * scale <= visibleH - pad * 2) {
    if (screenTop < pad) {
      nextTy += pad - screenTop
    } else if (screenBottom > visibleH - pad) {
      nextTy -= screenBottom - (visibleH - pad)
    }
  } else if (screenTop < pad || screenTop > visibleH * 0.5) {
    nextTy = pad - box.y * scale
  }

  if (Math.abs(nextTx - tx) > 2 || Math.abs(nextTy - ty) > 2) {
    tx = nextTx
    ty = nextTy
    hasManualTransform = true
    applyTransform(true)
  }
}

// ==================== Floating Legend Bar ====================

function renderLegendBar(): void {
  const locale = getLocale()
  const expanded = displayPrefs.showBottomLegend
  legendBarEl.classList.toggle('is-collapsed', !expanded)
  legendBarEl.innerHTML = renderLegendBarHtml(expanded, locale)
}

// ==================== Cross-Bot Corridor Hover Summary Popover ====================

function hideCrossPopover(): void {
  crossPopoverEl.classList.remove('visible')
  crossPopoverEl.setAttribute('aria-hidden', 'true')
}

function showCrossPopoverForEdge(edge: UnifiedEdge, anchorRect: DOMRect | { left: number; top: number; right: number; bottom: number }): void {
  const locale = getLocale()
  const relKind: CrossBotRelationKind =
    edge.kind === 'cross_bot_handoff'
      ? 'handoff'
      : edge.kind === 'cross_bot_sync'
        ? 'sync_back'
        : 'question'
  const relLabel = crossRelationLabel(relKind, locale)
  const countBadge = edge.count && edge.count > 1 ? ` ×${edge.count}` : ''
  const fromName = edge.fromBotName ?? edge.from.replace(/^bot:/, '')
  const toName = edge.toBotName ?? edge.to.replace(/^bot:/, '')
  const timeText = edge.latestAt
    ? formatRelativeTime(edge.latestAt, snapshot?.generatedAt, locale)
    : ''

  const relatedTaskChips: string[] = []
  if (snapshot && edge.relatedTaskIds && edge.relatedTaskIds.length > 0) {
    for (const tid of edge.relatedTaskIds.slice(0, 4)) {
      const tg = snapshot.taskGraphs[tid]
      if (!tg) continue
      const chipText = tg.itemNumber ? `#${tg.itemNumber}` : tg.title.slice(0, 14)
      relatedTaskChips.push(`<span class="cross-pop-task-chip">${escapeHtml(chipText)}</span>`)
    }
  }

  crossPopoverEl.dataset.crossKind = relKind
  crossPopoverEl.innerHTML = `
    <div class="cross-pop-head">
      <span class="cross-pop-badge" data-cross-kind="${escapeHtml(relKind)}">${escapeHtml(relLabel + countBadge)}</span>
      ${timeText ? `<span class="cross-pop-time">${escapeHtml(timeText)}</span>` : ''}
    </div>
    <div class="cross-pop-route">
      <span>${escapeHtml(fromName)}</span>
      <span class="cross-pop-arrow" aria-hidden="true">→</span>
      <span>${escapeHtml(toName)}</span>
    </div>
    <div class="cross-pop-subject">${escapeHtml(edge.subject ?? relLabel)}</div>
    <div class="cross-pop-tasks">
      ${relatedTaskChips.join('')}
      <span class="cross-pop-hint">${escapeHtml(t(locale, 'crossPopoverHint'))}</span>
    </div>
  `
  crossPopoverEl.setAttribute('aria-hidden', 'false')

  const popRect = crossPopoverEl.getBoundingClientRect()
  const popW = popRect.width || 312
  const popH = popRect.height || 128
  const vw = window.innerWidth || 1280
  const vh = window.innerHeight || 800
  const margin = 12

  let left = anchorRect.right + 14
  if (left + popW > vw - margin) {
    left = Math.max(margin, anchorRect.left - popW - 14)
  }
  const midY = (anchorRect.top + anchorRect.bottom) / 2
  const top = Math.max(margin + 52, Math.min(vh - popH - margin, midY - popH / 2))

  crossPopoverEl.style.left = `${Math.round(left)}px`
  crossPopoverEl.style.top = `${Math.round(top)}px`
  crossPopoverEl.classList.add('visible')
}

function setHoveredCrossEdge(
  edgeId: string | null,
  anchorRect?: DOMRect | { left: number; top: number; right: number; bottom: number }
): void {
  if (hoveredCrossEdgeId === edgeId && (!edgeId || !anchorRect)) return
  hoveredCrossEdgeId = edgeId
  if (!edgeId || !currentUnifiedGraph) {
    hideCrossPopover()
    updateFocusHighlight()
    return
  }
  const edge = currentUnifiedGraph.edges.find(
    (e) => e.id === edgeId && e.category === 'cross_bot_corridor'
  )
  if (!edge) {
    hoveredCrossEdgeId = null
    hideCrossPopover()
    updateFocusHighlight()
    return
  }
  tooltip.hide(false)
  qaPopover.hide()
  updateFocusHighlight()
  if (anchorRect) {
    showCrossPopoverForEdge(edge, anchorRect)
  }
}

// ==================== Lineage & Cross-Bot Spotlight Highlighting ====================

function collectCrossCollabFocus(
  edge: UnifiedEdge,
  g: UnifiedCanvasGraph
): { nodeIds: Set<string>; edgeIds: Set<string> } {
  const nodeIds = new Set<string>([edge.from, edge.to])
  const edgeIds = new Set<string>([edge.id])
  const relatedTasks = new Set<string>(edge.relatedTaskIds ?? [])
  if (edge.primaryTaskId) relatedTasks.add(edge.primaryTaskId)

  for (const task of g.tasks) {
    if (relatedTasks.has(task.taskId)) {
      nodeIds.add(task.id)
    }
  }
  for (const cn of g.chainNodes) {
    if (relatedTasks.has(cn.taskId)) {
      nodeIds.add(cn.id)
    }
  }
  for (const e of g.edges) {
    if (e.category === 'owns' && e.taskId && relatedTasks.has(e.taskId)) {
      edgeIds.add(e.id)
    } else if (e.category === 'chain' && e.taskId && relatedTasks.has(e.taskId)) {
      edgeIds.add(e.id)
    }
  }
  return { nodeIds, edgeIds }
}

function collectLineage(
  startId: string,
  edges: readonly UnifiedEdge[]
): { nodeIds: Set<string>; edgeIds: Set<string> } {
  const nodeIds = new Set<string>([startId])
  const edgeIds = new Set<string>()

  // 1. Traverse upstream (Task -> Bot, Worker -> Task -> Bot)
  const upQueue = [startId]
  const upVisited = new Set<string>([startId])
  while (upQueue.length > 0) {
    const curr = upQueue.shift()!
    for (const e of edges) {
      if (e.category === 'cross_bot_corridor') continue
      if (e.to === curr) {
        edgeIds.add(e.id)
        nodeIds.add(e.from)
        if (!upVisited.has(e.from)) {
          upVisited.add(e.from)
          upQueue.push(e.from)
        }
      }
    }
  }

  // 2. Traverse downstream (Bot -> Tasks -> Chains)
  const downQueue = [startId]
  const downVisited = new Set<string>([startId])
  while (downQueue.length > 0) {
    const curr = downQueue.shift()!
    for (const e of edges) {
      if (e.category === 'cross_bot_corridor') continue
      if (e.from === curr) {
        edgeIds.add(e.id)
        nodeIds.add(e.to)
        if (!downVisited.has(e.to)) {
          downVisited.add(e.to)
          downQueue.push(e.to)
        }
      }
    }
  }

  // 3. When hovering/selecting a Bot directly, also light up its direct cross-Bot corridor arcs & peer Bots!
  if (startId.startsWith('bot:')) {
    for (const e of edges) {
      if (e.category !== 'cross_bot_corridor') continue
      if (e.from === startId || e.to === startId) {
        edgeIds.add(e.id)
        nodeIds.add(e.from)
        nodeIds.add(e.to)
      }
    }
  }

  return { nodeIds, edgeIds }
}

function updateFocusHighlight(): void {
  const g = currentUnifiedGraph
  const selectedTopId = resolveTopNodeId(g, selectedNodeId)

  let lin: { nodeIds: Set<string>; edgeIds: Set<string> } | null = null
  if (hoveredCrossEdgeId && g) {
    const crossEdge = g.edges.find(
      (e) => e.id === hoveredCrossEdgeId && e.category === 'cross_bot_corridor'
    )
    if (crossEdge) {
      lin = collectCrossCollabFocus(crossEdge, g)
    }
  }
  if (!lin) {
    const rawFocusId = hoveredNodeId ?? selectedNodeId
    const focusId = resolveTopNodeId(g, rawFocusId)
    lin = focusId && g ? collectLineage(focusId, g.edges) : null
  }

  for (const el of nodesLayer.querySelectorAll<HTMLElement>('.g-node')) {
    const id = el.dataset.nodeId ?? ''
    const isDirectSelected = id === selectedNodeId
    const hasInnerSelected = !isDirectSelected && id === selectedTopId && Boolean(selectedNodeId)
    el.classList.toggle('selected', isDirectSelected)
    el.classList.toggle('has-inner-selected', hasInnerSelected)
    if (!lin) {
      el.classList.remove('dimmed', 'highlighted')
    } else if (lin.nodeIds.has(id)) {
      el.classList.remove('dimmed')
      el.classList.add('highlighted')
    } else {
      el.classList.add('dimmed')
      el.classList.remove('highlighted')
    }
  }

  for (const inner of nodesLayer.querySelectorAll<HTMLElement>('[data-inner-node-id]')) {
    const innerId = inner.dataset.innerNodeId ?? ''
    inner.classList.toggle('selected', innerId === selectedNodeId)
  }

  for (const grp of edgesLayer.querySelectorAll<SVGGElement>('.edge-group')) {
    const id = grp.dataset.edgeId ?? ''
    if (!lin) {
      grp.classList.remove('dimmed', 'highlighted')
    } else if (lin.edgeIds.has(id)) {
      grp.classList.remove('dimmed')
      grp.classList.add('highlighted')
    } else {
      grp.classList.add('dimmed')
      grp.classList.remove('highlighted')
    }
  }

  for (const pill of edgeLabelsLayer.querySelectorAll<HTMLElement>('.edge-label-pill')) {
    const id = pill.dataset.edgeId ?? ''
    if (!lin) {
      pill.classList.remove('dimmed', 'highlighted')
    } else if (lin.edgeIds.has(id)) {
      pill.classList.remove('dimmed')
      pill.classList.add('highlighted')
    } else {
      pill.classList.add('dimmed')
      pill.classList.remove('highlighted')
    }
  }

  if (g) {
    const litBotIds = new Set<string>()
    if (lin) {
      for (const b of g.bots) {
        if (lin.nodeIds.has(b.id)) litBotIds.add(b.botId)
      }
      for (const tItem of g.tasks) {
        if (lin.nodeIds.has(tItem.id)) litBotIds.add(tItem.botId)
      }
      for (const cn of g.chainNodes) {
        if (lin.nodeIds.has(cn.id)) litBotIds.add(cn.botId)
      }
    }
    for (const band of lanesLayer.querySelectorAll<HTMLElement>('.bot-band')) {
      const botId = band.dataset.bandBot ?? ''
      if (!lin) {
        band.classList.remove('dimmed', 'highlighted')
      } else if (litBotIds.has(botId)) {
        band.classList.remove('dimmed')
        band.classList.add('highlighted')
      } else {
        band.classList.add('dimmed')
        band.classList.remove('highlighted')
      }
    }
  }
}

// ==================== SVG Helpers & Edge Geometry ====================

function sharedSvgDefs(): string {
  return `
    <defs>
      <filter id="glow-dot" x="-80%" y="-80%" width="260%" height="260%">
        <feGaussianBlur stdDeviation="2.1" result="blur"></feGaussianBlur>
        <feMerge>
          <feMergeNode in="blur"></feMergeNode>
          <feMergeNode in="SourceGraphic"></feMergeNode>
        </feMerge>
      </filter>
      <marker id="arr-flow" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
        <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="var(--edge-flow)"></path>
      </marker>
      <marker id="arr-flow-active" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.2" markerHeight="6.2" orient="auto-start-reverse">
        <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="var(--edge-flow-active)"></path>
      </marker>
      <marker id="arr-followup" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
        <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="var(--edge-followup)"></path>
      </marker>
      <marker id="arr-subworker" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
        <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="var(--edge-subworker)"></path>
      </marker>
      <marker id="arr-subagent" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
        <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="var(--edge-subagent)"></path>
      </marker>
      <marker id="arr-handoff" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
        <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="var(--edge-handoff)"></path>
      </marker>
      <marker id="arr-sync" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
        <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="var(--edge-sync)"></path>
      </marker>
      <marker id="arr-question" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
        <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="var(--edge-question)"></path>
      </marker>
    </defs>
  `
}

function edgeColorVar(kind: GraphEdge['kind']): string {
  switch (kind) {
    case 'follow_up':
    case 'retry':
      return 'var(--edge-followup)'
    case 'sub_worker':
      return 'var(--edge-subworker)'
    case 'subagent':
      return 'var(--edge-subagent)'
    case 'cross_bot_handoff':
      return 'var(--edge-handoff)'
    case 'cross_bot_sync':
      return 'var(--edge-sync)'
    case 'cross_bot_question':
      return 'var(--edge-question)'
    default:
      return 'var(--edge-flow-active)'
  }
}

function markerForKind(kind: GraphEdge['kind'], isActiveFlow = false): string {
  switch (kind) {
    case 'follow_up':
    case 'retry':
      return 'url(#arr-followup)'
    case 'sub_worker':
      return 'url(#arr-subworker)'
    case 'subagent':
      return 'url(#arr-subagent)'
    case 'cross_bot_handoff':
      return 'url(#arr-handoff)'
    case 'cross_bot_sync':
      return 'url(#arr-sync)'
    case 'cross_bot_question':
      return 'url(#arr-question)'
    case 'owns':
      return isActiveFlow ? 'url(#arr-flow-active)' : ''
    default:
      return isActiveFlow ? 'url(#arr-flow-active)' : 'url(#arr-flow)'
  }
}

function buildUnifiedEdgePath(
  edge: UnifiedEdge,
  from: FitBox,
  to: FitBox
): { d: string; labelX: number; labelY: number; anchorDot?: { x: number; y: number } } {
  // 1. Col 1 Bot -> Col 2 Task horizontal tree bus (zero crossing!)
  if (edge.category === 'owns') {
    const x1 = from.x + from.width
    const y1 = from.y + from.height / 2
    const x2 = to.x - 1
    const y2 = to.y + to.height / 2
    if (Math.abs(y2 - y1) <= 2) {
      return { d: `M ${x1} ${y1} L ${x2} ${y2}`, labelX: (x1 + x2) / 2, labelY: y1 }
    }
    const busX = edge.busX ?? x1 + 28
    const dir = y2 > y1 ? 1 : -1
    const r = Math.min(
      10,
      Math.max(3, Math.min(Math.abs(y2 - y1) / 2, Math.abs(busX - x1) / 2, Math.abs(x2 - busX) / 2))
    )
    const d = [
      `M ${x1} ${y1}`,
      `L ${busX - r} ${y1} Q ${busX} ${y1}, ${busX} ${y1 + dir * r}`,
      `L ${busX} ${y2 - dir * r} Q ${busX} ${y2}, ${busX + r} ${y2}`,
      `L ${x2} ${y2}`
    ].join(' ')
    return { d, labelX: busX, labelY: (y1 + y2) / 2 }
  }

  // 2. Left outer corridor cross-Bot collaboration arc (strictly left of Col 1, never pierces cards!)
  if (edge.category === 'cross_bot_corridor') {
    const x1 = from.x
    const y1 = edge.fromPortY ?? from.y + from.height / 2
    const x2 = to.x - 1
    const y2 = edge.toPortY ?? to.y + to.height / 2
    const cx = edge.corridorX ?? Math.max(16, x1 - 72)
    const dir = y2 >= y1 ? 1 : -1
    const r = Math.min(
      12,
      Math.max(4, Math.min(Math.abs(y2 - y1) / 2, Math.abs(x1 - cx) / 2, Math.abs(x2 - cx) / 2))
    )
    const d = [
      `M ${x1} ${y1}`,
      `L ${cx + r} ${y1} Q ${cx} ${y1}, ${cx} ${y1 + dir * r}`,
      `L ${cx} ${y2 - dir * r} Q ${cx} ${y2}, ${cx + r} ${y2}`,
      `L ${x2} ${y2}`
    ].join(' ')
    return {
      d,
      labelX: edge.labelX ?? cx,
      labelY: edge.labelY ?? (y1 + y2) / 2
    }
  }

  // 3. Expanded task execution chain edges
  if (edge.wrapCorridorY !== undefined && edge.wrapTurnX !== undefined) {
    const x1 = from.x + from.width
    const y1 = from.y + from.height / 2
    const x2 = to.x - 1
    const y2 = to.y + to.height / 2
    const turnX = edge.wrapTurnX
    const corrY = edge.wrapCorridorY
    const entryX = Math.max(14, to.x - 22)
    const r = Math.min(
      9,
      Math.max(
        4,
        Math.min(
          Math.abs(corrY - y1) / 2,
          Math.abs(y2 - corrY) / 2,
          Math.abs(turnX - x1) / 2,
          Math.abs(x2 - entryX) / 2
        )
      )
    )
    const d = [
      `M ${x1} ${y1}`,
      `L ${turnX - r} ${y1} Q ${turnX} ${y1}, ${turnX} ${y1 + r}`,
      `L ${turnX} ${corrY - r} Q ${turnX} ${corrY}, ${turnX - r} ${corrY}`,
      `L ${entryX + r} ${corrY} Q ${entryX} ${corrY}, ${entryX} ${corrY + r}`,
      `L ${entryX} ${y2 - r} Q ${entryX} ${y2}, ${entryX + r} ${y2}`,
      `L ${x2} ${y2}`
    ].join(' ')
    return { d, labelX: (entryX + turnX) / 2, labelY: corrY }
  }

  if (edge.anchoredCollapsedGroupId && edge.anchorOffsetY !== undefined) {
    const rawAnchorY = from.y + edge.anchorOffsetY
    const fromMidY = from.y + from.height / 2
    if (edge.kind !== 'flow' && to.y >= from.y + from.height - 2) {
      // Keep the left-border exit clear of the incoming horizontal spine arrow at container midpoint
      const anchorY =
        Math.abs(rawAnchorY - fromMidY) < 16
          ? Math.min(from.y + from.height - 14, fromMidY + 18)
          : rawAnchorY
      const x1 = from.x
      const gutterX = from.x - 14
      const x2 = to.x - 1
      const y2 = to.y + to.height / 2
      const r1 = Math.min(8, Math.max(3, Math.abs(y2 - anchorY) / 2, Math.abs(x1 - gutterX)))
      const r2 = Math.min(11, Math.max(5, (x2 - gutterX) * 0.25, Math.abs(y2 - anchorY) * 0.25))
      const d = [
        `M ${x1} ${anchorY}`,
        `L ${gutterX + r1} ${anchorY} Q ${gutterX} ${anchorY}, ${gutterX} ${anchorY + r1}`,
        `L ${gutterX} ${y2 - r2} Q ${gutterX} ${y2}, ${gutterX + r2} ${y2}`,
        `L ${x2} ${y2}`
      ].join(' ')
      const armStart = from.x + L2_TRUNK_OFFSET_X + 12
      const armEnd = x2 - 8
      return {
        d,
        labelX: (armStart + armEnd) / 2,
        labelY: y2,
        anchorDot: { x: x1, y: anchorY }
      }
    }
    const anchorY = rawAnchorY
    const x1 = from.x + from.width
    const x2 = to.x - 1
    const y2 = to.y + to.height / 2
    if (Math.abs(y2 - anchorY) <= 2) {
      return {
        d: `M ${x1} ${anchorY} L ${x2} ${y2}`,
        labelX: (x1 + x2 - 6) / 2,
        labelY: (anchorY + y2) / 2,
        anchorDot: { x: x1, y: anchorY }
      }
    }
    const dx = Math.max(24, Math.abs(x2 - x1) * 0.45)
    return {
      d: `M ${x1} ${anchorY} C ${x1 + dx} ${anchorY}, ${x2 - dx} ${y2}, ${x2} ${y2}`,
      labelX: (x1 + x2 - 6) / 2,
      labelY: (anchorY + y2) / 2,
      anchorDot: { x: x1, y: anchorY }
    }
  }

  if ((edge.kind !== 'flow' || edge.parallelWorker) && to.y >= from.y + from.height - 2) {
    const trunkX = from.x + L2_TRUNK_OFFSET_X
    const y1 = from.y + from.height
    const x2 = to.x - 1
    const y2 = to.y + to.height / 2
    const r = Math.min(11, Math.max(5, (x2 - trunkX) * 0.25, (y2 - y1) * 0.25))
    const d = `M ${trunkX} ${y1} L ${trunkX} ${y2 - r} Q ${trunkX} ${y2}, ${trunkX + r} ${y2} L ${x2} ${y2}`
    const armStart = trunkX + r + 2
    const armEnd = x2 - 8
    return { d, labelX: (armStart + armEnd) / 2, labelY: y2 }
  }

  const x1 = from.x + from.width
  const y1 = from.y + from.height / 2
  const x2 = to.x - 1
  const y2 = to.y + to.height / 2
  if (Math.abs(y2 - y1) <= 2) {
    return { d: `M ${x1} ${y1} L ${x2} ${y2}`, labelX: (x1 + x2 - 6) / 2, labelY: (y1 + y2) / 2 }
  }
  const dx = Math.max(24, Math.abs(x2 - x1) * 0.45)
  const d = `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`
  return { d, labelX: (x1 + x2 - 6) / 2, labelY: (y1 + y2) / 2 }
}

function nodeIconSvg(node: GraphNode): string {
  return renderNodeIcon(node, 13.5)
}

// ==================== Node Renderers (Col 1 Bot / Col 2 Task / Col 3+ Chain) ====================

function chevronIconSvg(expanded: boolean, size = 12): string {
  const path = expanded ? 'M6 9l6 6 6-6' : 'M9 6l6 6-6 6'
  return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>`
}

function renderBotCard(bot: UnifiedBotNode): string {
  const locale = getLocale()
  const effectiveStatus = bot.isSnoozedOnly ? 'snoozed' : bot.status
  const pulseCls =
    bot.status === 'working'
      ? 'pulse'
      : bot.status === 'needs_you' && !bot.isSnoozedOnly
        ? 'pulse-amber'
        : ''
  const classes = [
    'g-node',
    'kind-tree-bot',
    bot.isIdle ? 'is-idle' : '',
    bot.isSnoozedOnly ? 'is-snoozed-only' : '',
    bot.isCollapsed ? 'is-collapsed' : '',
    bot.status === 'working' ? 'is-current' : '',
    bot.isSearchMatch ? 'is-search-match' : '',
    bot.id === selectedNodeId ? 'selected' : ''
  ]
    .filter(Boolean)
    .join(' ')

  const countHtml =
    bot.totalVisibleTasks > 0
      ? `<span class="tree-bot-count">${bot.totalVisibleTasks}</span>`
      : ''

  const rightControl = bot.isIdle
    ? `<span class="tree-idle-badge">${escapeHtml(t(locale, 'idleBadge'))}</span>`
    : `<button type="button"
               class="tree-toggle-btn"
               data-toggle-bot-collapse="${escapeHtml(bot.botId)}"
               aria-expanded="${String(!bot.isCollapsed)}"
               title="${escapeHtml(bot.isCollapsed ? t(locale, 'botExpandTasksTitle') : t(locale, 'botCollapseTasksTitle'))}">${chevronIconSvg(!bot.isCollapsed, 13)}</button>`

  const botStatusIconHtml = bot.isSnoozedOnly
    ? renderSemanticSvg('status_snoozed', { size: 13 })
    : renderStatusIcon(bot.status, 13)

  return `
    <div class="${classes}"
         data-node-id="${escapeHtml(bot.id)}"
         data-tree-kind="bot"
         data-bot-id="${escapeHtml(bot.botId)}"
         data-status="${escapeHtml(bot.status)}"
         style="left: ${bot.x}px; top: ${bot.y}px; width: ${bot.width}px; height: ${bot.height}px;">
      <div class="tree-bot-row">
        <span class="tree-bot-avatar" data-status="${escapeHtml(effectiveStatus)}">${escapeHtml(botInitials(bot.botName))}</span>
        <div class="tree-bot-info">
          <div class="tree-bot-name-line">
            <span class="st-ico-wrap ${pulseCls}" data-status="${escapeHtml(effectiveStatus)}">${botStatusIconHtml}</span>
            <span class="tree-bot-name" title="${escapeHtml(bot.botName)}">${escapeHtml(bot.botName)}</span>
            ${countHtml}
          </div>
          <div class="tree-bot-sub">${escapeHtml(bot.summaryText)}</div>
        </div>
        ${rightControl}
      </div>
    </div>
  `
}

function renderTaskCard(task: UnifiedTaskNode): string {
  const locale = getLocale()
  const nowMs = snapshot?.generatedAt ?? Date.now()
  const isSnoozed =
    task.status === 'needs_you' &&
    Boolean(task.isSnoozed) &&
    typeof task.snoozedUntil === 'number'
  const pulseCls =
    task.status === 'working'
      ? 'pulse'
      : task.status === 'needs_you' && !isSnoozed
        ? 'pulse-amber'
        : ''
  const numText = task.itemNumber ? `#${task.itemNumber}` : t(locale, 'sessionBadge')
  const relTime = formatRelativeTime(task.updatedAt, snapshot?.generatedAt, locale)
  const classes = [
    'g-node',
    'kind-tree-task',
    isSnoozed ? 'is-snoozed' : '',
    task.isExpanded ? 'is-expanded' : '',
    task.isCurrent ? 'is-current' : '',
    task.isSearchMatch ? 'is-search-match' : '',
    task.id === selectedNodeId ? 'selected' : ''
  ]
    .filter(Boolean)
    .join(' ')

  const badges: string[] = []
  if (task.crossBotKinds.includes('handoff')) {
    badges.push(`<span class="tree-mini-pill kind-handoff">${escapeHtml(crossRelationLabel('handoff', locale))}</span>`)
  }
  if (task.crossBotKinds.includes('sync_back')) {
    const syncFull = crossRelationLabel('sync_back', locale)
    const syncShort = locale === 'en' ? 'Sync' : syncFull
    badges.push(`<span class="tree-mini-pill kind-sync" title="${escapeHtml(syncFull)}">${escapeHtml(syncShort)}</span>`)
  }
  if (task.crossBotKinds.includes('question')) {
    badges.push(`<span class="tree-mini-pill kind-question">${escapeHtml(crossRelationLabel('question', locale))}</span>`)
  }
  if (task.crossBotKinds.includes('cross_chat') && badges.length < 2) {
    badges.push(`<span class="tree-mini-pill kind-cross-chat">${escapeHtml(t(locale, 'crossChatBadge'))}</span>`)
  }
  if (task.hasMrLink && badges.length < 2) {
    badges.push(`<span class="tree-mini-pill kind-mr">${escapeHtml(t(locale, 'mrMiniBadge'))}</span>`)
  }

  const detailBtnHtml = task.isExpanded
    ? `<button type="button" class="task-detail-btn" data-open-task-detail="${escapeHtml(task.taskId)}" title="${escapeHtml(t(locale, 'taskDetailTitle'))}">${escapeHtml(t(locale, 'taskDetailBtn'))}</button>`
    : ''

  const expandBtnText = task.isExpanded ? t(locale, 'taskExpandedBtn') : task.expandHint

  const headLeftHtml = isSnoozed
    ? `
      <span class="st-ico-wrap" data-status="snoozed">${renderSemanticSvg('status_snoozed', { size: 13 })}</span>
      <span class="node-num">${escapeHtml(numText)}</span>
    `
    : `
      <span class="st-ico-wrap ${pulseCls}" data-status="${escapeHtml(task.status)}">${renderStatusIcon(task.status, 13)}</span>
      <span class="node-num">${escapeHtml(numText)}</span>
      <span class="tree-task-status" data-status="${escapeHtml(task.status)}">${escapeHtml(statusLabel(task.status, locale))}</span>
    `

  const headRightHtml =
    isSnoozed && task.snoozedUntil !== undefined
      ? `<span class="tree-snooze-pill" title="${escapeHtml(formatSnoozeHoverTitle(task.snoozedUntil, nowMs, locale))}">${escapeHtml(formatSnoozeBadgeLabel(task.snoozedUntil, nowMs, locale))}</span>`
      : `<span class="tree-task-time">${escapeHtml(relTime)}</span>`

  return `
    <div class="${classes}"
         data-node-id="${escapeHtml(task.id)}"
         data-tree-kind="task"
         data-task-id="${escapeHtml(task.taskId)}"
         data-status="${escapeHtml(task.status)}"
         ${isSnoozed ? 'data-snoozed="true"' : ''}
         style="left: ${task.x}px; top: ${task.y}px; width: ${task.width}px; height: ${task.height}px;">
      <div class="tree-task-head">
        <span class="tree-task-head-left">
          ${headLeftHtml}
        </span>
        ${headRightHtml}
      </div>
      <div class="tree-task-title" title="${escapeHtml(task.title)}">${escapeHtml(task.title)}</div>
      <div class="tree-task-foot">
        <span class="tree-task-badges">
          ${badges.slice(0, 2).join('')}
        </span>
        <span class="tree-task-actions">
          ${detailBtnHtml}
          <button type="button"
                  class="task-expand-btn ${task.isExpanded ? 'expanded' : ''}"
                  data-toggle-task-expand="${escapeHtml(task.taskId)}"
                  aria-expanded="${String(task.isExpanded)}"
                  title="${escapeHtml(task.isExpanded ? t(locale, 'taskCollapseTitle') : t(locale, 'taskExpandTitle'))}">${chevronIconSvg(task.isExpanded, 11)}<span>${escapeHtml(expandBtnText)}</span></button>
        </span>
      </div>
    </div>
  `
}

function workerRoleIconSvg(role: WorkerRole | undefined, size = 11.5): string {
  return renderWorkerRoleIcon(role, size)
}

function handoffHeaderIconSvg(size = 13): string {
  return renderSemanticSvg('session_handoff', { size })
}

function formatWorkerBadgeText(
  index: number,
  role: WorkerRole | undefined,
  locale: ResolvedLocale,
  includeDevLabel = false
): string {
  if (role === 'review') {
    return `W${index} · ${t(locale, 'workerRoleReview')}`
  }
  if (role === 'release') {
    return `W${index} · ${t(locale, 'workerRoleRelease')}`
  }
  if (includeDevLabel) {
    return `W${index} · ${t(locale, 'workerRoleDev')}`
  }
  return `W${index}`
}

function renderStepInteractionBadges(
  s: GraphNode,
  locale: ResolvedLocale,
  maxPills?: number
): string {
  const pills: string[] = []
  const midCnt = s.midRunMsgCount ?? s.midRunMessages?.length ?? 0
  if (midCnt > 0) {
    const label =
      locale === 'en'
        ? `+${midCnt} ${pluralEn(midCnt, 'msg')}`
        : `${t(locale, 'midRunBadgePrefix')} ×${midCnt}`
    pills.push(
      `<span class="step-ibadge is-midmsg" data-midmsg-tip="true" data-step-node-id="${escapeHtml(s.id)}" tabindex="0">${renderSemanticSvg('event_mid_msg', { size: 10.5 })}<span>${escapeHtml(label)}</span></span>`
    )
  }

  const askCnt = s.workerAskCount ?? s.workerAsks?.length ?? 0
  if (askCnt > 0) {
    const hasPendingAsk = Boolean(s.workerAsks?.some((a) => a.status === 'pending'))
    const label = hasPendingAsk
      ? t(locale, 'workerAskPending')
      : askCnt > 1
        ? `${t(locale, 'workerAskAnswered')} ×${askCnt}`
        : t(locale, 'workerAskAnswered')
    const checkSvg = !hasPendingAsk
      ? `<svg class="ibadge-check" viewBox="0 0 12 12" width="9.5" height="9.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.4 6.4 5 9 9.7 3.4"/></svg>`
      : `<span class="ibadge-pulse-dot" aria-hidden="true"></span>`
    pills.push(
      `<span class="step-ibadge is-ask ${hasPendingAsk ? 'is-pending' : 'is-answered'}" data-ask-tip="true" data-step-node-id="${escapeHtml(s.id)}" tabindex="0">${renderSemanticSvg('event_worker_ask', { size: 10.5 })}<span>${escapeHtml(label)}</span>${checkSvg}</span>`
    )
  }

  const escCnt = s.escalationCount ?? s.escalations?.length ?? 0
  if (escCnt > 0) {
    const allRecovered =
      s.escalations && s.escalations.length > 0
        ? s.escalations.every((e) => e.recovered)
        : s.status === 'done'
    const iconId = allRecovered ? 'event_recovered' : 'event_escalated'
    const cls = allRecovered ? 'is-recovered' : 'is-escalated'
    const label = allRecovered
      ? t(locale, 'escalationRecoveredBadge')
      : t(locale, 'escalationActiveBadge')
    pills.push(
      `<span class="step-ibadge ${cls}" data-esc-tip="true" data-step-node-id="${escapeHtml(s.id)}" tabindex="0">${renderSemanticSvg(iconId, { size: 10.5 })}<span>${escapeHtml(label)}</span></span>`
    )
  }

  if (s.isRetry) {
    pills.push(
      `<span class="step-ibadge is-retry">${renderSemanticSvg('event_retry', { size: 10 })}<span>${escapeHtml(t(locale, 'retryBadge'))}</span></span>`
    )
  }

  if (s.gateInfo) {
    const isPending = s.gateInfo.status === 'pending'
    const label = isPending ? t(locale, 'gateBadgePending') : t(locale, 'gateBadgeResolved')
    pills.push(
      `<span class="step-ibadge is-gate ${isPending ? 'is-pending' : 'is-resolved'}" data-gate-tip="true" data-step-node-id="${escapeHtml(s.id)}" tabindex="0">${renderSemanticSvg('trigger_gate', { size: 10.5 })}<span>${escapeHtml(label)}</span></span>`
    )
  }

  if (maxPills !== undefined && pills.length > maxPills) {
    const overflow = pills.length - maxPills
    return `${pills.slice(0, maxPills).join('')}<span class="step-ibadge is-more">+${overflow}</span>`
  }

  return pills.join('')
}

function renderWorkerContainerNode(
  node: GraphNode,
  anchoredGroupCounts?: ReadonlyMap<string, number>
): string {
  const locale = getLocale()
  const isEn = locale === 'en'
  const items = node.containerItems ?? []
  const stepCount = node.workerStepsCount ?? items.filter((i) => i.kind === 'step').length
  const durText = node.durationMs ? formatDuration(node.durationMs) : ''
  const pulseClass = node.status === 'working' ? 'pulse' : ''
  const isDirectSelected = node.id === selectedNodeId
  const collabMode = node.workerCollabMode ?? 'single_session'
  const isPingPong = collabMode === 'pingpong_handoff' && (node.workerSessions?.length ?? 0) >= 2
  const isSingleSession = collabMode === 'single_session'
  const isMultiDistinctBox =
    (collabMode === 'serial_relay' || collabMode === 'parallel_workers') &&
    node.workerIndex !== undefined
  const containerSlot = isMultiDistinctBox
    ? getWorkerVisualSlot(node.workerIndex, node.workerRole)
    : undefined

  const classes = [
    'g-node',
    'kind-worker',
    'kind-worker-container',
    isPingPong ? 'is-pingpong-handoff' : '',
    isMultiDistinctBox ? 'is-indexed-worker' : '',
    node.isCurrent ? 'is-current' : '',
    node.workerIsFolded ? 'is-folded' : '',
    isDirectSelected ? 'selected' : ''
  ]
    .filter(Boolean)
    .join(' ')

  const workerSessions = node.workerSessions ?? []
  const headerTitle = isPingPong
    ? isEn
      ? `${t(locale, 'workerHandoffHeaderPrefix')} · ${workerSessions.length} Workers`
      : `${t(locale, 'workerHandoffHeaderPrefix')} · ${workerSessions.length} Worker`
    : isMultiDistinctBox
      ? node.workerGroupLabel ?? t(locale, 'workerContainerDefaultTitle')
      : node.workerGroupLabel
        ? `Worker · ${node.workerGroupLabel}`
        : t(locale, 'workerContainerDefaultTitle')

  const countPillText = isSingleSession
    ? formatSingleSessionCountLabel(locale, stepCount)
    : isEn
      ? `${stepCount} ${pluralEn(stepCount, 'step')}`
      : `${stepCount} 轮`

  const countPillHtml = isSingleSession
    ? `<span class="wc-count-pill is-single-session-pill"
             data-session-badge="true"
             data-node-id="${escapeHtml(node.id)}"
             data-session-short="${escapeHtml(node.shortSessionId ?? '')}"
             data-session-worktree="${escapeHtml(node.workerGroupLabel ?? '')}"
             data-session-steps="${stepCount}"
             data-session-dur="${escapeHtml(durText)}"
             tabindex="0">${renderSemanticSvg('session_single', { size: 10.5 })}<span>${escapeHtml(countPillText)}</span></span>`
    : `<span class="wc-count-pill">${escapeHtml(countPillText)}</span>`

  const remoteBadgeHtml = node.remoteHost
    ? `<span class="wc-remote-badge" title="${escapeHtml(`${t(locale, 'remoteBadgePrefix')}: ${node.remoteHost}`)}">${renderSemanticSvg('trigger_remote', { size: 10.5 })}<span>${escapeHtml(`${t(locale, 'remoteBadgePrefix')} · ${node.remoteHost}`)}</span></span>`
    : ''

  const multiHeaderBadgeHtml =
    isMultiDistinctBox && node.workerIndex !== undefined
      ? `<span class="wc-worker-tag"
               data-w-slot="${containerSlot}"
               data-worker-tip="true"
               data-worker-container-id="${escapeHtml(node.id)}"
               data-worker-session-key="${escapeHtml(node.workerSessionKey ?? '')}"
               tabindex="0">${workerRoleIconSvg(node.workerRole, 11)}<span>${escapeHtml(
                 formatWorkerBadgeText(node.workerIndex, node.workerRole, locale, false)
               )}</span></span>`
      : ''

  const collapseMiddleBtnHtml =
    node.workerCanFold && !node.workerIsFolded
      ? `<button type="button"
                 class="wc-collapse-btn"
                 data-collapse-worker-container="${escapeHtml(node.id)}"
                 title="${escapeHtml(t(locale, 'workerCollapseMiddleTitle'))}">${escapeHtml(t(locale, 'workerCollapseMiddle'))}</button>`
      : ''

  const sessionLegendHtml = isPingPong
    ? `
      <div class="wc-legend-bar" aria-label="${escapeHtml(t(locale, 'workerHandoffHeaderPrefix'))}">
        ${workerSessions
          .map((sess) => {
            const slot = getWorkerVisualSlot(sess.index, sess.role)
            const chipLabel = formatWorkerBadgeText(sess.index, sess.role, locale, true)
            return `
              <span class="wc-legend-chip"
                    data-worker-legend="true"
                    data-worker-container-id="${escapeHtml(node.id)}"
                    data-worker-session-key="${escapeHtml(sess.sessionKey)}"
                    data-w-slot="${slot}"
                    tabindex="0">
                ${workerRoleIconSvg(sess.role, 10.5)}
                <span>${escapeHtml(chipLabel)}</span>
                <span class="wc-legend-cnt">${sess.stepCount}</span>
              </span>
            `
          })
          .join('')}
      </div>
    `
    : ''

  const renderInnerItem = (item: WorkerContainerItem): string => {
    if (item.kind === 'collapsed_group') {
      const foldLabel = formatWorkerFoldPillLabel(
        locale,
        item.hiddenStepCount,
        item.hiddenQaCount,
        item.hiddenWorkerCount,
        {
          hiddenMidMsgCount: item.hiddenMidMsgCount,
          hiddenAskCount: item.hiddenAskCount,
          hiddenEscalationCount: item.hiddenEscalationCount
        }
      )
      const anchoredCnt = anchoredGroupCounts?.get(item.id) ?? 0
      const hasAnchored = anchoredCnt > 0
      return `
        <button type="button"
                class="wc-fold-pill ${hasAnchored ? 'has-anchored-edge' : ''}"
                data-expand-worker-container="${escapeHtml(node.id)}"
                data-collapsed-group-id="${escapeHtml(item.id)}"
                title="${escapeHtml(t(locale, 'workerExpandMiddleTitle'))}">
          ${hasAnchored ? '<span class="wc-fold-anchor-dot" aria-hidden="true"></span>' : ''}
          <span class="wc-fold-pill-text">${escapeHtml(foldLabel)}</span>
        </button>
      `
    }

    if (item.kind === 'step') {
      const s = item.node
      const sDur = s.durationMs ? formatDuration(s.durationMs) : ''
      const sPulse = s.status === 'working' ? 'pulse' : ''
      const isStepSel = s.id === selectedNodeId
      const isStepCurrent = s.status === 'working'
      const isSearchHit = Boolean(item.isSearchMatch)
      const stepSlot = isPingPong ? getWorkerVisualSlot(s.workerIndex, s.workerRole) : undefined
      const isSwitch = isPingPong && Boolean(s.isSessionSwitch)
      const isNew = isPingPong && Boolean(s.isNewWorker)
      const stepChipHtml =
        isPingPong && s.workerIndex !== undefined
          ? `<span class="wc-step-wchip"
                   data-worker-tip="true"
                   data-worker-container-id="${escapeHtml(node.id)}"
                   data-worker-session-key="${escapeHtml(s.workerSessionKey ?? '')}"
                   data-step-node-id="${escapeHtml(s.id)}"
                   data-w-slot="${stepSlot}"
                   tabindex="0">${workerRoleIconSvg(s.workerRole, 10.5)}<span>W${s.workerIndex}</span></span>`
          : ''
      const newBadgeText =
        s.workerRole === 'review' ? t(locale, 'workerNewReviewBadge') : t(locale, 'workerNewBadge')
      const newBadgeHtml = isNew
        ? `<span class="wc-step-new-tag" data-w-slot="${stepSlot}">${renderSemanticSvg('session_new', { size: 9.5 })}<span>${escapeHtml(newBadgeText)}</span></span>`
        : ''
      const ibadgesHtml = renderStepInteractionBadges(s, locale)
      const hasIbadges = ibadgesHtml.length > 0
      return `
        <button type="button"
                class="wc-step ${hasIbadges ? 'has-badges' : ''} ${isStepSel ? 'selected' : ''} ${isStepCurrent ? 'is-current' : ''} ${isSearchHit ? 'is-search-match' : ''} ${isSwitch ? 'is-session-switch' : ''}"
                data-inner-node-id="${escapeHtml(s.id)}"
                data-status="${escapeHtml(s.status)}"
                ${s.workerSessionKey ? `data-worker-session-key="${escapeHtml(s.workerSessionKey)}"` : ''}
                ${stepSlot ? `data-w-slot="${stepSlot}"` : ''}
                title="${escapeHtml(s.title)}">
          <span class="wc-step-main">
            ${stepChipHtml}
            <span class="wc-step-idx">#${item.index}</span>
            <span class="wc-step-title">${escapeHtml(s.title)}</span>
            <span class="wc-step-right">
              ${newBadgeHtml}
              ${isStepCurrent ? `<span class="wc-step-live">${escapeHtml(t(locale, 'stepLiveTag'))}</span>` : ''}
              <span class="st-ico-wrap ${sPulse}" data-status="${escapeHtml(s.status)}">${renderStatusIcon(s.status, 12.5)}</span>
              ${sDur ? `<span class="wc-step-dur">${escapeHtml(sDur)}</span>` : ''}
            </span>
          </span>
          ${hasIbadges ? `<span class="wc-step-badges">${ibadgesHtml}</span>` : ''}
        </button>
      `
    }

    const q = item.node
    const qaStatus = q.qaStatus ?? (q.status === 'needs_you' ? 'pending' : 'answered')
    const isPending = qaStatus === 'pending'
    const isSnoozedQa = isPending && Boolean(q.isSnoozed) && typeof q.snoozedUntil === 'number'
    const roundCount = q.qaRounds?.length ?? q.eventCount ?? 1
    const isQaSel = q.id === selectedNodeId
    const isSearchHit = Boolean(item.isSearchMatch)
    const nowMs = snapshot?.generatedAt ?? Date.now()

    const compactLabel = formatQaCompactLabel(qaStatus, roundCount, locale)
    const pillLabelText = isSnoozedQa ? t(locale, 'snoozedStatusLabel') : compactLabel.text
    const leadingMarker = isSnoozedQa
      ? ''
      : isPending
        ? `<span class="st-ico-wrap pulse-amber" data-status="needs_you" aria-hidden="true">${renderStatusIcon('needs_you', 11.5)}</span>`
        : ''
    const countHtml = compactLabel.countText
      ? `<span class="qa-pill-count">${escapeHtml(compactLabel.countText)}</span>`
      : ''
    const checkHtml = !isPending
      ? `<svg class="qa-pill-check" viewBox="0 0 16 16" width="10.5" height="10.5" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 8.5 6.5 11.5 12.5 4.5"/></svg>`
      : ''
    const snoozeTitleAttr =
      isSnoozedQa && q.snoozedUntil !== undefined
        ? ` title="${escapeHtml(formatSnoozeHoverTitle(q.snoozedUntil, nowMs, locale))}"`
        : ''
    const ariaLabel = isSnoozedQa && q.snoozedUntil !== undefined
      ? formatSnoozeHoverTitle(q.snoozedUntil, nowMs, locale)
      : isEn
        ? isPending
          ? `Needs you, ${roundCount} Q&A ${pluralEn(roundCount, 'round')}, hover for overview, click for details`
          : `Decided Q&A, ${roundCount} ${pluralEn(roundCount, 'round')}, hover for overview, click for details`
        : isPending
          ? `待拍板，共 ${roundCount} 轮问答，悬浮看概览，点击看详情`
          : `已拍板问答，共 ${roundCount} 轮，悬浮看概览，点击看详情`

    return `
      <div class="wc-qa-wrap">
        <button type="button"
                class="wc-qa-btn qa-pill-trigger ${isSnoozedQa ? 'is-snoozed' : ''} ${isQaSel ? 'selected' : ''} ${isSearchHit ? 'is-search-match' : ''}"
                data-inner-node-id="${escapeHtml(q.id)}"
                data-qa-node-id="${escapeHtml(q.id)}"
                data-qa-status="${escapeHtml(qaStatus)}"
                ${isSnoozedQa ? 'data-snoozed="true"' : ''}
                ${snoozeTitleAttr}
                aria-label="${escapeHtml(ariaLabel)}">
          ${leadingMarker}
          <span class="qa-pill-icon" aria-hidden="true">${nodeIconSvg(q)}</span>
          <span class="qa-pill-label">${escapeHtml(pillLabelText)}</span>
          ${countHtml}
          ${checkHtml}
        </button>
      </div>
    `
  }

  const bodyParts: string[] = []
  for (let i = 0; i < items.length; i += 1) {
    bodyParts.push(renderInnerItem(items[i]))
    if (i < items.length - 1) {
      const curr = items[i]
      const next = items[i + 1]
      if (curr.kind === 'step' && next.kind === 'step') {
        bodyParts.push(`
          <div class="wc-conn wc-conn-step" aria-hidden="true">
            <svg viewBox="0 0 12 12" width="12" height="12" fill="none">
              <path d="M6 0.5V9.5M3.2 6.8L6 9.8L8.8 6.8" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>
            </svg>
          </div>
        `)
      } else if (curr.kind === 'collapsed_group' || next.kind === 'collapsed_group') {
        bodyParts.push(`
          <div class="wc-conn wc-conn-fold" aria-hidden="true">
            <svg viewBox="0 0 12 8" width="12" height="8" fill="none">
              <path d="M6 0V8" stroke="currentColor" stroke-width="1.35" stroke-dasharray="2 2" stroke-linecap="round"/>
            </svg>
          </div>
        `)
      } else if (next.kind === 'qa') {
        bodyParts.push(`
          <div class="wc-conn wc-conn-qa-top" aria-hidden="true">
            <svg viewBox="0 0 12 8" width="12" height="8" fill="none">
              <path d="M6 0V8" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>
            </svg>
          </div>
        `)
      } else {
        bodyParts.push(`
          <div class="wc-conn wc-conn-qa-bot" aria-hidden="true">
            <svg viewBox="0 0 12 8" width="12" height="8" fill="none">
              <path d="M6 0V6.2M3.5 4.1L6 6.8L8.5 4.1" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>
            </svg>
          </div>
        `)
      }
    }
  }

  return `
    <div class="${classes}"
         data-node-id="${escapeHtml(node.id)}"
         data-status="${escapeHtml(node.status)}"
         data-worker-container="true"
         ${containerSlot ? `data-w-slot="${containerSlot}"` : ''}
         style="left: ${node.x}px; top: ${node.y}px; width: ${node.width}px; height: ${node.height}px;">
      <div class="wc-head"
           role="button"
           tabindex="0"
           data-container-head="true"
           data-node-id="${escapeHtml(node.id)}"
           title="${escapeHtml(t(locale, 'workerContainerHeadTitle'))}">
        <span class="wc-head-left">
          ${
            multiHeaderBadgeHtml
              ? multiHeaderBadgeHtml
              : `<span class="wc-icon" aria-hidden="true">${isPingPong ? handoffHeaderIconSvg(13) : nodeIconSvg(node)}</span>`
          }
          <span class="wc-name">${escapeHtml(headerTitle)}</span>
          ${countPillHtml}
          ${remoteBadgeHtml}
          ${collapseMiddleBtnHtml}
        </span>
        <span class="wc-head-right">
          <span class="st-ico-wrap ${pulseClass}" data-status="${escapeHtml(node.status)}">${renderStatusIcon(node.status, 13)}</span>
          ${durText ? `<span class="wc-dur">${escapeHtml(durText)}</span>` : ''}
        </span>
      </div>
      ${sessionLegendHtml}
      <div class="wc-body">${bodyParts.join('')}</div>
    </div>
  `
}

function renderChainNode(
  node: GraphNode,
  anchoredGroupCounts?: ReadonlyMap<string, number>
): string {
  const locale = getLocale()
  const isEn = locale === 'en'

  if (node.isWorkerContainer && node.containerItems && node.containerItems.length > 0) {
    return renderWorkerContainerNode(node, anchoredGroupCounts)
  }

  if (node.kind === 'qa') {
    const qaStatus = node.qaStatus ?? (node.status === 'needs_you' ? 'pending' : 'answered')
    const isPending = qaStatus === 'pending'
    const isSnoozedQa = isPending && Boolean(node.isSnoozed) && typeof node.snoozedUntil === 'number'
    const roundCount = node.qaRounds?.length ?? node.eventCount ?? 1
    const compactLabel = formatQaCompactLabel(qaStatus, roundCount, locale)
    const nowMs = snapshot?.generatedAt ?? Date.now()
    const pillLabelText = isSnoozedQa ? t(locale, 'snoozedStatusLabel') : compactLabel.text
    const classes = [
      'g-node',
      'kind-qa',
      'qa-pill-btn',
      'qa-pill-trigger',
      isSnoozedQa ? 'is-snoozed' : '',
      isPending && !isSnoozedQa ? 'is-current' : '',
      node.id === selectedNodeId ? 'selected' : ''
    ]
      .filter(Boolean)
      .join(' ')

    const leadingMarker = isSnoozedQa
      ? ''
      : isPending
        ? `<span class="st-ico-wrap pulse-amber" data-status="needs_you" aria-hidden="true">${renderStatusIcon('needs_you', 11.5)}</span>`
        : ''
    const countHtml = compactLabel.countText
      ? `<span class="qa-pill-count">${escapeHtml(compactLabel.countText)}</span>`
      : ''
    const checkHtml = !isPending
      ? `<svg class="qa-pill-check" viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 8.5 6.5 11.5 12.5 4.5"/></svg>`
      : ''
    const snoozeTitleAttr =
      isSnoozedQa && node.snoozedUntil !== undefined
        ? ` title="${escapeHtml(formatSnoozeHoverTitle(node.snoozedUntil, nowMs, locale))}"`
        : ''
    const ariaLabel = isSnoozedQa && node.snoozedUntil !== undefined
      ? formatSnoozeHoverTitle(node.snoozedUntil, nowMs, locale)
      : isEn
        ? isPending
          ? `Needs you, ${roundCount} Q&A ${pluralEn(roundCount, 'round')}, click for details`
          : `Decided Q&A, ${roundCount} ${pluralEn(roundCount, 'round')}, click for details`
        : isPending
          ? `待拍板，共 ${roundCount} 轮问答，点击查看详情`
          : `已拍板问答，共 ${roundCount} 轮，点击查看详情`

    return `
      <button type="button"
              class="${classes}"
              data-node-id="${escapeHtml(node.id)}"
              data-qa-node-id="${escapeHtml(node.id)}"
              data-status="${escapeHtml(node.status)}"
              data-qa-status="${escapeHtml(qaStatus)}"
              ${isSnoozedQa ? 'data-snoozed="true"' : ''}
              ${node.milestoneKind ? `data-milestone="${escapeHtml(node.milestoneKind)}"` : ''}
              ${snoozeTitleAttr}
              aria-label="${escapeHtml(ariaLabel)}"
              style="left: ${node.x}px; top: ${node.y}px; width: ${node.width}px; height: ${node.height}px;">
        ${leadingMarker}
        <span class="qa-pill-icon" aria-hidden="true">${nodeIconSvg(node)}</span>
        <span class="qa-pill-label">${escapeHtml(pillLabelText)}</span>
        ${countHtml}
        ${checkHtml}
      </button>
    `
  }

  const nowMs = snapshot?.generatedAt ?? Date.now()
  const isSnoozedNode =
    node.status === 'needs_you' && Boolean(node.isSnoozed) && typeof node.snoozedUntil === 'number'
  const showCurrentTag =
    node.isCurrent &&
    (node.status === 'working' || node.status === 'needs_you' || node.status === 'waiting')
  const currentTag = showCurrentTag
    ? `<span class="current-tag">${escapeHtml(
        isSnoozedNode
          ? t(locale, 'snoozedStatusLabel')
          : node.status === 'needs_you'
            ? statusLabel('needs_you', locale)
            : node.status === 'waiting'
              ? statusLabel('waiting', locale)
              : t(locale, 'currentTagActive')
      )}</span>`
    : ''

  const kindLabel = nodeKindLabel(node.kind, node.milestoneKind, node.crossKind, locale)
  const termKey = nodeToGlossaryTerm(node.kind, node.milestoneKind, node.crossKind)
  const helpHtml =
    displayPrefs.showInlineGlossaryHints && termKey && node.kind !== 'item'
      ? renderHelpDot(termKey, '', locale)
      : ''
  const isIndexedSingleWorker =
    node.kind === 'worker' &&
    !node.isSubWorker &&
    (node.workerCollabMode === 'serial_relay' || node.workerCollabMode === 'parallel_workers') &&
    node.workerIndex !== undefined
  const singleWorkerSlot = isIndexedSingleWorker
    ? getWorkerVisualSlot(node.workerIndex, node.workerRole)
    : undefined

  const headBadge =
    node.kind === 'item' && node.itemNumber
      ? `<span class="node-num">#${node.itemNumber}</span><span>${escapeHtml(kindLabel)}</span>`
      : isIndexedSingleWorker && node.workerIndex !== undefined
        ? `<span class="wc-worker-tag is-card-tag"
                 data-w-slot="${singleWorkerSlot}"
                 data-worker-tip="true"
                 data-step-node-id="${escapeHtml(node.id)}"
                 data-worker-session-key="${escapeHtml(node.workerSessionKey ?? '')}"
                 tabindex="0">${workerRoleIconSvg(node.workerRole, 10.5)}<span>${escapeHtml(
                   formatWorkerBadgeText(node.workerIndex, node.workerRole, locale, false)
                 )}</span></span>${
                   node.workerGroupLabel
                     ? `<span class="node-worker-wt">${escapeHtml(node.workerGroupLabel)}</span>`
                     : ''
                 }`
        : `<span>${escapeHtml(kindLabel)}</span>${helpHtml}`

  const validHttpLinks = node.links.filter((l) => isHttpUrl(l.ref))
  const primaryExtLink = node.milestoneKind === 'link' ? validHttpLinks[0] : undefined

  let leftChip = ''
  const singleStepIbadges = node.kind === 'worker' ? renderStepInteractionBadges(node, locale, 2) : ''
  if (singleStepIbadges) {
    leftChip = `<span class="node-ibadge-strip">${singleStepIbadges}</span>`
  } else if (node.kind === 'worker' && node.remoteHost) {
    leftChip = `<span class="node-chip is-remote-chip">${renderSemanticSvg('trigger_remote', { size: 10 })}<span>${escapeHtml(`${t(locale, 'remoteBadgePrefix')} · ${node.remoteHost}`)}</span></span>`
  } else if (node.wakeChildCount && node.wakeChildCount > 0) {
    leftChip = `<span class="node-chip children">${
      isEn
        ? `+${node.wakeChildCount} ${pluralEn(node.wakeChildCount, 'child', 'children')}`
        : `+${node.wakeChildCount} 子节点`
    }</span>`
  } else if (node.kind === 'cross_bot') {
    const targetSuffix = node.targetTaskNumber ? ` #${node.targetTaskNumber}` : ''
    const targetStr =
      node.crossKind === 'cross_chat'
        ? node.subtitle || t(locale, 'crossChatBadge')
        : node.targetBotName
          ? `→ ${node.targetBotName}${targetSuffix}`
          : ''
    const replyPill =
      node.replyStatus === 'answered'
        ? `<span class="node-reply-tag is-answered"><svg viewBox="0 0 12 12" width="9.5" height="9.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.4 6.4 5 9 9.7 3.4"/></svg><span>${escapeHtml(t(locale, 'replyAnsweredTag'))}</span></span>`
        : node.replyStatus === 'pending'
          ? `<span class="node-reply-tag is-pending"><span class="ibadge-pulse-dot" aria-hidden="true"></span><span>${escapeHtml(t(locale, 'replyPendingTag'))}</span></span>`
          : ''
    leftChip = `<span class="node-chip-pair">${targetStr ? `<span class="node-chip">${escapeHtml(targetStr)}</span>` : ''}${replyPill}</span>`
  } else if (node.milestoneKind === 'automation' && node.automationInfo) {
    const autoMeta =
      node.automationInfo.schedule ??
      (node.automationInfo.kind === 'pr_watch'
        ? t(locale, 'prWatchBadge')
        : t(locale, 'automationBadge'))
    leftChip = `<span class="node-chip is-auto-chip">${escapeHtml(autoMeta)}</span>`
  } else if (node.milestoneKind === 'gate' && node.gateInfo) {
    const isPendingGate = node.gateInfo.status === 'pending'
    leftChip = `<span class="node-chip is-gate-chip ${isPendingGate ? 'is-pending' : 'is-resolved'}">${escapeHtml(
      isPendingGate ? t(locale, 'gateBadgePending') : t(locale, 'gateBadgeResolved')
    )}</span>`
  } else if (node.milestoneKind === 'summary' && node.eventCount) {
    leftChip = `<span class="node-chip">${
      isEn ? `${node.eventCount} ${pluralEn(node.eventCount, 'event')}` : `${node.eventCount} 条动态`
    }</span>`
  } else if (node.milestoneKind === 'link' && node.links.length > 0) {
    leftChip = `<span class="node-chip">${
      isEn ? `${node.links.length} ${pluralEn(node.links.length, 'link')}` : `${node.links.length} 项链接`
    }</span>`
  } else if (isSnoozedNode && node.snoozedUntil !== undefined) {
    leftChip = `<span class="node-chip is-snoozed-chip" title="${escapeHtml(formatSnoozeHoverTitle(node.snoozedUntil, nowMs, locale))}">${escapeHtml(formatSnoozeBadgeLabel(node.snoozedUntil, nowMs, locale))}</span>`
  } else if (isIndexedSingleWorker && node.shortSessionId) {
    leftChip = `<span class="node-chip is-session-chip">${escapeHtml(node.shortSessionId)}</span>`
  }

  // Localize multi-link milestone title cleanly when in English
  let displayTitle = node.title
  if (isEn && node.milestoneKind === 'link' && node.links.length > 1) {
    displayTitle = `${node.links[0].label} +${node.links.length - 1} more`
  }

  const durText = node.durationMs ? formatDuration(node.durationMs) : ''
  const pulseClass =
    node.isCurrent && node.status === 'working'
      ? 'pulse'
      : node.isCurrent && node.status === 'needs_you' && !isSnoozedNode
        ? 'pulse-amber'
        : ''

  const rightFooterHtml = primaryExtLink
    ? `<button type="button" class="node-ext-open-btn" data-external-url="${escapeHtml(primaryExtLink.ref)}" title="${escapeHtml(`${t(locale, 'cardOpenBrowserTitle')}: ${primaryExtLink.label}`)}">${externalLinkIconSvg(10.5)}<span>${escapeHtml(t(locale, 'cardOpenBrowser'))}</span></button>`
    : durText
      ? `<span class="node-dur">${escapeHtml(durText)}</span>`
      : ''

  const classes = [
    'g-node',
    `kind-${node.kind}`,
    isSnoozedNode ? 'is-snoozed' : '',
    isIndexedSingleWorker ? 'is-indexed-worker' : '',
    node.isCurrent ? 'is-current' : '',
    node.id === selectedNodeId ? 'selected' : ''
  ]
    .filter(Boolean)
    .join(' ')

  const chainStatusAttr = isSnoozedNode ? 'snoozed' : node.status
  const chainStatusIconHtml = isSnoozedNode
    ? renderSemanticSvg('status_snoozed', { size: 13 })
    : renderStatusIcon(node.status, 13)

  return `
    <div class="${classes}"
         data-node-id="${escapeHtml(node.id)}"
         data-status="${escapeHtml(node.status)}"
         ${isSnoozedNode ? 'data-snoozed="true"' : ''}
         ${singleWorkerSlot ? `data-w-slot="${singleWorkerSlot}"` : ''}
         ${node.milestoneKind ? `data-milestone="${escapeHtml(node.milestoneKind)}"` : ''}
         ${node.crossKind ? `data-cross-kind="${escapeHtml(node.crossKind)}"` : ''}
         style="left: ${node.x}px; top: ${node.y}px; width: ${node.width}px; height: ${node.height}px;">
      ${currentTag}
      <div class="node-head">
        <span class="node-kind-row">${isIndexedSingleWorker ? '' : nodeIconSvg(node)}${headBadge}</span>
        <span class="st-ico-wrap ${pulseClass}" data-status="${escapeHtml(chainStatusAttr)}">${chainStatusIconHtml}</span>
      </div>
      <div class="node-title">${escapeHtml(displayTitle)}</div>
      <div class="node-foot">
        ${leftChip}
        ${rightFooterHtml}
      </div>
    </div>
  `
}

// ==================== FLIP Smooth Expand/Collapse Animation ====================

function captureLayoutPositions(): {
  nodes: Map<string, { x: number; y: number }>
  edges: Set<string>
} {
  const nodes = new Map<string, { x: number; y: number }>()
  for (const el of nodesLayer.querySelectorAll<HTMLElement>('.g-node[data-node-id]')) {
    const id = el.dataset.nodeId
    if (!id) continue
    const x = Number.parseFloat(el.style.left)
    const y = Number.parseFloat(el.style.top)
    if (Number.isFinite(x) && Number.isFinite(y)) {
      nodes.set(id, { x, y })
    }
  }
  const edges = new Set<string>()
  for (const grp of edgesLayer.querySelectorAll<SVGGElement>('.edge-group[data-edge-id]')) {
    if (grp.dataset.edgeId) edges.add(grp.dataset.edgeId)
  }
  return { nodes, edges }
}

function playFlipTransitions(prev: {
  nodes: Map<string, { x: number; y: number }>
  edges: Set<string>
}): void {
  if (prefersReducedMotion() || isSnapshotMode) return

  const animatedEls: HTMLElement[] = []
  let enterIdx = 0

  for (const el of nodesLayer.querySelectorAll<HTMLElement>('.g-node[data-node-id]')) {
    const id = el.dataset.nodeId
    if (!id) continue
    const nx = Number.parseFloat(el.style.left)
    const ny = Number.parseFloat(el.style.top)
    const oldPos = prev.nodes.get(id)

    if (oldPos && Number.isFinite(nx) && Number.isFinite(ny)) {
      const dx = oldPos.x - nx
      const dy = oldPos.y - ny
      if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) {
        el.style.transition = 'none'
        el.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0)`
        animatedEls.push(el)
      }
    } else if (!oldPos && el.dataset.treeKind !== 'bot') {
      el.style.transition = 'none'
      el.style.opacity = '0'
      el.style.transform = 'translate3d(-10px, 0, 0) scale(0.98)'
      el.dataset.flipEnterDelay = String(Math.min(120, enterIdx * 20))
      enterIdx += 1
      animatedEls.push(el)
    }
  }

  for (const grp of edgesLayer.querySelectorAll<SVGGElement>('.edge-group[data-edge-id]')) {
    const eid = grp.dataset.edgeId
    if (eid && !prev.edges.has(eid)) {
      grp.classList.add('is-entering')
    }
  }

  if (animatedEls.length === 0) return
  void nodesLayer.offsetWidth

  for (const el of animatedEls) {
    const delay = el.dataset.flipEnterDelay ?? '0'
    delete el.dataset.flipEnterDelay
    el.style.transition = `transform 240ms cubic-bezier(0.22, 1, 0.36, 1) ${delay}ms, opacity 200ms cubic-bezier(0.22, 1, 0.36, 1) ${delay}ms`
    el.style.transform = ''
    el.style.opacity = ''
    const cleanup = () => {
      el.style.transition = ''
    }
    el.addEventListener('transitionend', cleanup, { once: true })
    setTimeout(cleanup, 360)
  }
}

// ==================== Unified Full-Canvas Rendering ====================

function showCanvasEmpty(): void {
  const locale = getLocale()
  canvasEmptyEl.hidden = false
  const q = searchQuery.trim()
  const activeFilterCnt = countActiveFilters(filterState)
  const hasFiltersOrSearch = activeFilterCnt > 0 || q.length > 0

  if (q && activeFilterCnt > 0) {
    canvasEmptyTitleEl.textContent = formatEmptyQueryTitle(locale, q, true)
    canvasEmptyDescEl.textContent = t(locale, 'emptySearchAndFilterDesc')
    btnEmptyAction.hidden = false
    btnEmptyAction.textContent = t(locale, 'emptyClearFilters')
  } else if (q) {
    canvasEmptyTitleEl.textContent = formatEmptyQueryTitle(locale, q, false)
    canvasEmptyDescEl.textContent = t(locale, 'emptySearchOnlyDesc')
    btnEmptyAction.hidden = false
    btnEmptyAction.textContent = t(locale, 'emptyClearFilters')
  } else if (activeFilterCnt > 0) {
    canvasEmptyTitleEl.textContent = t(locale, 'emptyFilterOnlyTitle')
    canvasEmptyDescEl.textContent = t(locale, 'emptyFilterOnlyDesc')
    btnEmptyAction.hidden = false
    btnEmptyAction.textContent = t(locale, 'emptyClearFilters')
  } else {
    canvasEmptyTitleEl.textContent = t(locale, 'emptyNoBotsTitle')
    canvasEmptyDescEl.textContent = t(locale, 'emptyNoBotsDesc')
    btnEmptyAction.hidden = activeRange === 'all' && !hasFiltersOrSearch
    btnEmptyAction.textContent = t(locale, 'emptySwitchAll')
  }
}

function renderUnifiedCanvas(options?: { animateFlip?: boolean }): void {
  const locale = getLocale()
  renderLegendBar()
  if (!snapshot) return

  const prevFlip = options?.animateFlip ? captureLayoutPositions() : null
  const q = searchQuery.trim()
  const g = layoutUnifiedCanvas(snapshot, {
    expandedTaskIds: getEffectiveExpandedSet(),
    collapsedBotIds,
    expandedWorkerContainerIds,
    collapsedWorkerContainerIds,
    searchQuery: q,
    filter: filterState,
    workerGrouping: 'grouped',
    qaDisplay: 'compact',
    wrapMode: 'none',
    showCrossBotLines: displayPrefs.showCrossBotLines,
    locale
  })
  currentUnifiedGraph = g
  syncDisplaySettingsUi()
  syncFilterUi()

  // Show gentle truncation notice when the 768 KiB IPC budget pruned older completed tasks
  if (truncationBannerEl) {
    if (snapshot.truncatedCount && snapshot.truncatedCount > 0) {
      truncationBannerEl.hidden = false
      truncationBannerEl.textContent = formatTruncatedBanner(
        locale,
        snapshot.taskOrder.length,
        snapshot.truncatedCount
      )
    } else {
      truncationBannerEl.hidden = true
      truncationBannerEl.textContent = ''
    }
  }

  // Update Topbar Live Stats Pill (separating immediate needs_you vs snoozed reminders)
  const hasFacetOrSearch = q.length > 0 || countActiveFilters(filterState) > 0
  let workingCount = 0
  let needsYouCount = 0
  let snoozedCount = 0
  for (const tItem of g.tasks) {
    if (tItem.status === 'working') workingCount += 1
    else if (tItem.status === 'needs_you') {
      if (tItem.isSnoozed) snoozedCount += 1
      else needsYouCount += 1
    }
  }
  topbarStatsTextEl.textContent = formatTopbarStats(locale, {
    hasFacetOrSearch,
    visibleTaskCount: g.visibleTaskCount,
    taskedBotCount: g.taskedBotCount,
    totalBotCount: g.bots.length,
    activeBotCount: g.activeBotCount,
    workingCount,
    needsYouCount,
    snoozedCount
  })

  if (g.bots.length === 0) {
    lanesLayer.innerHTML = ''
    edgesLayer.innerHTML = ''
    nodesLayer.innerHTML = ''
    edgeLabelsLayer.innerHTML = ''
    hoveredCrossEdgeId = null
    hideCrossPopover()
    showCanvasEmpty()
    updateMinimap()
    return
  }

  canvasEmptyEl.hidden = true

  const { width, height } = g.bounds
  stageEl.style.width = `${width}px`
  stageEl.style.height = `${height}px`
  lanesLayer.style.width = `${width}px`
  lanesLayer.style.height = `${height}px`
  nodesLayer.style.width = `${width}px`
  nodesLayer.style.height = `${height}px`
  edgeLabelsLayer.style.width = `${width}px`
  edgeLabelsLayer.style.height = `${height}px`
  edgesLayer.setAttribute('width', String(width))
  edgesLayer.setAttribute('height', String(height))
  edgesLayer.setAttribute('viewBox', `0 0 ${width} ${height}`)

  // 1. Render Horizontal Bot Swimlane Bands & Idle Bots Section Divider
  const bandParts = g.bands.map(
    (b) => `
      <div class="bot-band"
           data-band-bot="${escapeHtml(b.botId)}"
           data-status="${escapeHtml(b.status)}"
           style="left: ${b.x}px; top: ${b.y}px; width: ${b.width}px; height: ${b.height}px;"></div>
    `
  )
  if (g.idleDividerY !== undefined && g.idleDividerX !== undefined && g.idleBotCount > 0) {
    const idleLabel = formatIdleDividerLabel(locale, g.idleBotCount, countActiveFilters(filterState) > 0)
    bandParts.push(`
      <div class="idle-section-divider"
           style="left: ${g.idleDividerX}px; top: ${g.idleDividerY}px;">
        <span>${escapeHtml(idleLabel)}</span>
      </div>
    `)
  }
  lanesLayer.innerHTML = bandParts.join('')

  // 2. Build Lookup Maps for Edge Routing
  const boxMap = new Map<string, FitBox>()
  const nodeKindMap = new Map<string, Pick<GraphNode, 'kind' | 'milestoneKind'>>()
  for (const b of g.bots) {
    boxMap.set(b.id, b)
    nodeKindMap.set(b.id, { kind: 'bot' })
  }
  for (const tItem of g.tasks) {
    boxMap.set(tItem.id, tItem)
    nodeKindMap.set(tItem.id, { kind: 'item' })
  }
  for (const cn of g.chainNodes) {
    boxMap.set(cn.id, cn)
    nodeKindMap.set(cn.id, { kind: cn.node.kind, milestoneKind: cn.node.milestoneKind })
  }

  // Draw owns edges first, then cross-bot corridor arcs, then chain edges on top
  const categoryOrder = (cat: UnifiedEdge['category']): number =>
    cat === 'owns' ? 0 : cat === 'cross_bot_corridor' ? 1 : 2
  const sortedEdges = [...g.edges].sort((a, b) => {
    const cd = categoryOrder(a.category) - categoryOrder(b.category)
    if (cd !== 0) return cd
    if (a.isExpandedBranch !== b.isExpandedBranch) {
      return a.isExpandedBranch ? 1 : -1
    }
    return (boxMap.get(b.to)?.y ?? 0) - (boxMap.get(a.to)?.y ?? 0)
  })

  const anchoredGroupCounts = new Map<string, number>()
  for (const e of g.edges) {
    if (e.anchoredCollapsedGroupId) {
      anchoredGroupCounts.set(
        e.anchoredCollapsedGroupId,
        (anchoredGroupCounts.get(e.anchoredCollapsedGroupId) ?? 0) + 1
      )
    }
  }

  const edgeLabelParts: string[] = []
  const edgeSvgParts = sortedEdges
    .map((edge) => {
      const from = boxMap.get(edge.from)
      const to = boxMap.get(edge.to)
      if (!from || !to) return ''
      const { d, labelX, labelY, anchorDot } = buildUnifiedEdgePath(edge, from, to)
      const isActiveFlow = Boolean(edge.isActiveFlow)
      const isCrossCorridor = edge.category === 'cross_bot_corridor'
      const fromKind = nodeKindMap.get(edge.from)

      if (isCrossCorridor && edge.label) {
        edgeLabelParts.push(
          renderHtmlEdgePill({
            edgeId: edge.id,
            label: edge.label,
            kind: edge.kind,
            labelX,
            labelY,
            isCrossCorridor: true,
            replyStatus: edge.replyStatus,
            showHelpDot: displayPrefs.showInlineGlossaryHints,
            locale
          })
        )
      } else if (edge.category === 'chain' && shouldShowEdgeLabel(edge, fromKind)) {
        const isRelay = Boolean(edge.handoffRole)
        const isParallel = Boolean(edge.parallelWorker)
        const toKindInfo = nodeKindMap.get(edge.to)
        const isAutoWake = toKindInfo?.milestoneKind === 'automation'
        const extraClass =
          edge.handoffRole === 'review'
            ? 'is-worker-relay is-review-relay'
            : edge.handoffRole === 'handoff'
              ? 'is-worker-relay'
              : isParallel
                ? 'is-parallel-worker'
                : isAutoWake
                  ? 'is-auto-wake'
                  : undefined
        edgeLabelParts.push(
          renderHtmlEdgePill({
            edgeId: edge.id,
            label: edge.label!,
            kind: edge.kind,
            labelX,
            labelY,
            compact: isRelay || isParallel || isAutoWake,
            showHelpDot: displayPrefs.showInlineGlossaryHints,
            extraClass,
            locale
          })
        )
      }

      const marker = markerForKind(edge.kind, isActiveFlow)
      const markerAttr = marker ? ` marker-end="${marker}"` : ''
      const signalColor = edgeColorVar(edge.kind)
      const signalDotSvg = isActiveFlow
        ? `
          <circle class="edge-signal-dot" r="2.9" fill="${signalColor}" filter="url(#glow-dot)">
            <animateMotion dur="2.2s" repeatCount="indefinite" path="${d}" />
          </circle>
        `
        : ''
      const anchorDotSvg = anchorDot
        ? `<circle class="edge-anchor-dot" cx="${anchorDot.x}" cy="${anchorDot.y}" r="3.4" fill="${signalColor}" stroke="var(--btg-surface)" stroke-width="1.3"></circle>`
        : ''
      const hitPathSvg = isCrossCorridor
        ? `<path class="edge-hit-path" d="${d}"></path>`
        : ''

      const toKindForEdge = nodeKindMap.get(edge.to)
      const isAutoWakeEdge = toKindForEdge?.milestoneKind === 'automation'
      const groupClasses = [
        'edge-group',
        isActiveFlow ? 'is-active-flow' : '',
        edge.isExpandedBranch ? 'is-expanded-branch' : '',
        isCrossCorridor ? 'is-cross-corridor' : '',
        edge.handoffRole ? 'is-worker-relay' : '',
        edge.handoffRole === 'review' ? 'is-review-relay' : '',
        edge.parallelWorker ? 'is-parallel-worker' : '',
        isAutoWakeEdge ? 'is-auto-wake' : ''
      ]
        .filter(Boolean)
        .join(' ')

      return `
        <g class="${groupClasses}" data-edge-id="${escapeHtml(edge.id)}"${isCrossCorridor ? ' data-cross-corridor="true"' : ''}>
          ${hitPathSvg}
          <path class="edge-path kind-${edge.kind}" d="${d}"${markerAttr}></path>
          <path class="edge-flow-dash kind-${edge.kind}" d="${d}"></path>
          ${anchorDotSvg}
          ${signalDotSvg}
        </g>
      `
    })
    .join('')

  edgesLayer.innerHTML = sharedSvgDefs() + edgeSvgParts
  edgeLabelsLayer.innerHTML = edgeLabelParts.join('')

  // 3. Render Col 1 Bot Cards, Col 2 Task Cards, and Col 3+ Execution Chain Nodes
  const nodeHtmlParts: string[] = [
    ...g.bots.map(renderBotCard),
    ...g.tasks.map(renderTaskCard),
    ...g.chainNodes.map((cn) => renderChainNode(cn.node, anchoredGroupCounts))
  ]
  nodesLayer.innerHTML = nodeHtmlParts.join('')

  if (prevFlip) {
    playFlipTransitions(prevFlip)
  }

  if (hoveredCrossEdgeId && !g.edges.some((e) => e.id === hoveredCrossEdgeId)) {
    hoveredCrossEdgeId = null
    hideCrossPopover()
  }

  updateFocusHighlight()
  updateMinimap()

  if (selectedNodeId) {
    const activeInsideDecision = Boolean(
      document.activeElement &&
        inspectorBodyEl.contains(document.activeElement) &&
        (document.activeElement as HTMLElement).closest?.('.qd-card')
    )
    if (!activeInsideDecision) {
      if (selectedNodeId.startsWith('bot:')) {
        renderBotInspector(selectedNodeId.slice(4))
      } else {
        renderNodeInspector(selectedNodeId)
      }
    }
  }
}

// ==================== Expand / Collapse / Drill Actions ====================

function expandTaskInPlace(
  taskId: string,
  options?: { panIntoView?: boolean; openDrawer?: boolean }
): void {
  if (!snapshot || !snapshot.taskGraphs[taskId]) return
  const botId = findBotIdForTask(snapshot, taskId)
  if (botId) {
    collapsedBotIds.delete(botId)
  }
  expandedTaskIds.add(taskId)
  autoExpandedTaskId = null
  userCollapsedAll = false
  lastInteractedTaskId = taskId
  qaPopover.hide()
  hideCrossPopover()
  renderUnifiedCanvas({ animateFlip: true })

  if (options?.openDrawer) {
    openInspector(taskId)
  }
  if (options?.panIntoView !== false) {
    const box = getExpandedTaskSubtreeBox(currentUnifiedGraph, taskId)
    if (box) panToKeepBoxVisible(box)
  }
}

function toggleTaskExpand(taskId: string): void {
  if (!snapshot || !snapshot.taskGraphs[taskId]) return
  qaPopover.hide()
  hideCrossPopover()
  const effectiveExpanded = getEffectiveExpandedSet()
  if (effectiveExpanded.has(taskId)) {
    expandedTaskIds.delete(taskId)
    if (autoExpandedTaskId === taskId) {
      autoExpandedTaskId = null
    }
    if (expandedTaskIds.size === 0 && !autoExpandedTaskId) {
      userCollapsedAll = true
    }
    if (selectedNodeId && selectedNodeId !== taskId) {
      const stillExists = findInspectableNode(currentUnifiedGraph, selectedNodeId)
      if (stillExists?.taskId === taskId) {
        closeInspector()
      }
    }
    renderUnifiedCanvas({ animateFlip: true })
  } else {
    expandTaskInPlace(taskId, { panIntoView: true, openDrawer: false })
  }
}

function toggleBotCollapse(botId: string): void {
  if (!snapshot) return
  qaPopover.hide()
  hideCrossPopover()
  if (collapsedBotIds.has(botId)) {
    collapsedBotIds.delete(botId)
  } else {
    collapsedBotIds.add(botId)
  }
  renderUnifiedCanvas({ animateFlip: true })
}

function keepOnlySingleExpanded(): void {
  if (!snapshot) return
  qaPopover.hide()
  hideCrossPopover()
  const preferred =
    (lastInteractedTaskId &&
    expandedTaskIds.has(lastInteractedTaskId) &&
    snapshot.taskGraphs[lastInteractedTaskId]
      ? lastInteractedTaskId
      : null) ??
    [...expandedTaskIds].find((id) => Boolean(snapshot?.taskGraphs[id])) ??
    pickDefaultTaskId(snapshot)

  expandedTaskIds = new Set(preferred ? [preferred] : [])
  autoExpandedTaskId = null
  userCollapsedAll = expandedTaskIds.size === 0
  renderUnifiedCanvas({ animateFlip: true })
  requestAnimationFrame(() => fitView('focus', { animate: true }))
}

function collapseAllChains(): void {
  qaPopover.hide()
  hideCrossPopover()
  expandedTaskIds.clear()
  autoExpandedTaskId = null
  userCollapsedAll = true
  if (selectedNodeId && !selectedNodeId.startsWith('bot:') && !snapshot?.taskGraphs[selectedNodeId]) {
    closeInspector()
  }
  renderUnifiedCanvas({ animateFlip: true })
  requestAnimationFrame(() => fitView('focus', { animate: true }))
}

function handleSearchChange(rawVal: string): void {
  searchQuery = rawVal
  collapsedWorkerContainerIds.clear()
  btnClearSearch.hidden = searchQuery.length === 0
  qaPopover.hide()
  hideCrossPopover()

  if (!snapshot) {
    autoExpandedTaskId = null
    syncFilterUi()
    return
  }

  reconcileExpansionForCurrentFilters()
  renderUnifiedCanvas()
  hasManualTransform = false
  requestAnimationFrame(() => fitView('focus', { animate: true }))
}

// ==================== One-Click Export PNG / Markdown ====================

async function handleExportPng(): Promise<void> {
  const locale = getLocale()
  setDisplayPopoverOpen(false)
  if (!currentUnifiedGraph || currentUnifiedGraph.bots.length === 0) {
    showToast(t(locale, 'toastExportNoGraph'), 'warning')
    return
  }
  if (typeof orca === 'undefined' || !orca.files?.saveAs) {
    showToast(t(locale, 'toastExportUnavailable'), 'warning')
    return
  }

  try {
    // Synchronous 2× offscreen Canvas render so Orca's click user-gesture remains active!
    const pngBuffer = renderGraphToPngArrayBuffer({
      graph: currentUnifiedGraph,
      locale,
      statsText: topbarStatsTextEl.textContent ?? '',
      generatedAt: snapshot?.generatedAt
    })
    const res = await orca.files.saveAs({
      suggestedName: buildExportFilename('png'),
      mimeType: 'image/png',
      data: pngBuffer
    })
    if (res.status === 'saved') {
      showToast(t(locale, 'toastExportPngSaved'), 'success')
    } else {
      showToast(t(locale, 'toastExportCancelled'), 'neutral')
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    showToast(`${t(locale, 'toastExportFailed')}: ${msg}`, 'error')
  }
}

async function handleExportMarkdown(): Promise<void> {
  const locale = getLocale()
  setDisplayPopoverOpen(false)
  if (!snapshot || !currentUnifiedGraph || currentUnifiedGraph.bots.length === 0) {
    showToast(t(locale, 'toastExportNoGraph'), 'warning')
    return
  }
  if (typeof orca === 'undefined' || !orca.files?.saveAs) {
    showToast(t(locale, 'toastExportUnavailable'), 'warning')
    return
  }

  try {
    const md = buildReviewMarkdown(snapshot, currentUnifiedGraph, {
      locale,
      range: activeRange,
      filterState,
      searchQuery
    })
    const res = await orca.files.saveAs({
      suggestedName: buildExportFilename('md'),
      mimeType: 'text/markdown; charset=utf-8',
      data: md
    })
    if (res.status === 'saved') {
      showToast(t(locale, 'toastExportMdSaved'), 'success')
    } else {
      showToast(t(locale, 'toastExportCancelled'), 'neutral')
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    showToast(`${t(locale, 'toastExportFailed')}: ${msg}`, 'error')
  }
}

// ==================== Right On-Demand Overlay Inspector Drawer ====================

function hydrateNodeDetailAsync(nodeId: string): void {
  if (isSnapshotMode || !snapshot || nodeId.startsWith('bot:')) return
  if (typeof orca === 'undefined' || !orca.plugin?.request) return
  if (nodeDetailCacheRevision !== snapshot.revision) {
    nodeDetailCache.clear()
    nodeDetailCacheRevision = snapshot.revision
  }
  if (nodeDetailCache.has(nodeId)) return
  const resolved = findInspectableNode(currentUnifiedGraph, nodeId)
  if (!resolved) return
  const seq = (nodeDetailFetchSeq += 1)
  const reqRev = snapshot.revision
  void orca.plugin
    .request('graph.getNodeDetail', {
      nodeId: resolved.node.id,
      taskId: resolved.taskId,
      itemUid: resolved.node.itemUid,
      dispatchId: resolved.node.dispatchId
    })
    .then((detail) => {
      if (!detail || !detail.found) return
      if (!snapshot || snapshot.revision !== reqRev) return
      nodeDetailCache.set(nodeId, detail)
      if (selectedNodeId !== nodeId || seq !== nodeDetailFetchSeq) return
      // Avoid disrupting active user typing inside the Quick Decision card
      const typingInsideDecision = Boolean(
        document.activeElement &&
          inspectorBodyEl.contains(document.activeElement) &&
          (document.activeElement as HTMLElement).closest?.('.qd-card')
      )
      if (!typingInsideDecision) {
        renderNodeInspector(nodeId)
      }
    })
    .catch(() => {
      // Snapshot preview already rendered cleanly; ignore transient detail fetch error
    })
}

function openInspector(nodeId: string, options?: { instant?: boolean }): void {
  selectedNodeId = nodeId
  if (options?.instant) {
    inspectorEl.style.transition = 'none'
  }
  inspectorEl.classList.remove('collapsed')
  inspectorEl.setAttribute('aria-hidden', 'false')
  workspaceBodyEl.classList.add('inspector-open')
  if (nodeId.startsWith('bot:')) {
    renderBotInspector(nodeId.slice(4))
  } else {
    renderNodeInspector(nodeId)
    hydrateNodeDetailAsync(nodeId)
  }
  if (options?.instant) {
    void inspectorEl.offsetWidth
    inspectorEl.style.transition = ''
  }
  updateFocusHighlight()
  updateMinimap()
}

function closeInspector(): void {
  if (!selectedNodeId && inspectorEl.classList.contains('collapsed')) return
  selectedNodeId = null
  inspectorEl.classList.add('collapsed')
  inspectorEl.setAttribute('aria-hidden', 'true')
  workspaceBodyEl.classList.remove('inspector-open')
  updateFocusHighlight()
  updateMinimap()
}

function renderBotInspector(botId: string): void {
  if (!snapshot) return
  const locale = getLocale()
  const isEn = locale === 'en'
  const bot = snapshot.bots.find((b) => b.id === botId)
  if (!bot) {
    closeInspector()
    return
  }

  const isBotSnoozedOnly =
    bot.status === 'needs_you' && bot.needsYouCount === 0 && (bot.snoozedCount ?? 0) > 0
  inspKindWrapEl.innerHTML = `<span class="insp-kind">${escapeHtml(t(locale, 'inspectorBotKind'))}</span>${renderHelpDot('Bot', '', locale)}`
  inspStatusEl.textContent = isBotSnoozedOnly
    ? t(locale, 'snoozedStatusLabel')
    : statusLabel(bot.status, locale)
  inspStatusEl.dataset.status = isBotSnoozedOnly ? 'snoozed' : bot.status

  const actionButtons: string[] = []
  if (bot.workspaceId) {
    actionButtons.push(
      `<button class="action-btn primary" type="button" data-nav="workspace" data-workspace-id="${escapeHtml(bot.workspaceId)}">${escapeHtml(t(locale, 'inspectorOpenBotWorkspace'))}</button>`
    )
  }
  if (bot.items.length === 0 && activeRange !== 'all' && !isSnapshotMode) {
    actionButtons.push(
      `<button class="action-btn" type="button" data-show-bot-history="${escapeHtml(bot.name)}">${escapeHtml(t(locale, 'inspectorViewAllHistory'))}</button>`
    )
  }

  const botCollabs = snapshot.collaborations.filter(
    (c) => c.fromBotId === bot.id || c.toBotId === bot.id
  )

  const tasksHeading = isEn
    ? `Tasks in Range (${bot.items.length})`
    : `当前范围内任务 (${bot.items.length})`

  const tasksHtml =
    bot.items.length > 0
      ? `
        <div class="insp-section">
          <h4>${escapeHtml(tasksHeading)}</h4>
          <div class="rel-list">
            ${bot.items
              .map((tItem) => {
                const isExp = getEffectiveExpandedSet().has(tItem.taskId)
                const isItemSnoozed =
                  tItem.status === 'needs_you' &&
                  Boolean(tItem.isSnoozed) &&
                  typeof tItem.snoozedUntil === 'number'
                const edgeTag = isExp
                  ? `${t(locale, 'taskExpandedBtn')} →`
                  : isItemSnoozed && tItem.snoozedUntil !== undefined
                    ? `${formatSnoozeBadgeLabel(tItem.snoozedUntil, snapshot?.generatedAt, locale)} →`
                    : `${statusLabel(tItem.status, locale)} →`
                const iconStatus = isItemSnoozed ? 'snoozed' : tItem.status
                const iconHtml = isItemSnoozed
                  ? renderSemanticSvg('status_snoozed', { size: 12 })
                  : renderStatusIcon(tItem.status, 12)
                return `
                  <button class="rel-chip" type="button" data-drill-task="${escapeHtml(tItem.taskId)}">
                    <span class="rel-main">
                      <span class="st-ico-wrap" data-status="${escapeHtml(iconStatus)}">${iconHtml}</span>
                      <span class="rel-title">${escapeHtml(tItem.number ? `#${tItem.number} ${tItem.title}` : tItem.title)}</span>
                    </span>
                    <span class="rel-edge-tag">${escapeHtml(edgeTag)}</span>
                  </button>
                `
              })
              .join('')}
          </div>
        </div>
      `
      : ''

  const collabsHeading = isEn
    ? `Cross-Bot Collaborations (${botCollabs.length})`
    : `跨 Bot 协作记录 (${botCollabs.length})`

  const collabsHtml =
    botCollabs.length > 0
      ? `
        <div class="insp-section">
          <h4>${escapeHtml(collabsHeading)}</h4>
          <div class="rel-list">
            ${botCollabs
              .map((c) => {
                const isOut = c.fromBotId === bot.id
                const peerName = isOut ? c.toBotName : c.fromBotName
                const relTerm = crossRelationToGlossaryTerm(c.kind)
                const relLabel = crossRelationLabel(c.kind, locale)
                const dirText = isEn
                  ? isOut
                    ? `${relLabel} → ${peerName}`
                    : `${relLabel} ← ${peerName}`
                  : isOut
                    ? `${relLabel}给 ${peerName}`
                    : `来自 ${peerName} ${relLabel}`
                const targetTask =
                  c.primaryTaskId && snapshot?.taskGraphs[c.primaryTaskId] ? c.primaryTaskId : ''
                return targetTask
                  ? `
                    <button class="rel-chip" type="button" data-drill-task="${escapeHtml(targetTask)}">
                      <span class="rel-main">
                        <span class="rel-title">${escapeHtml(c.latestSubject)}</span>
                      </span>
                      <span class="rel-edge-tag">${escapeHtml(dirText)}${renderHelpDot(relTerm, '', locale)}</span>
                    </button>
                  `
                  : `
                    <div class="rel-chip" style="cursor: default;">
                      <span class="rel-main">
                        <span class="rel-title">${escapeHtml(c.latestSubject)}</span>
                      </span>
                      <span class="rel-edge-tag">${escapeHtml(dirText)}${renderHelpDot(relTerm, '', locale)}</span>
                    </div>
                  `
              })
              .join('')}
          </div>
        </div>
      `
      : ''

  inspectorBodyEl.innerHTML = `
    <h3 class="insp-title">${escapeHtml(bot.name)}</h3>
    ${actionButtons.length > 0 ? `<div class="insp-actions">${actionButtons.join('')}</div>` : ''}
    <div id="insp-feedback" class="insp-feedback" hidden></div>
    <div class="meta-grid">
      <div class="meta-cell">
        <span class="meta-label">${escapeHtml(t(locale, 'inspectorMetaAgent'))}</span>
        <span class="meta-val">${escapeHtml(bot.agent)}</span>
      </div>
      <div class="meta-cell">
        <span class="meta-label">${escapeHtml(t(locale, 'inspectorMetaRunNeedsYou'))}</span>
        <span class="meta-val">${bot.workingCount} / ${bot.needsYouCount}</span>
      </div>
      ${
        (bot.snoozedCount ?? 0) > 0
          ? `<div class="meta-cell">
        <span class="meta-label">${escapeHtml(t(locale, 'snoozedStatusLabel'))}</span>
        <span class="meta-val">${bot.snoozedCount}</span>
      </div>`
          : ''
      }
      <div class="meta-cell">
        <span class="meta-label">${escapeHtml(t(locale, 'inspectorMetaWaiting'))}</span>
        <span class="meta-val">${bot.waitingCount}</span>
      </div>
      <div class="meta-cell">
        <span class="meta-label">${escapeHtml(t(locale, 'inspectorMetaDone24h'))}</span>
        <span class="meta-val">${bot.done24hCount}</span>
      </div>
    </div>
    ${tasksHtml}
    ${collabsHtml}
  `
}

function resolvePendingDecisionForNode(
  node: GraphNode,
  baseTg: TaskGraph | undefined
): PendingDecision | null {
  if (node.pendingDecision) return node.pendingDecision
  if (node.kind === 'item' && node.status === 'needs_you' && baseTg) {
    for (const candidate of baseTg.nodes) {
      if (candidate.pendingDecision) return candidate.pendingDecision
    }
  }
  return null
}

function decisionDraftKey(decision: PendingDecision, fallbackNodeId: string): string {
  if (decision.gateId) return `gate:${decision.gateId}`
  return `item:${decision.botName}:${decision.itemNumber ?? fallbackNodeId}:${decision.questionId ?? ''}`
}

function getOrCreateDecisionDraft(key: string): DecisionDraftState {
  let draft = decisionDrafts.get(key)
  if (!draft) {
    draft = {
      selectedByQuestion: {},
      customText: '',
      submitting: false,
      status: 'idle'
    }
    decisionDrafts.set(key, draft)
  }
  return draft
}

function getDecisionQuestionBlocks(decision: PendingDecision) {
  if (decision.questions && decision.questions.length > 1) {
    return decision.questions
  }
  return [
    {
      questionId: decision.questionId,
      questionText: decision.questionText,
      options: decision.options,
      multiSelect: decision.multiSelect
    }
  ]
}

function composeDecisionAnswerText(
  decision: PendingDecision,
  draft: DecisionDraftState,
  locale: ResolvedLocale
): string {
  const blocks = getDecisionQuestionBlocks(decision)
  const sep = locale === 'en' ? '; ' : '；'
  const selectionLines: string[] = []
  if (blocks.length === 1) {
    const picks = draft.selectedByQuestion[0] ?? []
    if (picks.length > 0) {
      selectionLines.push(picks.join(sep))
    }
  } else {
    for (let qIdx = 0; qIdx < blocks.length; qIdx += 1) {
      const picks = draft.selectedByQuestion[qIdx] ?? []
      if (picks.length > 0) {
        selectionLines.push(`${blocks[qIdx].questionText} → ${picks.join(sep)}`)
      }
    }
  }
  const custom = draft.customText.trim()
  if (selectionLines.length > 0 && custom) {
    const noteLabel = locale === 'en' ? 'Note' : '补充说明'
    return `${selectionLines.join('\n')}\n${noteLabel}：${custom}`
  }
  if (selectionLines.length > 0) return selectionLines.join('\n')
  return custom
}

function renderQuickDecisionCardHtml(
  decision: PendingDecision,
  draftKey: string,
  workspaceId: string | undefined,
  locale: ResolvedLocale,
  isSnoozed = false
): string {
  const draft = getOrCreateDecisionDraft(draftKey)
  const blocks = getDecisionQuestionBlocks(decision)
  const composed = composeDecisionAnswerText(decision, draft, locale)
  const canSubmit = !draft.submitting && composed.length > 0

  const targetMeta = decision.gateId
    ? `Gate · ${decision.gateId}`
    : decision.itemNumber !== undefined
      ? `→ ${decision.botName} · #${decision.itemNumber}`
      : `→ ${decision.botName}`

  const trimmedCtx = decision.contextText?.trim() ?? ''
  const showContext = trimmedCtx.length > 0 && trimmedCtx !== decision.questionText.trim()
  const contextHtml = showContext
    ? `
      <details class="qd-context">
        <summary>${escapeHtml(t(locale, 'decisionContextToggle'))}</summary>
        <div class="qd-context-body">${escapeHtml(trimmedCtx)}</div>
      </details>
    `
    : ''

  const questionsHtml = blocks
    .map((block, qIdx) => {
      const selected = draft.selectedByQuestion[qIdx] ?? []
      const isMulti = Boolean(block.multiSelect)
      const qHeading =
        blocks.length > 1
          ? `<div class="qd-q-head"><span class="qd-q-num">${qIdx + 1}.</span><span class="qd-q-text">${escapeHtml(block.questionText)}</span>${isMulti ? `<span class="qd-multi-badge">${escapeHtml(t(locale, 'decisionMultiHint'))}</span>` : ''}</div>`
          : `<div class="qd-q-head"><span class="qd-q-text">${escapeHtml(block.questionText)}</span>${isMulti ? `<span class="qd-multi-badge">${escapeHtml(t(locale, 'decisionMultiHint'))}</span>` : ''}</div>`

      const optsHtml =
        block.options.length > 0
          ? `
            <div class="qd-options" role="${isMulti ? 'group' : 'radiogroup'}">
              ${block.options
                .map((opt, oIdx) => {
                  const isSel = selected.includes(opt.label)
                  const recBadge = opt.recommended
                    ? `<span class="qd-rec-badge">${escapeHtml(t(locale, 'decisionRecommendedBadge'))}</span>`
                    : ''
                  const detailHtml = opt.detail
                    ? `<span class="qd-opt-detail">${escapeHtml(opt.detail)}</span>`
                    : ''
                  const indicator = isMulti
                    ? `<span class="qd-opt-check is-multi ${isSel ? 'is-checked' : ''}" aria-hidden="true">${isSel ? '<svg viewBox="0 0 14 14" width="10" height="10" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 7.5 5.5 10.5 11.5 3.5"/></svg>' : ''}</span>`
                    : `<span class="qd-opt-check is-single ${isSel ? 'is-checked' : ''}" aria-hidden="true"></span>`
                  return `
                    <button type="button"
                            class="qd-opt-btn ${isSel ? 'selected' : ''} ${opt.recommended ? 'is-recommended' : ''}"
                            data-qd-option="true"
                            data-qd-key="${escapeHtml(draftKey)}"
                            data-qd-qidx="${qIdx}"
                            data-qd-oidx="${oIdx}"
                            data-qd-multi="${String(isMulti)}"
                            data-qd-label="${escapeHtml(opt.label)}"
                            aria-pressed="${String(isSel)}"
                            ${draft.submitting ? 'disabled' : ''}>
                      ${indicator}
                      <span class="qd-opt-copy">
                        <span class="qd-opt-top">
                          <span class="qd-opt-label">${escapeHtml(opt.label)}</span>
                          ${recBadge}
                        </span>
                        ${detailHtml}
                      </span>
                    </button>
                  `
                })
                .join('')}
            </div>
          `
          : ''

      return `<div class="qd-q-block">${qHeading}${optsHtml}</div>`
    })
    .join('')

  const feedbackHtml =
    draft.status === 'success' && draft.feedbackText
      ? `
        <div class="qd-feedback is-success" role="status">
          <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <circle cx="8" cy="8" r="6.5"></circle>
            <path d="M5 8.2 7.1 10.3 11.2 5.8"></path>
          </svg>
          <span>${escapeHtml(draft.feedbackText)}</span>
        </div>
      `
      : draft.status === 'error' && draft.feedbackText
        ? `
          <div class="qd-feedback is-error" role="alert">
            <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <circle cx="8" cy="8" r="6.5"></circle>
              <path d="M8 4.8v3.6M8 11.2h.01"></path>
            </svg>
            <span>${escapeHtml(draft.feedbackText)}</span>
          </div>
        `
        : ''

  const submitLabel = draft.submitting
    ? t(locale, 'decisionSubmittingBtn')
    : t(locale, 'decisionSubmitBtn')

  const wsFallbackBtn = workspaceId
    ? `<button type="button" class="qd-ws-btn" data-nav="workspace" data-workspace-id="${escapeHtml(workspaceId)}">${escapeHtml(t(locale, 'decisionFallbackOpenWs'))}</button>`
    : ''

  const qdStatusAttr = draft.status === 'success' ? 'done' : isSnoozed ? 'snoozed' : 'needs_you'
  const qdStatusIconHtml =
    draft.status === 'success'
      ? renderStatusIcon('done', 13)
      : isSnoozed
        ? renderSemanticSvg('status_snoozed', { size: 13 })
        : renderStatusIcon('needs_you', 13)

  return `
    <section class="qd-card ${draft.status === 'success' ? 'is-sent' : ''} ${isSnoozed ? 'is-snoozed' : ''}" data-qd-card="${escapeHtml(draftKey)}" aria-label="${escapeHtml(t(locale, 'decisionTitle'))}">
      <div class="qd-head">
        <span class="qd-head-left">
          <span class="st-ico-wrap ${draft.status === 'success' || isSnoozed ? '' : 'pulse-amber'}" data-status="${qdStatusAttr}">${qdStatusIconHtml}</span>
          <span class="qd-title">${escapeHtml(t(locale, 'decisionTitle'))}</span>
          ${draft.status === 'success' ? `<span class="qd-sent-pill">${escapeHtml(t(locale, 'decisionSentBadge'))}</span>` : ''}
        </span>
        <span class="qd-target" title="${escapeHtml(targetMeta)}">${escapeHtml(targetMeta)}</span>
      </div>

      ${questionsHtml}
      ${contextHtml}

      <div class="qd-input-wrap">
        <label class="qd-input-label" for="qd-textarea-active">${escapeHtml(t(locale, 'decisionInputLabel'))}</label>
        <textarea id="qd-textarea-active"
                  class="qd-textarea"
                  data-qd-input="${escapeHtml(draftKey)}"
                  rows="2"
                  placeholder="${escapeHtml(t(locale, 'decisionInputPlaceholder'))}"
                  ${draft.submitting ? 'disabled' : ''}>${escapeHtml(draft.customText)}</textarea>
      </div>

      <div class="qd-actions">
        <button type="button"
                class="qd-submit-btn ${draft.submitting ? 'is-loading' : ''}"
                data-qd-submit="${escapeHtml(draftKey)}"
                ${canSubmit ? '' : 'disabled'}>
          ${draft.submitting ? '<span class="qd-spinner" aria-hidden="true"></span>' : `<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="22" y1="2" x2="11" y2="13"></line><polygon points="22 2 15 22 11 13 2 9 22 2"></polygon></svg>`}
          <span>${escapeHtml(submitLabel)}</span>
        </button>
        ${wsFallbackBtn}
      </div>

      ${feedbackHtml}
    </section>
  `
}

async function handleQuickDecisionSubmit(draftKey: string): Promise<void> {
  if (!selectedNodeId || !snapshot) return
  const locale = getLocale()
  const resolved = findInspectableNode(currentUnifiedGraph, selectedNodeId)
  if (!resolved) return
  const baseTg = snapshot.taskGraphs[resolved.taskId]
  const decision = resolvePendingDecisionForNode(resolved.node, baseTg)
  if (!decision) return

  const draft = getOrCreateDecisionDraft(draftKey)
  if (draft.submitting) return

  const answerText = composeDecisionAnswerText(decision, draft, locale)
  if (!answerText) {
    draft.status = 'error'
    draft.feedbackText = t(locale, 'decisionEmptyError')
    renderNodeInspector(selectedNodeId)
    return
  }

  if (isSnapshotMode || typeof orca === 'undefined' || !orca.plugin?.request) {
    draft.status = 'error'
    draft.feedbackText = t(locale, 'decisionUnavailableError')
    renderNodeInspector(selectedNodeId)
    showToast(draft.feedbackText, 'warning')
    return
  }

  draft.submitting = true
  draft.status = 'idle'
  draft.feedbackText = undefined
  renderNodeInspector(selectedNodeId)

  try {
    const res = await orca.plugin.request('submitDecision', {
      botName: decision.botName,
      itemNumber: decision.itemNumber,
      answerText,
      questionText: decision.questionText,
      questionId: decision.questionId,
      gateId: decision.gateId
    })

    draft.submitting = false
    if (res.ok) {
      draft.status = 'success'
      draft.feedbackText =
        res.mode === 'decision_gate'
          ? t(locale, 'decisionGateSuccess')
          : formatDecisionSuccessMessage(locale, decision.botName)
      showToast(draft.feedbackText, 'success')
      if (selectedNodeId) renderNodeInspector(selectedNodeId)

      if (decisionRefreshTimer) clearTimeout(decisionRefreshTimer)
      decisionRefreshTimer = setTimeout(() => {
        decisionRefreshTimer = undefined
        if (!isSnapshotMode) {
          void fetchSnapshot(true, { resetExpansion: false, autoFit: false })
        }
      }, 1500)
    } else {
      const detail = res.error?.trim() || 'Unknown error'
      draft.status = 'error'
      draft.feedbackText = `${t(locale, 'decisionFailedPrefix')}: ${detail}`
      showToast(draft.feedbackText, 'error')
      if (selectedNodeId) renderNodeInspector(selectedNodeId)
    }
  } catch (err) {
    draft.submitting = false
    const detail = err instanceof Error ? err.message : String(err)
    draft.status = 'error'
    draft.feedbackText = `${t(locale, 'decisionFailedPrefix')}: ${detail}`
    showToast(draft.feedbackText, 'error')
    if (selectedNodeId) renderNodeInspector(selectedNodeId)
  }
}

function renderNodeInspector(nodeId: string): void {
  if (!snapshot) return
  const locale = getLocale()
  const isEn = locale === 'en'
  const resolved = findInspectableNode(currentUnifiedGraph, nodeId)
  if (!resolved) {
    closeInspector()
    return
  }
  const { node: rawNode, taskId, container: parentContainer, stepIndex } = resolved
  const hydrated = nodeDetailCache.get(nodeId)
  const node: GraphNode = hydrated
    ? {
        ...rawNode,
        ...(hydrated.description !== undefined ? { description: hydrated.description } : {}),
        ...(hydrated.doneMeans !== undefined ? { doneMeans: hydrated.doneMeans } : {}),
        ...(hydrated.summary !== undefined ? { summary: hydrated.summary } : {}),
        ...(hydrated.pendingDecision !== undefined ? { pendingDecision: hydrated.pendingDecision } : {}),
        ...(hydrated.qaRounds !== undefined ? { qaRounds: hydrated.qaRounds } : {}),
        ...(hydrated.midRunMessages !== undefined ? { midRunMessages: hydrated.midRunMessages } : {}),
        ...(hydrated.workerAsks !== undefined ? { workerAsks: hydrated.workerAsks } : {}),
        ...(hydrated.escalations !== undefined ? { escalations: hydrated.escalations } : {}),
        ...(hydrated.gateInfo !== undefined ? { gateInfo: hydrated.gateInfo } : {}),
        ...(hydrated.automationInfo !== undefined ? { automationInfo: hydrated.automationInfo } : {}),
        ...(hydrated.remoteHost !== undefined ? { remoteHost: hydrated.remoteHost } : {}),
        ...(hydrated.snoozedUntil !== undefined ? { snoozedUntil: hydrated.snoozedUntil } : {}),
        ...(hydrated.snoozedAt !== undefined ? { snoozedAt: hydrated.snoozedAt } : {}),
        ...(hydrated.timeline !== undefined && hydrated.timeline.length > rawNode.timeline.length
          ? { timeline: hydrated.timeline }
          : {})
      }
    : rawNode
  const baseTg: TaskGraph | undefined = snapshot.taskGraphs[taskId]

  let incoming: { edge: GraphEdge; peer: GraphNode }[] = []
  let outgoing: { edge: GraphEdge; peer: GraphNode }[] = []
  if (baseTg) {
    if (parentContainer) {
      const nodeMap = new Map(baseTg.nodes.map((n) => [n.id, n]))
      incoming = baseTg.edges
        .filter((e) => e.to === node.id)
        .map((e) => ({ edge: e, peer: nodeMap.get(e.from) }))
        .filter((x): x is { edge: GraphEdge; peer: GraphNode } => Boolean(x.peer))
      outgoing = baseTg.edges
        .filter((e) => e.from === node.id)
        .map((e) => ({ edge: e, peer: nodeMap.get(e.to) }))
        .filter((x): x is { edge: GraphEdge; peer: GraphNode } => Boolean(x.peer))
    } else if (currentUnifiedGraph) {
      const chainEdges = currentUnifiedGraph.edges.filter(
        (e) => e.category === 'chain' && e.taskId === taskId
      )
      const taskNodeMap = new Map<string, GraphNode>()
      const rootNode = baseTg.nodes.find((n) => n.kind === 'item') ?? baseTg.nodes[0]
      if (rootNode) taskNodeMap.set(taskId, rootNode)
      for (const cn of currentUnifiedGraph.chainNodes) {
        if (cn.taskId === taskId) taskNodeMap.set(cn.id, cn.node)
      }
      const queryId = node.kind === 'item' ? taskId : node.id
      incoming = chainEdges
        .filter((e) => e.to === queryId)
        .map((e) => ({ edge: e as GraphEdge, peer: taskNodeMap.get(e.from) }))
        .filter((x): x is { edge: GraphEdge; peer: GraphNode } => Boolean(x.peer))
      outgoing = chainEdges
        .filter((e) => e.from === queryId)
        .map((e) => ({ edge: e as GraphEdge, peer: taskNodeMap.get(e.to) }))
        .filter((x): x is { edge: GraphEdge; peer: GraphNode } => Boolean(x.peer))
    }
  }

  const kindLabel = node.isWorkerContainer
    ? t(locale, 'inspectorWorkerContainerKind')
    : stepIndex !== undefined
      ? isEn
        ? `Worker · Step ${stepIndex}`
        : `Worker · 第 ${stepIndex} 轮`
      : nodeKindLabel(node.kind, node.milestoneKind, node.crossKind, locale)
  const kindTerm = nodeToGlossaryTerm(node.kind, node.milestoneKind, node.crossKind)
  inspKindWrapEl.innerHTML = `<span class="insp-kind">${escapeHtml(kindLabel)}</span>${renderHelpDot(kindTerm, '', locale)}`

  const nowMs = snapshot.generatedAt ?? Date.now()
  const rootItemNode = baseTg?.nodes.find((n) => n.kind === 'item') ?? baseTg?.nodes[0]
  const isQaNode = node.kind === 'qa'
  const isPendingQa =
    (node.qaStatus ?? (node.status === 'needs_you' ? 'pending' : 'answered')) === 'pending'
  const effectiveSnoozedUntil =
    node.snoozedUntil ??
    (node.status === 'needs_you' || (isQaNode && isPendingQa)
      ? rootItemNode?.snoozedUntil
      : undefined)
  const effectiveSnoozedAt = node.snoozedAt ?? rootItemNode?.snoozedAt
  const isSnoozedActive =
    (node.status === 'needs_you' || (isQaNode && isPendingQa)) &&
    typeof effectiveSnoozedUntil === 'number' &&
    effectiveSnoozedUntil > nowMs

  if (isSnoozedActive) {
    inspStatusEl.textContent = t(locale, 'snoozedStatusLabel')
    inspStatusEl.dataset.status = 'snoozed'
  } else if (isQaNode) {
    inspStatusEl.textContent = isPendingQa
      ? t(locale, 'qaCompactPending')
      : t(locale, 'inspectorQaDecided')
    inspStatusEl.dataset.status = isPendingQa ? 'needs_you' : 'done'
  } else {
    inspStatusEl.textContent = statusLabel(node.status, locale)
    inspStatusEl.dataset.status = node.status
  }

  const snoozeBannerHtml =
    isSnoozedActive && effectiveSnoozedUntil !== undefined
      ? `
        <section class="insp-snooze-banner" role="note" aria-label="${escapeHtml(t(locale, 'snoozedDrawerTitlePrefix'))}">
          <div class="insp-snooze-head">
            <span class="insp-snooze-head-left">
              <span class="st-ico-wrap" data-status="snoozed">${renderSemanticSvg('status_snoozed', { size: 14 })}</span>
              <span class="insp-snooze-title">${escapeHtml(t(locale, 'snoozedDrawerTitlePrefix'))} · ${escapeHtml(formatSnoozeUntilFull(effectiveSnoozedUntil))}</span>
            </span>
            <span class="insp-snooze-countdown">${escapeHtml(formatSnoozeCountdown(effectiveSnoozedUntil, nowMs, locale))}</span>
          </div>
          <div class="insp-snooze-meta">
            ${effectiveSnoozedAt ? `<span class="insp-snooze-at">${escapeHtml(t(locale, 'snoozedSetAtPrefix'))} ${escapeHtml(formatClockTime(effectiveSnoozedAt))}</span>` : ''}
            <span class="insp-snooze-hint">${escapeHtml(t(locale, 'snoozedDrawerActionHint'))}</span>
          </div>
        </section>
      `
      : ''

  const pendingDecision = resolvePendingDecisionForNode(node, baseTg)
  const quickDecisionHtml = pendingDecision
    ? renderQuickDecisionCardHtml(
        pendingDecision,
        decisionDraftKey(pendingDecision, node.id),
        node.workspaceId,
        locale,
        isSnoozedActive
      )
    : ''

  const httpLinks = node.links.filter((l) => isHttpUrl(l.ref))
  const isLinkMilestone = node.milestoneKind === 'link'

  const actionButtons: string[] = []
  if (parentContainer) {
    const backLbl = isEn ? `← Back to ${parentContainer.title}` : `← 返回 ${parentContainer.title}`
    actionButtons.push(
      `<button class="action-btn" type="button" data-jump-node="${escapeHtml(parentContainer.id)}">${escapeHtml(backLbl)}</button>`
    )
  }
  if (isLinkMilestone && httpLinks.length > 0) {
    const firstLnk = httpLinks[0]
    const btnText = isEn
      ? `Open ${firstLnk.label} in Browser`
      : `在浏览器打开 ${firstLnk.label}`
    actionButtons.push(
      `<button class="action-btn primary" type="button" data-external-url="${escapeHtml(firstLnk.ref)}">${externalLinkIconSvg(12.5)}<span>${escapeHtml(btnText)}</span></button>`
    )
  }
  if (node.targetTaskId && snapshot.taskGraphs[node.targetTaskId]) {
    const peerLabel = node.targetTaskNumber
      ? `${t(locale, 'inspectorExpandPeerTask')} (#${node.targetTaskNumber})`
      : t(locale, 'inspectorExpandPeerTask')
    actionButtons.push(
      `<button class="action-btn primary" type="button" data-drill-task="${escapeHtml(node.targetTaskId)}">${escapeHtml(peerLabel)}</button>`
    )
  }
  if (node.workspaceId && !pendingDecision) {
    const cls =
      !isLinkMilestone && (actionButtons.length === 0 || (!parentContainer && !node.targetTaskId))
        ? 'primary'
        : ''
    actionButtons.push(
      `<button class="action-btn ${cls}" type="button" data-nav="workspace" data-workspace-id="${escapeHtml(node.workspaceId)}">${escapeHtml(t(locale, 'inspectorOpenWorkspace'))}</button>`
    )
  }
  if (node.terminalId) {
    actionButtons.push(
      `<button class="action-btn" type="button" data-nav="terminal" data-terminal-id="${escapeHtml(node.terminalId)}" data-workspace-id="${escapeHtml(node.workspaceId ?? '')}">${escapeHtml(t(locale, 'inspectorFocusTerminal'))}</button>`
    )
  }
  const extraQuickLinks = isLinkMilestone ? httpLinks.slice(1, 3) : httpLinks.slice(0, 2)
  for (const lnk of extraQuickLinks) {
    const btnText = isEn ? `Open ${lnk.label}` : `打开 ${lnk.label}`
    actionButtons.push(
      `<button class="action-btn" type="button" data-external-url="${escapeHtml(lnk.ref)}">${externalLinkIconSvg(12)}<span>${escapeHtml(btnText)}</span></button>`
    )
  }

  const isContainerNode = Boolean(node.isWorkerContainer && node.containerItems)
  const qaRounds = node.qaRounds ?? []

  const allInspectorContainerItems = (node.allContainerItems ?? node.containerItems ?? []).filter(
    (i): i is Exclude<WorkerContainerItem, { kind: 'collapsed_group' }> =>
      i.kind !== 'collapsed_group'
  )

  const containerQaCount = isContainerNode
    ? allInspectorContainerItems.filter((i) => i.kind === 'qa').length
    : 0

  const roundsCountVal = Math.max(1, qaRounds.length)
  const workerStepsVal = node.workerStepsCount ?? 0

  const metaItems: { label: string; val: string; term?: string }[] = isQaNode
    ? [
        {
          label: t(locale, 'inspectorMetaQaStatus'),
          val: isSnoozedActive
            ? t(locale, 'snoozedStatusLabel')
            : isPendingQa
              ? t(locale, 'qaCompactPending')
              : t(locale, 'inspectorQaDecided')
        },
        {
          label: t(locale, 'inspectorMetaQaRounds'),
          val: isEn
            ? `${roundsCountVal} ${pluralEn(roundsCountVal, 'round')}`
            : `${roundsCountVal} 轮问答`
        },
        {
          label: isPendingQa
            ? t(locale, 'inspectorMetaAskedAt')
            : t(locale, 'inspectorMetaLastReply'),
          val: formatClockTime(node.updatedAt ?? node.startedAt)
        }
      ]
    : isContainerNode
      ? [
          { label: t(locale, 'inspectorMetaStatus'), val: statusLabel(node.status, locale) },
          {
            label: t(locale, 'inspectorMetaIterations'),
            val: isEn
              ? containerQaCount > 0
                ? `${workerStepsVal} ${pluralEn(workerStepsVal, 'step')} · ${containerQaCount} Q&A`
                : `${workerStepsVal} ${pluralEn(workerStepsVal, 'step')}`
              : containerQaCount > 0
                ? `共 ${workerStepsVal} 轮 · ${containerQaCount} 次拍板`
                : `共 ${workerStepsVal} 轮`
          },
          {
            label: t(locale, 'inspectorMetaLastActive'),
            val: formatClockTime(node.updatedAt ?? node.startedAt)
          }
        ]
      : [
          {
            label: t(locale, 'inspectorMetaStatus'),
            val: isSnoozedActive ? t(locale, 'snoozedStatusLabel') : statusLabel(node.status, locale)
          },
          {
            label: t(locale, 'inspectorMetaLastActive'),
            val: formatClockTime(node.updatedAt ?? node.startedAt)
          }
        ]

  if (node.durationMs !== undefined) {
    metaItems.push({
      label: isQaNode
        ? isPendingQa
          ? t(locale, 'inspectorMetaWaitDuration')
          : t(locale, 'inspectorMetaResponseDuration')
        : isContainerNode
          ? t(locale, 'inspectorMetaTotalDuration')
          : t(locale, 'inspectorMetaDuration'),
      val: formatDuration(node.durationMs)
    })
  }
  if (node.model || node.agent) {
    metaItems.push({
      label: t(locale, 'inspectorMetaModelAgent'),
      val: node.model ?? node.agent ?? '—'
    })
  }
  if (node.kind === 'worker' && node.shortSessionId) {
    metaItems.push({
      label: t(locale, 'inspectorMetaSessionId'),
      val: node.shortSessionId
    })
  }
  if (node.kind === 'worker' && node.workerGroupLabel) {
    metaItems.push({
      label: t(locale, 'inspectorMetaWorkspace'),
      val: node.workerGroupLabel
    })
  }
  if (node.remoteHost) {
    metaItems.push({
      label: t(locale, 'remoteBadgePrefix'),
      val: node.remoteHost
    })
  }
  if (node.kind === 'worker' && node.workerCollabMode) {
    const modeKey =
      node.workerCollabMode === 'serial_relay'
        ? 'collabModeSerial'
        : node.workerCollabMode === 'pingpong_handoff'
          ? 'collabModePingPong'
          : node.workerCollabMode === 'parallel_workers'
            ? 'collabModeParallel'
            : 'collabModeSingle'
    metaItems.push({
      label: t(locale, 'inspectorMetaCollabMode'),
      val: t(locale, modeKey)
    })
  }
  if (node.itemNumber && !isQaNode) {
    metaItems.push({ label: t(locale, 'inspectorMetaTaskNumber'), val: `#${node.itemNumber}` })
  }
  if (node.dispatchId) {
    metaItems.push({
      label: isContainerNode
        ? t(locale, 'inspectorMetaLatestDispatch')
        : t(locale, 'inspectorMetaDispatch'),
      val: node.dispatchId,
      term: 'Dispatch ID'
    })
  }
  if (node.targetBotName) {
    metaItems.push({
      label: t(locale, 'inspectorMetaTargetBot'),
      val: node.targetBotName,
      term: 'Bot'
    })
  }
  if (node.subtitle && node.kind === 'subagent') {
    metaItems.push({
      label: t(locale, 'inspectorMetaTokens'),
      val: node.subtitle,
      term: 'Subagent'
    })
  }

  // Dedicated PR / MR & External Links section in drawer (direct click to open external browser)
  const extLinksSectionHtml =
    httpLinks.length > 0
      ? `
        <div class="insp-section">
          <h4>${escapeHtml(t(locale, 'inspectorLinksHeading'))} (${httpLinks.length})</h4>
          <div class="ext-link-list">
            ${httpLinks
              .map((lnk) => {
                const validated = validateExternalHttpUrl(lnk.ref)
                const shortUrl = validated.ok ? validated.displayHostPath : lnk.ref
                return `
                  <button class="ext-link-row" type="button" data-external-url="${escapeHtml(lnk.ref)}" title="${escapeHtml(lnk.ref)}">
                    <span class="ext-link-main">
                      <span class="ext-link-label">${nodeIconSvg({ ...node, kind: 'milestone', milestoneKind: 'link' })}<span>${escapeHtml(lnk.label)}</span></span>
                      <span class="ext-link-url">${escapeHtml(shortUrl)}</span>
                    </span>
                    <span class="ext-link-open-tag">${externalLinkIconSvg(10.5)}<span>${escapeHtml(t(locale, 'inspectorOpenInBrowser'))}</span></span>
                  </button>
                `
              })
              .join('')}
          </div>
        </div>
      `
      : ''

  const containerStepsHeading = isEn
    ? `Worker Steps (${workerStepsVal} ${pluralEn(workerStepsVal, 'step')}${containerQaCount > 0 ? ` · ${containerQaCount} Q&A` : ''})`
    : `容器内迭代步骤 (${workerStepsVal} 轮${containerQaCount > 0 ? ` · ${containerQaCount} 次拍板` : ''})`

  const containerStepsHtml =
    isContainerNode && allInspectorContainerItems.length > 0
      ? `
        <div class="insp-section">
          <h4>${escapeHtml(containerStepsHeading)}</h4>
          <div class="rel-list">
            ${allInspectorContainerItems
              .map((item) => {
                if (item.kind === 'step') {
                  const s = item.node
                  const dur = s.durationMs ? formatDuration(s.durationMs) : statusLabel(s.status, locale)
                  const isMultiStep =
                    node.workerCollabMode === 'pingpong_handoff' && s.workerIndex !== undefined
                  const wTag = isMultiStep
                    ? `<span class="rel-wchip" data-w-slot="${getWorkerVisualSlot(s.workerIndex, s.workerRole)}">W${s.workerIndex}${s.workerRole === 'review' ? `·${escapeHtml(t(locale, 'workerRoleReview'))}` : ''}</span>`
                    : ''
                  const newTag =
                    isMultiStep && s.isNewWorker
                      ? `<span class="rel-new-tag">${escapeHtml(t(locale, 'workerNewBadge'))}</span>`
                      : ''
                  return `
                    <button class="rel-chip" type="button" data-jump-node="${escapeHtml(s.id)}">
                      <span class="rel-main">
                        <span class="st-ico-wrap" data-status="${escapeHtml(s.status)}">${renderStatusIcon(s.status, 12)}</span>
                        ${wTag}
                        <span class="rel-title">#${item.index} ${escapeHtml(s.title)}</span>
                        ${newTag}
                      </span>
                      <span class="rel-edge-tag">${escapeHtml(dur)}</span>
                    </button>
                  `
                }
                const q = item.node
                const roundsCnt = q.qaRounds?.length ?? q.eventCount ?? 1
                const tag = isEn
                  ? roundsCnt > 1
                    ? `Q&A ×${roundsCnt}`
                    : 'Q&A'
                  : roundsCnt > 1
                    ? `问答 ×${roundsCnt}`
                    : '问答'
                return `
                  <button class="rel-chip has-qa-reply" type="button" data-jump-node="${escapeHtml(q.id)}">
                    <span class="rel-chip-row">
                      <span class="rel-main">
                        <span class="st-ico-wrap" data-status="needs_you">${renderStatusIcon('needs_you', 12)}</span>
                        <span class="rel-title">${escapeHtml(q.title)}</span>
                      </span>
                      <span class="rel-edge-tag">${escapeHtml(tag)}</span>
                    </span>
                  </button>
                `
              })
              .join('')}
          </div>
        </div>
      `
      : ''

  const crossLinksHeading = isEn
    ? `Cross-Bot Links (${node.crossLinks?.length ?? 0})`
    : `跨 Bot 协作关联 (${node.crossLinks?.length ?? 0})`

  const crossLinksHtml =
    node.crossLinks && node.crossLinks.length > 0
      ? `
        <div class="insp-section">
          <h4>${escapeHtml(crossLinksHeading)}</h4>
          <div class="rel-list">
            ${node.crossLinks
              .map((cl) => {
                const relTerm = crossRelationToGlossaryTerm(cl.kind)
                const relWord = crossRelationLabel(cl.kind, locale)
                const countSuffix = cl.count > 1 ? ` ×${cl.count}` : ''
                const replySuffix =
                  cl.replyStatus === 'answered'
                    ? ' ✓'
                    : cl.replyStatus === 'pending'
                      ? isEn
                        ? ' · pending'
                        : ' · 待答'
                      : ''
                const dirTag = isEn
                  ? cl.direction === 'incoming'
                    ? `${relWord}${countSuffix} ←${replySuffix}`
                    : `${relWord}${countSuffix} →${replySuffix}`
                  : cl.direction === 'incoming'
                    ? `来自${relWord}${countSuffix}${replySuffix}`
                    : `${relWord}给${countSuffix}${replySuffix}`
                const canDrill = Boolean(cl.peerTaskId && snapshot?.taskGraphs[cl.peerTaskId])
                const titleText = cl.peerTaskNumber
                  ? `${cl.peerBotName} · #${cl.peerTaskNumber} ${cl.peerTaskTitle ?? cl.subject}`
                  : `${cl.peerBotName} · ${cl.subject}`
                if (canDrill) {
                  return `
                    <button class="rel-chip" type="button" data-drill-task="${escapeHtml(cl.peerTaskId!)}" title="${escapeHtml(cl.subject)}">
                      <span class="rel-main">
                        <span class="rel-title">${escapeHtml(titleText)}</span>
                      </span>
                      <span class="rel-edge-tag">${escapeHtml(dirTag)}${renderHelpDot(relTerm, '', locale)}${isEn ? '' : ' →'}</span>
                    </button>
                  `
                }
                return `
                  <div class="rel-chip" style="cursor: default;" title="${escapeHtml(cl.subject)}">
                    <span class="rel-main">
                      <span class="rel-title">${escapeHtml(titleText)}</span>
                    </span>
                    <span class="rel-edge-tag">${escapeHtml(dirTag)}${renderHelpDot(relTerm, '', locale)}</span>
                  </div>
                `
              })
              .join('')}
          </div>
        </div>
      `
      : ''

  const qaSectionHtml =
    isQaNode && qaRounds.length > 0
      ? `
        <div class="insp-section qa-drawer-section">
          <h4>${escapeHtml(t(locale, 'inspectorQaHeading'))}${
            qaRounds.length > 1
              ? `<span class="qa-heading-badge">${escapeHtml(
                  isEn ? `${qaRounds.length} rounds` : `${qaRounds.length} 轮问答`
                )}</span>`
              : ''
          }</h4>
          <div class="qa-rounds-list">
            ${qaRounds
              .map((round, idx) => {
                const roundHeading =
                  qaRounds.length > 1
                    ? isEn
                      ? `Round ${idx + 1}`
                      : `第 ${idx + 1} 轮`
                    : t(locale, 'inspectorQaRoundSingle')
                const timeMeta = [
                  formatClockTime(round.askedAt),
                  round.responseDurationMs !== undefined
                    ? isEn
                      ? `Replied in ${formatDuration(round.responseDurationMs)}`
                      : `响应 ${formatDuration(round.responseDurationMs)}`
                    : ''
                ]
                  .filter(Boolean)
                  .join(' · ')

                const promptsHtml =
                  round.prompts.length > 1
                    ? `<ol class="qa-prompt-ol">${round.prompts
                        .map((p) => `<li>${escapeHtml(p)}</li>`)
                        .join('')}</ol>`
                    : `<div class="qa-prompt-single">${escapeHtml(round.prompts[0] ?? t(locale, 'qaPopoverFallbackPrompt'))}</div>`

                const trimmedCtx = round.context?.trim() ?? ''
                const showContext =
                  trimmedCtx.length > 0 && trimmedCtx !== (round.prompts[0]?.trim() ?? '')
                const openCtxByDefault = qaRounds.length === 1 || round.status === 'pending'
                const contextHtml = showContext
                  ? `
                    <details class="qa-context-details" ${openCtxByDefault ? 'open' : ''}>
                      <summary>${escapeHtml(t(locale, 'inspectorQaContextSummary'))}</summary>
                      <div class="qa-context-body">${escapeHtml(trimmedCtx)}</div>
                    </details>
                  `
                  : ''

                const answerHtml =
                  round.status === 'answered'
                    ? `
                      <div class="qa-bubble qa-bubble-answer">
                        <div class="qa-bubble-role">
                          <span class="qa-tag qa-tag-a">${escapeHtml(t(locale, 'inspectorQaAnswerTag'))}</span>
                          <span>${escapeHtml(t(locale, 'inspectorQaAnswerRole'))}</span>
                          ${
                            round.answeredAt
                              ? `<span class="qa-ans-time">${escapeHtml(formatClockTime(round.answeredAt))}</span>`
                              : ''
                          }
                        </div>
                        <div class="qa-answer-text">${escapeHtml(round.answerText ?? '')}</div>
                      </div>
                    `
                    : isSnoozedActive && effectiveSnoozedUntil !== undefined
                      ? `
                        <div class="qa-bubble qa-bubble-pending is-snoozed">
                          <span class="st-ico-wrap" data-status="snoozed">${renderSemanticSvg('status_snoozed', { size: 12.5 })}</span>
                          <span>${escapeHtml(formatSnoozeBadgeLabel(effectiveSnoozedUntil, nowMs, locale))}</span>
                        </div>
                      `
                      : `
                        <div class="qa-bubble qa-bubble-pending">
                          <span class="st-ico-wrap pulse-amber" data-status="needs_you">${renderStatusIcon('needs_you', 12.5)}</span>
                          <span>${escapeHtml(t(locale, 'inspectorQaPending'))}</span>
                        </div>
                      `

                return `
                  <div class="qa-round-card" data-qa-status="${escapeHtml(round.status)}">
                    <div class="qa-round-meta">
                      <span class="qa-round-idx">${escapeHtml(roundHeading)}</span>
                      <span class="qa-round-times">${escapeHtml(timeMeta)}</span>
                    </div>
                    <div class="qa-bubble qa-bubble-ask">
                      <div class="qa-bubble-role">
                        <span class="qa-tag qa-tag-q">${escapeHtml(t(locale, 'inspectorQaAskTag'))}</span>
                        <span>${escapeHtml(t(locale, 'inspectorQaAskRole'))}</span>
                      </div>
                      ${promptsHtml}
                      ${contextHtml}
                    </div>
                    ${answerHtml}
                  </div>
                `
              })
              .join('')}
          </div>
        </div>
      `
      : ''

  const relSection = (
    heading: string,
    rows: { edge: GraphEdge; peer: GraphNode }[],
    direction: 'incoming' | 'outgoing'
  ) => {
    if (rows.length === 0) return ''
    return `
      <div class="insp-section">
        <h4>${escapeHtml(heading)} (${rows.length})</h4>
        <div class="rel-list">
          ${rows
            .map(({ edge, peer }) => {
              const relTerm = edgeKindToGlossaryTerm(edge.kind)
              const relText =
                localizeEdgeLabel(edge.kind, edge.label, locale) ?? edgeKindLabel(edge.kind, locale)
              const peerTitle =
                peer.kind === 'item' && peer.itemNumber
                  ? `#${peer.itemNumber} ${peer.title}`
                  : peer.kind === 'qa'
                    ? `${nodeKindLabel('qa', undefined, undefined, locale)} · ${peer.title}`
                    : peer.title
              const jumpTargetId = peer.kind === 'item' ? taskId : peer.id

              const triggerReply =
                direction === 'incoming' && peer.kind === 'qa'
                  ? (node.triggeredByReplySummary ??
                    (peer.qaStatus === 'answered' ? peer.qaAnswerPreview : undefined))
                  : undefined

              const isPeerSnoozed = peer.status === 'needs_you' && Boolean(peer.isSnoozed)
              const peerDotStatus = isPeerSnoozed
                ? 'snoozed'
                : peer.kind === 'qa'
                  ? 'needs_you'
                  : peer.status
              const peerIconHtml = isPeerSnoozed
                ? renderSemanticSvg('status_snoozed', { size: 12 })
                : renderStatusIcon(peer.kind === 'qa' ? 'needs_you' : peer.status, 12)

              return `
                <button class="rel-chip ${triggerReply ? 'has-qa-reply' : ''}" type="button" data-jump-node="${escapeHtml(jumpTargetId)}">
                  <span class="rel-chip-row">
                    <span class="rel-main">
                      <span class="st-ico-wrap" data-status="${escapeHtml(peerDotStatus)}">${peerIconHtml}</span>
                      <span class="rel-title">${escapeHtml(peerTitle)}</span>
                    </span>
                    <span class="rel-edge-tag">${escapeHtml(relText)}${renderHelpDot(relTerm, '', locale)}</span>
                  </span>
                  ${
                    triggerReply
                      ? `<span class="rel-qa-reply"><span class="rel-qa-reply-label">${escapeHtml(t(locale, 'inspectorTriggerReplyLabel'))}</span>${escapeHtml(triggerReply)}</span>`
                      : ''
                  }
                </button>
              `
            })
            .join('')}
        </div>
      </div>
    `
  }

  // P0-1: Mid-run messages section in drawer
  const midRunList = node.midRunMessages ?? []
  const midRunSectionHtml =
    midRunList.length > 0
      ? `
        <div class="insp-section insp-midmsg-section">
          <h4>${renderSemanticSvg('event_mid_msg', { size: 13 })}<span>${escapeHtml(t(locale, 'midRunDrawerHeading'))} (${midRunList.length})</span></h4>
          <div class="insp-event-list">
            ${midRunList
              .map(
                (m) => `
                  <div class="insp-event-card is-midmsg">
                    <div class="insp-event-head">
                      <span class="insp-event-actor">${escapeHtml(m.fromLabel)}</span>
                      <span class="insp-event-meta">
                        <span class="insp-delivery-pill ${m.delivered ? 'is-delivered' : 'is-queued'}">${escapeHtml(
                          m.delivered ? t(locale, 'midRunDelivered') : t(locale, 'midRunQueued')
                        )}</span>
                        <span class="tl-time">${escapeHtml(formatClockTime(m.createdAt))}</span>
                      </span>
                    </div>
                    <div class="insp-event-subj">${escapeHtml(m.subject)}</div>
                    ${m.bodyPreview ? `<div class="insp-event-body">${escapeHtml(m.bodyPreview)}</div>` : ''}
                  </div>
                `
              )
              .join('')}
          </div>
        </div>
      `
      : ''

  // P0-2: Worker internal asks section in drawer (Teal theme — distinct from Amber Owner Q&A)
  const workerAskList = node.workerAsks ?? []
  const workerAskSectionHtml =
    workerAskList.length > 0
      ? `
        <div class="insp-section insp-ask-section">
          <h4>${renderSemanticSvg('event_worker_ask', { size: 13 })}<span>${escapeHtml(t(locale, 'workerAskDrawerHeading'))} (${workerAskList.length})</span></h4>
          <div class="insp-event-list">
            ${workerAskList
              .map((a) => {
                const durStr =
                  a.responseDurationMs !== undefined ? formatDuration(a.responseDurationMs) : ''
                return `
                  <div class="insp-event-card is-ask" data-ask-status="${escapeHtml(a.status)}">
                    <div class="insp-event-head">
                      <span class="ask-tag-q">${escapeHtml(t(locale, 'workerAskQuestionTag'))}</span>
                      <span class="insp-event-subj">${escapeHtml(a.questionSubject)}</span>
                      <span class="tl-time">${escapeHtml(formatClockTime(a.createdAt))}${durStr ? ` · ${escapeHtml(durStr)}` : ''}</span>
                    </div>
                    <div class="insp-event-body">${escapeHtml(a.questionText)}</div>
                    ${
                      a.answerText
                        ? `<div class="insp-ask-reply"><span class="ask-tag-a">${escapeHtml(t(locale, 'workerAskAnswerTag'))}</span><div class="insp-ask-reply-body">${escapeHtml(a.answerText)}</div></div>`
                        : `<div class="insp-ask-pending">${escapeHtml(t(locale, 'workerAskWaitingReply'))}</div>`
                    }
                  </div>
                `
              })
              .join('')}
          </div>
        </div>
      `
      : ''

  // P0-3: Escalation events section in drawer
  const escList = node.escalations ?? []
  const escSectionHtml =
    escList.length > 0
      ? `
        <div class="insp-section insp-esc-section">
          <h4>${renderSemanticSvg(escList.every((e) => e.recovered) ? 'event_recovered' : 'event_escalated', { size: 13 })}<span>${escapeHtml(t(locale, 'escalationDrawerHeading'))} (${escList.length})</span></h4>
          <div class="insp-event-list">
            ${escList
              .map((e) => {
                const recDur =
                  e.recoveryDurationMs !== undefined
                    ? `${t(locale, 'escalationRecoveryTime')} ${formatDuration(e.recoveryDurationMs)}`
                    : ''
                return `
                  <div class="insp-event-card ${e.recovered ? 'is-recovered' : 'is-escalated'}">
                    <div class="insp-event-head">
                      <span class="insp-event-subj">${escapeHtml(e.subject)}</span>
                      <span class="insp-event-meta">
                        <span class="insp-delivery-pill ${e.recovered ? 'is-recovered' : 'is-escalated'}">${escapeHtml(
                          e.recovered
                            ? t(locale, 'escalationRecoveredBadge')
                            : t(locale, 'escalationActiveBadge')
                        )}</span>
                        <span class="tl-time">${escapeHtml(formatClockTime(e.createdAt))}</span>
                      </span>
                    </div>
                    <div class="insp-event-body">${escapeHtml(e.reason)}</div>
                    ${recDur ? `<div class="insp-event-foot">${escapeHtml(recDur)}</div>` : ''}
                  </div>
                `
              })
              .join('')}
          </div>
        </div>
      `
      : ''

  // P1-7: Decision Gate detail section in drawer
  const gateSectionHtml = node.gateInfo
    ? `
      <div class="insp-section insp-gate-section">
        <h4>${renderSemanticSvg('trigger_gate', { size: 13 })}<span>${escapeHtml(t(locale, 'gateDrawerHeading'))}</span></h4>
        <div class="insp-event-card is-gate">
          <div class="insp-event-head">
            <span class="insp-delivery-pill ${node.gateInfo.status === 'pending' ? 'is-queued' : 'is-delivered'}">${escapeHtml(
              node.gateInfo.status === 'pending'
                ? t(locale, 'gateBadgePending')
                : t(locale, 'gateBadgeResolved')
            )}</span>
            <span class="tl-time">${escapeHtml(formatClockTime(node.gateInfo.createdAt))}</span>
          </div>
          <div class="insp-event-body">${escapeHtml(node.gateInfo.question)}</div>
          ${
            node.gateInfo.resolution
              ? `<div class="insp-event-foot"><strong>${escapeHtml(t(locale, 'gateResolutionLabel'))}:</strong> ${escapeHtml(node.gateInfo.resolution)}</div>`
              : ''
          }
        </div>
      </div>
    `
    : ''

  // P1-6: Automation / PR-Watch wake trigger detail section in drawer
  const automationSectionHtml = node.automationInfo
    ? `
      <div class="insp-section insp-auto-section">
        <h4>${renderSemanticSvg('trigger_automation', { size: 13 })}<span>${escapeHtml(t(locale, 'automationDrawerHeading'))}</span></h4>
        <div class="insp-event-card is-auto">
          <div class="insp-event-subj">${escapeHtml(node.automationInfo.name)}</div>
          ${
            node.automationInfo.schedule
              ? `<div class="insp-event-foot"><strong>${escapeHtml(t(locale, 'automationScheduleLabel'))}:</strong> <code>${escapeHtml(node.automationInfo.schedule)}</code></div>`
              : ''
          }
          ${
            node.automationInfo.nextRunAt
              ? `<div class="insp-event-foot"><strong>${escapeHtml(t(locale, 'automationNextRunLabel'))}:</strong> ${escapeHtml(formatClockTime(node.automationInfo.nextRunAt))}</div>`
              : ''
          }
          ${
            node.automationInfo.waitNote
              ? `<div class="insp-event-body">${escapeHtml(node.automationInfo.waitNote)}</div>`
              : ''
          }
        </div>
      </div>
    `
    : ''

  const timelineHtml =
    node.timeline.length > 0
      ? `
        <div class="insp-section">
          <h4>${escapeHtml(t(locale, 'inspectorTimelineHeading'))} (${node.timeline.length})</h4>
          <div class="timeline">
            ${[...node.timeline]
              .reverse()
              .slice(0, 24)
              .map(
                (entry) => `
                  <div class="tl-item">
                    <div class="tl-head">
                      <span class="tl-actor">${escapeHtml(localizeActorLabel(entry.actorLabel, locale))}</span>
                      <span class="tl-time">${escapeHtml(formatClockTime(entry.at))}</span>
                    </div>
                    <div class="tl-summary">${escapeHtml(localizeTimelineSummary(entry, locale))}</div>
                    ${entry.detail ? `<div class="tl-detail">${escapeHtml(entry.detail)}</div>` : ''}
                  </div>
                `
              )
              .join('')}
          </div>
        </div>
      `
      : ''

  const headingTitle =
    node.kind === 'item' && node.itemNumber
      ? `#${node.itemNumber} ${node.title}`
      : isEn && node.milestoneKind === 'link' && node.links.length > 1
        ? `${node.links[0].label} +${node.links.length - 1} more`
        : node.title

  inspectorBodyEl.innerHTML = `
    <h3 class="insp-title">${escapeHtml(headingTitle)}</h3>
    ${snoozeBannerHtml}
    ${quickDecisionHtml}
    ${actionButtons.length > 0 ? `<div class="insp-actions">${actionButtons.join('')}</div>` : ''}
    <div id="insp-feedback" class="insp-feedback" hidden></div>
    ${midRunSectionHtml}
    ${workerAskSectionHtml}
    ${escSectionHtml}

    <div class="meta-grid">
      ${metaItems
        .map(
          (m) => `
            <div class="meta-cell">
              <span class="meta-label">${escapeHtml(m.label)}${renderHelpDot(m.term, '', locale)}</span>
              <span class="meta-val">${escapeHtml(m.val)}</span>
            </div>
          `
        )
        .join('')}
    </div>

    ${extLinksSectionHtml}

    ${
      node.doneMeans
        ? `<div class="insp-section"><h4>${escapeHtml(t(locale, 'inspectorDoneMeans'))}</h4><div class="insp-box">${escapeHtml(node.doneMeans)}</div></div>`
        : ''
    }

    ${
      node.description && node.description !== node.summary
        ? `<div class="insp-section"><h4>${escapeHtml(t(locale, 'inspectorDescription'))}</h4><div class="insp-box">${escapeHtml(node.description)}</div></div>`
        : ''
    }

    ${qaSectionHtml}
    ${gateSectionHtml}
    ${automationSectionHtml}
    ${containerStepsHtml}

    ${
      !isQaNode && !isContainerNode && !isLinkMilestone && node.summary
        ? `<div class="insp-section"><h4>${escapeHtml(t(locale, 'inspectorSummaryHeading'))}</h4><div class="insp-box">${escapeHtml(node.summary)}</div></div>`
        : ''
    }

    ${crossLinksHtml}
    ${relSection(t(locale, 'inspectorUpstreamHeading'), incoming, 'incoming')}
    ${relSection(t(locale, 'inspectorDownstreamHeading'), outgoing, 'outgoing')}
    ${timelineHtml}
  `
}

// ==================== Data Fetching & Document Sync ====================

function initDefaultExpansion(snap: GraphSnapshot, preferredTaskId?: string | null): void {
  collapsedBotIds.clear()
  autoExpandedTaskId = null
  userCollapsedAll = false
  const pick =
    (preferredTaskId && snap.taskGraphs[preferredTaskId] ? preferredTaskId : null) ??
    pickDefaultTaskId(snap)
  expandedTaskIds = new Set(pick ? [pick] : [])
  lastInteractedTaskId = pick
}

function applyFocusIntent(intent: FocusIntent | null): void {
  if (!intent || !snapshot) return
  if (intent.range && intent.range !== activeRange && !isSnapshotMode) {
    activeRange = intent.range
    syncRangeButtons()
  }
  const targetTask =
    intent.activeTaskId ??
    (intent.focusNodeId ? findTaskIdForNode(snapshot, intent.focusNodeId) : null)
  if (targetTask && snapshot.taskGraphs[targetTask]) {
    expandTaskInPlace(targetTask, {
      panIntoView: true,
      openDrawer: false
    })
    if (intent.focusNodeId && intent.focusNodeId !== targetTask) {
      openInspector(intent.focusNodeId)
      const box = getBoxForNodeId(currentUnifiedGraph, intent.focusNodeId)
      if (box) panToKeepBoxVisible(box)
    }
    return
  }
  if (intent.focusBotId) {
    const botNodeId = `bot:${intent.focusBotId}`
    openInspector(botNodeId)
    const box = getBoxForNodeId(currentUnifiedGraph, botNodeId)
    if (box) panToKeepBoxVisible(box)
  }
}

async function fetchSnapshot(
  forceRefresh = false,
  options?: { resetExpansion?: boolean; autoFit?: boolean }
): Promise<void> {
  btnRefresh.classList.add('spinning')
  try {
    const next = await orca.plugin.request('graph.getSnapshot', {
      range: activeRange,
      forceRefresh
    })
    isSnapshotMode = false
    lastFetchHadError = false
    const hadSnapshot = Boolean(snapshot)
    if (!snapshot || snapshot.revision !== next.revision) {
      nodeDetailCache.clear()
      nodeDetailCacheRevision = next.revision
    }
    snapshot = next
    filterState = pruneFilterBotIds(filterState, new Set(next.bots.map((b) => b.id)))

    if (!hadSnapshot || options?.resetExpansion) {
      initDefaultExpansion(next)
      closeInspector()
    } else {
      const hadExpanded = expandedTaskIds.size > 0
      for (const id of [...expandedTaskIds]) {
        if (!next.taskGraphs[id]) expandedTaskIds.delete(id)
      }
      if (hadExpanded && expandedTaskIds.size === 0) {
        const fallback = pickDefaultTaskId(next)
        if (fallback) expandedTaskIds.add(fallback)
      }
    }

    reconcileExpansionForCurrentFilters()
    renderUnifiedCanvas()
    if (options?.autoFit || !hadSnapshot || !hasManualTransform) {
      requestAnimationFrame(() => {
        fitView('focus', { animate: hasRenderedInitialFit })
      })
    }
  } catch (err) {
    const locale = getLocale()
    lastFetchHadError = true
    const errMsg = err instanceof Error ? err.message : String(err)
    const isTransportError = /unreachable|disconnect|closed|timeout|unavailable|not connected/i.test(
      errMsg
    )
    topbarStatsTextEl.textContent = t(locale, 'offlineMode')
    if (!snapshot) {
      canvasEmptyEl.hidden = false
      canvasEmptyTitleEl.textContent = isTransportError
        ? t(locale, 'workerUnreachableTitle')
        : t(locale, 'workerQueryErrorTitle')
      canvasEmptyDescEl.textContent = errMsg
      btnEmptyAction.hidden = false
      btnEmptyAction.textContent = t(locale, 'retryLoadBtn')
    } else {
      showToast(`${t(locale, 'workerQueryErrorTitle')}: ${errMsg}`, 'error')
    }
  } finally {
    btnRefresh.classList.remove('spinning')
  }
}

function applyDocument(doc: BotGraphDocument): void {
  if (doc.themeOverride === 'dark' || doc.themeOverride === 'light') {
    document.documentElement.dataset.themeOverride = doc.themeOverride
  } else {
    delete document.documentElement.dataset.themeOverride
  }
  if (doc.range) {
    activeRange = doc.range
    syncRangeButtons()
  }

  if (doc.mode === 'snapshot' && doc.snapshot) {
    isSnapshotMode = true
    snapshot = doc.snapshot
    activeRange = doc.snapshot.range
    searchQuery = doc.searchQuery ?? ''
    searchInput.value = searchQuery
    btnClearSearch.hidden = searchQuery.length === 0
    autoExpandedTaskId = null
    userCollapsedAll = false

    displayPrefs = {
      showCrossBotLines: doc.showCrossBotLines ?? DEFAULT_DISPLAY_PREFS.showCrossBotLines,
      autoCollapseLeftSidebar: DEFAULT_DISPLAY_PREFS.autoCollapseLeftSidebar,
      showInlineGlossaryHints:
        doc.showInlineGlossaryHints ?? DEFAULT_DISPLAY_PREFS.showInlineGlossaryHints,
      showBottomLegend: doc.showBottomLegend ?? DEFAULT_DISPLAY_PREFS.showBottomLegend
    }
    filterState = normalizeFilterState({
      statuses: doc.filterStatuses,
      botIds: doc.filterBotIds,
      features: doc.filterFeatures,
      hideIdleBots: doc.hideIdleBots
    })
    syncDisplaySettingsUi()
    syncRangeButtons()
    setDisplayPopoverOpen(false)
    setFilterPopoverOpen(false)
    qaPopover.hide()
    hideCrossPopover()
    tooltip.hide(true)

    collapsedBotIds = new Set(doc.collapsedBotIds ?? [])
    if (doc.expandedTaskIds !== undefined) {
      expandedTaskIds = new Set(
        doc.expandedTaskIds.filter((id) => Boolean(snapshot?.taskGraphs[id]))
      )
      lastInteractedTaskId = [...expandedTaskIds][0] ?? null
    } else {
      const wanted =
        doc.activeTaskId ??
        (doc.focusNodeId ? findTaskIdForNode(snapshot, doc.focusNodeId) : null) ??
        pickDefaultTaskId(snapshot)
      expandedTaskIds = new Set(wanted && snapshot.taskGraphs[wanted] ? [wanted] : [])
      lastInteractedTaskId = [...expandedTaskIds][0] ?? null
      reconcileExpansionForCurrentFilters()
    }

    hoveredNodeId = null
    hoveredCrossEdgeId = null
    renderUnifiedCanvas()

    if (doc.selectedNodeId) {
      openInspector(doc.selectedNodeId, { instant: true })
    } else {
      closeInspector()
    }

    const fitKind: 'focus' | 'fit' = doc.fitMode === 'all' ? 'fit' : 'focus'
    requestAnimationFrame(() => {
      renderUnifiedCanvas()
      fitView(fitKind, { animate: false })
      requestAnimationFrame(() => {
        fitView(fitKind, { animate: false })
        if (doc.showFilterPopover) {
          setFilterPopoverOpen(true)
        } else if (doc.showDisplaySettings) {
          setDisplayPopoverOpen(true)
        }
        if (doc.previewQaNodeId) {
          const found = findInspectableNode(currentUnifiedGraph, doc.previewQaNodeId)
          const anchorEl = nodesLayer.querySelector(
            `.qa-pill-trigger[data-qa-node-id="${CSS.escape(doc.previewQaNodeId)}"]`
          )
          if (found?.node && found.node.kind === 'qa' && anchorEl) {
            hoveredNodeId = found.node.id
            updateFocusHighlight()
            qaPopover.showForNode(anchorEl, found.node, { instant: true })
          }
        }
        if (doc.pinnedTooltipTerm) {
          tooltip.pinByTerm(doc.pinnedTooltipTerm, true)
        }
      })
    })
    return
  }

  void (async () => {
    await fetchSnapshot(false, { resetExpansion: true, autoFit: true })
    try {
      const intent = await orca.plugin.request('graph.consumeFocusIntent')
      if (intent) {
        applyFocusIntent(intent)
      } else if (doc.activeTaskId && snapshot?.taskGraphs[doc.activeTaskId]) {
        initDefaultExpansion(snapshot, doc.activeTaskId)
        renderUnifiedCanvas()
        if (doc.selectedNodeId) openInspector(doc.selectedNodeId)
        requestAnimationFrame(() => fitView('focus', { animate: false }))
      }
    } catch {
      // ignore if worker unavailable
    }
    void runAutoCollapseSidebarsOnOpen()
  })()
}

// ==================== ResizeObserver for Viewport-Responsive Reflow & Fit ====================

if (typeof ResizeObserver !== 'undefined') {
  const viewportObserver = new ResizeObserver((entries) => {
    const entry = entries[0]
    if (!entry) return
    const w = Math.round(entry.contentRect.width)
    const h = Math.round(entry.contentRect.height)
    if (w < 120 || h < 120) return
    const changed = Math.abs(w - lastViewportW) > 6 || Math.abs(h - lastViewportH) > 6
    if (pendingAutoFit || (!hasManualTransform && changed)) {
      fitView('focus', { animate: hasRenderedInitialFit && !pendingAutoFit })
    } else {
      updateMinimap()
      if (tooltip.isPinned()) {
        tooltip.repositionPinned()
      }
    }
  })
  viewportObserver.observe(viewportEl)
}

// ==================== Event Wiring ====================

// Topbar Time Range Filter
rangeSegmentEl.addEventListener('click', (ev) => {
  const btn = (ev.target as HTMLElement).closest<HTMLButtonElement>('.range-btn')
  if (!btn?.dataset.range) return
  const nextRange = btn.dataset.range as TimeRange
  if (nextRange === activeRange) return
  activeRange = nextRange
  syncRangeButtons()
  hasManualTransform = false
  if (!isSnapshotMode) {
    void fetchSnapshot(false, { resetExpansion: true, autoFit: true })
  } else {
    renderUnifiedCanvas()
    requestAnimationFrame(() => fitView('focus', { animate: true }))
  }
})

// Topbar Live Search Input
searchInput.addEventListener('input', () => {
  handleSearchChange(searchInput.value)
})

btnClearSearch.addEventListener('click', () => {
  searchInput.value = ''
  handleSearchChange('')
  searchInput.focus()
})

// Topbar Multi-Facet Filter Popover
btnFilter.addEventListener('click', (ev) => {
  ev.stopPropagation()
  setFilterPopoverOpen(!filterPopoverOpen)
})

btnQuickResetFilters.addEventListener('click', (ev) => {
  ev.stopPropagation()
  applyFilterStateChange(createDefaultFilterState())
})

filterPopoverEl.addEventListener('click', (ev) => {
  ev.stopPropagation()
  const target = ev.target as HTMLElement

  const statusBtn = target.closest<HTMLButtonElement>('[data-filter-status]')
  if (statusBtn?.dataset.filterStatus) {
    const key = statusBtn.dataset.filterStatus as FilterStatusKey
    const exists = filterState.statuses.includes(key)
    const nextStatuses = exists
      ? filterState.statuses.filter((s) => s !== key)
      : [...filterState.statuses, key]
    applyFilterStateChange({ ...filterState, statuses: nextStatuses })
    return
  }

  const botBtn = target.closest<HTMLButtonElement>('[data-filter-bot]')
  if (botBtn?.dataset.filterBot) {
    const botId = botBtn.dataset.filterBot
    const exists = filterState.botIds.includes(botId)
    const nextBotIds = exists
      ? filterState.botIds.filter((id) => id !== botId)
      : [...filterState.botIds, botId]
    applyFilterStateChange({ ...filterState, botIds: nextBotIds })
    return
  }

  const featBtn = target.closest<HTMLButtonElement>('[data-filter-feature]')
  if (featBtn?.dataset.filterFeature) {
    const key = featBtn.dataset.filterFeature as FilterFeatureKey
    const exists = filterState.features.includes(key)
    const nextFeatures = exists
      ? filterState.features.filter((f) => f !== key)
      : [...filterState.features, key]
    applyFilterStateChange({ ...filterState, features: nextFeatures })
    return
  }

  if (target.closest('#btn-toggle-hide-idle')) {
    applyFilterStateChange({ ...filterState, hideIdleBots: !filterState.hideIdleBots })
    return
  }

  if (target.closest('#btn-reset-all-filters')) {
    resetAllFilters()
  }
})

// Topbar Display Settings Popover (cross-Bot switch + Language 3-way + quick expand + export)
btnDisplaySettings.addEventListener('click', (ev) => {
  ev.stopPropagation()
  setDisplayPopoverOpen(!displayPopoverOpen)
})

displaySettingsPopoverEl.addEventListener('click', (ev) => {
  ev.stopPropagation()
  const target = ev.target as HTMLElement

  if (target.closest('#btn-toggle-cross-bot')) {
    updateDisplayPrefs({ showCrossBotLines: !displayPrefs.showCrossBotLines })
    return
  }

  if (target.closest('#btn-toggle-auto-collapse-sidebars')) {
    updateDisplayPrefs({ autoCollapseLeftSidebar: !displayPrefs.autoCollapseLeftSidebar })
    return
  }

  if (target.closest('#btn-toggle-inline-hints')) {
    updateDisplayPrefs({ showInlineGlossaryHints: !displayPrefs.showInlineGlossaryHints })
    return
  }

  if (target.closest('#btn-toggle-bottom-legend')) {
    updateDisplayPrefs({ showBottomLegend: !displayPrefs.showBottomLegend })
    return
  }

  const langBtn = target.closest<HTMLButtonElement>('.lang-btn[data-lang]')
  if (langBtn?.dataset.lang) {
    void setLanguagePref(langBtn.dataset.lang as LanguagePref)
    return
  }

  if (target.closest('#btn-keep-single-expanded')) {
    keepOnlySingleExpanded()
    return
  }

  if (target.closest('#btn-collapse-all-chains')) {
    collapseAllChains()
    return
  }

  // Export actions MUST be called directly inside user click handler for Orca gesture check
  if (target.closest('#btn-export-png')) {
    void handleExportPng()
    return
  }

  if (target.closest('#btn-export-md')) {
    void handleExportMarkdown()
  }
})

btnResetDisplayPrefs.addEventListener('click', (ev) => {
  ev.stopPropagation()
  updateDisplayPrefs({ ...DEFAULT_DISPLAY_PREFS })
})

legendBarEl.addEventListener('click', (ev) => {
  const target = ev.target as HTMLElement | null
  if (!target) return
  if (target.closest('#btn-legend-expand')) {
    ev.stopPropagation()
    updateDisplayPrefs({ showBottomLegend: true })
    return
  }
  if (target.closest('#btn-legend-collapse')) {
    ev.stopPropagation()
    updateDisplayPrefs({ showBottomLegend: false })
  }
})

document.addEventListener('click', (ev) => {
  const target = ev.target as Node | null
  if (displayPopoverOpen && !(target && displaySettingsAnchorEl.contains(target))) {
    setDisplayPopoverOpen(false)
  }
  if (filterPopoverOpen && !(target && filterAnchorEl.contains(target))) {
    setFilterPopoverOpen(false)
  }
})

// Zoom & Refresh Controls
btnZoomOut.addEventListener('click', () => {
  const rect = viewportEl.getBoundingClientRect()
  zoomAroundPoint(scale / 1.18, rect.left + rect.width / 2, rect.top + rect.height / 2, true)
})

btnZoomIn.addEventListener('click', () => {
  const rect = viewportEl.getBoundingClientRect()
  zoomAroundPoint(scale * 1.18, rect.left + rect.width / 2, rect.top + rect.height / 2, true)
})

btnZoomReset.addEventListener('click', () => {
  fitView('reset100', { animate: true })
})

btnFitView.addEventListener('click', () => {
  fitView('fit', { animate: true })
})

btnRefresh.addEventListener('click', () => {
  if (!isSnapshotMode) void fetchSnapshot(true, { resetExpansion: false, autoFit: false })
})

btnEmptyAction.addEventListener('click', () => {
  if (lastFetchHadError && !snapshot && !isSnapshotMode) {
    lastFetchHadError = false
    void fetchSnapshot(true, { resetExpansion: true, autoFit: true })
    return
  }
  if (countActiveFilters(filterState) > 0 || searchQuery.trim().length > 0) {
    resetAllFilters({ keepRange: true })
    return
  }
  activeRange = 'all'
  syncRangeButtons()
  hasManualTransform = false
  if (!isSnapshotMode) void fetchSnapshot(false, { resetExpansion: true, autoFit: true })
})

// Minimap Collapse/Expand & Click/Drag Pan
btnMinimapToggle.addEventListener('click', (ev) => {
  ev.stopPropagation()
  minimapCollapsed = !minimapCollapsed
  syncMinimapToggleButtonUi()
  updateMinimap()
})

minimapBodyEl.addEventListener('pointerdown', (ev) => {
  if (ev.button !== 0) return
  ev.stopPropagation()
  isMinimapDragging = true
  minimapDragMoved = false
  minimapBodyEl.classList.add('is-dragging')
  minimapBodyEl.setPointerCapture(ev.pointerId)
  panFromMinimapClientPoint(ev.clientX, ev.clientY, true)
})

minimapBodyEl.addEventListener('pointermove', (ev) => {
  if (!isMinimapDragging) return
  ev.stopPropagation()
  minimapDragMoved = true
  panFromMinimapClientPoint(ev.clientX, ev.clientY, false)
})

const endMinimapDrag = () => {
  if (!isMinimapDragging) return
  isMinimapDragging = false
  minimapDragMoved = false
  minimapBodyEl.classList.remove('is-dragging')
}

minimapBodyEl.addEventListener('pointerup', (ev) => {
  ev.stopPropagation()
  void minimapDragMoved
  endMinimapDrag()
})
minimapBodyEl.addEventListener('pointercancel', endMinimapDrag)

// Cross-Bot Left-Corridor Arc & Pill Hover Spotlight + Click Drill
const handleCrossArcEnter = (ev: Event): void => {
  const target = ev.target as Element | null
  if (target?.closest?.('.help-dot')) {
    if (hoveredCrossEdgeId) setHoveredCrossEdge(null)
    return
  }
  const crossEl = target?.closest?.('[data-cross-corridor="true"]') as Element | null
  const edgeId = crossEl?.getAttribute('data-edge-id') ?? null
  if (!edgeId) return
  const pillEl = edgeLabelsLayer.querySelector<HTMLElement>(
    `.edge-label-pill[data-edge-id="${CSS.escape(edgeId)}"]`
  )
  const rect = (pillEl ?? crossEl)?.getBoundingClientRect()
  setHoveredCrossEdge(edgeId, rect)
}

const handleCrossArcLeave = (ev: Event): void => {
  const related = (ev as MouseEvent).relatedTarget as Element | null
  if (related?.closest?.('[data-cross-corridor="true"]') && !related.closest('.help-dot')) {
    return
  }
  if (hoveredCrossEdgeId) {
    setHoveredCrossEdge(null)
  }
}

const handleCrossArcClick = (ev: Event): void => {
  const target = ev.target as Element | null
  if (target?.closest?.('.help-dot')) return
  const crossEl = target?.closest?.('[data-cross-corridor="true"]') as Element | null
  const edgeId = crossEl?.getAttribute('data-edge-id')
  if (!edgeId || !currentUnifiedGraph) return
  const edge = currentUnifiedGraph.edges.find(
    (e) => e.id === edgeId && e.category === 'cross_bot_corridor'
  )
  if (!edge) return
  ev.stopPropagation()
  setHoveredCrossEdge(null)
  if (edge.primaryTaskId && snapshot?.taskGraphs[edge.primaryTaskId]) {
    expandTaskInPlace(edge.primaryTaskId, { panIntoView: true, openDrawer: false })
  } else {
    openInspector(edge.from)
  }
}

edgesLayer.addEventListener('mouseover', handleCrossArcEnter)
edgesLayer.addEventListener('pointerover', handleCrossArcEnter)
edgesLayer.addEventListener('mouseout', handleCrossArcLeave)
edgesLayer.addEventListener('pointerout', handleCrossArcLeave)
edgesLayer.addEventListener('click', handleCrossArcClick)

edgeLabelsLayer.addEventListener('mouseover', handleCrossArcEnter)
edgeLabelsLayer.addEventListener('pointerover', handleCrossArcEnter)
edgeLabelsLayer.addEventListener('mouseout', handleCrossArcLeave)
edgeLabelsLayer.addEventListener('pointerout', handleCrossArcLeave)
edgeLabelsLayer.addEventListener('click', handleCrossArcClick)

// 2D Canvas Hover / Focus Lineage & Q&A Overview Popover + Click Interactions
function showQaOverviewForTarget(target: Element | null): void {
  const trigger = target?.closest?.('.qa-pill-trigger') as HTMLElement | null
  const qaNodeId = trigger?.dataset.qaNodeId
  if (!trigger || !qaNodeId) {
    qaPopover.hide()
    return
  }
  const found = findInspectableNode(currentUnifiedGraph, qaNodeId)
  if (!found || found.node.kind !== 'qa') {
    qaPopover.hide()
    return
  }
  qaPopover.showForNode(trigger, found.node)
}

let activeWorkerHoverTrigger: HTMLElement | null = null

function clearWorkerHoverHighlight(): void {
  activeWorkerHoverTrigger = null
  nodesLayer.querySelectorAll('.has-worker-highlight').forEach((el) => {
    el.classList.remove('has-worker-highlight')
  })
  nodesLayer.querySelectorAll('.is-worker-match, .is-worker-dim').forEach((el) => {
    el.classList.remove('is-worker-match', 'is-worker-dim')
  })
}

function applyWorkerHighlight(containerId: string, sessionKey: string): void {
  clearWorkerHoverHighlight()
  if (!containerId || !sessionKey) return
  const containerEl = nodesLayer.querySelector<HTMLElement>(
    `.kind-worker-container[data-node-id="${CSS.escape(containerId)}"]`
  )
  if (!containerEl) return
  containerEl.classList.add('has-worker-highlight')
  containerEl.querySelectorAll<HTMLElement>('.wc-step').forEach((stepEl) => {
    if (stepEl.dataset.workerSessionKey === sessionKey) {
      stepEl.classList.add('is-worker-match')
    } else {
      stepEl.classList.add('is-worker-dim')
    }
  })
  containerEl.querySelectorAll<HTMLElement>('.wc-legend-chip').forEach((chipEl) => {
    if (chipEl.dataset.workerSessionKey === sessionKey) {
      chipEl.classList.add('is-worker-match')
    } else {
      chipEl.classList.add('is-worker-dim')
    }
  })
}

function lookupWorkerContextForHover(
  containerId: string | undefined,
  stepNodeId: string | undefined,
  sessionKey: string | undefined
): {
  summary?: WorkerSessionSummary
  stepNode?: GraphNode
  containerNode?: GraphNode
} {
  if (!currentUnifiedGraph) return {}
  let containerNode: GraphNode | undefined
  let stepNode: GraphNode | undefined
  let matchedTaskId: string | undefined
  for (const cn of currentUnifiedGraph.chainNodes) {
    if (containerId && cn.id === containerId) {
      containerNode = cn.node
      matchedTaskId = cn.taskId
    }
    if (stepNodeId && cn.id === stepNodeId) {
      stepNode = cn.node
      matchedTaskId = cn.taskId
    }
    if (stepNodeId && cn.node.isWorkerContainer) {
      const items = cn.node.allContainerItems ?? cn.node.containerItems ?? []
      const hit = items.find((it) => it.kind === 'step' && it.nodeId === stepNodeId)
      if (hit && hit.kind === 'step') {
        stepNode = hit.node
        containerNode = cn.node
        matchedTaskId = cn.taskId
      }
    }
  }
  const tgSessions = matchedTaskId ? snapshot?.taskGraphs[matchedTaskId]?.workerSessions : undefined
  const sessions = containerNode?.workerSessions ?? stepNode?.workerSessions ?? tgSessions ?? []
  const summary = sessionKey ? sessions.find((s) => s.sessionKey === sessionKey) : sessions[0]
  return { summary, stepNode, containerNode }
}

function workerTransitionText(
  transition: WorkerStepTransition | undefined,
  locale: ResolvedLocale
): string | undefined {
  if (transition === 'new_worker') return t(locale, 'workerTransitionNew')
  if (transition === 'return_session') return t(locale, 'workerTransitionReturn')
  if (transition === 'same_session') return t(locale, 'workerTransitionSame')
  return undefined
}

function showWorkerHoverForTarget(target: Element | null): boolean {
  const locale = getLocale()

  // P0-1: Mid-run message badge hover preview
  const midMsgTrigger = target?.closest?.('[data-midmsg-tip="true"]') as HTMLElement | null
  if (midMsgTrigger) {
    if (activeWorkerHoverTrigger === midMsgTrigger) return true
    clearWorkerHoverHighlight()
    activeWorkerHoverTrigger = midMsgTrigger
    const found = midMsgTrigger.dataset.stepNodeId
      ? findInspectableNode(currentUnifiedGraph, midMsgTrigger.dataset.stepNodeId)
      : null
    const msgs = found?.node.midRunMessages ?? []
    const latest = msgs[msgs.length - 1]
    const cnt = found?.node.midRunMsgCount ?? msgs.length
    const title = `${t(locale, 'midRunDrawerHeading')} (${cnt})`
    const bodyHtml = latest
      ? `
        <div class="wtip-rows">
          <div class="wtip-meta">
            <span>${escapeHtml(latest.fromLabel)}</span>
            <span>·</span>
            <code>${escapeHtml(formatClockTime(latest.createdAt))}</code>
            <span class="insp-delivery-pill ${latest.delivered ? 'is-delivered' : 'is-queued'}">${escapeHtml(
              latest.delivered ? t(locale, 'midRunDelivered') : t(locale, 'midRunQueued')
            )}</span>
          </div>
          <div class="wtip-subj">${escapeHtml(latest.subject)}</div>
          ${latest.bodyPreview ? `<div class="wtip-note">${escapeHtml(latest.bodyPreview)}</div>` : ''}
        </div>
      `
      : `<div class="wtip-note">${escapeHtml(t(locale, 'inspectorLoadingDetail'))}</div>`
    tooltip.showCustomForElement(midMsgTrigger, {
      title,
      body: latest ? `${latest.fromLabel}: ${latest.subject}` : title,
      bodyHtml,
      tone: 'waiting',
      preferPlacement: 'bottom'
    })
    return true
  }

  // P0-2: Worker internal ask badge hover preview (Teal)
  const askTrigger = target?.closest?.('[data-ask-tip="true"]') as HTMLElement | null
  if (askTrigger) {
    if (activeWorkerHoverTrigger === askTrigger) return true
    clearWorkerHoverHighlight()
    activeWorkerHoverTrigger = askTrigger
    const found = askTrigger.dataset.stepNodeId
      ? findInspectableNode(currentUnifiedGraph, askTrigger.dataset.stepNodeId)
      : null
    const asks = found?.node.workerAsks ?? []
    const latest = asks[asks.length - 1]
    const cnt = found?.node.workerAskCount ?? asks.length
    const title = `${t(locale, 'workerAskDrawerHeading')} (${cnt})`
    const durStr =
      latest?.responseDurationMs !== undefined ? formatDuration(latest.responseDurationMs) : ''
    const bodyHtml = latest
      ? `
        <div class="wtip-rows">
          <div class="wtip-subj">${escapeHtml(latest.questionText)}</div>
          ${
            latest.answerText
              ? `<div class="wtip-note"><strong>${escapeHtml(t(locale, 'workerAskAnswerTag'))}:</strong> ${escapeHtml(latest.answerText)}</div>`
              : `<div class="wtip-note">${escapeHtml(t(locale, 'workerAskWaitingReply'))}</div>`
          }
          ${durStr ? `<div class="wtip-stat">${escapeHtml(`${t(locale, 'inspectorMetaResponseDuration')}: ${durStr}`)}</div>` : ''}
        </div>
      `
      : `<div class="wtip-note">${escapeHtml(t(locale, 'inspectorLoadingDetail'))}</div>`
    tooltip.showCustomForElement(askTrigger, {
      title,
      body: latest ? `${latest.questionText} / ${latest.answerText ?? ''}` : title,
      bodyHtml,
      tone: 'sync',
      preferPlacement: 'bottom'
    })
    return true
  }

  // P0-3: Escalation / Recovered badge hover preview
  const escTrigger = target?.closest?.('[data-esc-tip="true"]') as HTMLElement | null
  if (escTrigger) {
    if (activeWorkerHoverTrigger === escTrigger) return true
    clearWorkerHoverHighlight()
    activeWorkerHoverTrigger = escTrigger
    const found = escTrigger.dataset.stepNodeId
      ? findInspectableNode(currentUnifiedGraph, escTrigger.dataset.stepNodeId)
      : null
    const escs = found?.node.escalations ?? []
    const latest = escs[escs.length - 1]
    const title = latest?.recovered
      ? t(locale, 'escalationRecoveredBadge')
      : t(locale, 'escalationActiveBadge')
    const recStr =
      latest?.recoveryDurationMs !== undefined
        ? `${t(locale, 'escalationRecoveryTime')}: ${formatDuration(latest.recoveryDurationMs)}`
        : ''
    const bodyHtml = latest
      ? `
        <div class="wtip-rows">
          <div class="wtip-meta"><code>${escapeHtml(formatClockTime(latest.createdAt))}</code>${recStr ? ` · <span>${escapeHtml(recStr)}</span>` : ''}</div>
          <div class="wtip-subj">${escapeHtml(latest.subject)}</div>
          ${latest.reason !== latest.subject ? `<div class="wtip-note">${escapeHtml(latest.reason)}</div>` : ''}
        </div>
      `
      : `<div class="wtip-note">${escapeHtml(t(locale, 'escalationDrawerHeading'))}</div>`
    tooltip.showCustomForElement(escTrigger, {
      title,
      body: latest ? `${latest.subject}: ${latest.reason}` : title,
      bodyHtml,
      tone: latest?.recovered ? 'followup' : 'needs_you',
      preferPlacement: 'bottom'
    })
    return true
  }

  // P1-7: Decision gate badge hover preview
  const gateTrigger = target?.closest?.('[data-gate-tip="true"]') as HTMLElement | null
  if (gateTrigger) {
    if (activeWorkerHoverTrigger === gateTrigger) return true
    clearWorkerHoverHighlight()
    activeWorkerHoverTrigger = gateTrigger
    const found = gateTrigger.dataset.stepNodeId
      ? findInspectableNode(currentUnifiedGraph, gateTrigger.dataset.stepNodeId)
      : null
    const gate = found?.node.gateInfo
    const title =
      gate?.status === 'pending' ? t(locale, 'gateBadgePending') : t(locale, 'gateBadgeResolved')
    const bodyHtml = gate
      ? `
        <div class="wtip-rows">
          <div class="wtip-subj">${escapeHtml(gate.question)}</div>
          ${gate.resolution ? `<div class="wtip-note"><strong>${escapeHtml(t(locale, 'gateResolutionLabel'))}:</strong> ${escapeHtml(gate.resolution)}</div>` : ''}
        </div>
      `
      : ''
    tooltip.showCustomForElement(gateTrigger, {
      title,
      body: gate?.question ?? title,
      bodyHtml,
      tone: gate?.status === 'pending' ? 'needs_you' : 'done',
      preferPlacement: 'bottom'
    })
    return true
  }

  const sessionBadge = target?.closest?.('[data-session-badge="true"]') as HTMLElement | null
  if (sessionBadge) {
    if (activeWorkerHoverTrigger === sessionBadge) return true
    clearWorkerHoverHighlight()
    activeWorkerHoverTrigger = sessionBadge
    const shortId = sessionBadge.dataset.sessionShort || '—'
    const wt = sessionBadge.dataset.sessionWorktree || ''
    const steps = Number(sessionBadge.dataset.sessionSteps || '0')
    const dur = sessionBadge.dataset.sessionDur || ''
    const title = wt
      ? `${locale === 'en' ? 'Single-Session Worker' : '单会话 Worker'} · ${wt}`
      : locale === 'en'
        ? 'Single-Session Worker'
        : '单会话 Worker'
    const partLine = formatWorkerParticipationSummary(locale, Math.max(1, steps), dur || undefined)
    const bodyHtml = `
      <div class="wtip-rows">
        <div class="wtip-note">${escapeHtml(t(locale, 'workerSingleSessionHint'))}</div>
        <div class="wtip-meta"><code>session: ${escapeHtml(shortId)}</code>${wt ? ` · <span>${escapeHtml(wt)}</span>` : ''}</div>
        <div class="wtip-stat">${escapeHtml(partLine)}</div>
      </div>
    `
    tooltip.showCustomForElement(sessionBadge, {
      title,
      body: `${t(locale, 'workerSingleSessionHint')} · session: ${shortId}`,
      bodyHtml,
      tone: 'subworker'
    })
    return true
  }

  const workerTrigger = target?.closest?.(
    '[data-worker-tip="true"], [data-worker-legend="true"]'
  ) as HTMLElement | null
  if (!workerTrigger) return false
  if (activeWorkerHoverTrigger === workerTrigger) return true

  const containerId = workerTrigger.dataset.workerContainerId
  const stepNodeId = workerTrigger.dataset.stepNodeId
  const sessionKey = workerTrigger.dataset.workerSessionKey
  const { summary, stepNode, containerNode } = lookupWorkerContextForHover(
    containerId,
    stepNodeId,
    sessionKey
  )

  const wIndex = summary?.index ?? stepNode?.workerIndex ?? containerNode?.workerIndex ?? 1
  const wRole = summary?.role ?? stepNode?.workerRole ?? containerNode?.workerRole ?? 'worker'
  const wt = summary?.worktreeLabel ?? stepNode?.workerGroupLabel ?? containerNode?.workerGroupLabel
  const shortId = summary?.shortSessionId ?? stepNode?.shortSessionId ?? containerNode?.shortSessionId ?? '—'
  const totalSteps = summary?.stepCount ?? containerNode?.workerStepsCount ?? 1
  const totalDurMs = summary?.durationMs ?? containerNode?.durationMs ?? stepNode?.durationMs
  const durStr = totalDurMs !== undefined && totalDurMs > 0 ? formatDuration(totalDurMs) : undefined
  const roleFull =
    wRole === 'review'
      ? t(locale, 'workerRoleReviewFull')
      : wRole === 'release'
        ? t(locale, 'workerRoleReleaseFull')
        : t(locale, 'workerRoleDevFull')
  const title = wt ? `W${wIndex} · ${roleFull} · ${wt}` : `W${wIndex} · ${roleFull}`
  const transLabel = stepNode ? workerTransitionText(stepNode.workerStepTransition, locale) : undefined
  const statLine = formatWorkerParticipationSummary(locale, totalSteps, durStr)
  const slot = getWorkerVisualSlot(wIndex, wRole)
  const tone = wRole === 'review' ? 'subagent' : slot === 3 ? 'sync' : slot === 4 ? 'handoff' : 'subworker'

  if (containerId && sessionKey) {
    applyWorkerHighlight(containerId, sessionKey)
  } else {
    clearWorkerHoverHighlight()
  }
  activeWorkerHoverTrigger = workerTrigger

  const bodyHtml = `
    <div class="wtip-rows">
      ${transLabel ? `<div class="wtip-rel"><span class="wtip-rel-pill" data-w-slot="${slot}">${escapeHtml(transLabel)}</span></div>` : ''}
      <div class="wtip-meta"><code>session: ${escapeHtml(shortId)}</code>${wt ? ` · <span>${escapeHtml(wt)}</span>` : ''}</div>
      <div class="wtip-stat">${escapeHtml(statLine)}</div>
    </div>
  `
  const triggerRect = workerTrigger.getBoundingClientRect()
  const preferBottom = triggerRect.top > (window.innerHeight || 800) * 0.45
  tooltip.showCustomForElement(workerTrigger, {
    title,
    body: `${title} · session: ${shortId} · ${statLine}`,
    bodyHtml,
    tone,
    preferPlacement: preferBottom ? 'bottom' : 'top'
  })
  return true
}

const handleNodeEnter = (ev: Event): void => {
  const target = ev.target as Element | null
  const card = target?.closest?.('.g-node') as HTMLElement | null
  const nextId = card?.dataset.nodeId ?? null
  if (nextId && hoveredCrossEdgeId) {
    hoveredCrossEdgeId = null
    hideCrossPopover()
  }
  if (nextId !== hoveredNodeId) {
    hoveredNodeId = nextId
    updateFocusHighlight()
  }
  if (showWorkerHoverForTarget(target)) {
    qaPopover.hide()
    return
  }
  showQaOverviewForTarget(target)
}

const handleNodeLeave = (ev: Event): void => {
  const prevTarget = ev.target as Element | null
  const related = (ev as MouseEvent).relatedTarget as Element | null
  const prevWorkerTrigger = prevTarget?.closest?.(
    '[data-worker-tip="true"], [data-worker-legend="true"], [data-session-badge="true"], [data-midmsg-tip="true"], [data-ask-tip="true"], [data-esc-tip="true"], [data-gate-tip="true"]'
  ) as HTMLElement | null
  const nextWorkerTrigger = related?.closest?.(
    '[data-worker-tip="true"], [data-worker-legend="true"], [data-session-badge="true"], [data-midmsg-tip="true"], [data-ask-tip="true"], [data-esc-tip="true"], [data-gate-tip="true"]'
  ) as HTMLElement | null
  if (prevWorkerTrigger && prevWorkerTrigger !== nextWorkerTrigger) {
    if (nextWorkerTrigger) {
      showWorkerHoverForTarget(nextWorkerTrigger)
    } else {
      clearWorkerHoverHighlight()
      tooltip.hide(false)
    }
  }

  const prevTrigger = prevTarget?.closest?.('.qa-pill-trigger') as HTMLElement | null
  const nextTrigger = related?.closest?.('.qa-pill-trigger') as HTMLElement | null
  if (prevTrigger?.dataset.qaNodeId && prevTrigger !== nextTrigger) {
    qaPopover.clearSuppression(prevTrigger.dataset.qaNodeId)
  }

  const nextCard = related?.closest?.('.g-node') as HTMLElement | null
  const nextId = nextCard?.dataset.nodeId ?? null
  if (nextId !== hoveredNodeId) {
    hoveredNodeId = nextId
    updateFocusHighlight()
  }

  if (nextTrigger) {
    showQaOverviewForTarget(nextTrigger)
  } else if (prevTrigger && prevTrigger !== nextTrigger) {
    qaPopover.hide()
  }
}

nodesLayer.addEventListener('mouseover', handleNodeEnter)
nodesLayer.addEventListener('pointerover', handleNodeEnter)
nodesLayer.addEventListener('mouseout', handleNodeLeave)
nodesLayer.addEventListener('pointerout', handleNodeLeave)

nodesLayer.addEventListener('focusin', (ev) => {
  const target = ev.target as Element | null
  const card = target?.closest?.('.g-node') as HTMLElement | null
  const nextId = card?.dataset.nodeId ?? null
  if (nextId && nextId !== hoveredNodeId) {
    hoveredNodeId = nextId
    updateFocusHighlight()
  }
  if (showWorkerHoverForTarget(target)) {
    qaPopover.hide()
    return
  }
  showQaOverviewForTarget(target)
})

nodesLayer.addEventListener('focusout', (ev) => {
  const prevTarget = ev.target as Element | null
  const related = (ev as FocusEvent).relatedTarget as Element | null
  const prevWorkerTrigger = prevTarget?.closest?.(
    '[data-worker-tip="true"], [data-worker-legend="true"], [data-session-badge="true"], [data-midmsg-tip="true"], [data-ask-tip="true"], [data-esc-tip="true"], [data-gate-tip="true"]'
  ) as HTMLElement | null
  const nextWorkerTrigger = related?.closest?.(
    '[data-worker-tip="true"], [data-worker-legend="true"], [data-session-badge="true"], [data-midmsg-tip="true"], [data-ask-tip="true"], [data-esc-tip="true"], [data-gate-tip="true"]'
  ) as HTMLElement | null
  if (prevWorkerTrigger && !nextWorkerTrigger) {
    clearWorkerHoverHighlight()
    tooltip.hide(false)
  }

  const prevTrigger = prevTarget?.closest?.('.qa-pill-trigger') as HTMLElement | null
  const nextTrigger = related?.closest?.('.qa-pill-trigger') as HTMLElement | null
  if (prevTrigger?.dataset.qaNodeId && prevTrigger !== nextTrigger) {
    qaPopover.clearSuppression(prevTrigger.dataset.qaNodeId)
  }
  if (!nextTrigger) {
    qaPopover.hide()
  }
  const nextCard = related?.closest?.('.g-node') as HTMLElement | null
  if (!nextCard && hoveredNodeId !== null) {
    hoveredNodeId = null
    updateFocusHighlight()
  }
})

nodesLayer.addEventListener('mouseleave', () => {
  clearWorkerHoverHighlight()
  tooltip.hide(false)
  qaPopover.clearSuppression()
  qaPopover.hide()
  if (hoveredNodeId !== null) {
    hoveredNodeId = null
    updateFocusHighlight()
  }
})

nodesLayer.addEventListener('click', (ev) => {
  const target = ev.target as Element | null
  if (target?.closest?.('.help-dot')) return

  if (displayPopoverOpen) {
    setDisplayPopoverOpen(false)
  }
  if (filterPopoverOpen) {
    setFilterPopoverOpen(false)
  }

  // 0. Direct PR / MR External Browser Open Button on PR Card (runs inside user click gesture!)
  const extBtn = target?.closest?.<HTMLButtonElement>('[data-external-url]')
  if (extBtn?.dataset.externalUrl) {
    ev.stopPropagation()
    void openExternalUrl(extBtn.dataset.externalUrl)
    return
  }

  // 1. Explicit Bot Column 2 Collapse/Expand Toggle Button
  const botToggleBtn = target?.closest?.('[data-toggle-bot-collapse]') as HTMLElement | null
  if (botToggleBtn?.dataset.toggleBotCollapse) {
    ev.stopPropagation()
    toggleBotCollapse(botToggleBtn.dataset.toggleBotCollapse)
    return
  }

  // 2. Explicit Task Chain Expand/Collapse Pill Button
  const taskExpandBtn = target?.closest?.('[data-toggle-task-expand]') as HTMLElement | null
  if (taskExpandBtn?.dataset.toggleTaskExpand) {
    ev.stopPropagation()
    toggleTaskExpand(taskExpandBtn.dataset.toggleTaskExpand)
    return
  }

  // 3. Explicit Task Detail Trigger on Expanded Task Card
  const taskDetailBtn = target?.closest?.('[data-open-task-detail]') as HTMLElement | null
  if (taskDetailBtn?.dataset.openTaskDetail) {
    ev.stopPropagation()
    qaPopover.hide()
    openInspector(taskDetailBtn.dataset.openTaskDetail)
    return
  }

  // 3b. Expand/Collapse middle steps inside a long grouped Worker Container
  const expandWorkerBtn = target?.closest?.<HTMLElement>('[data-expand-worker-container]')
  if (expandWorkerBtn?.dataset.expandWorkerContainer) {
    ev.stopPropagation()
    const cid = expandWorkerBtn.dataset.expandWorkerContainer
    expandedWorkerContainerIds.add(cid)
    collapsedWorkerContainerIds.delete(cid)
    qaPopover.hide()
    hideCrossPopover()
    renderUnifiedCanvas({ animateFlip: true })
    const box = getBoxForNodeId(currentUnifiedGraph, cid)
    if (box) panToKeepBoxVisible(box)
    return
  }

  const collapseWorkerBtn = target?.closest?.<HTMLElement>('[data-collapse-worker-container]')
  if (collapseWorkerBtn?.dataset.collapseWorkerContainer) {
    ev.stopPropagation()
    const cid = collapseWorkerBtn.dataset.collapseWorkerContainer
    expandedWorkerContainerIds.delete(cid)
    collapsedWorkerContainerIds.add(cid)
    qaPopover.hide()
    hideCrossPopover()
    renderUnifiedCanvas({ animateFlip: true })
    return
  }

  // 4. Inner step or embedded Q&A inside a grouped Worker Container
  const innerEl = target?.closest?.('[data-inner-node-id]') as HTMLElement | null
  if (innerEl?.dataset.innerNodeId) {
    ev.stopPropagation()
    const innerId = innerEl.dataset.innerNodeId
    if (innerEl.classList.contains('qa-pill-trigger')) {
      qaPopover.suppressUntilLeave(innerId)
    } else {
      qaPopover.hide()
    }
    openInspector(innerId)
    return
  }

  // 5. Top-level node cards (Col 1 Bot / Col 2 Task / Col 3+ Chain Node)
  const card = target?.closest?.('.g-node') as HTMLElement | null
  if (!card?.dataset.nodeId) return
  ev.stopPropagation()

  if (card.dataset.treeKind === 'bot') {
    qaPopover.hide()
    openInspector(card.dataset.nodeId)
    return
  }

  if (card.dataset.treeKind === 'task' && card.dataset.taskId) {
    const taskId = card.dataset.taskId
    if (!getEffectiveExpandedSet().has(taskId)) {
      expandTaskInPlace(taskId, {
        panIntoView: true,
        openDrawer: card.dataset.status === 'needs_you'
      })
    } else {
      qaPopover.hide()
      openInspector(taskId)
    }
    return
  }

  if (card.classList.contains('qa-pill-trigger')) {
    qaPopover.suppressUntilLeave(card.dataset.nodeId)
  } else {
    qaPopover.hide()
  }
  openInspector(card.dataset.nodeId)
})

// 2D Canvas Pan (60fps zero-transition drag), Wheel Zoom, Click Background & Double-Click Fit
viewportEl.addEventListener('pointerdown', (ev) => {
  if (ev.button !== 0) return
  if (
    resolveTooltipClickTrigger(ev.target) ||
    (ev.target as Element | null)?.closest?.(
      '.g-node, .legend-bar, .minimap, .edge-label-pill, .edge-hit-path, .help-dot, .empty-card'
    )
  ) {
    return
  }
  isPanning = true
  panMoved = false
  qaPopover.hide()
  hideCrossPopover()
  if (displayPopoverOpen) setDisplayPopoverOpen(false)
  if (filterPopoverOpen) setFilterPopoverOpen(false)
  panStartX = ev.clientX
  panStartY = ev.clientY
  panOriginTx = tx
  panOriginTy = ty
  stageEl.classList.remove('smooth-camera')
  viewportEl.classList.add('panning')
  viewportEl.setPointerCapture(ev.pointerId)
})

viewportEl.addEventListener('pointermove', (ev) => {
  if (!isPanning) return
  const dx = ev.clientX - panStartX
  const dy = ev.clientY - panStartY
  if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
    panMoved = true
    hasManualTransform = true
  }
  tx = panOriginTx + dx
  ty = panOriginTy + dy
  applyTransform(false)
})

const endPan = () => {
  if (!isPanning) return
  isPanning = false
  viewportEl.classList.remove('panning')
}

viewportEl.addEventListener('pointerup', () => {
  const wasClick = isPanning && !panMoved
  endPan()
  if (wasClick && selectedNodeId) {
    closeInspector()
  }
})

viewportEl.addEventListener('pointercancel', endPan)

viewportEl.addEventListener(
  'wheel',
  (ev) => {
    if (isScrollableOverlayTarget(ev.target)) return
    ev.preventDefault()
    qaPopover.hide()
    hideCrossPopover()
    if (activeWorkerHoverTrigger) {
      clearWorkerHoverHighlight()
      tooltip.hide(false)
    }
    const rect = viewportEl.getBoundingClientRect()
    const action = computeWheelCameraAction({ scale, tx, ty }, ev, {
      viewportWidth: rect.width,
      viewportHeight: rect.height,
      viewportLeft: rect.left,
      viewportTop: rect.top,
      minScale: 0.28,
      maxScale: 2.0
    })
    scale = action.next.scale
    tx = action.next.tx
    ty = action.next.ty
    hasManualTransform = true
    applyTransform(false)
  },
  { passive: false }
)

// Guard Safari/WebKit gesture events on canvas so host WebView never triggers whole-page zoom
for (const gestureEvt of ['gesturestart', 'gesturechange', 'gestureend'] as const) {
  viewportEl.addEventListener(
    gestureEvt,
    (ev) => {
      if (isScrollableOverlayTarget(ev.target)) return
      ev.preventDefault()
    },
    { passive: false }
  )
}

viewportEl.addEventListener('dblclick', (ev) => {
  if (
    resolveTooltipClickTrigger(ev.target) ||
    (ev.target as Element | null)?.closest?.(
      '.g-node, .legend-bar, .minimap, .edge-label-pill, .edge-hit-path, .help-dot, .empty-card'
    )
  ) {
    return
  }
  fitView('fit', { animate: true })
})

// Right Inspector Interactions
btnCloseInspector.addEventListener('click', closeInspector)

// Keyboard Navigation Flow: `/`, `N`, `F` / `0`, `Esc`
window.addEventListener('keydown', (ev) => {
  const action = classifyCanvasShortcut(ev)
  if (!action) return

  if (action === 'focus_search') {
    ev.preventDefault()
    searchInput.focus()
    searchInput.select()
    return
  }

  if (action === 'fit_all') {
    ev.preventDefault()
    fitView('fit', { animate: true })
    return
  }

  if (action === 'toggle_zen') {
    ev.preventDefault()
    void handleToggleZenMode()
    return
  }

  if (action === 'next_attention') {
    ev.preventDefault()
    const locale = getLocale()
    const pick = pickNextAttentionTask(currentUnifiedGraph, lastAttentionTaskId)
    if (!pick) {
      showToast(t(locale, 'toastNoAttentionTask'), 'neutral')
      return
    }
    lastAttentionTaskId = pick.task.taskId
    const box = getBoxForNodeId(currentUnifiedGraph, pick.task.id) ?? pick.task
    flyToBox(box, pick.task.id)
    const statusText = statusLabel(pick.kind, locale)
    const numText = pick.task.itemNumber ? `#${pick.task.itemNumber} ` : ''
    const counter = pick.total > 1 ? ` (${pick.index}/${pick.total})` : ''
    showToast(
      `${statusText}${counter}: ${numText}${pick.task.title}`,
      pick.kind === 'needs_you' ? 'warning' : 'neutral'
    )
    return
  }

  if (action === 'escape') {
    if (filterPopoverOpen) {
      setFilterPopoverOpen(false)
    } else if (displayPopoverOpen) {
      setDisplayPopoverOpen(false)
    } else if (qaPopover.getActiveNodeId()) {
      qaPopover.hide()
    } else if (hoveredCrossEdgeId) {
      setHoveredCrossEdge(null)
    } else if (tooltip.isPinned()) {
      tooltip.hide(true)
    } else if (document.activeElement === searchInput) {
      searchInput.blur()
    } else if (selectedNodeId) {
      closeInspector()
    }
  }
})

nodesLayer.addEventListener('keydown', (ev) => {
  if (ev.key !== 'Enter' && ev.key !== ' ') return
  const head = (ev.target as Element | null)?.closest?.<HTMLElement>('[data-container-head="true"]')
  if (!head?.dataset.nodeId) return
  if ((ev.target as Element | null)?.closest?.('[data-collapse-worker-container]')) return
  ev.preventDefault()
  openInspector(head.dataset.nodeId)
})

inspectorBodyEl.addEventListener('input', (ev) => {
  const textarea = (ev.target as HTMLElement)?.closest?.<HTMLTextAreaElement>('[data-qd-input]')
  if (!textarea?.dataset.qdInput || !selectedNodeId || !snapshot) return
  const key = textarea.dataset.qdInput
  const draft = getOrCreateDecisionDraft(key)
  draft.customText = textarea.value
  if (draft.status === 'error') {
    draft.status = 'idle'
    draft.feedbackText = undefined
    const errEl = inspectorBodyEl.querySelector('.qd-feedback.is-error')
    errEl?.remove()
  }
  const resolved = findInspectableNode(currentUnifiedGraph, selectedNodeId)
  const decision = resolved
    ? resolvePendingDecisionForNode(resolved.node, snapshot.taskGraphs[resolved.taskId])
    : null
  const submitBtn = inspectorBodyEl.querySelector<HTMLButtonElement>(
    `[data-qd-submit="${CSS.escape(key)}"]`
  )
  if (submitBtn && decision) {
    submitBtn.disabled =
      draft.submitting || composeDecisionAnswerText(decision, draft, getLocale()).length === 0
  }
})

inspectorBodyEl.addEventListener('keydown', (ev) => {
  if (ev.key !== 'Enter' || (!ev.metaKey && !ev.ctrlKey)) return
  const textarea = (ev.target as HTMLElement)?.closest?.<HTMLTextAreaElement>('[data-qd-input]')
  if (!textarea?.dataset.qdInput) return
  ev.preventDefault()
  void handleQuickDecisionSubmit(textarea.dataset.qdInput)
})

inspectorBodyEl.addEventListener('click', async (ev) => {
  const target = ev.target as HTMLElement
  if (target.closest('.help-dot')) return

  // Inline Quick Decision option selection (single or multi-select)
  const optBtn = target.closest<HTMLButtonElement>('[data-qd-option="true"]')
  if (optBtn?.dataset.qdKey && optBtn.dataset.qdLabel !== undefined && selectedNodeId) {
    const key = optBtn.dataset.qdKey
    const qIdx = Number(optBtn.dataset.qdQidx ?? '0')
    const isMulti = optBtn.dataset.qdMulti === 'true'
    const label = optBtn.dataset.qdLabel
    const draft = getOrCreateDecisionDraft(key)
    if (draft.submitting) return
    const current = draft.selectedByQuestion[qIdx] ?? []
    if (isMulti) {
      draft.selectedByQuestion[qIdx] = current.includes(label)
        ? current.filter((l) => l !== label)
        : [...current, label]
    } else {
      draft.selectedByQuestion[qIdx] = current.includes(label) ? [] : [label]
    }
    if (draft.status === 'error') {
      draft.status = 'idle'
      draft.feedbackText = undefined
    }
    renderNodeInspector(selectedNodeId)
    return
  }

  // Inline Quick Decision submit & wake Bot
  const qdSubmitBtn = target.closest<HTMLButtonElement>('[data-qd-submit]')
  if (qdSubmitBtn?.dataset.qdSubmit) {
    await handleQuickDecisionSubmit(qdSubmitBtn.dataset.qdSubmit)
    return
  }

  // External URL button / row: MUST run directly inside user click handler for Orca gesture check
  const extBtn = target.closest<HTMLButtonElement>('[data-external-url]')
  if (extBtn?.dataset.externalUrl) {
    await openExternalUrl(extBtn.dataset.externalUrl)
    return
  }

  // Idle Bot history shortcut
  const histBtn = target.closest<HTMLButtonElement>('[data-show-bot-history]')
  if (histBtn?.dataset.showBotHistory) {
    const botName = histBtn.dataset.showBotHistory
    filterState = createDefaultFilterState()
    if (!isSnapshotMode) saveFilterState(filterState)
    searchInput.value = botName
    searchQuery = botName
    btnClearSearch.hidden = false
    activeRange = 'all'
    syncRangeButtons()
    hasManualTransform = false
    if (!isSnapshotMode) {
      await fetchSnapshot(false, { resetExpansion: true, autoFit: true })
    }
    return
  }

  // Expand & focus a task from Bot inspector or cross-Bot link
  const drillBtn = target.closest<HTMLButtonElement>('[data-drill-task]')
  if (drillBtn?.dataset.drillTask) {
    expandTaskInPlace(drillBtn.dataset.drillTask, { panIntoView: true, openDrawer: true })
    return
  }

  // Workspace / terminal read-only navigation
  const navBtn = target.closest<HTMLButtonElement>('[data-nav]')
  if (navBtn?.dataset.nav) {
    const locale = getLocale()
    const kind = navBtn.dataset.nav as 'workspace' | 'terminal'
    const fb = document.getElementById('insp-feedback')
    try {
      const res = await orca.plugin.request('graph.navigate', {
        kind,
        workspaceId: navBtn.dataset.workspaceId || undefined,
        terminalId: navBtn.dataset.terminalId || undefined
      })
      const msg = res.ok
        ? kind === 'terminal'
          ? t(locale, 'toastFocusedTerminal')
          : t(locale, 'toastSwitchedWorkspace')
        : (res.error ?? t(locale, 'toastNavigateFailed'))
      if (fb) {
        fb.hidden = false
        fb.textContent = msg
      }
      showToast(msg, res.ok ? 'success' : 'error')
    } catch (err) {
      const msg = err instanceof Error ? err.message : t(locale, 'toastNavigateFailed')
      if (fb) {
        fb.hidden = false
        fb.textContent = msg
      }
      showToast(msg, 'error')
    }
    return
  }

  // Jump to related upstream / downstream node (or inner container step/QA)
  const jumpBtn = target.closest<HTMLButtonElement>('[data-jump-node]')
  if (jumpBtn?.dataset.jumpNode) {
    const nextId = jumpBtn.dataset.jumpNode
    openInspector(nextId)
    const box = getBoxForNodeId(currentUnifiedGraph, nextId)
    if (box) panToKeepBoxVisible(box)
  }
})

// Live updates from Worker & Native Orca Theme Sync
orca.plugin.on('graph.updated', (ev) => {
  if (isSnapshotMode) return
  if (!snapshot || ev.revision > snapshot.revision) {
    void fetchSnapshot(false, { resetExpansion: false, autoFit: false })
  }
})

orca.plugin.on('graph.focus', (intent) => {
  applyFocusIntent(intent)
})

orca.on('theme', ({ colorScheme }) => {
  document.documentElement.classList.toggle('light', colorScheme === 'light')
  document.documentElement.classList.toggle('dark', colorScheme === 'dark')
})

if (typeof orca !== 'undefined' && typeof orca.storage?.onDidChange === 'function') {
  orca.storage.onDidChange((change) => {
    if (change.key === PREF_LANGUAGE_STORAGE_KEY) {
      const next = normalizeLanguagePref(change.value)
      if (next !== languagePref) {
        languagePref = next
        saveLocalLanguagePref(next)
        applyLocaleUi()
        renderUnifiedCanvas()
      }
    } else if (
      change.key === PREF_AUTO_COLLAPSE_LEFT_SIDEBAR_STORAGE_KEY &&
      typeof change.value === 'boolean' &&
      change.value !== displayPrefs.autoCollapseLeftSidebar
    ) {
      displayPrefs = { ...displayPrefs, autoCollapseLeftSidebar: change.value }
      saveDisplayPrefs(displayPrefs)
      syncDisplaySettingsUi()
    }
  })
}

// Bootstrap via Orca Custom Editor Document Session
async function boot(): Promise<void> {
  try {
    const session = await startDocumentSession()
    // Hydrate persisted language preference from plugin's storage:own after session resolves orca.locale
    try {
      if (typeof orca !== 'undefined' && orca.storage?.get) {
        const storedLang = await orca.storage.get(PREF_LANGUAGE_STORAGE_KEY)
        if (storedLang !== null && storedLang !== undefined) {
          languagePref = normalizeLanguagePref(storedLang)
          saveLocalLanguagePref(languagePref)
        }
        const storedAutoCollapse = await orca.storage.get(
          PREF_AUTO_COLLAPSE_LEFT_SIDEBAR_STORAGE_KEY
        )
        if (typeof storedAutoCollapse === 'boolean') {
          displayPrefs = { ...displayPrefs, autoCollapseLeftSidebar: storedAutoCollapse }
          saveDisplayPrefs(displayPrefs)
        }
      }
    } catch {
      // ignore if storage unavailable
    }
    applyLocaleUi()
    // Sync auto-detected host locale to worker for status bar localization (non-blocking)
    if (session.value.mode !== 'snapshot' && typeof orca !== 'undefined' && orca.plugin?.request) {
      void orca.plugin
        .request('graph.setPreference', { resolvedLocale: getLocale() })
        .catch(() => {
          // ignore if worker unavailable
        })
    }
    applyDocument(session.value)
    session.onReplace((nextDoc) => {
      applyDocument(nextDoc)
    })
  } catch (err) {
    const locale = getLocale()
    topbarStatsTextEl.textContent = t(locale, 'bootFailed')
    canvasEmptyEl.hidden = false
    canvasEmptyTitleEl.textContent = t(locale, 'bootFailedTitle')
    canvasEmptyDescEl.textContent = err instanceof Error ? err.message : String(err)
    btnEmptyAction.hidden = true
  }
}

void boot()
