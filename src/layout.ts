import type {
  BotCollaborationEdge,
  BotSummary,
  BotTaskBrief,
  CrossBotRelationKind,
  GraphEdge,
  GraphNode,
  GraphSnapshot,
  NodeStatus,
  QaDisplayMode,
  SpineWrapMode,
  TaskGraph,
  TimelineEntry,
  WorkerContainerItem,
  WorkerGroupingMode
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
export const L2_QA_NODE_WIDTH = 96
export const L2_QA_NODE_HEIGHT = 36
export const L2_QA_EXPANDED_WIDTH = 264
export const L2_QA_EXPANDED_HEIGHT = 104
export const L2_WORKER_CONTAINER_WIDTH = 356
export const L2_CONTAINER_HEADER_H = 46
export const L2_CONTAINER_PAD_TOP = 10
export const L2_CONTAINER_PAD_BOTTOM = 12
export const L2_CONTAINER_STEP_H = 36
export const L2_CONTAINER_STEP_GAP = 12
export const L2_CONTAINER_QA_COMPACT_H = 28
export const L2_CONTAINER_QA_EXPANDED_H = 76
export const L2_CONTAINER_QA_CONN_GAP = 8
export const L2_TRUNK_OFFSET_X = 24
export const DEFAULT_MAX_ROW_WIDTH = 1240
export const QA_SPINE_GAP = 28

const PAD_X = 48
const PAD_Y = 44
const SPINE_COL_GAP = 54
const WRAP_CORRIDOR_ABOVE = 19
const WRAP_CORRIDOR_BELOW = 19
const BASE_BRANCH_INDENT = 126
const BRANCH_GAP_Y = 22
const FIRST_BRANCH_GAP_Y = 26
const SUBTREE_CLEARANCE_X = 28

export interface TaskLayoutOptions {
  maxRowWidth?: number
  wrapMode?: SpineWrapMode
  qaDisplay?: QaDisplayMode
}

export interface DisplayTaskGraphOptions extends TaskLayoutOptions {
  workerGrouping?: WorkerGroupingMode
}

/**
 * Computes exact pixel height for a grouped multi-round Worker Container box so its rendered
 * vertical stack of steps and interleaved Q&A pills has zero overflow and zero internal scrollbars.
 */
export function computeWorkerContainerHeight(
  items: readonly WorkerContainerItem[],
  qaDisplay: QaDisplayMode = 'compact'
): number {
  if (items.length === 0) return L2_NODE_HEIGHT
  const qaH = qaDisplay === 'expanded' ? L2_CONTAINER_QA_EXPANDED_H : L2_CONTAINER_QA_COMPACT_H
  let h = L2_CONTAINER_HEADER_H + L2_CONTAINER_PAD_TOP + L2_CONTAINER_PAD_BOTTOM + 4
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i]
    h += item.kind === 'step' ? L2_CONTAINER_STEP_H : qaH
    if (i < items.length - 1) {
      const next = items[i + 1]
      h +=
        item.kind === 'qa' || next.kind === 'qa'
          ? L2_CONTAINER_QA_CONN_GAP
          : L2_CONTAINER_STEP_GAP
    }
  }
  return Math.max(L2_NODE_HEIGHT, h)
}

/**
 * Computes compact pill button width for `kind === 'qa'` nodes (~96~132px) based on state & round count.
 */
export function computeQaNodeWidth(
  qaStatus: 'answered' | 'pending',
  roundCount = 1
): number {
  const count = Math.max(1, Math.round(roundCount))
  if (qaStatus === 'pending') {
    if (count <= 1) return 106
    return count >= 10 ? 132 : 124
  }
  if (count <= 1) return 96
  return count >= 10 ? 124 : 114
}

/**
 * Computes the adaptive horizontal pixel budget for spine wrapping from the stable canvas stage width.
 */
export function computeCanvasMaxRowWidth(stageWidth: number): number {
  if (!Number.isFinite(stageWidth) || stageWidth <= 0) {
    return DEFAULT_MAX_ROW_WIDTH
  }
  const padX = stageWidth < 960 ? 28 : 32
  return Math.max(620, Math.min(1760, Math.round(stageWidth - padX * 2)))
}

/**
 * Suppresses redundant `追派 ?` edge pill labels directly following a `qa` pill button
 * (the orange follow_up arrow itself stays, while pure Worker -> Worker follow_ups keep `追派 ?`).
 */
