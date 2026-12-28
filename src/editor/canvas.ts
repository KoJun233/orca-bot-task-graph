import type {
  BotCollaborationEdge,
  BotGraphDocument,
  BotSummary,
  BotTaskBrief,
  CanvasViewMode,
  FocusIntent,
  GraphEdge,
  GraphNode,
  GraphSnapshot,
  TaskGraph,
  TimeRange
} from '../protocol.ts'
import { estimateEdgePillWidth, L2_TRUNK_OFFSET_X } from '../layout.ts'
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

// ==================== DOM References ====================
const shellEl = document.getElementById('shell') as HTMLElement

// L1 Overview DOM
const l1View = document.getElementById('l1-view') as HTMLElement
const l1StatsText = document.getElementById('l1-stats-text') as HTMLElement
const rangeSegment = document.getElementById('range-segment') as HTMLElement
const searchInput = document.getElementById('search-input') as HTMLInputElement
const btnClearSearch = document.getElementById('btn-clear-search') as HTMLButtonElement
const btnL1Refresh = document.getElementById('btn-l1-refresh') as HTMLButtonElement

const collabStrip = document.getElementById('collab-strip') as HTMLElement
const collabCountEl = document.getElementById('collab-count') as HTMLElement
const collabActiveBar = document.getElementById('collab-active-bar') as HTMLElement
const collabActiveLabel = document.getElementById('collab-active-label') as HTMLElement
const btnCollabDrill = document.getElementById('btn-collab-drill') as HTMLButtonElement
const btnCollabClear = document.getElementById('btn-collab-clear') as HTMLButtonElement
const btnToggleCollab = document.getElementById('btn-toggle-collab') as HTMLButtonElement
const collabToggleText = document.getElementById('collab-toggle-text') as HTMLElement
const collabSvg = document.getElementById('collab-svg') as unknown as SVGSVGElement

const botSectionsEl = document.getElementById('bot-sections') as HTMLElement
const l1EmptyEl = document.getElementById('l1-empty') as HTMLElement
const l1EmptyTitleEl = document.getElementById('l1-empty-title') as HTMLElement
const l1EmptyDescEl = document.getElementById('l1-empty-desc') as HTMLElement
const btnEmptyShowAll = document.getElementById('btn-empty-show-all') as HTMLButtonElement
const idleBotsBar = document.getElementById('idle-bots-bar') as HTMLElement
const idleBotsLabel = document.getElementById('idle-bots-label') as HTMLElement
const idleBotsPills = document.getElementById('idle-bots-pills') as HTMLElement

// L2 Single-Task DOM
const l2View = document.getElementById('l2-view') as HTMLElement
const btnBackOverview = document.getElementById('btn-back-overview') as HTMLButtonElement
const btnTaskSwitcher = document.getElementById('btn-task-switcher') as HTMLButtonElement
const l2CrumbBot = document.getElementById('l2-crumb-bot') as HTMLElement
const l2CrumbNum = document.getElementById('l2-crumb-num') as HTMLElement
const l2CrumbTitle = document.getElementById('l2-crumb-title') as HTMLElement
const taskSwitcherMenu = document.getElementById('task-switcher-menu') as HTMLElement
const l2LifecycleEl = document.getElementById('l2-lifecycle') as HTMLElement

const btnZoomOut = document.getElementById('btn-zoom-out') as HTMLButtonElement
const btnZoomReset = document.getElementById('btn-zoom-reset') as HTMLButtonElement
const btnZoomIn = document.getElementById('btn-zoom-in') as HTMLButtonElement
const btnFitView = document.getElementById('btn-fit-view') as HTMLButtonElement
const btnL2Refresh = document.getElementById('btn-l2-refresh') as HTMLButtonElement

const viewportEl = document.getElementById('viewport') as HTMLElement
const stageEl = document.getElementById('stage') as HTMLElement
const edgesLayer = document.getElementById('edges-layer') as unknown as SVGSVGElement
const nodesLayer = document.getElementById('nodes-layer') as HTMLElement

const inspectorEl = document.getElementById('inspector') as HTMLElement
const inspKindEl = document.getElementById('insp-kind') as HTMLElement
const inspStatusEl = document.getElementById('insp-status') as HTMLElement
const btnCloseInspector = document.getElementById('btn-close-inspector') as HTMLButtonElement
const inspectorBodyEl = document.getElementById('inspector-body') as HTMLElement

// ==================== Application State ====================
let snapshot: GraphSnapshot | null = null
let activeView: CanvasViewMode = 'overview'
let activeRange: TimeRange = 'active_24h'
let searchQuery = ''
let collabCollapsed = false
let selectedCollabId: string | null = null
let activeTaskId: string | null = null
let selectedNodeId: string | null = null
let hoveredNodeId: string | null = null
let isSnapshotMode = false

// L2 Pan & Zoom State
let tx = 40
let ty = 40
let scale = 1
let isPanning = false
let panStartX = 0
let panStartY = 0
let panOriginTx = 0
let panOriginTy = 0

// ==================== Helpers ====================

function getActiveTaskGraph(): TaskGraph | null {
  if (!snapshot || !activeTaskId) return null
  return snapshot.taskGraphs[activeTaskId] ?? null
}

function findTaskIdForNode(snap: GraphSnapshot, nodeId: string): string | null {
  if (snap.taskGraphs[nodeId]) return nodeId
  for (const [taskId, tg] of Object.entries(snap.taskGraphs)) {
    if (tg.nodes.some((n) => n.id === nodeId)) return taskId
  }
  return null
}

function syncRangeButtons(): void {
  for (const btn of rangeSegment.querySelectorAll<HTMLButtonElement>('.seg-btn')) {
    btn.classList.toggle('active', btn.dataset.range === activeRange)
  }
}

function setViewMode(mode: CanvasViewMode): void {
  activeView = mode
  shellEl.dataset.view = mode
  l1View.hidden = mode !== 'overview'
  l2View.hidden = mode !== 'task'
  closeTaskSwitcher()
}

function closeTaskSwitcher(): void {
  taskSwitcherMenu.hidden = true
  btnTaskSwitcher.setAttribute('aria-expanded', 'false')
}

function applyTransform(): void {
  stageEl.style.transform = `translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, 0) scale(${scale.toFixed(4)})`
  btnZoomReset.textContent = `${Math.round(scale * 100)}%`
}

