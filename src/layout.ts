import type {
  BotCollaborationEdge,
  BotCollaborationTaskLink,
  BotSummary,
  BotTaskBrief,
  CrossBotRelationKind,
  FilterFeatureKey,
  FilterStatusKey,
  GraphEdge,
  GraphFilterState,
  GraphNode,
  GraphSnapshot,
  NodeStatus,
  QaDisplayMode,
  ResolvedLocale,
  SpineWrapMode,
  TaskGraph,
  TimelineEntry,
  WorkerContainerItem,
  WorkerGroupingMode
} from './protocol.ts'
import { localizeEdgeLabel } from './shared/format.ts'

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
export const L2_HANDOFF_CONTAINER_WIDTH = 408
export const L2_CONTAINER_HEADER_H = 46
export const L2_CONTAINER_LEGEND_H = 28
export const L2_CONTAINER_PAD_TOP = 10
export const L2_CONTAINER_PAD_BOTTOM = 12
export const L2_CONTAINER_STEP_H = 36
export const L2_CONTAINER_STEP_BADGE_EXTRA_H = 24
export const L2_CONTAINER_STEP_GAP = 12
export const L2_CONTAINER_QA_COMPACT_H = 28
export const L2_CONTAINER_QA_EXPANDED_H = 76
export const L2_CONTAINER_FOLD_PILL_H = 32
export const L2_CONTAINER_QA_CONN_GAP = 8
export const WORKER_FOLD_STEP_THRESHOLD = 4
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
  locale?: ResolvedLocale
  rootWidth?: number
  rootHeight?: number
  continuationIndentX?: number
}

export interface DisplayTaskGraphOptions extends TaskLayoutOptions {
  workerGrouping?: WorkerGroupingMode
  expandedWorkerContainerIds?: ReadonlySet<string> | readonly string[]
  collapsedWorkerContainerIds?: ReadonlySet<string> | readonly string[]
  searchQuery?: string
  visibleContextHaystack?: string
}

export function stepHasInteractionBadges(node: Pick<
  GraphNode,
  'midRunMessages' | 'workerAsks' | 'escalations' | 'isRetry' | 'gateInfo'
>): boolean {
  return Boolean(
    (node.midRunMessages && node.midRunMessages.length > 0) ||
      (node.workerAsks && node.workerAsks.length > 0) ||
      (node.escalations && node.escalations.length > 0) ||
      node.isRetry ||
      node.gateInfo
  )
}

function workerContainerItemHeight(
  item: WorkerContainerItem,
  qaDisplay: QaDisplayMode = 'compact'
): number {
  if (item.kind === 'step') {
    return stepHasInteractionBadges(item.node)
      ? L2_CONTAINER_STEP_H + L2_CONTAINER_STEP_BADGE_EXTRA_H
      : L2_CONTAINER_STEP_H
  }
  if (item.kind === 'collapsed_group') return L2_CONTAINER_FOLD_PILL_H
  return qaDisplay === 'expanded' ? L2_CONTAINER_QA_EXPANDED_H : L2_CONTAINER_QA_COMPACT_H
}

function workerContainerGapBetween(
  curr: WorkerContainerItem,
  next: WorkerContainerItem
): number {
  return curr.kind === 'qa' ||
    next.kind === 'qa' ||
    curr.kind === 'collapsed_group' ||
    next.kind === 'collapsed_group'
    ? L2_CONTAINER_QA_CONN_GAP
    : L2_CONTAINER_STEP_GAP
}

/**
 * Computes exact pixel height for a grouped multi-round Worker Container box so its rendered
 * vertical stack of steps, interleaved Q&A pills, and optional fold capsules has zero overflow.
 */
export function computeWorkerContainerHeight(
  items: readonly WorkerContainerItem[],
  qaDisplay: QaDisplayMode = 'compact',
  hasSessionLegend = false
): number {
  if (items.length === 0) return L2_NODE_HEIGHT
  const headH = L2_CONTAINER_HEADER_H + (hasSessionLegend ? L2_CONTAINER_LEGEND_H : 0)
  let h = headH + L2_CONTAINER_PAD_TOP + L2_CONTAINER_PAD_BOTTOM + 4
  for (let i = 0; i < items.length; i += 1) {
    h += workerContainerItemHeight(items[i], qaDisplay)
    if (i < items.length - 1) {
      h += workerContainerGapBetween(items[i], items[i + 1])
    }
  }
  return Math.max(L2_NODE_HEIGHT, h)
}

/**
 * Computes vertical center offset (relative to container top) of an item or collapsed pill inside
 * a Worker Container, used to anchor outgoing edges from hidden middle steps onto their fold capsule.
 */
export function computeWorkerContainerItemCenterY(
  items: readonly WorkerContainerItem[],
  targetId: string,
  qaDisplay: QaDisplayMode = 'compact',
  hasSessionLegend = false
): number | undefined {
  let y = L2_CONTAINER_HEADER_H + (hasSessionLegend ? L2_CONTAINER_LEGEND_H : 0) + L2_CONTAINER_PAD_TOP
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i]
    const itemH = workerContainerItemHeight(item, qaDisplay)
    const id = item.kind === 'collapsed_group' ? item.id : item.nodeId
    if (id === targetId) {
      return Math.round(y + itemH / 2)
    }
    y += itemH
    if (i < items.length - 1) {
      y += workerContainerGapBetween(item, items[i + 1])
    }
  }
  return undefined
}

export interface FoldWorkerContainerOptions {
  containerId: string
  expanded?: boolean
  manuallyCollapsed?: boolean
  searchQuery?: string
  visibleContextHaystack?: string
}

export interface FoldWorkerContainerResult {
  items: WorkerContainerItem[]
  canFold: boolean
  isFolded: boolean
  autoExpandedBySearch: boolean
  hiddenNodeToGroupId: Map<string, string>
}

function buildContainerItemSearchHaystack(item: WorkerContainerItem): string {
  if (item.kind === 'collapsed_group') return ''
  const n = item.node
  const parts: string[] = [n.title, n.summary ?? '', n.model ?? '', n.agent ?? '', n.dispatchId ?? '']
  if (item.kind === 'step') {
    parts.push(`#${item.index}`)
    if (n.workerIndex !== undefined) parts.push(`w${n.workerIndex}`)
    if (n.shortSessionId) parts.push(n.shortSessionId)
    if (n.workerRole === 'review') parts.push('审查', 'review')
    if (n.workerRole === 'release') parts.push('发布', 'release')
    if (n.remoteHost) parts.push('remote', '远程', n.remoteHost)
    if (n.midRunMessages) {
      for (const m of n.midRunMessages) parts.push(m.subject, m.bodyPreview)
    }
    if (n.workerAsks) {
      for (const a of n.workerAsks) {
        parts.push(a.questionSubject, a.questionText)
        if (a.answerText) parts.push(a.answerText)
      }
    }
    if (n.escalations) {
      for (const e of n.escalations) parts.push(e.subject, e.reason)
    }
  } else {
    if (n.qaQuestionPreview) parts.push(n.qaQuestionPreview)
    if (n.qaAnswerPreview) parts.push(n.qaAnswerPreview)
    if (n.qaRounds) {
      for (const r of n.qaRounds) {
        parts.push(...r.prompts)
        if (r.context) parts.push(r.context)
        if (r.answerText) parts.push(r.answerText)
      }
    }
  }
  return parts.join(' ').toLowerCase()
}

/**
 * Pure display-layer folding for long multi-round Worker Containers (> 4 steps):
 * - Keeps step #1 + last 2 steps visible by default
 * - Always protects live (`working`) steps and unanswered (`pending` / `needs_you`) Q&A checkpoints
 *   in the middle, naturally splitting hidden runs around them
 * - Automatically expands and highlights matching steps/Q&As when topbar search hits hidden items
 * - Maps every hidden inner nodeId -> its collapsed_group id so outgoing Subagent/Handoff edges
 *   anchor cleanly onto the fold capsule instead of dangling
 */