export function shouldShowEdgeLabel(
  edge: Pick<GraphEdge, 'kind' | 'label'>,
  fromNode?: Pick<GraphNode, 'kind'>
): boolean {
  if (!edge.label) return false
  if (edge.kind === 'follow_up' && fromNode?.kind === 'qa') return false
  return true
}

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

function horizontalSpineGapForEdge(
  edge: GraphEdge | undefined,
  fromNode?: Pick<GraphNode, 'kind'>,
  toNode?: Pick<GraphNode, 'kind'>
): number {
  if (edge && shouldShowEdgeLabel(edge, fromNode)) {
    const pillW = estimateEdgePillWidth(edge.label, true)
    // Pill centered on horizontal line + clean breathing margins + arrowhead
    return Math.max(SPINE_COL_GAP, pillW + 20)
  }
  if (fromNode?.kind === 'qa' || toNode?.kind === 'qa') {
    return QA_SPINE_GAP
  }
  return SPINE_COL_GAP
}

/**
 * Packs a contiguous spine slice `[segStart .. segEnd]` into balanced rows that never exceed
 * `maxRowWidth`, avoiding QA-only rows, row-start QA orphans (inside viewport mode), 1-card orphan
 * rows, and unnecessary splits across `QA → follow_up → Worker`.
 */