// ==================== L1 · GLOBAL OVERVIEW RENDERING ====================

function filterTasksForBot(bot: BotSummary, q: string): BotTaskBrief[] {
  if (!q) return bot.items
  const botMatch = bot.name.toLowerCase().includes(q)
  if (botMatch) return bot.items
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

function renderCollabStrip(snap: GraphSnapshot): void {
  const collabs = snap.collaborations
  if (collabs.length === 0) {
    collabStrip.hidden = true
    selectedCollabId = null
    return
  }

  collabStrip.hidden = false
  collabStrip.classList.toggle('collapsed', collabCollapsed)
  collabToggleText.textContent = collabCollapsed ? '展开' : '收起'
  btnToggleCollab.setAttribute('aria-expanded', String(!collabCollapsed))
  collabCountEl.textContent = `${collabs.length} 条协作`

  const activeCollab = selectedCollabId
    ? collabs.find((c) => c.id === selectedCollabId) ?? null
    : null
  if (selectedCollabId && !activeCollab) {
    selectedCollabId = null
  }

  if (activeCollab) {
    collabActiveBar.hidden = false
    const kindText = activeCollab.kind === 'handoff' ? '派发' : '问询'
    collabActiveLabel.textContent = `${activeCollab.fromBotName} ${kindText} ${activeCollab.toBotName} · ${activeCollab.relatedTaskIds.length} 条关联任务`
    if (activeCollab.primaryTaskId && snap.taskGraphs[activeCollab.primaryTaskId]) {
      const targetTg = snap.taskGraphs[activeCollab.primaryTaskId]
      btnCollabDrill.hidden = false
      btnCollabDrill.dataset.taskId = activeCollab.primaryTaskId
      btnCollabDrill.textContent = targetTg.itemNumber
        ? `进入 #${targetTg.itemNumber} →`
        : '进入关联任务 →'
    } else {
      btnCollabDrill.hidden = true
    }
  } else {
    collabActiveBar.hidden = true
  }

  // Order participating bots along connected paths (start from degree-1 outgoing bots)
  // so linear chains like PlannerBot -> ApiBot -> OpsBot <- DocsBot lay out in a single clean line with zero arches!
  const botMeta = new Map(snap.bots.map((b) => [b.id, b]))
  const adj = new Map<string, Set<string>>()
  const outDeg = new Map<string, number>()
  const allCollabBots = new Set<string>()
  for (const c of collabs) {
    allCollabBots.add(c.fromBotId)
    allCollabBots.add(c.toBotId)
    if (!adj.has(c.fromBotId)) adj.set(c.fromBotId, new Set())
    if (!adj.has(c.toBotId)) adj.set(c.toBotId, new Set())
    adj.get(c.fromBotId)!.add(c.toBotId)
    adj.get(c.toBotId)!.add(c.fromBotId)
    outDeg.set(c.fromBotId, (outDeg.get(c.fromBotId) ?? 0) + 1)
  }

  const orderedBotIds: string[] = []
  const visitedBots = new Set<string>()
  const remaining = () =>
    [...allCollabBots]
      .filter((id) => !visitedBots.has(id))
      .sort((a, b) => {
        const degDiff = (adj.get(a)?.size ?? 0) - (adj.get(b)?.size ?? 0)
        if (degDiff !== 0) return degDiff
        return (outDeg.get(b) ?? 0) - (outDeg.get(a) ?? 0)
      })

  while (visitedBots.size < allCollabBots.size) {
    const start = remaining()[0]
    let curr: string | undefined = start
    while (curr && !visitedBots.has(curr)) {
      visitedBots.add(curr)
      orderedBotIds.push(curr)
      const nextNeighbors = [...(adj.get(curr) ?? [])]
        .filter((n) => !visitedBots.has(n))
        .sort((a, b) => (adj.get(a)?.size ?? 0) - (adj.get(b)?.size ?? 0))
      curr = nextNeighbors[0]
    }
  }

  // Compute clean horizontal positions for Bot pills
  interface BotBox {
    id: string
    name: string
    status: string
    x: number
    y: number
    w: number
    h: number
    idx: number
  }
  const pillH = 34
  const gapBetween = 124
  const hasArc = collabs.some((c) => {
    const a = orderedBotIds.indexOf(c.fromBotId)
    const b = orderedBotIds.indexOf(c.toBotId)
    return Math.abs(a - b) > 1
  })
  const baseY = hasArc ? 48 : 8

  const boxes = new Map<string, BotBox>()
  let cursorX = 16
  orderedBotIds.forEach((botId, idx) => {
    const meta = botMeta.get(botId)
    const name = meta?.name ?? collabs.find((c) => c.fromBotId === botId)?.fromBotName ?? collabs.find((c) => c.toBotId === botId)?.toBotName ?? botId.slice(0, 8)
    const w = Math.max(106, estimateEdgePillWidth(name) + 28)
    boxes.set(botId, {
      id: botId,
      name,
      status: meta?.status ?? 'idle',
      x: cursorX,
      y: baseY,
      w,
      h: pillH,
      idx
    })
    cursorX += w + gapBetween
  })

  const svgW = Math.max(460, cursorX - gapBetween + 16)
  const svgH = baseY + pillH + (hasArc ? 22 : 10)

  collabSvg.setAttribute('width', String(svgW))
  collabSvg.setAttribute('height', String(svgH))
  collabSvg.setAttribute('viewBox', `0 0 ${svgW} ${svgH}`)

  const defs = `
    <defs>
      <marker id="c-arr-handoff" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
        <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="var(--edge-handoff)"></path>
      </marker>
      <marker id="c-arr-question" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
        <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="var(--edge-question)"></path>
      </marker>
    </defs>
  `

  const dotColor = (status: string): string => {
    if (status === 'working') return 'var(--st-working)'
    if (status === 'needs_you') return 'var(--st-needs-you)'
    if (status === 'waiting') return 'var(--st-waiting)'
    if (status === 'done') return 'var(--st-done)'
    return 'var(--st-idle)'
  }

  // Track parallel edges between same unordered bot pair to offset cleanly
  const pairSeen = new Map<string, number>()

  const edgesSvg = collabs
    .map((c: BotCollaborationEdge) => {
      const from = boxes.get(c.fromBotId)
      const to = boxes.get(c.toBotId)
      if (!from || !to) return ''

      const pairKey = [c.fromBotId, c.toBotId].sort().join('::')
      const pairIdx = pairSeen.get(pairKey) ?? 0
      pairSeen.set(pairKey, pairIdx + 1)

      const dist = Math.abs(from.idx - to.idx)
      const dir = from.idx < to.idx ? 1 : -1
      let d = ''
      let labelX = 0
      let labelY = 0

      if (dist === 1 && pairIdx === 0) {
        const x1 = dir > 0 ? from.x + from.w + 2 : from.x - 2
        const x2 = dir > 0 ? to.x - 4 : to.x + to.w + 4
        const y = baseY + pillH / 2
        d = `M ${x1} ${y} L ${x2} ${y}`
        labelX = (x1 + x2) / 2
        labelY = y
      } else {
        const x1 = from.x + from.w * 0.5
        const x2 = to.x + to.w * 0.5
        const isBottom = pairIdx % 2 === 1
        const y1 = isBottom ? from.y + from.h : from.y
        const y2 = isBottom ? to.y + to.h : to.y
        const archOffset = isBottom ? 24 + pairIdx * 12 : -(28 + (dist - 1) * 14 + pairIdx * 14)
        const ctrlY = y1 + archOffset
        d = `M ${x1} ${y1} C ${x1} ${ctrlY}, ${x2} ${ctrlY}, ${x2} ${y2}`
        labelX = (x1 + x2) / 2
        labelY = y1 + archOffset * 0.74
      }

      const kindText = c.kind === 'handoff' ? '派发' : '问询'
      const label = c.count > 1 ? `${kindText} ×${c.count}` : kindText
      const pillW = Math.max(46, estimateEdgePillWidth(label) - 4)
      const isSelected = selectedCollabId === c.id
      const isDimmed = Boolean(selectedCollabId && !isSelected)
      const marker = c.kind === 'handoff' ? 'url(#c-arr-handoff)' : 'url(#c-arr-question)'

      return `
        <g class="collab-edge-group ${isSelected ? 'active' : ''} ${isDimmed ? 'dimmed' : ''}"
           data-collab-id="${escapeHtml(c.id)}"
           data-primary-task="${escapeHtml(c.primaryTaskId ?? '')}">
          <path class="collab-edge-path kind-${c.kind}" d="${d}" marker-end="${marker}"></path>
          <g transform="translate(${labelX.toFixed(1)}, ${labelY.toFixed(1)})">
            <rect class="collab-pill-bg kind-${c.kind}" x="${(-pillW / 2).toFixed(1)}" y="-10" width="${pillW.toFixed(1)}" height="20" rx="10"></rect>
            <text class="collab-pill-text" x="0" y="0.5">${escapeHtml(label)}</text>
          </g>
        </g>
      `
    })
    .join('')

  const botsSvg = [...boxes.values()]
    .map((b) => {
      const isHighlighted =
        activeCollab && (activeCollab.fromBotId === b.id || activeCollab.toBotId === b.id)
      return `
        <g class="collab-bot-node ${isHighlighted ? 'active' : ''}" data-collab-bot="${escapeHtml(b.id)}">
          <rect class="collab-bot-rect" x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="17"></rect>
          <circle cx="${b.x + 16}" cy="${b.y + b.h / 2}" r="4" fill="${dotColor(b.status)}"></circle>
          <text class="collab-bot-text" x="${b.x + 28}" y="${b.y + b.h / 2 + 0.5}">${escapeHtml(b.name)}</text>
        </g>
      `
    })
    .join('')

  collabSvg.innerHTML = defs + edgesSvg + botsSvg
}

function renderL1Overview(): void {
  if (!snapshot) return

  const q = searchQuery.trim().toLowerCase()
  const activeCollab = selectedCollabId
    ? snapshot.collaborations.find((c) => c.id === selectedCollabId) ?? null
    : null
  const collabTaskSet = activeCollab ? new Set(activeCollab.relatedTaskIds) : null

  renderCollabStrip(snapshot)

  const activeSections: { bot: BotSummary; tasks: BotTaskBrief[] }[] = []
  const idleBots: BotSummary[] = []
  let shownTasksCount = 0

  for (const bot of snapshot.bots) {
    if (bot.items.length === 0) {
      if (!q || bot.name.toLowerCase().includes(q)) {
        idleBots.push(bot)
      }
      continue
    }
    const matchedTasks = filterTasksForBot(bot, q)
    if (matchedTasks.length > 0) {
      activeSections.push({ bot, tasks: matchedTasks })
      shownTasksCount += matchedTasks.length
    }
  }

  const m = snapshot.metrics
  if (q) {
    l1StatsText.textContent = `匹配 ${shownTasksCount} 任务 · ${activeSections.length} Bot`
  } else {
    const activeLabel = m.activeBots > 0 ? `${m.activeBots} 活跃` : `${m.visibleActiveBots} 有任务`
    l1StatsText.textContent = `${activeLabel} · ${m.visibleTasks} 任务`
  }

  if (activeSections.length === 0) {
    botSectionsEl.innerHTML = ''
    l1EmptyEl.hidden = false
    l1EmptyTitleEl.textContent = q ? `未找到匹配「${searchQuery.trim()}」的任务` : '当前时间范围内暂无任务'
    l1EmptyDescEl.textContent = q
      ? '可尝试搜索其他关键字，或切换时间范围查看历史任务。'
      : '可切换至「近 7 天」或「全部历史」查看完整 Bot 任务记录。'
    btnEmptyShowAll.hidden = activeRange === 'all' && !q
    btnEmptyShowAll.textContent = q ? '清除搜索' : '切换至全部历史'
  } else {
    l1EmptyEl.hidden = true
    botSectionsEl.innerHTML = activeSections
      .map(({ bot, tasks }) => {
        const workCnt = tasks.filter((t) => t.status === 'working').length
        const nyCnt = tasks.filter((t) => t.status === 'needs_you').length
        const waitCnt = tasks.filter((t) => t.status === 'waiting').length
        const doneCnt = tasks.filter((t) => t.status === 'done' || t.status === 'canceled').length

        const chips: string[] = []
        if (nyCnt > 0) chips.push(`<span class="count-chip" data-tone="needs_you">${nyCnt} 待拍板</span>`)
        if (workCnt > 0) chips.push(`<span class="count-chip" data-tone="working">${workCnt} 运行</span>`)
        if (waitCnt > 0) chips.push(`<span class="count-chip" data-tone="waiting">${waitCnt} 等待</span>`)
        if (doneCnt > 0) chips.push(`<span class="count-chip" data-tone="done">${doneCnt} 完成</span>`)

        const wsBtn = bot.workspaceId
          ? `<button class="ws-jump-btn" type="button" data-bot-ws="${escapeHtml(bot.workspaceId)}">工作区 ↗</button>`
          : ''

        const cardsHtml = tasks
          .map((task) => {
            const numText = task.number ? `#${task.number}` : '会话'
            const relTime = formatRelativeTime(task.updatedAt, snapshot?.generatedAt)
            const pulseClass = task.status === 'working' ? 'pulse' : ''
            const stepText =
              task.currentStepLabel ??
              (task.status === 'done' ? `已完成 · ${task.stepCount} 步` : statusLabel(task.status))

            const miniBadges: string[] = []
            if (task.dispatchCount > 0) {
              miniBadges.push(`<span class="tc-mini-badge">${task.dispatchCount} Worker</span>`)
            }
            if (task.subagentCount > 0) {
              miniBadges.push(
                `<span class="tc-mini-badge kind-subagent">${
                  task.subagentCount > 1 ? `${task.subagentCount} Subagent` : 'Subagent'
                }</span>`
              )
            }
            if (task.crossBotCount > 0) {
              const hasHandoff = task.crossBotKinds.includes('handoff')
              const hasQuestion = task.crossBotKinds.includes('question')
              const crossText =
                hasQuestion && !hasHandoff
                  ? '跨 Bot 问询'
                  : hasHandoff && !hasQuestion
                    ? '跨 Bot 派发'
                    : '跨 Bot 协作'
              const cls = hasHandoff && !hasQuestion ? 'kind-handoff' : 'kind-cross'
              miniBadges.push(`<span class="tc-mini-badge ${cls}">${crossText}</span>`)
            }

            const collabCls = collabTaskSet
              ? collabTaskSet.has(task.taskId)
                ? 'collab-highlighted'
                : 'collab-dimmed'
              : ''

            return `
              <button class="task-card ${collabCls}"
                      type="button"
                      data-open-task="${escapeHtml(task.taskId)}"
                      data-status="${escapeHtml(task.status)}">
                <div class="tc-top">
                  <span class="tc-top-left">
                    <span class="tc-num">${escapeHtml(numText)}</span>
                    <span class="tc-status-badge" data-status="${escapeHtml(task.status)}">
                      <span class="status-dot ${pulseClass}" data-status="${escapeHtml(task.status)}"></span>
                      <span>${escapeHtml(statusLabel(task.status))}</span>
                    </span>
                  </span>
                  <span class="tc-time">${escapeHtml(relTime)}</span>
                </div>
                <h3 class="tc-title">${escapeHtml(task.title)}</h3>
                <div class="tc-foot">
                  <span class="tc-step-pill" data-status="${escapeHtml(task.status)}">${escapeHtml(stepText)}</span>
                  ${miniBadges.length > 0 ? `<span class="tc-badges">${miniBadges.slice(0, 3).join('')}</span>` : ''}
                </div>
              </button>
            `
          })
          .join('')

        return `
          <section class="bot-section" data-bot-section="${escapeHtml(bot.id)}">
            <div class="bot-section-head">
              <div class="bot-section-left">
                <span class="status-dot ${bot.status === 'working' ? 'pulse' : ''}" data-status="${escapeHtml(bot.status)}"></span>
                <h2 class="bot-section-name">${escapeHtml(bot.name)}</h2>
                <div class="bot-count-badges">${chips.join('')}</div>
              </div>
              ${wsBtn}
            </div>
            <div class="task-grid">${cardsHtml}</div>
          </section>
        `
      })
      .join('')
  }

  // Folded idle bots bar
  if (idleBots.length > 0) {
    idleBotsBar.hidden = false
    idleBotsLabel.textContent = `空闲 Bot (${idleBots.length})：`
    idleBotsPills.innerHTML = idleBots
      .map(
        (b) => `
          <button class="idle-bot-pill"
                  type="button"
                  data-idle-bot="${escapeHtml(b.id)}"
                  data-idle-name="${escapeHtml(b.name)}"
                  title="查看 ${escapeHtml(b.name)} 的全部历史任务">
            <span class="status-dot" data-status="idle"></span>
            <span>${escapeHtml(b.name)}</span>
          </button>
        `
      )
      .join('')
  } else {
    idleBotsBar.hidden = true
  }
}

// ==================== L2 · SINGLE-TASK 2D GRAPH RENDERING ====================

function collectLineage(
  startId: string,
  edges: readonly GraphEdge[]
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

function updateL2HoverFocus(): void {
  const tg = getActiveTaskGraph()
  if (!tg) return

  const lin = hoveredNodeId ? collectLineage(hoveredNodeId, tg.edges) : null

  for (const el of nodesLayer.querySelectorAll<HTMLElement>('.g-node')) {
    const id = el.dataset.nodeId ?? ''
    el.classList.toggle('selected', id === selectedNodeId)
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
}

function fitL2TaskView(mode: 'comfortable' | 'fit' | 'reset100' = 'comfortable'): void {
  const tg = getActiveTaskGraph()
  if (!tg || tg.nodes.length === 0) return
  const rect = viewportEl.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) return

  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const n of tg.nodes) {
    minX = Math.min(minX, n.x)
    minY = Math.min(minY, n.y)
    maxX = Math.max(maxX, n.x + n.width)
    maxY = Math.max(maxY, n.y + n.height)
  }

  const contentW = Math.max(200, maxX - minX)
  const contentH = Math.max(120, maxY - minY)
  const padX = 52
  const padY = 58
  const fitScale = Math.min(
    (rect.width - padX * 2) / contentW,
    (rect.height - padY * 2) / contentH
  )

  if (mode === 'reset100') {
    scale = 1.0
  } else if (mode === 'comfortable') {
    // Prefer crisp 100% readable scale; never shrink below 86% on initial entry!
    scale = Math.min(1.0, Math.max(0.86, fitScale))
  } else {
    scale = Math.max(0.5, Math.min(1.04, fitScale))
  }

  const scaledW = contentW * scale
  const scaledH = contentH * scale

  // Center when fitting comfortably; anchor cleanly top-left with breathing padding if wider/taller
  if (scaledW <= rect.width - 48) {
    tx = (rect.width - scaledW) / 2 - minX * scale
  } else {
    tx = 44 - minX * scale
  }

  if (scaledH <= rect.height - 64) {
    ty = Math.max(36, (rect.height - scaledH) / 2 - 10) - minY * scale
  } else {
    ty = 40 - minY * scale
  }

  applyTransform()
}

function zoomAroundPoint(nextScale: number, clientX: number, clientY: number): void {
  const clamped = Math.max(0.4, Math.min(2.0, nextScale))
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

function buildL2EdgePath(
  edge: GraphEdge,
  from: GraphNode,
  to: GraphNode
): { d: string; labelX: number; labelY: number } {
  // Wake child branched strictly BELOW parent -> crisp rounded orthogonal elbow
  if (edge.kind !== 'flow' && to.y >= from.y + from.height - 2) {
    const trunkX = from.x + L2_TRUNK_OFFSET_X
    const y1 = from.y + from.height
    const x2 = to.x - 1
    const y2 = to.y + to.height / 2
    const r = Math.min(11, Math.max(5, (x2 - trunkX) * 0.25, (y2 - y1) * 0.25))
    const d = `M ${trunkX} ${y1} L ${trunkX} ${y2 - r} Q ${trunkX} ${y2}, ${trunkX + r} ${y2} L ${x2} ${y2}`
    // Center compact label pill squarely on the horizontal arm leading into the child card
    const armStart = trunkX + r + 2
    const armEnd = x2 - 8
    return { d, labelX: (armStart + armEnd) / 2, labelY: y2 }
  }

  // Horizontal spine flow edge -> smooth left-to-right Bezier curve
  const x1 = from.x + from.width
  const y1 = from.y + from.height / 2
  const x2 = to.x - 1
  const y2 = to.y + to.height / 2
  const dx = Math.max(24, Math.abs(x2 - x1) * 0.45)
  const d = `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`
  return { d, labelX: (x1 + x2) / 2, labelY: (y1 + y2) / 2 - 12 }
}

function nodeIconSvg(node: GraphNode): string {
  if (node.kind === 'item') {
    return `<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2"/><rect x="9" y="3" width="6" height="4" rx="1"/></svg>`
  }
  if (node.kind === 'worker') {
    return `<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="4" width="16" height="16" rx="2"/><path d="M9 9h6v6H9z"/></svg>`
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

function renderTaskSwitcherMenu(): void {
  if (!snapshot) return
  const groups = snapshot.bots
    .filter((b) => b.items.length > 0)
    .map((bot) => {
      const itemsHtml = bot.items
        .map((task) => {
          const isActive = task.taskId === activeTaskId
          const prefix = task.number ? `#${task.number} ` : ''
          return `
            <button class="switcher-item ${isActive ? 'active' : ''}"
                    type="button"
                    role="option"
                    aria-selected="${isActive}"
                    data-switch-task="${escapeHtml(task.taskId)}">
              <span class="switcher-item-main">
                <span class="status-dot" data-status="${escapeHtml(task.status)}"></span>
                <span class="switcher-item-text">${escapeHtml(prefix + task.title)}</span>
              </span>
              <span class="switcher-item-status">${escapeHtml(statusLabel(task.status))}</span>
            </button>
          `
        })
        .join('')
      return `<div><div class="switcher-group-title">${escapeHtml(bot.name)}</div>${itemsHtml}</div>`
    })
    .join('')

  taskSwitcherMenu.innerHTML = groups || '<div class="switcher-group-title">暂无其他任务</div>'
}

function renderL2TaskGraph(): void {
  const tg = getActiveTaskGraph()
  if (!tg) {
    setViewMode('overview')
    renderL1Overview()
    return
  }

  // Breadcrumb
  l2CrumbBot.textContent = tg.botName
  l2CrumbNum.textContent = tg.itemNumber ? `#${tg.itemNumber}` : '会话'
  l2CrumbTitle.textContent = tg.title

  // Compact Top Lifecycle Progress Strip
  l2LifecycleEl.innerHTML = tg.lifecycle
    .map((stage, idx) => {
      const glyph =
        stage.state === 'done'
          ? '✓'
          : stage.state === 'current' || stage.state === 'blocked'
            ? '●'
            : '○'
      const arrow = idx > 0 ? '<span class="lc-arrow">›</span>' : ''
      return `${arrow}<span class="lc-pill" data-state="${escapeHtml(stage.state)}">${glyph} ${escapeHtml(stage.label)}</span>`
    })
    .join('')

  // Stage dimensions
  const { width, height } = tg.bounds
  stageEl.style.width = `${width}px`
  stageEl.style.height = `${height}px`
  nodesLayer.style.width = `${width}px`
  nodesLayer.style.height = `${height}px`
  edgesLayer.setAttribute('width', String(width))
  edgesLayer.setAttribute('height', String(height))
  edgesLayer.setAttribute('viewBox', `0 0 ${width} ${height}`)

  // SVG Edges
  const nodeMap = new Map(tg.nodes.map((n) => [n.id, n]))
  const defs = `
    <defs>
      <marker id="arr-flow" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
        <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="var(--edge-flow)"></path>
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

  // Draw longer/dashed sibling branches BEFORE shorter solid branches so shared upper vertical
  // trunks render crisp solid lines without dashed-over-solid overlap!
  const sortedEdges = [...tg.edges].sort((a, b) => {
    const aDashed = a.kind === 'cross_bot_handoff' || a.kind === 'cross_bot_question' ? 0 : 1
    const bDashed = b.kind === 'cross_bot_handoff' || b.kind === 'cross_bot_question' ? 0 : 1
    if (aDashed !== bDashed) return aDashed - bDashed
    const aToY = nodeMap.get(a.to)?.y ?? 0
    const bToY = nodeMap.get(b.to)?.y ?? 0
    return bToY - aToY
  })

  const edgeSvgParts = sortedEdges
    .map((edge) => {
      const from = nodeMap.get(edge.from)
      const to = nodeMap.get(edge.to)
      if (!from || !to) return ''
      const { d, labelX, labelY } = buildL2EdgePath(edge, from, to)

      let pillSvg = ''
      if (edge.label) {
        const pillW = estimateEdgePillWidth(edge.label)
        pillSvg = `
          <g transform="translate(${labelX.toFixed(1)}, ${labelY.toFixed(1)})">
            <rect class="edge-pill-bg kind-${edge.kind}" x="${(-pillW / 2).toFixed(1)}" y="-10" width="${pillW.toFixed(1)}" height="20" rx="10"></rect>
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

  // Minimalist 3-element Node Cards (Top type+dot, Clear 2-line title, Short duration / child count ONLY!)
  nodesLayer.innerHTML = tg.nodes
    .map((node) => {
      const showCurrentTag =
        node.isCurrent &&
        (node.status === 'working' || node.status === 'needs_you' || node.status === 'waiting')
      const currentTag = showCurrentTag
        ? `<span class="current-tag">${
            node.status === 'needs_you' ? '待拍板' : node.status === 'waiting' ? '等待中' : '当前'
          }</span>`
        : ''

      const kindLabel = nodeKindLabel(node.kind, node.milestoneKind, node.crossKind)
      const headBadge =
        node.kind === 'item' && node.itemNumber
          ? `<span class="node-num">#${node.itemNumber}</span><span>${escapeHtml(kindLabel)}</span>`
          : `<span>${escapeHtml(kindLabel)}</span>`

      // Bottom row: strictly concise — ONLY child count / peer cue + short duration (ZERO model/summary/dispatchId!)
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
             style="left: ${node.x}px; top: ${node.y}px; width: ${node.width}px; height: ${node.height}px;"
             title="${escapeHtml(node.title)}">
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

  updateL2HoverFocus()
  if (selectedNodeId) {
    renderInspector(selectedNodeId)
  }
}

function enterTaskL2(
  taskId: string,
  options?: { selectNodeId?: string; instantDrawer?: boolean }
): void {
  if (!snapshot || !snapshot.taskGraphs[taskId]) return
  activeTaskId = taskId
  hoveredNodeId = null
  setViewMode('task')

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

  renderL2TaskGraph()
  requestAnimationFrame(() => {
    fitL2TaskView('comfortable')
  })
}

function returnToL1Overview(): void {
  closeInspector()
  hoveredNodeId = null
  activeTaskId = null
  setViewMode('overview')
  renderL1Overview()
}

// ==================== Right On-Demand Inspector Drawer ====================

function openInspector(nodeId: string): void {
  selectedNodeId = nodeId
  inspectorEl.classList.remove('collapsed')
  inspectorEl.setAttribute('aria-hidden', 'false')
  renderInspector(nodeId)
  updateL2HoverFocus()
}

function closeInspector(): void {
  selectedNodeId = null
  inspectorEl.classList.add('collapsed')
  inspectorEl.setAttribute('aria-hidden', 'true')
  updateL2HoverFocus()
}

function renderInspector(nodeId: string): void {
  const tg = getActiveTaskGraph()
  if (!tg || !snapshot) return
  const node = tg.nodes.find((n) => n.id === nodeId)
  if (!node) {
    closeInspector()
    return
  }

  const nodeMap = new Map(tg.nodes.map((n) => [n.id, n]))
  inspKindEl.textContent = nodeKindLabel(node.kind, node.milestoneKind, node.crossKind)
  inspStatusEl.textContent = statusLabel(node.status)
  inspStatusEl.dataset.status = node.status

  const incoming = tg.edges
    .filter((e) => e.to === node.id)
    .map((e) => ({ edge: e, peer: nodeMap.get(e.from) }))
    .filter((x): x is { edge: GraphEdge; peer: GraphNode } => Boolean(x.peer))

  const outgoing = tg.edges
    .filter((e) => e.from === node.id)
    .map((e) => ({ edge: e, peer: nodeMap.get(e.to) }))
    .filter((x): x is { edge: GraphEdge; peer: GraphNode } => Boolean(x.peer))

  const httpLinks = node.links.filter((l) => isHttpUrl(l.ref))

  const actionButtons: string[] = []
  if (node.targetTaskId && snapshot.taskGraphs[node.targetTaskId]) {
    const peerLabel = node.targetTaskNumber
      ? `查看对方任务图谱 (#${node.targetTaskNumber})`
      : '查看对方任务图谱'
    actionButtons.push(
      `<button class="action-btn primary" type="button" data-drill-task="${escapeHtml(node.targetTaskId)}">${escapeHtml(peerLabel)}</button>`
    )
  }
  if (node.workspaceId) {
    const cls = actionButtons.length === 0 ? 'primary' : ''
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
  if (node.targetBotName) {
    metaItems.push({ label: '目标 Bot', val: node.targetBotName })
  }
  if (node.subtitle && node.kind === 'subagent') {
    metaItems.push({ label: 'Token 消耗', val: node.subtitle })
  }

  const crossLinksHtml =
    node.crossLinks && node.crossLinks.length > 0
      ? `
        <div class="insp-section">
          <h4>跨 Bot 协作关联 (${node.crossLinks.length})</h4>
          <div class="rel-list">
            ${node.crossLinks
              .map((cl) => {
                const dirTag =
                  cl.direction === 'incoming'
                    ? cl.kind === 'handoff'
                      ? '来自派发'
                      : '来自问询'
                    : cl.kind === 'handoff'
                      ? '派发给'
                      : '问询'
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
                      <span class="rel-edge-tag">${escapeHtml(dirTag)} →</span>
                    </button>
                  `
                }
                return `
                  <div class="rel-chip" style="cursor: default;">
                    <span class="rel-main">
                      <span class="rel-title">${escapeHtml(titleText)}</span>
                    </span>
                    <span class="rel-edge-tag">${escapeHtml(dirTag)}</span>
                  </div>
                `
              })
              .join('')}
          </div>
        </div>
      `
      : ''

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
                    <span class="rel-title">${escapeHtml(peer.kind === 'item' && peer.itemNumber ? `#${peer.itemNumber} ${peer.title}` : peer.title)}</span>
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
      node.description && node.description !== node.summary
        ? `<div class="insp-section"><h4>任务描述</h4><div class="insp-box">${escapeHtml(node.description)}</div></div>`
        : ''
    }

    ${
      node.summary
        ? `<div class="insp-section"><h4>进展摘要 / 上下文</h4><div class="insp-box">${escapeHtml(node.summary)}</div></div>`
        : ''
    }

    ${crossLinksHtml}
    ${relSection('唤醒来源 / 上游节点', incoming)}
    ${relSection('唤醒的子节点 / 下游流转', outgoing)}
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
    enterTaskL2(targetTask, {
      selectNodeId:
        intent.focusNodeId && intent.focusNodeId !== targetTask
          ? intent.focusNodeId
          : undefined
    })
    return
  }
  if (intent.focusBotId) {
    setViewMode('overview')
    renderL1Overview()
    const sec = botSectionsEl.querySelector<HTMLElement>(
      `[data-bot-section="${CSS.escape(intent.focusBotId)}"]`
    )
    sec?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }
}

async function fetchSnapshot(forceRefresh = false): Promise<void> {
  btnL1Refresh.classList.add('spinning')
  btnL2Refresh.classList.add('spinning')
  try {
    const next = await orca.plugin.request('graph.getSnapshot', {
      range: activeRange,
      forceRefresh
    })
    isSnapshotMode = false
    snapshot = next
    if (activeView === 'task' && activeTaskId && snapshot.taskGraphs[activeTaskId]) {
      renderL2TaskGraph()
    } else {
      if (activeView === 'task') {
        activeTaskId = null
        closeInspector()
        setViewMode('overview')
      }
      renderL1Overview()
    }
  } catch (err) {
    l1StatsText.textContent = '离线模式'
    if (!snapshot) {
      l1EmptyEl.hidden = false
      l1EmptyTitleEl.textContent = '无法连接插件 Worker'
      l1EmptyDescEl.textContent = err instanceof Error ? err.message : String(err)
      btnEmptyShowAll.hidden = true
    }
  } finally {
    btnL1Refresh.classList.remove('spinning')
    btnL2Refresh.classList.remove('spinning')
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
    syncRangeButtons()

    const wantedTaskId =
      doc.activeTaskId ??
      (doc.focusNodeId ? findTaskIdForNode(snapshot, doc.focusNodeId) : null)

    if ((doc.view === 'task' || wantedTaskId) && wantedTaskId && snapshot.taskGraphs[wantedTaskId]) {
      enterTaskL2(wantedTaskId, {
        selectNodeId: doc.selectedNodeId,
        instantDrawer: true
      })
    } else {
      setViewMode('overview')
      renderL1Overview()
    }
    return
  }

  void (async () => {
    await fetchSnapshot(false)
    try {
      const intent = await orca.plugin.request('graph.consumeFocusIntent')
      if (intent) {
        applyFocusIntent(intent)
      } else if (doc.view === 'task' && doc.activeTaskId && snapshot?.taskGraphs[doc.activeTaskId]) {
        enterTaskL2(doc.activeTaskId, { selectNodeId: doc.selectedNodeId })
      }
    } catch {
      // ignore if worker unavailable
    }
  })()
}

// ==================== Event Wiring ====================

// L1 Range & Search
rangeSegment.addEventListener('click', (ev) => {
  const btn = (ev.target as HTMLElement).closest<HTMLButtonElement>('.seg-btn')
  if (!btn?.dataset.range) return
  const nextRange = btn.dataset.range as TimeRange
  if (nextRange === activeRange) return
  activeRange = nextRange
  selectedCollabId = null
  syncRangeButtons()
  if (!isSnapshotMode) {
    void fetchSnapshot(false)
  } else {
    renderL1Overview()
  }
})

searchInput.addEventListener('input', () => {
  searchQuery = searchInput.value
  btnClearSearch.hidden = searchQuery.length === 0
  renderL1Overview()
})

searchInput.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape' && searchQuery.length > 0) {
    searchInput.value = ''
    searchQuery = ''
    btnClearSearch.hidden = true
    renderL1Overview()
  }
})

