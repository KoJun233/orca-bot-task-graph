import type {
  BotCollaborationEdge,
  BotSummary,
  BotTaskBrief,
  CrossBotRelationKind,
  GraphEdge,
  GraphNode,
  GraphSnapshot,
  NodeStatus,
  TaskGraph
} from './protocol.ts'

/**
 * Picks the highest-attention task to focus automatically when opening the 2D canvas.
 * Priority: working (运行中) -> needs_you (待拍板) -> waiting (等待中) -> most recently updated.
 */
export function pickDefaultTaskId(
  snapshot: Pick<GraphSnapshot, 'taskGraphs' | 'taskOrder'>
): string | null {
  const candidates = snapshot.taskOrder
    .map((id) => snapshot.taskGraphs[id])
    .filter((tg): tg is TaskGraph => Boolean(tg))
  if (candidates.length === 0) return null

  const statusRank = (s: NodeStatus): number => {
    if (s === 'working') return 0
    if (s === 'needs_you') return 1
    if (s === 'waiting') return 2
    return 3
  }

  const sorted = [...candidates].sort((a, b) => {
    const rDiff = statusRank(a.status) - statusRank(b.status)
    if (rDiff !== 0) return rDiff
    return b.updatedAt - a.updatedAt
  })
  return sorted[0]?.taskId ?? null
}

export const L2_NODE_WIDTH = 248
export const L2_NODE_HEIGHT = 100
export const L2_QA_NODE_WIDTH = 264
export const L2_QA_NODE_HEIGHT = 104
export const L2_TRUNK_OFFSET_X = 24

const PAD_X = 48
const PAD_Y = 44
const SPINE_COL_GAP = 54
const MAX_SPINE_COLS = 5
const WRAP_CORRIDOR_ABOVE = 26
const WRAP_CORRIDOR_BELOW = 28
const BASE_BRANCH_INDENT = 126
const BRANCH_GAP_Y = 22
const FIRST_BRANCH_GAP_Y = 26
const SUBTREE_CLEARANCE_X = 28

const WAKE_EDGE_KINDS = new Set<GraphEdge['kind']>([
  'follow_up',
  'retry',
  'sub_worker',
  'subagent',
  'cross_bot_handoff',
  'cross_bot_sync',
  'cross_bot_question'
])

export interface TaskLayoutBounds {
  width: number
  height: number
}

export interface FitBox {
  x: number
  y: number
  width: number
  height: number
}

export interface FitViewportOptions {
  mode?: 'auto' | 'fit' | 'reset100'
  padX?: number
  padTop?: number
  padBottom?: number
  minScale?: number
  maxScale?: number
}

export interface FitViewportResult {
  scale: number
  tx: number
  ty: number
  contentWidth: number
  contentHeight: number
  minX: number
  minY: number
}

/**
 * Computes optimal scale and translation strictly from the tight bounding box
 * of the actually rendered nodes + moderate breathing padding (48-64px).
 *
 * Guarantees small-to-medium graphs (3-8 nodes) fill widescreen viewports cleanly
 * at 90%-112% crisp readable scale instead of shrinking to microscopic percentages.
 */
export function computeFitViewport(
  boxes: readonly FitBox[],
  viewportWidth: number,
  viewportHeight: number,
  options: FitViewportOptions = {}
): FitViewportResult {
  if (boxes.length === 0 || viewportWidth <= 0 || viewportHeight <= 0) {
    return {
      scale: 1,
      tx: 48,
      ty: 48,
      contentWidth: 0,
      contentHeight: 0,
      minX: 0,
      minY: 0
    }
  }

  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const b of boxes) {
    minX = Math.min(minX, b.x)
    minY = Math.min(minY, b.y)
    maxX = Math.max(maxX, b.x + b.width)
    maxY = Math.max(maxY, b.y + b.height)
  }

  const contentWidth = Math.max(160, maxX - minX)
  const contentHeight = Math.max(96, maxY - minY)

  const mode = options.mode ?? 'auto'
  const padX = options.padX ?? 52
  const padTop = options.padTop ?? 48
  const padBottom = options.padBottom ?? 64
  const maxScale = options.maxScale ?? 1.12
  const minScale = options.minScale ?? (mode === 'fit' ? 0.42 : 0.72)

  const availW = Math.max(180, viewportWidth - padX * 2)
  const availH = Math.max(140, viewportHeight - padTop - padBottom)
  const rawScale = Math.min(availW / contentWidth, availH / contentHeight)

  let scale: number
  if (mode === 'reset100') {
    scale = 1.0
  } else {
    scale = Math.max(minScale, Math.min(maxScale, rawScale))
  }

  const scaledW = contentWidth * scale
  const scaledH = contentHeight * scale

  const tx =
    scaledW <= availW
      ? padX + (availW - scaledW) / 2 - minX * scale
      : padX - minX * scale
  const ty =
    scaledH <= availH
      ? padTop + (availH - scaledH) / 2 - minY * scale
      : padTop - minY * scale

  return {
    scale,
    tx,
    ty,
    contentWidth,
    contentHeight,
    minX,
    minY
  }
}

