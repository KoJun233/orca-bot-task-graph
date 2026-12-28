import type {
  AttentionTask,
  BotSummary,
  BotTaskBrief,
  ExternalLinkRef,
  GlobalMetrics,
  GraphEdge,
  GraphNode,
  GraphSnapshot,
  NodeStatus,
  TimelineEntry,
  TimeRange
} from './protocol.ts'
import type {
  CollectedData,
  RawBot,
  RawDispatch,
  RawItem,
  RawItemEvent,
  RawItemLink,
  RawSubagentRun
} from './collector.ts'
import { layoutGraph } from './layout.ts'

const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS
const SEVEN_DAYS_MS = 7 * DAY_MS

const ACTIVE_ITEM_STATUSES = new Set<RawItem['status']>([
  'working',
  'needs_you',
  'waiting',
  'planned'
])

function safeParseObj(raw: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(raw) as unknown
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

function truncateText(text: string, maxLen: number): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  if (clean.length <= maxLen) return clean
  return `${clean.slice(0, maxLen - 1)}…`
}

function cleanDispatchTitle(raw: string): string {
  const cleaned = raw
    .replace(/^#\s*/, '')
    .replace(/^任务目标[：:]\s*/, '')
    .replace(/\s+/g, ' ')
    .trim()
  return truncateText(cleaned || 'Worker 执行', 56)
}

function inferDispatchStatus(d: RawDispatch): NodeStatus {
  const states = [d.dockState, d.workerState, d.dispatchStatus, d.taskStatus]
    .filter((s): s is string => typeof s === 'string' && s.length > 0)
    .map((s) => s.toLowerCase())

  if (states.some((s) => s === 'failed' || s === 'circuit_broken' || s === 'abandoned')) {
    return 'failed'
  }
  if (states.some((s) => s === 'stopped')) {
    return 'canceled'
  }
  if (states.some((s) => s === 'succeeded' || s === 'completed')) {
    return 'done'
  }
  if (states.some((s) => s === 'blocked')) {
    return 'needs_you'
  }
  if (states.some((s) => s === 'dispatched' || s === 'ready' || s === 'starting' || s === 'working')) {
    return 'working'
  }
  if (states.some((s) => s === 'pending')) {
    return 'planned'
  }
  return 'done'
}

function inferSubagentStatus(state: string): NodeStatus {
  const s = state.toLowerCase()
  if (s.includes('run') || s.includes('work') || s.includes('active')) return 'working'
  if (s.includes('fail') || s.includes('err')) return 'failed'
  if (s.includes('cancel') || s.includes('stop')) return 'canceled'
  return 'done'
}

function formatActorLabel(actorJson: string, botNameMap: Map<string, string>): string {
  const actor = safeParseObj(actorJson)
  const kind = typeof actor.kind === 'string' ? actor.kind : ''
  if (kind === 'owner') return '主人'
  if (kind === 'bot') {
    const botId = typeof actor.botId === 'string' ? actor.botId : ''
    return botNameMap.get(botId) ?? 'Bot'
  }
  if (kind === 'orca') return 'Orca 系统'
  return kind || '系统'
}

function extractLinkLabel(link: RawItemLink): string {
  const ref = link.ref
  if (link.kind === 'pr' || ref.includes('merge_requests/') || ref.includes('/pull/')) {
    const mr = ref.match(/merge_requests\/(\d+)/)
    if (mr) return `MR !${mr[1]}`
    const pr = ref.match(/pull\/(\d+)/)
    if (pr) return `PR #${pr[1]}`
    return truncateText(ref, 36)
  }
  if (link.kind === 'url') {
    try {
      const u = new URL(ref)
      const tail = u.pathname.split('/').filter(Boolean).slice(-2).join('/')
      return truncateText(tail ? `${u.hostname}/${tail}` : u.hostname, 38)
    } catch {
      return truncateText(ref, 38)
    }
  }
  return truncateText(ref, 36)
}

function toTimelineEntry(ev: RawItemEvent, botNameMap: Map<string, string>): TimelineEntry {
  const data = safeParseObj(ev.data)
  const actorLabel = formatActorLabel(ev.actor, botNameMap)
  let summary = ev.kind
  let detail: string | undefined

  if (ev.kind === 'made') {
    summary = '创建任务单'
    if (typeof data.title === 'string') detail = truncateText(data.title, 120)
  } else if (ev.kind === 'status') {
    const from = typeof data.from === 'string' ? data.from : ''
    const to = typeof data.to === 'string' ? data.to : ''
    const note = typeof data.note === 'string' ? data.note : ''
    summary = from ? `状态流转 ${from} → ${to}` : `状态变更为 ${to}`
    if (note) detail = truncateText(note, 140)
  } else if (ev.kind === 'commented') {
    const text = typeof data.text === 'string' ? data.text : ''
    summary = `${actorLabel} 评论`
    detail = truncateText(text, 140)
  } else if (ev.kind === 'linked') {
    const links = Array.isArray(data.links) ? data.links.map(String).join(', ') : ''
    summary = '关联资源'
    if (links) detail = truncateText(links, 120)
  } else if (ev.kind === 'edited') {
    summary = '更新任务信息'
  } else if (ev.kind === 'wait_ended') {
    summary = '等待条件解除'
  }

  return {
    id: `ev:${ev.id}`,
    kind: ev.kind,
    actorLabel,
    summary,
    detail,
    at: ev.createdAt
  }
}

function isInTimeRange(
  status: NodeStatus,
  timestampMs: number,
  range: TimeRange,
  nowMs: number
): boolean {
  const isActive =
    status === 'working' || status === 'needs_you' || status === 'waiting' || status === 'planned'
  if (range === 'active') return isActive
  if (range === 'active_24h') return isActive || nowMs - timestampMs <= DAY_MS
  if (range === '7d') return isActive || nowMs - timestampMs <= SEVEN_DAYS_MS
  return true
}

function botOverallStatus(summary: {
  workingCount: number
  needsYouCount: number
  waitingCount: number
  done24hCount: number
}): NodeStatus {
  if (summary.workingCount > 0) return 'working'
  if (summary.needsYouCount > 0) return 'needs_you'
  if (summary.waitingCount > 0) return 'waiting'
  if (summary.done24hCount > 0) return 'done'
  return 'idle'
}

export function buildGraphSnapshot(
  data: CollectedData,
  options: {
    range?: TimeRange
    revision?: number
    nowMs?: number
  } = {}
): GraphSnapshot {
  const range: TimeRange = options.range ?? 'active_24h'
  const revision = options.revision ?? 1
  const nowMs = options.nowMs ?? Date.now()

  const botMap = new Map<string, RawBot>()
  const botNameMap = new Map<string, string>()
  for (const bot of data.bots) {
    botMap.set(bot.id, bot)
    botNameMap.set(bot.id, bot.name)
  }

  // Index events & links by item
  const eventsByItem = new Map<string, RawItemEvent[]>()
  for (const ev of data.itemEvents) {
    const arr = eventsByItem.get(ev.itemUid) ?? []
    arr.push(ev)
    eventsByItem.set(ev.itemUid, arr)
  }

  const linksByItem = new Map<string, RawItemLink[]>()
  for (const lnk of data.itemLinks) {
    const arr = linksByItem.get(lnk.itemUid) ?? []
    arr.push(lnk)
    linksByItem.set(lnk.itemUid, arr)
  }

  // Index dispatches
  const dispatchMap = new Map<string, RawDispatch>()
  const dispatchByTaskId = new Map<string, RawDispatch>()
  for (const d of data.dispatches) {
    dispatchMap.set(d.dispatchId, d)
    if (!dispatchByTaskId.has(d.taskId)) {
      dispatchByTaskId.set(d.taskId, d)
    }
  }

  // Map dispatch -> botId via bot_work and sessionToBotId
  const dispatchToBotId = new Map<string, string>()
  for (const bw of data.botWorks) {
    dispatchToBotId.set(bw.dispatchId, bw.botId)
  }
  for (const d of data.dispatches) {
    if (!dispatchToBotId.has(d.dispatchId) && d.creatorOrcaSessionId) {
      const b = data.sessionToBotId[d.creatorOrcaSessionId]
      if (b) dispatchToBotId.set(d.dispatchId, b)
    }
  }

  // Index subagents by parent sessionId
  const subagentsBySession = new Map<string, RawSubagentRun[]>()
  for (const sub of data.subagents) {
    const arr = subagentsBySession.get(sub.sessionId) ?? []
    arr.push(sub)
    subagentsBySession.set(sub.sessionId, arr)
  }

  // Map dispatches to items (direct link + origin_ref + transitive parent/follow_up/retry)
  const dispatchToItemUid = new Map<string, string>()
  const itemUidSet = new Set(data.items.map((i) => i.uid))

  for (const lnk of data.itemLinks) {
    if (lnk.kind === 'dispatch' && itemUidSet.has(lnk.itemUid)) {
      dispatchToItemUid.set(lnk.ref, lnk.itemUid)
    }
  }
  for (const d of data.dispatches) {
    if (d.originRef?.startsWith('bot-item:')) {
      const uid = d.originRef.slice('bot-item:'.length)
      if (itemUidSet.has(uid) && !dispatchToItemUid.has(d.dispatchId)) {
        dispatchToItemUid.set(d.dispatchId, uid)
      }
    }
  }
  // Propagate item ownership along follow_up / retry / creator_dispatch / parentTask chains
  let propagated = true
  let guard = 0
  while (propagated && guard < 8) {
    propagated = false
    guard += 1
    for (const d of data.dispatches) {
      if (dispatchToItemUid.has(d.dispatchId)) continue
      const parentId =
        d.followUpOfDispatchId ??
        d.retryOfDispatchId ??
        d.creatorDispatchId ??
        (d.parentTaskId ? dispatchByTaskId.get(d.parentTaskId)?.dispatchId : undefined)
      if (parentId && dispatchToItemUid.has(parentId)) {
        dispatchToItemUid.set(d.dispatchId, dispatchToItemUid.get(parentId)!)
        propagated = true
      }
    }
  }

  const dispatchesByItem = new Map<string, RawDispatch[]>()
  for (const [dispId, itemUid] of dispatchToItemUid.entries()) {
    const disp = dispatchMap.get(dispId)
    if (!disp) continue
    const arr = dispatchesByItem.get(itemUid) ?? []
    arr.push(disp)
    dispatchesByItem.set(itemUid, arr)
  }
  for (const arr of dispatchesByItem.values()) {
    arr.sort((a, b) => a.createdAt - b.createdAt)
  }

  // Compute global metrics across ALL items (for accurate status bar + launcher stats)
  let globalWorking = 0
  let globalNeedsYou = 0
  let globalWaiting = 0
  let globalDone24h = 0

  const botCounts = new Map<
    string,
    { workingCount: number; needsYouCount: number; waitingCount: number; done24hCount: number }
  >()
  for (const bot of data.bots) {
    botCounts.set(bot.id, {
      workingCount: 0,
      needsYouCount: 0,
      waitingCount: 0,
      done24hCount: 0
    })
  }

  for (const item of data.items) {
    const counts = botCounts.get(item.ownerBotId) ?? {
      workingCount: 0,
      needsYouCount: 0,
      waitingCount: 0,
      done24hCount: 0
    }
    botCounts.set(item.ownerBotId, counts)
    if (item.status === 'working') {
      globalWorking += 1
      counts.workingCount += 1
    } else if (item.status === 'needs_you') {
      globalNeedsYou += 1
      counts.needsYouCount += 1
    } else if (item.status === 'waiting') {
      globalWaiting += 1
      counts.waitingCount += 1
    } else if (item.status === 'done' && nowMs - (item.closedAt ?? item.updatedAt) <= DAY_MS) {
      globalDone24h += 1
      counts.done24hCount += 1
    }
  }

  // Select visible items for the chosen time range
  const visibleItems = data.items
    .filter((item) => {
      const ts = Math.max(item.lastActivityAt, item.updatedAt, item.closedAt ?? 0)
      return isInTimeRange(item.status, ts, range, nowMs)
    })
    .sort((a, b) => {
      const aAct = ACTIVE_ITEM_STATUSES.has(a.status) ? 0 : 1
      const bAct = ACTIVE_ITEM_STATUSES.has(b.status) ? 0 : 1
      if (aAct !== bAct) return aAct - bAct
      return b.lastActivityAt - a.lastActivityAt
    })
    .slice(0, range === 'all' ? 80 : 50)

  // Also include unlinked recent/active dispatches grouped by creator session
  const unlinkedByGroup = new Map<
    string,
    { botId: string; sessionId: string; dispatches: RawDispatch[]; latestAt: number; status: NodeStatus }
  >()
  for (const d of data.dispatches) {
    if (dispatchToItemUid.has(d.dispatchId)) continue
    const botId = dispatchToBotId.get(d.dispatchId)
    if (!botId) continue
    const dStatus = inferDispatchStatus(d)
    const ts = Math.max(d.completedAt ?? 0, d.changedAt ?? 0, d.createdAt)
    if (!isInTimeRange(dStatus, ts, range, nowMs)) continue

    const groupKey = `${botId}::${d.creatorOrcaSessionId ?? d.runId ?? d.dispatchId}`
    const existing = unlinkedByGroup.get(groupKey)
    if (existing) {
      existing.dispatches.push(d)
      existing.latestAt = Math.max(existing.latestAt, ts)
      if (dStatus === 'working') existing.status = 'working'
      else if (dStatus === 'needs_you' && existing.status !== 'working') existing.status = 'needs_you'
    } else {
      unlinkedByGroup.set(groupKey, {
        botId,
        sessionId: d.creatorOrcaSessionId ?? d.runId ?? d.dispatchId,
        dispatches: [d],
        latestAt: ts,
        status: dStatus
      })
    }
  }

  // Count active unlinked dispatches toward globalWorking if no active item owns them
  for (const grp of unlinkedByGroup.values()) {
    if (grp.status === 'working') {
      globalWorking += 1
      const c = botCounts.get(grp.botId)
      if (c) c.workingCount += 1
    }
  }

  const nodes: GraphNode[] = []
  const edges: GraphEdge[] = []
  const nodeMap = new Map<string, GraphNode>()
  const edgeSet = new Set<string>()
  const addNode = (node: GraphNode) => {
    nodeMap.set(node.id, node)
    nodes.push(node)
  }
  const addEdge = (edge: GraphEdge) => {
    const key = `${edge.from}|${edge.to}|${edge.kind}`
    if (edgeSet.has(key) || edge.from === edge.to) return
    edgeSet.add(key)
    edges.push(edge)
  }

  // Track which item/node represents a chat_id for cross-bot edge attachment
  const chatToAnchorNodes = new Map<string, { nodeId: string; botId: string; at: number }[]>()
  const recordChatAnchor = (chatId: string | undefined, nodeId: string, botId: string, at: number) => {
    if (!chatId) return
    const arr = chatToAnchorNodes.get(chatId) ?? []
    arr.push({ nodeId, botId, at })
    chatToAnchorNodes.set(chatId, arr)
  }

  // Track visible bots & per-bot task briefs
  const visibleBotIds = new Set<string>()
  const botTaskBriefs = new Map<string, BotTaskBrief[]>()
  const attention: AttentionTask[] = []

  // Helper: attach a dispatch + its wake children (follow-ups, retries, sub-workers, subagents)
  const attachDispatchSubtree = (
    dispatch: RawDispatch,
    parentNodeId: string,
    edgeKind: GraphEdge['kind'],
    edgeLabel: string | undefined,
    botId: string,
    itemUid: string | undefined,
    itemNumber: number | undefined,
    layer: number,
    allGroupDispatches: RawDispatch[],
    visitedDispatches: Set<string>,
    botHomeWorkspaceId?: string
  ): GraphNode | null => {
    if (visitedDispatches.has(dispatch.dispatchId)) return null
    visitedDispatches.add(dispatch.dispatchId)

    const dStatus = inferDispatchStatus(dispatch)
    const startAt = dispatch.dispatchedAt ?? dispatch.createdAt
    const endAt = dispatch.completedAt ?? (dStatus === 'done' || dStatus === 'failed' ? dispatch.changedAt : undefined)
    const durationMs =
      endAt && endAt >= startAt
        ? endAt - startAt
        : dStatus === 'working' && nowMs >= startAt
          ? nowMs - startAt
          : undefined

    const nodeId = `worker:${dispatch.dispatchId}`
    const modelShort = dispatch.model ? dispatch.model.replace(/^gemini-/, 'g-') : undefined
    const subtitleParts: string[] = []
    if (modelShort) subtitleParts.push(modelShort)
    else if (dispatch.agent) subtitleParts.push(dispatch.agent)
    if (dispatch.progressNote) subtitleParts.push(truncateText(dispatch.progressNote, 32))

    const workerTimeline: TimelineEntry[] = [
      {
        id: `d-start:${dispatch.dispatchId}`,
        kind: 'dispatched',
        actorLabel: 'Orchestrator',
        summary: `派发 Worker (${dispatch.agent ?? 'agent'})`,
        detail: dispatch.title,
        at: startAt
      }
    ]
    if (dispatch.progressNote) {
      workerTimeline.push({
        id: `d-note:${dispatch.dispatchId}`,
        kind: 'progress',
        actorLabel: 'Worker',
        summary: '进展记录',
        detail: dispatch.progressNote,
        at: dispatch.changedAt ?? nowMs
      })
    }
    if (endAt) {
      workerTimeline.push({
        id: `d-end:${dispatch.dispatchId}`,
        kind: dStatus,
        actorLabel: 'Worker',
        summary: dStatus === 'failed' ? '执行失败' : '执行完成',
        detail: dispatch.reason,
        at: endAt
      })
    }

    const node: GraphNode = {
      id: nodeId,
      kind: 'worker',
      milestoneKind: 'worker',
      botId,
      itemUid,
      itemNumber,
      dispatchId: dispatch.dispatchId,
      sessionId: dispatch.assigneeOrcaSessionId,
      title: cleanDispatchTitle(dispatch.title),
      subtitle: subtitleParts.join(' · ') || undefined,
      badge: dispatch.model ?? dispatch.agent ?? 'Worker',
      status: dStatus,
      isCurrent: dStatus === 'working',
      model: dispatch.model,
      agent: dispatch.agent,
      startedAt: startAt,
      endedAt: endAt,
      updatedAt: endAt ?? dispatch.changedAt ?? startAt,
      durationMs,
      workspaceId: dispatch.worktreeId ?? botHomeWorkspaceId,
      terminalId: dispatch.terminalHandle,
      summary: dispatch.progressNote ?? dispatch.reason ?? dispatch.title,
      links: [],
      timeline: workerTimeline,
      layer,
      x: 0,
      y: 0,
      width: 216,
      height: 76
    }

    addNode(node)
    addEdge({
      id: `edge:${parentNodeId}->${nodeId}`,
      from: parentNodeId,
      to: nodeId,
      kind: edgeKind,
      label: edgeLabel,
      at: startAt
    })

    // Attach follow-up / retry / sub-worker children branching from this worker
    for (const child of allGroupDispatches) {
      if (visitedDispatches.has(child.dispatchId)) continue
      if (child.followUpOfDispatchId === dispatch.dispatchId) {
        attachDispatchSubtree(
          child,
          nodeId,
          'follow_up',
          '追派',
          botId,
          itemUid,
          itemNumber,
          layer + 1,
          allGroupDispatches,
          visitedDispatches,
          botHomeWorkspaceId
        )
      } else if (child.retryOfDispatchId === dispatch.dispatchId) {
        attachDispatchSubtree(
          child,
          nodeId,
          'retry',
          '返工',
          botId,
          itemUid,
          itemNumber,
          layer + 1,
          allGroupDispatches,
          visitedDispatches,
          botHomeWorkspaceId
        )
      } else if (
        child.creatorDispatchId === dispatch.dispatchId ||
        (child.parentTaskId && child.parentTaskId === dispatch.taskId)
      ) {
        attachDispatchSubtree(
          child,
          nodeId,
          'sub_worker',
          '子 Worker',
          botId,
          itemUid,
          itemNumber,
          layer + 1,
          allGroupDispatches,
          visitedDispatches,
          botHomeWorkspaceId
        )
      }
    }

    // Attach subagent children spawned inside this worker's session
    if (dispatch.assigneeOrcaSessionId) {
      const subs = subagentsBySession.get(dispatch.assigneeOrcaSessionId) ?? []
      for (const sub of subs) {
        const subId = `subagent:${sub.sessionId}:${sub.subagentId}`
        if (nodeMap.has(subId)) continue
        const sStatus = inferSubagentStatus(sub.state)
        const subDuration =
          sub.startedAt && sub.settledAt && sub.settledAt >= sub.startedAt
            ? sub.settledAt - sub.startedAt
            : undefined
        addNode({
          id: subId,
          kind: 'subagent',
          botId,
          itemUid,
          itemNumber,
          sessionId: sub.sessionId,
          title: truncateText(sub.label, 40),
          subtitle: sub.tokens ? `${Math.round(sub.tokens / 1000)}k tok` : 'Subagent',
          badge: 'Subagent',
          status: sStatus,
          isCurrent: sStatus === 'working',
          startedAt: sub.startedAt,
          endedAt: sub.settledAt,
          updatedAt: sub.settledAt ?? sub.startedAt,
          durationMs: subDuration,
          workspaceId: dispatch.worktreeId ?? botHomeWorkspaceId,
          summary: sub.lastMessage ?? sub.label,
          links: [],
          timeline: [
            {
              id: `sub-ev:${sub.subagentId}`,
              kind: 'subagent',
              actorLabel: 'Subagent',
              summary: sub.label,
              detail: sub.lastMessage,
              at: sub.settledAt ?? sub.startedAt ?? startAt
            }
          ],
          layer: layer + 1,
          x: 0,
          y: 0,
          width: 196,
          height: 64
        })
        addEdge({
          id: `edge:${nodeId}->${subId}`,
          from: nodeId,
          to: subId,
          kind: 'subagent',
          label: 'Subagent',
          at: sub.startedAt
        })
      }
    }

    return node
  }

  // Build Layer 2 (Items) + Layer 3 (Milestones & Wake Children)
  for (const item of visibleItems) {
    visibleBotIds.add(item.ownerBotId)
    const bot = botMap.get(item.ownerBotId)
    const events = eventsByItem.get(item.uid) ?? []
    const itemLinksRaw = linksByItem.get(item.uid) ?? []
    const itemDispatches = dispatchesByItem.get(item.uid) ?? []

    const timelineAll = events.map((ev) => toTimelineEntry(ev, botNameMap))
    const maxTl = range === 'all' ? 10 : 18
    const timeline =
      timelineAll.length > maxTl
        ? [timelineAll[0], ...timelineAll.slice(-(maxTl - 1))]
        : timelineAll
    const externalLinks: ExternalLinkRef[] = itemLinksRaw
      .filter((l) => l.kind !== 'dispatch')
      .map((l) => ({
        kind: l.kind,
        ref: l.ref,
        label: extractLinkLabel(l)
      }))

    const itemNodeId = `item:${item.uid}`
    const botNodeId = `bot:${item.ownerBotId}`

    const latestComment = [...events]
      .reverse()
      .find((ev) => ev.kind === 'commented')
    const latestCommentText = latestComment
      ? truncateText(String(safeParseObj(latestComment.data).text ?? ''), 140)
      : undefined

    const latestStatusNote = [...events]
      .reverse()
      .map((ev) => (ev.kind === 'status' ? String(safeParseObj(ev.data).note ?? '') : ''))
      .find((n) => n.trim().length > 0)

    const itemNode: GraphNode = {
      id: itemNodeId,
      kind: 'item',
      botId: item.ownerBotId,
      itemUid: item.uid,
      itemNumber: item.number,
      sessionId: item.chatId || undefined,
      title: truncateText(item.title, 58),
      subtitle: `#${item.number} · ${itemDispatches.length > 0 ? `${itemDispatches.length} Worker` : `${events.length} 事件`}`,
      badge: `#${item.number}`,
      status: item.status,
      isCurrent: false,
      startedAt: item.createdAt,
      endedAt: item.closedAt,
      updatedAt: item.lastActivityAt,
      durationMs: item.closedAt ? Math.max(0, item.closedAt - item.createdAt) : nowMs - item.createdAt,
      workspaceId: bot?.workspaceId,
      doneMeans: item.doneMeans ? truncateText(item.doneMeans, 220) : undefined,
      description: item.description ? truncateText(item.description, 220) : undefined,
      summary: truncateText(latestStatusNote ?? latestCommentText ?? item.closeNote ?? item.description ?? '', 220) || undefined,
      links: externalLinks,
      timeline,
      eventCount: events.length,
      layer: 1,
      x: 0,
      y: 0,
      width: 252,
      height: 80
    }
    addNode(itemNode)
    addEdge({
      id: `edge:${botNodeId}->${itemNodeId}`,
      from: botNodeId,
      to: itemNodeId,
      kind: 'owns',
      at: item.createdAt
    })
    recordChatAnchor(item.chatId, itemNodeId, item.ownerBotId, item.lastActivityAt)

    // Build Layer 3 compacted milestone progression chain
    const spineIds: string[] = [itemNodeId]
    const visitedDispatches = new Set<string>()
    let currentStepLabel = ''

    // Identify root dispatches (not follow-ups/retries/sub-workers of another dispatch in this item)
    const itemDispatchIds = new Set(itemDispatches.map((d) => d.dispatchId))
    const itemTaskIds = new Set(itemDispatches.map((d) => d.taskId))
    const rootDispatches = itemDispatches.filter((d) => {
      if (d.followUpOfDispatchId && itemDispatchIds.has(d.followUpOfDispatchId)) return false
      if (d.retryOfDispatchId && itemDispatchIds.has(d.retryOfDispatchId)) return false
      if (d.creatorDispatchId && itemDispatchIds.has(d.creatorDispatchId)) return false
      if (d.parentTaskId && itemTaskIds.has(d.parentTaskId)) return false
      return true
    })

    // Milestone 1: 建单
    const createdNodeId = `ms:${item.uid}:created`
    addNode({
      id: createdNodeId,
      kind: 'milestone',
      milestoneKind: 'created',
      botId: item.ownerBotId,
      itemUid: item.uid,
      itemNumber: item.number,
      title: '建单启动',
      subtitle: `#${item.number} 立项`,
      badge: '建单',
      status: 'done',
      isCurrent: false,
      startedAt: item.createdAt,
      endedAt: item.createdAt,
      updatedAt: item.createdAt,
      workspaceId: bot?.workspaceId,
      doneMeans: item.doneMeans,
      description: item.description,
      summary: item.description ? truncateText(item.description, 160) : item.title,
      links: [],
      timeline: timeline.slice(0, 2),
      layer: 2,
      x: 0,
      y: 0,
      width: 172,
      height: 66
    })
    addEdge({
      id: `edge:${itemNodeId}->${createdNodeId}`,
      from: itemNodeId,
      to: createdNodeId,
      kind: 'flow',
      at: item.createdAt
    })
    spineIds.push(createdNodeId)

    // Collect chronological spine entries (root workers + compacted needs_you/waiting milestones)
    type SpineStep =
      | { kind: 'dispatch'; at: number; dispatch: RawDispatch }
      | { kind: 'needs_you'; at: number; event: RawItemEvent; note: string; count: number; isLatest: boolean }
      | { kind: 'waiting'; at: number; event: RawItemEvent; note: string; isLatest: boolean }

    const rawSteps: SpineStep[] = []
    for (const d of rootDispatches) {
      rawSteps.push({ kind: 'dispatch', at: d.dispatchedAt ?? d.createdAt, dispatch: d })
    }

    // Extract compacted needs_you & waiting events
    const needsYouEvents = events.filter(
      (ev) => ev.kind === 'status' && safeParseObj(ev.data).to === 'needs_you'
    )
    const waitingEvents = events.filter(
      (ev) => ev.kind === 'status' && safeParseObj(ev.data).to === 'waiting'
    )

    if (needsYouEvents.length > 0) {
      const latestNy = needsYouEvents[needsYouEvents.length - 1]
      const prevBotComment = [...events]
        .reverse()
        .find((ev) => ev.id <= latestNy.id && ev.kind === 'commented')
      const note =
        String(safeParseObj(latestNy.data).note ?? '').trim() ||
        truncateText(String(safeParseObj(prevBotComment?.data ?? '{}').text ?? ''), 90) ||
        '等待主人决策拍板'
      rawSteps.push({
        kind: 'needs_you',
        at: latestNy.createdAt,
        event: latestNy,
        note,
        count: needsYouEvents.length,
        isLatest: item.status === 'needs_you'
      })
    }

    if (waitingEvents.length > 0) {
      const latestW = waitingEvents[waitingEvents.length - 1]
      const note =
        String(safeParseObj(latestW.data).note ?? '').trim() || '等待外部依赖或上游回复'
      rawSteps.push({
        kind: 'waiting',
        at: latestW.createdAt,
        event: latestW,
        note,
        isLatest: item.status === 'waiting'
      })
    }

    rawSteps.sort((a, b) => a.at - b.at)

    // If an item has many root workers (>4), keep first + last 3 to keep spine super crisp while merging earlier ones into timeline
    let compactedSteps = rawSteps
    const dispatchSteps = rawSteps.filter((s) => s.kind === 'dispatch')
    if (dispatchSteps.length > 4) {
      const keptDispatchIds = new Set([
        dispatchSteps[0].dispatch.dispatchId,
        ...dispatchSteps.slice(-3).map((s) => s.dispatch.dispatchId)
      ])
      compactedSteps = rawSteps.filter(
        (s) => s.kind !== 'dispatch' || keptDispatchIds.has(s.dispatch.dispatchId)
      )
    }

    let spineLayer = 3
    for (const step of compactedSteps) {
      const prevId = spineIds[spineIds.length - 1]
      if (step.kind === 'dispatch') {
        const wNode = attachDispatchSubtree(
          step.dispatch,
          prevId,
          'flow',
          undefined,
          item.ownerBotId,
          item.uid,
          item.number,
          spineLayer,
          itemDispatches,
          visitedDispatches,
          bot?.workspaceId
        )
        if (wNode) {
          spineIds.push(wNode.id)
          spineLayer += 1
        }
      } else if (step.kind === 'needs_you') {
        const nyId = `ms:${item.uid}:needs_you`
        const isActiveNy = step.isLatest && item.status === 'needs_you'
        addNode({
          id: nyId,
          kind: 'milestone',
          milestoneKind: 'needs_you',
          botId: item.ownerBotId,
          itemUid: item.uid,
          itemNumber: item.number,
          title: step.count > 1 ? `待拍板 (×${step.count})` : '待拍板',
          subtitle: truncateText(step.note, 34),
          badge: isActiveNy ? '当前 · 拍板' : '已确认',
          status: isActiveNy ? 'needs_you' : 'done',
          isCurrent: isActiveNy,
          startedAt: step.at,
          updatedAt: step.at,
          workspaceId: bot?.workspaceId,
          summary: step.note,
          links: [],
          timeline: timeline.filter((t) => t.at >= step.at - 60_000).slice(0, 4),
          eventCount: step.count,
          layer: spineLayer,
          x: 0,
          y: 0,
          width: 196,
          height: 70
        })
        addEdge({
          id: `edge:${prevId}->${nyId}`,
          from: prevId,
          to: nyId,
          kind: 'flow',
          at: step.at
        })
        spineIds.push(nyId)
        spineLayer += 1
        if (isActiveNy) currentStepLabel = '待拍板'
      } else if (step.kind === 'waiting') {
        const wId = `ms:${item.uid}:waiting`
        const isActiveW = step.isLatest && item.status === 'waiting'
        addNode({
          id: wId,
          kind: 'milestone',
          milestoneKind: 'waiting',
          botId: item.ownerBotId,
          itemUid: item.uid,
          itemNumber: item.number,
          title: '等待外部响应',
          subtitle: truncateText(step.note, 34),
          badge: isActiveW ? '当前 · 等待' : '已解除',
          status: isActiveW ? 'waiting' : 'done',
          isCurrent: isActiveW,
          startedAt: step.at,
          updatedAt: step.at,
          workspaceId: bot?.workspaceId,
          summary: step.note,
          links: [],
          timeline: timeline.filter((t) => t.at >= step.at - 60_000).slice(0, 4),
          layer: spineLayer,
          x: 0,
          y: 0,
          width: 196,
          height: 70
        })
        addEdge({
          id: `edge:${prevId}->${wId}`,
          from: prevId,
          to: wId,
          kind: 'flow',
          at: step.at
        })
        spineIds.push(wId)
        spineLayer += 1
        if (isActiveW) currentStepLabel = '等待外部响应'
      }
    }

    // If no workers & no status milestones, but comments exist, show a single compacted progress node
    if (compactedSteps.length === 0) {
      const commentCount = events.filter((e) => e.kind === 'commented').length
      if (commentCount > 0) {
        const prevId = spineIds[spineIds.length - 1]
        const cId = `ms:${item.uid}:progress`
        const isActiveWork = item.status === 'working'
        addNode({
          id: cId,
          kind: 'milestone',
          milestoneKind: 'comment',
          botId: item.ownerBotId,
          itemUid: item.uid,
          itemNumber: item.number,
          title: isActiveWork ? 'Bot 推进中' : `进展记录 (×${commentCount})`,
          subtitle: latestCommentText ? truncateText(latestCommentText, 34) : `${commentCount} 条记录`,
          badge: isActiveWork ? '当前' : '进展',
          status: isActiveWork ? 'working' : 'done',
          isCurrent: isActiveWork,
          startedAt: events[0]?.createdAt ?? item.createdAt,
          updatedAt: item.lastActivityAt,
          workspaceId: bot?.workspaceId,
          summary: latestCommentText ?? item.title,
          links: [],
          timeline: timeline.slice(-4),
          eventCount: commentCount,
          layer: spineLayer,
          x: 0,
          y: 0,
          width: 192,
          height: 68
        })
        addEdge({
          id: `edge:${prevId}->${cId}`,
          from: prevId,
          to: cId,
          kind: 'flow',
          at: item.lastActivityAt
        })
        spineIds.push(cId)
        spineLayer += 1
        if (isActiveWork) currentStepLabel = 'Bot 推进中'
      }
    }

    // Attach MR / PR / URL links milestone if present
    if (externalLinks.length > 0) {
      const prevId = spineIds[spineIds.length - 1]
      const linkNodeId = `ms:${item.uid}:links`
      addNode({
        id: linkNodeId,
        kind: 'milestone',
        milestoneKind: 'link',
        botId: item.ownerBotId,
        itemUid: item.uid,
        itemNumber: item.number,
        title: externalLinks.length === 1 ? externalLinks[0].label : `关联 MR/链接 (${externalLinks.length})`,
        subtitle: externalLinks.map((l) => l.label).slice(0, 2).join(' · '),
        badge: 'MR / 链接',
        status: 'done',
        isCurrent: false,
        updatedAt: item.lastActivityAt,
        workspaceId: bot?.workspaceId,
        summary: externalLinks.map((l) => l.ref).join('\n'),
        links: externalLinks,
        timeline: [],
        layer: spineLayer,
        x: 0,
        y: 0,
        width: 192,
        height: 68
      })
      addEdge({
        id: `edge:${prevId}->${linkNodeId}`,
        from: prevId,
        to: linkNodeId,
        kind: 'flow',
        at: item.lastActivityAt
      })
      spineIds.push(linkNodeId)
      spineLayer += 1
    }

    // Terminal milestone for done / canceled
    if (item.status === 'done' || item.status === 'canceled') {
      const prevId = spineIds[spineIds.length - 1]
      const endId = `ms:${item.uid}:${item.status}`
      addNode({
        id: endId,
        kind: 'milestone',
        milestoneKind: item.status,
        botId: item.ownerBotId,
        itemUid: item.uid,
        itemNumber: item.number,
        title: item.status === 'done' ? '已完成' : '已取消',
        subtitle: item.closeNote ? truncateText(item.closeNote, 32) : `#${item.number} 归档`,
        badge: item.status === 'done' ? 'Done' : 'Canceled',
        status: item.status,
        isCurrent: false,
        startedAt: item.closedAt ?? item.updatedAt,
        endedAt: item.closedAt ?? item.updatedAt,
        updatedAt: item.closedAt ?? item.updatedAt,
        workspaceId: bot?.workspaceId,
        summary: item.closeNote ?? item.doneMeans ?? '任务已闭环',
        links: externalLinks,
        timeline: timeline.slice(-3),
        layer: spineLayer,
        x: 0,
        y: 0,
        width: 176,
        height: 66
      })
      addEdge({
        id: `edge:${prevId}->${endId}`,
        from: prevId,
        to: endId,
        kind: 'flow',
        at: item.closedAt ?? item.updatedAt
      })
      spineIds.push(endId)
    }

    // Attach any subagents spawned directly on the item's chat session
    if (item.chatId) {
      const chatSubs = subagentsBySession.get(item.chatId) ?? []
      for (const sub of chatSubs) {
        const subId = `subagent:${sub.sessionId}:${sub.subagentId}`
        if (nodeMap.has(subId)) continue
        const sStatus = inferSubagentStatus(sub.state)
        addNode({
          id: subId,
          kind: 'subagent',
          botId: item.ownerBotId,
          itemUid: item.uid,
          itemNumber: item.number,
          sessionId: sub.sessionId,
          title: truncateText(sub.label, 40),
          subtitle: sub.tokens ? `${Math.round(sub.tokens / 1000)}k tok` : 'Subagent',
          badge: 'Subagent',
          status: sStatus,
          isCurrent: sStatus === 'working',
          startedAt: sub.startedAt,
          endedAt: sub.settledAt,
          updatedAt: sub.settledAt ?? sub.startedAt,
          workspaceId: bot?.workspaceId,
          summary: sub.lastMessage ?? sub.label,
          links: [],
          timeline: [],
          layer: 3,
          x: 0,
          y: 0,
          width: 196,
          height: 64
        })
        addEdge({
          id: `edge:${createdNodeId}->${subId}`,
          from: createdNodeId,
          to: subId,
          kind: 'subagent',
          label: 'Subagent',
          at: sub.startedAt
        })
      }
    }

    // Guarantee current-step highlight for active items
    const itemNodes = nodes.filter((n) => n.itemUid === item.uid && n.id !== itemNodeId)
    const activeWorkerNode = [...itemNodes].reverse().find((n) => n.kind === 'worker' && n.status === 'working')
    if (activeWorkerNode) {
      for (const n of itemNodes) {
        if (n.id !== activeWorkerNode.id && n.status !== 'needs_you' && n.status !== 'waiting') {
          n.isCurrent = false
        }
      }
      activeWorkerNode.isCurrent = true
      currentStepLabel = `执行中: ${truncateText(activeWorkerNode.title, 20)}`
    } else if (ACTIVE_ITEM_STATUSES.has(item.status) && !itemNodes.some((n) => n.isCurrent)) {
      const lastSpine = nodeMap.get(spineIds[spineIds.length - 1])
      if (lastSpine) {
        lastSpine.isCurrent = true
        if (item.status === 'working' && lastSpine.status === 'done') {
          lastSpine.status = 'working'
        }
        currentStepLabel = lastSpine.title
      }
    }

    // Populate per-bot brief & attention list
    const briefList = botTaskBriefs.get(item.ownerBotId) ?? []
    briefList.push({
      nodeId: itemNodeId,
      itemUid: item.uid,
      number: item.number,
      title: item.title,
      status: item.status,
      updatedAt: item.lastActivityAt,
      currentStepLabel: currentStepLabel || undefined,
      dispatchCount: itemDispatches.length,
      crossBotCount: 0,
      workspaceId: bot?.workspaceId
    })
    botTaskBriefs.set(item.ownerBotId, briefList)

    if (item.status === 'needs_you' || item.status === 'working' || item.status === 'waiting') {
      attention.push({
        nodeId: itemNodeId,
        botId: item.ownerBotId,
        botName: bot?.name ?? item.ownerBotId.slice(0, 8),
        itemNumber: item.number,
        title: item.title,
        status: item.status,
        hint: currentStepLabel || latestStatusNote || latestCommentText || item.status,
        updatedAt: item.lastActivityAt,
        workspaceId: bot?.workspaceId
      })
    }
  }

  // Add unlinked recent/active dispatches as synthetic task groups
  for (const [groupKey, grp] of unlinkedByGroup.entries()) {
    visibleBotIds.add(grp.botId)
    const bot = botMap.get(grp.botId)
    const botNodeId = `bot:${grp.botId}`
    const syntheticId = `session:${groupKey}`
    const sorted = [...grp.dispatches].sort((a, b) => a.createdAt - b.createdAt)
    const sessionMeta = data.sessions.find((s) => s.sessionId === grp.sessionId)
    const groupTitle = sessionMeta?.title
      ? truncateText(sessionMeta.title, 54)
      : cleanDispatchTitle(sorted[0].title)

    addNode({
      id: syntheticId,
      kind: 'item',
      botId: grp.botId,
      sessionId: grp.sessionId,
      title: groupTitle,
      subtitle: `无单会话 · ${sorted.length} Worker`,
      badge: '会话任务',
      status: grp.status,
      isCurrent: false,
      startedAt: sorted[0].createdAt,
      updatedAt: grp.latestAt,
      workspaceId: bot?.workspaceId,
      summary: sorted[sorted.length - 1].progressNote ?? sorted[0].title,
      links: [],
      timeline: sorted.map((d) => ({
        id: `unlinked:${d.dispatchId}`,
        kind: inferDispatchStatus(d),
        actorLabel: d.agent ?? 'Worker',
        summary: cleanDispatchTitle(d.title),
        detail: d.progressNote ?? d.reason,
        at: d.createdAt
      })),
      layer: 1,
      x: 0,
      y: 0,
      width: 252,
      height: 80
    })
    addEdge({
      id: `edge:${botNodeId}->${syntheticId}`,
      from: botNodeId,
      to: syntheticId,
      kind: 'owns',
      at: sorted[0].createdAt
    })
    recordChatAnchor(grp.sessionId, syntheticId, grp.botId, grp.latestAt)

    const visited = new Set<string>()
    const groupIds = new Set(sorted.map((d) => d.dispatchId))
    const roots = sorted.filter(
      (d) =>
        !(d.followUpOfDispatchId && groupIds.has(d.followUpOfDispatchId)) &&
        !(d.retryOfDispatchId && groupIds.has(d.retryOfDispatchId)) &&
        !(d.creatorDispatchId && groupIds.has(d.creatorDispatchId))
    )
    let prevId = syntheticId
    let lyr = 2
    for (const root of roots.slice(-4)) {
      const wNode = attachDispatchSubtree(
        root,
        prevId,
        'flow',
        undefined,
        grp.botId,
        undefined,
        undefined,
        lyr,
        sorted,
        visited,
        bot?.workspaceId
      )
      if (wNode) {
        prevId = wNode.id
        lyr += 1
      }
    }

    const briefList = botTaskBriefs.get(grp.botId) ?? []
    briefList.push({
      nodeId: syntheticId,
      title: groupTitle,
      status: grp.status,
      updatedAt: grp.latestAt,
      currentStepLabel: grp.status === 'working' ? 'Worker 执行中' : undefined,
      dispatchCount: sorted.length,
      crossBotCount: 0,
      workspaceId: bot?.workspaceId
    })
    botTaskBriefs.set(grp.botId, briefList)

    if (grp.status === 'working' || grp.status === 'needs_you') {
      attention.push({
        nodeId: syntheticId,
        botId: grp.botId,
        botName: bot?.name ?? grp.botId.slice(0, 8),
        title: groupTitle,
        status: grp.status,
        hint: sorted[sorted.length - 1].progressNote ?? '活跃会话派发',
        updatedAt: grp.latestAt,
        workspaceId: bot?.workspaceId
      })
    }
  }

  // Ensure every Bot with visible items (or all bots if none have visible items) gets a Layer 1 Bot Node
  if (visibleBotIds.size === 0) {
    for (const bot of data.bots) visibleBotIds.add(bot.id)
  }

  // Resolve cross-bot handoff & question edges BEFORE creating bot nodes so connected bots are included
  // Aggregate repeated messages between the same (fromBotId, toBotId, kind) into one crisp labeled edge
  const pendingCrossMap = new Map<
    string,
    {
      fromNodeId: string
      toNodeId: string
      fromBotId: string
      toBotId: string
      kind: 'cross_bot_handoff' | 'cross_bot_question'
      subject: string
      at: number
      count: number
    }
  >()

  const resolveEndpoint = (
    sessionId: string | undefined,
    botIdHint: string | undefined,
    msgAt: number
  ): { nodeId: string; botId: string } | null => {
    const botId = (sessionId ? data.sessionToBotId[sessionId] : undefined) ?? botIdHint
    if (!botId) return null
    if (sessionId) {
      const anchors = chatToAnchorNodes.get(sessionId)
      if (anchors && anchors.length > 0) {
        const best = [...anchors].sort((a, b) => Math.abs(a.at - msgAt) - Math.abs(b.at - msgAt))[0]
        return { nodeId: best.nodeId, botId: best.botId }
      }
    }
    return { nodeId: `bot:${botId}`, botId }
  }

  const recordCrossWake = (
    fromEnd: { nodeId: string; botId: string },
    toEnd: { nodeId: string; botId: string },
    kind: 'cross_bot_handoff' | 'cross_bot_question',
    subject: string,
    at: number
  ) => {
    // Route cross-bot links cleanly between Bot nodes when linking distinct bots without a matching target item,
    // or directly from active item -> target bot/item; deduplicate by (fromBotId, toBotId, kind) to avoid spaghetti.
    const pairKey = `${fromEnd.botId}->${toEnd.botId}:${kind}`
    const existing = pendingCrossMap.get(pairKey)
    if (existing) {
      existing.count += 1
      if (at > existing.at) {
        existing.at = at
        existing.subject = subject
        existing.fromNodeId = fromEnd.nodeId
        existing.toNodeId = toEnd.nodeId
      }
      return
    }
    visibleBotIds.add(fromEnd.botId)
    visibleBotIds.add(toEnd.botId)
    pendingCrossMap.set(pairKey, {
      fromNodeId: fromEnd.nodeId,
      toNodeId: toEnd.nodeId,
      fromBotId: fromEnd.botId,
      toBotId: toEnd.botId,
      kind,
      subject,
      at,
      count: 1
    })
  }

  for (const msg of data.crossMessages) {
    const inWindow =
      range === 'all' ||
      (range === '7d' && nowMs - msg.createdAt <= SEVEN_DAYS_MS) ||
      (range === 'active_24h' && nowMs - msg.createdAt <= DAY_MS) ||
      (range === 'active' && nowMs - msg.createdAt <= 6 * HOUR_MS)
    if (!inWindow) continue

    const fromHintBot = msg.fromBotNameHint
      ? data.bots.find(
          (b) => b.name === msg.fromBotNameHint || `bot:${b.name}` === msg.fromBotNameHint
        )?.id
      : undefined
    const fromEnd = resolveEndpoint(msg.fromSessionId, fromHintBot, msg.createdAt)
    const toEnd = resolveEndpoint(msg.toSessionId, undefined, msg.createdAt)
    if (!fromEnd || !toEnd || fromEnd.nodeId === toEnd.nodeId) continue
    if (
      !visibleBotIds.has(fromEnd.botId) &&
      !visibleBotIds.has(toEnd.botId) &&
      range !== 'all'
    ) {
      continue
    }

    const edgeKind = msg.type === 'handoff' ? 'cross_bot_handoff' : 'cross_bot_question'
    recordCrossWake(fromEnd, toEnd, edgeKind, truncateText(msg.subject, 48), msg.createdAt)
  }

  const msgById = new Map(data.crossMessages.map((m) => [m.id, m]))
  for (const del of data.delegations) {
    if (msgById.has(del.messageId)) continue
    const inWindow =
      range === 'all' ||
      (range === '7d' && nowMs - del.lastAt <= SEVEN_DAYS_MS) ||
      (range === 'active_24h' && nowMs - del.lastAt <= DAY_MS)
    if (!inWindow) continue
    const fromEnd = resolveEndpoint(del.source, undefined, del.lastAt)
    const toEnd = resolveEndpoint(del.target, undefined, del.lastAt)
    if (!fromEnd || !toEnd || fromEnd.nodeId === toEnd.nodeId) continue
    recordCrossWake(fromEnd, toEnd, 'cross_bot_question', '跨会话委托', del.lastAt)
  }

  const pendingCrossEdges = [...pendingCrossMap.values()]

  // Create Bot Layer-1 nodes for all visible bots
  for (const botId of visibleBotIds) {
    const bot = botMap.get(botId) ?? {
      id: botId,
      name: `Bot ${botId.slice(0, 6)}`,
      agent: 'antigravity',
      dirPath: '',
      folderName: botId.slice(0, 8)
    }
    const counts = botCounts.get(botId) ?? {
      workingCount: 0,
      needsYouCount: 0,
      waitingCount: 0,
      done24hCount: 0
    }
    const bStatus = botOverallStatus(counts)
    const briefs = botTaskBriefs.get(botId) ?? []
    const statParts: string[] = []
    if (counts.workingCount > 0) statParts.push(`${counts.workingCount} 运行中`)
    if (counts.needsYouCount > 0) statParts.push(`${counts.needsYouCount} 待拍板`)
    if (counts.waitingCount > 0) statParts.push(`${counts.waitingCount} 等待`)
    if (counts.done24hCount > 0) statParts.push(`${counts.done24hCount} 今日完成`)

    addNode({
      id: `bot:${botId}`,
      kind: 'bot',
      botId,
      title: bot.name,
      subtitle: statParts.join(' · ') || `${briefs.length} 条任务`,
      badge: bot.agent,
      status: bStatus,
      isCurrent: counts.workingCount > 0 || counts.needsYouCount > 0,
      agent: bot.agent,
      workspaceId: bot.workspaceId,
      summary: statParts.join(' / ') || '当前无进行中任务',
      links: [],
      timeline: briefs.slice(0, 8).map((b) => ({
        id: `bot-brief:${b.nodeId}`,
        kind: b.status,
        actorLabel: bot.name,
        summary: b.number ? `#${b.number} ${b.title}` : b.title,
        detail: b.currentStepLabel,
        at: b.updatedAt
      })),
      layer: 0,
      x: 0,
      y: 0,
      width: 216,
      height: 84
    })
  }

  // Emit cross-bot edges
  for (const ce of pendingCrossEdges) {
    if (!nodeMap.has(ce.fromNodeId) || !nodeMap.has(ce.toNodeId)) continue
    const sameBot = ce.fromBotId === ce.toBotId
    const labelPrefix = ce.kind === 'cross_bot_handoff' ? '转交' : '问询'
    const baseLabel = sameBot ? `跨会话${labelPrefix}` : `跨Bot${labelPrefix}`
    addEdge({
      id: `edge:cross:${ce.fromNodeId}->${ce.toNodeId}:${ce.kind}`,
      from: ce.fromNodeId,
      to: ce.toNodeId,
      kind: ce.kind,
      label: ce.count > 1 ? `${baseLabel} ×${ce.count}` : baseLabel,
      subject: ce.subject,
      at: ce.at,
      isCrossBot: true
    })
    // Increment crossBotCount on item briefs
    for (const brief of botTaskBriefs.get(ce.fromBotId) ?? []) {
      if (brief.nodeId === ce.fromNodeId) brief.crossBotCount += 1
    }
    for (const brief of botTaskBriefs.get(ce.toBotId) ?? []) {
      if (brief.nodeId === ce.toNodeId) brief.crossBotCount += 1
    }
  }

  // Build ordered BotSummary list (include all bots so sidebar shows full roster)
  const bots: BotSummary[] = data.bots
    .map((bot) => {
      const counts = botCounts.get(bot.id) ?? {
        workingCount: 0,
        needsYouCount: 0,
        waitingCount: 0,
        done24hCount: 0
      }
      const items = (botTaskBriefs.get(bot.id) ?? []).sort((a, b) => b.updatedAt - a.updatedAt)
      return {
        id: bot.id,
        name: bot.name,
        agent: bot.agent,
        avatar: bot.avatar,
        dirPath: bot.dirPath,
        workspaceId: bot.workspaceId,
        status: botOverallStatus(counts),
        workingCount: counts.workingCount,
        needsYouCount: counts.needsYouCount,
        waitingCount: counts.waitingCount,
        done24hCount: counts.done24hCount,
        totalVisibleItems: items.length,
        items
      } satisfies BotSummary
    })
    .sort((a, b) => {
      const score = (x: BotSummary) =>
        x.needsYouCount * 1000 +
        x.workingCount * 500 +
        x.waitingCount * 200 +
        x.totalVisibleItems * 10 +
        x.done24hCount
      const diff = score(b) - score(a)
      return diff !== 0 ? diff : a.name.localeCompare(b.name, 'zh-CN')
    })

  // Sort attention list: needs_you first, then working, then waiting, newest first
  const attRank: Record<NodeStatus, number> = {
    needs_you: 0,
    working: 1,
    waiting: 2,
    failed: 3,
    planned: 4,
    done: 5,
    canceled: 6,
    idle: 7
  }
  attention.sort((a, b) => {
    const r = attRank[a.status] - attRank[b.status]
    return r !== 0 ? r : b.updatedAt - a.updatedAt
  })

  // Run deterministic layered DAG layout
  const layout = layoutGraph(nodes, edges, bots)

  const activeBots = bots.filter(
    (b) => b.workingCount > 0 || b.needsYouCount > 0 || b.waitingCount > 0
  ).length
  const crossBotEdges = edges.filter((e) => e.isCrossBot).length

  const metrics: GlobalMetrics = {
    botCount: bots.length,
    activeBots,
    working: globalWorking,
    needsYou: globalNeedsYou,
    waiting: globalWaiting,
    done24h: globalDone24h,
    totalNodes: nodes.length,
    totalEdges: edges.length,
    crossBotEdges
  }

  return {
    revision,
    generatedAt: nowMs,
    range,
    sourceStatus: data.sourceStatus,
    metrics,
    bots,
    attention: attention.slice(0, 12),
    nodes,
    edges,
    bounds: layout.bounds,
    bandHeaders: layout.bandHeaders
  }
}