btnClearSearch.addEventListener('click', () => {
  searchInput.value = ''
  searchQuery = ''
  btnClearSearch.hidden = true
  renderL1Overview()
})

btnL1Refresh.addEventListener('click', () => {
  if (!isSnapshotMode) void fetchSnapshot(true)
})

btnEmptyShowAll.addEventListener('click', () => {
  if (searchQuery.trim()) {
    searchInput.value = ''
    searchQuery = ''
    btnClearSearch.hidden = true
    renderL1Overview()
    return
  }
  activeRange = 'all'
  syncRangeButtons()
  if (!isSnapshotMode) void fetchSnapshot(false)
})

// L1 Collaboration Strip Interactions
btnToggleCollab.addEventListener('click', () => {
  collabCollapsed = !collabCollapsed
  if (snapshot) renderCollabStrip(snapshot)
})

btnCollabClear.addEventListener('click', () => {
  selectedCollabId = null
  renderL1Overview()
})

btnCollabDrill.addEventListener('click', () => {
  const tid = btnCollabDrill.dataset.taskId
  if (tid) enterTaskL2(tid)
})

collabSvg.addEventListener('click', (ev) => {
  const edgeG = (ev.target as Element).closest<SVGGElement>('.collab-edge-group')
  if (edgeG?.dataset.collabId) {
    const cid = edgeG.dataset.collabId
    selectedCollabId = selectedCollabId === cid ? null : cid
    renderL1Overview()
    return
  }
  const botG = (ev.target as Element).closest<SVGGElement>('.collab-bot-node')
  if (botG?.dataset.collabBot && snapshot) {
    const bId = botG.dataset.collabBot
    const match = snapshot.collaborations.find(
      (c) => c.fromBotId === bId || c.toBotId === bId
    )
    if (match) {
      selectedCollabId = selectedCollabId === match.id ? null : match.id
      renderL1Overview()
    }
  }
})