export function foldWorkerContainerItems(
  fullItems: readonly WorkerContainerItem[],
  options: FoldWorkerContainerOptions
): FoldWorkerContainerResult {
  const stepPositions: number[] = []
  for (let i = 0; i < fullItems.length; i += 1) {
    if (fullItems[i].kind === 'step') {
      stepPositions.push(i)
    }
  }

  const totalSteps = stepPositions.length
  const queryTokens = (options.searchQuery ?? '')
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)

  const itemHaystacks = fullItems.map((item) => buildContainerItemSearchHaystack(item))
  const keepMask = new Array<boolean>(fullItems.length).fill(true)

  if (totalSteps > WORKER_FOLD_STEP_THRESHOLD) {
    keepMask.fill(false)
    const firstStepIdx = stepPositions[0]
    const secondLastStepIdx = stepPositions[totalSteps - 2]
    const lastStepIdx = stepPositions[totalSteps - 1]

    for (let i = 0; i < fullItems.length; i += 1) {
      const item = fullItems[i]
      if (item.kind === 'step') {
        if (
          i === firstStepIdx ||
          i === secondLastStepIdx ||
          i === lastStepIdx ||
          item.node.status === 'working' ||
          item.node.status === 'needs_you'
        ) {
          keepMask[i] = true
        }
      } else if (item.kind === 'qa') {
        const qaStatus =
          item.node.qaStatus ?? (item.node.status === 'needs_you' ? 'pending' : 'answered')
        const isPending = qaStatus === 'pending' || item.node.status === 'needs_you'
        const betweenLastTwoSteps = i > secondLastStepIdx && i < lastStepIdx
        if (isPending || betweenLastTwoSteps) {
          keepMask[i] = true
        }
      }
    }
  }

  // Evaluate search hits against visible context + kept items vs hidden middle items
  const keptParts: string[] = [options.visibleContextHaystack?.toLowerCase() ?? '']
  for (let i = 0; i < fullItems.length; i += 1) {
    if (keepMask[i]) keptParts.push(itemHaystacks[i])
  }
  const keptHaystack = keptParts.join(' ')
  const unmatchedTokens = queryTokens.filter((tok) => !keptHaystack.includes(tok))

  const itemMatches = new Array<boolean>(fullItems.length).fill(false)
  let searchHitsHidden = false
  if (queryTokens.length > 0) {
    for (let i = 0; i < fullItems.length; i += 1) {
      const hay = itemHaystacks[i]
      const directAllMatch = queryTokens.every((tok) => hay.includes(tok))
      const suppliesMissingToken =
        unmatchedTokens.length > 0 && unmatchedTokens.some((tok) => hay.includes(tok))
      if (directAllMatch || suppliesMissingToken) {
        itemMatches[i] = true
        if (!keepMask[i]) {
          searchHitsHidden = true
        }
      }
    }
  }

  const cloneWithSearch = (item: WorkerContainerItem, matched: boolean): WorkerContainerItem => {
    if (item.kind === 'collapsed_group') return { ...item }
    return matched ? { ...item, isSearchMatch: true } : { ...item }
  }

  if (totalSteps <= WORKER_FOLD_STEP_THRESHOLD) {
    return {
      items: fullItems.map((it, idx) => cloneWithSearch(it, itemMatches[idx])),
      canFold: false,
      isFolded: false,
      autoExpandedBySearch: false,
      hiddenNodeToGroupId: new Map()
    }
  }

  // Check if folding would actually hide at least 1 step
  let foldableStepExists = false
  for (let i = 0; i < fullItems.length; i += 1) {
    if (!keepMask[i] && fullItems[i].kind === 'step') {
      foldableStepExists = true
      break
    }
  }
  if (!foldableStepExists) {
    return {
      items: fullItems.map((it, idx) => cloneWithSearch(it, itemMatches[idx])),
      canFold: false,
      isFolded: false,
      autoExpandedBySearch: false,
      hiddenNodeToGroupId: new Map()
    }
  }

  const autoExpandBySearch = searchHitsHidden && !options.manuallyCollapsed
  if (options.expanded || autoExpandBySearch) {
    return {
      items: fullItems.map((it, idx) => cloneWithSearch(it, itemMatches[idx])),
      canFold: true,
      isFolded: false,
      autoExpandedBySearch: !options.expanded && autoExpandBySearch,
      hiddenNodeToGroupId: new Map()
    }
  }

  // Build folded sequence with natural segmentation around protected middle checkpoints
  const folded: WorkerContainerItem[] = []
  const hiddenNodeToGroupId = new Map<string, string>()
  let segCounter = 0
  let i = 0
  while (i < fullItems.length) {
    if (keepMask[i]) {
      folded.push(cloneWithSearch(fullItems[i], itemMatches[i]))
      i += 1
      continue
    }

    const runStart = i
    while (i < fullItems.length && !keepMask[i]) {
      i += 1
    }
    const run = fullItems.slice(runStart, i)
    const runSteps = run.filter(
      (x): x is Extract<WorkerContainerItem, { kind: 'step' }> => x.kind === 'step'
    )
    if (runSteps.length === 0) {
      // Never emit a "0 hidden steps" capsule: keep lone answered QAs between two kept steps
      for (let j = runStart; j < i; j += 1) {
        folded.push(cloneWithSearch(fullItems[j], itemMatches[j]))
      }
      continue
    }

    let hiddenQaCount = 0
    let hiddenMidMsgCount = 0
    let hiddenAskCount = 0
    let hiddenEscalationCount = 0
    const hiddenNodeIds: string[] = []
    const hiddenWorkerSessions = new Set<string>()
    for (const rItem of run) {
      if (rItem.kind === 'step') {
        hiddenNodeIds.push(rItem.nodeId)
        if (rItem.node.workerSessionKey) {
          hiddenWorkerSessions.add(rItem.node.workerSessionKey)
        }
        hiddenMidMsgCount += rItem.node.midRunMessages?.length ?? 0
        hiddenAskCount += rItem.node.workerAsks?.length ?? 0
        hiddenEscalationCount += rItem.node.escalations?.length ?? 0
      } else if (rItem.kind === 'qa') {
        hiddenNodeIds.push(rItem.nodeId)
        hiddenQaCount += Math.max(1, rItem.node.qaRounds?.length ?? rItem.node.eventCount ?? 1)
      }
    }

    const groupId = `wfold:${options.containerId}:${segCounter}`
    segCounter += 1
    for (const nid of hiddenNodeIds) {
      hiddenNodeToGroupId.set(nid, groupId)
    }

    folded.push({
      kind: 'collapsed_group',
      id: groupId,
      hiddenStepCount: runSteps.length,
      hiddenQaCount,
      ...(hiddenWorkerSessions.size >= 2 ? { hiddenWorkerCount: hiddenWorkerSessions.size } : {}),
      ...(hiddenMidMsgCount > 0 ? { hiddenMidMsgCount } : {}),
      ...(hiddenAskCount > 0 ? { hiddenAskCount } : {}),
      ...(hiddenEscalationCount > 0 ? { hiddenEscalationCount } : {}),
      hiddenNodeIds,
      startStepIndex: runSteps[0].index,
      endStepIndex: runSteps[runSteps.length - 1].index
    })
  }

  return {
    items: folded,
    canFold: true,
    isFolded: hiddenNodeToGroupId.size > 0,
    autoExpandedBySearch: false,
    hiddenNodeToGroupId
  }
}

/**
 * Computes compact pill button width for `kind === 'qa'` nodes (~96~132px) based on state & round count.
 */
