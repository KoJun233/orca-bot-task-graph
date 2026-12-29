import type {
  BotGraphDocument,
  FilterFeatureKey,
  FilterStatusKey,
  FocusIntent,
  GraphEdge,
  GraphFilterState,
  GraphNode,
  GraphSnapshot,
  TaskGraph,
  TimeRange,
  WorkerContainerItem
} from '../protocol.ts'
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
  isHttpUrl,
  nodeKindLabel,
  statusLabel
} from '../shared/format.ts'
import {
  crossRelationToGlossaryTerm,
  edgeKindToGlossaryTerm,
  nodeToGlossaryTerm
} from '../shared/glossary.ts'
import { startDocumentSession } from './sync.ts'
import {
  DEFAULT_DISPLAY_PREFS,
  isDefaultDisplayPrefs,
  loadDisplayPrefs,
  saveDisplayPrefs,
  type DisplayPrefs
} from './display-prefs.ts'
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
import { createQaPopoverController, formatQaCompactLabel } from './qa-popover.ts'
import {
  createTooltipController,
  renderHelpDot,
  renderHtmlEdgePill,
  resolveTooltipClickTrigger
} from './tooltip-ui.ts'

// ==================== DOM References ====================
const topbarStatsTextEl = document.getElementById('topbar-stats-text') as HTMLElement
const rangeSegmentEl = document.getElementById('range-segment') as HTMLElement
const searchInput = document.getElementById('search-input') as HTMLInputElement
const btnClearSearch = document.getElementById('btn-clear-search') as HTMLButtonElement

// Topbar Multi-Facet Filter Popover DOM
const filterAnchorEl = document.getElementById('filter-anchor') as HTMLElement
const btnFilter = document.getElementById('btn-filter') as HTMLButtonElement
const filterCountBadgeEl = document.getElementById('filter-count-badge') as HTMLElement
const btnQuickResetFilters = document.getElementById('btn-quick-reset-filters') as HTMLButtonElement
const filterPopoverEl = document.getElementById('filter-popover') as HTMLElement
const filterStatusChipsEl = document.getElementById('filter-status-chips') as HTMLElement
const filterBotChipsEl = document.getElementById('filter-bot-chips') as HTMLElement
const filterFeatureChipsEl = document.getElementById('filter-feature-chips') as HTMLElement
const btnToggleHideIdle = document.getElementById('btn-toggle-hide-idle') as HTMLButtonElement
const filterHitSummaryEl = document.getElementById('filter-hit-summary') as HTMLElement
const btnResetAllFilters = document.getElementById('btn-reset-all-filters') as HTMLButtonElement

const btnZoomOut = document.getElementById('btn-zoom-out') as HTMLButtonElement
const btnZoomReset = document.getElementById('btn-zoom-reset') as HTMLButtonElement
const btnZoomIn = document.getElementById('btn-zoom-in') as HTMLButtonElement
const btnFitView = document.getElementById('btn-fit-view') as HTMLButtonElement
const btnRefresh = document.getElementById('btn-refresh') as HTMLButtonElement

// Topbar Display Settings DOM (simplified: cross-Bot toggle + 2 expand quick actions)
const displaySettingsAnchorEl = document.getElementById('display-settings-anchor') as HTMLElement
const btnDisplaySettings = document.getElementById('btn-display-settings') as HTMLButtonElement
const displaySettingsPopoverEl = document.getElementById('display-settings-popover') as HTMLElement
const btnResetDisplayPrefs = document.getElementById('btn-reset-display-prefs') as HTMLButtonElement
const btnToggleCrossBot = document.getElementById('btn-toggle-cross-bot') as HTMLButtonElement
const crossBotHintEl = document.getElementById('cross-bot-hint') as HTMLElement
const btnKeepSingleExpanded = document.getElementById('btn-keep-single-expanded') as HTMLButtonElement
const btnCollapseAllChains = document.getElementById('btn-collapse-all-chains') as HTMLButtonElement

// Full-Width 2D Canvas DOM
const viewportEl = document.getElementById('viewport') as HTMLElement
const stageEl = document.getElementById('stage') as HTMLElement
const lanesLayer = document.getElementById('lanes-layer') as HTMLElement
const edgesLayer = document.getElementById('edges-layer') as unknown as SVGSVGElement
const nodesLayer = document.getElementById('nodes-layer') as HTMLElement
const edgeLabelsLayer = document.getElementById('edge-labels-layer') as HTMLElement
const canvasEmptyEl = document.getElementById('canvas-empty') as HTMLElement
const canvasEmptyTitleEl = document.getElementById('canvas-empty-title') as HTMLElement
const canvasEmptyDescEl = document.getElementById('canvas-empty-desc') as HTMLElement
const btnEmptyAction = document.getElementById('btn-empty-action') as HTMLButtonElement
const legendBarEl = document.getElementById('legend-bar') as HTMLElement

// Right Overlay Inspector Drawer DOM
const inspectorEl = document.getElementById('inspector') as HTMLElement
const inspKindWrapEl = document.getElementById('insp-kind-wrap') as HTMLElement
const inspStatusEl = document.getElementById('insp-status') as HTMLElement
const btnCloseInspector = document.getElementById('btn-close-inspector') as HTMLButtonElement
const inspectorBodyEl = document.getElementById('inspector-body') as HTMLElement

// Global Fixed Tooltip & Q&A Overview Popover DOM (body-mounted, zero clipping)
const tooltipEl = document.getElementById('btg-tooltip') as HTMLElement
const tooltipDotEl = document.getElementById('btg-tooltip-dot') as HTMLElement
const tooltipTitleEl = document.getElementById('btg-tooltip-title') as HTMLElement
const tooltipBodyEl = document.getElementById('btg-tooltip-body') as HTMLElement
const qaPopoverEl = document.getElementById('btg-qa-popover') as HTMLElement

// ==================== Application State ====================
const INSPECTOR_WIDTH = 356

let snapshot: GraphSnapshot | null = null
let activeRange: TimeRange = 'active_24h'
let searchQuery = ''
let filterState: GraphFilterState = loadFilterState()
let expandedTaskIds = new Set<string>()
let autoExpandedTaskId: string | null = null
let userCollapsedAll = false
let lastInteractedTaskId: string | null = null
let collapsedBotIds = new Set<string>()
let selectedNodeId: string | null = null
let hoveredNodeId: string | null = null
let isSnapshotMode = false
let currentUnifiedGraph: UnifiedCanvasGraph | null = null
let displayPrefs: DisplayPrefs = loadDisplayPrefs()
let displayPopoverOpen = false
let filterPopoverOpen = false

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

// Global Fixed Tooltip Controller (body-mounted, zero clipping, handles HTML edge pills & all `?` dots)
const tooltip = createTooltipController({
  doc: document,
  win: window,
  tooltipEl,
  tooltipDotEl,
  tooltipTitleEl,
  tooltipBodyEl,
  getSearchContainers: () => [edgeLabelsLayer, nodesLayer, legendBarEl],
  stopPointerDownContainers: [edgeLabelsLayer, nodesLayer, legendBarEl, inspectorEl]
})

// Global Fixed Q&A Hover Overview Popover Controller (body-mounted, zero clipping)
const qaPopover = createQaPopoverController({
  win: window,
  popoverEl: qaPopoverEl,
  getCanvasLeftBound: () => viewportEl.getBoundingClientRect().left,
  onBeforeShow: () => {
    tooltip.hide(false)
  }
})

// ==================== Helpers, Filter Popover, Display Settings & Camera ====================

const FILTER_STATUS_META: Record<FilterStatusKey, { label: string }> = {
  working: { label: '运行中' },
  needs_you: { label: '待拍板' },
  waiting: { label: '等待中' },
  done: { label: '已完成' }
}

const FILTER_FEATURE_META: Record<FilterFeatureKey, { label: string; iconSvg: string }> = {
  has_mr: {
    label: '含 MR/PR 产出',
    iconSvg:
      '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>'
  },
  has_cross_bot: {
    label: '含跨 Bot 协作',
    iconSvg:
      '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8L22 12L18 16"/><path d="M2 12H22"/><circle cx="6" cy="12" r="2.5"/></svg>'
  },
  has_qa: {
    label: '含问答拍板',
    iconSvg:
      '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/></svg>'
  }
}

function getEffectiveExpandedSet(): Set<string> {
  const out = new Set<string>(expandedTaskIds)
  if (autoExpandedTaskId) {
    out.add(autoExpandedTaskId)
  }
  return out
}