collabSvg.addEventListener('dblclick', (ev) => {
  const edgeG = (ev.target as Element).closest<SVGGElement>('.collab-edge-group')
  const tid = edgeG?.dataset.primaryTask
  if (tid) enterTaskL2(tid)
})

// L1 Bot Sections & Task Cards Click
botSectionsEl.addEventListener('click', async (ev) => {
  const target = ev.target as HTMLElement
  const wsBtn = target.closest<HTMLButtonElement>('[data-bot-ws]')
  if (wsBtn?.dataset.botWs) {
    ev.stopPropagation()
    try {
      await orca.plugin.request('graph.navigate', {
        kind: 'workspace',
        workspaceId: wsBtn.dataset.botWs
      })
    } catch {
      // ignore navigation errors in snapshot mode
    }
    return
  }

  const card = target.closest<HTMLButtonElement>('[data-open-task]')
  if (card?.dataset.openTask) {
    enterTaskL2(card.dataset.openTask)
  }
})

// L1 Idle Bots Bar Click -> switch to all history & search that Bot
idleBotsPills.addEventListener('click', (ev) => {
  const pill = (ev.target as HTMLElement).closest<HTMLButtonElement>('[data-idle-name]')
  if (!pill?.dataset.idleName) return
  if (activeRange !== 'all' && !isSnapshotMode) {
    activeRange = 'all'
    syncRangeButtons()
    searchInput.value = pill.dataset.idleName
    searchQuery = pill.dataset.idleName
    btnClearSearch.hidden = false
    void fetchSnapshot(false)
  } else {
    searchInput.value = pill.dataset.idleName
    searchQuery = pill.dataset.idleName
    btnClearSearch.hidden = false
    renderL1Overview()
  }
})