function packSpineSliceByWidth(
  spine: readonly GraphNode[],
  spineEdges: readonly GraphEdge[],
  gaps: readonly number[],
  segStart: number,
  segEnd: number,
  maxRowWidth: number,
  options: { allowFirstNodeQa?: boolean } = {}
): GraphNode[][] {
  const len = segEnd - segStart + 1
  if (len <= 0) return []
  if (len === 1) return [[spine[segStart]]]

  const budget = Math.max(320, Math.round(maxRowWidth))

  const prefixWidth = new Array<number>(len + 1).fill(0)
  const prefixGap = new Array<number>(len).fill(0)
  const prefixNonQa = new Array<number>(len + 1).fill(0)
  for (let i = 0; i < len; i += 1) {
    const node = spine[segStart + i]
    prefixWidth[i + 1] = prefixWidth[i] + node.width
    prefixNonQa[i + 1] = prefixNonQa[i] + (node.kind === 'qa' ? 0 : 1)
    if (i < len - 1) {
      prefixGap[i + 1] = prefixGap[i] + gaps[segStart + i]
    }
  }

  const rowWidth = (l: number, r: number): number =>
    prefixWidth[r + 1] - prefixWidth[l] + (prefixGap[r] - prefixGap[l])
  const nonQaCount = (l: number, r: number): number => prefixNonQa[r + 1] - prefixNonQa[l]

  const totalWidth = rowWidth(0, len - 1)
  if (totalWidth <= budget) {
    return [spine.slice(segStart, segEnd + 1)]
  }

  const hasAnyNonQa = prefixNonQa[len] > 0
  const allowFirstNodeQa = options.allowFirstNodeQa ?? false

  const runDp = (requireNonQaPerRow: boolean, forbidRowStartQa: boolean): GraphNode[][] | null => {
    const minRows = new Array<number>(len + 1).fill(Infinity)
    minRows[0] = 0

    for (let r = 0; r < len; r += 1) {
      for (let l = r; l >= 0; l -= 1) {
        if (minRows[l] === Infinity) continue
        const w = rowWidth(l, r)
        if (l < r && w > budget) break
        if (requireNonQaPerRow && nonQaCount(l, r) === 0) continue
        if (forbidRowStartQa && l > 0 && spine[segStart + l].kind === 'qa') continue
        if (minRows[l] + 1 < minRows[r + 1]) {
          minRows[r + 1] = minRows[l] + 1
        }
      }
    }

    const rowCount = minRows[len]
    if (!Number.isFinite(rowCount) || rowCount <= 0) return null

    const targetW = Math.min(budget, Math.round(totalWidth / rowCount))
    const dp: Array<Array<{ cost: number; prev: number } | null>> = Array.from(
      { length: rowCount + 1 },
      () => new Array<{ cost: number; prev: number } | null>(len + 1).fill(null)
    )
    dp[0][0] = { cost: 0, prev: -1 }

    for (let k = 1; k <= rowCount; k += 1) {
      for (let r = 0; r < len; r += 1) {
        for (let l = r; l >= 0; l -= 1) {
          const prevState = dp[k - 1][l]
          if (!prevState) continue
          const w = rowWidth(l, r)
          if (l < r && w > budget) break
          const nq = nonQaCount(l, r)
          if (requireNonQaPerRow && nq === 0) continue
          if (forbidRowStartQa && l > 0 && spine[segStart + l].kind === 'qa') continue

          let penalty = 0
          // Avoid lonely 1-card rows when budget easily fits 2+ cards
          if (requireNonQaPerRow && nq === 1 && budget >= 560) {
            const isFirstDecisionQaRow = allowFirstNodeQa && l === 0 && spine[segStart].kind === 'qa'
            if (!isFirstDecisionQaRow) {
              penalty += l === 0 ? 120_000 : r === len - 1 ? 80_000 : 90_000
            }
          }
          // Break edge aesthetics
          if (l > 0) {
            const globalBreakIdx = segStart + l - 1
            const breakEdge = spineEdges[globalBreakIdx]
            const prevNode = spine[globalBreakIdx]
            const currNode = spine[globalBreakIdx + 1]
            if (prevNode.kind === 'qa' && breakEdge?.kind === 'follow_up') {
              penalty += 25_000
            } else if (currNode.kind === 'qa') {
              penalty += 35_000
            } else if (breakEdge?.kind === 'follow_up') {
              penalty += 3_000
            }
          }
          const diff = targetW - w
          const balanceCost = (diff * diff) / 30
          const candCost = prevState.cost + penalty + balanceCost
          const existing = dp[k][r + 1]
          if (!existing || candCost < existing.cost) {
            dp[k][r + 1] = { cost: candCost, prev: l }
          }
        }
      }
    }

    if (!dp[rowCount][len]) return null
    const rows: GraphNode[][] = []
    let cur = len
    for (let k = rowCount; k >= 1; k -= 1) {
      const state = dp[k][cur]
      if (!state) return null
      rows.unshift(spine.slice(segStart + state.prev, segStart + cur))
      cur = state.prev
    }
    return rows
  }

  // Pass 1: Strict (every row has >= 1 non-QA card, no wrapped row starts with a QA pill, every row <= budget)
  if (hasAnyNonQa) {
    const strict = runDp(true, true)
    if (strict) return strict
    // Pass 2: Relax row-start QA only if pathologically narrow budget makes Pass 1 impossible
    const relaxedStart = runDp(true, false)
    if (relaxedStart) return relaxedStart
  }

  // Pass 3: All-QA slice or extreme single-card budget fallback
  const fallback = runDp(false, false)
  if (fallback) return fallback

  // Safety net: greedy width packing (never loses a node)
  const greedy: GraphNode[][] = []
  let row: GraphNode[] = [spine[segStart]]
  let curW = spine[segStart].width
  for (let i = 1; i < len; i += 1) {
    const node = spine[segStart + i]
    const nextW = curW + gaps[segStart + i - 1] + node.width
    if (nextW > budget && row.length > 0) {
      greedy.push(row)
      row = [node]
      curW = node.width
    } else {
      row.push(node)
      curW = nextW
    }
  }
  if (row.length > 0) greedy.push(row)
  return greedy
}

/**
 * Splits a horizontal spine into rows according to `wrapMode`:
 * - `'none'` (default): keeps the entire external spine on 1 crisp horizontal row without U-turn wraps.
 * - `'decision'`: starts a new row at every non-root `kind === 'qa'` node that triggers downstream
 *   execution work, with automatic `maxRowWidth` fallback wrapping inside over-wide stages.
 * - `'viewport'`: packs the entire spine adaptively to `maxRowWidth`, keeping QA pills off row starts
 *   and preventing QA-only rows (unless the entire spine consists only of QA nodes).
 */