function syncDisplaySettingsUi(): void {
  btnToggleCrossBot.classList.toggle('active', displayPrefs.showCrossBotLines)
  btnToggleCrossBot.setAttribute('aria-checked', String(displayPrefs.showCrossBotLines))
  crossBotHintEl.textContent = displayPrefs.showCrossBotLines
    ? '在最左列外廊绘制 Bot 间派发、回传与问询连线'
    : '已隐藏最左列外廊的跨 Bot 协作连线'

  const expandedCnt = currentUnifiedGraph?.expandedTaskIds.length ?? expandedTaskIds.size
  btnKeepSingleExpanded.disabled = expandedCnt <= 1
  btnCollapseAllChains.disabled = expandedCnt === 0

  btnResetDisplayPrefs.hidden = isDefaultDisplayPrefs(displayPrefs)
  btnDisplaySettings.classList.toggle('has-custom', !isDefaultDisplayPrefs(displayPrefs))
}

function syncFilterUi(): void {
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
    return `
      <button type="button"
              class="${cls}"
              data-filter-status="${escapeHtml(statusKey)}"
              aria-pressed="${String(isAct)}">
        <span class="status-dot" data-status="${escapeHtml(statusKey)}"></span>
        <span class="filter-chip-label">${escapeHtml(FILTER_STATUS_META[statusKey].label)}</span>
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
            <span class="status-dot" data-status="${escapeHtml(bot.status)}"></span>
            <span class="filter-chip-label">${escapeHtml(bot.name)}</span>
            <span class="filter-chip-count">${count}</span>
          </button>
        `
      })
      .join('')
  } else {
    filterBotChipsEl.innerHTML = '<span class="filter-group-note">暂无本地 Bot</span>'
  }

  filterFeatureChipsEl.innerHTML = FILTER_FEATURE_KEYS.map((featKey) => {
    const isAct = filterState.features.includes(featKey)
    const count = counts?.features[featKey] ?? 0
    const meta = FILTER_FEATURE_META[featKey]
    const cls = ['filter-chip', isAct ? 'active' : '', count === 0 ? 'is-zero' : '']
      .filter(Boolean)
      .join(' ')
    return `
      <button type="button"
              class="${cls}"
              data-filter-feature="${escapeHtml(featKey)}"
              aria-pressed="${String(isAct)}">
        <span class="filter-chip-icon" aria-hidden="true">${meta.iconSvg}</span>
        <span class="filter-chip-label">${escapeHtml(meta.label)}</span>
        <span class="filter-chip-count">${count}</span>
      </button>
    `
  }).join('')

  if (currentUnifiedGraph) {
    if (currentUnifiedGraph.visibleTaskCount > 0) {
      filterHitSummaryEl.textContent = `命中 ${currentUnifiedGraph.visibleTaskCount} 条任务 · ${currentUnifiedGraph.taskedBotCount} 个 Bot`
    } else if (currentUnifiedGraph.bots.length > 0) {
      filterHitSummaryEl.textContent = `命中 0 条任务 · ${currentUnifiedGraph.bots.length} 个空闲 Bot`
    } else {
      filterHitSummaryEl.textContent = '命中 0 条任务 · 0 个 Bot'
    }
  } else {
    filterHitSummaryEl.textContent = '加载中…'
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
    tooltip.hide(false)
    syncDisplaySettingsUi()
  }
}

function updateDisplayPrefs(patch: Partial<DisplayPrefs>): void {
  const next: DisplayPrefs = {
    showCrossBotLines: patch.showCrossBotLines ?? displayPrefs.showCrossBotLines
  }
  if (next.showCrossBotLines === displayPrefs.showCrossBotLines) {
    return
  }
  displayPrefs = next
  if (!isSnapshotMode) {
    saveDisplayPrefs(displayPrefs)
  }
  syncDisplaySettingsUi()
  qaPopover.hide()
  renderUnifiedCanvas()
  if (!hasManualTransform) {
    requestAnimationFrame(() => fitView('focus', { animate: true }))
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
    searchQuery: q,
    filter: filterState,
    workerGrouping: 'grouped',
    qaDisplay: 'compact',
    wrapMode: 'none',
    showCrossBotLines: displayPrefs.showCrossBotLines
  })
  const hasVisibleExpanded = probe.tasks.some((t) => expandedTaskIds.has(t.taskId))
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