// L2 Navigation & Switcher
btnBackOverview.addEventListener('click', returnToL1Overview)

btnTaskSwitcher.addEventListener('click', (ev) => {
  ev.stopPropagation()
  const willOpen = taskSwitcherMenu.hidden
  if (willOpen) {
    renderTaskSwitcherMenu()
    taskSwitcherMenu.hidden = false
    btnTaskSwitcher.setAttribute('aria-expanded', 'true')
  } else {
    closeTaskSwitcher()
  }
})

taskSwitcherMenu.addEventListener('click', (ev) => {
  const item = (ev.target as HTMLElement).closest<HTMLButtonElement>('[data-switch-task]')
  if (!item?.dataset.switchTask) return
  closeTaskSwitcher()
  enterTaskL2(item.dataset.switchTask)
})

document.addEventListener('click', (ev) => {
  if (
    !taskSwitcherMenu.hidden &&
    !(ev.target as HTMLElement).closest('.task-switcher-wrap')
  ) {
    closeTaskSwitcher()
  }
})

// L2 Zoom & Refresh Controls
btnZoomOut.addEventListener('click', () => {
  const rect = viewportEl.getBoundingClientRect()
  zoomAroundPoint(scale / 1.18, rect.left + rect.width / 2, rect.top + rect.height / 2)
})