/**
 * Estimates rendered pixel width of an edge pill label (including optional `?` help badge)
 * so horizontal branch arms always fit the label cleanly without touching trunk or child card.
 */
export function estimateEdgePillWidth(label: string | undefined, withHelpIcon = true): number {
  if (!label) return 0
  let units = 0
  for (const ch of label) {
    units += ch.charCodeAt(0) > 127 ? 11.4 : 7.0
  }
  const extra = withHelpIcon ? 40 : 18
  return Math.max(withHelpIcon ? 66 : 44, Math.ceil(units + extra))
}

function branchIndentForEdge(edge: GraphEdge | undefined): number {
  const pillW = estimateEdgePillWidth(edge?.label, true)
  if (pillW === 0) return BASE_BRANCH_INDENT
  // Trunk at +24, corner radius ~10, breathing margins + arrowhead -> pillW + 44
  return Math.max(BASE_BRANCH_INDENT, L2_TRUNK_OFFSET_X + pillW + 44)
}

function horizontalSpineGapForEdge(edge: GraphEdge | undefined): number {
  if (!edge?.label) return SPINE_COL_GAP
  const pillW = estimateEdgePillWidth(edge.label, true)
  // Pill centered on horizontal line + clean breathing margins + arrowhead
  return Math.max(SPINE_COL_GAP, pillW + 28)
}

/**
 * Splits a long horizontal spine (> MAX_SPINE_COLS) into balanced rows,
 * preferring to break on unlabeled `flow` edges so `问答拍板 —追派→ 下游 Worker` pairs
 * stay unbroken on the same row whenever possible.
 */
function splitSpineIntoRows(
  spine: readonly GraphNode[],
  spineEdges: readonly GraphEdge[]
): GraphNode[][] {
  if (spine.length <= MAX_SPINE_COLS) {
    return [spine.slice()]
  }
  const rowCount = Math.ceil(spine.length / MAX_SPINE_COLS)
  const rows: GraphNode[][] = []
  let start = 0

  for (let r = 0; r < rowCount - 1; r += 1) {
    const remainingNodes = spine.length - start
    const remainingRows = rowCount - r
    const maxNextRowsCapacity = (remainingRows - 1) * MAX_SPINE_COLS
    let end = start + Math.ceil(remainingNodes / remainingRows)

    // Avoid splitting right on a `follow_up` (追派) edge if an adjacent `flow` break is valid
    const breakEdge = spineEdges[end - 1]
    if (breakEdge?.kind === 'follow_up') {
      const canExpandRight =
        end + 1 - start <= MAX_SPINE_COLS &&
        spine.length - (end + 1) >= remainingRows - 1 &&
        spineEdges[end]?.kind === 'flow'
      const canPullLeft =
        end - 1 - start >= 2 &&
        spine.length - (end - 1) <= maxNextRowsCapacity &&
        spineEdges[end - 2]?.kind === 'flow'

      if (canExpandRight) {
        end += 1
      } else if (canPullLeft) {
        end -= 1
      }
    }

    rows.push(spine.slice(start, end))
    start = end
  }

  if (start < spine.length) {
    rows.push(spine.slice(start))
  }
  return rows
}

/**
 * Deterministic Single-Task 2D DAG layout.
 *
 * Visual guarantees:
 * 1. Main execution trunk flows cleanly left-to-right (Task Root -> Workers / QA -> single sequential
 *    follow_up chains -> MR -> Active Blocker), wrapping into balanced rows when > 5 columns.
 * 2. True parallel / secondary branches (Subagent, 子 Worker, 返工, 跨 Bot 协作, or multi-branch
 *    follow_up forks) branch strictly BELOW their parent node, indented right for their edge pill.
 * 3. Zero AABB overlap across all nodes.
 * 4. Right-to-left branch placement inside each row band guarantees zero vertical trunk crossing
 *    and zero wrap-corridor collisions.
 */
