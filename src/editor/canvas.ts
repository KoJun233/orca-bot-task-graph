import type {
  BotGraphDocument,
  FocusIntent,
  GraphEdge,
  GraphNode,
  GraphSnapshot,
  TimeRange
} from '../protocol.ts'
import {
  edgeKindLabel,
  escapeHtml,
  formatClockTime,
  formatDuration,
  formatRelativeTime,
  isHttpUrl,
  nodeKindLabel,
  statusLabel
} from '../shared/format.ts'
import { startDocumentSession } from './sync.ts'

// DOM References
const btnToggleNav = document.getElementById('btn-toggle-nav') as HTMLButtonElement
const livePillText = document.getElementById('live-pill-text') as HTMLElement
const rangeSegment = document.getElementById('range-segment') as HTMLElement
const searchInput = document.getElementById('search-input') as HTMLInputElement
const btnClearSearch = document.getElementById('btn-clear-search') as HTMLButtonElement
const btnCrossBot = document.getElementById('btn-cross-bot') as HTMLButtonElement
const crossBotCountEl = document.getElementById('cross-bot-count') as HTMLElement
const btnZoomOut = document.getElementById('btn-zoom-out') as HTMLButtonElement
const btnZoomIn = document.getElementById('btn-zoom-in') as HTMLButtonElement
const zoomLabelEl = document.getElementById('zoom-label') as HTMLElement
const btnFitView = document.getElementById('btn-fit-view') as HTMLButtonElement
const btnRefresh = document.getElementById('btn-refresh') as HTMLButtonElement

const navRail = document.getElementById('nav-rail') as HTMLElement
const btnOverviewAll = document.getElementById('btn-overview-all') as HTMLButtonElement
const navTotalBadge = document.getElementById('nav-total-badge') as HTMLElement
const nkWork = document.getElementById('nk-work') as HTMLElement
const nkNeeds = document.getElementById('nk-needs') as HTMLElement
const nkWait = document.getElementById('nk-wait') as HTMLElement
const nkDone = document.getElementById('nk-done') as HTMLElement
const navTree = document.getElementById('nav-tree') as HTMLElement

const viewportEl = document.getElementById('viewport') as HTMLElement
const stageEl = document.getElementById('stage') as HTMLElement
const bandsLayer = document.getElementById('bands-layer') as HTMLElement
const edgesLayer = document.getElementById('edges-layer') as unknown as SVGSVGElement
const nodesLayer = document.getElementById('nodes-layer') as HTMLElement
const focusBanner = document.getElementById('focus-banner') as HTMLElement
const focusBannerText = document.getElementById('focus-banner-text') as HTMLElement
const btnResetFocus = document.getElementById('btn-reset-focus') as HTMLButtonElement
const emptyStateEl = document.getElementById('empty-state') as HTMLElement
const btnEmptyShowAll = document.getElementById('btn-empty-show-all') as HTMLButtonElement

const inspectorEl = document.getElementById('inspector') as HTMLElement
const inspKindEl = document.getElementById('insp-kind') as HTMLElement
const inspStatusEl = document.getElementById('insp-status') as HTMLElement
const btnCloseInspector = document.getElementById('btn-close-inspector') as HTMLButtonElement
const inspectorBodyEl = document.getElementById('inspector-body') as HTMLElement

// Application State
let snapshot: GraphSnapshot | null = null
let activeRange: TimeRange = 'active_24h'
let searchQuery = ''
let showCrossBot = true
let focusedBotId: string | null = null
let focusedNodeId: string | null = null
let selectedNodeId: string | null = null
let hoveredNodeId: string | null = null
let isSnapshotMode = false

// Pan & Zoom State
let tx = 24
let ty = 24
let scale = 1
let isPanning = false
let panStartX = 0
let panStartY = 0
let panOriginTx = 0
let panOriginTy = 0

function applyTransform(): void {
  stageEl.style.transform = `translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, 0) scale(${scale.toFixed(4)})`
  zoomLabelEl.textContent = `${Math.round(scale * 100)}%`
}

function getNodeMap(snap: GraphSnapshot): Map<string, GraphNode> {
  return new Map(snap.nodes.map((n) => [n.id, n]))
}

function getVisibleEdges(snap: GraphSnapshot): GraphEdge[] {
  return showCrossBot ? snap.edges : snap.edges.filter((e) => !e.isCrossBot)
}