btnZoomIn.addEventListener('click', () => {
  const rect = viewportEl.getBoundingClientRect()
  zoomAroundPoint(scale * 1.18, rect.left + rect.width / 2, rect.top + rect.height / 2)
})

btnZoomReset.addEventListener('click', () => {
  fitL2TaskView('reset100')
})

btnFitView.addEventListener('click', () => {
  fitL2TaskView('fit')
})

btnL2Refresh.addEventListener('click', () => {
  if (!isSnapshotMode) void fetchSnapshot(true)
})

// L2 Node Hover Lineage Denoising & Click Inspector
nodesLayer.addEventListener('mouseover', (ev) => {
  const card = (ev.target as HTMLElement).closest<HTMLElement>('.g-node')
  const nextId = card?.dataset.nodeId ?? null
  if (nextId !== hoveredNodeId) {
    hoveredNodeId = nextId
    updateL2HoverFocus()
  }
})

nodesLayer.addEventListener('mouseleave', () => {
  if (hoveredNodeId !== null) {
    hoveredNodeId = null
    updateL2HoverFocus()
  }
})

nodesLayer.addEventListener('click', (ev) => {
  const card = (ev.target as HTMLElement).closest<HTMLElement>('.g-node')
  if (!card?.dataset.nodeId) return
  ev.stopPropagation()
  openInspector(card.dataset.nodeId)
})