export function layoutTaskGraph(nodes: GraphNode[], edges: GraphEdge[]): TaskLayoutBounds {
  if (nodes.length === 0) {
    return { width: 640, height: 360 }
  }

  for (const edge of edges) {
    delete edge.wrapTurnX
    delete edge.wrapCorridorY
  }

  const nodeMap = new Map<string, GraphNode>(nodes.map((n) => [n.id, n]))
  const flowChildren = new Map<string, { to: string; edge: GraphEdge }[]>()
  const wakeChildren = new Map<string, { to: string; edge: GraphEdge }[]>()

  for (const edge of edges) {
    if (edge.kind === 'flow') {
      const arr = flowChildren.get(edge.from) ?? []
      arr.push({ to: edge.to, edge })
      flowChildren.set(edge.from, arr)
    } else if (WAKE_EDGE_KINDS.has(edge.kind)) {
      const arr = wakeChildren.get(edge.from) ?? []
      arr.push({ to: edge.to, edge })
      wakeChildren.set(edge.from, arr)
    }
  }

  // Trace horizontal main spine starting from the task root ('item') or first node.
  // Promotes a single sequential `follow_up` continuation horizontally along the main trunk!
  const rootNode = nodes.find((n) => n.kind === 'item') ?? nodes[0]
  const placed = new Set<string>()
  const spine: GraphNode[] = []
  const spineEdges: GraphEdge[] = []

  let curr: GraphNode | undefined = rootNode
  while (curr && !placed.has(curr.id)) {
    placed.add(curr.id)
    spine.push(curr)

    const nextFlow = (flowChildren.get(curr.id) ?? []).filter((c) => !placed.has(c.to))
    if (nextFlow.length > 0) {
      const pick = nextFlow[0]
      const nextNode = nodeMap.get(pick.to)
      if (nextNode) {
        spineEdges.push(pick.edge)
        curr = nextNode
        continue
      }
    }

    // No outgoing `flow` edge: promote single sequential `follow_up` continuation along the spine
    const unplacedFollowUps = (wakeChildren.get(curr.id) ?? []).filter(
      (c) => c.edge.kind === 'follow_up' && !placed.has(c.to)
    )
    if (unplacedFollowUps.length === 1) {
      const pick = unplacedFollowUps[0]
      const nextNode = nodeMap.get(pick.to)
      if (nextNode) {
        spineEdges.push(pick.edge)
        curr = nextNode
        continue
      }
    }

    curr = undefined
  }

  const spineEdgeByPair = new Map<string, GraphEdge>()
  for (let i = 0; i < spineEdges.length; i += 1) {
    const e = spineEdges[i]
    spineEdgeByPair.set(`${e.from}->${e.to}`, e)
  }

  // Recursive subtree layout strictly below parent (nested children drop below & indent right)
  const layoutWakeSubtree = (
    nodeId: string,
    startX: number,
    startY: number
  ): { ids: string[]; maxRight: number; maxBottom: number } => {
    const node = nodeMap.get(nodeId)
    if (!node || placed.has(nodeId)) {
      return { ids: [], maxRight: startX, maxBottom: startY }
    }
    placed.add(nodeId)
    node.x = startX
    node.y = startY

    const ids: string[] = [nodeId]
    let maxRight = node.x + node.width
    let maxBottom = node.y + node.height

    const children = [
      ...(flowChildren.get(nodeId) ?? []),
      ...(wakeChildren.get(nodeId) ?? [])
    ].filter((c) => !placed.has(c.to))
    let childY = node.y + node.height + BRANCH_GAP_Y
    for (const child of children) {
      const childX = node.x + branchIndentForEdge(child.edge)
      const box = layoutWakeSubtree(child.to, childX, childY)
      ids.push(...box.ids)
      maxRight = Math.max(maxRight, box.maxRight)
      maxBottom = Math.max(maxBottom, box.maxBottom)
      childY = box.maxBottom + BRANCH_GAP_Y
    }

    return { ids, maxRight, maxBottom }
  }

  const spineRows = splitSpineIntoRows(spine, spineEdges)
  let rowTopY = PAD_Y
  let maxX = PAD_X + 300
  let maxY = PAD_Y + L2_NODE_HEIGHT

  for (let rowIdx = 0; rowIdx < spineRows.length; rowIdx += 1) {
    const rowNodes = spineRows[rowIdx]
    const rowMaxHeight = Math.max(...rowNodes.map((n) => n.height))
    let spineX = PAD_X
    let rowMaxRight = PAD_X

    for (let colIdx = 0; colIdx < rowNodes.length; colIdx += 1) {
      const sNode = rowNodes[colIdx]
      if (colIdx > 0) {
        const prevNode = rowNodes[colIdx - 1]
        const edge = spineEdgeByPair.get(`${prevNode.id}->${sNode.id}`)
        spineX += horizontalSpineGapForEdge(edge)
      }
      sNode.x = spineX
      sNode.y = rowTopY + Math.round((rowMaxHeight - sNode.height) / 2)
      spineX += sNode.width
      rowMaxRight = Math.max(rowMaxRight, sNode.x + sNode.width)
    }

    const rowSpineBottom = rowTopY + rowMaxHeight
    let rowBandBottom = rowSpineBottom

    // Place downward wake subtrees for this spine row from RIGHT TO LEFT!
    interface PlacedSpineBranch {
      trunkX: number
      minX: number
      maxRight: number
      top: number
      bottom: number
    }
    const placedBranches: PlacedSpineBranch[] = []

    for (let i = rowNodes.length - 1; i >= 0; i -= 1) {
      const sNode = rowNodes[i]
      const wakes = [
        ...(flowChildren.get(sNode.id) ?? []),
        ...(wakeChildren.get(sNode.id) ?? [])
      ].filter((c) => !placed.has(c.to))
      if (wakes.length === 0) continue

      const baseTop = rowSpineBottom + FIRST_BRANCH_GAP_Y
      const groupIds: string[] = []
      let cursorY = baseTop
      let groupMinX = Infinity
      let groupMaxRight = sNode.x + L2_TRUNK_OFFSET_X
      let groupBottom = baseTop

      for (const wake of wakes) {
        const childX = sNode.x + branchIndentForEdge(wake.edge)
        const box = layoutWakeSubtree(wake.to, childX, cursorY)
        groupIds.push(...box.ids)
        groupMinX = Math.min(groupMinX, childX)
        groupMaxRight = Math.max(groupMaxRight, box.maxRight)
        groupBottom = Math.max(groupBottom, box.maxBottom)
        cursorY = box.maxBottom + BRANCH_GAP_Y
      }

      let requiredTop = baseTop
      for (const rightBranch of placedBranches) {
        const rightLeftBound = Math.min(rightBranch.trunkX, rightBranch.minX)
        if (groupMaxRight + SUBTREE_CLEARANCE_X > rightLeftBound) {
          requiredTop = Math.max(requiredTop, rightBranch.bottom + BRANCH_GAP_Y)
        }
      }

      const deltaY = requiredTop - baseTop
      if (deltaY > 0) {
        for (const id of groupIds) {
          const n = nodeMap.get(id)
          if (n) n.y += deltaY
        }
        groupBottom += deltaY
      }

      placedBranches.push({
        trunkX: sNode.x + L2_TRUNK_OFFSET_X,
        minX: groupMinX,
        maxRight: groupMaxRight,
        top: requiredTop,
        bottom: groupBottom
      })

      rowMaxRight = Math.max(rowMaxRight, groupMaxRight)
      rowBandBottom = Math.max(rowBandBottom, groupBottom)
    }

    maxX = Math.max(maxX, rowMaxRight)
    maxY = Math.max(maxY, rowBandBottom)

    // Reserve clean return corridor between wrapped spine rows (zero node/branch crossing)
    if (rowIdx + 1 < spineRows.length) {
      const lastInRow = rowNodes[rowNodes.length - 1]
      const firstInNextRow = spineRows[rowIdx + 1][0]
      const wrapEdge = spineEdgeByPair.get(`${lastInRow.id}->${firstInNextRow.id}`)
      const corridorY = rowBandBottom + WRAP_CORRIDOR_ABOVE
      const turnX = Math.max(lastInRow.x + lastInRow.width + 22, rowMaxRight + 18)
      if (wrapEdge) {
        wrapEdge.wrapTurnX = turnX
        wrapEdge.wrapCorridorY = corridorY
      }
      maxX = Math.max(maxX, turnX + 12)
      rowTopY = corridorY + WRAP_CORRIDOR_BELOW
      maxY = Math.max(maxY, rowTopY)
    }
  }

  // Safety net: place any disconnected nodes cleanly below everything else
  const unplaced = nodes.filter((n) => !placed.has(n.id))
  if (unplaced.length > 0) {
    let ox = PAD_X
    let oy = maxY + BRANCH_GAP_Y + 12
    let rowH = 0
    for (const n of unplaced) {
      n.x = ox
      n.y = oy
      placed.add(n.id)
      ox += n.width + SPINE_COL_GAP
      rowH = Math.max(rowH, n.height)
      maxX = Math.max(maxX, n.x + n.width)
    }
    maxY = Math.max(maxY, oy + rowH)
  }

  return {
    width: Math.max(520, maxX + PAD_X),
    height: Math.max(220, maxY + PAD_Y)
  }
}