syncDisplaySettingsUi()
syncFilterUi()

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
  // 1. Check expanded Col 3+ chain nodes & Worker Container inner items in current unified canvas
  if (graph) {
    for (const cn of graph.chainNodes) {
      if (cn.id === nodeId) {
        return { node: cn.node, taskId: cn.taskId }
      }
      if (cn.node.isWorkerContainer && cn.node.containerItems) {
        for (const item of cn.node.containerItems) {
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
  // 2. Check Col 2 Task card root node inside snapshot.taskGraphs
  const directTg = snapshot.taskGraphs[nodeId]
  if (directTg) {
    const root = directTg.nodes.find((n) => n.kind === 'item') ?? directTg.nodes[0]
    if (root) return { node: root, taskId: directTg.taskId }
  }
  // 3. Fallback search across all task graphs in snapshot
  for (const tg of Object.values(snapshot.taskGraphs)) {
    const hit = tg.nodes.find((n) => n.id === nodeId)
    if (hit) return { node: hit, taskId: tg.taskId }
  }
  return null
}

function resolveTopNodeId(graph: UnifiedCanvasGraph | null, nodeId: string | null): string | null {
  if (!graph || !nodeId) return nodeId
  if (graph.bots.some((b) => b.id === nodeId)) return nodeId
  if (graph.tasks.some((t) => t.id === nodeId)) return nodeId
  for (const cn of graph.chainNodes) {
    if (cn.id === nodeId) return nodeId
    if (cn.node.isWorkerContainer && cn.node.containerItems) {
      if (cn.node.containerItems.some((item) => item.nodeId === nodeId)) {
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
  const task = graph.tasks.find((t) => t.id === topId)
  if (task) return task
  const cn = graph.chainNodes.find((c) => c.id === topId)
  if (cn) return cn
  return null
}

function getExpandedTaskSubtreeBox(graph: UnifiedCanvasGraph | null, taskId: string): FitBox | null {
  if (!graph) return null
  const task = graph.tasks.find((t) => t.taskId === taskId)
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

function applyTransform(animate = false): void {
  if (cameraTimer) {
    clearTimeout(cameraTimer)
    cameraTimer = undefined
  }
  if (animate) {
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

  if (tooltip.isPinned()) {
    if (animate) {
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

function panToKeepBoxVisible(box: FitBox): void {
  const rect = viewportEl.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) return
  const drawerInset = inspectorEl.classList.contains('collapsed') ? 0 : INSPECTOR_WIDTH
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
  legendBarEl.innerHTML = `
    <span class="legend-item"><span class="status-dot" data-status="working"></span>运行中</span>
    <span class="legend-item"><span class="legend-qa-swatch"></span>问答拍板${renderHelpDot('问答拍板')}</span>
    <span class="legend-item"><span class="status-dot" data-status="needs_you"></span>当前卡点${renderHelpDot('当前卡点')}</span>
    <span class="legend-item"><span class="status-dot" data-status="done"></span>MR 产出${renderHelpDot('MR 产出')}</span>
    <span class="legend-sep"></span>
    <span class="legend-item">Worker${renderHelpDot('Worker')}</span>
    <span class="legend-item"><span class="edge-line followup"></span>追派${renderHelpDot('追派')}</span>
    <span class="legend-item"><span class="edge-line retry"></span>返工${renderHelpDot('返工')}</span>
    <span class="legend-item"><span class="edge-line subworker"></span>子 Worker${renderHelpDot('子 Worker')}</span>
    <span class="legend-item"><span class="edge-line subagent"></span>Subagent${renderHelpDot('Subagent')}</span>
    <span class="legend-sep"></span>
    <span class="legend-item"><span class="edge-line handoff"></span>派发${renderHelpDot('派发')}</span>
    <span class="legend-item"><span class="edge-line sync"></span>回传同步${renderHelpDot('回传同步')}</span>
    <span class="legend-item"><span class="edge-line question"></span>问询${renderHelpDot('问询')}</span>
  `
}

// ==================== Lineage Highlighting ====================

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
  const rawFocusId = hoveredNodeId ?? selectedNodeId
  const focusId = resolveTopNodeId(g, rawFocusId)
  const selectedTopId = resolveTopNodeId(g, selectedNodeId)
  const lin = focusId && g ? collectLineage(focusId, g.edges) : null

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
      for (const t of g.tasks) {
        if (lin.nodeIds.has(t.id)) litBotIds.add(t.botId)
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
): { d: string; labelX: number; labelY: number } {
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

  // 3. Expanded task execution chain edges (same geometry as v0.3.3 single-task layout!)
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

  if (edge.kind !== 'flow' && to.y >= from.y + from.height - 2) {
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
  if (node.kind === 'item') {
    return `<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2"/><rect x="9" y="3" width="6" height="4" rx="1"/></svg>`
  }
  if (node.kind === 'worker') {
    return `<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="4" width="16" height="16" rx="2"/><path d="M9 9h6v6H9z"/></svg>`
  }
  if (node.kind === 'qa') {
    return `<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/></svg>`
  }
  if (node.kind === 'subagent') {
    return `<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="M8.6 13.5 15.4 17.5M15.4 6.5 8.6 10.5"/></svg>`
  }
  if (node.kind === 'cross_bot') {
    return `<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8L22 12L18 16"/><path d="M2 12H22"/><circle cx="6" cy="12" r="2.5"/></svg>`
  }
  if (node.milestoneKind === 'link') {
    return `<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>`
  }
  if (node.milestoneKind === 'needs_you' || node.milestoneKind === 'waiting') {
    return `<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 8v4M12 16h.01"/></svg>`
  }
  return `<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="m9 12 2 2 4-4"/></svg>`
}

// ==================== Node Renderers (Col 1 Bot / Col 2 Task / Col 3+ Chain) ====================

function chevronIconSvg(expanded: boolean, size = 12): string {
  const path = expanded ? 'M6 9l6 6 6-6' : 'M9 6l6 6-6 6'
  return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>`
}

function renderBotCard(bot: UnifiedBotNode): string {
  const pulseCls = bot.status === 'working' ? 'pulse' : ''
  const classes = [
    'g-node',
    'kind-tree-bot',
    bot.isIdle ? 'is-idle' : '',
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
    ? `<span class="tree-idle-badge">空闲</span>`
    : `<button type="button"
               class="tree-toggle-btn"
               data-toggle-bot-collapse="${escapeHtml(bot.botId)}"
               aria-expanded="${String(!bot.isCollapsed)}"
               title="${bot.isCollapsed ? '展开任务列' : '收起任务列'}">${chevronIconSvg(!bot.isCollapsed, 13)}</button>`

  return `
    <div class="${classes}"
         data-node-id="${escapeHtml(bot.id)}"
         data-tree-kind="bot"
         data-bot-id="${escapeHtml(bot.botId)}"
         data-status="${escapeHtml(bot.status)}"
         style="left: ${bot.x}px; top: ${bot.y}px; width: ${bot.width}px; height: ${bot.height}px;">
      <div class="tree-bot-row">
        <span class="tree-bot-avatar" data-status="${escapeHtml(bot.status)}">${escapeHtml(botInitials(bot.botName))}</span>
        <div class="tree-bot-info">
          <div class="tree-bot-name-line">
            <span class="status-dot ${pulseCls}" data-status="${escapeHtml(bot.status)}"></span>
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
  const pulseCls = task.status === 'working' ? 'pulse' : ''
  const numText = task.itemNumber ? `#${task.itemNumber}` : '会话'
  const relTime = formatRelativeTime(task.updatedAt, snapshot?.generatedAt)
  const classes = [
    'g-node',
    'kind-tree-task',
    task.isExpanded ? 'is-expanded' : '',
    task.isCurrent ? 'is-current' : '',
    task.isSearchMatch ? 'is-search-match' : '',
    task.id === selectedNodeId ? 'selected' : ''
  ]
    .filter(Boolean)
    .join(' ')

  const badges: string[] = []
  if (task.crossBotKinds.includes('handoff')) {
    badges.push(`<span class="tree-mini-pill kind-handoff">派发</span>`)
  }
  if (task.crossBotKinds.includes('sync_back')) {
    badges.push(`<span class="tree-mini-pill kind-sync">回传同步</span>`)
  }
  if (task.crossBotKinds.includes('question')) {
    badges.push(`<span class="tree-mini-pill kind-question">问询</span>`)
  }
  if (task.hasMrLink && badges.length < 2) {
    badges.push(`<span class="tree-mini-pill kind-mr">MR</span>`)
  }

  const detailBtnHtml = task.isExpanded
    ? `<button type="button" class="task-detail-btn" data-open-task-detail="${escapeHtml(task.taskId)}" title="查看该任务完整详情">详情</button>`
    : ''

  const expandBtnText = task.isExpanded ? '已展开' : task.expandHint

  return `
    <div class="${classes}"
         data-node-id="${escapeHtml(task.id)}"
         data-tree-kind="task"
         data-task-id="${escapeHtml(task.taskId)}"
         data-status="${escapeHtml(task.status)}"
         style="left: ${task.x}px; top: ${task.y}px; width: ${task.width}px; height: ${task.height}px;">
      <div class="tree-task-head">
        <span class="tree-task-head-left">
          <span class="status-dot ${pulseCls}" data-status="${escapeHtml(task.status)}"></span>
          <span class="node-num">${escapeHtml(numText)}</span>
          <span class="tree-task-status" data-status="${escapeHtml(task.status)}">${escapeHtml(statusLabel(task.status))}</span>
        </span>
        <span class="tree-task-time">${escapeHtml(relTime)}</span>
      </div>
      <div class="tree-task-title" title="${escapeHtml(task.title)}">${escapeHtml(task.title)}</div>
      <div class="tree-task-foot">
        <span class="tree-task-badges">
          ${badges.slice(0, 2).join('')}
          ${detailBtnHtml}
        </span>
        <button type="button"
                class="task-expand-btn ${task.isExpanded ? 'expanded' : ''}"
                data-toggle-task-expand="${escapeHtml(task.taskId)}"
                aria-expanded="${String(task.isExpanded)}"
                title="${task.isExpanded ? '收起该任务右侧执行链路' : '原地展开该任务右侧执行链路'}">${chevronIconSvg(task.isExpanded, 11)}<span>${escapeHtml(expandBtnText)}</span></button>
      </div>
    </div>
  `
}

function renderWorkerContainerNode(node: GraphNode): string {
  const items = node.containerItems ?? []
  const stepCount = node.workerStepsCount ?? items.filter((i) => i.kind === 'step').length
  const durText = node.durationMs ? formatDuration(node.durationMs) : ''
  const pulseClass = node.status === 'working' ? 'pulse' : ''
  const isDirectSelected = node.id === selectedNodeId
  const classes = [
    'g-node',
    'kind-worker',
    'kind-worker-container',
    node.isCurrent ? 'is-current' : '',
    isDirectSelected ? 'selected' : ''
  ]
    .filter(Boolean)
    .join(' ')

  const headerTitle = node.workerGroupLabel
    ? `Worker · ${node.workerGroupLabel}`
    : 'Worker 执行容器'

  const renderInnerItem = (item: WorkerContainerItem): string => {
    if (item.kind === 'step') {
      const s = item.node
      const sDur = s.durationMs ? formatDuration(s.durationMs) : ''
      const sPulse = s.status === 'working' ? 'pulse' : ''
      const isStepSel = s.id === selectedNodeId
      const isStepCurrent = s.status === 'working'
      return `
        <button type="button"
                class="wc-step ${isStepSel ? 'selected' : ''} ${isStepCurrent ? 'is-current' : ''}"
                data-inner-node-id="${escapeHtml(s.id)}"
                data-status="${escapeHtml(s.status)}"
                title="${escapeHtml(s.title)}">
          <span class="wc-step-idx">#${item.index}</span>
          <span class="wc-step-title">${escapeHtml(s.title)}</span>
          <span class="wc-step-right">
            ${isStepCurrent ? '<span class="wc-step-live">当前</span>' : ''}
            <span class="status-dot ${sPulse}" data-status="${escapeHtml(s.status)}"></span>
            ${sDur ? `<span class="wc-step-dur">${escapeHtml(sDur)}</span>` : ''}
          </span>
        </button>
      `
    }

    const q = item.node
    const qaStatus = q.qaStatus ?? (q.status === 'needs_you' ? 'pending' : 'answered')
    const isPending = qaStatus === 'pending'
    const roundCount = q.qaRounds?.length ?? q.eventCount ?? 1
    const isQaSel = q.id === selectedNodeId

    const compactLabel = formatQaCompactLabel(qaStatus, roundCount)
    const leadingMarker = isPending
      ? `<span class="status-dot qa-pill-dot" data-status="needs_you" aria-hidden="true"></span>`
      : ''
    const countHtml = compactLabel.countText
      ? `<span class="qa-pill-count">${escapeHtml(compactLabel.countText)}</span>`
      : ''
    const checkHtml = !isPending
      ? `<svg class="qa-pill-check" viewBox="0 0 16 16" width="10.5" height="10.5" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 8.5 6.5 11.5 12.5 4.5"/></svg>`
      : ''
    const ariaLabel = isPending
      ? `待拍板，共 ${roundCount} 轮问答，悬浮看概览，点击看详情`
      : `已拍板问答，共 ${roundCount} 轮，悬浮看概览，点击看详情`

    return `
      <div class="wc-qa-wrap">
        <button type="button"
                class="wc-qa-btn qa-pill-trigger ${isQaSel ? 'selected' : ''}"
                data-inner-node-id="${escapeHtml(q.id)}"
                data-qa-node-id="${escapeHtml(q.id)}"
                data-qa-status="${escapeHtml(qaStatus)}"
                aria-label="${escapeHtml(ariaLabel)}">
          ${leadingMarker}
          <span class="qa-pill-icon" aria-hidden="true">${nodeIconSvg(q)}</span>
          <span class="qa-pill-label">${escapeHtml(compactLabel.text)}</span>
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
         style="left: ${node.x}px; top: ${node.y}px; width: ${node.width}px; height: ${node.height}px;">
      <button type="button"
              class="wc-head"
              data-container-head="true"
              data-node-id="${escapeHtml(node.id)}"
              title="查看该 Worker 容器汇总与工作区跳转">
        <span class="wc-head-left">
          <span class="wc-icon" aria-hidden="true">${nodeIconSvg(node)}</span>
          <span class="wc-name">${escapeHtml(headerTitle)}</span>
          <span class="wc-count-pill">共 ${stepCount} 轮</span>
        </span>
        <span class="wc-head-right">
          <span class="status-dot ${pulseClass}" data-status="${escapeHtml(node.status)}"></span>
          ${durText ? `<span class="wc-dur">${escapeHtml(durText)}</span>` : ''}
        </span>
      </button>
      <div class="wc-body">${bodyParts.join('')}</div>
    </div>
  `
}

function renderChainNode(node: GraphNode): string {
  if (node.isWorkerContainer && node.containerItems && node.containerItems.length > 0) {
    return renderWorkerContainerNode(node)
  }

  if (node.kind === 'qa') {
    const qaStatus = node.qaStatus ?? (node.status === 'needs_you' ? 'pending' : 'answered')
    const isPending = qaStatus === 'pending'
    const roundCount = node.qaRounds?.length ?? node.eventCount ?? 1
    const compactLabel = formatQaCompactLabel(qaStatus, roundCount)
    const classes = [
      'g-node',
      'kind-qa',
      'qa-pill-btn',
      'qa-pill-trigger',
      isPending ? 'is-current' : '',
      node.id === selectedNodeId ? 'selected' : ''
    ]
      .filter(Boolean)
      .join(' ')

    const leadingMarker = isPending
      ? `<span class="status-dot qa-pill-dot" data-status="needs_you" aria-hidden="true"></span>`
      : ''
    const countHtml = compactLabel.countText
      ? `<span class="qa-pill-count">${escapeHtml(compactLabel.countText)}</span>`
      : ''
    const checkHtml = !isPending
      ? `<svg class="qa-pill-check" viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 8.5 6.5 11.5 12.5 4.5"/></svg>`
      : ''
    const ariaLabel = isPending
      ? `待拍板，共 ${roundCount} 轮问答，点击查看详情`
      : `已拍板问答，共 ${roundCount} 轮，点击查看详情`

    return `
      <button type="button"
              class="${classes}"
              data-node-id="${escapeHtml(node.id)}"
              data-qa-node-id="${escapeHtml(node.id)}"
              data-status="${escapeHtml(node.status)}"
              data-qa-status="${escapeHtml(qaStatus)}"
              ${node.milestoneKind ? `data-milestone="${escapeHtml(node.milestoneKind)}"` : ''}
              aria-label="${escapeHtml(ariaLabel)}"
              style="left: ${node.x}px; top: ${node.y}px; width: ${node.width}px; height: ${node.height}px;">
        ${leadingMarker}
        <span class="qa-pill-icon" aria-hidden="true">${nodeIconSvg(node)}</span>
        <span class="qa-pill-label">${escapeHtml(compactLabel.text)}</span>
        ${countHtml}
        ${checkHtml}
      </button>
    `
  }

  const showCurrentTag =
    node.isCurrent &&
    (node.status === 'working' || node.status === 'needs_you' || node.status === 'waiting')
  const currentTag = showCurrentTag
    ? `<span class="current-tag">${
        node.status === 'needs_you' ? '待拍板' : node.status === 'waiting' ? '等待中' : '当前'
      }</span>`
    : ''

  const kindLabel = nodeKindLabel(node.kind, node.milestoneKind, node.crossKind)
  const termKey = nodeToGlossaryTerm(node.kind, node.milestoneKind, node.crossKind)
  const helpHtml = termKey && node.kind !== 'item' ? renderHelpDot(termKey) : ''
  const headBadge =
    node.kind === 'item' && node.itemNumber
      ? `<span class="node-num">#${node.itemNumber}</span><span>${escapeHtml(kindLabel)}</span>`
      : `<span>${escapeHtml(kindLabel)}</span>${helpHtml}`

  let leftChip = ''
  if (node.wakeChildCount && node.wakeChildCount > 0) {
    leftChip = `<span class="node-chip children">+${node.wakeChildCount} 子节点</span>`
  } else if (node.kind === 'cross_bot' && node.targetBotName) {
    const targetSuffix = node.targetTaskNumber ? ` #${node.targetTaskNumber}` : ''
    leftChip = `<span class="node-chip">→ ${escapeHtml(node.targetBotName + targetSuffix)}</span>`
  } else if (node.milestoneKind === 'summary' && node.eventCount) {
    leftChip = `<span class="node-chip">${node.eventCount} 条动态</span>`
  } else if (node.milestoneKind === 'link' && node.links.length > 0) {
    leftChip = `<span class="node-chip">${node.links.length} 项链接</span>`
  }

  const durText = node.durationMs ? formatDuration(node.durationMs) : ''
  const pulseClass = node.isCurrent && node.status === 'working' ? 'pulse' : ''

  const classes = [
    'g-node',
    `kind-${node.kind}`,
    node.isCurrent ? 'is-current' : '',
    node.id === selectedNodeId ? 'selected' : ''
  ]
    .filter(Boolean)
    .join(' ')

  return `
    <div class="${classes}"
         data-node-id="${escapeHtml(node.id)}"
         data-status="${escapeHtml(node.status)}"
         ${node.milestoneKind ? `data-milestone="${escapeHtml(node.milestoneKind)}"` : ''}
         ${node.crossKind ? `data-cross-kind="${escapeHtml(node.crossKind)}"` : ''}
         style="left: ${node.x}px; top: ${node.y}px; width: ${node.width}px; height: ${node.height}px;">
      ${currentTag}
      <div class="node-head">
        <span class="node-kind-row">${nodeIconSvg(node)}${headBadge}</span>
        <span class="status-dot ${pulseClass}" data-status="${escapeHtml(node.status)}"></span>
      </div>
      <div class="node-title">${escapeHtml(node.title)}</div>
      <div class="node-foot">
        ${leftChip}
        ${durText ? `<span class="node-dur">${escapeHtml(durText)}</span>` : ''}
      </div>
    </div>
  `
}

// ==================== Unified Full-Canvas Rendering ====================

function showCanvasEmpty(): void {
  canvasEmptyEl.hidden = false
  const q = searchQuery.trim()
  const activeFilterCnt = countActiveFilters(filterState)
  const hasFiltersOrSearch = activeFilterCnt > 0 || q.length > 0

  if (q && activeFilterCnt > 0) {
    canvasEmptyTitleEl.textContent = `未找到同时匹配「${q}」与当前筛选的任务`
    canvasEmptyDescEl.textContent =
      '可一键清除筛选条件与搜索关键字，或放宽时间范围查看完整任务图谱。'
    btnEmptyAction.hidden = false
    btnEmptyAction.textContent = '清除筛选条件'
  } else if (q) {
    canvasEmptyTitleEl.textContent = `未找到匹配「${q}」的任务或 Bot`
    canvasEmptyDescEl.textContent =
      '支持搜索 Bot 名称、#任务号、标题、Worker、问答内容及 MR/PR 链接，可清除搜索或切换更大时间范围。'
    btnEmptyAction.hidden = false
    btnEmptyAction.textContent = '清除筛选条件'
  } else if (activeFilterCnt > 0) {
    canvasEmptyTitleEl.textContent = '当前筛选条件下暂无匹配任务'
    canvasEmptyDescEl.textContent =
      '可调整状态、Bot、特征快筛或「隐藏空闲 Bot」开关，或一键清除筛选条件恢复视图。'
    btnEmptyAction.hidden = false
    btnEmptyAction.textContent = '清除筛选条件'
  } else {
    canvasEmptyTitleEl.textContent = '本机暂无可展示的 Bot 数据'
    canvasEmptyDescEl.textContent = '可切换至「近7天」或「全部」，或点击右上角刷新重试。'
    btnEmptyAction.hidden = activeRange === 'all' && !hasFiltersOrSearch
    btnEmptyAction.textContent = '切换至全部'
  }
}

function renderUnifiedCanvas(): void {
  renderLegendBar()
  if (!snapshot) return

  const q = searchQuery.trim()
  const g = layoutUnifiedCanvas(snapshot, {
    expandedTaskIds: getEffectiveExpandedSet(),
    collapsedBotIds,
    searchQuery: q,
    filter: filterState,
    workerGrouping: 'grouped',
    qaDisplay: 'compact',
    wrapMode: 'none',
    showCrossBotLines: displayPrefs.showCrossBotLines
  })
  currentUnifiedGraph = g
  syncDisplaySettingsUi()
  syncFilterUi()

  // Update Topbar Live Stats Pill
  const hasFacetOrSearch = q.length > 0 || countActiveFilters(filterState) > 0
  if (hasFacetOrSearch) {
    const botHitCnt = g.visibleTaskCount > 0 ? g.taskedBotCount : g.bots.length
    topbarStatsTextEl.textContent = `命中 ${g.visibleTaskCount} 任务 · ${botHitCnt} Bot`
  } else {
    const activeCount = g.activeBotCount
    const botLabel = activeCount > 0 ? `${activeCount} 活跃 Bot` : `${g.bots.length} Bot`
    topbarStatsTextEl.textContent = `${botLabel} · ${g.visibleTaskCount} 任务`
  }

  if (g.bots.length === 0) {
    lanesLayer.innerHTML = ''
    edgesLayer.innerHTML = ''
    nodesLayer.innerHTML = ''
    edgeLabelsLayer.innerHTML = ''
    showCanvasEmpty()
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
    const idleLabel =
      countActiveFilters(filterState) > 0
        ? `当前筛选下空闲 Bot (${g.idleBotCount})`
        : `当前范围内空闲 Bot (${g.idleBotCount})`
    bandParts.push(`
      <div class="idle-section-divider"
           style="left: ${g.idleDividerX}px; top: ${g.idleDividerY}px;">
        <span>${idleLabel}</span>
      </div>
    `)
  }
  lanesLayer.innerHTML = bandParts.join('')

  // 2. Build Lookup Maps for Edge Routing
  const boxMap = new Map<string, FitBox>()
  const nodeKindMap = new Map<string, Pick<GraphNode, 'kind'>>()
  for (const b of g.bots) {
    boxMap.set(b.id, b)
    nodeKindMap.set(b.id, { kind: 'bot' })
  }
  for (const t of g.tasks) {
    boxMap.set(t.id, t)
    nodeKindMap.set(t.id, { kind: 'item' })
  }
  for (const cn of g.chainNodes) {
    boxMap.set(cn.id, cn)
    nodeKindMap.set(cn.id, { kind: cn.node.kind })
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

  const edgeLabelParts: string[] = []
  const edgeSvgParts = sortedEdges
    .map((edge) => {
      const from = boxMap.get(edge.from)
      const to = boxMap.get(edge.to)
      if (!from || !to) return ''
      const { d, labelX, labelY } = buildUnifiedEdgePath(edge, from, to)
      const isActiveFlow = Boolean(edge.isActiveFlow)
      const fromKind = nodeKindMap.get(edge.from)

      if (edge.category === 'cross_bot_corridor' && edge.label) {
        edgeLabelParts.push(
          renderHtmlEdgePill({
            edgeId: edge.id,
            label: edge.label,
            kind: edge.kind,
            labelX,
            labelY
          })
        )
      } else if (edge.category === 'chain' && shouldShowEdgeLabel(edge, fromKind)) {
        edgeLabelParts.push(
          renderHtmlEdgePill({
            edgeId: edge.id,
            label: edge.label!,
            kind: edge.kind,
            labelX,
            labelY
          })
        )
      }

      const marker = markerForKind(edge.kind, isActiveFlow)
      const markerAttr = marker ? ` marker-end="${marker}"` : ''
      const signalColor = edgeColorVar(edge.kind)
      const signalDotSvg = isActiveFlow
        ? `
          <circle class="edge-signal-dot" r="3.1" fill="${signalColor}" filter="url(#glow-dot)">
            <animateMotion dur="2.1s" repeatCount="indefinite" path="${d}" />
          </circle>
        `
        : ''

      const groupClasses = [
        'edge-group',
        isActiveFlow ? 'is-active-flow' : '',
        edge.isExpandedBranch ? 'is-expanded-branch' : ''
      ]
        .filter(Boolean)
        .join(' ')

      return `
        <g class="${groupClasses}" data-edge-id="${escapeHtml(edge.id)}">
          <path class="edge-path kind-${edge.kind}" d="${d}"${markerAttr}></path>
          <path class="edge-flow-dash kind-${edge.kind}" d="${d}"></path>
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
    ...g.chainNodes.map((cn) => renderChainNode(cn.node))
  ]
  nodesLayer.innerHTML = nodeHtmlParts.join('')

  updateFocusHighlight()
  if (selectedNodeId) {
    if (selectedNodeId.startsWith('bot:')) {
      renderBotInspector(selectedNodeId.slice(4))
    } else {
      renderNodeInspector(selectedNodeId)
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
  renderUnifiedCanvas()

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
  const effectiveExpanded = getEffectiveExpandedSet()
  if (effectiveExpanded.has(taskId)) {
    expandedTaskIds.delete(taskId)
    if (autoExpandedTaskId === taskId) {
      autoExpandedTaskId = null
    }
    if (expandedTaskIds.size === 0 && !autoExpandedTaskId) {
      userCollapsedAll = true
    }
    // If selected node belonged exclusively to this collapsed task's Col 3+ chain, close inspector
    if (selectedNodeId && selectedNodeId !== taskId) {
      const stillExists = findInspectableNode(currentUnifiedGraph, selectedNodeId)
      if (stillExists?.taskId === taskId) {
        closeInspector()
      }
    }
    renderUnifiedCanvas()
  } else {
    expandTaskInPlace(taskId, { panIntoView: true, openDrawer: false })
  }
}

function toggleBotCollapse(botId: string): void {
  if (!snapshot) return
  qaPopover.hide()
  if (collapsedBotIds.has(botId)) {
    collapsedBotIds.delete(botId)
  } else {
    collapsedBotIds.add(botId)
  }
  renderUnifiedCanvas()
}

function keepOnlySingleExpanded(): void {
  if (!snapshot) return
  qaPopover.hide()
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
  renderUnifiedCanvas()
  requestAnimationFrame(() => fitView('focus', { animate: true }))
}

function collapseAllChains(): void {
  qaPopover.hide()
  expandedTaskIds.clear()
  autoExpandedTaskId = null
  userCollapsedAll = true
  if (selectedNodeId && !selectedNodeId.startsWith('bot:') && !snapshot?.taskGraphs[selectedNodeId]) {
    closeInspector()
  }
  renderUnifiedCanvas()
  requestAnimationFrame(() => fitView('focus', { animate: true }))
}

function handleSearchChange(rawVal: string): void {
  searchQuery = rawVal
  btnClearSearch.hidden = searchQuery.length === 0
  qaPopover.hide()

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

// ==================== Right On-Demand Overlay Inspector Drawer ====================

function openInspector(nodeId: string, options?: { instant?: boolean }): void {
  selectedNodeId = nodeId
  if (options?.instant) {
    inspectorEl.style.transition = 'none'
  }
  inspectorEl.classList.remove('collapsed')
  inspectorEl.setAttribute('aria-hidden', 'false')
  if (nodeId.startsWith('bot:')) {
    renderBotInspector(nodeId.slice(4))
  } else {
    renderNodeInspector(nodeId)
  }
  if (options?.instant) {
    void inspectorEl.offsetWidth
    inspectorEl.style.transition = ''
  }
  updateFocusHighlight()
}

function closeInspector(): void {
  if (!selectedNodeId && inspectorEl.classList.contains('collapsed')) return
  selectedNodeId = null
  inspectorEl.classList.add('collapsed')
  inspectorEl.setAttribute('aria-hidden', 'true')
  updateFocusHighlight()
}

function renderBotInspector(botId: string): void {
  if (!snapshot) return
  const bot = snapshot.bots.find((b) => b.id === botId)
  if (!bot) {
    closeInspector()
    return
  }

  inspKindWrapEl.innerHTML = `<span class="insp-kind">Bot 节点</span>${renderHelpDot('Bot')}`
  inspStatusEl.textContent = statusLabel(bot.status)
  inspStatusEl.dataset.status = bot.status

  const actionButtons: string[] = []
  if (bot.workspaceId) {
    actionButtons.push(
      `<button class="action-btn primary" type="button" data-nav="workspace" data-workspace-id="${escapeHtml(bot.workspaceId)}">跳转到 Bot 工作区</button>`
    )
  }
  if (bot.items.length === 0 && activeRange !== 'all' && !isSnapshotMode) {
    actionButtons.push(
      `<button class="action-btn" type="button" data-show-bot-history="${escapeHtml(bot.name)}">查看全部历史任务</button>`
    )
  }

  const botCollabs = snapshot.collaborations.filter(
    (c) => c.fromBotId === bot.id || c.toBotId === bot.id
  )

  const tasksHtml =
    bot.items.length > 0
      ? `
        <div class="insp-section">
          <h4>当前范围内任务 (${bot.items.length})</h4>
          <div class="rel-list">
            ${bot.items
              .map((t) => {
                const isExp = getEffectiveExpandedSet().has(t.taskId)
                return `
                  <button class="rel-chip" type="button" data-drill-task="${escapeHtml(t.taskId)}">
                    <span class="rel-main">
                      <span class="status-dot" data-status="${escapeHtml(t.status)}"></span>
                      <span class="rel-title">${escapeHtml(t.number ? `#${t.number} ${t.title}` : t.title)}</span>
                    </span>
                    <span class="rel-edge-tag">${escapeHtml(isExp ? '已展开 →' : `${statusLabel(t.status)} →`)}</span>
                  </button>
                `
              })
              .join('')}
          </div>
        </div>
      `
      : ''

  const collabsHtml =
    botCollabs.length > 0
      ? `
        <div class="insp-section">
          <h4>跨 Bot 协作记录 (${botCollabs.length})</h4>
          <div class="rel-list">
            ${botCollabs
              .map((c) => {
                const isOut = c.fromBotId === bot.id
                const peerName = isOut ? c.toBotName : c.fromBotName
                const relTerm = crossRelationToGlossaryTerm(c.kind)
                const dirText = isOut ? `${relTerm}给 ${peerName}` : `来自 ${peerName} ${relTerm}`
                const targetTask =
                  c.primaryTaskId && snapshot?.taskGraphs[c.primaryTaskId] ? c.primaryTaskId : ''
                return targetTask
                  ? `
                    <button class="rel-chip" type="button" data-drill-task="${escapeHtml(targetTask)}">
                      <span class="rel-main">
                        <span class="rel-title">${escapeHtml(c.latestSubject)}</span>
                      </span>
                      <span class="rel-edge-tag">${escapeHtml(dirText)}${renderHelpDot(relTerm)}</span>
                    </button>
                  `
                  : `
                    <div class="rel-chip" style="cursor: default;">
                      <span class="rel-main">
                        <span class="rel-title">${escapeHtml(c.latestSubject)}</span>
                      </span>
                      <span class="rel-edge-tag">${escapeHtml(dirText)}${renderHelpDot(relTerm)}</span>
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
        <span class="meta-label">Agent 引擎</span>
        <span class="meta-val">${escapeHtml(bot.agent)}</span>
      </div>
      <div class="meta-cell">
        <span class="meta-label">运行 / 待拍板</span>
        <span class="meta-val">${bot.workingCount} / ${bot.needsYouCount}</span>
      </div>
      <div class="meta-cell">
        <span class="meta-label">等待中</span>
        <span class="meta-val">${bot.waitingCount}</span>
      </div>
      <div class="meta-cell">
        <span class="meta-label">近 24h 完成</span>
        <span class="meta-val">${bot.done24hCount}</span>
      </div>
    </div>
    ${tasksHtml}
    ${collabsHtml}
  `
}

function renderNodeInspector(nodeId: string): void {
  if (!snapshot) return
  const resolved = findInspectableNode(currentUnifiedGraph, nodeId)
  if (!resolved) {
    closeInspector()
    return
  }
  const { node, taskId, container: parentContainer, stepIndex } = resolved
  const baseTg: TaskGraph | undefined = snapshot.taskGraphs[taskId]

  // Build relation lookups from the task's projected chain (or canonical baseTg for inner container items)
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
    ? 'Worker 容器'
    : stepIndex !== undefined
      ? `Worker · 第 ${stepIndex} 轮`
      : nodeKindLabel(node.kind, node.milestoneKind, node.crossKind)
  const kindTerm = nodeToGlossaryTerm(node.kind, node.milestoneKind, node.crossKind)
  inspKindWrapEl.innerHTML = `<span class="insp-kind">${escapeHtml(kindLabel)}</span>${renderHelpDot(kindTerm)}`

  if (node.kind === 'qa') {
    const isPendingQa =
      (node.qaStatus ?? (node.status === 'needs_you' ? 'pending' : 'answered')) === 'pending'
    inspStatusEl.textContent = isPendingQa ? '待拍板' : '已拍板'
    inspStatusEl.dataset.status = isPendingQa ? 'needs_you' : 'done'
  } else {
    inspStatusEl.textContent = statusLabel(node.status)
    inspStatusEl.dataset.status = node.status
  }

  const httpLinks = node.links.filter((l) => isHttpUrl(l.ref))

  const actionButtons: string[] = []
  if (parentContainer) {
    actionButtons.push(
      `<button class="action-btn" type="button" data-jump-node="${escapeHtml(parentContainer.id)}">← 返回 ${escapeHtml(parentContainer.title)}</button>`
    )
  }
  if (node.targetTaskId && snapshot.taskGraphs[node.targetTaskId]) {
    const peerLabel = node.targetTaskNumber
      ? `展开对方任务 (#${node.targetTaskNumber})`
      : '展开对方任务'
    actionButtons.push(
      `<button class="action-btn primary" type="button" data-drill-task="${escapeHtml(node.targetTaskId)}">${escapeHtml(peerLabel)}</button>`
    )
  }
  if (node.workspaceId) {
    const cls = actionButtons.length === 0 || (!parentContainer && !node.targetTaskId) ? 'primary' : ''
    actionButtons.push(
      `<button class="action-btn ${cls}" type="button" data-nav="workspace" data-workspace-id="${escapeHtml(node.workspaceId)}">跳转到工作区</button>`
    )
  }
  if (node.terminalId) {
    actionButtons.push(
      `<button class="action-btn" type="button" data-nav="terminal" data-terminal-id="${escapeHtml(node.terminalId)}" data-workspace-id="${escapeHtml(node.workspaceId ?? '')}">聚焦终端</button>`
    )
  }
  for (const lnk of httpLinks.slice(0, 3)) {
    actionButtons.push(
      `<button class="action-btn" type="button" data-external-url="${escapeHtml(lnk.ref)}">打开 ${escapeHtml(lnk.label)}</button>`
    )
  }

  const isQaNode = node.kind === 'qa'
  const isContainerNode = Boolean(node.isWorkerContainer && node.containerItems)
  const qaRounds = node.qaRounds ?? []
  const isPendingQa =
    (node.qaStatus ?? (node.status === 'needs_you' ? 'pending' : 'answered')) === 'pending'

  const containerQaCount = isContainerNode
    ? (node.containerItems?.filter((i) => i.kind === 'qa').length ?? 0)
    : 0

  const metaItems: { label: string; val: string; term?: string }[] = isQaNode
    ? [
        { label: '拍板状态', val: isPendingQa ? '待拍板' : '已拍板' },
        { label: '问答轮次', val: `${Math.max(1, qaRounds.length)} 轮问答` },
        {
          label: isPendingQa ? '提问时间' : '最近回复',
          val: formatClockTime(node.updatedAt ?? node.startedAt)
        }
      ]
    : isContainerNode
      ? [
          { label: '当前状态', val: statusLabel(node.status) },
          {
            label: '迭代轮次',
            val:
              containerQaCount > 0
                ? `共 ${node.workerStepsCount ?? 0} 轮 · ${containerQaCount} 次拍板`
                : `共 ${node.workerStepsCount ?? 0} 轮`
          },
          { label: '最近活跃', val: formatClockTime(node.updatedAt ?? node.startedAt) }
        ]
      : [
          { label: '当前状态', val: statusLabel(node.status) },
          { label: '最近活跃', val: formatClockTime(node.updatedAt ?? node.startedAt) }
        ]

  if (node.durationMs !== undefined) {
    metaItems.push({
      label: isQaNode
        ? isPendingQa
          ? '等待时长'
          : '响应耗时'
        : isContainerNode
          ? '累计执行耗时'
          : '执行耗时',
      val: formatDuration(node.durationMs)
    })
  }
  if (node.model || node.agent) {
    metaItems.push({ label: '模型 / Agent', val: node.model ?? node.agent ?? '—' })
  }
  if (node.itemNumber && !isQaNode) {
    metaItems.push({ label: '任务单号', val: `#${node.itemNumber}` })
  }
  if (node.dispatchId) {
    metaItems.push({
      label: isContainerNode ? '最新 Dispatch ID' : 'Dispatch ID',
      val: node.dispatchId,
      term: 'Dispatch ID'
    })
  }
  if (node.targetBotName) {
    metaItems.push({ label: '目标 Bot', val: node.targetBotName, term: 'Bot' })
  }
  if (node.subtitle && node.kind === 'subagent') {
    metaItems.push({ label: 'Token 消耗', val: node.subtitle, term: 'Subagent' })
  }

  const containerStepsHtml =
    isContainerNode && node.containerItems && node.containerItems.length > 0
      ? `
        <div class="insp-section">
          <h4>容器内迭代步骤 (${node.workerStepsCount ?? 0} 轮${
            containerQaCount > 0 ? ` · ${containerQaCount} 次拍板` : ''
          })</h4>
          <div class="rel-list">
            ${node.containerItems
              .map((item) => {
                if (item.kind === 'step') {
                  const s = item.node
                  const dur = s.durationMs ? formatDuration(s.durationMs) : statusLabel(s.status)
                  return `
                    <button class="rel-chip" type="button" data-jump-node="${escapeHtml(s.id)}">
                      <span class="rel-main">
                        <span class="status-dot" data-status="${escapeHtml(s.status)}"></span>
                        <span class="rel-title">#${item.index} ${escapeHtml(s.title)}</span>
                      </span>
                      <span class="rel-edge-tag">${escapeHtml(dur)}</span>
                    </button>
                  `
                }
                const q = item.node
                const roundsCnt = q.qaRounds?.length ?? q.eventCount ?? 1
                const tag = roundsCnt > 1 ? `问答 ×${roundsCnt}` : '问答'
                return `
                  <button class="rel-chip has-qa-reply" type="button" data-jump-node="${escapeHtml(q.id)}">
                    <span class="rel-chip-row">
                      <span class="rel-main">
                        <span class="status-dot" data-status="needs_you"></span>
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

  const crossLinksHtml =
    node.crossLinks && node.crossLinks.length > 0
      ? `
        <div class="insp-section">
          <h4>跨 Bot 协作关联 (${node.crossLinks.length})</h4>
          <div class="rel-list">
            ${node.crossLinks
              .map((cl) => {
                const relWord = crossRelationLabel(cl.kind)
                const dirTag = cl.direction === 'incoming' ? `来自${relWord}` : `${relWord}给`
                const canDrill = Boolean(cl.peerTaskId && snapshot?.taskGraphs[cl.peerTaskId])
                const titleText = cl.peerTaskNumber
                  ? `${cl.peerBotName} · #${cl.peerTaskNumber} ${cl.peerTaskTitle ?? cl.subject}`
                  : `${cl.peerBotName} · ${cl.subject}`
                if (canDrill) {
                  return `
                    <button class="rel-chip" type="button" data-drill-task="${escapeHtml(cl.peerTaskId!)}">
                      <span class="rel-main">
                        <span class="rel-title">${escapeHtml(titleText)}</span>
                      </span>
                      <span class="rel-edge-tag">${escapeHtml(dirTag)}${renderHelpDot(relWord)} →</span>
                    </button>
                  `
                }
                return `
                  <div class="rel-chip" style="cursor: default;">
                    <span class="rel-main">
                      <span class="rel-title">${escapeHtml(titleText)}</span>
                    </span>
                    <span class="rel-edge-tag">${escapeHtml(dirTag)}${renderHelpDot(relWord)}</span>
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
          <h4>决策问答记录（Q&amp;A）${
            qaRounds.length > 1
              ? `<span class="qa-heading-badge">${qaRounds.length} 轮问答</span>`
              : ''
          }</h4>
          <div class="qa-rounds-list">
            ${qaRounds
              .map((round, idx) => {
                const roundHeading = qaRounds.length > 1 ? `第 ${idx + 1} 轮` : '决策问答'
                const timeMeta = [
                  formatClockTime(round.askedAt),
                  round.responseDurationMs !== undefined
                    ? `响应 ${formatDuration(round.responseDurationMs)}`
                    : ''
                ]
                  .filter(Boolean)
                  .join(' · ')

                const promptsHtml =
                  round.prompts.length > 1
                    ? `<ol class="qa-prompt-ol">${round.prompts
                        .map((p) => `<li>${escapeHtml(p)}</li>`)
                        .join('')}</ol>`
                    : `<div class="qa-prompt-single">${escapeHtml(round.prompts[0] ?? '等待确认决策')}</div>`

                const trimmedCtx = round.context?.trim() ?? ''
                const showContext =
                  trimmedCtx.length > 0 && trimmedCtx !== (round.prompts[0]?.trim() ?? '')
                const openCtxByDefault = qaRounds.length === 1 || round.status === 'pending'
                const contextHtml = showContext
                  ? `
                    <details class="qa-context-details" ${openCtxByDefault ? 'open' : ''}>
                      <summary>背景上下文</summary>
                      <div class="qa-context-body">${escapeHtml(trimmedCtx)}</div>
                    </details>
                  `
                  : ''

                const answerHtml =
                  round.status === 'answered'
                    ? `
                      <div class="qa-bubble qa-bubble-answer">
                        <div class="qa-bubble-role">
                          <span class="qa-tag qa-tag-a">答</span>
                          <span>你的回复</span>
                          ${
                            round.answeredAt
                              ? `<span class="qa-ans-time">${escapeHtml(formatClockTime(round.answeredAt))}</span>`
                              : ''
                          }
                        </div>
                        <div class="qa-answer-text">${escapeHtml(round.answerText ?? '')}</div>
                      </div>
                    `
                    : `
                      <div class="qa-bubble qa-bubble-pending">
                        <span class="status-dot" data-status="needs_you"></span>
                        <span>等待你的决策回复…</span>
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
                        <span class="qa-tag qa-tag-q">问</span>
                        <span>Bot 提问</span>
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
              const relText = edge.label ?? edgeKindLabel(edge.kind)
              const peerTitle =
                peer.kind === 'item' && peer.itemNumber
                  ? `#${peer.itemNumber} ${peer.title}`
                  : peer.kind === 'qa'
                    ? `问答拍板 · ${peer.title}`
                    : peer.title
              const jumpTargetId = peer.kind === 'item' ? taskId : peer.id

              const triggerReply =
                direction === 'incoming' && peer.kind === 'qa'
                  ? (node.triggeredByReplySummary ??
                    (peer.qaStatus === 'answered' ? peer.qaAnswerPreview : undefined))
                  : undefined

              const peerDotStatus = peer.kind === 'qa' ? 'needs_you' : peer.status

              return `
                <button class="rel-chip ${triggerReply ? 'has-qa-reply' : ''}" type="button" data-jump-node="${escapeHtml(jumpTargetId)}">
                  <span class="rel-chip-row">
                    <span class="rel-main">
                      <span class="status-dot" data-status="${escapeHtml(peerDotStatus)}"></span>
                      <span class="rel-title">${escapeHtml(peerTitle)}</span>
                    </span>
                    <span class="rel-edge-tag">${escapeHtml(relText)}${renderHelpDot(relTerm)}</span>
                  </span>
                  ${
                    triggerReply
                      ? `<span class="rel-qa-reply"><span class="rel-qa-reply-label">触发回复：</span>${escapeHtml(triggerReply)}</span>`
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

  const timelineHtml =
    node.timeline.length > 0
      ? `
        <div class="insp-section">
          <h4>完整进展时间线 (${node.timeline.length})</h4>
          <div class="timeline">
            ${[...node.timeline]
              .reverse()
              .slice(0, 24)
              .map(
                (t) => `
                  <div class="tl-item">
                    <div class="tl-head">
                      <span class="tl-actor">${escapeHtml(t.actorLabel)}</span>
                      <span class="tl-time">${escapeHtml(formatClockTime(t.at))}</span>
                    </div>
                    <div class="tl-summary">${escapeHtml(t.summary)}</div>
                    ${t.detail ? `<div class="tl-detail">${escapeHtml(t.detail)}</div>` : ''}
                  </div>
                `
              )
              .join('')}
          </div>
        </div>
      `
      : ''

  const headingTitle =
    node.kind === 'item' && node.itemNumber ? `#${node.itemNumber} ${node.title}` : node.title

  inspectorBodyEl.innerHTML = `
    <h3 class="insp-title">${escapeHtml(headingTitle)}</h3>
    ${actionButtons.length > 0 ? `<div class="insp-actions">${actionButtons.join('')}</div>` : ''}
    <div id="insp-feedback" class="insp-feedback" hidden></div>

    <div class="meta-grid">
      ${metaItems
        .map(
          (m) => `
            <div class="meta-cell">
              <span class="meta-label">${escapeHtml(m.label)}${renderHelpDot(m.term)}</span>
              <span class="meta-val">${escapeHtml(m.val)}</span>
            </div>
          `
        )
        .join('')}
    </div>

    ${
      node.doneMeans
        ? `<div class="insp-section"><h4>完成标准 (Done Means)</h4><div class="insp-box">${escapeHtml(node.doneMeans)}</div></div>`
        : ''
    }

    ${
      node.description && node.description !== node.summary
        ? `<div class="insp-section"><h4>任务描述</h4><div class="insp-box">${escapeHtml(node.description)}</div></div>`
        : ''
    }

    ${qaSectionHtml}
    ${containerStepsHtml}

    ${
      !isQaNode && !isContainerNode && node.summary
        ? `<div class="insp-section"><h4>进展摘要 / 上下文</h4><div class="insp-box">${escapeHtml(node.summary)}</div></div>`
        : ''
    }

    ${crossLinksHtml}
    ${relSection('唤醒来源 / 上游节点', incoming, 'incoming')}
    ${relSection('唤醒的子节点 / 下游流转', outgoing, 'outgoing')}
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
    const hadSnapshot = Boolean(snapshot)
    snapshot = next
    filterState = pruneFilterBotIds(filterState, new Set(next.bots.map((b) => b.id)))

    if (!hadSnapshot || options?.resetExpansion) {
      initDefaultExpansion(next)
      closeInspector()
    } else {
      // Preserve user's multi-task expansions across live background polls, pruning only vanished task IDs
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
    topbarStatsTextEl.textContent = '离线模式'
    if (!snapshot) {
      canvasEmptyEl.hidden = false
      canvasEmptyTitleEl.textContent = '无法连接插件 Worker'
      canvasEmptyDescEl.textContent = err instanceof Error ? err.message : String(err)
      btnEmptyAction.hidden = true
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
      showCrossBotLines: doc.showCrossBotLines ?? DEFAULT_DISPLAY_PREFS.showCrossBotLines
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
    renderUnifiedCanvas()

    if (doc.selectedNodeId) {
      openInspector(doc.selectedNodeId, { instant: true })
    } else {
      closeInspector()
    }

    const fitKind: 'focus' | 'fit' = doc.fitMode === 'all' ? 'fit' : 'focus'
    // Wait two frames so webview layout & fonts settle before tight-bounds fit & popover anchors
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
    } else if (tooltip.isPinned()) {
      tooltip.repositionPinned()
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

searchInput.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape' && searchQuery.length > 0) {
    searchInput.value = ''
    handleSearchChange('')
  }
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

// Topbar Display Settings Popover (simplified: cross-Bot switch + 2 quick expand buttons)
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

  if (target.closest('#btn-keep-single-expanded')) {
    keepOnlySingleExpanded()
    return
  }

  if (target.closest('#btn-collapse-all-chains')) {
    collapseAllChains()
  }
})

btnResetDisplayPrefs.addEventListener('click', (ev) => {
  ev.stopPropagation()
  updateDisplayPrefs({ ...DEFAULT_DISPLAY_PREFS })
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
  if (countActiveFilters(filterState) > 0 || searchQuery.trim().length > 0) {
    resetAllFilters({ keepRange: true })
    return
  }
  activeRange = 'all'
  syncRangeButtons()
  hasManualTransform = false
  if (!isSnapshotMode) void fetchSnapshot(false, { resetExpansion: true, autoFit: true })
})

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

const handleNodeEnter = (ev: Event): void => {
  const target = ev.target as Element | null
  const card = target?.closest?.('.g-node') as HTMLElement | null
  const nextId = card?.dataset.nodeId ?? null
  if (nextId !== hoveredNodeId) {
    hoveredNodeId = nextId
    updateFocusHighlight()
  }
  showQaOverviewForTarget(target)
}

const handleNodeLeave = (ev: Event): void => {
  const prevTarget = ev.target as Element | null
  const related = (ev as MouseEvent).relatedTarget as Element | null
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
  showQaOverviewForTarget(target)
})

nodesLayer.addEventListener('focusout', (ev) => {
  const prevTrigger = (ev.target as Element | null)?.closest?.('.qa-pill-trigger') as HTMLElement | null
  const related = (ev as FocusEvent).relatedTarget as Element | null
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

  // Col 1 Bot card body -> select & open Bot Inspector drawer
  if (card.dataset.treeKind === 'bot') {
    qaPopover.hide()
    openInspector(card.dataset.nodeId)
    return
  }

  // Col 2 Task card body:
  // - If unexpanded -> smoothly expand Col 3+ chain in-place WITHOUT stealing focus with a drawer!
  // - If already expanded -> open Task Inspector drawer!
  if (card.dataset.treeKind === 'task' && card.dataset.taskId) {
    const taskId = card.dataset.taskId
    if (!getEffectiveExpandedSet().has(taskId)) {
      expandTaskInPlace(taskId, { panIntoView: true, openDrawer: false })
    } else {
      qaPopover.hide()
      openInspector(taskId)
    }
    return
  }

  // Col 3+ Chain node (Worker Container header, standalone Worker, QA pill, Subagent, MR, Cross-Bot)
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
    (ev.target as Element | null)?.closest?.('.g-node, .legend-bar, .edge-label-pill, .help-dot, .empty-card')
  ) {
    return
  }
  isPanning = true
  panMoved = false
  qaPopover.hide()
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
    ev.preventDefault()
    qaPopover.hide()
    const factor = ev.deltaY < 0 ? 1.09 : 1 / 1.09
    zoomAroundPoint(scale * factor, ev.clientX, ev.clientY, false)
  },
  { passive: false }
)

viewportEl.addEventListener('dblclick', (ev) => {
  if (
    resolveTooltipClickTrigger(ev.target) ||
    (ev.target as Element | null)?.closest?.('.g-node, .legend-bar, .edge-label-pill, .help-dot, .empty-card')
  ) {
    return
  }
  fitView('fit', { animate: true })
})

// Right Inspector Interactions
btnCloseInspector.addEventListener('click', closeInspector)

window.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape') {
    if (filterPopoverOpen) {
      setFilterPopoverOpen(false)
    } else if (displayPopoverOpen) {
      setDisplayPopoverOpen(false)
    } else if (qaPopover.getActiveNodeId()) {
      qaPopover.hide()
    } else if (tooltip.isPinned()) {
      tooltip.hide(true)
    } else if (selectedNodeId) {
      closeInspector()
    }
  }
})

inspectorBodyEl.addEventListener('click', async (ev) => {
  const target = ev.target as HTMLElement
  if (target.closest('.help-dot')) return

  // External URL button: MUST run directly inside user click handler for Orca gesture check
  const extBtn = target.closest<HTMLButtonElement>('[data-external-url]')
  if (extBtn?.dataset.externalUrl) {
    const url = extBtn.dataset.externalUrl
    const fb = document.getElementById('insp-feedback')
    if (orca.shell?.openExternal) {
      const res = await orca.shell.openExternal(url)
      if (fb && !res.opened) {
        fb.hidden = false
        fb.textContent =
          res.reason === 'cancelled' ? '已取消打开外部链接' : '当前环境不支持打开外部浏览器'
      }
    } else if (fb) {
      fb.hidden = false
      fb.textContent = '仅桌面端支持打开外部浏览器'
    }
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
    const kind = navBtn.dataset.nav as 'workspace' | 'terminal'
    const fb = document.getElementById('insp-feedback')
    try {
      const res = await orca.plugin.request('graph.navigate', {
        kind,
        workspaceId: navBtn.dataset.workspaceId || undefined,
        terminalId: navBtn.dataset.terminalId || undefined
      })
      if (fb) {
        fb.hidden = false
        fb.textContent = res.ok
          ? kind === 'terminal'
            ? '已聚焦目标终端'
            : '已切换至目标工作区'
          : (res.error ?? '跳转失败')
      }
    } catch (err) {
      if (fb) {
        fb.hidden = false
        fb.textContent = err instanceof Error ? err.message : '跳转失败'
      }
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

// Bootstrap via Orca Custom Editor Document Session
async function boot(): Promise<void> {
  try {
    const session = await startDocumentSession()
    applyDocument(session.value)
    session.onReplace((nextDoc) => {
      applyDocument(nextDoc)
    })
  } catch (err) {
    topbarStatsTextEl.textContent = '启动失败'
    canvasEmptyEl.hidden = false
    canvasEmptyTitleEl.textContent = '编辑器启动失败'
    canvasEmptyDescEl.textContent = err instanceof Error ? err.message : String(err)
    btnEmptyAction.hidden = true
  }
}

void boot()