// L2 Viewport Pan, Zoom, Click-Background-Close-Drawer & Double-Click Fit
let panMoved = false

viewportEl.addEventListener('pointerdown', (ev) => {
  if (ev.button !== 0) return
  if ((ev.target as HTMLElement).closest('.g-node, .legend-bar')) {
    return
  }
  isPanning = true
  panMoved = false
  panStartX = ev.clientX
  panStartY = ev.clientY
  panOriginTx = tx
  panOriginTy = ty
  viewportEl.classList.add('panning')
  viewportEl.setPointerCapture(ev.pointerId)
})

viewportEl.addEventListener('pointermove', (ev) => {
  if (!isPanning) return
  const dx = ev.clientX - panStartX
  const dy = ev.clientY - panStartY
  if (Math.abs(dx) > 3 || Math.abs(dy) > 3) panMoved = true
  tx = panOriginTx + dx
  ty = panOriginTy + dy
  applyTransform()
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
    const factor = ev.deltaY < 0 ? 1.09 : 1 / 1.09
    zoomAroundPoint(scale * factor, ev.clientX, ev.clientY)
  },
  { passive: false }
)

viewportEl.addEventListener('dblclick', (ev) => {
  if ((ev.target as HTMLElement).closest('.g-node')) return
  fitL2TaskView('fit')
})