// ==================== Global 2D Topology Layout ====================

export const TOPO_NODE_WIDTH = 216
export const TOPO_BOT_HEIGHT = 68
export const TOPO_TASK_HEIGHT = 100
const TOPO_LANE_PAD_X = 10
const TOPO_LANE_PAD_Y = 10
const TOPO_TASK_GAP_Y = 14
const TOPO_BOT_TO_TASKS_GAP_Y = 18
const TOPO_ADJ_COLLAB_GAP_X = 132
const TOPO_PLAIN_GAP_X = 38
const TOPO_ROW_GAP_Y = 84
const TOPO_MAX_COLS_PER_ROW = 4

export interface TopologyNode {
  id: string
  kind: 'bot' | 'task'
  botId: string
  botName: string
  taskId?: string
  itemNumber?: number
  title: string
  subtitle?: string
  status: NodeStatus
  isCurrent: boolean
  stepCount?: number
  dispatchCount?: number
  subagentCount?: number
  crossBotCount?: number
  hasMrLink?: boolean
  updatedAt?: number
  workspaceId?: string
  workingCount?: number
  needsYouCount?: number
  waitingCount?: number
  totalVisibleItems?: number
  col: number
  row: number
  x: number
  y: number
  width: number
  height: number
}

export interface TopologyEdge {
  id: string
  from: string
  to: string
  kind: 'owns' | 'cross_bot_handoff' | 'cross_bot_sync' | 'cross_bot_question'
  crossKind?: CrossBotRelationKind
  label?: string
  subject?: string
  count: number
  isCrossBot: boolean
  fromCol: number
  toCol: number
  fromRow: number
  toRow: number
  parallelIndex: number
  parallelTotal: number
}