function collectLineage(
  startId: string,
  edges: readonly GraphEdge[]
): { nodeIds: Set<string>; edgeIds: Set<string> } {
  const nodeIds = new Set<string>([startId])
  const edgeIds = new Set<string>()

  // BFS upstream (ancestors)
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

  // BFS downstream (descendants + wake children + cross-bot targets)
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

function computeHighlightSets(): { activeNodes: Set<string> | null; activeEdges: Set<string> | null } {
  if (!snapshot) return { activeNodes: null, activeEdges: null }
  const edges = getVisibleEdges(snapshot)

  // Priority 1: Hover lineage focus
  if (hoveredNodeId) {
    const lin = collectLineage(hoveredNodeId, edges)
    return { activeNodes: lin.nodeIds, activeEdges: lin.edgeIds }
  }

  // Priority 2: Search query filter
  const q = searchQuery.trim().toLowerCase()
  if (q.length > 0) {
    const matched = snapshot.nodes.filter((n) => {
      const hay = [
        n.title,
        n.subtitle ?? '',
        n.badge ?? '',
        n.model ?? '',
        n.summary ?? '',
        n.itemNumber ? `#${n.itemNumber}` : ''
      ]
        .join(' ')
        .toLowerCase()
      return hay.includes(q)
    })
    const activeNodes = new Set<string>()
    const activeEdges = new Set<string>()
    for (const m of matched) {
      const lin = collectLineage(m.id, edges)
      for (const id of lin.nodeIds) activeNodes.add(id)
      for (const id of lin.edgeIds) activeEdges.add(id)
    }
    return { activeNodes, activeEdges }
  }

  // Priority 3: Focused Task subtree
  if (focusedNodeId) {
    const lin = collectLineage(focusedNodeId, edges)
    return { activeNodes: lin.nodeIds, activeEdges: lin.edgeIds }
  }

  // Priority 4: Focused Bot swimlane
  if (focusedBotId) {
    const activeNodes = new Set<string>()
    const activeEdges = new Set<string>()
    for (const n of snapshot.nodes) {
      if (n.botId === focusedBotId) activeNodes.add(n.id)
    }
    for (const e of edges) {
      if (activeNodes.has(e.from) || activeNodes.has(e.to)) {
        activeEdges.add(e.id)
        activeNodes.add(e.from)
        activeNodes.add(e.to)
      }
    }
    return { activeNodes, activeEdges }
  }

  return { activeNodes: null, activeEdges: null }
}

function updateFocusStyling(): void {
  const { activeNodes, activeEdges } = computeHighlightSets()

  for (const el of nodesLayer.querySelectorAll<HTMLElement>('.g-node')) {
    const id = el.dataset.nodeId ?? ''
    const isSel = id === selectedNodeId
    el.classList.toggle('selected', isSel)
    if (!activeNodes) {
      el.classList.remove('dimmed', 'highlighted')
    } else if (activeNodes.has(id)) {
      el.classList.remove('dimmed')
      el.classList.add('highlighted')
    } else {
      el.classList.add('dimmed')
      el.classList.remove('highlighted')
    }
  }

  for (const g of edgesLayer.querySelectorAll<SVGGElement>('.edge-group')) {
    const id = g.dataset.edgeId ?? ''
    if (!activeEdges) {
      g.classList.remove('dimmed', 'highlighted')
    } else if (activeEdges.has(id)) {
      g.classList.remove('dimmed')
      g.classList.add('highlighted')
    } else {
      g.classList.add('dimmed')
      g.classList.remove('highlighted')
    }
  }

  for (const band of bandsLayer.querySelectorAll<HTMLElement>('.bot-band')) {
    const bId = band.dataset.botId ?? ''
    if (focusedBotId && bId !== focusedBotId && !hoveredNodeId) {
      band.classList.add('dimmed')
    } else {
      band.classList.remove('dimmed')
    }
  }
}

function fitToNodes(
  targetIds?: Set<string>,
  options?: { minReadableScale?: number }
): void {
  if (!snapshot || snapshot.nodes.length === 0) return
  const rect = viewportEl.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) return

  const subset =
    targetIds && targetIds.size > 0
      ? snapshot.nodes.filter((n) => targetIds.has(n.id))
      : snapshot.nodes

  if (subset.length === 0) return

  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const n of subset) {
    minX = Math.min(minX, n.x)
    minY = Math.min(minY, n.y)
    maxX = Math.max(maxX, n.x + n.width)
    maxY = Math.max(maxY, n.y + n.height)
  }

  // Reserve room for left cross-bot bus gutter when showing full graph
  const leftMargin = !targetIds && snapshot.metrics.crossBotEdges > 0 ? 84 : 36
  const padX = 36
  const padY = 44
  const contentW = Math.max(120, maxX - (minX - leftMargin) + padX * 2)
  const contentH = Math.max(120, maxY - minY + padY * 2)
  const fitW = rect.width / contentW
  const fitH = rect.height / contentH
  const rawFit = Math.min(fitW, fitH)

  if (options?.minReadableScale && fitH < options.minReadableScale && fitW >= options.minReadableScale) {
    // Only avoid vertical over-shrinking on very tall graphs; never clip horizontal chains!
    scale = Math.min(1.0, Math.min(fitW, Math.max(options.minReadableScale, fitH)))
    tx = padX - (minX - leftMargin) * scale
    ty = 24 - minY * scale
    applyTransform()
    return
  }

  scale = Math.max(0.32, Math.min(1.04, rawFit))
  const centerX = (minX - leftMargin * 0.45 + maxX) / 2
  const centerY = (minY + maxY) / 2
  tx = rect.width / 2 - centerX * scale
  ty = rect.height / 2 - centerY * scale
  applyTransform()
}

