import type { BotBandHeader, BotSummary, GraphEdge, GraphNode } from './protocol.ts'

const CANVAS_PAD_X = 116
const CANVAS_PAD_Y = 32
const COL_GAP = 56
const BRANCH_GAP = 32
const BRANCH_INDENT = 66
const ITEM_GAP = 34
const BOT_BAND_GAP = 36
const BAND_PAD_TOP = 38
const BAND_PAD_BOTTOM = 24

const WAKE_EDGE_KINDS = new Set<GraphEdge['kind']>([
  'follow_up',
  'retry',
  'sub_worker',
  'subagent'
])

export interface LayoutResult {
  bounds: { width: number; height: number }
  bandHeaders: BotBandHeader[]
}

/**
 * Deterministic swimlane + layered DAG layout.
 * Guarantees zero AABB overlap across all nodes:
 * - Each Bot gets a clean horizontal swimlane band.
 * - Each Item inside a Bot band gets a disjoint vertical strip.
 * - Within an Item strip, Row 0 is the left-to-right milestone spine (owns + flow edges),
 *   and Rows 1..k hold wake-child chains (follow_up / retry / sub_worker / subagent)
 *   placed strictly below parent rows with zero horizontal or vertical overlap.
 */
export function layoutGraph(
  nodes: GraphNode[],
  edges: GraphEdge[],
  bots: BotSummary[]
): LayoutResult {
  const nodeMap = new Map<string, GraphNode>(nodes.map((n) => [n.id, n]))
  const flowChildren = new Map<string, string[]>()
  const wakeChildren = new Map<string, string[]>()
  const ownsChildren = new Map<string, string[]>()

  for (const edge of edges) {
    if (edge.isCrossBot) continue
    if (edge.kind === 'owns') {
      const arr = ownsChildren.get(edge.from) ?? []
      arr.push(edge.to)
      ownsChildren.set(edge.from, arr)
    } else if (edge.kind === 'flow') {
      const arr = flowChildren.get(edge.from) ?? []
      arr.push(edge.to)
      flowChildren.set(edge.from, arr)
    } else if (WAKE_EDGE_KINDS.has(edge.kind)) {
      const arr = wakeChildren.get(edge.from) ?? []
      arr.push(edge.to)
      wakeChildren.set(edge.from, arr)
    }
  }

  // Order bot nodes according to BotSummary priority
  const botNodes = nodes.filter((n) => n.kind === 'bot')
  const botOrder = new Map<string, number>(bots.map((b, idx) => [b.id, idx]))
  botNodes.sort((a, b) => (botOrder.get(a.botId) ?? 999) - (botOrder.get(b.botId) ?? 999))

  const placed = new Set<string>()
  const bandHeaders: BotBandHeader[] = []
  let cursorY = CANVAS_PAD_Y
  let maxX = CANVAS_PAD_X + 600

  // Helper: recursively lay out a wake subtree starting at (startX, startY),
  // returning { maxRight, maxBottom }.
  const layoutWakeSubtree = (
    nodeId: string,
    startX: number,
    startY: number
  ): { maxRight: number; maxBottom: number } => {
    const node = nodeMap.get(nodeId)
    if (!node || placed.has(nodeId)) {
      return { maxRight: startX, maxBottom: startY }
    }
    placed.add(nodeId)
    node.x = startX
    node.y = startY

    let maxRight = node.x + node.width
    let maxBottom = node.y + node.height

    const children = (wakeChildren.get(nodeId) ?? []).filter((id) => !placed.has(id))
    if (children.length === 0) {
      return { maxRight, maxBottom }
    }

    // First wake child flows horizontally to the right if it is a follow_up / retry continuation;
    // additional wake children stack cleanly underneath with BRANCH_GAP!
    let childY = startY
    for (let idx = 0; idx < children.length; idx += 1) {
      const childId = children[idx]
      const childX = idx === 0 ? node.x + node.width + COL_GAP : node.x + node.width + COL_GAP
      const box = layoutWakeSubtree(childId, childX, childY)
      maxRight = Math.max(maxRight, box.maxRight)
      maxBottom = Math.max(maxBottom, box.maxBottom)
      childY = box.maxBottom + BRANCH_GAP
    }

    return { maxRight, maxBottom }
  }

  for (const botNode of botNodes) {
    const bandTop = cursorY
    const contentStartY = bandTop + BAND_PAD_TOP
    const itemIds = (ownsChildren.get(botNode.id) ?? []).filter((id) => nodeMap.has(id))

    if (itemIds.length === 0) {
      botNode.x = CANVAS_PAD_X
      botNode.y = contentStartY
      placed.add(botNode.id)
      const bandHeight = BAND_PAD_TOP + botNode.height + BAND_PAD_BOTTOM
      bandHeaders.push({
        botId: botNode.botId,
        botName: botNode.title,
        status: botNode.status,
        y: bandTop,
        height: bandHeight
      })
      maxX = Math.max(maxX, botNode.x + botNode.width)
      cursorY = bandTop + bandHeight + BOT_BAND_GAP
      continue
    }

    let itemCursorY = contentStartY
    const itemStartX = CANVAS_PAD_X + botNode.width + COL_GAP

    for (const itemId of itemIds) {
      const itemNode = nodeMap.get(itemId)
      if (!itemNode || placed.has(itemId)) continue

      // Trace horizontal spine starting at itemNode
      const spine: GraphNode[] = []
      let curr: GraphNode | undefined = itemNode
      while (curr && !placed.has(curr.id)) {
        placed.add(curr.id)
        spine.push(curr)
        const nextIds: string[] = (flowChildren.get(curr.id) ?? []).filter((id) => !placed.has(id))
        curr = nextIds.length > 0 ? nodeMap.get(nextIds[0]) : undefined
      }

      // Place spine left-to-right at Row 0 of this item strip
      const spineMaxHeight = Math.max(...spine.map((n) => n.height))
      let spineX = itemStartX
      for (const sNode of spine) {
        sNode.x = spineX
        // Vertically center shorter milestone cards with taller item/worker cards along the spine
        sNode.y = itemCursorY + Math.round((spineMaxHeight - sNode.height) / 2)
        spineX += sNode.width + COL_GAP
        maxX = Math.max(maxX, sNode.x + sNode.width)
      }

      let stripBottom = itemCursorY + spineMaxHeight

      // Place wake children branching strictly BELOW the spine row (guaranteeing zero collision with spine!)
      // Track occupied horizontal ranges on sub-rows to pack cleanly when possible without overlapping
      interface SubRow {
        top: number
        bottom: number
        maxRight: number
      }
      const subRows: SubRow[] = []

      for (const sNode of spine) {
        const wakes = (wakeChildren.get(sNode.id) ?? []).filter((id) => !placed.has(id))
        if (wakes.length === 0) continue

        for (const wakeId of wakes) {
          const desiredX = sNode.x + BRANCH_INDENT
          // Only reuse the bottom-most sub-row (nothing exists below it) when safely right of its maxRight
          const lastRow = subRows.length > 0 ? subRows[subRows.length - 1] : undefined
          let chosenRow =
            lastRow && desiredX >= lastRow.maxRight + COL_GAP ? lastRow : undefined
          let targetY: number
          if (chosenRow) {
            targetY = chosenRow.top
          } else {
            const prevBottom = lastRow ? lastRow.bottom : stripBottom
            targetY = prevBottom + BRANCH_GAP
            chosenRow = { top: targetY, bottom: targetY, maxRight: desiredX }
            subRows.push(chosenRow)
          }

          const box = layoutWakeSubtree(wakeId, desiredX, targetY)
          chosenRow.maxRight = Math.max(chosenRow.maxRight, box.maxRight)
          chosenRow.bottom = Math.max(chosenRow.bottom, box.maxBottom)
          maxX = Math.max(maxX, box.maxRight)
          stripBottom = Math.max(stripBottom, box.maxBottom)
        }
      }

      itemCursorY = stripBottom + ITEM_GAP
    }

    const itemsBottom = itemCursorY - ITEM_GAP
    const contentHeight = Math.max(botNode.height, itemsBottom - contentStartY)

    // Center Bot node vertically within its swimlane content area
    botNode.x = CANVAS_PAD_X
    botNode.y = contentStartY + Math.round((contentHeight - botNode.height) / 2)
    placed.add(botNode.id)

    const bandHeight = BAND_PAD_TOP + contentHeight + BAND_PAD_BOTTOM
    bandHeaders.push({
      botId: botNode.botId,
      botName: botNode.title,
      status: botNode.status,
      y: bandTop,
      height: bandHeight
    })
    cursorY = bandTop + bandHeight + BOT_BAND_GAP
  }

  // Safety net: place any remaining unplaced nodes cleanly in a bottom overflow row
  const unplaced = nodes.filter((n) => !placed.has(n.id))
  if (unplaced.length > 0) {
    let ox = CANVAS_PAD_X
    let maxH = 0
    for (const n of unplaced) {
      n.x = ox
      n.y = cursorY
      placed.add(n.id)
      ox += n.width + COL_GAP
      maxH = Math.max(maxH, n.height)
      maxX = Math.max(maxX, n.x + n.width)
    }
    cursorY += maxH + BOT_BAND_GAP
  }

  return {
    bounds: {
      width: Math.max(960, maxX + 48),
      height: Math.max(540, cursorY + CANVAS_PAD_Y)
    },
    bandHeaders
  }
}