export interface TopologyColumnFrame {
  botId: string
  botName: string
  status: NodeStatus
  x: number
  y: number
  width: number
  height: number
}

export interface GlobalTopologyGraph {
  nodes: TopologyNode[]
  edges: TopologyEdge[]
  columns: TopologyColumnFrame[]
  bounds: TaskLayoutBounds
  activeBotCount: number
  visibleTaskCount: number
  crossEdgeCount: number
}

function filterBriefsForQuery(bot: BotSummary, query: string): BotTaskBrief[] {
  if (!query) return bot.items
  if (bot.name.toLowerCase().includes(query)) return bot.items
  return bot.items.filter((task) => {
    const hay = [
      task.title,
      task.number ? `#${task.number}` : '',
      task.currentStepLabel ?? '',
      task.searchText ?? ''
    ]
      .join(' ')
      .toLowerCase()
    return hay.includes(query)
  })
}

function crossRelationToEdgeKind(
  kind: CrossBotRelationKind
): 'cross_bot_handoff' | 'cross_bot_sync' | 'cross_bot_question' {
  if (kind === 'handoff') return 'cross_bot_handoff'
  if (kind === 'sync_back') return 'cross_bot_sync'
  return 'cross_bot_question'
}

function crossRelationText(kind: CrossBotRelationKind): string {
  if (kind === 'handoff') return '派发'
  if (kind === 'sync_back') return '回传同步'
  return '问询'
}

/**
 * Deterministic Global 2D Topology Layout:
 * Places active Bots (plus any peer Bot involved in cross-Bot collaborations) as crisp columns
 * grouped along collaboration chains, stacks each Bot's compact task cards vertically inside
 * its column lane, and routes cross-Bot collaboration edges cleanly (派发 / 回传同步 / 问询)
 * through generous inter-column corridors with zero node overlaps.
 */