export function computeQaNodeWidth(
  qaStatus: 'answered' | 'pending',
  roundCount = 1,
  locale: ResolvedLocale = 'zh-CN'
): number {
  const count = Math.max(1, Math.round(roundCount))
  if (locale === 'en') {
    if (qaStatus === 'pending') {
      if (count <= 1) return 118
      return count >= 10 ? 146 : 138
    }
    if (count <= 1) return 86
    return count >= 10 ? 114 : 106
  }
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
  const compactPill = Boolean(edge?.parallelWorker || edge?.handoffRole)
  const pillW = estimateEdgePillWidth(edge?.label, !compactPill)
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
    const compactPill = Boolean(edge.handoffRole || edge.parallelWorker)
    const pillW = estimateEdgePillWidth(edge.label, !compactPill)
    // Pill centered on horizontal line + clean breathing margins + arrowhead
    return Math.max(SPINE_COL_GAP, pillW + (compactPill ? 28 : 20))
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

  const locale: ResolvedLocale = options?.locale ?? 'zh-CN'
  if (options?.qaDisplay || options?.locale) {
    for (const node of nodes) {
      if (node.kind === 'qa') {
        if (options?.qaDisplay === 'expanded') {
          node.width = L2_QA_EXPANDED_WIDTH
          node.height = L2_QA_EXPANDED_HEIGHT
        } else {
          const qaStatus = node.qaStatus ?? (node.status === 'needs_you' ? 'pending' : 'answered')
          const roundCount = node.qaRounds?.length ?? node.eventCount ?? 1
          node.width = computeQaNodeWidth(qaStatus, roundCount, locale)
          node.height = L2_QA_NODE_HEIGHT
        }
      } else if (node.isWorkerContainer && node.containerItems) {
        const isPingPong =
          node.workerCollabMode === 'pingpong_handoff' && (node.workerSessions?.length ?? 0) >= 2
        node.width = isPingPong ? L2_HANDOFF_CONTAINER_WIDTH : L2_WORKER_CONTAINER_WIDTH
        node.height = computeWorkerContainerHeight(
          node.containerItems,
          options?.qaDisplay ?? 'compact',
          isPingPong
        )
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
  if (rootNode) {
    if (options?.rootWidth !== undefined) rootNode.width = options.rootWidth
    if (options?.rootHeight !== undefined) rootNode.height = options.rootHeight
  }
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
    const rowStartX =
      rowIdx > 0 && options?.continuationIndentX ? PAD_X + options.continuationIndentX : PAD_X
    let spineX = rowStartX
    let rowMaxRight = rowStartX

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
  const locale: ResolvedLocale = options.locale ?? 'zh-CN'
  const maxRowWidth =
    options.maxRowWidth !== undefined && Number.isFinite(options.maxRowWidth)
      ? options.maxRowWidth
      : DEFAULT_MAX_ROW_WIDTH

  if (workerGrouping === 'flat') {
    const clonedNodes: GraphNode[] = baseGraph.nodes.map((n) => ({ ...n }))
    const clonedEdges: GraphEdge[] = baseGraph.edges.map((e) => ({
      ...e,
      label: localizeEdgeLabel(e.kind, e.label, locale)
    }))
    const bounds = layoutTaskGraph(clonedNodes, clonedEdges, {
      maxRowWidth,
      wrapMode,
      qaDisplay,
      locale,
      rootWidth: options.rootWidth,
      rootHeight: options.rootHeight,
      continuationIndentX: options.continuationIndentX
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
    const clonedEdges: GraphEdge[] = baseGraph.edges.map((e) => ({
      ...e,
      label: localizeEdgeLabel(e.kind, e.label, locale)
    }))
    const bounds = layoutTaskGraph(clonedNodes, clonedEdges, {
      maxRowWidth,
      wrapMode,
      qaDisplay,
      locale,
      rootWidth: options.rootWidth,
      rootHeight: options.rootHeight,
      continuationIndentX: options.continuationIndentX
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

  // 3. Build each Worker Container Node & inner->container ID mapping (with smart middle-step folding)
  const expandedWorkerSet = toStringSet(options.expandedWorkerContainerIds)
  const collapsedWorkerSet = toStringSet(options.collapsedWorkerContainerIds)
  const innerToContainerId = new Map<string, string>()
  const containerByGroupKey = new Map<string, GraphNode>()
  const foldAnchorByContainerId = new Map<
    string,
    { hiddenNodeToGroupId: Map<string, string>; items: WorkerContainerItem[]; hasSessionLegend: boolean }
  >()

  for (const [gKey, steps] of multiGroups.entries()) {
    const containerId = `wcontainer:${gKey}`
    const firstStep = steps[0]
    const lastStep = steps[steps.length - 1]
    const isPingPong =
      firstStep.workerCollabMode === 'pingpong_handoff' &&
      (firstStep.workerSessions?.length ?? 0) >= 2
    const fullItems: WorkerContainerItem[] = []
    const stepById = new Map<string, GraphNode>(steps.map((s) => [s.id, s]))

    if (isPingPong) {
      // Interleave steps & internal Q&As strictly by chronology for ping-pong handoff timelines
      const internalQas: GraphNode[] = []
      for (const s of steps) {
        const attached = qaAfterStepId.get(s.id) ?? []
        for (const q of attached) internalQas.push(q)
      }
      const qaBucketAfterStepIdx = new Map<number, GraphNode[]>()
      for (const qa of internalQas) {
        const qaAt = qa.startedAt ?? qa.updatedAt ?? 0
        let targetIdx = 0
        for (let si = 0; si < steps.length; si += 1) {
          if ((steps[si].startedAt ?? 0) <= qaAt) {
            targetIdx = si
          }
        }
        const bucket = qaBucketAfterStepIdx.get(targetIdx) ?? []
        bucket.push(qa)
        qaBucketAfterStepIdx.set(targetIdx, bucket)
      }
      let stepIndex = 0
      for (let si = 0; si < steps.length; si += 1) {
        const step = steps[si]
        stepIndex += 1
        innerToContainerId.set(step.id, containerId)
        fullItems.push({
          kind: 'step',
          index: stepIndex,
          nodeId: step.id,
          node: { ...step }
        })
        const bucket = (qaBucketAfterStepIdx.get(si) ?? []).sort(
          (a, b) => (a.startedAt ?? 0) - (b.startedAt ?? 0)
        )
        for (const qa of bucket) {
          innerToContainerId.set(qa.id, containerId)
          fullItems.push({
            kind: 'qa',
            nodeId: qa.id,
            node: { ...qa }
          })
        }
      }
    } else {
      let stepIndex = 0
      for (const step of steps) {
        stepIndex += 1
        innerToContainerId.set(step.id, containerId)
        fullItems.push({
          kind: 'step',
          index: stepIndex,
          nodeId: step.id,
          node: { ...step }
        })
        const attachedQas = qaAfterStepId.get(step.id) ?? []
        for (const qa of attachedQas) {
          innerToContainerId.set(qa.id, containerId)
          fullItems.push({
            kind: 'qa',
            nodeId: qa.id,
            node: { ...qa }
          })
        }
      }
    }
    void stepById

    const overallStatus = summarizeWorkerContainerStatus(steps)
    const defaultTargetStep =
      [...steps].reverse().find((s) => s.status === 'working' || s.status === 'needs_you') ??
      lastStep
    const groupLabel = steps.find((s) => s.workerGroupLabel)?.workerGroupLabel
    const model = defaultTargetStep.model ?? [...steps].reverse().find((s) => s.model)?.model
    const agent = defaultTargetStep.agent ?? [...steps].reverse().find((s) => s.agent)?.agent
    const terminalId =
      defaultTargetStep.terminalId ?? [...steps].reverse().find((s) => s.terminalId)?.terminalId
    const paneKey =
      defaultTargetStep.paneKey ?? [...steps].reverse().find((s) => s.paneKey)?.paneKey
    const workspaceId =
      defaultTargetStep.workspaceId ?? [...steps].reverse().find((s) => s.workspaceId)?.workspaceId
    const workspaceAvailable =
      defaultTargetStep.workspaceId !== undefined
        ? defaultTargetStep.workspaceAvailable
        : [...steps].reverse().find((s) => s.workspaceId)?.workspaceAvailable
    const remoteHost =
      defaultTargetStep.remoteHost ?? [...steps].reverse().find((s) => s.remoteHost)?.remoteHost

    const stepDurSum = steps.reduce((sum, s) => sum + (s.durationMs ?? 0), 0)
    const spanMs =
      firstStep.startedAt !== undefined && (lastStep.endedAt ?? lastStep.updatedAt) !== undefined
        ? Math.max(0, (lastStep.endedAt ?? lastStep.updatedAt)! - firstStep.startedAt)
        : undefined
    const durationMs = stepDurSum > 0 ? stepDurSum : spanMs

    const mergedTimeline: TimelineEntry[] = []
    for (const item of fullItems) {
      if (item.kind === 'step') {
        const wPrefix =
          isPingPong && item.node.workerIndex !== undefined ? `W${item.node.workerIndex} · ` : ''
        mergedTimeline.push({
          id: `wc-step:${item.nodeId}`,
          kind: item.node.status,
          actorLabel: `${wPrefix}第 ${item.index} 轮`,
          summary: item.node.title,
          detail: item.node.summary !== item.node.title ? item.node.summary : undefined,
          at: item.node.startedAt ?? item.node.updatedAt ?? 0
        })
      } else if (item.kind === 'qa') {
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

    const isExpanded = expandedWorkerSet.has(containerId) || expandedWorkerSet.has(gKey)
    const isManuallyCollapsed =
      collapsedWorkerSet.has(containerId) || collapsedWorkerSet.has(gKey)
    const foldResult = foldWorkerContainerItems(fullItems, {
      containerId,
      expanded: isExpanded,
      manuallyCollapsed: isManuallyCollapsed,
      searchQuery: options.searchQuery,
      visibleContextHaystack: [
        options.visibleContextHaystack ?? '',
        groupLabel ?? '',
        baseGraph.title
      ].join(' ')
    })
    if (foldResult.isFolded) {
      foldAnchorByContainerId.set(containerId, {
        hiddenNodeToGroupId: foldResult.hiddenNodeToGroupId,
        items: foldResult.items,
        hasSessionLegend: isPingPong
      })
    }

    const resolvedWorkerSessions = baseGraph.workerSessions ?? firstStep.workerSessions
    const containerTitle = isPingPong
      ? locale === 'en'
        ? `Handoff · ${resolvedWorkerSessions?.length ?? 2} Workers`
        : `协作交接 · ${resolvedWorkerSessions?.length ?? 2} Worker`
      : groupLabel
        ? `Worker · ${groupLabel}`
        : locale === 'en'
          ? `Worker (${steps.length} steps)`
          : `Worker（${steps.length} 轮迭代）`

    const containerNode: GraphNode = {
      id: containerId,
      kind: 'worker',
      milestoneKind: 'worker',
      botId: firstStep.botId,
      itemUid: firstStep.itemUid,
      itemNumber: firstStep.itemNumber,
      dispatchId: defaultTargetStep.dispatchId,
      sessionId: defaultTargetStep.sessionId ?? lastStep.sessionId ?? firstStep.sessionId,
      title: containerTitle,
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
      ...(workspaceAvailable === false ? { workspaceAvailable: false } : {}),
      terminalId,
      ...(paneKey ? { paneKey } : {}),
      ...(defaultTargetStep.stepLocateKeyword
        ? { stepLocateKeyword: defaultTargetStep.stepLocateKeyword }
        : {}),
      ...(remoteHost ? { remoteHost } : {}),
      summary: lastStep.summary ?? lastStep.title,
      links: [],
      timeline: mergedTimeline,
      eventCount: steps.length,
      workerGroupKey: gKey,
      workerGroupLabel: groupLabel,
      ...(firstStep.workerSessionKey && !isPingPong
        ? { workerSessionKey: firstStep.workerSessionKey }
        : {}),
      ...(firstStep.shortSessionId && !isPingPong
        ? { shortSessionId: firstStep.shortSessionId }
        : {}),
      ...(firstStep.workerIndex !== undefined && !isPingPong
        ? { workerIndex: firstStep.workerIndex }
        : {}),
      ...(firstStep.workerRole && !isPingPong ? { workerRole: firstStep.workerRole } : {}),
      ...(firstStep.workerCollabMode ? { workerCollabMode: firstStep.workerCollabMode } : {}),
      ...(resolvedWorkerSessions ? { workerSessions: resolvedWorkerSessions } : {}),
      isWorkerContainer: true,
      workerStepsCount: steps.length,
      ...(foldResult.canFold ? { workerCanFold: true } : {}),
      ...(foldResult.isFolded ? { workerIsFolded: true } : {}),
      ...(foldResult.autoExpandedBySearch ? { workerAutoExpandedBySearch: true } : {}),
      containerItems: foldResult.items,
      ...(foldResult.canFold ? { allContainerItems: fullItems } : {}),
      layer: firstStep.layer,
      x: 0,
      y: 0,
      width: isPingPong ? L2_HANDOFF_CONTAINER_WIDTH : L2_WORKER_CONTAINER_WIDTH,
      height: computeWorkerContainerHeight(foldResult.items, qaDisplay, isPingPong)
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
    const origFrom = edge.from
    const from = innerToContainerId.get(origFrom) ?? origFrom
    const to = innerToContainerId.get(edge.to) ?? edge.to
    if (from === to) continue
    if (!projNodeIds.has(from) || !projNodeIds.has(to)) continue
    const dedupKey = `${from}|${to}|${edge.kind}`
    if (edgeDedup.has(dedupKey)) continue
    edgeDedup.add(dedupKey)

    let anchoredCollapsedGroupId: string | undefined
    let anchorOffsetY: number | undefined
    if (from !== origFrom) {
      const foldAnchor = foldAnchorByContainerId.get(from)
      const hitGroupId = foldAnchor?.hiddenNodeToGroupId.get(origFrom)
      if (hitGroupId && foldAnchor) {
        anchoredCollapsedGroupId = hitGroupId
        anchorOffsetY = computeWorkerContainerItemCenterY(
          foldAnchor.items,
          hitGroupId,
          qaDisplay,
          foldAnchor.hasSessionLegend
        )
      }
    }

    projectedEdges.push({
      ...edge,
      id: `edge:${from}->${to}:${edge.kind}`,
      from,
      to,
      label: localizeEdgeLabel(edge.kind, edge.label, locale),
      ...(from !== origFrom ? { originFromNodeId: origFrom } : {}),
      ...(anchoredCollapsedGroupId ? { anchoredCollapsedGroupId } : {}),
      ...(anchorOffsetY !== undefined ? { anchorOffsetY } : {})
    })
  }

  // 6. Run deterministic 2D layout using the Worker Container's exact dynamic width & height
  const bounds = layoutTaskGraph(projectedNodes, projectedEdges, {
    maxRowWidth,
    wrapMode,
    qaDisplay,
    locale,
    rootWidth: options.rootWidth,
    rootHeight: options.rootHeight,
    continuationIndentX: options.continuationIndentX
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

// ==================== Unified Full-Canvas Three-Column Tree Layout (v0.4.0) ====================

export const UNIFIED_BOT_WIDTH = 216
export const UNIFIED_BOT_HEIGHT = 70
export const UNIFIED_TASK_WIDTH = 262
export const UNIFIED_TASK_HEIGHT = 96
export const UNIFIED_BOT_TO_TASK_GAP_X = 64
export const UNIFIED_BOT_BUS_OFFSET_X = 28

const UNIFIED_TASK_GAP_Y = 11
const UNIFIED_EXPANDED_EXTRA_GAP_Y = 7
const UNIFIED_BOT_BAND_GAP_Y = 20
const UNIFIED_IDLE_SECTION_GAP_Y = 36
const UNIFIED_IDLE_BOT_GAP_Y = 12
const UNIFIED_BAND_PAD_X = 14
const UNIFIED_BAND_PAD_Y = 12
const UNIFIED_CROSS_LANE_BASE = 72
const UNIFIED_CROSS_LANE_STEP = 50
const UNIFIED_CONTINUATION_INDENT_X = UNIFIED_TASK_WIDTH + 48

export interface UnifiedCanvasOptions {
  expandedTaskIds?: ReadonlySet<string> | readonly string[]
  collapsedBotIds?: ReadonlySet<string> | readonly string[]
  expandedWorkerContainerIds?: ReadonlySet<string> | readonly string[]
  collapsedWorkerContainerIds?: ReadonlySet<string> | readonly string[]
  searchQuery?: string
  filter?: Partial<GraphFilterState>
  workerGrouping?: WorkerGroupingMode
  qaDisplay?: QaDisplayMode
  wrapMode?: SpineWrapMode
  showCrossBotLines?: boolean
  hideIdleBots?: boolean
  maxChainRowWidth?: number
  locale?: ResolvedLocale
}

export interface FilterOptionCounts {
  statuses: Record<FilterStatusKey, number>
  features: Record<FilterFeatureKey, number>
  bots: Record<string, number>
  totalTasks: number
}

export interface UnifiedBotNode {
  id: string
  kind: 'bot'
  botId: string
  botName: string
  agent: string
  status: NodeStatus
  isIdle: boolean
  isCollabLinked?: boolean
  isCollapsed: boolean
  isSearchMatch: boolean
  summaryText: string
  totalVisibleTasks: number
  expandedTaskCount: number
  workingCount: number
  needsYouCount: number
  snoozedCount: number
  isSnoozedOnly: boolean
  waitingCount: number
  done24hCount: number
  workspaceId?: string
  x: number
  y: number
  width: number
  height: number
}

export interface UnifiedTaskNode {
  id: string
  kind: 'task'
  botId: string
  botName: string
  taskId: string
  itemNumber?: number
  title: string
  status: NodeStatus
  isCurrent: boolean
  isExpanded: boolean
  isSearchMatch: boolean
  updatedAt: number
  workspaceId?: string
  workerCount: number
  roundCount: number
  qaCount: number
  subagentCount: number
  crossBotCount: number
  crossBotKinds: CrossBotRelationKind[]
  hasMrLink: boolean
  isSnoozed?: boolean
  snoozedUntil?: number
  snoozedAt?: number
  expandHint: string
  x: number
  y: number
  width: number
  height: number
}

export interface UnifiedChainNode {
  id: string
  taskId: string
  botId: string
  node: GraphNode
  x: number
  y: number
  width: number
  height: number
}

export interface UnifiedEdge {
  id: string
  from: string
  to: string
  kind: GraphEdge['kind']
  category: 'owns' | 'chain' | 'cross_bot_corridor'
  taskId?: string
  botId?: string
  label?: string
  subject?: string
  count?: number
  isCrossBot?: boolean
  isExpandedBranch?: boolean
  isActiveFlow?: boolean
  fromBotId?: string
  toBotId?: string
  fromBotName?: string
  toBotName?: string
  relatedTaskIds?: string[]
  primaryTaskId?: string
  latestAt?: number
  replyStatus?: 'answered' | 'pending'
  taskLinks?: BotCollaborationTaskLink[]
  wrapTurnX?: number
  wrapCorridorY?: number
  busX?: number
  corridorX?: number
  fromPortY?: number
  toPortY?: number
  labelX?: number
  labelY?: number
  originFromNodeId?: string
  anchoredCollapsedGroupId?: string
  anchorOffsetY?: number
  handoffRole?: 'review' | 'handoff'
  parallelWorker?: boolean
}

export interface UnifiedBotBand {
  botId: string
  botName: string
  status: NodeStatus
  isIdle: boolean
  x: number
  y: number
  width: number
  height: number
}

export interface UnifiedCanvasGraph {
  bots: UnifiedBotNode[]
  tasks: UnifiedTaskNode[]
  chainNodes: UnifiedChainNode[]
  edges: UnifiedEdge[]
  bands: UnifiedBotBand[]
  idleDividerY?: number
  idleDividerX?: number
  idleBotCount: number
  linkedBotCount?: number
  hiddenIdleBotCount?: number
  taskedBotCount: number
  activeBotCount: number
  visibleTaskCount: number
  expandedTaskIds: string[]
  crossEdgeCount: number
  visibleCollaborations?: BotCollaborationEdge[]
  bounds: TaskLayoutBounds
  focusBoxes: FitBox[]
  primaryExpandedBoxes: FitBox[]
  allBoxes: FitBox[]
}

export function taskHasCrossBot(task: BotTaskBrief): boolean {
  return task.crossBotCount > 0 || task.crossBotKinds.length > 0
}

export function taskHasQa(task: BotTaskBrief, tg?: TaskGraph): boolean {
  if ((task.qaCount ?? 0) > 0 || task.status === 'needs_you') return true
  if (tg?.nodes.some((n) => n.kind === 'qa')) return true
  return false
}

export function taskMatchesFilter(
  task: BotTaskBrief,
  tg: TaskGraph | undefined,
  filter?: Partial<GraphFilterState>
): boolean {
  if (!filter) return true
  const statuses = filter.statuses ?? []
  if (statuses.length > 0) {
    const statusBucket: string =
      task.status === 'needs_you' && task.isSnoozed ? 'snoozed' : task.status
    if (!statuses.includes(statusBucket as FilterStatusKey)) {
      return false
    }
  }
  const features = filter.features ?? []
  for (const feat of features) {
    if (feat === 'has_mr' && !task.hasMrLink) return false
    if (feat === 'has_cross_bot' && !taskHasCrossBot(task)) return false
    if (feat === 'has_qa' && !taskHasQa(task, tg)) return false
  }
  return true
}

export function computeFilterOptionCounts(snapshot: GraphSnapshot): FilterOptionCounts {
  const statuses: Record<FilterStatusKey, number> = {
    working: 0,
    needs_you: 0,
    snoozed: 0,
    waiting: 0,
    done: 0
  }
  const features: Record<FilterFeatureKey, number> = {
    has_mr: 0,
    has_cross_bot: 0,
    has_qa: 0
  }
  const bots: Record<string, number> = {}
  let totalTasks = 0

  for (const bot of snapshot.bots) {
    bots[bot.id] = bot.items.length
    for (const task of bot.items) {
      totalTasks += 1
      if (task.status === 'needs_you' && task.isSnoozed) {
        statuses.snoozed += 1
      } else if (
        task.status === 'working' ||
        task.status === 'needs_you' ||
        task.status === 'waiting' ||
        task.status === 'done'
      ) {
        statuses[task.status] += 1
      }
      const tg = snapshot.taskGraphs[task.taskId]
      if (task.hasMrLink) features.has_mr += 1
      if (taskHasCrossBot(task)) features.has_cross_bot += 1
      if (taskHasQa(task, tg)) features.has_qa += 1
    }
  }

  return { statuses, features, bots, totalTasks }
}

export function pickPriorityTaskFromList(
  tasks: readonly Pick<BotTaskBrief, 'taskId' | 'status' | 'updatedAt' | 'isSnoozed'>[]
): string | null {
  if (tasks.length === 0) return null
  const rank = (t: Pick<BotTaskBrief, 'status' | 'isSnoozed'>): number => {
    if (t.status === 'working') return 0
    if (t.status === 'needs_you') return t.isSnoozed ? 2 : 1
    if (t.status === 'waiting') return 3
    if (t.status === 'planned') return 4
    return 5
  }
  const sorted = [...tasks].sort((a, b) => {
    const rDiff = rank(a) - rank(b)
    if (rDiff !== 0) return rDiff
    return b.updatedAt - a.updatedAt
  })
  return sorted[0]?.taskId ?? null
}

function buildTaskSearchHaystack(botName: string, task: BotTaskBrief, tg?: TaskGraph): string {
  const parts: string[] = [
    botName,
    task.title,
    task.number ? `#${task.number}` : '',
    task.currentStepLabel ?? '',
    task.searchText ?? ''
  ]
  if (tg) {
    for (const n of tg.nodes) {
      if (n.title) parts.push(n.title)
      if (n.workerGroupLabel) parts.push(n.workerGroupLabel)
      if (n.workspaceId) parts.push(n.workspaceId)
      if (n.links && n.links.length > 0) {
        for (const l of n.links) {
          parts.push(l.label, l.ref)
        }
      }
      if (n.crossLinks && n.crossLinks.length > 0) {
        for (const cl of n.crossLinks) {
          parts.push(cl.peerBotName, cl.subject)
        }
      }
      if (n.qaRounds && n.qaRounds.length > 0) {
        for (const r of n.qaRounds) {
          for (const p of r.prompts) parts.push(p)
          if (r.context) parts.push(r.context)
          if (r.answerText) parts.push(r.answerText)
        }
      } else if (n.kind === 'qa') {
        if (n.qaQuestionPreview) parts.push(n.qaQuestionPreview)
        if (n.qaAnswerPreview) parts.push(n.qaAnswerPreview)
      }
    }
  }
  return parts.join(' ').toLowerCase()
}

export function filterBriefsForQuery(
  bot: BotSummary,
  query: string,
  taskGraphs?: Record<string, TaskGraph>
): BotTaskBrief[] {
  const q = query.trim().toLowerCase()
  if (!q) return bot.items
  const tokens = q.split(/\s+/).filter(Boolean)
  const botLower = bot.name.toLowerCase()
  if (tokens.every((tok) => botLower.includes(tok))) return bot.items
  return bot.items.filter((task) => {
    const hay = buildTaskSearchHaystack(bot.name, task, taskGraphs?.[task.taskId])
    return tokens.every((tok) => hay.includes(tok))
  })
}

function crossRelationToEdgeKind(
  kind: CrossBotRelationKind
): 'cross_bot_handoff' | 'cross_bot_sync' | 'cross_bot_question' {
  if (kind === 'handoff') return 'cross_bot_handoff'
  if (kind === 'sync_back') return 'cross_bot_sync'
  return 'cross_bot_question'
}

function crossRelationText(
  kind: CrossBotRelationKind,
  locale: ResolvedLocale = 'zh-CN'
): string {
  if (locale === 'en') {
    if (kind === 'handoff') return 'Handoff'
    if (kind === 'sync_back') return 'Sync-back'
    return 'Question'
  }
  if (kind === 'handoff') return '派发'
  if (kind === 'sync_back') return '回传同步'
  return '问询'
}

function toStringSet(input?: ReadonlySet<string> | readonly string[]): Set<string> {
  if (!input) return new Set()
  return input instanceof Set ? new Set(input) : new Set(input)
}

function formatBotCardSummary(
  tasks: readonly BotTaskBrief[],
  locale: ResolvedLocale = 'zh-CN',
  isCollabLinked = false
): string {
  if (tasks.length === 0) {
    if (isCollabLinked) return locale === 'en' ? 'Linked' : '关联协作'
    return locale === 'en' ? 'Idle' : '当前空闲'
  }
  let working = 0
  let needsYou = 0
  let snoozed = 0
  let waiting = 0
  let done = 0
  let failed = 0
  let canceled = 0
  for (const t of tasks) {
    if (t.status === 'working') working += 1
    else if (t.status === 'needs_you') {
      if (t.isSnoozed) snoozed += 1
      else needsYou += 1
    } else if (t.status === 'waiting') waiting += 1
    else if (t.status === 'done') done += 1
    else if (t.status === 'failed') failed += 1
    else if (t.status === 'canceled') canceled += 1
  }
  const parts: string[] = []
  if (locale === 'en') {
    if (working > 0) parts.push(`${working} running`)
    if (needsYou > 0) parts.push(`${needsYou} needs you`)
    if (snoozed > 0) parts.push(`${snoozed} snoozed`)
    if (waiting > 0) parts.push(`${waiting} waiting`)
    if (done > 0) parts.push(`${done} done`)
    if (parts.length === 0 && failed > 0) parts.push(`${failed} failed`)
    if (parts.length === 0 && canceled > 0) parts.push(`${canceled} canceled`)
    if (parts.length === 0) parts.push(`${tasks.length} ${tasks.length === 1 ? 'task' : 'tasks'}`)
    return parts.slice(0, 2).join(' · ')
  }
  if (working > 0) parts.push(`${working} 运行中`)
  if (needsYou > 0) parts.push(`${needsYou} 待拍板`)
  if (snoozed > 0) parts.push(`${snoozed} 延后待拍板`)
  if (waiting > 0) parts.push(`${waiting} 等待中`)
  if (done > 0) parts.push(`${done} 完成`)
  if (parts.length === 0 && failed > 0) parts.push(`${failed} 失败`)
  if (parts.length === 0 && canceled > 0) parts.push(`${canceled} 已取消`)
  if (parts.length === 0) parts.push(`${tasks.length} 项任务`)
  return parts.slice(0, 2).join(' · ')
}

function summarizeTaskChainBrief(
  task: BotTaskBrief,
  baseTg: TaskGraph | undefined,
  workerGrouping: WorkerGroupingMode,
  locale: ResolvedLocale = 'zh-CN'
): { workerCount: number; roundCount: number; qaCount: number; expandHint: string } {
  if (!baseTg) {
    const fallbackCount = task.dispatchCount
    return {
      workerCount: fallbackCount,
      roundCount: fallbackCount,
      qaCount: task.qaCount ?? 0,
      expandHint:
        fallbackCount > 0
          ? `${fallbackCount} Worker`
          : locale === 'en'
            ? 'Summary'
            : '进展摘要'
    }
  }
  const workerNodes = baseTg.nodes.filter((n) => n.kind === 'worker')
  const roundCount = workerNodes.length
  const physicalGroups = new Set<string>()
  for (const w of workerNodes) {
    physicalGroups.add(w.workerSessionKey ?? w.workerGroupKey ?? `wg:${w.dispatchId ?? w.id}`)
  }
  const workerCount = workerGrouping === 'grouped' ? physicalGroups.size : roundCount
  const qaCount = baseTg.nodes.filter((n) => n.kind === 'qa').length

  let expandHint: string
  if (locale === 'en') {
    if (roundCount > 0) {
      if (workerGrouping === 'grouped') {
        const wUnit = workerCount === 1 ? 'Worker' : 'Workers'
        expandHint =
          roundCount > workerCount
            ? `${workerCount} ${wUnit} · ${roundCount} steps`
            : `${workerCount} ${wUnit}`
      } else {
        expandHint = `${roundCount} ${roundCount === 1 ? 'step' : 'steps'}`
      }
    } else if (qaCount > 0) {
      expandHint = 'Q&A'
    } else if (task.hasMrLink) {
      expandHint = 'PR / MR'
    } else {
      expandHint = 'Summary'
    }
  } else if (roundCount > 0) {
    if (workerGrouping === 'grouped') {
      expandHint =
        roundCount > workerCount
          ? `${workerCount} Worker · ${roundCount} 轮`
          : `${workerCount} Worker`
    } else {
      expandHint = `${roundCount} 步 Worker`
    }
  } else if (qaCount > 0) {
    expandHint = '问答拍板'
  } else if (task.hasMrLink) {
    expandHint = 'MR 产出'
  } else {
    expandHint = '进展摘要'
  }

  return { workerCount, roundCount, qaCount, expandHint }
}

function computeActiveChainEdges(tg: TaskGraph): Set<string> {
  const active = new Set<string>()
  const queue = tg.nodes
    .filter((n) => n.status === 'working')
    .map((n) => n.id)
  const visited = new Set<string>(queue)
  while (queue.length > 0) {
    const curr = queue.shift()!
    for (const e of tg.edges) {
      if (e.to === curr) {
        active.add(e.id)
        if (!visited.has(e.from)) {
          visited.add(e.from)
          queue.push(e.from)
        }
      }
    }
  }
  return active
}

function statusPriorityRank(status: NodeStatus): number {
  if (status === 'working') return 0
  if (status === 'needs_you') return 1
  if (status === 'waiting') return 2
  if (status === 'planned') return 3
  return 4
}

export interface FilterCollaborationsOptions {
  eligibleBotIds: ReadonlySet<string>
  visibleTaskIds: ReadonlySet<string>
  showCrossBotLines: boolean
  hasTaskOrSearchFilter: boolean
}

/**
 * Filters and re-aggregates left-corridor cross-Bot collaboration edges strictly against
 * the currently visible filtered task set (time range + status + features + Bot + search).
 * - Keeps only task links where at least one endpoint (`fromTaskId` or `toTaskId`) hits `visibleTaskIds`
 *   (or unlinked generic bot-to-bot records when no task/search filter is active).
 * - Recomputes `count` (`×N`), `replyStatus`, `latestSubject`, `latestAt`, `relatedTaskIds`,
 *   `primaryTaskId`, and `taskLinks` so hover details & badges match the active filter 1:1.
 * - Drops any collaboration edge whose filtered count becomes 0.
 */
export function filterCollaborationsForVisibleTasks(
  collaborations: readonly BotCollaborationEdge[],
  options: FilterCollaborationsOptions
): BotCollaborationEdge[] {
  if (!options.showCrossBotLines || collaborations.length === 0) {
    return []
  }

  const out: BotCollaborationEdge[] = []
  for (const collab of collaborations) {
    if (collab.fromBotId === collab.toBotId) continue
    if (!options.eligibleBotIds.has(collab.fromBotId) || !options.eligibleBotIds.has(collab.toBotId)) {
      continue
    }

    if (collab.taskLinks && collab.taskLinks.length > 0) {
      const matchedLinks = collab.taskLinks
        .filter((link) => {
          const hitsFrom = Boolean(link.fromTaskId && options.visibleTaskIds.has(link.fromTaskId))
          const hitsTo = Boolean(link.toTaskId && options.visibleTaskIds.has(link.toTaskId))
          if (hitsFrom || hitsTo) return true
          return !options.hasTaskOrSearchFilter && !link.fromTaskId && !link.toTaskId
        })
        .sort((a, b) => b.latestAt - a.latestAt)

      if (matchedLinks.length === 0) continue

      let count = 0
      const relatedSet = new Set<string>()
      let hasPending = false
      let hasAnswered = false
      for (const link of matchedLinks) {
        count += Math.max(1, link.count)
        if (link.toTaskId && options.visibleTaskIds.has(link.toTaskId)) {
          relatedSet.add(link.toTaskId)
        }
        if (link.fromTaskId && options.visibleTaskIds.has(link.fromTaskId)) {
          relatedSet.add(link.fromTaskId)
        }
        if (link.replyStatus === 'pending') hasPending = true
        else if (link.replyStatus === 'answered') hasAnswered = true
      }
      if (count <= 0) continue

      const latest = matchedLinks[0]
      const relatedTaskIds = [...relatedSet]
      const primaryTaskId =
        (latest.toTaskId && options.visibleTaskIds.has(latest.toTaskId) ? latest.toTaskId : undefined) ??
        (latest.fromTaskId && options.visibleTaskIds.has(latest.fromTaskId)
          ? latest.fromTaskId
          : undefined) ??
        relatedTaskIds[0]
      const fromTaskId =
        latest.fromTaskId && options.visibleTaskIds.has(latest.fromTaskId)
          ? latest.fromTaskId
          : undefined
      const toTaskId =
        latest.toTaskId && options.visibleTaskIds.has(latest.toTaskId) ? latest.toTaskId : undefined
      const replyStatus: 'answered' | 'pending' | undefined = hasPending
        ? 'pending'
        : hasAnswered
          ? 'answered'
          : collab.replyStatus

      out.push({
        ...collab,
        count,
        latestAt: latest.latestAt,
        latestSubject: latest.subject || collab.latestSubject,
        relatedTaskIds,
        ...(primaryTaskId ? { primaryTaskId } : { primaryTaskId: undefined }),
        ...(fromTaskId ? { fromTaskId } : { fromTaskId: undefined }),
        ...(toTaskId ? { toTaskId } : { toTaskId: undefined }),
        ...(replyStatus ? { replyStatus } : { replyStatus: undefined }),
        taskLinks: matchedLinks.map((l) => ({ ...l }))
      })
      continue
    }

    // Legacy fallback when `taskLinks` is absent on synthetic edges
    const hasExplicitTasks =
      collab.relatedTaskIds.length > 0 || Boolean(collab.fromTaskId) || Boolean(collab.toTaskId)
    if (hasExplicitTasks) {
      const relatedSet = new Set<string>()
      for (const tid of collab.relatedTaskIds) {
        if (options.visibleTaskIds.has(tid)) relatedSet.add(tid)
      }
      if (collab.fromTaskId && options.visibleTaskIds.has(collab.fromTaskId)) {
        relatedSet.add(collab.fromTaskId)
      }
      if (collab.toTaskId && options.visibleTaskIds.has(collab.toTaskId)) {
        relatedSet.add(collab.toTaskId)
      }
      if (relatedSet.size === 0) continue
      const relatedTaskIds = [...relatedSet]
      const primaryTaskId =
        collab.primaryTaskId && relatedSet.has(collab.primaryTaskId)
          ? collab.primaryTaskId
          : relatedTaskIds[0]
      out.push({
        ...collab,
        relatedTaskIds,
        primaryTaskId
      })
    } else if (!options.hasTaskOrSearchFilter) {
      out.push({ ...collab, relatedTaskIds: [...collab.relatedTaskIds] })
    }
  }

  return out
}

/**
 * Deterministic Full-Canvas Three-Column Horizontal Tree Layout (v0.4.0):
 * - Column 1 (leftmost): ALL Bots sorted by active -> visible tasks -> collab-linked -> pure idle
 * - Column 2: Each expanded Bot's visible tasks connected via crisp rounded horizontal tree bus
 * - Column 3+: Each expanded task's full execution chain (grouped Worker Containers, compact QA pills,
 *   MR / active blockers, downward Subagent / Sub-worker / Cross-Bot branches), supporting arbitrary
 *   multi-task simultaneous expansion with 0 AABB overlaps and 0 edge-card collisions
 * - Left outer corridor: Optional cross-Bot collaboration arcs (派发 / 回传同步 / 问询) strictly left of
 *   Column 1, interval-packed across parallel lanes with non-overlapping pills
 */
export function layoutUnifiedCanvas(
  snapshot: GraphSnapshot,
  options: UnifiedCanvasOptions = {}
): UnifiedCanvasGraph {
  const q = (options.searchQuery ?? '').trim().toLowerCase()
  const queryTokens = q ? q.split(/\s+/).filter(Boolean) : []
  const filter = options.filter
  const statusFilter = filter?.statuses ?? []
  const botIdFilter = filter?.botIds ?? []
  const featureFilter = filter?.features ?? []
  const hideIdleBots = Boolean(options.hideIdleBots || filter?.hideIdleBots)
  const botIdFilterSet = botIdFilter.length > 0 ? new Set(botIdFilter) : null
  const hasTaskFacetFilter = statusFilter.length > 0 || featureFilter.length > 0
  const hasTaskOrSearchFilter = hasTaskFacetFilter || q.length > 0
  const workerGrouping: WorkerGroupingMode = options.workerGrouping ?? 'grouped'
  const qaDisplay: QaDisplayMode = options.qaDisplay ?? 'compact'
  const wrapMode: SpineWrapMode = options.wrapMode ?? 'none'
  const locale: ResolvedLocale = options.locale ?? 'zh-CN'
  const showCrossBotLines = options.showCrossBotLines ?? true
  const maxChainRowWidth =
    options.maxChainRowWidth !== undefined && Number.isFinite(options.maxChainRowWidth)
      ? options.maxChainRowWidth
      : DEFAULT_MAX_ROW_WIDTH
  const expandedSet = toStringSet(options.expandedTaskIds)
  const collapsedBotSet = toStringSet(options.collapsedBotIds)

  const emptyGraph = (): UnifiedCanvasGraph => ({
    bots: [],
    tasks: [],
    chainNodes: [],
    edges: [],
    bands: [],
    idleBotCount: 0,
    linkedBotCount: 0,
    hiddenIdleBotCount: 0,
    taskedBotCount: 0,
    activeBotCount: 0,
    visibleTaskCount: 0,
    expandedTaskIds: [],
    crossEdgeCount: 0,
    visibleCollaborations: [],
    bounds: { width: 640, height: 360 },
    focusBoxes: [],
    primaryExpandedBoxes: [],
    allBoxes: []
  })

  // Pass 1: Collect eligible Bots & matched visible tasks BEFORE applying pure-idle hiding
  interface CandidateBot {
    bot: BotSummary
    matchedTasks: BotTaskBrief[]
    botNameMatches: boolean
    hasActive: boolean
    isCollabLinked: boolean
    latestTaskAt: number
    origIdx: number
  }

  const preCandidates: CandidateBot[] = []
  const visibleTaskIds = new Set<string>()
  let totalMatchedTasks = 0
  for (let idx = 0; idx < snapshot.bots.length; idx += 1) {
    const bot = snapshot.bots[idx]
    if (botIdFilterSet && !botIdFilterSet.has(bot.id)) {
      continue
    }
    const botNameMatches =
      queryTokens.length > 0 &&
      queryTokens.every((tok) => bot.name.toLowerCase().includes(tok))
    const queryMatchedTasks = filterBriefsForQuery(bot, q, snapshot.taskGraphs)
    const matchedTasks = hasTaskFacetFilter
      ? queryMatchedTasks.filter((t) =>
          taskMatchesFilter(t, snapshot.taskGraphs[t.taskId], filter)
        )
      : queryMatchedTasks

    if (q.length > 0) {
      if (hasTaskFacetFilter) {
        if (matchedTasks.length === 0) continue
      } else if (!botNameMatches && matchedTasks.length === 0) {
        continue
      }
    }

    for (const t of matchedTasks) {
      visibleTaskIds.add(t.taskId)
    }
    totalMatchedTasks += matchedTasks.length
    const hasActive =
      matchedTasks.some(
        (t) => t.status === 'working' || t.status === 'needs_you' || t.status === 'waiting'
      ) ||
      (!q && !hasTaskFacetFilter && bot.workingCount + bot.needsYouCount + bot.waitingCount > 0)
    const latestTaskAt = matchedTasks.reduce((mx, t) => Math.max(mx, t.updatedAt), 0)
    preCandidates.push({
      bot,
      matchedTasks,
      botNameMatches,
      hasActive,
      isCollabLinked: false,
      latestTaskAt,
      origIdx: idx
    })
  }

  if (preCandidates.length === 0 || (hasTaskFacetFilter && totalMatchedTasks === 0)) {
    return emptyGraph()
  }

  // Pass 2: Re-filter and re-aggregate cross-Bot collaborations strictly against visibleTaskIds
  const eligibleBotIds = new Set(preCandidates.map((c) => c.bot.id))
  const visibleCollabs = filterCollaborationsForVisibleTasks(snapshot.collaborations, {
    eligibleBotIds,
    visibleTaskIds,
    showCrossBotLines,
    hasTaskOrSearchFilter
  })

  const collabPeerIds = new Set<string>()
  for (const c of visibleCollabs) {
    collabPeerIds.add(c.fromBotId)
    collabPeerIds.add(c.toBotId)
  }

  // Pass 3: "Linked != Idle" rule — retain Bots with >=1 visible task OR active visible cross-Bot arcs;
  // only pure-idle Bots (0 visible tasks AND 0 visible cross-Bot arcs) are hidden when `hideIdleBots` is ON.
  const candidates: CandidateBot[] = []
  let hiddenIdleBotCount = 0
  for (const cand of preCandidates) {
    const isLinkedOnly = cand.matchedTasks.length === 0 && collabPeerIds.has(cand.bot.id)
    cand.isCollabLinked = isLinkedOnly
    const isPureIdle = cand.matchedTasks.length === 0 && !isLinkedOnly
    if (hideIdleBots && isPureIdle) {
      hiddenIdleBotCount += 1
      continue
    }
    candidates.push(cand)
  }

  if (candidates.length === 0) {
    return emptyGraph()
  }

  // 2. Sort Bots: active -> visible tasks -> collab-linked -> pure idle
  candidates.sort((a, b) => {
    const tierOf = (c: CandidateBot): number => {
      if (c.hasActive) return 0
      if (c.matchedTasks.length > 0) return 1
      if (c.isCollabLinked) return 2
      return 3
    }
    const tierA = tierOf(a)
    const tierB = tierOf(b)
    if (tierA !== tierB) return tierA - tierB

    if (tierA === 0) {
      const rankA = Math.min(
        statusPriorityRank(a.bot.status),
        ...a.matchedTasks.map((t) => statusPriorityRank(t.status))
      )
      const rankB = Math.min(
        statusPriorityRank(b.bot.status),
        ...b.matchedTasks.map((t) => statusPriorityRank(t.status))
      )
      if (rankA !== rankB) return rankA - rankB
      if (b.latestTaskAt !== a.latestTaskAt) return b.latestTaskAt - a.latestTaskAt
    } else if (tierA === 1) {
      if (b.latestTaskAt !== a.latestTaskAt) return b.latestTaskAt - a.latestTaskAt
      if (b.matchedTasks.length !== a.matchedTasks.length) {
        return b.matchedTasks.length - a.matchedTasks.length
      }
    }
    return a.origIdx - b.origIdx
  })

  // 3. Interval-pack cross-Bot left corridor lanes based on final vertical Bot order
  const botOrderIndex = new Map<string, number>()
  candidates.forEach((c, idx) => botOrderIndex.set(c.bot.id, idx))

  interface PlannedCrossCollab {
    collab: BotCollaborationEdge
    label: string
    pillHalfW: number
    minIdx: number
    maxIdx: number
    laneIdx: number
  }

  const plannedCross: PlannedCrossCollab[] = visibleCollabs
    .map((collab) => {
      const a = botOrderIndex.get(collab.fromBotId)!
      const b = botOrderIndex.get(collab.toBotId)!
      const baseText = crossRelationText(collab.kind, locale)
      const label = collab.count > 1 ? `${baseText} ×${collab.count}` : baseText
      const pillHalfW = Math.ceil(estimateEdgePillWidth(label, true) / 2)
      return {
        collab,
        label,
        pillHalfW,
        minIdx: Math.min(a, b),
        maxIdx: Math.max(a, b),
        laneIdx: 0
      }
    })
    .sort((a, b) => {
      const spanA = a.maxIdx - a.minIdx
      const spanB = b.maxIdx - b.minIdx
      if (spanA !== spanB) return spanA - spanB
      if (a.minIdx !== b.minIdx) return a.minIdx - b.minIdx
      return a.collab.id.localeCompare(b.collab.id)
    })

  const laneIntervals: Array<Array<{ min: number; max: number }>> = []
  for (const item of plannedCross) {
    let assigned = -1
    for (let l = 0; l < laneIntervals.length; l += 1) {
      const conflicts = laneIntervals[l].some(
        (iv) => !(item.maxIdx < iv.min || item.minIdx > iv.max)
      )
      if (!conflicts) {
        assigned = l
        laneIntervals[l].push({ min: item.minIdx, max: item.maxIdx })
        break
      }
    }
    if (assigned === -1) {
      assigned = laneIntervals.length
      laneIntervals.push([{ min: item.minIdx, max: item.maxIdx }])
    }
    item.laneIdx = assigned
  }

  const numCrossLanes = laneIntervals.length
  const maxCrossPillHalfW = plannedCross.reduce((mx, c) => Math.max(mx, c.pillHalfW), 44)
  const crossLane0Offset = Math.max(UNIFIED_CROSS_LANE_BASE, maxCrossPillHalfW + 18)
  const crossLaneStep = UNIFIED_CROSS_LANE_STEP
  const col1X =
    numCrossLanes > 0
      ? Math.max(
          PAD_X,
          maxCrossPillHalfW + 22 + crossLane0Offset + (numCrossLanes - 1) * crossLaneStep
        )
      : PAD_X
  const col2X = col1X + UNIFIED_BOT_WIDTH + UNIFIED_BOT_TO_TASK_GAP_X
  const botBusX = col1X + UNIFIED_BOT_WIDTH + UNIFIED_BOT_BUS_OFFSET_X

  // 4. Layout all Bot swimlanes top-to-bottom
  const bots: UnifiedBotNode[] = []
  const tasks: UnifiedTaskNode[] = []
  const chainNodes: UnifiedChainNode[] = []
  const edges: UnifiedEdge[] = []
  const bands: UnifiedBotBand[] = []
  const focusBoxes: FitBox[] = []
  const allBoxes: FitBox[] = []
  const expandedTaskIdsOut: string[] = []
  const usedGlobalNodeIds = new Set<string>()
  const primaryCandidateMap = new Map<string, { rank: number; updatedAt: number; boxes: FitBox[] }>()

  let cursorY = PAD_Y
  let maxRight = col1X + UNIFIED_BOT_WIDTH
  let maxBottom = PAD_Y + UNIFIED_BOT_HEIGHT
  let idleDividerY: number | undefined
  let idleDividerX: number | undefined
  let taskedBotCount = 0
  let linkedBotCount = 0
  let idleBotCount = 0
  let activeBotCount = 0
  let visibleTaskCount = 0
  let seenNonIdle = false

  for (const cand of candidates) {
    const { bot, matchedTasks, botNameMatches, hasActive, isCollabLinked } = cand
    const hasOwnTasks = matchedTasks.length > 0
    const isIdle = !hasOwnTasks && !isCollabLinked
    if (isIdle) {
      idleBotCount += 1
      if (seenNonIdle && idleDividerY === undefined) {
        idleDividerY = cursorY + 4
        idleDividerX = col1X
        cursorY += UNIFIED_IDLE_SECTION_GAP_Y
      }
    } else if (isCollabLinked) {
      seenNonIdle = true
      linkedBotCount += 1
    } else {
      seenNonIdle = true
      taskedBotCount += 1
    }
    if (hasActive) activeBotCount += 1

    const botNodeId = `bot:${bot.id}`
    usedGlobalNodeIds.add(botNodeId)

    // During search or active facet filtering, automatically reveal matched tasks so matches are immediately visible
    const isCollapsed = !hasOwnTasks || (!q && !hasTaskFacetFilter && collapsedBotSet.has(bot.id))
    const summaryText = formatBotCardSummary(matchedTasks, locale, isCollabLinked)

    const botSnoozedCount = bot.snoozedCount ?? 0
    const isBotSnoozedOnly =
      hasOwnTasks &&
      bot.workingCount === 0 &&
      bot.needsYouCount === 0 &&
      bot.waitingCount === 0 &&
      botSnoozedCount > 0

    if (isCollapsed) {
      const botY = cursorY
      const botNode: UnifiedBotNode = {
        id: botNodeId,
        kind: 'bot',
        botId: bot.id,
        botName: bot.name,
        agent: bot.agent,
        status: !hasOwnTasks ? 'idle' : bot.status,
        isIdle,
        ...(isCollabLinked ? { isCollabLinked: true } : {}),
        isCollapsed: hasOwnTasks,
        isSearchMatch: botNameMatches,
        summaryText,
        totalVisibleTasks: matchedTasks.length,
        expandedTaskCount: 0,
        workingCount: bot.workingCount,
        needsYouCount: bot.needsYouCount,
        snoozedCount: botSnoozedCount,
        isSnoozedOnly: isBotSnoozedOnly,
        waitingCount: bot.waitingCount,
        done24hCount: bot.done24hCount,
        workspaceId: bot.workspaceId,
        x: col1X,
        y: botY,
        width: UNIFIED_BOT_WIDTH,
        height: UNIFIED_BOT_HEIGHT
      }
      bots.push(botNode)
      allBoxes.push({ x: botNode.x, y: botNode.y, width: botNode.width, height: botNode.height })
      if (!isIdle) {
        focusBoxes.push({
          x: botNode.x,
          y: botNode.y,
          width: botNode.width,
          height: botNode.height
        })
        if (hasOwnTasks) {
          bands.push({
            botId: bot.id,
            botName: bot.name,
            status: bot.status,
            isIdle: false,
            x: col1X - UNIFIED_BAND_PAD_X,
            y: botY - UNIFIED_BAND_PAD_Y,
            width: UNIFIED_BOT_WIDTH + UNIFIED_BAND_PAD_X * 2,
            height: UNIFIED_BOT_HEIGHT + UNIFIED_BAND_PAD_Y * 2
          })
        }
      }

      maxRight = Math.max(maxRight, botNode.x + botNode.width + UNIFIED_BAND_PAD_X)
      maxBottom = Math.max(maxBottom, botY + UNIFIED_BOT_HEIGHT + (hasOwnTasks ? UNIFIED_BAND_PAD_Y : 0))
      cursorY =
        botY +
        UNIFIED_BOT_HEIGHT +
        (isIdle
          ? UNIFIED_IDLE_BOT_GAP_Y
          : isCollabLinked
            ? UNIFIED_BOT_BAND_GAP_Y
            : UNIFIED_BOT_BAND_GAP_Y + UNIFIED_BAND_PAD_Y)
      continue
    }

    // Expanded Bot with >= 1 visible tasks
    const bandTopY = cursorY
    let taskCursorY = bandTopY
    let bandMaxRight = col2X + UNIFIED_TASK_WIDTH
    let bandLastBottom = bandTopY + UNIFIED_BOT_HEIGHT
    let botExpandedCount = 0
    const botTaskNodes: UnifiedTaskNode[] = []
    const botExpandedTaskBoxes: Array<{
      taskId: string
      status: NodeStatus
      updatedAt: number
      boxes: FitBox[]
    }> = []

    for (let tIdx = 0; tIdx < matchedTasks.length; tIdx += 1) {
      const taskBrief = matchedTasks[tIdx]
      visibleTaskCount += 1
      const baseTg = snapshot.taskGraphs[taskBrief.taskId]
      const isExpanded = Boolean(baseTg && expandedSet.has(taskBrief.taskId))
      const chainSummary = summarizeTaskChainBrief(taskBrief, baseTg, workerGrouping, locale)
      const isSearchMatch = q.length > 0 && !botNameMatches

      if (!isExpanded || !baseTg) {
        const taskY = taskCursorY
        const taskNode: UnifiedTaskNode = {
          id: taskBrief.taskId,
          kind: 'task',
          botId: bot.id,
          botName: bot.name,
          taskId: taskBrief.taskId,
          itemNumber: taskBrief.number,
          title: taskBrief.title,
          status: taskBrief.status,
          isCurrent:
            taskBrief.status === 'working' ||
            (taskBrief.status === 'needs_you' && !taskBrief.isSnoozed),
          isExpanded: false,
          isSearchMatch,
          updatedAt: taskBrief.updatedAt,
          workspaceId: taskBrief.workspaceId,
          workerCount: chainSummary.workerCount,
          roundCount: chainSummary.roundCount,
          qaCount: chainSummary.qaCount,
          subagentCount: taskBrief.subagentCount,
          crossBotCount: taskBrief.crossBotCount,
          crossBotKinds: taskBrief.crossBotKinds,
          hasMrLink: taskBrief.hasMrLink,
          ...(taskBrief.isSnoozed && taskBrief.snoozedUntil !== undefined
            ? {
                isSnoozed: true,
                snoozedUntil: taskBrief.snoozedUntil,
                ...(taskBrief.snoozedAt !== undefined ? { snoozedAt: taskBrief.snoozedAt } : {})
              }
            : {}),
          expandHint: chainSummary.expandHint,
          x: col2X,
          y: taskY,
          width: UNIFIED_TASK_WIDTH,
          height: UNIFIED_TASK_HEIGHT
        }
        usedGlobalNodeIds.add(taskNode.id)
        tasks.push(taskNode)
        botTaskNodes.push(taskNode)
        const tBox: FitBox = {
          x: taskNode.x,
          y: taskNode.y,
          width: taskNode.width,
          height: taskNode.height
        }
        allBoxes.push(tBox)
        focusBoxes.push(tBox)
        bandLastBottom = Math.max(bandLastBottom, taskY + UNIFIED_TASK_HEIGHT)
        taskCursorY = taskY + UNIFIED_TASK_HEIGHT + UNIFIED_TASK_GAP_Y
        continue
      }

      // Expanded task: project execution chain using the Column 2 Task Card as its root node!
      botExpandedCount += 1
      expandedTaskIdsOut.push(taskBrief.taskId)
      if (tIdx > 0) {
        taskCursorY += UNIFIED_EXPANDED_EXTRA_GAP_Y
      }

      const proj = buildDisplayTaskGraph(baseTg, {
        workerGrouping,
        qaDisplay,
        wrapMode,
        locale,
        maxRowWidth: maxChainRowWidth,
        rootWidth: UNIFIED_TASK_WIDTH,
        rootHeight: UNIFIED_TASK_HEIGHT,
        continuationIndentX: UNIFIED_CONTINUATION_INDENT_X,
        expandedWorkerContainerIds: options.expandedWorkerContainerIds,
        collapsedWorkerContainerIds: options.collapsedWorkerContainerIds,
        searchQuery: q,
        visibleContextHaystack: `${bot.name} ${taskBrief.title} ${taskBrief.number ? `#${taskBrief.number}` : ''}`
      })
      const rootNode = proj.nodes.find((n) => n.kind === 'item') ?? proj.nodes[0]

      let pMinY = Infinity
      let pMaxY = -Infinity
      let pMaxX = -Infinity
      for (const n of proj.nodes) {
        pMinY = Math.min(pMinY, n.y)
        pMaxY = Math.max(pMaxY, n.y + n.height)
        pMaxX = Math.max(pMaxX, n.x + n.width)
      }
      for (const e of proj.edges) {
        if (e.wrapTurnX !== undefined) pMaxX = Math.max(pMaxX, e.wrapTurnX + 12)
        if (e.wrapCorridorY !== undefined) pMaxY = Math.max(pMaxY, e.wrapCorridorY + 12)
      }
      if (!Number.isFinite(pMinY)) pMinY = 0
      if (!Number.isFinite(pMaxY)) pMaxY = UNIFIED_TASK_HEIGHT
      if (!Number.isFinite(pMaxX)) pMaxX = (rootNode?.x ?? PAD_X) + UNIFIED_TASK_WIDTH

      const dx = col2X - (rootNode?.x ?? PAD_X)
      const dy = taskCursorY - pMinY

      const taskY = rootNode ? rootNode.y + dy : taskCursorY
      const taskNode: UnifiedTaskNode = {
        id: taskBrief.taskId,
        kind: 'task',
        botId: bot.id,
        botName: bot.name,
        taskId: taskBrief.taskId,
        itemNumber: taskBrief.number,
        title: taskBrief.title,
        status: taskBrief.status,
        isCurrent:
          taskBrief.status === 'working' ||
          (taskBrief.status === 'needs_you' && !taskBrief.isSnoozed),
        isExpanded: true,
        isSearchMatch,
        updatedAt: taskBrief.updatedAt,
        workspaceId: taskBrief.workspaceId,
        workerCount: chainSummary.workerCount,
        roundCount: chainSummary.roundCount,
        qaCount: chainSummary.qaCount,
        subagentCount: taskBrief.subagentCount,
        crossBotCount: taskBrief.crossBotCount,
        crossBotKinds: taskBrief.crossBotKinds,
        hasMrLink: taskBrief.hasMrLink,
        ...(taskBrief.isSnoozed && taskBrief.snoozedUntil !== undefined
          ? {
              isSnoozed: true,
              snoozedUntil: taskBrief.snoozedUntil,
              ...(taskBrief.snoozedAt !== undefined ? { snoozedAt: taskBrief.snoozedAt } : {})
            }
          : {}),
        expandHint: chainSummary.expandHint,
        x: col2X,
        y: taskY,
        width: UNIFIED_TASK_WIDTH,
        height: UNIFIED_TASK_HEIGHT
      }
      usedGlobalNodeIds.add(taskNode.id)
      tasks.push(taskNode)
      botTaskNodes.push(taskNode)

      const thisTaskBoxes: FitBox[] = [
        { x: taskNode.x, y: taskNode.y, width: taskNode.width, height: taskNode.height }
      ]
      allBoxes.push(thisTaskBoxes[0])
      focusBoxes.push(thisTaskBoxes[0])

      // Map local projected node IDs to globally unique canvas IDs (root maps to taskBrief.taskId)
      const localToGlobalId = new Map<string, string>()
      if (rootNode) {
        localToGlobalId.set(rootNode.id, taskBrief.taskId)
      }
      for (const n of proj.nodes) {
        if (rootNode && n.id === rootNode.id) continue
        const globalId = usedGlobalNodeIds.has(n.id) ? `${taskBrief.taskId}::${n.id}` : n.id
        usedGlobalNodeIds.add(globalId)
        localToGlobalId.set(n.id, globalId)

        const placedNode: GraphNode = {
          ...n,
          id: globalId,
          x: n.x + dx,
          y: n.y + dy
        }
        chainNodes.push({
          id: globalId,
          taskId: taskBrief.taskId,
          botId: bot.id,
          node: placedNode,
          x: placedNode.x,
          y: placedNode.y,
          width: placedNode.width,
          height: placedNode.height
        })
        const cBox: FitBox = {
          x: placedNode.x,
          y: placedNode.y,
          width: placedNode.width,
          height: placedNode.height
        }
        allBoxes.push(cBox)
        focusBoxes.push(cBox)
        thisTaskBoxes.push(cBox)
      }

      const activeChainEdges = computeActiveChainEdges(proj)
      for (const e of proj.edges) {
        const fromId = localToGlobalId.get(e.from)
        const toId = localToGlobalId.get(e.to)
        if (!fromId || !toId || fromId === toId) continue
        edges.push({
          id: `chain:${taskBrief.taskId}:${e.id}`,
          from: fromId,
          to: toId,
          kind: e.kind,
          category: 'chain',
          taskId: taskBrief.taskId,
          botId: bot.id,
          label: e.label,
          subject: e.subject,
          isCrossBot: e.isCrossBot,
          isActiveFlow: activeChainEdges.has(e.id),
          wrapTurnX: e.wrapTurnX !== undefined ? e.wrapTurnX + dx : undefined,
          wrapCorridorY: e.wrapCorridorY !== undefined ? e.wrapCorridorY + dy : undefined,
          originFromNodeId: e.originFromNodeId,
          anchoredCollapsedGroupId: e.anchoredCollapsedGroupId,
          anchorOffsetY: e.anchorOffsetY,
          ...(e.handoffRole ? { handoffRole: e.handoffRole } : {}),
          ...(e.parallelWorker ? { parallelWorker: true } : {})
        })
      }

      botExpandedTaskBoxes.push({
        taskId: taskBrief.taskId,
        status: taskBrief.status,
        updatedAt: taskBrief.updatedAt,
        boxes: thisTaskBoxes
      })

      bandMaxRight = Math.max(bandMaxRight, pMaxX + dx)
      const subBandBottom = Math.max(pMaxY + dy, taskY + UNIFIED_TASK_HEIGHT)
      bandLastBottom = Math.max(bandLastBottom, subBandBottom)
      taskCursorY = subBandBottom + UNIFIED_TASK_GAP_Y + UNIFIED_EXPANDED_EXTRA_GAP_Y
    }

    // Center Column 1 Bot node vertically with the span of its Column 2 Task Cards
    const firstTask = botTaskNodes[0]
    const lastTask = botTaskNodes[botTaskNodes.length - 1]
    const midY =
      firstTask && lastTask
        ? (firstTask.y + firstTask.height / 2 + (lastTask.y + lastTask.height / 2)) / 2
        : bandTopY + UNIFIED_BOT_HEIGHT / 2
    const rawBotY = Math.round(midY - UNIFIED_BOT_HEIGHT / 2)
    const botY = Math.max(bandTopY, Math.min(bandLastBottom - UNIFIED_BOT_HEIGHT, rawBotY))

    const botNode: UnifiedBotNode = {
      id: botNodeId,
      kind: 'bot',
      botId: bot.id,
      botName: bot.name,
      agent: bot.agent,
      status: bot.status,
      isIdle: false,
      isCollapsed: false,
      isSearchMatch: botNameMatches,
      summaryText,
      totalVisibleTasks: matchedTasks.length,
      expandedTaskCount: botExpandedCount,
      workingCount: bot.workingCount,
      needsYouCount: bot.needsYouCount,
      snoozedCount: botSnoozedCount,
      isSnoozedOnly: isBotSnoozedOnly,
      waitingCount: bot.waitingCount,
      done24hCount: bot.done24hCount,
      workspaceId: bot.workspaceId,
      x: col1X,
      y: botY,
      width: UNIFIED_BOT_WIDTH,
      height: UNIFIED_BOT_HEIGHT
    }
    bots.push(botNode)
    const botBox: FitBox = {
      x: botNode.x,
      y: botNode.y,
      width: botNode.width,
      height: botNode.height
    }
    allBoxes.push(botBox)
    focusBoxes.push(botBox)

    for (const exp of botExpandedTaskBoxes) {
      primaryCandidateMap.set(exp.taskId, {
        rank: statusPriorityRank(exp.status),
        updatedAt: exp.updatedAt,
        boxes: [botBox, ...exp.boxes]
      })
    }

    for (const tNode of botTaskNodes) {
      edges.push({
        id: `owns:${botNodeId}->${tNode.id}`,
        from: botNodeId,
        to: tNode.id,
        kind: 'owns',
        category: 'owns',
        botId: bot.id,
        taskId: tNode.taskId,
        busX: botBusX,
        isExpandedBranch: tNode.isExpanded,
        isActiveFlow: tNode.status === 'working'
      })
    }

    bands.push({
      botId: bot.id,
      botName: bot.name,
      status: bot.status,
      isIdle: false,
      x: col1X - UNIFIED_BAND_PAD_X,
      y: bandTopY - UNIFIED_BAND_PAD_Y,
      width: bandMaxRight - col1X + UNIFIED_BAND_PAD_X * 2,
      height: bandLastBottom - bandTopY + UNIFIED_BAND_PAD_Y * 2
    })

    maxRight = Math.max(maxRight, bandMaxRight + UNIFIED_BAND_PAD_X)
    maxBottom = Math.max(maxBottom, bandLastBottom + UNIFIED_BAND_PAD_Y)
    cursorY = bandLastBottom + UNIFIED_BOT_BAND_GAP_Y + UNIFIED_BAND_PAD_Y
  }

  // 5. Route Cross-Bot Left Corridor Edges cleanly (strictly left of Column 1, zero overlap)
  const botNodeById = new Map(bots.map((b) => [b.botId, b]))
  const botLeftTouchCount = new Map<string, number>()
  const botLeftTouchCursor = new Map<string, number>()
  for (const item of plannedCross) {
    botLeftTouchCount.set(
      item.collab.fromBotId,
      (botLeftTouchCount.get(item.collab.fromBotId) ?? 0) + 1
    )
    botLeftTouchCount.set(
      item.collab.toBotId,
      (botLeftTouchCount.get(item.collab.toBotId) ?? 0) + 1
    )
  }

  const nextLeftPortY = (botId: string): number => {
    const b = botNodeById.get(botId)!
    const total = botLeftTouchCount.get(botId) ?? 1
    const idx = botLeftTouchCursor.get(botId) ?? 0
    botLeftTouchCursor.set(botId, idx + 1)
    if (total <= 1) return Math.round(b.y + b.height / 2)
    const span = Math.min(34, (total - 1) * 12)
    const start = b.y + b.height / 2 - span / 2
    return Math.round(start + (span * idx) / (total - 1))
  }

  const placedCorridorPills: Array<{ x: number; y: number; halfW: number }> = []
  let crossEdgeCount = 0

  for (const item of plannedCross) {
    const fromBot = botNodeById.get(item.collab.fromBotId)
    const toBot = botNodeById.get(item.collab.toBotId)
    if (!fromBot || !toBot) continue

    const corridorX = col1X - crossLane0Offset - item.laneIdx * crossLaneStep
    const fromPortY = nextLeftPortY(fromBot.botId)
    const toPortY = nextLeftPortY(toBot.botId)
    const minY = Math.min(fromPortY, toPortY)
    const maxY = Math.max(fromPortY, toPortY)
    const baseLabelY = Math.round((fromPortY + toPortY) / 2)

    let labelY = baseLabelY
    const collides = (cy: number): boolean =>
      placedCorridorPills.some(
        (p) => Math.abs(corridorX - p.x) < item.pillHalfW + p.halfW + 8 && Math.abs(cy - p.y) < 28
      )
    if (collides(labelY)) {
      const boundLo = maxY - minY >= 48 ? minY + 18 : minY
      const boundHi = maxY - minY >= 48 ? maxY - 18 : maxY
      for (let step = 1; step <= 10; step += 1) {
        const up = baseLabelY - step * 28
        if (up >= boundLo && !collides(up)) {
          labelY = up
          break
        }
        const dn = baseLabelY + step * 28
        if (dn <= boundHi && !collides(dn)) {
          labelY = dn
          break
        }
      }
    }
    placedCorridorPills.push({ x: corridorX, y: labelY, halfW: item.pillHalfW })

    edges.push({
      id: `cross-corridor:${item.collab.id}`,
      from: fromBot.id,
      to: toBot.id,
      kind: crossRelationToEdgeKind(item.collab.kind),
      category: 'cross_bot_corridor',
      label: item.label,
      subject: item.collab.latestSubject,
      count: item.collab.count,
      isCrossBot: true,
      isActiveFlow: fromBot.status === 'working' || toBot.status === 'working',
      fromBotId: item.collab.fromBotId,
      toBotId: item.collab.toBotId,
      fromBotName: item.collab.fromBotName,
      toBotName: item.collab.toBotName,
      relatedTaskIds: [...item.collab.relatedTaskIds],
      primaryTaskId: item.collab.primaryTaskId,
      latestAt: item.collab.latestAt,
      ...(item.collab.replyStatus ? { replyStatus: item.collab.replyStatus } : {}),
      ...(item.collab.taskLinks ? { taskLinks: item.collab.taskLinks } : {}),
      corridorX,
      fromPortY,
      toPortY,
      labelX: corridorX,
      labelY
    })
    crossEdgeCount += 1

    const leftEdgeX = Math.max(8, corridorX - item.pillHalfW)
    allBoxes.push({
      x: leftEdgeX,
      y: minY,
      width: col1X - leftEdgeX,
      height: Math.max(24, maxY - minY)
    })
    // Include left corridor horizontally in focusBoxes without pulling vertical focus bounds down to idle Bots
    if (!fromBot.isIdle || !toBot.isIdle) {
      const anchorBot = !fromBot.isIdle ? fromBot : toBot
      focusBoxes.push({
        x: leftEdgeX,
        y: anchorBot.y,
        width: col1X - leftEdgeX,
        height: anchorBot.height
      })
    }
  }

  // Combine all expanded task subtrees + their parent Bots so multi-expanded framing keeps all expanded chains visible
  const sortedPrimary = [...primaryCandidateMap.values()].sort((a, b) => {
    if (a.rank !== b.rank) return a.rank - b.rank
    return b.updatedAt - a.updatedAt
  })
  const primaryExpandedBoxes: FitBox[] =
    sortedPrimary.length <= 1
      ? (sortedPrimary[0]?.boxes ?? [])
      : sortedPrimary.flatMap((entry) => entry.boxes)

  return {
    bots,
    tasks,
    chainNodes,
    edges,
    bands,
    idleDividerY,
    idleDividerX,
    idleBotCount,
    linkedBotCount,
    hiddenIdleBotCount,
    taskedBotCount,
    activeBotCount,
    visibleTaskCount,
    expandedTaskIds: expandedTaskIdsOut,
    crossEdgeCount,
    visibleCollaborations: visibleCollabs,
    bounds: {
      width: Math.max(640, maxRight + PAD_X),
      height: Math.max(360, maxBottom + PAD_Y)
    },
    focusBoxes: focusBoxes.length > 0 ? focusBoxes : allBoxes,
    primaryExpandedBoxes,
    allBoxes
  }
}

/**
 * Computes comfortable viewport framing for the unified full-canvas graph:
 * - `'focus'` (default initial view): frames active/tasked Bots + Col 2 tasks + expanded chain at crisp
 *   75%~104% readability without shrinking because of idle Bots stacked calmly below.
 * - `'fit'` (适配全图): frames the entire panorama including all idle Bots & left cross-Bot corridor.
 * - `'reset100'`: sets 100% scale anchored cleanly on the primary focused task / top-left content.
 */
export function computeUnifiedFocusViewport(
  graph: Pick<UnifiedCanvasGraph, 'focusBoxes' | 'primaryExpandedBoxes' | 'allBoxes'>,
  viewportWidth: number,
  viewportHeight: number,
  mode: 'focus' | 'fit' | 'reset100' = 'focus'
): FitViewportResult {
  if (mode === 'fit') {
    return computeFitViewport(graph.allBoxes, viewportWidth, viewportHeight, {
      mode: 'fit',
      padX: 34,
      padTop: 32,
      padBottom: 56,
      minScale: 0.28,
      maxScale: 1.08
    })
  }

  const boxes = graph.focusBoxes.length > 0 ? graph.focusBoxes : graph.allBoxes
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

  const boundsOf = (list: readonly FitBox[]) => {
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    for (const b of list) {
      minX = Math.min(minX, b.x)
      minY = Math.min(minY, b.y)
      maxX = Math.max(maxX, b.x + b.width)
      maxY = Math.max(maxY, b.y + b.height)
    }
    return {
      minX,
      minY,
      maxX,
      maxY,
      width: Math.max(160, maxX - minX),
      height: Math.max(96, maxY - minY)
    }
  }

  const focus = boundsOf(boxes)
  const padX = viewportWidth < 960 ? 24 : 34
  const padTop = 22
  const padBottom = 56
  const availW = Math.max(180, viewportWidth - padX * 2)
  const availH = Math.max(140, viewportHeight - padTop - padBottom)
  const hasPrim = graph.primaryExpandedBoxes.length > 0
  const prim = hasPrim ? boundsOf(graph.primaryExpandedBoxes) : null

  let scale: number
  if (mode === 'reset100') {
    scale = 1.0
  } else {
    const horizScale = availW / focus.width
    const vertScale = availH / focus.height
    const rawScale = Math.min(horizScale, vertScale)
    const primVertCap =
      prim && prim.height > availH / 0.82 ? Math.max(0.58, availH / prim.height) : 0.82
    // Keep typography crisp (~78%~104%) for single focus, while gently fitting multi-expanded chains
    const minFocusScale = Math.max(0.56, Math.min(0.82, horizScale, primVertCap))
    scale = Math.max(minFocusScale, Math.min(1.04, rawScale))
  }

  const scaledW = focus.width * scale
  const scaledH = focus.height * scale
  const tx =
    scaledW <= availW
      ? padX + (availW - scaledW) / 2 - focus.minX * scale
      : padX - focus.minX * scale

  let ty: number
  if (scaledH <= availH) {
    ty = padTop + (availH - scaledH) / 2 - focus.minY * scale
  } else if (prim) {
    // Prefer top-aligned framing whenever expanded task(s) fit cleanly from the top
    if ((prim.maxY - focus.minY) * scale <= availH) {
      ty = padTop - focus.minY * scale
    } else if (prim.height * scale <= availH) {
      ty = padTop + (availH - prim.height * scale) / 2 - prim.minY * scale
    } else {
      ty = padTop - prim.minY * scale
    }
  } else {
    ty = padTop - focus.minY * scale
  }

  return {
    scale,
    tx,
    ty,
    contentWidth: focus.width,
    contentHeight: focus.height,
    minX: focus.minX,
    minY: focus.minY
  }
}