function zoomAroundPoint(nextScale: number, clientX: number, clientY: number): void {
  const clamped = Math.max(0.28, Math.min(2.2, nextScale))
  const rect = viewportEl.getBoundingClientRect()
  const px = clientX - rect.left
  const py = clientY - rect.top
  const worldX = (px - tx) / scale
  const worldY = (py - ty) / scale
  scale = clamped
  tx = px - worldX * scale
  ty = py - worldY * scale
  applyTransform()
}

function buildEdgePath(
  edge: GraphEdge,
  from: GraphNode,
  to: GraphNode,
  crossIndex: number,
  nodeMap: Map<string, GraphNode>
): { d: string; labelX: number; labelY: number } {
  // Cross-bot curved dashed arc routed cleanly through the dedicated left bus gutter (zero card crossing!)
  if (edge.isCrossBot) {
    const fromBot = nodeMap.get(`bot:${from.botId}`) ?? from
    const toBot = nodeMap.get(`bot:${to.botId}`) ?? to
    const sameBand = from.botId === to.botId

    if (sameBand) {
      // Same-bot cross-session link: gentle top-side arch between item & bot
      const x1 = from.x + from.width * 0.25
      const y1 = from.y
      const x2 = to.x + to.width * 0.72
      const y2 = to.y
      const archY = Math.min(y1, y2) - 24
      const d = `M ${x1} ${y1} C ${x1} ${archY}, ${x2} ${archY}, ${x2} ${y2}`
      return { d, labelX: (x1 + x2) / 2, labelY: archY + 2 }
    }

    // Inter-bot bus arc in the reserved left gutter (x < 104)
    const x1 = fromBot.x
    const y1 = fromBot.y + fromBot.height * (0.35 + (crossIndex % 3) * 0.15)
    const x2 = toBot.x
    const y2 = toBot.y + toBot.height * (0.35 + ((crossIndex + 1) % 3) * 0.15)
    const laneX = Math.max(18, fromBot.x - 44 - (crossIndex % 3) * 26)
    const d = `M ${x1} ${y1} C ${laneX} ${y1}, ${laneX} ${y2}, ${x2} ${y2}`
    const midX = 0.125 * x1 + 0.75 * laneX + 0.125 * x2
    const midY = (y1 + y2) / 2
    return { d, labelX: midX, labelY: midY }
  }

  // Wake child branched strictly below parent -> crisp rounded orthogonal elbow
  if (
    (edge.kind === 'follow_up' ||
      edge.kind === 'retry' ||
      edge.kind === 'sub_worker' ||
      edge.kind === 'subagent') &&
    to.y >= from.y + from.height - 2
  ) {
    const x1 = from.x + 26
    const y1 = from.y + from.height
    const x2 = to.x
    const y2 = to.y + to.height / 2
    const r = Math.min(12, Math.max(4, (x2 - x1) / 2, (y2 - y1) / 2))
    const d = `M ${x1} ${y1} L ${x1} ${y2 - r} Q ${x1} ${y2}, ${x1 + r} ${y2} L ${x2} ${y2}`
    return { d, labelX: x1, labelY: y1 + Math.max(16, (y2 - y1) * 0.46) }
  }

  // Standard left-to-right horizontal Bezier curve
  const x1 = from.x + from.width
  const y1 = from.y + from.height / 2
  const x2 = to.x
  const y2 = to.y + to.height / 2
  const dx = Math.max(26, Math.abs(x2 - x1) * 0.48)
  const d = `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`
  return { d, labelX: (x1 + x2) / 2, labelY: (y1 + y2) / 2 - 11 }
}

function nodeIconSvg(node: GraphNode): string {
  if (node.kind === 'bot') {
    return `<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="10" rx="2"/><circle cx="12" cy="5" r="2"/><path d="M12 7v4M8 16h.01M16 16h.01"/></svg>`
  }
  if (node.kind === 'item') {
    return `<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2"/><rect x="9" y="3" width="6" height="4" rx="1"/></svg>`
  }
  if (node.kind === 'worker') {
    return `<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="4" width="16" height="16" rx="2"/><path d="M9 9h6v6H9z"/></svg>`
  }
  if (node.kind === 'subagent') {
    return `<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="M8.6 13.5 15.4 17.5M15.4 6.5 8.6 10.5"/></svg>`
  }
  if (node.milestoneKind === 'link') {
    return `<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>`
  }
  return `<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="m9 12 2 2 4-4"/></svg>`
}