export function layoutGlobalTopology(
  snapshot: GraphSnapshot,
  searchQuery = ''
): GlobalTopologyGraph {
  const q = searchQuery.trim().toLowerCase()
  const botById = new Map(snapshot.bots.map((b) => [b.id, b]))

  const matchedTasksByBot = new Map<string, BotTaskBrief[]>()
  for (const bot of snapshot.bots) {
    const matched = filterBriefsForQuery(bot, q)
    if (matched.length > 0) {
      matchedTasksByBot.set(bot.id, matched)
    }
  }

  // Determine participating bots: bots with matched tasks + peer bots in visible collaborations
  const collabBotIds = new Set<string>()
  const visibleCollabs: BotCollaborationEdge[] = []
  for (const c of snapshot.collaborations) {
    const fromVisible =
      matchedTasksByBot.has(c.fromBotId) ||
      (!q && botById.has(c.fromBotId)) ||
      (q && c.fromBotName.toLowerCase().includes(q))
    const toVisible =
      matchedTasksByBot.has(c.toBotId) ||
      (!q && botById.has(c.toBotId)) ||
      (q && c.toBotName.toLowerCase().includes(q))

    if (!q || fromVisible || toVisible) {
      visibleCollabs.push(c)
      collabBotIds.add(c.fromBotId)
      collabBotIds.add(c.toBotId)
    }
  }

  const participatingIds = new Set<string>([...matchedTasksByBot.keys(), ...collabBotIds])
  if (participatingIds.size === 0) {
    return {
      nodes: [],
      edges: [],
      columns: [],
      bounds: { width: 640, height: 360 },
      activeBotCount: 0,
      visibleTaskCount: 0,
      crossEdgeCount: 0
    }
  }

  // Build undirected adjacency among participating bots so collaborating bots stay adjacent!
  const adj = new Map<string, Set<string>>()
  const outDeg = new Map<string, number>()
  const collabPairSet = new Set<string>()
  for (const id of participatingIds) {
    adj.set(id, new Set())
  }
  for (const c of visibleCollabs) {
    if (!participatingIds.has(c.fromBotId) || !participatingIds.has(c.toBotId)) continue
    adj.get(c.fromBotId)!.add(c.toBotId)
    adj.get(c.toBotId)!.add(c.fromBotId)
    outDeg.set(c.fromBotId, (outDeg.get(c.fromBotId) ?? 0) + 1)
    const pk = [c.fromBotId, c.toBotId].sort().join('::')
    collabPairSet.add(pk)
  }

  const botPriorityRank = (id: string): number => {
    const idx = snapshot.bots.findIndex((b) => b.id === id)
    return idx === -1 ? 999 : idx
  }

  // Extract connected components and order nodes along paths inside each component
  const visited = new Set<string>()
  const components: string[][] = []

  const allSorted = [...participatingIds].sort((a, b) => {
    const aHasCollab = (adj.get(a)?.size ?? 0) > 0 ? 0 : 1
    const bHasCollab = (adj.get(b)?.size ?? 0) > 0 ? 0 : 1
    if (aHasCollab !== bHasCollab) return aHasCollab - bHasCollab
    return botPriorityRank(a) - botPriorityRank(b)
  })

  for (const seed of allSorted) {
    if (visited.has(seed)) continue
    // BFS to gather component members
    const compMembers: string[] = []
    const queue = [seed]
    const seen = new Set<string>([seed])
    while (queue.length > 0) {
      const curr = queue.shift()!
      compMembers.push(curr)
      for (const nb of adj.get(curr) ?? []) {
        if (!seen.has(nb)) {
          seen.add(nb)
          queue.push(nb)
        }
      }
    }

    // Order component members along path starting from lowest-degree outgoing node
    const ordered: string[] = []
    const compVisited = new Set<string>()
    while (compVisited.size < compMembers.length) {
      const nextStart = compMembers
        .filter((id) => !compVisited.has(id))
        .sort((a, b) => {
          const degDiff = (adj.get(a)?.size ?? 0) - (adj.get(b)?.size ?? 0)
          if (degDiff !== 0) return degDiff
          const outDiff = (outDeg.get(b) ?? 0) - (outDeg.get(a) ?? 0)
          if (outDiff !== 0) return outDiff
          return botPriorityRank(a) - botPriorityRank(b)
        })[0]

      let curr: string | undefined = nextStart
      while (curr && !compVisited.has(curr)) {
        compVisited.add(curr)
        visited.add(curr)
        ordered.push(curr)
        const nextNb = [...(adj.get(curr) ?? [])]
          .filter((n) => !compVisited.has(n))
          .sort((a, b) => {
            const degDiff = (adj.get(a)?.size ?? 0) - (adj.get(b)?.size ?? 0)
            if (degDiff !== 0) return degDiff
            return botPriorityRank(a) - botPriorityRank(b)
          })[0]
        curr = nextNb
      }
    }
    components.push(ordered)
  }

  // Pack components into rows (keep connected clusters on the same row whenever <= 5 bots)
  const rows: string[][] = []
  let currentRow: string[] = []
  for (const comp of components) {
    if (comp.length > TOPO_MAX_COLS_PER_ROW) {
      if (currentRow.length > 0) {
        rows.push(currentRow)
        currentRow = []
      }
      if (comp.length <= 5) {
        rows.push(comp)
      } else {
        for (let i = 0; i < comp.length; i += TOPO_MAX_COLS_PER_ROW) {
          rows.push(comp.slice(i, i + TOPO_MAX_COLS_PER_ROW))
        }
      }
    } else if (currentRow.length + comp.length > TOPO_MAX_COLS_PER_ROW && currentRow.length > 0) {
      rows.push(currentRow)
      currentRow = [...comp]
    } else {
      currentRow.push(...comp)
    }
  }
  if (currentRow.length > 0) rows.push(currentRow)

  const nodes: TopologyNode[] = []
  const edges: TopologyEdge[] = []
  const columns: TopologyColumnFrame[] = []
  const nodeMap = new Map<string, TopologyNode>()

  const hasUpperSkyway = rows.some((row) =>
    visibleCollabs.some((c) => {
      const a = row.indexOf(c.fromBotId)
      const b = row.indexOf(c.toBotId)
      return a !== -1 && b !== -1 && Math.abs(a - b) > 1
    })
  )

  let cursorY = PAD_Y + (hasUpperSkyway ? 48 : 8)
  let maxX = PAD_X + 360
  let maxY = cursorY + 180
  let visibleTaskCount = 0

  rows.forEach((rowBots, rowIdx) => {
    let cursorX = PAD_X + TOPO_LANE_PAD_X
    let rowBottomY = cursorY

    rowBots.forEach((botId, colIdx) => {
      if (colIdx > 0) {
        const prevBotId = rowBots[colIdx - 1]
        const pairKey = [prevBotId, botId].sort().join('::')
        const gap = collabPairSet.has(pairKey) ? TOPO_ADJ_COLLAB_GAP_X : TOPO_PLAIN_GAP_X
        cursorX += gap
      }

      const bot = botById.get(botId)
      const botName = bot?.name ?? `Bot ${botId.slice(0, 6)}`
      const tasks = matchedTasksByBot.get(botId) ?? []
      const botNodeId = `bot:${botId}`

      const botStatus: NodeStatus = bot?.status ?? 'idle'
      const countParts: string[] = []
      if ((bot?.workingCount ?? 0) > 0) countParts.push(`${bot!.workingCount} 运行`)
      if ((bot?.needsYouCount ?? 0) > 0) countParts.push(`${bot!.needsYouCount} 待拍板`)
      if ((bot?.waitingCount ?? 0) > 0) countParts.push(`${bot!.waitingCount} 等待`)
      if (countParts.length === 0) {
        countParts.push(tasks.length > 0 ? `${tasks.length} 项任务` : '协作待命')
      }

      const botNode: TopologyNode = {
        id: botNodeId,
        kind: 'bot',
        botId,
        botName,
        title: botName,
        subtitle: countParts.join(' · '),
        status: botStatus,
        isCurrent: botStatus === 'working' || botStatus === 'needs_you',
        workspaceId: bot?.workspaceId,
        workingCount: bot?.workingCount ?? 0,
        needsYouCount: bot?.needsYouCount ?? 0,
        waitingCount: bot?.waitingCount ?? 0,
        totalVisibleItems: tasks.length,
        col: colIdx,
        row: rowIdx,
        x: cursorX,
        y: cursorY,
        width: TOPO_NODE_WIDTH,
        height: TOPO_BOT_HEIGHT
      }
      nodes.push(botNode)
      nodeMap.set(botNodeId, botNode)

      let taskY = cursorY + TOPO_BOT_HEIGHT + TOPO_BOT_TO_TASKS_GAP_Y
      let colBottom = cursorY + TOPO_BOT_HEIGHT

      for (const task of tasks) {
        visibleTaskCount += 1
        const taskNode: TopologyNode = {
          id: task.taskId,
          kind: 'task',
          botId,
          botName,
          taskId: task.taskId,
          itemNumber: task.number,
          title: task.title,
          subtitle: task.currentStepLabel,
          status: task.status,
          isCurrent: task.status === 'working' || task.status === 'needs_you',
          stepCount: task.stepCount,
          dispatchCount: task.dispatchCount,
          subagentCount: task.subagentCount,
          crossBotCount: task.crossBotCount,
          hasMrLink: task.hasMrLink,
          updatedAt: task.updatedAt,
          workspaceId: task.workspaceId,
          col: colIdx,
          row: rowIdx,
          x: cursorX,
          y: taskY,
          width: TOPO_NODE_WIDTH,
          height: TOPO_TASK_HEIGHT
        }
        nodes.push(taskNode)
        nodeMap.set(task.taskId, taskNode)

        edges.push({
          id: `topo-owns:${botNodeId}->${task.taskId}`,
          from: botNodeId,
          to: task.taskId,
          kind: 'owns',
          count: 1,
          isCrossBot: false,
          fromCol: colIdx,
          toCol: colIdx,
          fromRow: rowIdx,
          toRow: rowIdx,
          parallelIndex: 0,
          parallelTotal: 1
        })

        colBottom = taskY + TOPO_TASK_HEIGHT
        taskY += TOPO_TASK_HEIGHT + TOPO_TASK_GAP_Y
      }

      columns.push({
        botId,
        botName,
        status: botStatus,
        x: cursorX - TOPO_LANE_PAD_X,
        y: cursorY - TOPO_LANE_PAD_Y,
        width: TOPO_NODE_WIDTH + TOPO_LANE_PAD_X * 2,
        height: colBottom - cursorY + TOPO_LANE_PAD_Y * 2
      })

      maxX = Math.max(maxX, cursorX + TOPO_NODE_WIDTH + TOPO_LANE_PAD_X)
      rowBottomY = Math.max(rowBottomY, colBottom + TOPO_LANE_PAD_Y)
      cursorX += TOPO_NODE_WIDTH + TOPO_LANE_PAD_X * 2
    })

    maxY = Math.max(maxY, rowBottomY)
    cursorY = rowBottomY + TOPO_ROW_GAP_Y
  })

  // Build deduplicated cross-Bot collaboration edges cleanly linking tasks (or Bot hub fallback)
  interface RawTopoCross {
    from: string
    to: string
    kind: CrossBotRelationKind
    count: number
    subject: string
    latestAt: number
  }
  const crossDedup = new Map<string, RawTopoCross>()

  for (const c of visibleCollabs) {
    const links =
      c.taskLinks && c.taskLinks.length > 0
        ? c.taskLinks
        : [
            {
              fromTaskId: c.fromTaskId,
              toTaskId: c.toTaskId,
              subject: c.latestSubject,
              count: c.count,
              latestAt: c.latestAt
            }
          ]

    for (const lnk of links) {
      const fromId =
        lnk.fromTaskId && nodeMap.has(lnk.fromTaskId) ? lnk.fromTaskId : `bot:${c.fromBotId}`
      const toId = lnk.toTaskId && nodeMap.has(lnk.toTaskId) ? lnk.toTaskId : `bot:${c.toBotId}`
      if (!nodeMap.has(fromId) || !nodeMap.has(toId) || fromId === toId) continue

      const key = `${fromId}->${toId}:${c.kind}`
      const existing = crossDedup.get(key)
      if (existing) {
        existing.count += lnk.count
        if (lnk.latestAt >= existing.latestAt) {
          existing.latestAt = lnk.latestAt
          existing.subject = lnk.subject
        }
      } else {
        crossDedup.set(key, {
          from: fromId,
          to: toId,
          kind: c.kind,
          count: lnk.count,
          subject: lnk.subject,
          latestAt: lnk.latestAt
        })
      }
    }
  }

  // Count parallel edges per unordered endpoint pair so curves separate cleanly
  const unorderedTotals = new Map<string, number>()
  const unorderedCursor = new Map<string, number>()
  const crossList = [...crossDedup.values()]
  for (const item of crossList) {
    const pk = [item.from, item.to].sort().join('::')
    unorderedTotals.set(pk, (unorderedTotals.get(pk) ?? 0) + 1)
  }

  let crossEdgeCount = 0
  for (const item of crossList) {
    const fromNode = nodeMap.get(item.from)!
    const toNode = nodeMap.get(item.to)!
    const pk = [item.from, item.to].sort().join('::')
    const pIdx = unorderedCursor.get(pk) ?? 0
    unorderedCursor.set(pk, pIdx + 1)
    const pTotal = unorderedTotals.get(pk) ?? 1

    const baseLabel = crossRelationText(item.kind)
    const label = item.count > 1 ? `${baseLabel} ×${item.count}` : baseLabel
    edges.push({
      id: `topo-cross:${item.from}->${item.to}:${item.kind}`,
      from: item.from,
      to: item.to,
      kind: crossRelationToEdgeKind(item.kind),
      crossKind: item.kind,
      label,
      subject: item.subject,
      count: item.count,
      isCrossBot: true,
      fromCol: fromNode.col,
      toCol: toNode.col,
      fromRow: fromNode.row,
      toRow: toNode.row,
      parallelIndex: pIdx,
      parallelTotal: pTotal
    })
    crossEdgeCount += 1
  }

  return {
    nodes,
    edges,
    columns,
    bounds: {
      width: Math.max(560, maxX + PAD_X),
      height: Math.max(280, maxY + PAD_Y)
    },
    activeBotCount: participatingIds.size,
    visibleTaskCount,
    crossEdgeCount
  }
}
