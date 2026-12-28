import type { GraphEdge, GraphNode } from './protocol.ts'

export const L2_NODE_WIDTH = 246
export const L2_NODE_HEIGHT = 104
export const L2_TRUNK_OFFSET_X = 24

const PAD_X = 52
const PAD_Y = 48
const SPINE_COL_GAP = 64
const BASE_BRANCH_INDENT = 118
const BRANCH_GAP_Y = 26
const FIRST_BRANCH_GAP_Y = 30
const SUBTREE_CLEARANCE_X = 28

const WAKE_EDGE_KINDS = new Set<GraphEdge['kind']>([
  'follow_up',
  'retry',
  'sub_worker',
  'subagent',
  'cross_bot_handoff',
  'cross_bot_question'
])

export interface TaskLayoutBounds {
  width: number
  height: number
}

/**
 * Estimates the rendered pixel width of a compact edge pill label so horizontal
 * branch arms always fit the label cleanly without touching the vertical trunk or child card.
 */
export function estimateEdgePillWidth(label: string | undefined): number {
  if (!label) return 0
  let units = 0
  for (const ch of label) {
    units += ch.charCodeAt(0) > 127 ? 11.2 : 6.8
  }
  return Math.max(44, Math.ceil(units + 18))
}

function branchIndentForEdge(edge: GraphEdge | undefined): number {
  const pillW = estimateEdgePillWidth(edge?.label)
  if (pillW === 0) return BASE_BRANCH_INDENT
  // Trunk at +24, corner radius ~10, small breathing margins + arrowhead -> pillW + 52
  return Math.max(BASE_BRANCH_INDENT, L2_TRUNK_OFFSET_X + pillW + 40)
}

/**
 * Deterministic L2 Single-Task DAG layout.
 *
 * Visual guarantees:
 * 1. Row 0 is the clean left-to-right real-work spine (Task Root -> Workers -> MR -> Active Blocker).
 * 2. Every wake child (follow_up / retry / sub_worker / subagent / cross_bot) branches strictly
 *    BELOW its parent node, indented to the right with a clean horizontal arm for its edge pill.
 * 3. Zero AABB overlap across all nodes.
 * 4. Right-to-left spine branch placement guarantees zero vertical trunk crossing through any
 *    sibling or earlier spine node's wake subtree, and zero wrap-around edge lines.
 */
export function layoutTaskGraph(nodes: GraphNode[], edges: GraphEdge[]): TaskLayoutBounds {
  if (nodes.length === 0) {
    return { width: 640, height: 360 }
  }

  const nodeMap = new Map<string, GraphNode>(nodes.map((n) => [n.id, n]))
  const flowChildren = new Map<string, string[]>()
  const wakeChildren = new Map<string, { to: string; edge: GraphEdge }[]>()

  for (const edge of edges) {
    if (edge.kind === 'flow') {
      const arr = flowChildren.get(edge.from) ?? []
      arr.push(edge.to)
      flowChildren.set(edge.from, arr)
    } else if (WAKE_EDGE_KINDS.has(edge.kind)) {
      const arr = wakeChildren.get(edge.from) ?? []
      arr.push({ to: edge.to, edge })
      wakeChildren.set(edge.from, arr)
    }
  }

  // Trace horizontal spine starting from the task root ('item') or first node
  const rootNode = nodes.find((n) => n.kind === 'item') ?? nodes[0]
  const placed = new Set<string>()
  const spine: GraphNode[] = []

  let curr: GraphNode | undefined = rootNode
  while (curr && !placed.has(curr.id)) {
    placed.add(curr.id)
    spine.push(curr)
    const nextIds: string[] = (flowChildren.get(curr.id) ?? []).filter((id) => !placed.has(id))
    curr = nextIds.length > 0 ? nodeMap.get(nextIds[0]) : undefined
  }

  // Place spine nodes horizontally along Row 0
  const spineMaxHeight = Math.max(...spine.map((n) => n.height))
  let spineX = PAD_X
  let maxX = PAD_X + 320
  for (const sNode of spine) {
    sNode.x = spineX
    sNode.y = PAD_Y + Math.round((spineMaxHeight - sNode.height) / 2)
    spineX += sNode.width + SPINE_COL_GAP
    maxX = Math.max(maxX, sNode.x + sNode.width)
  }

  const spineBottom = PAD_Y + spineMaxHeight
  let maxY = spineBottom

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

    const children = (wakeChildren.get(nodeId) ?? []).filter((c) => !placed.has(c.to))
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

  // Place wake subtrees for spine nodes from RIGHT TO LEFT!
  // Because spine nodes satisfy S[0].x < S[1].x < ... < S[m].x:
  // If an earlier subtree T[i] extends right into a later spine node S[j]'s trunk zone,
  // shifting T[i] below T[j] guarantees S[j]'s trunk stops ABOVE T[i] while S[i]'s trunk
  // passes cleanly to the LEFT of T[j] — zero crossings and zero overlaps!
  interface PlacedSpineBranch {
    trunkX: number
    minX: number
    maxRight: number
    top: number
    bottom: number
  }
  const placedBranches: PlacedSpineBranch[] = []

  for (let i = spine.length - 1; i >= 0; i -= 1) {
    const sNode = spine[i]
    const wakes = (wakeChildren.get(sNode.id) ?? []).filter((c) => !placed.has(c.to))
    if (wakes.length === 0) continue

    const baseTop = spineBottom + FIRST_BRANCH_GAP_Y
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

    // Check if this subtree horizontally collides with any already-placed right-side branch OR its trunk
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

    maxX = Math.max(maxX, groupMaxRight)
    maxY = Math.max(maxY, groupBottom)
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
    width: Math.max(560, maxX + PAD_X),
    height: Math.max(260, maxY + PAD_Y)
  }
}
