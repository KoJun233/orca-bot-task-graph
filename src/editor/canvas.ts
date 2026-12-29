import type {
  BotGraphDocument,
  BotSummary,
  BotTaskBrief,
  CanvasViewMode,
  FocusIntent,
  GraphEdge,
  GraphNode,
  GraphSnapshot,
  QaDisplayMode,
  SpineWrapMode,
  TaskGraph,
  TimeRange,
  WorkerContainerItem,
  WorkerGroupingMode
} from '../protocol.ts'
import {
  buildDisplayTaskGraph,
  computeCanvasMaxRowWidth,
  computeFitViewport,
  L2_TRUNK_OFFSET_X,
  layoutGlobalTopology,
  pickDefaultTaskId,
  shouldShowEdgeLabel,
  type GlobalTopologyGraph,
  type TopologyEdge,
  type TopologyNode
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
import { createQaPopoverController, formatQaCompactLabel } from './qa-popover.ts'
import {
  createTooltipController,
  renderHelpDot,
  renderHtmlEdgePill,
  resolveTooltipClickTrigger
} from './tooltip-ui.ts'

// ==================== DOM References ====================
const shellEl = document.getElementById('shell') as HTMLElement

// Topbar DOM
const btnToggleSidebar = document.getElementById('btn-toggle-sidebar') as HTMLButtonElement
const modeSwitchEl = document.getElementById('mode-switch') as HTMLElement
const taskContextBar = document.getElementById('task-context-bar') as HTMLElement
const crumbBotEl = document.getElementById('crumb-bot') as HTMLElement
const crumbNumEl = document.getElementById('crumb-num') as HTMLElement
const crumbTitleEl = document.getElementById('crumb-title') as HTMLElement
const lifecycleStripEl = document.getElementById('lifecycle-strip') as HTMLElement

const topologyContextBar = document.getElementById('topology-context-bar') as HTMLElement
const topoStatsTextEl = document.getElementById('topo-stats-text') as HTMLElement

const btnZoomOut = document.getElementById('btn-zoom-out') as HTMLButtonElement
const btnZoomReset = document.getElementById('btn-zoom-reset') as HTMLButtonElement
const btnZoomIn = document.getElementById('btn-zoom-in') as HTMLButtonElement
const btnFitView = document.getElementById('btn-fit-view') as HTMLButtonElement
const btnRefresh = document.getElementById('btn-refresh') as HTMLButtonElement

// Topbar Display Settings DOM
const displaySettingsAnchorEl = document.getElementById('display-settings-anchor') as HTMLElement
const btnDisplaySettings = document.getElementById('btn-display-settings') as HTMLButtonElement
const displaySettingsPopoverEl = document.getElementById('display-settings-popover') as HTMLElement
const btnResetDisplayPrefs = document.getElementById('btn-reset-display-prefs') as HTMLButtonElement
const workerGroupingSegmentEl = document.getElementById('worker-grouping-segment') as HTMLElement
const workerGroupingHintEl = document.getElementById('worker-grouping-hint') as HTMLElement
const wrapModeSegmentEl = document.getElementById('wrap-mode-segment') as HTMLElement
const wrapModeHintEl = document.getElementById('wrap-mode-hint') as HTMLElement
const qaDisplaySegmentEl = document.getElementById('qa-display-segment') as HTMLElement
const qaDisplayHintEl = document.getElementById('qa-display-hint') as HTMLElement

// Workspace Container DOM
const workspaceBodyEl = document.querySelector('.workspace-body') as HTMLElement

// Left Narrow Sidebar DOM
const sidebarEl = document.getElementById('sidebar') as HTMLElement
const rangeSegmentEl = document.getElementById('range-segment') as HTMLElement
const searchInput = document.getElementById('search-input') as HTMLInputElement
const btnClearSearch = document.getElementById('btn-clear-search') as HTMLButtonElement
const sidebarStatsEl = document.getElementById('sidebar-stats') as HTMLElement
const sidebarListEl = document.getElementById('sidebar-list') as HTMLElement
const idleBotsFooter = document.getElementById('idle-bots-footer') as HTMLElement
const btnToggleIdle = document.getElementById('btn-toggle-idle') as HTMLButtonElement
const idleBotsLabel = document.getElementById('idle-bots-label') as HTMLElement
const idleBotsPills = document.getElementById('idle-bots-pills') as HTMLElement

// 2D Canvas DOM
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

// Right Inspector Drawer DOM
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
const SIDEBAR_WIDTH = 252
const INSPECTOR_WIDTH = 356

let snapshot: GraphSnapshot | null = null
let activeMode: CanvasViewMode = 'task'
let activeRange: TimeRange = 'active_24h'
let searchQuery = ''
let sidebarCollapsed = false
let idleExpanded = false
let activeTaskId: string | null = null
let selectedNodeId: string | null = null
let hoveredNodeId: string | null = null
let isSnapshotMode = false
let currentTopology: GlobalTopologyGraph | null = null
let currentDisplayTaskGraph: TaskGraph | null = null
let displayPrefs: DisplayPrefs = loadDisplayPrefs()
let displayPopoverOpen = false
let lastLayoutKey = ''
let resizeReflowTimer: ReturnType<typeof setTimeout> | undefined
let sidebarFitTimer: ReturnType<typeof setTimeout> | undefined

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

// ==================== Helpers, Display Settings & Camera ====================

const WORKER_GROUPING_HINTS: Record<WorkerGroupingMode, string> = {
  grouped: '同 Worker 多轮续派合入 1 个大框从上往下排',
  flat: '将每轮执行步骤展开为独立节点卡片'
}

const WRAP_MODE_HINTS: Record<SpineWrapMode, string> = {
  none: '外部主干单行横向展开，不产生多余折行',
  decision: '遇外部拍板节点另起新行，超宽按屏宽兜底',
  viewport: '按画布可视宽度自动排满每行，减少换行次数'
}

const QA_DISPLAY_HINTS: Record<QaDisplayMode, string> = {
  compact: '胶囊按钮，悬浮显示概览，点击展开完整详情',
  expanded: '画布直接展开问 / 答两行预览卡片'
}

function syncDisplaySettingsUi(): void {
  for (const btn of workerGroupingSegmentEl.querySelectorAll<HTMLButtonElement>('[data-worker-grouping]')) {
    const isAct = btn.dataset.workerGrouping === displayPrefs.workerGrouping
    btn.classList.toggle('active', isAct)
    btn.setAttribute('aria-checked', String(isAct))
  }
  workerGroupingHintEl.textContent = WORKER_GROUPING_HINTS[displayPrefs.workerGrouping]

  for (const btn of wrapModeSegmentEl.querySelectorAll<HTMLButtonElement>('[data-wrap-mode]')) {
    const isAct = btn.dataset.wrapMode === displayPrefs.wrapMode
    btn.classList.toggle('active', isAct)
    btn.setAttribute('aria-checked', String(isAct))
  }
  wrapModeHintEl.textContent = WRAP_MODE_HINTS[displayPrefs.wrapMode]

  for (const btn of qaDisplaySegmentEl.querySelectorAll<HTMLButtonElement>('[data-qa-display]')) {
    const isAct = btn.dataset.qaDisplay === displayPrefs.qaDisplay
    btn.classList.toggle('active', isAct)
    btn.setAttribute('aria-checked', String(isAct))
  }
  qaDisplayHintEl.textContent = QA_DISPLAY_HINTS[displayPrefs.qaDisplay]

  btnResetDisplayPrefs.hidden = isDefaultDisplayPrefs(displayPrefs)
  btnDisplaySettings.classList.toggle('has-custom', !isDefaultDisplayPrefs(displayPrefs))
}

function setDisplayPopoverOpen(open: boolean): void {
  displayPopoverOpen = open
  displaySettingsPopoverEl.hidden = !open
  btnDisplaySettings.classList.toggle('active', open)
  btnDisplaySettings.setAttribute('aria-expanded', String(open))
  if (open) {
    qaPopover.hide()
    tooltip.hide(false)
    syncDisplaySettingsUi()
  }
}

function getStableStageWidth(): number {
  const bodyW = workspaceBodyEl?.getBoundingClientRect().width || window.innerWidth || 0
  if (bodyW <= 0) return 0
  const sbW = sidebarCollapsed ? 0 : SIDEBAR_WIDTH
  return Math.max(320, Math.round(bodyW - sbW))
}

function getBaseTaskGraph(): TaskGraph | null {
  if (!snapshot || !activeTaskId) return null
  return snapshot.taskGraphs[activeTaskId] ?? null
}

function ensureDisplayTaskGraph(force = false): { graph: TaskGraph | null; changed: boolean } {
  const base = getBaseTaskGraph()
  if (!base) {
    currentDisplayTaskGraph = null
    lastLayoutKey = ''
    return { graph: null, changed: false }
  }
  const maxRowWidth = computeCanvasMaxRowWidth(getStableStageWidth())
  const nextKey = `${base.taskId}|${maxRowWidth}|${displayPrefs.workerGrouping}|${displayPrefs.wrapMode}|${displayPrefs.qaDisplay}`
  if (!force && currentDisplayTaskGraph && nextKey === lastLayoutKey) {
    return { graph: currentDisplayTaskGraph, changed: false }
  }
  currentDisplayTaskGraph = buildDisplayTaskGraph(base, {
    maxRowWidth,
    workerGrouping: displayPrefs.workerGrouping,
    wrapMode: displayPrefs.wrapMode,
    qaDisplay: displayPrefs.qaDisplay
  })
  lastLayoutKey = nextKey
  return { graph: currentDisplayTaskGraph, changed: true }
}

function getActiveTaskGraph(): TaskGraph | null {
  if (activeMode !== 'task') return getBaseTaskGraph()
  return ensureDisplayTaskGraph().graph
}

function findInspectableNode(
  tg: TaskGraph | null,
  nodeId: string
): { node: GraphNode; container?: GraphNode; stepIndex?: number } | null {
  if (!tg) return null
  const top = tg.nodes.find((n) => n.id === nodeId)
  if (top) return { node: top }
  for (const n of tg.nodes) {
    if (!n.isWorkerContainer || !n.containerItems) continue
    for (const item of n.containerItems) {
      if (item.nodeId === nodeId) {
        return {
          node: item.node,
          container: n,
          stepIndex: item.kind === 'step' ? item.index : undefined
        }
      }
    }
  }
  return null
}

function resolveLineageNodeId(tg: TaskGraph | null, nodeId: string | null): string | null {
  if (!tg || !nodeId) return nodeId
  if (tg.nodes.some((n) => n.id === nodeId)) return nodeId
  for (const n of tg.nodes) {
    if (!n.isWorkerContainer || !n.containerItems) continue
    if (n.containerItems.some((item) => item.nodeId === nodeId)) {
      return n.id
    }
  }
  return nodeId
}

function reflowActiveTaskGraph(options?: { force?: boolean; animateFit?: boolean }): void {
  if (activeMode !== 'task') return
  const { graph, changed } = ensureDisplayTaskGraph(Boolean(options?.force))
  if (!graph || !changed) return
  qaPopover.hide()
  renderTaskCanvas()
  if (!hasManualTransform || options?.force) {
    requestAnimationFrame(() => {
      fitActiveView('auto', { animate: Boolean(options?.animateFit) })
    })
  }
}

function updateDisplayPrefs(patch: Partial<DisplayPrefs>): void {
  const next: DisplayPrefs = {
    workerGrouping: patch.workerGrouping ?? displayPrefs.workerGrouping,
    wrapMode: patch.wrapMode ?? displayPrefs.wrapMode,
    qaDisplay: patch.qaDisplay ?? displayPrefs.qaDisplay
  }
  if (
    next.workerGrouping === displayPrefs.workerGrouping &&
    next.wrapMode === displayPrefs.wrapMode &&
    next.qaDisplay === displayPrefs.qaDisplay
  ) {
    return
  }
  displayPrefs = next
  if (!isSnapshotMode) {
    saveDisplayPrefs(displayPrefs)
  }
  syncDisplaySettingsUi()
  hasManualTransform = false
  reflowActiveTaskGraph({ force: true, animateFit: true })
}

syncDisplaySettingsUi()

function findTaskIdForNode(snap: GraphSnapshot, nodeId: string): string | null {
  if (snap.taskGraphs[nodeId]) return nodeId
  for (const [taskId, tg] of Object.entries(snap.taskGraphs)) {
    if (tg.nodes.some((n) => n.id === nodeId)) return taskId
  }
  return null
}

function syncRangeButtons(): void {
  for (const btn of rangeSegmentEl.querySelectorAll<HTMLButtonElement>('.range-btn')) {
    btn.classList.toggle('active', btn.dataset.range === activeRange)
  }
}

function syncModeButtons(): void {
  shellEl.dataset.mode = activeMode
  for (const btn of modeSwitchEl.querySelectorAll<HTMLButtonElement>('.mode-btn')) {
    const isAct = btn.dataset.mode === activeMode
    btn.classList.toggle('active', isAct)
    btn.setAttribute('aria-selected', String(isAct))
  }
  taskContextBar.hidden = activeMode !== 'task'
  topologyContextBar.hidden = activeMode !== 'topology'
  displaySettingsAnchorEl.hidden = activeMode !== 'task'
  if (activeMode !== 'task' && displayPopoverOpen) {
    setDisplayPopoverOpen(false)
  }
}

function setSidebarCollapsed(collapsed: boolean, options?: { instant?: boolean }): void {
  sidebarCollapsed = collapsed
  if (options?.instant) {
    sidebarEl.style.transition = 'none'
  }
  sidebarEl.classList.toggle('collapsed', collapsed)
  btnToggleSidebar.classList.toggle('active', !collapsed)
  btnToggleSidebar.setAttribute('aria-expanded', String(!collapsed))
  if (options?.instant) {
    void sidebarEl.offsetWidth
    sidebarEl.style.transition = ''
  }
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

function getRenderedBoxes(): { x: number; y: number; width: number; height: number }[] {
  if (activeMode === 'topology') {
    if (!currentTopology) return []
    return currentTopology.columns.length > 0 ? currentTopology.columns : currentTopology.nodes
  }
  const tg = getActiveTaskGraph()
  return tg ? tg.nodes : []
}

function fitActiveView(
  fitMode: 'auto' | 'fit' | 'reset100' = 'auto',
  options?: { animate?: boolean }
): void {
  const boxes = getRenderedBoxes()
  if (boxes.length === 0) return

  const rect = viewportEl.getBoundingClientRect()
  if (rect.width < 120 || rect.height < 120) {
    pendingAutoFit = true
    return
  }

  pendingAutoFit = false
  lastViewportW = Math.round(rect.width)
  lastViewportH = Math.round(rect.height)

  const padX = activeMode === 'topology' ? 36 : rect.width < 960 ? 28 : 32
  const availW = Math.max(180, rect.width - padX * 2)
  let contentW = 0
  if (boxes.length > 0) {
    let minX = Infinity
    let maxX = -Infinity
    for (const b of boxes) {
      minX = Math.min(minX, b.x)
      maxX = Math.max(maxX, b.x + b.width)
    }
    contentW = Math.max(160, maxX - minX)
  }
  // In auto mode, keep single-task wrapped typography crisp (never micro-shrunk vertically)
  // while still honoring horizontal fit cleanly.
  const taskAutoMinScale =
    displayPrefs.wrapMode === 'viewport'
      ? Math.max(0.56, Math.min(0.86, contentW > 0 ? availW / contentW : 0.86))
      : Math.max(0.56, Math.min(0.78, contentW > 0 ? availW / contentW : 0.78))

  const res = computeFitViewport(boxes, rect.width, rect.height, {
    mode: fitMode,
    padX,
    padTop: 34,
    padBottom: 56,
    maxScale: 1.12,
    minScale: fitMode === 'fit' ? 0.38 : activeMode === 'topology' ? 0.52 : taskAutoMinScale
  })

  scale = res.scale
  tx = res.tx
  ty = res.ty
  hasManualTransform = false
  hasRenderedInitialFit = true
  applyTransform(Boolean(options?.animate))
}

function zoomAroundPoint(
  nextScale: number,
  clientX: number,
  clientY: number,
  animate = false
): void {
  const clamped = Math.max(0.38, Math.min(2.0, nextScale))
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

function panToKeepNodeVisible(node: { x: number; y: number; width: number; height: number }): void {
  const rect = viewportEl.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) return
  const drawerInset = inspectorEl.classList.contains('collapsed') ? 0 : INSPECTOR_WIDTH
  const visibleW = Math.max(240, rect.width - drawerInset)
  const screenLeft = tx + node.x * scale
  const screenRight = tx + (node.x + node.width) * scale
  const screenTop = ty + node.y * scale
  const screenBottom = ty + (node.y + node.height) * scale
  const pad = 64

  let nextTx = tx
  let nextTy = ty
  if (screenLeft < pad || screenRight > visibleW - pad) {
    nextTx = visibleW / 2 - (node.x + node.width / 2) * scale
  }
  if (screenTop < pad || screenBottom > rect.height - pad - 42) {
    nextTy = (rect.height - 42) / 2 - (node.y + node.height / 2) * scale
  }
  if (Math.abs(nextTx - tx) > 2 || Math.abs(nextTy - ty) > 2) {
    tx = nextTx
    ty = nextTy
    applyTransform(true)
  }
}

// ==================== Left Narrow Sidebar Rendering ====================

function filterTasksForBot(bot: BotSummary, q: string): BotTaskBrief[] {
  if (!q) return bot.items
  if (bot.name.toLowerCase().includes(q)) return bot.items
  return bot.items.filter((task) => {
    const hay = [
      task.title,
      task.number ? `#${task.number}` : '',
      task.currentStepLabel ?? '',
      task.searchText ?? ''
    ]
      .join(' ')
      .toLowerCase()
    return hay.includes(q)
  })
}

function renderSidebar(): void {
  if (!snapshot) return
  const q = searchQuery.trim().toLowerCase()

  const activeGroups: { bot: BotSummary; tasks: BotTaskBrief[] }[] = []
  const idleBots: BotSummary[] = []
  let shownTasks = 0

  for (const bot of snapshot.bots) {
    if (bot.items.length === 0) {
      if (!q || bot.name.toLowerCase().includes(q)) {
        idleBots.push(bot)
      }
      continue
    }
    const matched = filterTasksForBot(bot, q)
    if (matched.length > 0) {
      activeGroups.push({ bot, tasks: matched })
      shownTasks += matched.length
    }
  }

  const m = snapshot.metrics
  if (q) {
    sidebarStatsEl.textContent = `匹配 ${shownTasks} 任务 · ${activeGroups.length} Bot`
  } else {
    const activeLabel = m.activeBots > 0 ? `${m.activeBots} 活跃 Bot` : `${m.visibleActiveBots} 有任务 Bot`
    sidebarStatsEl.textContent = `${activeLabel} · ${m.visibleTasks} 任务`
  }

  if (activeGroups.length === 0) {
    sidebarListEl.innerHTML = `<div class="sb-empty">${
      q ? `未找到匹配「${escapeHtml(searchQuery.trim())}」的任务` : '当前时间范围内暂无任务'
    }</div>`
  } else {
    sidebarListEl.innerHTML = activeGroups
      .map(({ bot, tasks }) => {
        const rowsHtml = tasks
          .map((task) => {
            const isSelected = activeMode === 'task' && task.taskId === activeTaskId
            const numText = task.number ? `#${task.number}` : '会话'
            const relTime = formatRelativeTime(task.updatedAt, snapshot?.generatedAt)
            const pulseCls = task.status === 'working' ? 'pulse' : ''

            const miniPills: string[] = []
            if (task.dispatchCount > 0) {
              miniPills.push(`<span class="sb-mini-pill">${task.dispatchCount} Worker</span>`)
            }
            if (task.crossBotKinds.includes('handoff')) {
              miniPills.push(`<span class="sb-mini-pill kind-handoff">派发</span>`)
            }
            if (task.crossBotKinds.includes('sync_back')) {
              miniPills.push(`<span class="sb-mini-pill kind-sync">回传同步</span>`)
            }
            if (task.crossBotKinds.includes('question')) {
              miniPills.push(`<span class="sb-mini-pill kind-question">问询</span>`)
            }

            return `
              <button class="sb-task-item ${isSelected ? 'active' : ''}"
                      type="button"
                      data-select-task="${escapeHtml(task.taskId)}"
                      data-status="${escapeHtml(task.status)}">
                <div class="sb-task-top">
                  <span class="sb-task-top-left">
                    <span class="status-dot ${pulseCls}" data-status="${escapeHtml(task.status)}"></span>
                    <span class="sb-task-num">${escapeHtml(numText)}</span>
                    <span class="sb-task-status" data-status="${escapeHtml(task.status)}">${escapeHtml(statusLabel(task.status))}</span>
                  </span>
                  <span class="sb-task-time">${escapeHtml(relTime)}</span>
                </div>
                <div class="sb-task-title">${escapeHtml(task.title)}</div>
                ${miniPills.length > 0 ? `<div class="sb-task-meta">${miniPills.slice(0, 3).join('')}</div>` : ''}
              </button>
            `
          })
          .join('')

        return `
          <section class="sb-bot-group" data-sb-bot="${escapeHtml(bot.id)}">
            <div class="sb-bot-head">
              <button class="sb-bot-title-btn" type="button" data-focus-bot="${escapeHtml(bot.id)}" title="在全局 2D 拓扑中聚焦 ${escapeHtml(bot.name)}">
                <span class="status-dot ${bot.status === 'working' ? 'pulse' : ''}" data-status="${escapeHtml(bot.status)}"></span>
                <span class="sb-bot-name">${escapeHtml(bot.name)}</span>
              </button>
              <span class="sb-bot-count">${tasks.length}</span>
            </div>
            ${rowsHtml}
          </section>
        `
      })
      .join('')
  }

  // Folded Idle Bots Bar at sidebar bottom
  if (idleBots.length > 0) {
    idleBotsFooter.hidden = false
    idleBotsLabel.textContent = `空闲 Bot (${idleBots.length})`
    btnToggleIdle.setAttribute('aria-expanded', String(idleExpanded))
    idleBotsPills.hidden = !idleExpanded
    idleBotsPills.innerHTML = idleBots
      .map(
        (b) => `
          <button class="idle-bot-pill"
                  type="button"
                  data-idle-name="${escapeHtml(b.name)}"
                  title="查看 ${escapeHtml(b.name)} 的全部历史任务">
            <span class="status-dot" data-status="idle"></span>
            <span>${escapeHtml(b.name)}</span>
          </button>
        `
      )
      .join('')
  } else {
    idleBotsFooter.hidden = true
  }
}

// ==================== Legend Bar (Context-Aware with `?` Help Dots) ====================

function renderLegendBar(): void {
  if (activeMode === 'topology') {
    legendBarEl.innerHTML = `
      <span class="legend-item"><span class="status-dot" data-status="working"></span>运行中</span>
      <span class="legend-item"><span class="status-dot" data-status="needs_you"></span>待拍板${renderHelpDot('待拍板')}</span>
      <span class="legend-item"><span class="status-dot" data-status="waiting"></span>等待中${renderHelpDot('等待中')}</span>
      <span class="legend-item"><span class="status-dot" data-status="done"></span>已完成</span>
      <span class="legend-sep"></span>
      <span class="legend-item"><span class="edge-line handoff"></span>派发${renderHelpDot('派发')}</span>
      <span class="legend-item"><span class="edge-line sync"></span>回传同步${renderHelpDot('回传同步')}</span>
      <span class="legend-item"><span class="edge-line question"></span>问询${renderHelpDot('问询')}</span>
    `
    return
  }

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

// ==================== Lineage Highlighting (Task & Topology) ====================

function collectLineage(
  startId: string,
  edges: readonly { id: string; from: string; to: string }[]
): { nodeIds: Set<string>; edgeIds: Set<string> } {
  const nodeIds = new Set<string>([startId])
  const edgeIds = new Set<string>()

  const upQueue = [startId]
  const upVisited = new Set<string>([startId])
  while (upQueue.length > 0) {
    const curr = upQueue.shift()!
    for (const e of edges) {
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

  const downQueue = [startId]
  const downVisited = new Set<string>([startId])
  while (downQueue.length > 0) {
    const curr = downQueue.shift()!
    for (const e of edges) {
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

  return { nodeIds, edgeIds }
}

function updateFocusHighlight(): void {
  const tg = activeMode === 'task' ? getActiveTaskGraph() : null
  const rawFocusId = hoveredNodeId ?? selectedNodeId
  const focusId = activeMode === 'task' ? resolveLineageNodeId(tg, rawFocusId) : rawFocusId
  const selectedTopId = activeMode === 'task' ? resolveLineageNodeId(tg, selectedNodeId) : selectedNodeId
  const edges: readonly { id: string; from: string; to: string }[] =
    activeMode === 'topology'
      ? (currentTopology?.edges ?? [])
      : (tg?.edges ?? [])

  const lin = focusId ? collectLineage(focusId, edges) : null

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

  for (const g of edgesLayer.querySelectorAll<SVGGElement>('.edge-group')) {
    const id = g.dataset.edgeId ?? ''
    if (!lin) {
      g.classList.remove('dimmed', 'highlighted')
    } else if (lin.edgeIds.has(id)) {
      g.classList.remove('dimmed')
      g.classList.add('highlighted')
    } else {
      g.classList.add('dimmed')
      g.classList.remove('highlighted')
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

  if (activeMode === 'topology' && currentTopology) {
    const litBots = new Set<string>()
    if (lin) {
      for (const n of currentTopology.nodes) {
        if (lin.nodeIds.has(n.id)) litBots.add(n.botId)
      }
    }
    for (const lane of lanesLayer.querySelectorAll<HTMLElement>('.topo-lane')) {
      const botId = lane.dataset.laneBot ?? ''
      if (!lin) {
        lane.classList.remove('dimmed', 'highlighted')
      } else if (litBots.has(botId)) {
        lane.classList.remove('dimmed')
        lane.classList.add('highlighted')
      } else {
        lane.classList.add('dimmed')
        lane.classList.remove('highlighted')
      }
    }
  }
}

// ==================== SVG Helpers (Markers, Glow Filter, Interactive Edge Pills) ====================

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
    default:
      return isActiveFlow ? 'url(#arr-flow-active)' : 'url(#arr-flow)'
  }
}

// ==================== Single-Task 2D Graph Rendering ====================

function buildTaskEdgePath(
  edge: GraphEdge,
  from: GraphNode,
  to: GraphNode
): { d: string; labelX: number; labelY: number } {
  // 1. Multi-row spine wrap-around corridor (strictly clears all nodes & branches)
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

  // 2. Downward wake branch (clean L-shaped trunk below parent)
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

  // 3. Horizontal spine progression (flow or promoted sequential follow_up)
  const x1 = from.x + from.width
  const y1 = from.y + from.height / 2
  const x2 = to.x - 1
  const y2 = to.y + to.height / 2
  if (Math.abs(y2 - y1) <= 2) {
    const d = `M ${x1} ${y1} L ${x2} ${y2}`
    return { d, labelX: (x1 + x2 - 6) / 2, labelY: (y1 + y2) / 2 }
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

function computeActiveWorkingEdgeIds(tg: TaskGraph): Set<string> {
  const activeEdges = new Set<string>()
  const queue = tg.nodes
    .filter((n) => n.status === 'working' || (n.isCurrent && n.status === 'working'))
    .map((n) => n.id)
  const visited = new Set<string>(queue)

  while (queue.length > 0) {
    const curr = queue.shift()!
    for (const e of tg.edges) {
      if (e.to === curr) {
        activeEdges.add(e.id)
        if (!visited.has(e.from)) {
          visited.add(e.from)
          queue.push(e.from)
        }
      }
    }
  }
  return activeEdges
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

    if (displayPrefs.qaDisplay === 'expanded') {
      const qPreview = q.qaQuestionPreview ?? q.title
      const aPreview = q.qaAnswerPreview ?? (isPending ? '等待主人拍板...' : '已完成拍板')
      return `
        <button type="button"
                class="wc-qa-card ${isQaSel ? 'selected' : ''}"
                data-inner-node-id="${escapeHtml(q.id)}"
                data-qa-status="${escapeHtml(qaStatus)}">
          <div class="wc-qa-card-head">
            <span class="wc-qa-card-kind">${nodeIconSvg(q)}<span>问答拍板</span></span>
            <span class="wc-qa-card-meta">
              ${roundCount > 1 ? `<span class="qa-round-pill">×${roundCount} 轮</span>` : ''}
              <span class="qa-state-pill" data-qa-status="${escapeHtml(qaStatus)}">${isPending ? '待拍板' : '已拍板'}</span>
            </span>
          </div>
          <div class="wc-qa-card-rows">
            <div class="qa-row"><span class="qa-tag qa-tag-q">问</span><span class="qa-text">${escapeHtml(qPreview)}</span></div>
            <div class="qa-row ${isPending ? 'is-pending' : ''}"><span class="qa-tag qa-tag-a">答</span><span class="qa-text">${escapeHtml(aPreview)}</span></div>
          </div>
        </button>
      `
    }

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

function renderTaskCanvas(): void {
  const tg = getActiveTaskGraph()
  currentTopology = null
  lanesLayer.innerHTML = ''
  renderLegendBar()

  if (!tg) {
    edgesLayer.innerHTML = ''
    nodesLayer.innerHTML = ''
    edgeLabelsLayer.innerHTML = ''
    crumbBotEl.textContent = ''
    crumbNumEl.textContent = ''
    crumbTitleEl.textContent = '暂无任务'
    lifecycleStripEl.innerHTML = ''
    showCanvasEmpty()
    return
  }

  canvasEmptyEl.hidden = true

  // Topbar task breadcrumb
  crumbBotEl.textContent = tg.botName
  crumbNumEl.textContent = tg.itemNumber ? `#${tg.itemNumber}` : '会话'
  crumbTitleEl.textContent = tg.title

  // Compact Top Lifecycle Progress Strip with `?` dots on key stages
  lifecycleStripEl.innerHTML = tg.lifecycle
    .map((stage, idx) => {
      const glyph =
        stage.state === 'done'
          ? '✓'
          : stage.state === 'current' || stage.state === 'blocked'
            ? '●'
            : '○'
      const arrow = idx > 0 ? '<span class="lc-arrow">›</span>' : ''
      const helpDot =
        stage.termKey && (stage.state === 'current' || stage.state === 'blocked' || stage.id === 'lc:mr')
          ? renderHelpDot(stage.termKey)
          : ''
      return `${arrow}<span class="lc-pill" data-state="${escapeHtml(stage.state)}" ${
        stage.termKey ? `data-term="${escapeHtml(stage.termKey)}"` : ''
      }>${glyph} ${escapeHtml(stage.label)}${helpDot}</span>`
    })
    .join('')

  const { width, height } = tg.bounds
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

  const nodeMap = new Map(tg.nodes.map((n) => [n.id, n]))
  const activeFlowEdgeIds = computeActiveWorkingEdgeIds(tg)

  const sortedEdges = [...tg.edges].sort((a, b) => {
    const aDashed =
      a.kind === 'cross_bot_handoff' ||
      a.kind === 'cross_bot_sync' ||
      a.kind === 'cross_bot_question'
        ? 0
        : 1
    const bDashed =
      b.kind === 'cross_bot_handoff' ||
      b.kind === 'cross_bot_sync' ||
      b.kind === 'cross_bot_question'
        ? 0
        : 1
    if (aDashed !== bDashed) return aDashed - bDashed
    const aToY = nodeMap.get(a.to)?.y ?? 0
    const bToY = nodeMap.get(b.to)?.y ?? 0
    return bToY - aToY
  })

  const edgeLabelHtmlParts: string[] = []
  const edgeSvgParts = sortedEdges
    .map((edge) => {
      const from = nodeMap.get(edge.from)
      const to = nodeMap.get(edge.to)
      if (!from || !to) return ''
      const { d, labelX, labelY } = buildTaskEdgePath(edge, from, to)
      const isActiveFlow = activeFlowEdgeIds.has(edge.id)
      if (shouldShowEdgeLabel(edge, from)) {
        edgeLabelHtmlParts.push(
          renderHtmlEdgePill({
            edgeId: edge.id,
            label: edge.label!,
            kind: edge.kind,
            labelX,
            labelY
          })
        )
      }
      const signalColor = edgeColorVar(edge.kind)
      const signalDotSvg = isActiveFlow
        ? `
          <circle class="edge-signal-dot" r="3.2" fill="${signalColor}" filter="url(#glow-dot)">
            <animateMotion dur="2.1s" repeatCount="indefinite" path="${d}" />
          </circle>
        `
        : ''

      return `
        <g class="edge-group ${isActiveFlow ? 'is-active-flow' : ''}" data-edge-id="${escapeHtml(edge.id)}">
          <path class="edge-path kind-${edge.kind}" d="${d}" marker-end="${markerForKind(edge.kind, isActiveFlow)}"></path>
          <path class="edge-flow-dash kind-${edge.kind}" d="${d}"></path>
          ${signalDotSvg}
        </g>
      `
    })
    .join('')

  edgesLayer.innerHTML = sharedSvgDefs() + edgeSvgParts
  edgeLabelsLayer.innerHTML = edgeLabelHtmlParts.join('')

  // Render Clean Large-Type 2D Node Cards, Grouped Worker Containers & Compact QA Pills
  nodesLayer.innerHTML = tg.nodes
    .map((node) => {
      if (node.isWorkerContainer && node.containerItems && node.containerItems.length > 0) {
        return renderWorkerContainerNode(node)
      }

      if (node.kind === 'qa') {
        const qaStatus = node.qaStatus ?? (node.status === 'needs_you' ? 'pending' : 'answered')
        const isPending = qaStatus === 'pending'
        const roundCount = node.qaRounds?.length ?? node.eventCount ?? 1

        if (displayPrefs.qaDisplay === 'compact') {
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

        const durText = node.durationMs !== undefined ? formatDuration(node.durationMs) : ''
        const qPreview = node.qaQuestionPreview ?? node.title
        const aPreview =
          node.qaAnswerPreview ?? (isPending ? '等待你的决策回复...' : '已完成拍板')

        const classes = [
          'g-node',
          'kind-qa',
          'kind-qa-expanded',
          isPending ? 'is-current' : '',
          node.id === selectedNodeId ? 'selected' : ''
        ]
          .filter(Boolean)
          .join(' ')

        return `
          <div class="${classes}"
               data-node-id="${escapeHtml(node.id)}"
               data-status="${escapeHtml(node.status)}"
               data-qa-status="${escapeHtml(qaStatus)}"
               ${node.milestoneKind ? `data-milestone="${escapeHtml(node.milestoneKind)}"` : ''}
               style="left: ${node.x}px; top: ${node.y}px; width: ${node.width}px; height: ${node.height}px;">
            <div class="node-head qa-head">
              <span class="node-kind-row qa-kind-row">${nodeIconSvg(node)}<span>问答拍板</span>${renderHelpDot('问答拍板')}</span>
              <span class="qa-head-right">
                ${roundCount > 1 ? `<span class="qa-round-pill">×${roundCount} 轮</span>` : ''}
                <span class="qa-state-pill" data-qa-status="${escapeHtml(qaStatus)}">${isPending ? '待拍板' : '已拍板'}</span>
                ${durText ? `<span class="qa-dur">${escapeHtml(durText)}</span>` : ''}
              </span>
            </div>
            <div class="qa-preview-rows">
              <div class="qa-row qa-row-q">
                <span class="qa-tag qa-tag-q">问</span>
                <span class="qa-text">${escapeHtml(qPreview)}</span>
              </div>
              <div class="qa-row qa-row-a ${isPending ? 'is-pending' : ''}">
                <span class="qa-tag qa-tag-a">答</span>
                <span class="qa-text">${escapeHtml(aPreview)}</span>
              </div>
            </div>
          </div>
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
    })
    .join('')

  updateFocusHighlight()
  if (selectedNodeId) {
    renderInspector(selectedNodeId)
  }
}

// ==================== Global 2D Topology Rendering ====================

function buildTopologyCrossPath(
  edge: TopologyEdge,
  from: TopologyNode,
  to: TopologyNode,
  minRowTopY: number
): { d: string; labelX: number; labelY: number } {
  const offsetIdx = edge.parallelIndex - (edge.parallelTotal - 1) / 2
  const sameRow = edge.fromRow === edge.toRow
  const colDist = Math.abs(edge.toCol - edge.fromCol)

  // Adjacent columns in same row -> crisp S-curve cleanly across the inter-column corridor!
  if (sameRow && colDist === 1) {
    const goRight = edge.fromCol < edge.toCol
    const x1 = goRight ? from.x + from.width + 2 : from.x - 2
    const x2 = goRight ? to.x - 4 : to.x + to.width + 4
    const yShift = offsetIdx * 24
    const y1 = from.y + from.height / 2 + yShift * 0.55
    const y2 = to.y + to.height / 2 + yShift * 0.55
    const midX = (x1 + x2) / 2
    const midBow = offsetIdx * 26
    const c1x = x1 + (goRight ? 1 : -1) * Math.max(36, Math.abs(x2 - x1) * 0.42)
    const c2x = x2 - (goRight ? 1 : -1) * Math.max(36, Math.abs(x2 - x1) * 0.42)
    const c1y = y1 + midBow
    const c2y = y2 + midBow
    const d = `M ${x1} ${y1} C ${c1x} ${c1y}, ${c2x} ${c2y}, ${x2} ${y2}`
    // Cubic Bezier midpoint at t=0.5: (P0 + 3P1 + 3P2 + P3) / 8
    const labelY = (y1 + 3 * c1y + 3 * c2y + y2) / 8
    return { d, labelX: midX, labelY }
  }

  // Non-adjacent columns in same row -> route cleanly overhead in dedicated skyway!
  if (sameRow && colDist > 1) {
    const x1 = from.x + from.width / 2 + offsetIdx * 16
    const x2 = to.x + to.width / 2 + offsetIdx * 16
    const y1 = from.y
    const y2 = to.y
    const archY = Math.min(minRowTopY - 26, Math.min(y1, y2) - 44) - (colDist - 2) * 14 - Math.abs(offsetIdx) * 18
    const d = `M ${x1} ${y1} C ${x1} ${archY}, ${x2} ${archY}, ${x2} ${y2}`
    const labelX = (x1 + x2) / 2
    const labelY = (y1 + 3 * archY + 3 * archY + y2) / 8
    return { d, labelX, labelY }
  }

  // Cross-row edge -> smooth vertical channel curve
  const goDown = edge.fromRow < edge.toRow
  const x1 = from.x + from.width / 2 + offsetIdx * 18
  const x2 = to.x + to.width / 2 + offsetIdx * 18
  const y1 = goDown ? from.y + from.height : from.y
  const y2 = goDown ? to.y : to.y + to.height
  const midY = (y1 + y2) / 2 + offsetIdx * 16
  const d = `M ${x1} ${y1} C ${x1} ${midY}, ${x2} ${midY}, ${x2} ${y2}`
  return { d, labelX: (x1 + x2) / 2, labelY: midY }
}

function renderTopologyCanvas(): void {
  if (!snapshot) return
  renderLegendBar()

  const topo = layoutGlobalTopology(snapshot, searchQuery)
  currentTopology = topo

  topoStatsTextEl.textContent = `${topo.activeBotCount} 活跃 Bot · ${topo.visibleTaskCount} 任务 · ${topo.crossEdgeCount} 条跨 Bot 协作`

  if (topo.nodes.length === 0) {
    lanesLayer.innerHTML = ''
    edgesLayer.innerHTML = ''
    nodesLayer.innerHTML = ''
    edgeLabelsLayer.innerHTML = ''
    showCanvasEmpty()
    return
  }

  canvasEmptyEl.hidden = true

  const { width, height } = topo.bounds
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

  // Render subtle translucent Bot column lanes
  lanesLayer.innerHTML = topo.columns
    .map(
      (col) => `
        <div class="topo-lane"
             data-lane-bot="${escapeHtml(col.botId)}"
             style="left: ${col.x}px; top: ${col.y}px; width: ${col.width}px; height: ${col.height}px;"></div>
      `
    )
    .join('')

  const nodeMap = new Map(topo.nodes.map((n) => [n.id, n]))
  const minLaneTopByRow = new Map<number, number>()
  for (const n of topo.nodes) {
    const prev = minLaneTopByRow.get(n.row) ?? Infinity
    minLaneTopByRow.set(n.row, Math.min(prev, n.y - 10))
  }

  // Group `owns` connections cleanly as short vertical gap stems inside each Bot column
  const tasksByBot = new Map<string, TopologyNode[]>()
  for (const n of topo.nodes) {
    if (n.kind === 'task') {
      const arr = tasksByBot.get(n.botId) ?? []
      arr.push(n)
      tasksByBot.set(n.botId, arr)
    }
  }

  const ownsParts: string[] = []
  for (const [botId, tasks] of tasksByBot.entries()) {
    const botNode = nodeMap.get(`bot:${botId}`)
    if (!botNode) continue
    const stemX = botNode.x + 26
    let prevBottom = botNode.y + botNode.height
    for (const t of tasks) {
      const edgeId = `topo-owns:${botNode.id}->${t.id}`
      const d = `M ${stemX} ${prevBottom} L ${stemX} ${t.y}`
      ownsParts.push(`
        <g class="edge-group" data-edge-id="${escapeHtml(edgeId)}">
          <path class="edge-path kind-owns" d="${d}"></path>
        </g>
      `)
      prevBottom = t.y + t.height
    }
  }

  const topoEdgeLabelParts: string[] = []
  const crossParts = topo.edges
    .filter((e) => e.isCrossBot)
    .map((edge) => {
      const from = nodeMap.get(edge.from)
      const to = nodeMap.get(edge.to)
      if (!from || !to) return ''
      const rowTop = minLaneTopByRow.get(edge.fromRow) ?? 40
      const { d, labelX, labelY } = buildTopologyCrossPath(edge, from, to, rowTop)
      const isActiveFlow = from.status === 'working' || to.status === 'working'
      if (edge.label) {
        topoEdgeLabelParts.push(
          renderHtmlEdgePill({
            edgeId: edge.id,
            label: edge.label,
            kind: edge.kind,
            labelX,
            labelY
          })
        )
      }
      const signalColor = edgeColorVar(edge.kind)
      const signalDotSvg = isActiveFlow
        ? `
          <circle class="edge-signal-dot" r="3.2" fill="${signalColor}" filter="url(#glow-dot)">
            <animateMotion dur="2.3s" repeatCount="indefinite" path="${d}" />
          </circle>
        `
        : ''

      return `
        <g class="edge-group ${isActiveFlow ? 'is-active-flow' : ''}" data-edge-id="${escapeHtml(edge.id)}">
          <path class="edge-path kind-${edge.kind}" d="${d}" marker-end="${markerForKind(edge.kind, isActiveFlow)}"></path>
          <path class="edge-flow-dash kind-${edge.kind}" d="${d}"></path>
          ${signalDotSvg}
        </g>
      `
    })
    .join('')

  edgesLayer.innerHTML = sharedSvgDefs() + ownsParts.join('') + crossParts
  edgeLabelsLayer.innerHTML = topoEdgeLabelParts.join('')

  // Render Bot Hub Nodes & Compact Task Nodes
  nodesLayer.innerHTML = topo.nodes
    .map((node) => {
      const pulseCls = node.status === 'working' ? 'pulse' : ''
      const isSelected = node.id === selectedNodeId

      if (node.kind === 'bot') {
        const classes = [
          'g-node',
          'kind-topo-bot',
          node.status === 'working' ? 'is-current' : '',
          isSelected ? 'selected' : ''
        ]
          .filter(Boolean)
          .join(' ')

        return `
          <div class="${classes}"
               data-node-id="${escapeHtml(node.id)}"
               data-topo-kind="bot"
               data-bot-id="${escapeHtml(node.botId)}"
               data-status="${escapeHtml(node.status)}"
               style="left: ${node.x}px; top: ${node.y}px; width: ${node.width}px; height: ${node.height}px;">
            <div class="topo-bot-row">
              <span class="topo-bot-avatar" data-status="${escapeHtml(node.status)}">${escapeHtml(botInitials(node.botName))}</span>
              <div class="topo-bot-info">
                <div class="topo-bot-name-line">
                  <span class="topo-bot-name">${escapeHtml(node.botName)}</span>
                  <span class="status-dot ${pulseCls}" data-status="${escapeHtml(node.status)}"></span>
                </div>
                <div class="topo-bot-sub">${escapeHtml(node.subtitle ?? '')}</div>
              </div>
            </div>
          </div>
        `
      }

      // Compact Task Node (click drills straight into single-task 2D node graph!)
      const numText = node.itemNumber ? `#${node.itemNumber}` : '会话'
      const chipText =
        node.dispatchCount && node.dispatchCount > 0
          ? `${node.dispatchCount} Worker`
          : node.hasMrLink
            ? '含 MR 产出'
            : statusLabel(node.status)
      const classes = [
        'g-node',
        'kind-topo-task',
        node.status === 'working' ? 'is-current' : '',
        isSelected ? 'selected' : ''
      ]
        .filter(Boolean)
        .join(' ')

      return `
        <div class="${classes}"
             data-node-id="${escapeHtml(node.id)}"
             data-topo-kind="task"
             data-task-id="${escapeHtml(node.taskId ?? node.id)}"
             data-status="${escapeHtml(node.status)}"
             style="left: ${node.x}px; top: ${node.y}px; width: ${node.width}px; height: ${node.height}px;">
          <div class="node-head">
            <span class="node-kind-row">
              <span class="node-num">${escapeHtml(numText)}</span>
              <span>${escapeHtml(statusLabel(node.status))}</span>
            </span>
            <span class="status-dot ${pulseCls}" data-status="${escapeHtml(node.status)}"></span>
          </div>
          <div class="topo-task-title">${escapeHtml(node.title)}</div>
          <div class="node-foot">
            <span class="node-chip">${escapeHtml(chipText)}</span>
            <span class="topo-drill-cue">查看节点图 →</span>
          </div>
        </div>
      `
    })
    .join('')

  updateFocusHighlight()
  if (selectedNodeId && selectedNodeId.startsWith('bot:')) {
    renderBotInspector(selectedNodeId.slice(4))
  }
}

function showCanvasEmpty(): void {
  canvasEmptyEl.hidden = false
  const q = searchQuery.trim()
  canvasEmptyTitleEl.textContent = q ? `未找到匹配「${q}」的任务` : '当前时间范围内暂无任务'
  canvasEmptyDescEl.textContent = q
    ? '可清除搜索关键字，或切换时间范围查看历史任务图谱。'
    : '可切换至「近 7 天」或「全部历史」，查看完整 Bot 任务与协作图谱。'
  btnEmptyAction.hidden = activeRange === 'all' && !q
  btnEmptyAction.textContent = q ? '清除搜索' : '切换至全部历史'
}

function renderActiveCanvas(): void {
  syncModeButtons()
  renderSidebar()
  if (activeMode === 'topology') {
    renderTopologyCanvas()
  } else {
    renderTaskCanvas()
  }
}

// ==================== View Mode & Task Switching ====================

function enterTaskView(
  taskId: string,
  options?: { selectNodeId?: string; instantDrawer?: boolean; animateCamera?: boolean }
): void {
  if (!snapshot || !snapshot.taskGraphs[taskId]) return
  tooltip.hide(true)
  qaPopover.hide()
  activeMode = 'task'
  activeTaskId = taskId
  hoveredNodeId = null
  lastLayoutKey = ''

  if (options?.selectNodeId) {
    if (options.instantDrawer) {
      inspectorEl.style.transition = 'none'
      openInspector(options.selectNodeId)
      void inspectorEl.offsetWidth
      inspectorEl.style.transition = ''
    } else {
      openInspector(options.selectNodeId)
    }
  } else {
    closeInspector()
  }

  renderActiveCanvas()
  requestAnimationFrame(() => {
    fitActiveView('auto', { animate: options?.animateCamera ?? hasRenderedInitialFit })
  })
}

function switchCanvasMode(mode: CanvasViewMode, options?: { animateCamera?: boolean }): void {
  if (mode === activeMode && hasRenderedInitialFit) return
  tooltip.hide(true)
  qaPopover.hide()
  activeMode = mode
  hoveredNodeId = null
  closeInspector()

  if (mode === 'task' && snapshot && (!activeTaskId || !snapshot.taskGraphs[activeTaskId])) {
    activeTaskId = pickDefaultTaskId(snapshot)
  }

  renderActiveCanvas()
  requestAnimationFrame(() => {
    fitActiveView('auto', { animate: options?.animateCamera ?? hasRenderedInitialFit })
  })
}

// ==================== Right On-Demand Inspector Drawer ====================

function openInspector(nodeId: string): void {
  selectedNodeId = nodeId
  inspectorEl.classList.remove('collapsed')
  inspectorEl.setAttribute('aria-hidden', 'false')
  if (activeMode === 'topology' && nodeId.startsWith('bot:')) {
    renderBotInspector(nodeId.slice(4))
  } else {
    renderInspector(nodeId)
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
              .map(
                (t) => `
                  <button class="rel-chip" type="button" data-drill-task="${escapeHtml(t.taskId)}">
                    <span class="rel-main">
                      <span class="status-dot" data-status="${escapeHtml(t.status)}"></span>
                      <span class="rel-title">${escapeHtml(t.number ? `#${t.number} ${t.title}` : t.title)}</span>
                    </span>
                    <span class="rel-edge-tag">${escapeHtml(statusLabel(t.status))} →</span>
                  </button>
                `
              )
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
                const targetTask = c.primaryTaskId && snapshot?.taskGraphs[c.primaryTaskId] ? c.primaryTaskId : ''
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

function renderInspector(nodeId: string): void {
  const tg = getActiveTaskGraph()
  const baseTg = getBaseTaskGraph()
  if (!tg || !snapshot) return
  const resolved = findInspectableNode(tg, nodeId)
  if (!resolved) {
    closeInspector()
    return
  }
  const { node, container: parentContainer, stepIndex } = resolved

  // For inner steps/QAs inside a Worker Container, pull exact causal incoming/outgoing edges from baseTg
  const relGraph = parentContainer && baseTg ? baseTg : tg
  const nodeMap = new Map(relGraph.nodes.map((n) => [n.id, n]))
  const kindLabel = node.isWorkerContainer
    ? 'Worker 容器'
    : stepIndex !== undefined
      ? `Worker · 第 ${stepIndex} 轮`
      : nodeKindLabel(node.kind, node.milestoneKind, node.crossKind)
  const kindTerm = nodeToGlossaryTerm(node.kind, node.milestoneKind, node.crossKind)
  inspKindWrapEl.innerHTML = `<span class="insp-kind">${escapeHtml(kindLabel)}</span>${renderHelpDot(kindTerm)}`
  if (node.kind === 'qa') {
    const isPendingQa = (node.qaStatus ?? (node.status === 'needs_you' ? 'pending' : 'answered')) === 'pending'
    inspStatusEl.textContent = isPendingQa ? '待拍板' : '已拍板'
    inspStatusEl.dataset.status = isPendingQa ? 'needs_you' : 'done'
  } else {
    inspStatusEl.textContent = statusLabel(node.status)
    inspStatusEl.dataset.status = node.status
  }

  const incoming = relGraph.edges
    .filter((e) => e.to === node.id)
    .map((e) => ({ edge: e, peer: nodeMap.get(e.from) }))
    .filter((x): x is { edge: GraphEdge; peer: GraphNode } => Boolean(x.peer))

  const outgoing = relGraph.edges
    .filter((e) => e.from === node.id)
    .map((e) => ({ edge: e, peer: nodeMap.get(e.to) }))
    .filter((x): x is { edge: GraphEdge; peer: GraphNode } => Boolean(x.peer))

  const httpLinks = node.links.filter((l) => isHttpUrl(l.ref))

  const actionButtons: string[] = []
  if (parentContainer) {
    actionButtons.push(
      `<button class="action-btn" type="button" data-jump-node="${escapeHtml(parentContainer.id)}">← 返回 ${escapeHtml(parentContainer.title)}</button>`
    )
  }
  if (node.targetTaskId && snapshot.taskGraphs[node.targetTaskId]) {
    const peerLabel = node.targetTaskNumber
      ? `查看对方任务图谱 (#${node.targetTaskNumber})`
      : '查看对方任务图谱'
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
  const isPendingQa = (node.qaStatus ?? (node.status === 'needs_you' ? 'pending' : 'answered')) === 'pending'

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
                const dirTag =
                  cl.direction === 'incoming' ? `来自${relWord}` : `${relWord}给`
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

              const triggerReply =
                direction === 'incoming' && peer.kind === 'qa'
                  ? (node.triggeredByReplySummary ??
                    (peer.qaStatus === 'answered' ? peer.qaAnswerPreview : undefined))
                  : undefined

              const peerDotStatus = peer.kind === 'qa' ? 'needs_you' : peer.status

              return `
                <button class="rel-chip ${triggerReply ? 'has-qa-reply' : ''}" type="button" data-jump-node="${escapeHtml(peer.id)}">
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
    enterTaskView(targetTask, {
      selectNodeId:
        intent.focusNodeId && intent.focusNodeId !== targetTask
          ? intent.focusNodeId
          : undefined,
      animateCamera: true
    })
    return
  }
  if (intent.focusBotId) {
    switchCanvasMode('topology', { animateCamera: true })
    openInspector(`bot:${intent.focusBotId}`)
  }
}

async function fetchSnapshot(forceRefresh = false, autoFitIfInitial = false): Promise<void> {
  btnRefresh.classList.add('spinning')
  try {
    const next = await orca.plugin.request('graph.getSnapshot', {
      range: activeRange,
      forceRefresh
    })
    isSnapshotMode = false
    snapshot = next
    lastLayoutKey = ''

    const needPickDefault = !activeTaskId || !snapshot.taskGraphs[activeTaskId]
    if (needPickDefault) {
      activeTaskId = pickDefaultTaskId(snapshot)
      selectedNodeId = null
      closeInspector()
    }

    renderActiveCanvas()
    if (autoFitIfInitial || needPickDefault || !hasManualTransform) {
      requestAnimationFrame(() => {
        fitActiveView('auto', { animate: hasRenderedInitialFit })
      })
    }
  } catch (err) {
    sidebarStatsEl.textContent = '离线模式'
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
  if (typeof doc.sidebarCollapsed === 'boolean') {
    setSidebarCollapsed(doc.sidebarCollapsed, { instant: true })
  }

  if (doc.mode === 'snapshot' && doc.snapshot) {
    isSnapshotMode = true
    snapshot = doc.snapshot
    activeRange = doc.snapshot.range
    lastLayoutKey = ''
    currentDisplayTaskGraph = null
    displayPrefs = {
      workerGrouping: doc.workerGrouping ?? DEFAULT_DISPLAY_PREFS.workerGrouping,
      wrapMode: doc.wrapMode ?? DEFAULT_DISPLAY_PREFS.wrapMode,
      qaDisplay: doc.qaDisplay ?? DEFAULT_DISPLAY_PREFS.qaDisplay
    }
    syncDisplaySettingsUi()
    syncRangeButtons()
    setDisplayPopoverOpen(false)
    qaPopover.hide()

    const wantedTaskId =
      doc.activeTaskId ??
      (doc.focusNodeId ? findTaskIdForNode(snapshot, doc.focusNodeId) : null) ??
      pickDefaultTaskId(snapshot)

    if (doc.view === 'topology') {
      activeMode = 'topology'
      activeTaskId = wantedTaskId
      hoveredNodeId = null
      if (doc.selectedNodeId) {
        inspectorEl.style.transition = 'none'
        openInspector(doc.selectedNodeId)
        void inspectorEl.offsetWidth
        inspectorEl.style.transition = ''
      } else {
        closeInspector()
      }
      renderActiveCanvas()
    } else {
      activeMode = 'task'
      activeTaskId = wantedTaskId && snapshot.taskGraphs[wantedTaskId] ? wantedTaskId : pickDefaultTaskId(snapshot)
      hoveredNodeId = null
      renderActiveCanvas()
      if (doc.selectedNodeId) {
        inspectorEl.style.transition = 'none'
        openInspector(doc.selectedNodeId)
        void inspectorEl.offsetWidth
        inspectorEl.style.transition = ''
      } else {
        closeInspector()
      }
    }

    // Wait two frames so webview layout & fonts settle before tight-bounds layout + fit
    requestAnimationFrame(() => {
      if (activeMode === 'task' && ensureDisplayTaskGraph().changed) {
        renderTaskCanvas()
      }
      fitActiveView('auto', { animate: false })
      requestAnimationFrame(() => {
        if (activeMode === 'task' && ensureDisplayTaskGraph().changed) {
          renderTaskCanvas()
        }
        fitActiveView('auto', { animate: false })
        if (doc.showDisplaySettings && activeMode === 'task') {
          setDisplayPopoverOpen(true)
        }
        if (doc.previewQaNodeId && activeMode === 'task') {
          const tg = getActiveTaskGraph()
          const found = findInspectableNode(tg, doc.previewQaNodeId)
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
    if (doc.view === 'topology') {
      activeMode = 'topology'
    }
    await fetchSnapshot(false, true)
    try {
      const intent = await orca.plugin.request('graph.consumeFocusIntent')
      if (intent) {
        applyFocusIntent(intent)
      } else if (doc.activeTaskId && snapshot?.taskGraphs[doc.activeTaskId]) {
        enterTaskView(doc.activeTaskId, { selectNodeId: doc.selectedNodeId, animateCamera: false })
      }
    } catch {
      // ignore if worker unavailable
    }
  })()
}

// ==================== ResizeObserver for Viewport-Responsive Reflow & Accurate Fit ====================

if (typeof ResizeObserver !== 'undefined') {
  const viewportObserver = new ResizeObserver((entries) => {
    const entry = entries[0]
    if (!entry) return
    const w = Math.round(entry.contentRect.width)
    const h = Math.round(entry.contentRect.height)
    if (w < 120 || h < 120) return
    const changed = Math.abs(w - lastViewportW) > 6 || Math.abs(h - lastViewportH) > 6
    if (changed && activeMode === 'task') {
      if (resizeReflowTimer) clearTimeout(resizeReflowTimer)
      resizeReflowTimer = setTimeout(() => {
        resizeReflowTimer = undefined
        if (ensureDisplayTaskGraph().changed) {
          qaPopover.hide()
          renderTaskCanvas()
          if (!hasManualTransform) {
            fitActiveView('auto', { animate: hasRenderedInitialFit && !pendingAutoFit })
          }
        } else if (pendingAutoFit || !hasManualTransform) {
          fitActiveView('auto', { animate: hasRenderedInitialFit && !pendingAutoFit })
        }
      }, 90)
      return
    }
    if (pendingAutoFit || (!hasManualTransform && changed)) {
      fitActiveView('auto', { animate: hasRenderedInitialFit && !pendingAutoFit })
    } else if (tooltip.isPinned()) {
      tooltip.repositionPinned()
    }
  })
  viewportObserver.observe(viewportEl)
}

// ==================== Event Wiring ====================

// Topbar Sidebar Toggle (immediately reflows task canvas to leverage freed/narrowed width)
btnToggleSidebar.addEventListener('click', () => {
  setSidebarCollapsed(!sidebarCollapsed)
  if (sidebarFitTimer) {
    clearTimeout(sidebarFitTimer)
    sidebarFitTimer = undefined
  }
  if (activeMode === 'task' && ensureDisplayTaskGraph().changed) {
    qaPopover.hide()
    renderTaskCanvas()
  }
  if (!hasManualTransform) {
    requestAnimationFrame(() => fitActiveView('auto', { animate: true }))
    sidebarFitTimer = setTimeout(() => {
      sidebarFitTimer = undefined
      if (!hasManualTransform) {
        fitActiveView('auto', { animate: false })
      }
    }, 280)
  }
})

// Topbar Display Settings Popover (wrapMode + qaDisplay, live reflow + localStorage persistence)
btnDisplaySettings.addEventListener('click', (ev) => {
  ev.stopPropagation()
  setDisplayPopoverOpen(!displayPopoverOpen)
})

displaySettingsPopoverEl.addEventListener('click', (ev) => {
  ev.stopPropagation()
  const target = ev.target as HTMLElement
  const groupBtn = target.closest<HTMLButtonElement>('[data-worker-grouping]')
  if (groupBtn?.dataset.workerGrouping === 'grouped' || groupBtn?.dataset.workerGrouping === 'flat') {
    updateDisplayPrefs({ workerGrouping: groupBtn.dataset.workerGrouping })
    return
  }
  const wrapBtn = target.closest<HTMLButtonElement>('[data-wrap-mode]')
  if (
    wrapBtn?.dataset.wrapMode === 'none' ||
    wrapBtn?.dataset.wrapMode === 'decision' ||
    wrapBtn?.dataset.wrapMode === 'viewport'
  ) {
    updateDisplayPrefs({ wrapMode: wrapBtn.dataset.wrapMode })
    return
  }
  const qaBtn = target.closest<HTMLButtonElement>('[data-qa-display]')
  if (qaBtn?.dataset.qaDisplay === 'compact' || qaBtn?.dataset.qaDisplay === 'expanded') {
    updateDisplayPrefs({ qaDisplay: qaBtn.dataset.qaDisplay })
  }
})

btnResetDisplayPrefs.addEventListener('click', (ev) => {
  ev.stopPropagation()
  updateDisplayPrefs({ ...DEFAULT_DISPLAY_PREFS })
})

document.addEventListener('click', (ev) => {
  if (!displayPopoverOpen) return
  const target = ev.target as Node | null
  if (target && displaySettingsAnchorEl.contains(target)) return
  setDisplayPopoverOpen(false)
})

modeSwitchEl.addEventListener('click', (ev) => {
  const btn = (ev.target as HTMLElement).closest<HTMLButtonElement>('.mode-btn')
  const mode = btn?.dataset.mode as CanvasViewMode | undefined
  if (!mode) return
  switchCanvasMode(mode, { animateCamera: true })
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
  fitActiveView('reset100', { animate: true })
})

btnFitView.addEventListener('click', () => {
  fitActiveView('fit', { animate: true })
})

btnRefresh.addEventListener('click', () => {
  if (!isSnapshotMode) void fetchSnapshot(true, false)
})

// Left Sidebar: Time Range, Search, Task Select, Bot Focus, Idle Bots
rangeSegmentEl.addEventListener('click', (ev) => {
  const btn = (ev.target as HTMLElement).closest<HTMLButtonElement>('.range-btn')
  if (!btn?.dataset.range) return
  const nextRange = btn.dataset.range as TimeRange
  if (nextRange === activeRange) return
  activeRange = nextRange
  syncRangeButtons()
  if (!isSnapshotMode) {
    void fetchSnapshot(false, true)
  } else {
    renderActiveCanvas()
  }
})

searchInput.addEventListener('input', () => {
  searchQuery = searchInput.value
  btnClearSearch.hidden = searchQuery.length === 0
  renderSidebar()
  if (activeMode === 'topology') {
    renderTopologyCanvas()
    requestAnimationFrame(() => fitActiveView('auto', { animate: true }))
  }
})

searchInput.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape' && searchQuery.length > 0) {
    searchInput.value = ''
    searchQuery = ''
    btnClearSearch.hidden = true
    renderSidebar()
    if (activeMode === 'topology') {
      renderTopologyCanvas()
      requestAnimationFrame(() => fitActiveView('auto', { animate: true }))
    }
  }
})

btnClearSearch.addEventListener('click', () => {
  searchInput.value = ''
  searchQuery = ''
  btnClearSearch.hidden = true
  renderSidebar()
  if (activeMode === 'topology') {
    renderTopologyCanvas()
    requestAnimationFrame(() => fitActiveView('auto', { animate: true }))
  }
})

sidebarListEl.addEventListener('click', (ev) => {
  const target = ev.target as HTMLElement
  const taskBtn = target.closest<HTMLButtonElement>('[data-select-task]')
  if (taskBtn?.dataset.selectTask) {
    enterTaskView(taskBtn.dataset.selectTask, { animateCamera: true })
    return
  }

  const botBtn = target.closest<HTMLButtonElement>('[data-focus-bot]')
  if (botBtn?.dataset.focusBot) {
    const botId = botBtn.dataset.focusBot
    if (activeMode !== 'topology') {
      switchCanvasMode('topology', { animateCamera: true })
    }
    openInspector(`bot:${botId}`)
    const node = currentTopology?.nodes.find((n) => n.id === `bot:${botId}`)
    if (node) panToKeepNodeVisible(node)
  }
})

btnToggleIdle.addEventListener('click', () => {
  idleExpanded = !idleExpanded
  btnToggleIdle.setAttribute('aria-expanded', String(idleExpanded))
  idleBotsPills.hidden = !idleExpanded
})

idleBotsPills.addEventListener('click', (ev) => {
  const pill = (ev.target as HTMLElement).closest<HTMLButtonElement>('[data-idle-name]')
  if (!pill?.dataset.idleName) return
  searchInput.value = pill.dataset.idleName
  searchQuery = pill.dataset.idleName
  btnClearSearch.hidden = false
  if (activeRange !== 'all' && !isSnapshotMode) {
    activeRange = 'all'
    syncRangeButtons()
    void fetchSnapshot(false, true)
  } else {
    renderActiveCanvas()
  }
})

btnEmptyAction.addEventListener('click', () => {
  if (searchQuery.trim()) {
    searchInput.value = ''
    searchQuery = ''
    btnClearSearch.hidden = true
    renderActiveCanvas()
    requestAnimationFrame(() => fitActiveView('auto', { animate: true }))
    return
  }
  activeRange = 'all'
  syncRangeButtons()
  if (!isSnapshotMode) void fetchSnapshot(false, true)
})

// 2D Canvas Node Hover/Focus Lineage & Q&A Overview Popover + Click Interactions
function showQaOverviewForTarget(target: Element | null): void {
  if (activeMode !== 'task') {
    qaPopover.hide()
    return
  }
  const trigger = target?.closest?.('.qa-pill-trigger') as HTMLElement | null
  const qaNodeId = trigger?.dataset.qaNodeId
  if (!trigger || !qaNodeId) {
    qaPopover.hide()
    return
  }
  const found = findInspectableNode(getActiveTaskGraph(), qaNodeId)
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

  // 1. Click on an inner step or embedded Q&A inside a grouped Worker Container
  const innerEl = target?.closest?.('[data-inner-node-id]') as HTMLElement | null
  if (innerEl?.dataset.innerNodeId && activeMode === 'task') {
    ev.stopPropagation()
    if (displayPopoverOpen) setDisplayPopoverOpen(false)
    const innerId = innerEl.dataset.innerNodeId
    if (innerEl.classList.contains('qa-pill-trigger')) {
      qaPopover.suppressUntilLeave(innerId)
    } else {
      qaPopover.hide()
    }
    openInspector(innerId)
    return
  }

  // 2. Click on a top-level node card, Worker Container header, or standalone Q&A pill
  const card = target?.closest?.('.g-node') as HTMLElement | null
  if (!card?.dataset.nodeId) return
  ev.stopPropagation()

  if (displayPopoverOpen) {
    setDisplayPopoverOpen(false)
  }

  if (activeMode === 'topology') {
    if (card.dataset.topoKind === 'task' && card.dataset.taskId) {
      // Clicking any task node in Global 2D Topology dives straight into its 2D Task Node Graph!
      enterTaskView(card.dataset.taskId, { animateCamera: true })
      return
    }
    if (card.dataset.topoKind === 'bot') {
      openInspector(card.dataset.nodeId)
      return
    }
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
    (ev.target as Element | null)?.closest?.('.g-node, .legend-bar, .edge-label-pill, .help-dot, .empty-card')
  ) {
    return
  }
  isPanning = true
  panMoved = false
  qaPopover.hide()
  if (displayPopoverOpen) setDisplayPopoverOpen(false)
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
  fitActiveView('fit', { animate: true })
})

// Right Inspector Interactions
btnCloseInspector.addEventListener('click', closeInspector)

window.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape') {
    if (displayPopoverOpen) {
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

  // Drill into a peer or Bot task
  const drillBtn = target.closest<HTMLButtonElement>('[data-drill-task]')
  if (drillBtn?.dataset.drillTask) {
    enterTaskView(drillBtn.dataset.drillTask, { animateCamera: true })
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

  // Jump to related upstream / downstream node (or inner container step/QA) inside current 2D TaskGraph
  const jumpBtn = target.closest<HTMLButtonElement>('[data-jump-node]')
  if (jumpBtn?.dataset.jumpNode) {
    const nextId = jumpBtn.dataset.jumpNode
    openInspector(nextId)
    const tg = getActiveTaskGraph()
    const found = findInspectableNode(tg, nextId)
    const targetBox = found?.container ?? found?.node
    if (targetBox) panToKeepNodeVisible(targetBox)
  }
})

// Live updates from Worker & Native Orca Theme Sync
orca.plugin.on('graph.updated', (ev) => {
  if (isSnapshotMode) return
  if (!snapshot || ev.revision > snapshot.revision) {
    void fetchSnapshot(false, false)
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
    sidebarStatsEl.textContent = '启动失败'
    canvasEmptyEl.hidden = false
    canvasEmptyTitleEl.textContent = '编辑器启动失败'
    canvasEmptyDescEl.textContent = err instanceof Error ? err.message : String(err)
    btnEmptyAction.hidden = true
  }
}

void boot()