function renderNavRail(): void {
  if (!snapshot) return
  const m = snapshot.metrics
  navTotalBadge.textContent = String(m.botCount)
  nkWork.textContent = String(m.working)
  nkNeeds.textContent = String(m.needsYou)
  nkWait.textContent = String(m.waiting)
  nkDone.textContent = String(m.done24h)

  btnOverviewAll.classList.toggle('active', !focusedBotId && !focusedNodeId)

  navTree.innerHTML = snapshot.bots
    .map((bot) => {
      const botActive = focusedBotId === bot.id && !focusedNodeId
      const badges: string[] = []
      if (bot.workingCount > 0) badges.push(`${bot.workingCount}运行`)
      if (bot.needsYouCount > 0) badges.push(`${bot.needsYouCount}拍板`)
      if (bot.waitingCount > 0) badges.push(`${bot.waitingCount}等`)
      const tasksHtml =
        bot.items.length > 0
          ? `<div class="nav-task-list">
              ${bot.items
                .map((task) => {
                  const isTaskActive = focusedNodeId === task.nodeId
                  const numPrefix = task.number ? `#${task.number} ` : ''
                  return `
                    <button class="nav-task-btn ${isTaskActive ? 'active' : ''}" type="button" data-task-node="${escapeHtml(task.nodeId)}" data-bot-id="${escapeHtml(bot.id)}">
                      <span class="status-dot" data-status="${escapeHtml(task.status)}"></span>
                      <span class="nav-task-body">
                        <div class="nav-task-title">${escapeHtml(numPrefix + task.title)}</div>
                        <div class="nav-task-meta">
                          <span>${escapeHtml(task.currentStepLabel ?? statusLabel(task.status))}</span>
                          ${task.dispatchCount > 0 ? `<span>· ${task.dispatchCount}W</span>` : ''}
                        </div>
                      </span>
                    </button>
                  `
                })
                .join('')}
            </div>`
          : ''

      return `
        <div class="nav-bot-group">
          <button class="nav-bot-head ${botActive ? 'active' : ''}" type="button" data-bot-focus="${escapeHtml(bot.id)}">
            <span class="nav-bot-name">
              <span class="status-dot" data-status="${escapeHtml(bot.status)}"></span>
              <span>${escapeHtml(bot.name)}</span>
            </span>
            <span class="nav-bot-counts">${escapeHtml(badges.join(' ') || String(bot.totalVisibleItems))}</span>
          </button>
          ${tasksHtml}
        </div>
      `
    })
    .join('')
}

function renderGraph(): void {
  if (!snapshot) return

  const { width, height } = snapshot.bounds
  stageEl.style.width = `${width}px`
  stageEl.style.height = `${height}px`
  bandsLayer.style.width = `${width}px`
  bandsLayer.style.height = `${height}px`
  nodesLayer.style.width = `${width}px`
  nodesLayer.style.height = `${height}px`
  edgesLayer.setAttribute('width', String(width))
  edgesLayer.setAttribute('height', String(height))
  edgesLayer.setAttribute('viewBox', `0 0 ${width} ${height}`)

  const m = snapshot.metrics
  livePillText.textContent = `${isSnapshotMode ? '快照' : '实时'} · ${m.botCount} Bot / ${m.totalNodes} 节点`
  crossBotCountEl.textContent = String(m.crossBotEdges)
  btnCrossBot.classList.toggle('active', showCrossBot)

  emptyStateEl.hidden = snapshot.nodes.length > 0

  // Update focus banner
  if (focusedNodeId) {
    const n = snapshot.nodes.find((x) => x.id === focusedNodeId)
    focusBanner.hidden = false
    focusBannerText.textContent = `聚焦任务：${n ? (n.itemNumber ? `#${n.itemNumber} ${n.title}` : n.title) : focusedNodeId}`
  } else if (focusedBotId) {
    const b = snapshot.bots.find((x) => x.id === focusedBotId)
    focusBanner.hidden = false
    focusBannerText.textContent = `聚焦 Bot：${b?.name ?? focusedBotId}`
  } else {
    focusBanner.hidden = true
  }

  // 1. Render Bot Swimlane Bands (leaving x=0..96 open for clean cross-bot bus arcs)
  bandsLayer.innerHTML = snapshot.bandHeaders
    .map(
      (band) => `
        <div class="bot-band" data-bot-id="${escapeHtml(band.botId)}" data-status="${escapeHtml(band.status)}"
             style="left: 96px; top: ${band.y}px; width: ${width - 116}px; height: ${band.height}px;">
          <span class="bot-band-label">
            <span class="status-dot" data-status="${escapeHtml(band.status)}"></span>
            <span>${escapeHtml(band.botName)}</span>
          </span>
        </div>
      `
    )
    .join('')

  // 2. Render SVG Edges with typed arrow markers
  const nodeMap = getNodeMap(snapshot)
  const visibleEdges = getVisibleEdges(snapshot)
  let crossIdx = 0

  const defs = `
    <defs>
      <marker id="arr-flow" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
        <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="var(--edge-flow)"></path>
      </marker>
      <marker id="arr-owns" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="5.5" markerHeight="5.5" orient="auto-start-reverse">
        <path d="M 1 2 L 8.5 5 L 1 8 z" fill="var(--edge-owns)"></path>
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
      <marker id="arr-question" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
        <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="var(--edge-question)"></path>
      </marker>
    </defs>
  `

  const markerFor = (kind: GraphEdge['kind']): string => {
    switch (kind) {
      case 'owns':
        return 'url(#arr-owns)'
      case 'follow_up':
      case 'retry':
        return 'url(#arr-followup)'
      case 'sub_worker':
        return 'url(#arr-subworker)'
      case 'subagent':
        return 'url(#arr-subagent)'
      case 'cross_bot_handoff':
        return 'url(#arr-handoff)'
      case 'cross_bot_question':
        return 'url(#arr-question)'
      default:
        return 'url(#arr-flow)'
    }
  }

  const edgeSvgParts = visibleEdges
    .map((edge) => {
      const from = nodeMap.get(edge.from)
      const to = nodeMap.get(edge.to)
      if (!from || !to) return ''
      const idx = edge.isCrossBot ? crossIdx++ : 0
      const { d, labelX, labelY } = buildEdgePath(edge, from, to, idx, nodeMap)

      let pillSvg = ''
      if (edge.label) {
        const textW = Math.max(40, edge.label.length * 10.5 + 14)
        pillSvg = `
          <g transform="translate(${labelX.toFixed(1)}, ${labelY.toFixed(1)})">
            <rect class="edge-pill-bg kind-${edge.kind}" x="${(-textW / 2).toFixed(1)}" y="-9" width="${textW.toFixed(1)}" height="18" rx="9"></rect>
            <text class="edge-pill-text" x="0" y="0.5">${escapeHtml(edge.label)}</text>
          </g>
        `
      }

      return `
        <g class="edge-group" data-edge-id="${escapeHtml(edge.id)}">
          <path class="edge-path kind-${edge.kind}" d="${d}" marker-end="${markerFor(edge.kind)}"></path>
          ${pillSvg}
        </g>
      `
    })
    .join('')

  edgesLayer.innerHTML = defs + edgeSvgParts

  // 3. Render HTML Node Cards
  nodesLayer.innerHTML = snapshot.nodes
    .map((node) => {
      const showCurrentTag = node.isCurrent && node.kind !== 'bot'
      const currentTag = showCurrentTag
        ? `<span class="current-tag">${
            node.status === 'needs_you' ? '待拍板' : node.status === 'waiting' ? '等待中' : '当前'
          }</span>`
        : ''
      const durText = node.durationMs ? formatDuration(node.durationMs) : ''
      const kindBadge =
        node.kind === 'item' && node.itemNumber
          ? `<span class="node-num">#${node.itemNumber}</span><span>任务</span>`
          : `<span>${escapeHtml(node.badge ?? nodeKindLabel(node.kind, node.milestoneKind))}</span>`
      const footSub = node.subtitle ?? (node.updatedAt ? formatRelativeTime(node.updatedAt, snapshot?.generatedAt) : '')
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
             style="left: ${node.x}px; top: ${node.y}px; width: ${node.width}px; height: ${node.height}px;"
             title="${escapeHtml(node.title)}">
          ${currentTag}
          <div class="node-head">
            <span class="node-kind-row">${nodeIconSvg(node)}${kindBadge}</span>
            <span class="node-status-tag" data-status="${escapeHtml(node.status)}">${escapeHtml(statusLabel(node.status))}</span>
          </div>
          <div class="node-title">${escapeHtml(node.title)}</div>
          <div class="node-foot">
            <span class="node-sub">${escapeHtml(footSub)}</span>
            ${durText ? `<span class="node-dur">${escapeHtml(durText)}</span>` : ''}
          </div>
        </div>
      `
    })
    .join('')

  renderNavRail()
  updateFocusStyling()
  if (selectedNodeId) {
    renderInspector(selectedNodeId)
  }
}

function openInspector(nodeId: string): void {
  selectedNodeId = nodeId
  inspectorEl.classList.remove('collapsed')
  inspectorEl.setAttribute('aria-hidden', 'false')
  renderInspector(nodeId)
  updateFocusStyling()
}

function closeInspector(): void {
  selectedNodeId = null
  inspectorEl.classList.add('collapsed')
  inspectorEl.setAttribute('aria-hidden', 'true')
  updateFocusStyling()
}

function renderInspector(nodeId: string): void {
  if (!snapshot) return
  const node = snapshot.nodes.find((n) => n.id === nodeId)
  if (!node) {
    closeInspector()
    return
  }

  const nodeMap = getNodeMap(snapshot)
  inspKindEl.textContent = nodeKindLabel(node.kind, node.milestoneKind)
  inspStatusEl.textContent = statusLabel(node.status)
  inspStatusEl.dataset.status = node.status

  const incoming = snapshot.edges
    .filter((e) => e.to === node.id)
    .map((e) => ({ edge: e, peer: nodeMap.get(e.from) }))
    .filter((x): x is { edge: GraphEdge; peer: GraphNode } => Boolean(x.peer))

  const outgoing = snapshot.edges
    .filter((e) => e.from === node.id)
    .map((e) => ({ edge: e, peer: nodeMap.get(e.to) }))
    .filter((x): x is { edge: GraphEdge; peer: GraphNode } => Boolean(x.peer))

  const httpLinks = node.links.filter((l) => isHttpUrl(l.ref))

  const actionButtons: string[] = []
  if (node.workspaceId) {
    actionButtons.push(
      `<button class="action-btn primary" type="button" data-nav="workspace" data-workspace-id="${escapeHtml(node.workspaceId)}">跳转到工作区</button>`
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

  const metaItems: { label: string; val: string }[] = [
    { label: '当前状态', val: statusLabel(node.status) },
    { label: '最近活跃', val: formatClockTime(node.updatedAt ?? node.startedAt) }
  ]
  if (node.durationMs !== undefined) {
    metaItems.push({ label: '执行耗时', val: formatDuration(node.durationMs) })
  }
  if (node.model || node.agent) {
    metaItems.push({ label: '模型 / Agent', val: node.model ?? node.agent ?? '—' })
  }
  if (node.itemNumber) {
    metaItems.push({ label: '任务单号', val: `#${node.itemNumber}` })
  }
  if (node.dispatchId) {
    metaItems.push({ label: 'Dispatch ID', val: node.dispatchId })
  }

  const relSection = (heading: string, rows: { edge: GraphEdge; peer: GraphNode }[]) => {
    if (rows.length === 0) return ''
    return `
      <div class="insp-section">
        <h4>${escapeHtml(heading)} (${rows.length})</h4>
        <div class="rel-list">
          ${rows
            .map(
              ({ edge, peer }) => `
                <button class="rel-chip" type="button" data-jump-node="${escapeHtml(peer.id)}">
                  <span class="rel-main">
                    <span class="status-dot" data-status="${escapeHtml(peer.status)}"></span>
                    <span class="rel-title">${escapeHtml(peer.itemNumber ? `#${peer.itemNumber} ${peer.title}` : peer.title)}</span>
                  </span>
                  <span class="rel-edge-tag">${escapeHtml(edge.label ?? edgeKindLabel(edge.kind))}</span>
                </button>
              `
            )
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

  inspectorBodyEl.innerHTML = `
    <h3 class="insp-title">${escapeHtml(node.itemNumber ? `#${node.itemNumber} ${node.title}` : node.title)}</h3>
    ${actionButtons.length > 0 ? `<div class="insp-actions">${actionButtons.join('')}</div>` : ''}
    <div id="insp-feedback" class="insp-feedback" hidden></div>

    <div class="meta-grid">
      ${metaItems
        .map(
          (m) => `
            <div class="meta-cell">
              <span class="meta-label">${escapeHtml(m.label)}</span>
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
      node.summary
        ? `<div class="insp-section"><h4>进展摘要 / 上下文</h4><div class="insp-box">${escapeHtml(node.summary)}</div></div>`
        : ''
    }

    ${relSection('唤醒来源 / 上游节点', incoming)}
    ${relSection('唤醒的子节点 / 下游流转', outgoing)}
    ${timelineHtml}
  `
}

function applyFocusIntent(intent: FocusIntent | null, autoFit = true): void {
  if (!intent) return
  if (intent.range && intent.range !== activeRange && !isSnapshotMode) {
    activeRange = intent.range
    syncRangeButtons()
  }
  focusedBotId = intent.focusBotId ?? null
  focusedNodeId = intent.focusNodeId ?? null
  if (intent.focusNodeId) {
    openInspector(intent.focusNodeId)
  }
  renderNavRail()
  updateFocusStyling()
  if (autoFit) {
    const { activeNodes } = computeHighlightSets()
    fitToNodes(activeNodes ?? undefined)
  }
}

function syncRangeButtons(): void {
  for (const btn of rangeSegment.querySelectorAll<HTMLButtonElement>('.seg-btn')) {
    btn.classList.toggle('active', btn.dataset.range === activeRange)
  }
}

async function fetchSnapshot(forceRefresh = false, autoFit = false): Promise<void> {
  btnRefresh.classList.add('spinning')
  try {
    const next = await orca.plugin.request('graph.getSnapshot', {
      range: activeRange,
      forceRefresh
    })
    isSnapshotMode = false
    snapshot = next
    renderGraph()
    if (autoFit) {
      const { activeNodes } = computeHighlightSets()
      fitToNodes(activeNodes ?? undefined, { minReadableScale: 0.74 })
    }
  } catch (err) {
    livePillText.textContent = '离线模式'
    if (!snapshot) {
      emptyStateEl.hidden = false
      const msg = err instanceof Error ? err.message : String(err)
      const p = emptyStateEl.querySelector('p')
      if (p) p.textContent = `无法从插件 Worker 获取实时数据：${msg}`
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
  if (doc.focusBotId) focusedBotId = doc.focusBotId
  if (doc.focusNodeId) focusedNodeId = doc.focusNodeId

  if (doc.mode === 'snapshot' && doc.snapshot) {
    isSnapshotMode = true
    snapshot = doc.snapshot
    activeRange = doc.snapshot.range
    syncRangeButtons()
    if (doc.selectedNodeId) {
      // Snap inspector open immediately on initial load so viewport width is exact for fitToNodes
      inspectorEl.style.transition = 'none'
      openInspector(doc.selectedNodeId)
      void inspectorEl.offsetWidth
      inspectorEl.style.transition = ''
    }
    renderGraph()
    requestAnimationFrame(() => {
      const { activeNodes } = computeHighlightSets()
      fitToNodes(activeNodes ?? undefined, { minReadableScale: 0.72 })
    })
    return
  }

  void (async () => {
    await fetchSnapshot(false, true)
    try {
      const intent = await orca.plugin.request('graph.consumeFocusIntent')
      if (intent) {
        applyFocusIntent(intent, true)
      } else if (doc.selectedNodeId) {
        openInspector(doc.selectedNodeId)
      }
    } catch {
      // ignore if worker unavailable
    }
  })()
}

// ==================== Event Wiring ====================

btnToggleNav.addEventListener('click', () => {
  navRail.classList.toggle('collapsed')
})

rangeSegment.addEventListener('click', (ev) => {
  const btn = (ev.target as HTMLElement).closest<HTMLButtonElement>('.seg-btn')
  if (!btn || !btn.dataset.range) return
  const nextRange = btn.dataset.range as TimeRange
  if (nextRange === activeRange) return
  activeRange = nextRange
  syncRangeButtons()
  void fetchSnapshot(false, true)
})

searchInput.addEventListener('input', () => {
  searchQuery = searchInput.value
  btnClearSearch.hidden = searchQuery.length === 0
  updateFocusStyling()
})

searchInput.addEventListener('keydown', (ev) => {
  if (ev.key === 'Enter' && searchQuery.trim()) {
    const { activeNodes } = computeHighlightSets()
    if (activeNodes && activeNodes.size > 0) {
      fitToNodes(activeNodes)
    }
  } else if (ev.key === 'Escape') {
    searchInput.value = ''
    searchQuery = ''
    btnClearSearch.hidden = true
    updateFocusStyling()
  }
})

btnClearSearch.addEventListener('click', () => {
  searchInput.value = ''
  searchQuery = ''
  btnClearSearch.hidden = true
  updateFocusStyling()
})

btnCrossBot.addEventListener('click', () => {
  showCrossBot = !showCrossBot
  renderGraph()
})

btnZoomOut.addEventListener('click', () => {
  const rect = viewportEl.getBoundingClientRect()
  zoomAroundPoint(scale / 1.2, rect.left + rect.width / 2, rect.top + rect.height / 2)
})

btnZoomIn.addEventListener('click', () => {
  const rect = viewportEl.getBoundingClientRect()
  zoomAroundPoint(scale * 1.2, rect.left + rect.width / 2, rect.top + rect.height / 2)
})

btnFitView.addEventListener('click', () => {
  const { activeNodes } = computeHighlightSets()
  fitToNodes(activeNodes ?? undefined)
})

btnRefresh.addEventListener('click', () => {
  void fetchSnapshot(true, false)
})

btnOverviewAll.addEventListener('click', () => {
  focusedBotId = null
  focusedNodeId = null
  renderNavRail()
  renderGraph()
  fitToNodes()
})

btnResetFocus.addEventListener('click', () => {
  focusedBotId = null
  focusedNodeId = null
  renderNavRail()
  renderGraph()
  fitToNodes()
})

btnEmptyShowAll.addEventListener('click', () => {
  searchInput.value = ''
  searchQuery = ''
  btnClearSearch.hidden = true
  activeRange = 'all'
  syncRangeButtons()
  void fetchSnapshot(false, true)
})

navTree.addEventListener('click', (ev) => {
  const taskBtn = (ev.target as HTMLElement).closest<HTMLButtonElement>('.nav-task-btn')
  if (taskBtn && taskBtn.dataset.taskNode) {
    focusedBotId = taskBtn.dataset.botId ?? null
    focusedNodeId = taskBtn.dataset.taskNode
    openInspector(focusedNodeId)
    renderNavRail()
    renderGraph()
    const { activeNodes } = computeHighlightSets()
    fitToNodes(activeNodes ?? undefined)
    return
  }
  const botBtn = (ev.target as HTMLElement).closest<HTMLButtonElement>('.nav-bot-head')
  if (botBtn && botBtn.dataset.botFocus) {
    focusedBotId = botBtn.dataset.botFocus
    focusedNodeId = null
    renderNavRail()
    renderGraph()
    const { activeNodes } = computeHighlightSets()
    fitToNodes(activeNodes ?? undefined)
  }
})

// Node hover lineage highlight & click inspector
nodesLayer.addEventListener('mouseover', (ev) => {
  const card = (ev.target as HTMLElement).closest<HTMLElement>('.g-node')
  const nextId = card?.dataset.nodeId ?? null
  if (nextId !== hoveredNodeId) {
    hoveredNodeId = nextId
    updateFocusStyling()
  }
})

nodesLayer.addEventListener('mouseleave', () => {
  if (hoveredNodeId !== null) {
    hoveredNodeId = null
    updateFocusStyling()
  }
})

nodesLayer.addEventListener('click', (ev) => {
  const card = (ev.target as HTMLElement).closest<HTMLElement>('.g-node')
  if (!card?.dataset.nodeId) return
  ev.stopPropagation()
  openInspector(card.dataset.nodeId)
})

// Viewport pan & zoom
viewportEl.addEventListener('pointerdown', (ev) => {
  if (ev.button !== 0) return
  if ((ev.target as HTMLElement).closest('.g-node, .focus-banner, .legend-bar, .canvas-empty')) {
    return
  }
  isPanning = true
  panStartX = ev.clientX
  panStartY = ev.clientY
  panOriginTx = tx
  panOriginTy = ty
  viewportEl.classList.add('panning')
  viewportEl.setPointerCapture(ev.pointerId)
})

viewportEl.addEventListener('pointermove', (ev) => {
  if (!isPanning) return
  tx = panOriginTx + (ev.clientX - panStartX)
  ty = panOriginTy + (ev.clientY - panStartY)
  applyTransform()
})

const endPan = () => {
  if (!isPanning) return
  isPanning = false
  viewportEl.classList.remove('panning')
}

viewportEl.addEventListener('pointerup', endPan)
viewportEl.addEventListener('pointercancel', endPan)

viewportEl.addEventListener(
  'wheel',
  (ev) => {
    ev.preventDefault()
    const factor = ev.deltaY < 0 ? 1.09 : 1 / 1.09
    zoomAroundPoint(scale * factor, ev.clientX, ev.clientY)
  },
  { passive: false }
)

viewportEl.addEventListener('dblclick', (ev) => {
  if ((ev.target as HTMLElement).closest('.g-node')) return
  const { activeNodes } = computeHighlightSets()
  fitToNodes(activeNodes ?? undefined)
})

// Right Inspector Interactions
btnCloseInspector.addEventListener('click', closeInspector)

window.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape' && selectedNodeId) {
    closeInspector()
  }
})

inspectorBodyEl.addEventListener('click', async (ev) => {
  const target = ev.target as HTMLElement

  // External URL button: MUST run directly inside user click handler for Orca gesture check
  const extBtn = target.closest<HTMLButtonElement>('[data-external-url]')
  if (extBtn && extBtn.dataset.externalUrl) {
    const url = extBtn.dataset.externalUrl
    const fb = document.getElementById('insp-feedback')
    if (orca.shell?.openExternal) {
      const res = await orca.shell.openExternal(url)
      if (fb && !res.opened) {
        fb.hidden = false
        fb.textContent = res.reason === 'cancelled' ? '已取消打开外部链接' : '当前环境不支持打开外部浏览器'
      }
    } else if (fb) {
      fb.hidden = false
      fb.textContent = '仅桌面端支持打开外部浏览器'
    }
    return
  }

  // Workspace / terminal navigation button
  const navBtn = target.closest<HTMLButtonElement>('[data-nav]')
  if (navBtn && navBtn.dataset.nav) {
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

  // Jump to related node in wake chain
  const jumpBtn = target.closest<HTMLButtonElement>('[data-jump-node]')
  if (jumpBtn && jumpBtn.dataset.jumpNode) {
    const nextId = jumpBtn.dataset.jumpNode
    openInspector(nextId)
    fitToNodes(new Set([nextId]))
  }
})

// Live updates from Worker & Theme changes
orca.plugin.on('graph.updated', (ev) => {
  if (isSnapshotMode) return
  if (!snapshot || ev.revision > snapshot.revision) {
    void fetchSnapshot(false, false)
  }
})

orca.plugin.on('graph.focus', (intent) => {
  applyFocusIntent(intent, true)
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
    livePillText.textContent = '启动失败'
    emptyStateEl.hidden = false
    const p = emptyStateEl.querySelector('p')
    if (p) p.textContent = err instanceof Error ? err.message : String(err)
  }
}

void boot()