// Right Inspector Interactions
btnCloseInspector.addEventListener('click', closeInspector)

window.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape') {
    if (!taskSwitcherMenu.hidden) {
      closeTaskSwitcher()
    } else if (selectedNodeId) {
      closeInspector()
    } else if (activeView === 'task') {
      returnToL1Overview()
    }
  }
})

inspectorBodyEl.addEventListener('click', async (ev) => {
  const target = ev.target as HTMLElement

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

  // Cross-bot peer task drill-in button
  const drillBtn = target.closest<HTMLButtonElement>('[data-drill-task]')
  if (drillBtn?.dataset.drillTask) {
    enterTaskL2(drillBtn.dataset.drillTask)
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

  // Jump to related node inside current L2 TaskGraph
  const jumpBtn = target.closest<HTMLButtonElement>('[data-jump-node]')
  if (jumpBtn?.dataset.jumpNode) {
    const nextId = jumpBtn.dataset.jumpNode
    openInspector(nextId)
  }
})

// Live updates from Worker & Theme changes
orca.plugin.on('graph.updated', (ev) => {
  if (isSnapshotMode) return
  if (!snapshot || ev.revision > snapshot.revision) {
    void fetchSnapshot(false)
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
    l1StatsText.textContent = '启动失败'
    l1EmptyEl.hidden = false
    l1EmptyTitleEl.textContent = '编辑器启动失败'
    l1EmptyDescEl.textContent = err instanceof Error ? err.message : String(err)
    btnEmptyShowAll.hidden = true
  }
}

void boot()