function splitSpineIntoRows(
  spine: readonly GraphNode[],
  spineEdges: readonly GraphEdge[],
  maxRowWidth: number,
  wrapMode: SpineWrapMode
): GraphNode[][] {
  const n = spine.length
  if (n <= 1 || wrapMode === 'none') {
    return n === 0 ? [] : [spine.slice()]
  }

  const gaps: number[] = []
  for (let i = 0; i < n - 1; i += 1) {
    gaps.push(horizontalSpineGapForEdge(spineEdges[i], spine[i], spine[i + 1]))
  }

  if (wrapMode === 'viewport') {
    return packSpineSliceByWidth(spine, spineEdges, gaps, 0, n - 1, maxRowWidth)
  }

  // Decision-stage wrapping: every non-root QA node that triggers downstream execution work
  // begins a fresh row at column 0 (never splitting consecutive QA -> QA onto separate QA-only rows,
  // and keeping trailing post-MR / terminal QAs gracefully at the tail unless the row overflows).
  const hasDownstreamExecution = (idx: number): boolean => {
    for (let j = idx + 1; j < n; j += 1) {
      if (spine[j].kind === 'worker') return true
    }
    return false
  }
  const segments: Array<{ start: number; end: number }> = []
  let segStart = 0
  for (let i = 1; i < n - 1; i += 1) {
    if (spine[i].kind === 'qa' && spine[i - 1].kind !== 'qa' && hasDownstreamExecution(i)) {
      segments.push({ start: segStart, end: i - 1 })
      segStart = i
    }
  }
  segments.push({ start: segStart, end: n - 1 })

  const rows: GraphNode[][] = []
  for (const seg of segments) {
    const packed = packSpineSliceByWidth(
      spine,
      spineEdges,
      gaps,
      seg.start,
      seg.end,
      maxRowWidth,
      { allowFirstNodeQa: spine[seg.start].kind === 'qa' }
    )
    rows.push(...packed)
  }
  return rows
}

/**
 * Deterministic Single-Task 2D DAG layout.
 *
 * Visual guarantees:
 * 1. Main execution trunk flows cleanly left-to-right (Task Root -> Workers / compact QA pills ->
 *    single sequential follow_up chains -> MR -> Active Blocker), wrapping adaptively to `maxRowWidth`.
 * 2. True parallel / secondary branches (Subagent, 子 Worker, 返工, 跨 Bot 协作, or multi-branch
 *    follow_up forks) branch strictly BELOW their parent node, indented right for their edge pill.
 * 3. Zero AABB overlap across all nodes; compact QA pills stay vertically centered on row midlines.
 * 4. Right-to-left branch placement inside each row band guarantees zero vertical trunk crossing
 *    and zero wrap-corridor collisions.
 */
export function layoutTaskGraph(
  nodes: GraphNode[],
  edges: GraphEdge[],
  options?: TaskLayoutOptions
): TaskLayoutBounds {
  if (nodes.length === 0) {
    return { width: 640, height: 360 }
  }

  if (options?.qaDisplay) {
    for (const node of nodes) {
      if (node.kind === 'qa') {
        if (options.qaDisplay === 'expanded') {
          node.width = L2_QA_EXPANDED_WIDTH
          node.height = L2_QA_EXPANDED_HEIGHT
        } else {
          const qaStatus = node.qaStatus ?? (node.status === 'needs_you' ? 'pending' : 'answered')
          const roundCount = node.qaRounds?.length ?? node.eventCount ?? 1
          node.width = computeQaNodeWidth(qaStatus, roundCount)
          node.height = L2_QA_NODE_HEIGHT
        }
      } else if (node.isWorkerContainer && node.containerItems) {
        node.width = L2_WORKER_CONTAINER_WIDTH
        node.height = computeWorkerContainerHeight(node.containerItems, options.qaDisplay)
      }
    }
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

  const maxRowWidth =
    options?.maxRowWidth !== undefined && Number.isFinite(options.maxRowWidth)
      ? options.maxRowWidth
      : DEFAULT_MAX_ROW_WIDTH
  const wrapMode: SpineWrapMode = options?.wrapMode ?? 'none'
  const spineRows = splitSpineIntoRows(spine, spineEdges, maxRowWidth, wrapMode)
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
        spineX += horizontalSpineGapForEdge(edge, prevNode, sNode)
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
      const turnX = Math.max(lastInRow.x + lastInRow.width + 20, rowMaxRight + 16)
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

function summarizeWorkerContainerStatus(steps: readonly GraphNode[]): NodeStatus {
  if (steps.some((s) => s.status === 'working')) return 'working'
  if (steps.some((s) => s.status === 'needs_you')) return 'needs_you'
  if (steps.some((s) => s.status === 'waiting')) return 'waiting'
  const last = steps[steps.length - 1]
  if (last?.status === 'failed') return 'failed'
  if (last?.status === 'canceled') return 'canceled'
  if (steps.every((s) => s.status === 'done')) return 'done'
  return last?.status ?? 'done'
}

/**
 * Pure, lossless display projection from a canonical TaskGraph:
 * - `workerGrouping: 'grouped'` (default): merges consecutive multi-round iterations belonging to
 *   the same physical Worker (`workerGroupKey`) into a single vertical Worker Container box with
 *   interleaved inter-round Q&A pill buttons, while keeping single-round Workers as regular cards
 *   and preserving all distinct Workers, Sub-workers, Subagents, and Cross-Bot branches externally.
 * - `workerGrouping: 'flat'`: keeps every round as an individual step card on the 2D canvas.
 * Never mutates the input `baseGraph`, so switching any display option is instant and lossless.
 */
export function buildDisplayTaskGraph(
  baseGraph: TaskGraph,
  options: DisplayTaskGraphOptions = {}
): TaskGraph {
  const workerGrouping: WorkerGroupingMode = options.workerGrouping ?? 'grouped'
  const qaDisplay: QaDisplayMode = options.qaDisplay ?? 'compact'
  const wrapMode: SpineWrapMode = options.wrapMode ?? 'none'
  const maxRowWidth =
    options.maxRowWidth !== undefined && Number.isFinite(options.maxRowWidth)
      ? options.maxRowWidth
      : DEFAULT_MAX_ROW_WIDTH

  if (workerGrouping === 'flat') {
    const clonedNodes: GraphNode[] = baseGraph.nodes.map((n) => ({ ...n }))
    const clonedEdges: GraphEdge[] = baseGraph.edges.map((e) => ({ ...e }))
    const bounds = layoutTaskGraph(clonedNodes, clonedEdges, {
      maxRowWidth,
      wrapMode,
      qaDisplay
    })
    return {
      ...baseGraph,
      nodes: clonedNodes,
      edges: clonedEdges,
      bounds
    }
  }

  const baseNodeMap = new Map<string, GraphNode>(baseGraph.nodes.map((n) => [n.id, n]))
  const outEdgesByNode = new Map<string, GraphEdge[]>()
  const inEdgesByNode = new Map<string, GraphEdge[]>()
  for (const e of baseGraph.edges) {
    const outs = outEdgesByNode.get(e.from) ?? []
    outs.push(e)
    outEdgesByNode.set(e.from, outs)
    const ins = inEdgesByNode.get(e.to) ?? []
    ins.push(e)
    inEdgesByNode.set(e.to, ins)
  }

  // 1. Group worker nodes by their canonical physical Worker identity (`workerGroupKey`)
  const workersByGroup = new Map<string, GraphNode[]>()
  for (const node of baseGraph.nodes) {
    if (node.kind !== 'worker') continue
    const key = node.workerGroupKey ?? `wg:${node.dispatchId ?? node.id}`
    const arr = workersByGroup.get(key) ?? []
    arr.push(node)
    workersByGroup.set(key, arr)
  }

  // Only multi-round Workers (>= 2 steps) become vertical Worker Container boxes;
  // single-round Workers remain clean regular cards with zero extra chrome.
  const multiGroups = new Map<string, GraphNode[]>()
  const workerToGroupKey = new Map<string, string>()
  for (const [gKey, members] of workersByGroup.entries()) {
    if (members.length < 2) continue
    const sorted = [...members].sort((a, b) => {
      const tDiff = (a.startedAt ?? 0) - (b.startedAt ?? 0)
      if (tDiff !== 0) return tDiff
      return baseGraph.nodes.indexOf(a) - baseGraph.nodes.indexOf(b)
    })
    multiGroups.set(gKey, sorted)
    for (const m of sorted) {
      workerToGroupKey.set(m.id, gKey)
    }
  }

  if (multiGroups.size === 0) {
    const clonedNodes: GraphNode[] = baseGraph.nodes.map((n) => ({ ...n }))
    const clonedEdges: GraphEdge[] = baseGraph.edges.map((e) => ({ ...e }))
    const bounds = layoutTaskGraph(clonedNodes, clonedEdges, {
      maxRowWidth,
      wrapMode,
      qaDisplay
    })
    return {
      ...baseGraph,
      nodes: clonedNodes,
      edges: clonedEdges,
      bounds
    }
  }

  // 2. Identify inter-round Q&A nodes strictly between two steps of the SAME Worker group
  const qaToGroupKey = new Map<string, string>()
  const qaAfterStepId = new Map<string, GraphNode[]>()

  for (const node of baseGraph.nodes) {
    if (node.kind !== 'qa') continue
    const ins = inEdgesByNode.get(node.id) ?? []
    const outs = outEdgesByNode.get(node.id) ?? []
    if (ins.length === 0 || outs.length === 0) continue

    // Check if ALL incoming & outgoing spine endpoints belong to the SAME multi-round Worker group
    const inGroupKeys = new Set<string>()
    let prevStepId: string | undefined
    for (const ie of ins) {
      const gk = workerToGroupKey.get(ie.from)
      if (gk) {
        inGroupKeys.add(gk)
        prevStepId = ie.from
      } else {
        inGroupKeys.add(`__ext:${ie.from}`)
      }
    }
    const outGroupKeys = new Set<string>()
    for (const oe of outs) {
      const gk = workerToGroupKey.get(oe.to)
      if (gk) outGroupKeys.add(gk)
      else outGroupKeys.add(`__ext:${oe.to}`)
    }

    if (inGroupKeys.size === 1 && outGroupKeys.size === 1) {
      const [inGk] = inGroupKeys
      const [outGk] = outGroupKeys
      if (inGk === outGk && multiGroups.has(inGk) && prevStepId) {
        qaToGroupKey.set(node.id, inGk)
        const arr = qaAfterStepId.get(prevStepId) ?? []
        arr.push(node)
        qaAfterStepId.set(prevStepId, arr)
      }
    }
  }

  // 3. Build each Worker Container Node & inner->container ID mapping
  const innerToContainerId = new Map<string, string>()
  const containerByGroupKey = new Map<string, GraphNode>()

  for (const [gKey, steps] of multiGroups.entries()) {
    const containerId = `wcontainer:${gKey}`
    const items: WorkerContainerItem[] = []
    let stepIndex = 0
    for (const step of steps) {
      stepIndex += 1
      innerToContainerId.set(step.id, containerId)
      items.push({
        kind: 'step',
        index: stepIndex,
        nodeId: step.id,
        node: { ...step }
      })
      const attachedQas = qaAfterStepId.get(step.id) ?? []
      for (const qa of attachedQas) {
        innerToContainerId.set(qa.id, containerId)
        items.push({
          kind: 'qa',
          nodeId: qa.id,
          node: { ...qa }
        })
      }
    }

    const firstStep = steps[0]
    const lastStep = steps[steps.length - 1]
    const overallStatus = summarizeWorkerContainerStatus(steps)
    const groupLabel = steps.find((s) => s.workerGroupLabel)?.workerGroupLabel
    const model = [...steps].reverse().find((s) => s.model)?.model
    const agent = [...steps].reverse().find((s) => s.agent)?.agent
    const terminalId = [...steps].reverse().find((s) => s.terminalId)?.terminalId
    const workspaceId = [...steps].reverse().find((s) => s.workspaceId)?.workspaceId

    const stepDurSum = steps.reduce((sum, s) => sum + (s.durationMs ?? 0), 0)
    const spanMs =
      firstStep.startedAt !== undefined && (lastStep.endedAt ?? lastStep.updatedAt) !== undefined
        ? Math.max(0, (lastStep.endedAt ?? lastStep.updatedAt)! - firstStep.startedAt)
        : undefined
    const durationMs = stepDurSum > 0 ? stepDurSum : spanMs

    const mergedTimeline: TimelineEntry[] = []
    for (const item of items) {
      if (item.kind === 'step') {
        mergedTimeline.push({
          id: `wc-step:${item.nodeId}`,
          kind: item.node.status,
          actorLabel: `第 ${item.index} 轮`,
          summary: item.node.title,
          detail: item.node.summary !== item.node.title ? item.node.summary : undefined,
          at: item.node.startedAt ?? item.node.updatedAt ?? 0
        })
      } else {
        const qaRoundsCnt = item.node.qaRounds?.length ?? item.node.eventCount ?? 1
        mergedTimeline.push({
          id: `wc-qa:${item.nodeId}`,
          kind: 'qa_answer',
          actorLabel: '问答拍板',
          summary: qaRoundsCnt > 1 ? `决策问答 ×${qaRoundsCnt} 轮` : item.node.title,
          detail: item.node.qaAnswerPreview,
          at: item.node.updatedAt ?? item.node.startedAt ?? 0
        })
      }
    }

    const containerNode: GraphNode = {
      id: containerId,
      kind: 'worker',
      milestoneKind: 'worker',
      botId: firstStep.botId,
      itemUid: firstStep.itemUid,
      itemNumber: firstStep.itemNumber,
      dispatchId: lastStep.dispatchId,
      sessionId: lastStep.sessionId ?? firstStep.sessionId,
      title: groupLabel ? `Worker · ${groupLabel}` : `Worker（${steps.length} 轮迭代）`,
      badge: 'Worker',
      status: overallStatus,
      isCurrent: overallStatus === 'working',
      model,
      agent,
      startedAt: firstStep.startedAt,
      endedAt: overallStatus === 'working' ? undefined : lastStep.endedAt,
      updatedAt: lastStep.updatedAt ?? lastStep.endedAt ?? lastStep.startedAt,
      durationMs,
      workspaceId,
      terminalId,
      summary: lastStep.summary ?? lastStep.title,
      links: [],
      timeline: mergedTimeline,
      eventCount: steps.length,
      workerGroupKey: gKey,
      workerGroupLabel: groupLabel,
      isWorkerContainer: true,
      workerStepsCount: steps.length,
      containerItems: items,
      layer: firstStep.layer,
      x: 0,
      y: 0,
      width: L2_WORKER_CONTAINER_WIDTH,
      height: computeWorkerContainerHeight(items, qaDisplay)
    }

    containerByGroupKey.set(gKey, containerNode)
  }

  // 4. Emit projected external nodes (replacing each multi-round group on first appearance)
  const projectedNodes: GraphNode[] = []
  const emittedGroups = new Set<string>()
  for (const node of baseGraph.nodes) {
    const wGk = workerToGroupKey.get(node.id)
    if (wGk) {
      if (!emittedGroups.has(wGk)) {
        emittedGroups.add(wGk)
        projectedNodes.push(containerByGroupKey.get(wGk)!)
      }
      continue
    }
    if (qaToGroupKey.has(node.id)) {
      continue
    }
    projectedNodes.push({ ...node })
  }

  // 5. Remap & deduplicate external edges (dropping purely internal container edges)
  const projectedEdges: GraphEdge[] = []
  const edgeDedup = new Set<string>()
  const projNodeIds = new Set(projectedNodes.map((n) => n.id))

  for (const edge of baseGraph.edges) {
    const from = innerToContainerId.get(edge.from) ?? edge.from
    const to = innerToContainerId.get(edge.to) ?? edge.to
    if (from === to) continue
    if (!projNodeIds.has(from) || !projNodeIds.has(to)) continue
    const dedupKey = `${from}|${to}|${edge.kind}`
    if (edgeDedup.has(dedupKey)) continue
    edgeDedup.add(dedupKey)
    projectedEdges.push({
      ...edge,
      id: `edge:${from}->${to}:${edge.kind}`,
      from,
      to
    })
  }

  // 6. Run deterministic 2D layout using the Worker Container's exact dynamic width & height
  const bounds = layoutTaskGraph(projectedNodes, projectedEdges, {
    maxRowWidth,
    wrapMode,
    qaDisplay
  })

  // Recompute downward wakeChildCount on projected nodes
  const projNodeMap = new Map(projectedNodes.map((n) => [n.id, n]))
  const wakeCounts = new Map<string, number>()
  for (const e of projectedEdges) {
    if (e.kind === 'flow' || e.kind === 'owns' || e.wrapCorridorY !== undefined) continue
    const f = projNodeMap.get(e.from)
    const t = projNodeMap.get(e.to)
    if (f && t && t.y >= f.y + f.height - 2) {
      wakeCounts.set(e.from, (wakeCounts.get(e.from) ?? 0) + 1)
    }
  }
  for (const n of projectedNodes) {
    const cnt = wakeCounts.get(n.id) ?? 0
    if (cnt > 0) n.wakeChildCount = cnt
    else delete n.wakeChildCount
  }

  // Keep reference to baseNodeMap clean (unused lint-safe)
  void baseNodeMap

  return {
    ...baseGraph,
    nodes: projectedNodes,
    edges: projectedEdges,
    bounds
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
