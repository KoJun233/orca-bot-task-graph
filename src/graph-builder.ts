import type {
  AttentionTask,
  AutomationTriggerInfo,
  BotCollaborationEdge,
  BotCollaborationTaskLink,
  BotSummary,
  BotTaskBrief,
  CrossBotLinkRef,
  CrossBotRelationKind,
  DecisionGateInfo,
  EscalationEvent,
  ExternalLinkRef,
  GlobalMetrics,
  GraphEdge,
  GraphNode,
  GraphSnapshot,
  LifecycleStage,
  MidRunMessage,
  NodeStatus,
  PendingDecision,
  QaRound,
  TaskGraph,
  TimelineEntry,
  TimeRange,
  WorkerAskItem,
  WorkerSessionSummary
} from './protocol.ts'
import type {
  CollectedData,
  RawAutomationMeta,
  RawBot,
  RawDecisionGate,
  RawDispatch,
  RawEscalation,
  RawItem,
  RawItemEvent,
  RawItemLink,
  RawItemQaPair,
  RawMidRunMessage,
  RawPrWatch,
  RawRemoteDispatch,
  RawSubagentRun,
  RawWorkerAsk
} from './collector.ts'
import {
  computeQaNodeWidth,
  L2_NODE_HEIGHT,
  L2_NODE_WIDTH,
  L2_QA_NODE_HEIGHT,
  layoutTaskGraph,
  pickDefaultTaskId
} from './layout.ts'
import {
  formatSnoozeUntilFull,
  isItemSnoozed,
  resolveRemoteHost
} from './shared/format.ts'
import { extractStepLocateKeyword } from './shared/navigate.ts'
import {
  classifyTaskWorkers,
  formatShortSessionId,
  resolveWorkerSessionKey,
  type TaskWorkerClassificationResult
} from './worker-collab.ts'

export { pickDefaultTaskId }

const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS
const SEVEN_DAYS_MS = 7 * DAY_MS
const THIRTY_DAYS_MS = 30 * DAY_MS

export function startOfLocalDayMs(nowMs: number): number {
  const d = new Date(nowMs)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
}

const ACTIVE_ITEM_STATUSES = new Set<RawItem['status']>([
  'working',
  'needs_you',
  'waiting',
  'planned'
])

export const SYNC_BACK_PATTERN =
  /同步|归档|完结|已完成|待审核|待审|进度|已合入|已创建|汇报|\b(sync|archive|summary|report|merged|completed|review)\b/i

/**
 * Distinguishes cross-Bot `handoff` messages into:
 * - `sync_back` (回传同步): status sync / MR review / completion / archive handoffs
 * - `handoff` (派发): delegating new work or sub-tasks to a peer Bot
 * while preserving `question` (问询) as-is.
 */
export function classifyCrossBotRelation(
  type: 'handoff' | 'question',
  subject?: string,
  body?: string
): CrossBotRelationKind {
  if (type === 'question') return 'question'
  const text = `${subject ?? ''}\n${body ?? ''}`
  if (SYNC_BACK_PATTERN.test(text)) {
    return 'sync_back'
  }
  return 'handoff'
}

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

function truncateMultiline(text: string, maxLen: number): string {
  const clean = text.trim()
  if (clean.length <= maxLen) return clean
  return `${clean.slice(0, maxLen - 1)}…`
}

function dispatchStartAt(d: RawDispatch): number {
  return d.dispatchedAt ?? d.createdAt
}

function dispatchEndAt(d: RawDispatch): number | undefined {
  const dStatus = inferDispatchStatus(d)
  return (
    d.completedAt ??
    (dStatus === 'done' || dStatus === 'failed' || dStatus === 'canceled' ? d.changedAt : undefined)
  )
}

interface QaGroup {
  id: string
  rounds: RawItemQaPair[]
  firstAskedAt: number
  lastAnsweredAt: number
  totalResponseMs: number
}

/**
 * Groups consecutive answered Q&A rounds when NO Worker started or completed between them
 * (anti-spam merging for multi-round discovery interviews like `/grill-me`), while keeping
 * Q&A rounds separated by real Worker activity as distinct causal nodes.
 */
function groupAnsweredQaPairs(
  answered: readonly RawItemQaPair[],
  dispatches: readonly RawDispatch[]
): QaGroup[] {
  if (answered.length === 0) return []

  const workerActivityTs: number[] = []
  for (const d of dispatches) {
    workerActivityTs.push(dispatchStartAt(d))
    const endAt = dispatchEndAt(d)
    if (endAt !== undefined) workerActivityTs.push(endAt)
  }

  const sorted = [...answered].sort((a, b) => {
    if (a.askedAt !== b.askedAt) return a.askedAt - b.askedAt
    return a.askEventNum - b.askEventNum
  })

  const groups: QaGroup[] = []
  let bucket: RawItemQaPair[] = [sorted[0]]

  const flushBucket = (): void => {
    const first = bucket[0]
    const last = bucket[bucket.length - 1]
    const totalResponseMs =
      bucket.length === 1
        ? (first.responseDurationMs ?? 0)
        : bucket.reduce((sum, r) => sum + (r.responseDurationMs ?? 0), 0)
    groups.push({
      id: `qa:${first.itemUid}:${first.askEventId}`,
      rounds: bucket,
      firstAskedAt: first.askedAt,
      lastAnsweredAt: last.answeredAt ?? last.askedAt,
      totalResponseMs
    })
  }

  for (let i = 1; i < sorted.length; i += 1) {
    const prev = sorted[i - 1]
    const curr = sorted[i]
    const hasWorkerBetween = workerActivityTs.some(
      (ts) => ts > prev.askedAt && ts <= curr.askedAt
    )
    if (hasWorkerBetween) {
      flushBucket()
      bucket = [curr]
    } else {
      bucket.push(curr)
    }
  }
  flushBucket()

  return groups
}

function cleanDispatchTitle(raw: string): string {
  const cleaned = raw
    .replace(/^#\s*/, '')
    .replace(/^任务目标[：:]\s*/, '')
    .replace(/\s+/g, ' ')
    .trim()
  return truncateText(cleaned || 'Worker 执行', 56)
}

/**
 * Extracts a concise, non-sensitive display label from an Orca worktreeId
 * (e.g. `<uuid>::/.../demo-service/feat-role-menu` -> `feat-role-menu`).
 */
export function extractWorktreeLabel(worktreeId?: string): string | undefined {
  if (!worktreeId) return undefined
  const pathPart = worktreeId.includes('::')
    ? worktreeId.split('::').slice(1).join('::')
    : worktreeId
  const cleaned = pathPart.replace(/[\\/]+$/, '')
  if (!cleaned) return undefined
  const segs = cleaned.split(/[\\/]/).filter(Boolean)
  const leaf = segs[segs.length - 1]
  if (!leaf) return undefined
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(leaf)) return undefined
  return truncateText(leaf, 32)
}

/**
 * Assigns each dispatch in a task to its canonical physical Worker instance using:
 * 1. Shared `assigneeOrcaSessionId` (strongest physical worker session identity)
 * 2. Shared `terminalHandle` (physical worker terminal identity)
 * 3. Single sequential `follow_up` continuation chain (reusing the same worker when not a parallel fork)
 * Distinct workers (different sessions/terminals without a sequential follow_up link), sub-workers,
 * retries on separate workers, subagents, and cross-bot peers remain strictly distinct.
 */
function buildWorkerIdentityMap(
  dispatches: readonly RawDispatch[]
): Map<string, { groupKey: string; groupLabel?: string }> {
  const ids = dispatches.map((d) => d.dispatchId)
  const byId = new Map(dispatches.map((d) => [d.dispatchId, d]))
  const parent = new Map<string, string>(ids.map((id) => [id, id]))

  const find = (x: string): string => {
    let curr = x
    while (parent.get(curr) !== curr) {
      curr = parent.get(curr)!
    }
    let node = x
    while (node !== curr) {
      const nxt = parent.get(node)!
      parent.set(node, curr)
      node = nxt
    }
    return curr
  }

  const union = (a: string, b: string): void => {
    const ra = find(a)
    const rb = find(b)
    if (ra === rb) return
    const da = byId.get(ra)
    const db = byId.get(rb)
    if ((da?.createdAt ?? 0) <= (db?.createdAt ?? 0)) {
      parent.set(rb, ra)
    } else {
      parent.set(ra, rb)
    }
  }

  const bySession = new Map<string, string>()
  const byTerminal = new Map<string, string>()
  const followUpChildren = new Map<string, RawDispatch[]>()

  for (const d of dispatches) {
    if (d.assigneeOrcaSessionId) {
      const first = bySession.get(d.assigneeOrcaSessionId)
      if (first) union(first, d.dispatchId)
      else bySession.set(d.assigneeOrcaSessionId, d.dispatchId)
    }
    if (d.terminalHandle) {
      const first = byTerminal.get(d.terminalHandle)
      if (first) union(first, d.dispatchId)
      else byTerminal.set(d.terminalHandle, d.dispatchId)
    }
    if (d.followUpOfDispatchId && byId.has(d.followUpOfDispatchId)) {
      const arr = followUpChildren.get(d.followUpOfDispatchId) ?? []
      arr.push(d)
      followUpChildren.set(d.followUpOfDispatchId, arr)
    }
  }

  // Merge single sequential follow_up continuations (unless explicitly split across different worktrees)
  for (const [parentId, children] of followUpChildren.entries()) {
    if (children.length !== 1) continue
    const p = byId.get(parentId)
    const c = children[0]
    if (!p) continue
    const sameOrMissingSession =
      !p.assigneeOrcaSessionId ||
      !c.assigneeOrcaSessionId ||
      p.assigneeOrcaSessionId === c.assigneeOrcaSessionId
    const sameWorktree = Boolean(p.worktreeId && c.worktreeId && p.worktreeId === c.worktreeId)
    if (sameOrMissingSession || sameWorktree) {
      union(p.dispatchId, c.dispatchId)
    }
  }

  // Compute canonical groupKey & human-friendly groupLabel per connected physical Worker
  const labelByRoot = new Map<string, string>()
  for (const d of dispatches) {
    const root = find(d.dispatchId)
    if (!labelByRoot.has(root)) {
      const wtLabel = extractWorktreeLabel(d.worktreeId)
      if (wtLabel) labelByRoot.set(root, wtLabel)
    }
  }

  const out = new Map<string, { groupKey: string; groupLabel?: string }>()
  for (const d of dispatches) {
    const root = find(d.dispatchId)
    out.set(d.dispatchId, {
      groupKey: `wg:${root}`,
      groupLabel: labelByRoot.get(root)
    })
  }
  return out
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
    if (typeof data.title === 'string') detail = truncateText(data.title, 140)
  } else if (ev.kind === 'status') {
    const from = typeof data.from === 'string' ? data.from : ''
    const to = typeof data.to === 'string' ? data.to : ''
    const note = typeof data.note === 'string' ? data.note : ''
    summary = from ? `状态流转 ${from} → ${to}` : `状态变更为 ${to}`
    if (note) detail = truncateText(note, 180)
  } else if (ev.kind === 'commented') {
    const text = typeof data.text === 'string' ? data.text : ''
    summary = `${actorLabel} 评论`
    detail = truncateText(text, 180)
  } else if (ev.kind === 'linked') {
    const links = Array.isArray(data.links) ? data.links.map(String).join(', ') : ''
    summary = '关联资源'
    if (links) detail = truncateText(links, 140)
  } else if (ev.kind === 'edited') {
    summary = '更新任务信息'
  } else if (ev.kind === 'wait_ended') {
    summary = '等待条件解除'
  } else if (ev.kind === 'snoozed') {
    summary = '主人延后提醒'
    const until = typeof data.until === 'number' && Number.isFinite(data.until) ? data.until : undefined
    if (until !== undefined) {
      detail = `延后至 ${formatSnoozeUntilFull(until)}`
    }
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
  if (range === 'today') return isActive || timestampMs >= startOfLocalDayMs(nowMs)
  if (range === '7d') return isActive || nowMs - timestampMs <= SEVEN_DAYS_MS
  if (range === '30d') return isActive || nowMs - timestampMs <= THIRTY_DAYS_MS
  return true
}

function botOverallStatus(summary: {
  workingCount: number
  needsYouCount: number
  snoozedCount: number
  waitingCount: number
  done24hCount: number
}): NodeStatus {
  if (summary.workingCount > 0) return 'working'
  if (summary.needsYouCount > 0) return 'needs_you'
  if (summary.waitingCount > 0) return 'waiting'
  if (summary.snoozedCount > 0) return 'needs_you'
  if (summary.done24hCount > 0) return 'done'
  return 'idle'
}

interface TaskSessionAnchor {
  taskId: string
  botId: string
  itemNumber?: number
  title: string
  createdAt: number
  endAt: number
  lastAt: number
}

interface InternalTaskBuild {
  taskId: string
  botId: string
  botName: string
  itemUid?: string
  itemNumber?: number
  title: string
  status: NodeStatus
  updatedAt: number
  workspaceId?: string
  currentStepLabel?: string
  lifecycle: LifecycleStage[]
  nodes: GraphNode[]
  edges: GraphEdge[]
  nodeMap: Map<string, GraphNode>
  edgeSet: Set<string>
  spineIds: string[]
  brief: BotTaskBrief
  workerSessions: Map<string, string> // worker assigneeOrcaSessionId -> workerNodeId
  workerSessionsSummary?: WorkerSessionSummary[]
  isLightweight: boolean
  eventsCount: number
  latestSummary?: string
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

  const qaPairsByItem = new Map<string, RawItemQaPair[]>()
  for (const qa of data.itemQaPairs ?? []) {
    const arr = qaPairsByItem.get(qa.itemUid) ?? []
    arr.push(qa)
    qaPairsByItem.set(qa.itemUid, arr)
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

  // Index decision gates by orchestration taskId (all statuses; prefer pending over resolved)
  const gateByTaskId = new Map<string, RawDecisionGate>()
  const pendingGateByTaskId = new Map<string, RawDecisionGate>()
  for (const gate of data.decisionGates ?? []) {
    if (gate.status === 'pending' && !pendingGateByTaskId.has(gate.taskId)) {
      pendingGateByTaskId.set(gate.taskId, gate)
    }
    const existing = gateByTaskId.get(gate.taskId)
    if (!existing || (existing.status !== 'pending' && gate.status === 'pending')) {
      gateByTaskId.set(gate.taskId, gate)
    }
  }

  // P0-1: Index mid-run messages addressed to dispatch:<id>
  const midRunMsgsByDispatch = new Map<string, RawMidRunMessage[]>()
  for (const m of data.midRunMessages ?? []) {
    const arr = midRunMsgsByDispatch.get(m.dispatchId) ?? []
    arr.push(m)
    midRunMsgsByDispatch.set(m.dispatchId, arr)
  }

  // P0-2: Index Worker internal asks (question_threads) by dispatchId
  const workerAsksByDispatch = new Map<string, RawWorkerAsk[]>()
  for (const a of data.workerAsks ?? []) {
    const arr = workerAsksByDispatch.get(a.dispatchId) ?? []
    arr.push(a)
    workerAsksByDispatch.set(a.dispatchId, arr)
  }

  // P0-3: Index escalations by dispatchId (provenance first, then taskId, then fromHandle + window)
  const escalationsByDispatch = new Map<string, RawEscalation[]>()
  const dispatchesByAssigneeSession = new Map<string, RawDispatch[]>()
  const workerSessionIdSet = new Set<string>()
  for (const d of data.dispatches) {
    if (d.assigneeOrcaSessionId) {
      workerSessionIdSet.add(d.assigneeOrcaSessionId)
      const arr = dispatchesByAssigneeSession.get(d.assigneeOrcaSessionId) ?? []
      arr.push(d)
      dispatchesByAssigneeSession.set(d.assigneeOrcaSessionId, arr)
    }
  }
  const extractSessFromHandle = (handle: string): string | undefined => {
    const trimmed = handle.trim()
    if (trimmed.startsWith('orca_session_id:')) return trimmed.slice('orca_session_id:'.length).trim()
    if (trimmed.startsWith('dispatch:')) return undefined
    return trimmed || undefined
  }
  for (const esc of data.escalations ?? []) {
    let targetDispatchId = esc.dispatchId
    if (!targetDispatchId && esc.taskId) {
      targetDispatchId = dispatchByTaskId.get(esc.taskId)?.dispatchId
    }
    if (!targetDispatchId && esc.fromHandle) {
      if (esc.fromHandle.startsWith('dispatch:')) {
        targetDispatchId = esc.fromHandle.slice('dispatch:'.length).trim()
      } else {
        const sid = extractSessFromHandle(esc.fromHandle)
        const cands = sid ? (dispatchesByAssigneeSession.get(sid) ?? []) : []
        const best = cands
          .filter((d) => {
            const s = dispatchStartAt(d)
            const e = dispatchEndAt(d) ?? nowMs
            return esc.createdAt >= s - 60_000 && esc.createdAt <= e + 120_000
          })
          .sort((a, b) => Math.abs(dispatchStartAt(a) - esc.createdAt) - Math.abs(dispatchStartAt(b) - esc.createdAt))[0]
        targetDispatchId = best?.dispatchId
      }
    }
    if (!targetDispatchId) continue
    const arr = escalationsByDispatch.get(targetDispatchId) ?? []
    arr.push(esc)
    escalationsByDispatch.set(targetDispatchId, arr)
  }

  // P1-5: Cross-Bot reply status map (bot_request_outcomes + explicit reply_to messages)
  const replyStatusByMsgId = new Map<string, 'answered' | 'pending'>()
  for (const bro of data.botRequestOutcomes ?? []) {
    if (bro.outcome === 'answered' || bro.outcome === 'posted') {
      replyStatusByMsgId.set(bro.messageId, 'answered')
    } else if (bro.awaiting || bro.outcome === 'unanswered') {
      if (!replyStatusByMsgId.has(bro.messageId)) {
        replyStatusByMsgId.set(bro.messageId, 'pending')
      }
    }
  }
  for (const repliedId of data.repliedMessageIds ?? []) {
    replyStatusByMsgId.set(repliedId, 'answered')
  }

  // P1-6: PR watches by itemUid & cached automation metadata
  const prWatchesByItemUid = new Map<string, RawPrWatch[]>()
  for (const pw of data.prWatches ?? []) {
    const arr = prWatchesByItemUid.get(pw.itemUid) ?? []
    arr.push(pw)
    prWatchesByItemUid.set(pw.itemUid, arr)
  }
  const automationsById: Record<string, RawAutomationMeta> = data.automations ?? {}

  // P1-7: Remote dispatches by dispatchId
  const remoteByDispatchId = new Map<string, RawRemoteDispatch>()
  for (const rd of data.remoteDispatches ?? []) {
    remoteByDispatchId.set(rd.dispatchId, rd)
  }

  // Index subagents by parent sessionId (for Worker sessions)
  const subagentsBySession = new Map<string, RawSubagentRun[]>()
  for (const sub of data.subagents) {
    const arr = subagentsBySession.get(sub.sessionId) ?? []
    arr.push(sub)
    subagentsBySession.set(sub.sessionId, arr)
  }

  // P0-4: Strictly attribute Bot Home Chat subagents to the exact item they belong to
  // (NEVER leak an earlier item's Home Chat subagent onto a later item created after it ran!)
  const itemsByChatId = new Map<string, RawItem[]>()
  for (const it of data.items) {
    if (!it.chatId) continue
    const arr = itemsByChatId.get(it.chatId) ?? []
    arr.push(it)
    itemsByChatId.set(it.chatId, arr)
  }
  const chatSubagentsByItemUid = new Map<string, RawSubagentRun[]>()
  for (const sub of data.subagents) {
    // Subagents running inside a Worker session are strictly owned by that Worker, never Home Chat items
    if (workerSessionIdSet.has(sub.sessionId)) continue
    const chatItems = itemsByChatId.get(sub.sessionId)
    if (!chatItems || chatItems.length === 0) continue

    const subAt = sub.startedAt ?? sub.settledAt
    const mentionSource = [sub.turnPromptPreview ?? '', sub.label ?? '', sub.lastMessage ?? ''].join(' ')
    const mentionMatches = [...mentionSource.matchAll(/(?:#|item\s*#?)(\d{1,6})\b/gi)]
      .map((m) => Number(m[1]))
      .filter((n) => Number.isFinite(n) && n > 0)

    let matchedItem: RawItem | undefined
    // Pass 1: Explicit `#<number>` mention in the turn prompt / subagent label / lastMessage
    for (const num of mentionMatches) {
      const hit = chatItems.find(
        (it) => it.number === num && (subAt === undefined || it.createdAt <= subAt + 60_000)
      )
      if (hit) {
        matchedItem = hit
        break
      }
    }

    // Pass 2: Strict chronological active-window containment (item MUST have existed when subagent ran!)
    if (!matchedItem && subAt !== undefined) {
      const eligible = chatItems.filter((it) => it.createdAt <= subAt + 5_000)
      if (eligible.length > 0) {
        const withinActiveWindow = eligible.filter((it) => {
          const endBound = it.closedAt !== undefined ? it.closedAt + 60_000 : nowMs + 60_000
          return subAt <= endBound
        })
        const pool = withinActiveWindow.length > 0 ? withinActiveWindow : []
        if (pool.length > 0) {
          matchedItem = [...pool].sort((a, b) => {
            const spanA = (a.closedAt ?? nowMs) - a.createdAt
            const spanB = (b.closedAt ?? nowMs) - b.createdAt
            if (spanA !== spanB) return spanA - spanB
            return b.createdAt - a.createdAt
          })[0]
        }
      }
    } else if (!matchedItem && subAt === undefined && chatItems.length === 1) {
      // Single-item chat fallback when legacy DB lacks timestamps
      matchedItem = chatItems[0]
    }

    if (matchedItem) {
      const arr = chatSubagentsByItemUid.get(matchedItem.uid) ?? []
      arr.push(sub)
      chatSubagentsByItemUid.set(matchedItem.uid, arr)
    }
  }

  const formatMessageSenderLabel = (fromHandle: string): string => {
    const clean = fromHandle.trim()
    if (!clean) return 'Coordinator'
    if (clean.startsWith('bot:')) return clean.slice(4) || 'Bot'
    if (clean.startsWith('orca_session_id:')) {
      const sid = clean.slice('orca_session_id:'.length).trim()
      const bId = data.sessionToBotId[sid]
      if (bId) return botNameMap.get(bId) ?? 'Bot'
      return `Session ${sid.slice(0, 6)}`
    }
    const bId = data.sessionToBotId[clean]
    if (bId) return botNameMap.get(bId) ?? 'Bot'
    return truncateText(clean, 24)
  }

  // Map dispatches to items (direct link + origin_ref + transitive follow_up/retry/creator/parentTask)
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

  // Compute global metrics across ALL items (for accurate status bar regardless of view filter)
  let globalWorking = 0
  let globalNeedsYou = 0
  let globalSnoozed = 0
  let globalWaiting = 0
  let globalDone24h = 0

  const botCounts = new Map<
    string,
    {
      workingCount: number
      needsYouCount: number
      snoozedCount: number
      waitingCount: number
      done24hCount: number
    }
  >()
  for (const bot of data.bots) {
    botCounts.set(bot.id, {
      workingCount: 0,
      needsYouCount: 0,
      snoozedCount: 0,
      waitingCount: 0,
      done24hCount: 0
    })
  }

  for (const item of data.items) {
    const counts = botCounts.get(item.ownerBotId) ?? {
      workingCount: 0,
      needsYouCount: 0,
      snoozedCount: 0,
      waitingCount: 0,
      done24hCount: 0
    }
    botCounts.set(item.ownerBotId, counts)
    const itemSnoozed = isItemSnoozed(item.status, item.snoozedUntil, nowMs)
    if (item.status === 'working') {
      globalWorking += 1
      counts.workingCount += 1
    } else if (item.status === 'needs_you') {
      if (itemSnoozed) {
        globalSnoozed += 1
        counts.snoozedCount += 1
      } else {
        globalNeedsYou += 1
        counts.needsYouCount += 1
      }
    } else if (item.status === 'waiting') {
      globalWaiting += 1
      counts.waitingCount += 1
    } else if (item.status === 'done' && nowMs - (item.closedAt ?? item.updatedAt) <= DAY_MS) {
      globalDone24h += 1
      counts.done24hCount += 1
    }
  }

  // Select visible items for the chosen time range (generous limits for scrollable L1 card wall!)
  // NOTE: status === 'needs_you' (both immediate and snoozed) is ALWAYS included in active / active_24h
  // regardless of how old `last_activity_at` is!
  const maxVisibleItems =
    range === 'all' ? 250 : range === '30d' ? 200 : range === '7d' ? 150 : 80
  const visibleItems = data.items
    .filter((item) => {
      if (item.status === 'needs_you') return true
      const ts = Math.max(item.lastActivityAt, item.updatedAt, item.closedAt ?? 0)
      return isInTimeRange(item.status, ts, range, nowMs)
    })
    .sort((a, b) => {
      const rank = (it: RawItem) => {
        if (it.status === 'needs_you') {
          return isItemSnoozed(it.status, it.snoozedUntil, nowMs) ? 2 : 0
        }
        if (it.status === 'working') return 1
        if (it.status === 'waiting') return 3
        if (it.status === 'planned') return 4
        return 5
      }
      const rDiff = rank(a) - rank(b)
      if (rDiff !== 0) return rDiff
      return Math.max(b.lastActivityAt, b.updatedAt) - Math.max(a.lastActivityAt, a.updatedAt)
    })
    .slice(0, maxVisibleItems)

  // Unlinked recent/active dispatches grouped by creator session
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

  for (const grp of unlinkedByGroup.values()) {
    if (grp.status === 'working') {
      globalWorking += 1
      const c = botCounts.get(grp.botId)
      if (c) c.workingCount += 1
    }
  }

  const taskBuilds = new Map<string, InternalTaskBuild>()
  const taskOrder: string[] = []
  const botTaskBriefs = new Map<string, BotTaskBrief[]>()
  const attention: AttentionTask[] = []

  // Anchors for matching cross-bot messages to tasks/workers
  const chatToTaskAnchors = new Map<string, TaskSessionAnchor[]>()
  const workerSessionToTask = new Map<string, { taskId: string; nodeId: string; botId: string }>()
  const recordChatAnchor = (
    chatId: string | undefined,
    anchor: TaskSessionAnchor
  ) => {
    if (!chatId) return
    const arr = chatToTaskAnchors.get(chatId) ?? []
    arr.push(anchor)
    chatToTaskAnchors.set(chatId, arr)
  }

  const addTaskNode = (tb: InternalTaskBuild, node: GraphNode) => {
    tb.nodeMap.set(node.id, node)
    tb.nodes.push(node)
  }
  const addTaskEdge = (tb: InternalTaskBuild, edge: GraphEdge) => {
    const key = `${edge.from}|${edge.to}|${edge.kind}`
    if (tb.edgeSet.has(key) || edge.from === edge.to) return
    tb.edgeSet.add(key)
    tb.edges.push(edge)
  }

  const makeQaNode = (params: {
    id: string
    tb: InternalTaskBuild
    rounds: readonly RawItemQaPair[]
    qaStatus: 'answered' | 'pending'
    layer: number
    workspaceId?: string
    searchTokens: string[]
  }): GraphNode => {
    const { id, tb, rounds, qaStatus, layer, workspaceId, searchTokens } = params
    const first = rounds[0]
    const last = rounds[rounds.length - 1]
    const isPending = qaStatus === 'pending'

    const qaRounds: QaRound[] = rounds.map((r) => {
      const round: QaRound = {
        askEventId: r.askEventId,
        prompts: r.prompts.map((p) => truncateText(p, 260)),
        askedAt: r.askedAt,
        status: r.status
      }
      if (r.context) round.context = truncateMultiline(r.context, 1200)
      if (r.answerEventId) round.answerEventId = r.answerEventId
      if (r.answerText) round.answerText = truncateMultiline(r.answerText, 1200)
      if (r.answeredAt !== undefined) round.answeredAt = r.answeredAt
      if (r.responseDurationMs !== undefined) round.responseDurationMs = r.responseDurationMs
      if (r.questionId) round.questionId = r.questionId
      if (r.options && r.options.length > 0) round.options = r.options
      if (r.multiSelect) round.multiSelect = true
      if (r.questions && r.questions.length > 0) round.questions = r.questions
      return round
    })

    for (const r of rounds) {
      for (const p of r.prompts) searchTokens.push(truncateText(p, 260))
      if (r.context) searchTokens.push(truncateText(r.context, 240))
      if (r.answerText) searchTokens.push(truncateText(r.answerText, 400))
    }

    const primaryPrompt = last.prompts[0] ?? truncateText(last.context, 80) ?? '等待确认决策'
    const answerRaw = last.answerText ?? ''
    const qaQuestionPreview = truncateText(primaryPrompt, 42)
    const qaAnswerPreview = isPending ? '等待你的决策回复...' : truncateText(answerRaw, 42)
    const durationMs = isPending
      ? Math.max(0, nowMs - first.askedAt)
      : rounds.length === 1
        ? (first.responseDurationMs ?? 0)
        : rounds.reduce((sum, r) => sum + (r.responseDurationMs ?? 0), 0)

    const qaTimeline: TimelineEntry[] = []
    for (const r of rounds) {
      qaTimeline.push({
        id: `qa-ask:${r.askEventId}`,
        kind: 'qa_ask',
        actorLabel: tb.botName,
        summary: `Bot 提问：${truncateText(r.prompts[0] ?? '决策确认', 80)}`,
        detail: r.context ? truncateText(r.context, 180) : undefined,
        at: r.askedAt
      })
      if (r.status === 'answered' && r.answerText && r.answeredAt !== undefined) {
        qaTimeline.push({
          id: `qa-ans:${r.answerEventId ?? r.askEventId}`,
          kind: 'qa_answer',
          actorLabel: '主人',
          summary: '主人拍板回复',
          detail: truncateText(r.answerText, 180),
          at: r.answeredAt
        })
      }
    }

    const node: GraphNode = {
      id,
      kind: 'qa',
      botId: tb.botId,
      itemUid: tb.itemUid,
      itemNumber: tb.itemNumber,
      title: truncateText(primaryPrompt, 54),
      badge: '问答拍板',
      status: isPending ? 'needs_you' : 'done',
      isCurrent: isPending,
      startedAt: first.askedAt,
      updatedAt: isPending ? first.askedAt : (last.answeredAt ?? last.askedAt),
      durationMs,
      workspaceId,
      summary: isPending
        ? truncateText(last.context || primaryPrompt, 240)
        : truncateText(`问：${primaryPrompt} / 答：${answerRaw}`, 240),
      links: [],
      timeline: qaTimeline,
      eventCount: rounds.length,
      qaStatus,
      qaRounds,
      qaQuestionPreview,
      qaAnswerPreview,
      layer,
      x: 0,
      y: 0,
      width: computeQaNodeWidth(qaStatus, rounds.length),
      height: L2_QA_NODE_HEIGHT
    }
    if (isPending) {
      node.milestoneKind = 'needs_you'
      const rawCtx = last.context ? truncateMultiline(last.context, 1200) : undefined
      const decision: PendingDecision = {
        botName: tb.botName,
        questionText: truncateMultiline(primaryPrompt, 600),
        options: last.options ? [...last.options] : [],
        multiSelect: Boolean(last.multiSelect)
      }
      if (tb.itemNumber !== undefined) decision.itemNumber = tb.itemNumber
      if (last.questionId ?? last.askEventId) decision.questionId = last.questionId ?? last.askEventId
      if (rawCtx && rawCtx !== decision.questionText) decision.contextText = rawCtx
      if (last.questions && last.questions.length > 0) decision.questions = last.questions
      node.pendingDecision = decision
    } else if (last.answeredAt !== undefined) {
      node.endedAt = last.answeredAt
    }
    return node
  }

  // Helper: attach a dispatch + its wake children (subagents, follow_up, retry, sub_worker) into a TaskGraph
  const attachDispatchSubtree = (
    tb: InternalTaskBuild,
    dispatch: RawDispatch,
    parentNodeId: string,
    edgeKind: GraphEdge['kind'],
    edgeLabel: string | undefined,
    layer: number,
    allGroupDispatches: RawDispatch[],
    visitedDispatches: Set<string>,
    botHomeWorkspaceId: string | undefined,
    searchTokens: string[],
    options?: {
      onMainSpine?: boolean
      edgeQaGroups?: Map<string, QaGroup[]>
      emittedQaGroupIds?: Set<string>
      triggerQaNode?: GraphNode
      workerIdentities?: Map<string, { groupKey: string; groupLabel?: string }>
      workerClassification?: TaskWorkerClassificationResult
      handoffRole?: 'review' | 'handoff'
      parallelWorker?: boolean
    }
  ): { node: GraphNode | null; spineTailId: string; subagentCount: number } => {
    if (visitedDispatches.has(dispatch.dispatchId)) {
      return { node: null, spineTailId: parentNodeId, subagentCount: 0 }
    }
    visitedDispatches.add(dispatch.dispatchId)

    const onMainSpine = options?.onMainSpine ?? false
    const edgeQaGroups = options?.edgeQaGroups
    const emittedQaGroupIds = options?.emittedQaGroupIds
    const triggerQaNode = options?.triggerQaNode
    const workerIdentities = options?.workerIdentities
    const workerClassification = options?.workerClassification
    const workerIdentity = workerIdentities?.get(dispatch.dispatchId)
    const workerCls = workerClassification?.byDispatchId.get(dispatch.dispatchId)
    const isSubWorker = workerClassification?.subWorkerDispatchIds.has(dispatch.dispatchId) ?? false
    const rawSessionKey = workerCls?.sessionKey ?? resolveWorkerSessionKey(dispatch)
    const shortSessionId = workerCls?.shortSessionId ?? formatShortSessionId(rawSessionKey)

    const dStatus = inferDispatchStatus(dispatch)
    const startAt = dispatch.dispatchedAt ?? dispatch.createdAt
    const endAt =
      dispatch.completedAt ??
      (dStatus === 'done' || dStatus === 'failed' || dStatus === 'canceled'
        ? dispatch.changedAt
        : undefined)
    const durationMs =
      endAt && endAt >= startAt
        ? endAt - startAt
        : dStatus === 'working' && nowMs >= startAt
          ? nowMs - startAt
          : undefined

    const nodeId = `worker:${dispatch.dispatchId}`
    const cleanedTitle = cleanDispatchTitle(dispatch.title)
    searchTokens.push(cleanedTitle)
    if (dispatch.model) searchTokens.push(dispatch.model)
    if (dispatch.agent) searchTokens.push(dispatch.agent)
    const wtSearchLabel =
      workerCls?.groupLabel ?? workerIdentity?.groupLabel ?? extractWorktreeLabel(dispatch.worktreeId)
    if (wtSearchLabel) searchTokens.push(wtSearchLabel)
    if (dispatch.worktreeId) searchTokens.push(truncateText(dispatch.worktreeId, 160))
    if (shortSessionId) searchTokens.push(shortSessionId)
    if (workerCls) {
      searchTokens.push(`W${workerCls.workerIndex}`)
      if (workerCls.workerRole === 'review') searchTokens.push('审查', 'review')
    }

    const workerTimeline: TimelineEntry[] = [
      {
        id: `d-start:${dispatch.dispatchId}`,
        kind: 'dispatched',
        actorLabel: 'Orchestrator',
        summary: `派发 Worker (${dispatch.agent ?? 'agent'})`,
        detail: truncateText(dispatch.title, 160),
        at: startAt
      }
    ]
    if (dispatch.progressNote) {
      workerTimeline.push({
        id: `d-note:${dispatch.dispatchId}`,
        kind: 'progress',
        actorLabel: 'Worker',
        summary: '进展记录',
        detail: truncateText(dispatch.progressNote, 160),
        at: dispatch.changedAt ?? nowMs
      })
    }
    if (endAt) {
      workerTimeline.push({
        id: `d-end:${dispatch.dispatchId}`,
        kind: dStatus,
        actorLabel: 'Worker',
        summary: dStatus === 'failed' ? '执行失败' : dStatus === 'canceled' ? '已中止' : '执行完成',
        detail: dispatch.reason ? truncateText(dispatch.reason, 160) : undefined,
        at: endAt
      })
    }

    // P0-1: Mid-run messages addressed to this running dispatch
    const rawMidMsgs = midRunMsgsByDispatch.get(dispatch.dispatchId) ?? []
    const midRunMessages: MidRunMessage[] = rawMidMsgs.map((m) => ({
      id: m.id,
      dispatchId: m.dispatchId,
      subject: truncateText(m.subject, 72),
      bodyPreview: truncateText(m.bodyPreview, 180),
      type: m.type,
      fromLabel: formatMessageSenderLabel(m.fromHandle),
      createdAt: m.createdAt,
      ...(m.deliveredAt !== undefined ? { deliveredAt: m.deliveredAt } : {}),
      delivered: m.delivered
    }))
    for (const m of midRunMessages) {
      searchTokens.push(m.subject)
    }

    // P0-2: Worker internal asks to Bot (question_threads)
    const rawAsks = workerAsksByDispatch.get(dispatch.dispatchId) ?? []
    const workerAsks: WorkerAskItem[] = rawAsks.map((a) => ({
      messageId: a.messageId,
      dispatchId: a.dispatchId,
      questionSubject: truncateText(a.questionSubject, 72),
      questionText: truncateText(a.questionText, 180),
      ...(a.answerText ? { answerText: truncateText(a.answerText, 180) } : {}),
      ...(a.answerMessageId ? { answerMessageId: a.answerMessageId } : {}),
      status: a.status,
      createdAt: a.createdAt,
      ...(a.answeredAt !== undefined ? { answeredAt: a.answeredAt } : {}),
      ...(a.answeredAt !== undefined && a.answeredAt >= a.createdAt
        ? { responseDurationMs: a.answeredAt - a.createdAt }
        : {})
    }))
    for (const a of workerAsks) {
      searchTokens.push(a.questionSubject)
    }

    // P0-3: Escalations & retries
    const rawEscs = escalationsByDispatch.get(dispatch.dispatchId) ?? []
    const escalations: EscalationEvent[] = rawEscs.map((e) => {
      const recovered =
        dStatus === 'done' ||
        (dStatus === 'working' &&
          dispatch.changedAt !== undefined &&
          dispatch.changedAt > e.createdAt + 2_000)
      const recEnd = dStatus === 'done' ? endAt : dispatch.changedAt
      const recoveryDurationMs =
        recovered && recEnd !== undefined && recEnd >= e.createdAt
          ? recEnd - e.createdAt
          : undefined
      return {
        id: e.id,
        dispatchId: dispatch.dispatchId,
        subject: truncateText(e.subject, 72),
        reason: truncateText(e.bodyPreview || e.subject, 180),
        createdAt: e.createdAt,
        recovered,
        ...(recoveryDurationMs !== undefined ? { recoveryDurationMs } : {})
      }
    })
    for (const e of escalations) {
      searchTokens.push(e.subject)
    }

    // P1-7: Remote host & decision gate metadata
    const remoteRec = remoteByDispatchId.get(dispatch.dispatchId)
    const remoteHost = resolveRemoteHost(remoteRec?.environmentId, dispatch.hostScope)
    if (remoteHost) searchTokens.push(remoteHost, 'remote', '远程')

    const stepGate = gateByTaskId.get(dispatch.taskId)
    const gateInfo: DecisionGateInfo | undefined = stepGate
      ? {
          id: stepGate.id,
          taskId: stepGate.taskId,
          question: truncateText(stepGate.question, 180),
          options: [...stepGate.options],
          status: stepGate.status,
          ...(stepGate.resolution ? { resolution: truncateText(stepGate.resolution, 180) } : {}),
          createdAt: stepGate.createdAt,
          ...(stepGate.resolvedAt !== undefined ? { resolvedAt: stepGate.resolvedAt } : {})
        }
      : undefined
    if (gateInfo) searchTokens.push(gateInfo.question, 'gate', '闸门')

    if (workerClassification && workerClassification.sessions.length > 0 && !tb.workerSessionsSummary) {
      tb.workerSessionsSummary = workerClassification.sessions
    }

    const stepLocateKeyword = extractStepLocateKeyword({
      spec: dispatch.taskDescription,
      title: cleanedTitle,
      dispatchId: dispatch.dispatchId
    })

    const node: GraphNode = {
      id: nodeId,
      kind: 'worker',
      milestoneKind: 'worker',
      botId: tb.botId,
      itemUid: tb.itemUid,
      itemNumber: tb.itemNumber,
      dispatchId: dispatch.dispatchId,
      sessionId: dispatch.assigneeOrcaSessionId,
      title: cleanedTitle,
      badge: 'Worker',
      status: dStatus,
      isCurrent: dStatus === 'working',
      model: dispatch.model,
      agent: dispatch.agent,
      startedAt: startAt,
      endedAt: endAt,
      updatedAt: endAt ?? dispatch.changedAt ?? startAt,
      durationMs,
      workspaceId: dispatch.worktreeId ?? botHomeWorkspaceId,
      ...(dispatch.worktreeMissing ? { workspaceAvailable: false } : {}),
      terminalId: dispatch.terminalHandle,
      ...(dispatch.paneKey ? { paneKey: dispatch.paneKey } : {}),
      ...(stepLocateKeyword ? { stepLocateKeyword } : {}),
      summary: truncateText(dispatch.progressNote ?? dispatch.reason ?? dispatch.title, 240),
      links: [],
      timeline: workerTimeline,
      ...(midRunMessages.length > 0
        ? { midRunMessages, midRunMsgCount: midRunMessages.length }
        : {}),
      ...(workerAsks.length > 0 ? { workerAsks, workerAskCount: workerAsks.length } : {}),
      ...(escalations.length > 0 ? { escalations, escalationCount: escalations.length } : {}),
      ...(dispatch.retryOfDispatchId
        ? { isRetry: true, retryOfDispatchId: dispatch.retryOfDispatchId }
        : {}),
      ...(dispatch.failureCount && dispatch.failureCount > 0
        ? { failureCount: dispatch.failureCount }
        : {}),
      ...(dispatch.lastFailure ? { lastFailure: truncateText(dispatch.lastFailure, 180) } : {}),
      ...(remoteHost ? { remoteHost } : {}),
      ...(gateInfo ? { gateInfo } : {}),
      workerGroupKey: workerCls?.groupKey ?? workerIdentity?.groupKey ?? `wg:${dispatch.dispatchId}`,
      workerGroupLabel:
        workerCls?.groupLabel ?? workerIdentity?.groupLabel ?? extractWorktreeLabel(dispatch.worktreeId),
      workerSessionKey: rawSessionKey,
      shortSessionId,
      ...(workerCls
        ? {
            workerIndex: workerCls.workerIndex,
            workerRole: workerCls.workerRole,
            workerCollabMode: workerCls.collabMode,
            workerStepTransition: workerCls.stepTransition,
            ...(workerCls.isNewWorker ? { isNewWorker: true } : {}),
            ...(workerCls.isSessionSwitch ? { isSessionSwitch: true } : {})
          }
        : isSubWorker
          ? { isSubWorker: true }
          : {}),
      layer,
      x: 0,
      y: 0,
      width: L2_NODE_WIDTH,
      height: L2_NODE_HEIGHT
    }

    const matchingGate = pendingGateByTaskId.get(dispatch.taskId)
    if (matchingGate) {
      node.pendingDecision = {
        botName: tb.botName,
        ...(tb.itemNumber !== undefined ? { itemNumber: tb.itemNumber } : {}),
        questionText: truncateMultiline(matchingGate.question, 400),
        options: [...matchingGate.options],
        multiSelect: false,
        gateId: matchingGate.id
      }
    }

    if (triggerQaNode) {
      node.triggeredByQaNodeId = triggerQaNode.id
      const lastRound = triggerQaNode.qaRounds?.[triggerQaNode.qaRounds.length - 1]
      const replySource = lastRound?.answerText ?? triggerQaNode.qaAnswerPreview
      if (replySource) {
        node.triggeredByReplySummary = truncateText(replySource, 110)
      }
    }

    addTaskNode(tb, node)
    addTaskEdge(tb, {
      id: `edge:${parentNodeId}->${nodeId}`,
      from: parentNodeId,
      to: nodeId,
      kind: edgeKind,
      label: edgeLabel,
      at: startAt,
      ...(options?.handoffRole ? { handoffRole: options.handoffRole } : {}),
      ...(options?.parallelWorker ? { parallelWorker: true } : {})
    })

    if (dispatch.assigneeOrcaSessionId) {
      tb.workerSessions.set(dispatch.assigneeOrcaSessionId, nodeId)
      workerSessionToTask.set(dispatch.assigneeOrcaSessionId, {
        taskId: tb.taskId,
        nodeId,
        botId: tb.botId
      })
    }

    let subagentCount = 0
    let spineTailId = nodeId

    // Collect wake children (subagents + follow_up / retry / sub_worker) sorted chronologically
    type ChildAction =
      | { at: number; kind: 'subagent'; sub: RawSubagentRun }
      | { at: number; kind: 'follow_up' | 'retry' | 'sub_worker'; label: string; child: RawDispatch }

    const childActions: ChildAction[] = []

    if (dispatch.assigneeOrcaSessionId) {
      const subs = subagentsBySession.get(dispatch.assigneeOrcaSessionId) ?? []
      for (const sub of subs) {
        childActions.push({
          at: sub.startedAt ?? startAt,
          kind: 'subagent',
          sub
        })
      }
    }

    for (const child of allGroupDispatches) {
      if (visitedDispatches.has(child.dispatchId)) continue
      if (child.followUpOfDispatchId === dispatch.dispatchId) {
        childActions.push({
          at: child.dispatchedAt ?? child.createdAt,
          kind: 'follow_up',
          label: '追派',
          child
        })
      } else if (child.retryOfDispatchId === dispatch.dispatchId) {
        childActions.push({
          at: child.dispatchedAt ?? child.createdAt,
          kind: 'retry',
          label: '返工',
          child
        })
      } else if (
        child.creatorDispatchId === dispatch.dispatchId ||
        (child.parentTaskId && child.parentTaskId === dispatch.taskId)
      ) {
        childActions.push({
          at: child.dispatchedAt ?? child.createdAt,
          kind: 'sub_worker',
          label: '子 Worker',
          child
        })
      }
    }

    childActions.sort((a, b) => a.at - b.at)
    const followUpCount = childActions.filter((a) => a.kind === 'follow_up').length

    for (const act of childActions) {
      if (act.kind === 'subagent') {
        const sub = act.sub
        const subId = `subagent:${sub.sessionId}:${sub.subagentId}`
        if (tb.nodeMap.has(subId)) continue
        subagentCount += 1
        searchTokens.push(sub.label)
        const sStatus = inferSubagentStatus(sub.state)
        const subDuration =
          sub.startedAt && sub.settledAt && sub.settledAt >= sub.startedAt
            ? sub.settledAt - sub.startedAt
            : undefined
        addTaskNode(tb, {
          id: subId,
          kind: 'subagent',
          botId: tb.botId,
          itemUid: tb.itemUid,
          itemNumber: tb.itemNumber,
          sessionId: sub.sessionId,
          title: truncateText(sub.label, 48),
          subtitle: sub.tokens ? `${Math.round(sub.tokens / 1000)}k tokens` : undefined,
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
          width: L2_NODE_WIDTH,
          height: L2_NODE_HEIGHT
        })
        addTaskEdge(tb, {
          id: `edge:${nodeId}->${subId}`,
          from: nodeId,
          to: subId,
          kind: 'subagent',
          label: 'Subagent',
          at: sub.startedAt
        })
      } else {
        // Splice any inter-stage Q&A groups occurring between parent dispatch and this child dispatch
        const edgeKey = `${dispatch.dispatchId}->${act.child.dispatchId}`
        const midGroups = edgeQaGroups?.get(edgeKey) ?? []
        let childParentId = nodeId
        let childTriggerQa: GraphNode | undefined
        let nextLayer = layer + 1

        for (const grp of midGroups) {
          if (emittedQaGroupIds?.has(grp.id)) continue
          emittedQaGroupIds?.add(grp.id)
          const qaNode = makeQaNode({
            id: grp.id,
            tb,
            rounds: grp.rounds,
            qaStatus: 'answered',
            layer: nextLayer,
            workspaceId: botHomeWorkspaceId,
            searchTokens
          })
          addTaskNode(tb, qaNode)
          addTaskEdge(tb, {
            id: `edge:${childParentId}->${qaNode.id}`,
            from: childParentId,
            to: qaNode.id,
            kind: 'flow',
            at: grp.firstAskedAt
          })
          childParentId = qaNode.id
          childTriggerQa = qaNode
          nextLayer += 1
        }

        const childCls = workerClassification?.byDispatchId.get(act.child.dispatchId)
        const isSerialCrossSession =
          workerClassification?.mode === 'serial_relay' &&
          Boolean(workerCls && childCls && workerCls.sessionKey !== childCls.sessionKey)
        const childHandoffRole: 'review' | 'handoff' | undefined =
          isSerialCrossSession && !childTriggerQa
            ? childCls?.workerRole === 'review'
              ? 'review'
              : 'handoff'
            : undefined
        const childOnMainSpine = onMainSpine && act.kind === 'follow_up' && followUpCount === 1
        // Compact QA pill already carries the "decision triggered next round" semantic:
        // keep the orange follow_up arrow while omitting the redundant `追派 ?` edge pill.
        const childEdgeLabel =
          act.kind === 'follow_up' && childTriggerQa
            ? undefined
            : childHandoffRole
              ? childHandoffRole === 'review'
                ? '审查'
                : '交接'
              : act.label
        const res = attachDispatchSubtree(
          tb,
          act.child,
          childParentId,
          act.kind,
          childEdgeLabel,
          nextLayer,
          allGroupDispatches,
          visitedDispatches,
          botHomeWorkspaceId,
          searchTokens,
          {
            onMainSpine: childOnMainSpine,
            edgeQaGroups,
            emittedQaGroupIds,
            triggerQaNode: childTriggerQa,
            workerIdentities,
            workerClassification,
            handoffRole: childHandoffRole
          }
        )
        subagentCount += res.subagentCount
        if (childOnMainSpine && res.node) {
          spineTailId = res.spineTailId
        }
      }
    }

    return { node, spineTailId, subagentCount }
  }

  // ==================== Build L2 TaskGraphs for Visible Items ====================
  for (const item of visibleItems) {
    const bot = botMap.get(item.ownerBotId)
    const botName = bot?.name ?? `Bot ${item.ownerBotId.slice(0, 6)}`
    const events = eventsByItem.get(item.uid) ?? []
    const itemLinksRaw = linksByItem.get(item.uid) ?? []
    const itemDispatches = dispatchesByItem.get(item.uid) ?? []

    const timelineAll = events.map((ev) => toTimelineEntry(ev, botNameMap))
    const maxTl = range === 'all' ? 14 : 24
    const timeline =
      timelineAll.length > maxTl
        ? [timelineAll[0], ...timelineAll.slice(-(maxTl - 1))]
        : timelineAll

    const automationLinksRaw = itemLinksRaw.filter((l) => l.kind === 'automation')
    const externalLinks: ExternalLinkRef[] = itemLinksRaw
      .filter((l) => l.kind !== 'dispatch' && l.kind !== 'automation')
      .map((l) => ({
        kind: l.kind,
        ref: l.ref,
        label: extractLinkLabel(l)
      }))

    const isMrPrLink = (l: ExternalLinkRef): boolean =>
      l.kind === 'pr' ||
      l.label.startsWith('MR ') ||
      l.label.startsWith('PR ') ||
      /merge_requests\/|\/pull\//i.test(l.ref)
    const hasMrPrLink = externalLinks.some(isMrPrLink)

    const taskId = `item:${item.uid}`
    const itemIsSnoozed = isItemSnoozed(item.status, item.snoozedUntil, nowMs)
    const snoozedUntil = itemIsSnoozed ? item.snoozedUntil : undefined
    const snoozedAt = itemIsSnoozed ? item.snoozedAt : undefined
    const searchTokens: string[] = [botName, `#${item.number}`, item.title]
    if (itemIsSnoozed && snoozedUntil !== undefined) {
      searchTokens.push('延后', '延后提醒', 'snoozed', formatSnoozeUntilFull(snoozedUntil))
    }
    for (const lnk of externalLinks) {
      searchTokens.push(lnk.label)
      searchTokens.push(truncateText(lnk.ref, 200))
    }

    const latestComment = [...events].reverse().find((ev) => ev.kind === 'commented')
    const latestCommentText = latestComment
      ? truncateText(String(safeParseObj(latestComment.data).text ?? ''), 160)
      : undefined

    const latestStatusNote = [...events]
      .reverse()
      .map((ev) => (ev.kind === 'status' ? String(safeParseObj(ev.data).note ?? '') : ''))
      .find((n) => n.trim().length > 0)

    const needsYouEvents = events.filter(
      (ev) => ev.kind === 'status' && safeParseObj(ev.data).to === 'needs_you'
    )
    const waitingEvents = events.filter(
      (ev) => ev.kind === 'status' && safeParseObj(ev.data).to === 'waiting'
    )

    // 1. Task Root Node (always Col 0 on L2 spine)
    const rootNode: GraphNode = {
      id: taskId,
      kind: 'item',
      botId: item.ownerBotId,
      itemUid: item.uid,
      itemNumber: item.number,
      sessionId: item.chatId || undefined,
      title: truncateText(item.title, 64),
      badge: `#${item.number}`,
      status: item.status,
      isCurrent: false,
      startedAt: item.createdAt,
      endedAt: item.closedAt,
      updatedAt: item.lastActivityAt,
      durationMs: item.closedAt
        ? Math.max(0, item.closedAt - item.createdAt)
        : Math.max(0, nowMs - item.createdAt),
      workspaceId: bot?.workspaceId,
      doneMeans: item.doneMeans ? truncateText(item.doneMeans, 260) : undefined,
      description: item.description ? truncateText(item.description, 260) : undefined,
      summary:
        truncateText(
          latestStatusNote ?? latestCommentText ?? item.closeNote ?? item.description ?? '',
          240
        ) || undefined,
      links: externalLinks,
      timeline,
      eventCount: events.length,
      ...(itemIsSnoozed && snoozedUntil !== undefined
        ? {
            isSnoozed: true,
            snoozedUntil,
            ...(snoozedAt !== undefined ? { snoozedAt } : {})
          }
        : {}),
      layer: 0,
      x: 0,
      y: 0,
      width: L2_NODE_WIDTH,
      height: L2_NODE_HEIGHT
    }

    const brief: BotTaskBrief = {
      taskId,
      nodeId: taskId,
      itemUid: item.uid,
      number: item.number,
      title: item.title,
      status: item.status,
      updatedAt: item.lastActivityAt,
      stepCount: 0,
      dispatchCount: itemDispatches.length,
      subagentCount: 0,
      crossBotCount: 0,
      crossBotKinds: [],
      hasMrLink: hasMrPrLink,
      ...(itemIsSnoozed && snoozedUntil !== undefined
        ? {
            isSnoozed: true,
            snoozedUntil,
            ...(snoozedAt !== undefined ? { snoozedAt } : {})
          }
        : {}),
      workspaceId: bot?.workspaceId
    }

    const tb: InternalTaskBuild = {
      taskId,
      botId: item.ownerBotId,
      botName,
      itemUid: item.uid,
      itemNumber: item.number,
      title: item.title,
      status: item.status,
      updatedAt: item.lastActivityAt,
      workspaceId: bot?.workspaceId,
      lifecycle: [],
      nodes: [],
      edges: [],
      nodeMap: new Map(),
      edgeSet: new Set(),
      spineIds: [taskId],
      brief,
      workerSessions: new Map(),
      isLightweight: false,
      eventsCount: events.length,
      latestSummary: latestStatusNote ?? latestCommentText ?? item.closeNote ?? item.description
    }

    addTaskNode(tb, rootNode)
    recordChatAnchor(item.chatId, {
      taskId,
      botId: item.ownerBotId,
      itemNumber: item.number,
      title: item.title,
      createdAt: item.createdAt,
      endAt: item.closedAt ?? nowMs,
      lastAt: item.lastActivityAt
    })

    // 2. Worker Execution Chain + Causal Q&A Splicing (real-work nodes + decision Q&A nodes)
    const itemQaPairs = qaPairsByItem.get(item.uid) ?? []
    const answeredQas = itemQaPairs.filter((q) => q.status === 'answered')
    const pendingQa = itemQaPairs.find((q) => q.status === 'pending')
    const qaGroups = groupAnsweredQaPairs(answeredQas, itemDispatches)
    brief.qaCount = itemQaPairs.length

    const visitedDispatches = new Set<string>()
    const itemDispatchIds = new Set(itemDispatches.map((d) => d.dispatchId))
    const itemTaskIds = new Set(itemDispatches.map((d) => d.taskId))
    const itemWorkerClassification = classifyTaskWorkers(itemDispatches, taskId, nowMs)
    const rootDispatches = itemDispatches
      .filter((d) => {
        if (d.followUpOfDispatchId && itemDispatchIds.has(d.followUpOfDispatchId)) return false
        if (d.retryOfDispatchId && itemDispatchIds.has(d.retryOfDispatchId)) return false
        if (d.creatorDispatchId && itemDispatchIds.has(d.creatorDispatchId)) return false
        if (d.parentTaskId && itemTaskIds.has(d.parentTaskId)) return false
        return true
      })
      .sort((a, b) => {
        const cDiff = a.createdAt - b.createdAt
        if (cDiff !== 0) return cDiff
        return dispatchStartAt(a) - dispatchStartAt(b)
      })

    // Keep up to 24 roots for multi-Worker relay/handoff timelines (folding handles long timelines cleanly)
    const maxKeptRoots =
      itemWorkerClassification.mode === 'pingpong_handoff' ||
      itemWorkerClassification.mode === 'serial_relay'
        ? 24
        : 8
    const keptRoots =
      rootDispatches.length > maxKeptRoots
        ? [rootDispatches[0], ...rootDispatches.slice(-(maxKeptRoots - 1))]
        : rootDispatches

    // Collect follow_up / retry parent-child dispatch edges for exact inter-stage Q&A splicing
    interface DispatchSeqEdge {
      parent: RawDispatch
      child: RawDispatch
      kind: 'follow_up' | 'retry'
    }
    const seqEdges: DispatchSeqEdge[] = []
    for (const child of itemDispatches) {
      if (child.followUpOfDispatchId && itemDispatchIds.has(child.followUpOfDispatchId)) {
        const p = dispatchMap.get(child.followUpOfDispatchId)
        if (p) seqEdges.push({ parent: p, child, kind: 'follow_up' })
      } else if (child.retryOfDispatchId && itemDispatchIds.has(child.retryOfDispatchId)) {
        const p = dispatchMap.get(child.retryOfDispatchId)
        if (p) seqEdges.push({ parent: p, child, kind: 'retry' })
      }
    }

    const preWorkQaGroups: QaGroup[] = []
    const edgeQaGroups = new Map<string, QaGroup[]>()
    const beforeRootQaGroups = new Map<string, QaGroup[]>()
    const tailQaGroups: QaGroup[] = []
    const emittedQaGroupIds = new Set<string>()

    for (const grp of qaGroups) {
      if (keptRoots.length === 0) {
        tailQaGroups.push(grp)
        continue
      }
      const firstRootStart = dispatchStartAt(keptRoots[0])
      if (grp.firstAskedAt < firstRootStart) {
        preWorkQaGroups.push(grp)
        continue
      }

      // Check if this Q&A group sits causally between a parent dispatch and its follow_up/retry child
      const matchedEdge = seqEdges
        .filter((se) => {
          const pStart = dispatchStartAt(se.parent)
          const cStart = dispatchStartAt(se.child)
          return pStart <= grp.firstAskedAt + 5_000 && cStart >= grp.firstAskedAt
        })
        .sort((a, b) => {
          const aFu = a.kind === 'follow_up' ? 0 : 1
          const bFu = b.kind === 'follow_up' ? 0 : 1
          if (aFu !== bFu) return aFu - bFu
          const aAfterAns = dispatchStartAt(a.child) >= grp.lastAnsweredAt - 5_000 ? 0 : 1
          const bAfterAns = dispatchStartAt(b.child) >= grp.lastAnsweredAt - 5_000 ? 0 : 1
          if (aAfterAns !== bAfterAns) return aAfterAns - bAfterAns
          const aParentEnd = dispatchEndAt(a.parent)
          const bParentEnd = dispatchEndAt(b.parent)
          const aEndedBefore =
            aParentEnd !== undefined && aParentEnd <= grp.firstAskedAt + 10_000 ? 0 : 1
          const bEndedBefore =
            bParentEnd !== undefined && bParentEnd <= grp.firstAskedAt + 10_000 ? 0 : 1
          if (aEndedBefore !== bEndedBefore) return aEndedBefore - bEndedBefore
          return (
            Math.abs(dispatchStartAt(a.child) - grp.lastAnsweredAt) -
            Math.abs(dispatchStartAt(b.child) - grp.lastAnsweredAt)
          )
        })[0]

      if (matchedEdge) {
        const key = `${matchedEdge.parent.dispatchId}->${matchedEdge.child.dispatchId}`
        const arr = edgeQaGroups.get(key) ?? []
        arr.push(grp)
        edgeQaGroups.set(key, arr)
        continue
      }

      // Check if it sits between two root dispatches
      let placedBetweenRoots = false
      for (let k = 1; k < keptRoots.length; k += 1) {
        const rPrev = dispatchStartAt(keptRoots[k - 1])
        const rNext = dispatchStartAt(keptRoots[k])
        if (grp.firstAskedAt >= rPrev && grp.firstAskedAt < rNext) {
          const arr = beforeRootQaGroups.get(keptRoots[k].dispatchId) ?? []
          arr.push(grp)
          beforeRootQaGroups.set(keptRoots[k].dispatchId, arr)
          placedBetweenRoots = true
          break
        }
      }
      if (!placedBetweenRoots) {
        tailQaGroups.push(grp)
      }
    }

    let spineLayer = 1
    let totalSubagents = 0

    const appendSpineQaGroup = (grp: QaGroup): GraphNode | undefined => {
      if (emittedQaGroupIds.has(grp.id)) return undefined
      emittedQaGroupIds.add(grp.id)
      const prevId = tb.spineIds[tb.spineIds.length - 1]
      const qaNode = makeQaNode({
        id: grp.id,
        tb,
        rounds: grp.rounds,
        qaStatus: 'answered',
        layer: spineLayer,
        workspaceId: bot?.workspaceId,
        searchTokens
      })
      addTaskNode(tb, qaNode)
      addTaskEdge(tb, {
        id: `edge:${prevId}->${qaNode.id}`,
        from: prevId,
        to: qaNode.id,
        kind: 'flow',
        at: grp.firstAskedAt
      })
      tb.spineIds.push(qaNode.id)
      spineLayer += 1
      return qaNode
    }

    // 2a. Pre-work Q&A (between Task Root and first Worker)
    let firstRootTriggerQa: GraphNode | undefined
    for (const grp of preWorkQaGroups) {
      firstRootTriggerQa = appendSpineQaGroup(grp) ?? firstRootTriggerQa
    }

    // 2b. Root Workers + 4 collaboration modes (single_session, serial_relay, pingpong_handoff, parallel_workers)
    const itemWorkerIdentities = buildWorkerIdentityMap(itemDispatches)
    const parallelBranchParentId = tb.spineIds[tb.spineIds.length - 1]
    for (let rIdx = 0; rIdx < keptRoots.length; rIdx += 1) {
      const rootDisp = keptRoots[rIdx]
      let triggerQa: GraphNode | undefined = rIdx === 0 ? firstRootTriggerQa : undefined
      const preGroups = beforeRootQaGroups.get(rootDisp.dispatchId) ?? []
      for (const grp of preGroups) {
        triggerQa = appendSpineQaGroup(grp) ?? triggerQa
      }

      const rootCls = itemWorkerClassification.byDispatchId.get(rootDisp.dispatchId)
      const isParallelBranch = itemWorkerClassification.mode === 'parallel_workers' && rIdx > 0
      const isSerialRelay = itemWorkerClassification.mode === 'serial_relay' && rIdx > 0
      const relayRole: 'review' | 'handoff' | undefined = isSerialRelay
        ? rootCls?.workerRole === 'review'
          ? 'review'
          : 'handoff'
        : undefined
      const rootEdgeLabel = isParallelBranch
        ? '并行'
        : relayRole === 'review'
          ? '审查'
          : relayRole === 'handoff'
            ? '交接'
            : undefined
      const prevId = isParallelBranch
        ? parallelBranchParentId
        : tb.spineIds[tb.spineIds.length - 1]
      const res = attachDispatchSubtree(
        tb,
        rootDisp,
        prevId,
        'flow',
        rootEdgeLabel,
        spineLayer,
        itemDispatches,
        visitedDispatches,
        bot?.workspaceId,
        searchTokens,
        {
          onMainSpine: !isParallelBranch,
          edgeQaGroups,
          emittedQaGroupIds,
          triggerQaNode: triggerQa,
          workerIdentities: itemWorkerIdentities,
          workerClassification: itemWorkerClassification,
          handoffRole: relayRole,
          parallelWorker: isParallelBranch
        }
      )
      totalSubagents += res.subagentCount
      if (res.node && !isParallelBranch) {
        tb.spineIds.push(res.spineTailId)
        spineLayer += 1
      }
    }

    // 2c. Tail Q&A: split into pre-MR tail Q&As vs post-MR review/closeout Q&As (using addedEvent ordering)
    const latestExternalLinkEvent = itemLinksRaw
      .filter((l) => l.kind !== 'dispatch')
      .reduce((maxEv, l) => Math.max(maxEv, l.addedEvent), 0)
    const postMrQaGroups: QaGroup[] = []
    for (const grp of [...tailQaGroups, ...qaGroups]) {
      if (emittedQaGroupIds.has(grp.id)) continue
      const firstAskNum = grp.rounds[0]?.askEventNum ?? 0
      if (
        externalLinks.length > 0 &&
        latestExternalLinkEvent > 0 &&
        firstAskNum > latestExternalLinkEvent
      ) {
        postMrQaGroups.push(grp)
        continue
      }
      appendSpineQaGroup(grp)
    }

    // P0-4: Attach ONLY Home Chat subagents strictly attributed to THIS item (never leak from earlier items!)
    const itemChatSubs = chatSubagentsByItemUid.get(item.uid) ?? []
    for (const sub of itemChatSubs) {
      const subId = `subagent:${sub.sessionId}:${sub.subagentId}`
      if (tb.nodeMap.has(subId)) continue
      totalSubagents += 1
      searchTokens.push(sub.label)
      const sStatus = inferSubagentStatus(sub.state)
      const subDuration =
        sub.startedAt && sub.settledAt && sub.settledAt >= sub.startedAt
          ? sub.settledAt - sub.startedAt
          : undefined
      addTaskNode(tb, {
        id: subId,
        kind: 'subagent',
        botId: item.ownerBotId,
        itemUid: item.uid,
        itemNumber: item.number,
        sessionId: sub.sessionId,
        title: truncateText(sub.label, 48),
        subtitle: sub.tokens ? `${Math.round(sub.tokens / 1000)}k tokens` : undefined,
        badge: 'Subagent',
        status: sStatus,
        isCurrent: sStatus === 'working',
        startedAt: sub.startedAt,
        endedAt: sub.settledAt,
        updatedAt: sub.settledAt ?? sub.startedAt,
        durationMs: subDuration,
        workspaceId: bot?.workspaceId,
        summary: truncateText(sub.lastMessage ?? sub.label, 200),
        links: [],
        timeline: [
          {
            id: `sub-ev:${sub.subagentId}`,
            kind: 'subagent',
            actorLabel: 'Subagent',
            summary: truncateText(sub.label, 80),
            detail: sub.lastMessage ? truncateText(sub.lastMessage, 160) : undefined,
            at: sub.settledAt ?? sub.startedAt ?? item.createdAt
          }
        ],
        layer: 1,
        x: 0,
        y: 0,
        width: L2_NODE_WIDTH,
        height: L2_NODE_HEIGHT
      })
      addTaskEdge(tb, {
        id: `edge:${taskId}->${subId}`,
        from: taskId,
        to: subId,
        kind: 'subagent',
        label: 'Subagent',
        at: sub.startedAt
      })
    }

    // 3. MR / PR Output Node (if external links exist, cleanly attached at end of execution spine)
    if (externalLinks.length > 0) {
      const prevId = tb.spineIds[tb.spineIds.length - 1]
      const linkNodeId = `ms:${item.uid}:links`
      const isMr = externalLinks.some(
        (l) => l.kind === 'pr' || l.label.startsWith('MR ') || l.label.startsWith('PR ')
      )
      const linkTitle =
        externalLinks.length === 1
          ? externalLinks[0].label
          : `${externalLinks[0].label} 等 ${externalLinks.length} 项产出`
      addTaskNode(tb, {
        id: linkNodeId,
        kind: 'milestone',
        milestoneKind: 'link',
        botId: item.ownerBotId,
        itemUid: item.uid,
        itemNumber: item.number,
        title: linkTitle,
        badge: isMr ? 'MR 产出' : '关联产出',
        status: 'done',
        isCurrent: false,
        updatedAt: item.lastActivityAt,
        workspaceId: bot?.workspaceId,
        summary: externalLinks.map((l) => `${l.label}: ${l.ref}`).join('\n'),
        links: externalLinks,
        timeline: timeline.filter((t) => t.kind === 'linked').slice(-4),
        layer: spineLayer,
        x: 0,
        y: 0,
        width: L2_NODE_WIDTH,
        height: L2_NODE_HEIGHT
      })
      addTaskEdge(tb, {
        id: `edge:${prevId}->${linkNodeId}`,
        from: prevId,
        to: linkNodeId,
        kind: 'flow',
        at: item.lastActivityAt
      })
      tb.spineIds.push(linkNodeId)
      spineLayer += 1
    }

    // 3b. Post-MR Review / Closeout Q&As (happened after MR was already linked)
    for (const grp of postMrQaGroups) {
      appendSpineQaGroup(grp)
    }

    // 4. Active Blocking Node — ONLY when task is CURRENTLY in `needs_you` or `waiting`!
    const itemPendingGate = itemDispatches
      .map((d) => pendingGateByTaskId.get(d.taskId))
      .find((g): g is RawDecisionGate => Boolean(g))

    let activeBlockerLabel: string | undefined
    if (item.status === 'needs_you') {
      const nyId = `ms:${item.uid}:needs_you`
      const prevId = tb.spineIds[tb.spineIds.length - 1]
      if (pendingQa) {
        const pendingNode = makeQaNode({
          id: nyId,
          tb,
          rounds: [pendingQa],
          qaStatus: 'pending',
          layer: spineLayer,
          workspaceId: bot?.workspaceId,
          searchTokens
        })
        if (itemPendingGate && pendingNode.pendingDecision) {
          pendingNode.pendingDecision.gateId = itemPendingGate.id
          if (pendingNode.pendingDecision.options.length === 0 && itemPendingGate.options.length > 0) {
            pendingNode.pendingDecision.options = [...itemPendingGate.options]
          }
        }
        if (pendingNode.pendingDecision) {
          rootNode.pendingDecision = { ...pendingNode.pendingDecision }
        }
        if (itemIsSnoozed && snoozedUntil !== undefined) {
          pendingNode.isSnoozed = true
          pendingNode.snoozedUntil = snoozedUntil
          if (snoozedAt !== undefined) pendingNode.snoozedAt = snoozedAt
        }
        addTaskNode(tb, pendingNode)
        addTaskEdge(tb, {
          id: `edge:${prevId}->${nyId}`,
          from: prevId,
          to: nyId,
          kind: 'flow',
          at: pendingQa.askedAt
        })
      } else {
        const latestNy = needsYouEvents[needsYouEvents.length - 1]
        const prevBotComment = [...events]
          .reverse()
          .find((ev) => (!latestNy || ev.id <= latestNy.id) && ev.kind === 'commented')
        const rawNote =
          String(safeParseObj(latestNy?.data ?? '{}').note ?? '').trim() ||
          String(safeParseObj(prevBotComment?.data ?? '{}').text ?? '').trim() ||
          itemPendingGate?.question ||
          '等待主人决策拍板'
        const note = truncateText(rawNote, 120)
        searchTokens.push(truncateText(rawNote, 200))
        const at = latestNy?.createdAt ?? item.updatedAt
        const fallbackDecision: PendingDecision = {
          itemNumber: item.number,
          botName,
          questionText: truncateMultiline(rawNote, 600),
          options: itemPendingGate ? [...itemPendingGate.options] : [],
          multiSelect: false,
          ...(prevBotComment ? { questionId: `e${prevBotComment.id}` } : {}),
          ...(itemPendingGate ? { gateId: itemPendingGate.id } : {})
        }
        rootNode.pendingDecision = { ...fallbackDecision }
        addTaskNode(tb, {
          id: nyId,
          kind: 'milestone',
          milestoneKind: 'needs_you',
          botId: item.ownerBotId,
          itemUid: item.uid,
          itemNumber: item.number,
          title: truncateText(note, 54),
          badge: '当前卡点',
          status: 'needs_you',
          isCurrent: true,
          startedAt: at,
          updatedAt: at,
          durationMs: Math.max(0, nowMs - at),
          workspaceId: bot?.workspaceId,
          summary: note,
          pendingDecision: fallbackDecision,
          ...(itemIsSnoozed && snoozedUntil !== undefined
            ? {
                isSnoozed: true,
                snoozedUntil,
                ...(snoozedAt !== undefined ? { snoozedAt } : {})
              }
            : {}),
          links: [],
          timeline: timeline.filter((t) => t.at >= at - 10 * 60_000).slice(-6),
          eventCount: Math.max(1, needsYouEvents.length),
          layer: spineLayer,
          x: 0,
          y: 0,
          width: L2_NODE_WIDTH,
          height: L2_NODE_HEIGHT
        })
        addTaskEdge(tb, {
          id: `edge:${prevId}->${nyId}`,
          from: prevId,
          to: nyId,
          kind: 'flow',
          at
        })
      }
      tb.spineIds.push(nyId)
      spineLayer += 1
      activeBlockerLabel =
        itemIsSnoozed && snoozedUntil !== undefined
          ? `延后至 ${formatSnoozeUntilFull(snoozedUntil)}`
          : '待拍板'
    } else if (itemPendingGate && !rootNode.pendingDecision) {
      rootNode.pendingDecision = {
        itemNumber: item.number,
        botName,
        questionText: truncateMultiline(itemPendingGate.question, 600),
        options: [...itemPendingGate.options],
        multiSelect: false,
        gateId: itemPendingGate.id
      }
    }
    if (item.status === 'waiting') {
      const latestW = waitingEvents[waitingEvents.length - 1]
      const note =
        String(safeParseObj(latestW?.data ?? '{}').note ?? '').trim() ||
        latestCommentText ||
        '等待外部依赖或上游回复'
      const at = latestW?.createdAt ?? item.updatedAt
      const wId = `ms:${item.uid}:waiting`
      const prevId = tb.spineIds[tb.spineIds.length - 1]
      addTaskNode(tb, {
        id: wId,
        kind: 'milestone',
        milestoneKind: 'waiting',
        botId: item.ownerBotId,
        itemUid: item.uid,
        itemNumber: item.number,
        title: truncateText(note, 54),
        badge: '当前卡点',
        status: 'waiting',
        isCurrent: true,
        startedAt: at,
        updatedAt: at,
        durationMs: Math.max(0, nowMs - at),
        workspaceId: bot?.workspaceId,
        summary: note,
        links: [],
        timeline: timeline.filter((t) => t.at >= at - 10 * 60_000).slice(-6),
        eventCount: Math.max(1, waitingEvents.length),
        layer: spineLayer,
        x: 0,
        y: 0,
        width: L2_NODE_WIDTH,
        height: L2_NODE_HEIGHT
      })
      addTaskEdge(tb, {
        id: `edge:${prevId}->${wId}`,
        from: prevId,
        to: wId,
        kind: 'flow',
        at
      })
      tb.spineIds.push(wId)
      spineLayer += 1
      activeBlockerLabel = '等待外部响应'
    }

    // P1-7: Standalone Orchestration Decision Gate card (if task has a gate not already surfaced on needs_you)
    const itemGate = itemDispatches
      .map((d) => gateByTaskId.get(d.taskId))
      .find((g): g is RawDecisionGate => Boolean(g))
    if (itemGate) {
      const gateCardInfo: DecisionGateInfo = {
        id: itemGate.id,
        taskId: itemGate.taskId,
        question: truncateText(itemGate.question, 180),
        options: [...itemGate.options],
        status: itemGate.status,
        ...(itemGate.resolution ? { resolution: truncateText(itemGate.resolution, 180) } : {}),
        createdAt: itemGate.createdAt,
        ...(itemGate.resolvedAt !== undefined ? { resolvedAt: itemGate.resolvedAt } : {})
      }
      const existingNyNode = tb.nodeMap.get(`ms:${item.uid}:needs_you`)
      if (existingNyNode) {
        existingNyNode.gateInfo = gateCardInfo
      } else {
        const gId = `ms:${item.uid}:gate:${itemGate.id}`
        const prevId = tb.spineIds[tb.spineIds.length - 1]
        const isPendingGate = itemGate.status === 'pending'
        addTaskNode(tb, {
          id: gId,
          kind: 'milestone',
          milestoneKind: 'gate',
          botId: item.ownerBotId,
          itemUid: item.uid,
          itemNumber: item.number,
          title: truncateText(itemGate.question, 52),
          subtitle: isPendingGate
            ? '等待闸门拍板'
            : itemGate.resolution
              ? `已放行：${truncateText(itemGate.resolution, 28)}`
              : '闸门已放行',
          badge: '决策闸门',
          status: isPendingGate ? 'needs_you' : itemGate.status === 'timeout' ? 'failed' : 'done',
          isCurrent: isPendingGate,
          startedAt: itemGate.createdAt,
          endedAt: itemGate.resolvedAt,
          updatedAt: itemGate.resolvedAt ?? itemGate.createdAt,
          durationMs: itemGate.resolvedAt
            ? Math.max(0, itemGate.resolvedAt - itemGate.createdAt)
            : Math.max(0, nowMs - itemGate.createdAt),
          workspaceId: bot?.workspaceId,
          summary: truncateText(
            itemGate.resolution ? `${itemGate.question} → ${itemGate.resolution}` : itemGate.question,
            240
          ),
          gateInfo: gateCardInfo,
          ...(isPendingGate
            ? {
                pendingDecision: {
                  itemNumber: item.number,
                  botName,
                  questionText: truncateMultiline(itemGate.question, 400),
                  options: [...itemGate.options],
                  multiSelect: false,
                  gateId: itemGate.id
                }
              }
            : {}),
          links: [],
          timeline: [],
          layer: spineLayer,
          x: 0,
          y: 0,
          width: L2_NODE_WIDTH,
          height: L2_NODE_HEIGHT
        })
        addTaskEdge(tb, {
          id: `edge:${prevId}->${gId}`,
          from: prevId,
          to: gId,
          kind: 'flow',
          at: itemGate.createdAt
        })
        tb.spineIds.push(gId)
        spineLayer += 1
      }
    }

    // P1-6: Automation / PR-Watch wake triggers (especially for Waiting tasks)
    const itemPrWatches = prWatchesByItemUid.get(item.uid) ?? []
    const autoTriggers: AutomationTriggerInfo[] = []
    for (const al of automationLinksRaw) {
      const meta = automationsById[al.ref]
      autoTriggers.push({
        kind: 'automation',
        id: al.ref,
        name: meta?.name ?? `自动化 #${al.ref.slice(0, 8)}`,
        ...(meta?.rrule ? { schedule: meta.rrule } : {}),
        ...(meta?.nextRunAt !== undefined ? { nextRunAt: meta.nextRunAt } : {}),
        ...(meta ? { enabled: meta.enabled } : {})
      })
    }
    for (const pw of itemPrWatches) {
      autoTriggers.push({
        kind: 'pr_watch',
        id: `prwatch:${pw.prSubject}`,
        name: pw.prSubject,
        prSubject: pw.prSubject,
        ...(pw.pausedReason ? { pausedReason: pw.pausedReason } : {})
      })
    }
    if (autoTriggers.length > 0) {
      const waitNoteEv =
        item.waitEvent !== undefined
          ? events.find((ev) => ev.id === item.waitEvent)
          : waitingEvents[waitingEvents.length - 1]
      const waitNoteText = waitNoteEv
        ? truncateText(String(safeParseObj(waitNoteEv.data).note ?? ''), 120) || undefined
        : undefined
      const anchorId = tb.spineIds[tb.spineIds.length - 1]
      for (let aIdx = 0; aIdx < Math.min(autoTriggers.length, 3); aIdx += 1) {
        const trig = autoTriggers[aIdx]
        if (waitNoteText && !trig.waitNote) trig.waitNote = waitNoteText
        const autoNodeId = `ms:${item.uid}:auto:${aIdx}`
        const isPrWatch = trig.kind === 'pr_watch'
        const autoSubtitle = isPrWatch
          ? trig.pausedReason
            ? `已暂停 · ${truncateText(trig.pausedReason, 22)}`
            : 'PR 监听唤醒'
          : trig.schedule
            ? truncateText(trig.schedule, 30)
            : trig.enabled === false
              ? '已禁用'
              : '定时触发唤醒'
        searchTokens.push(trig.name, 'automation', '自动化')
        addTaskNode(tb, {
          id: autoNodeId,
          kind: 'milestone',
          milestoneKind: 'automation',
          botId: item.ownerBotId,
          itemUid: item.uid,
          itemNumber: item.number,
          title: truncateText(trig.name, 48),
          subtitle: autoSubtitle,
          badge: isPrWatch ? 'PR 监听' : '自动化唤醒',
          status: item.status === 'waiting' ? 'waiting' : trig.enabled === false ? 'canceled' : 'done',
          isCurrent: item.status === 'waiting',
          updatedAt: trig.nextRunAt ?? item.lastActivityAt,
          workspaceId: bot?.workspaceId,
          summary: truncateText(
            [trig.name, trig.schedule, trig.waitNote].filter(Boolean).join(' · '),
            200
          ),
          automationInfo: trig,
          links: [],
          timeline: [],
          layer: spineLayer,
          x: 0,
          y: 0,
          width: L2_NODE_WIDTH,
          height: L2_NODE_HEIGHT
        })
        addTaskEdge(tb, {
          id: `edge:${anchorId}->${autoNodeId}`,
          from: anchorId,
          to: autoNodeId,
          kind: 'flow',
          label: '自动唤醒',
          at: item.lastActivityAt
        })
        if (aIdx === 0) {
          tb.spineIds.push(autoNodeId)
          spineLayer += 1
        }
      }
    }

    // Build compact top lifecycle progress bar (preserves created / historical needs_you / historical waiting / done with ZERO info loss!)
    const lifecycle: LifecycleStage[] = [
      {
        id: 'lc:created',
        label: '建单',
        state: 'done',
        at: item.createdAt,
        termKey: '建单'
      }
    ]
    const workerNodes = tb.nodes.filter((n) => n.kind === 'worker')
    const hasActiveWorker = workerNodes.some((n) => n.status === 'working')
    if (workerNodes.length > 0 || item.status === 'working') {
      lifecycle.push({
        id: 'lc:exec',
        label: workerNodes.length > 0 ? `执行 (${workerNodes.length})` : '推进中',
        state:
          hasActiveWorker || item.status === 'working'
            ? 'current'
            : item.status === 'planned'
              ? 'pending'
              : 'done',
        count: workerNodes.length,
        termKey: workerNodes.length > 0 ? 'Worker' : '执行'
      })
    }
    const historicalNeedsYou = Math.max(
      answeredQas.length,
      item.status === 'needs_you' ? Math.max(0, needsYouEvents.length - 1) : needsYouEvents.length
    )
    if (historicalNeedsYou > 0) {
      lifecycle.push({
        id: 'lc:hist-ny',
        label: historicalNeedsYou > 1 ? `历史拍板 ×${historicalNeedsYou}` : '历史拍板',
        state: 'done',
        count: historicalNeedsYou,
        termKey: answeredQas.length > 0 ? '问答拍板' : '待拍板'
      })
    }
    const historicalWaiting =
      item.status === 'waiting' ? Math.max(0, waitingEvents.length - 1) : waitingEvents.length
    if (historicalWaiting > 0) {
      lifecycle.push({
        id: 'lc:hist-wait',
        label: historicalWaiting > 1 ? `历史等待 ×${historicalWaiting}` : '历史等待',
        state: 'done',
        count: historicalWaiting,
        termKey: '等待中'
      })
    }
    if (item.status === 'needs_you') {
      lifecycle.push({ id: 'lc:cur-ny', label: '待拍板', state: 'blocked', termKey: '当前卡点' })
    } else if (item.status === 'waiting') {
      lifecycle.push({ id: 'lc:cur-wait', label: '等待中', state: 'blocked', termKey: '当前卡点' })
    }
    if (externalLinks.length > 0) {
      lifecycle.push({
        id: 'lc:mr',
        label: externalLinks.length > 1 ? `产出 (${externalLinks.length})` : externalLinks[0].label,
        state: 'done',
        count: externalLinks.length,
        termKey: 'MR 产出'
      })
    }
    if (item.status === 'done') {
      lifecycle.push({
        id: 'lc:done',
        label: '已完成',
        state: 'done',
        at: item.closedAt ?? item.updatedAt,
        termKey: '已完成'
      })
    } else if (item.status === 'canceled') {
      lifecycle.push({
        id: 'lc:canceled',
        label: '已取消',
        state: 'done',
        at: item.closedAt ?? item.updatedAt
      })
    } else {
      lifecycle.push({ id: 'lc:pending-done', label: '完成', state: 'pending', termKey: '已完成' })
    }
    tb.lifecycle = lifecycle

    // Determine concise currentStepLabel for L1 card & L2 header
    const activeWorker = [...workerNodes].reverse().find((n) => n.status === 'working')
    let currentStepLabel: string | undefined
    if (activeBlockerLabel) {
      currentStepLabel = `当前：${activeBlockerLabel}`
    } else if (activeWorker) {
      for (const n of tb.nodes) {
        if (n.id !== activeWorker.id && n.status !== 'needs_you' && n.status !== 'waiting') {
          n.isCurrent = false
        }
      }
      activeWorker.isCurrent = true
      currentStepLabel = `当前：${truncateText(activeWorker.title, 22)}`
    } else if (item.status === 'done') {
      const stepsCount = Math.max(1, workerNodes.length + (externalLinks.length > 0 ? 1 : 0))
      currentStepLabel = `已完成 · ${stepsCount} 步`
    } else if (item.status === 'canceled') {
      currentStepLabel = '已取消'
    } else if (item.status === 'working') {
      currentStepLabel = '当前：Bot 推进中'
    } else {
      currentStepLabel = '计划中'
    }

    tb.currentStepLabel = currentStepLabel
    brief.currentStepLabel = currentStepLabel
    brief.subagentCount = totalSubagents
    brief.stepCount = Math.max(1, tb.nodes.length - 1)
    brief.searchText = searchTokens.join(' ').toLowerCase()

    taskBuilds.set(taskId, tb)
    taskOrder.push(taskId)

    const briefList = botTaskBriefs.get(item.ownerBotId) ?? []
    briefList.push(brief)
    botTaskBriefs.set(item.ownerBotId, briefList)

    if (item.status === 'needs_you' || item.status === 'working' || item.status === 'waiting') {
      attention.push({
        nodeId: taskId,
        taskId,
        botId: item.ownerBotId,
        botName,
        itemNumber: item.number,
        title: item.title,
        status: item.status,
        hint: currentStepLabel || latestStatusNote || latestCommentText || item.status,
        updatedAt: item.lastActivityAt,
        ...(itemIsSnoozed && snoozedUntil !== undefined
          ? { isSnoozed: true, snoozedUntil }
          : {}),
        workspaceId: bot?.workspaceId
      })
    }
  }

  // ==================== Build L2 TaskGraphs for Unlinked Recent Dispatches ====================
  for (const [groupKey, grp] of unlinkedByGroup.entries()) {
    const bot = botMap.get(grp.botId)
    const botName = bot?.name ?? `Bot ${grp.botId.slice(0, 6)}`
    const taskId = `session:${groupKey}`
    const sorted = [...grp.dispatches].sort((a, b) => a.createdAt - b.createdAt)
    const sessionMeta = data.sessions.find((s) => s.sessionId === grp.sessionId)
    const groupTitle = sessionMeta?.title
      ? truncateText(sessionMeta.title, 58)
      : cleanDispatchTitle(sorted[0].title)
    const searchTokens: string[] = [botName, groupTitle]

    const rootNode: GraphNode = {
      id: taskId,
      kind: 'item',
      botId: grp.botId,
      sessionId: grp.sessionId,
      title: groupTitle,
      badge: '会话',
      status: grp.status,
      isCurrent: false,
      startedAt: sorted[0].createdAt,
      updatedAt: grp.latestAt,
      durationMs: Math.max(0, grp.latestAt - sorted[0].createdAt),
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
      layer: 0,
      x: 0,
      y: 0,
      width: L2_NODE_WIDTH,
      height: L2_NODE_HEIGHT
    }

    const brief: BotTaskBrief = {
      taskId,
      nodeId: taskId,
      title: groupTitle,
      status: grp.status,
      updatedAt: grp.latestAt,
      stepCount: sorted.length,
      dispatchCount: sorted.length,
      subagentCount: 0,
      crossBotCount: 0,
      crossBotKinds: [],
      hasMrLink: false,
      workspaceId: bot?.workspaceId
    }

    const tb: InternalTaskBuild = {
      taskId,
      botId: grp.botId,
      botName,
      title: groupTitle,
      status: grp.status,
      updatedAt: grp.latestAt,
      workspaceId: bot?.workspaceId,
      lifecycle: [
        { id: 'lc:sess', label: '会话触发', state: 'done', at: sorted[0].createdAt },
        {
          id: 'lc:exec',
          label: `执行 (${sorted.length})`,
          state: grp.status === 'working' ? 'current' : 'done',
          count: sorted.length,
          termKey: 'Worker'
        },
        {
          id: 'lc:end',
          label: grp.status === 'done' ? '已完成' : '完成',
          state: grp.status === 'done' ? 'done' : 'pending',
          termKey: '已完成'
        }
      ],
      nodes: [],
      edges: [],
      nodeMap: new Map(),
      edgeSet: new Set(),
      spineIds: [taskId],
      brief,
      workerSessions: new Map(),
      isLightweight: false,
      eventsCount: sorted.length,
      latestSummary: sorted[sorted.length - 1].progressNote ?? sorted[0].title
    }

    addTaskNode(tb, rootNode)
    recordChatAnchor(grp.sessionId, {
      taskId,
      botId: grp.botId,
      title: groupTitle,
      createdAt: sorted[0].createdAt,
      endAt: grp.status === 'working' || grp.status === 'needs_you' ? nowMs : grp.latestAt,
      lastAt: grp.latestAt
    })

    const visited = new Set<string>()
    const groupIds = new Set(sorted.map((d) => d.dispatchId))
    const roots = sorted.filter(
      (d) =>
        !(d.followUpOfDispatchId && groupIds.has(d.followUpOfDispatchId)) &&
        !(d.retryOfDispatchId && groupIds.has(d.retryOfDispatchId)) &&
        !(d.creatorDispatchId && groupIds.has(d.creatorDispatchId))
    )

    let lyr = 1
    let totalSubs = 0
    const unlinkedWorkerIdentities = buildWorkerIdentityMap(sorted)
    const unlinkedWorkerClassification = classifyTaskWorkers(sorted, taskId, nowMs)
    const unlinkedParallelParentId = tb.spineIds[tb.spineIds.length - 1]
    const unlinkedRoots = roots.slice(-12)
    for (let rIdx = 0; rIdx < unlinkedRoots.length; rIdx += 1) {
      const root = unlinkedRoots[rIdx]
      const rootCls = unlinkedWorkerClassification.byDispatchId.get(root.dispatchId)
      const isParallelBranch = unlinkedWorkerClassification.mode === 'parallel_workers' && rIdx > 0
      const isSerialRelay = unlinkedWorkerClassification.mode === 'serial_relay' && rIdx > 0
      const relayRole: 'review' | 'handoff' | undefined = isSerialRelay
        ? rootCls?.workerRole === 'review'
          ? 'review'
          : 'handoff'
        : undefined
      const rootEdgeLabel = isParallelBranch
        ? '并行'
        : relayRole === 'review'
          ? '审查'
          : relayRole === 'handoff'
            ? '交接'
            : undefined
      const prevId = isParallelBranch
        ? unlinkedParallelParentId
        : tb.spineIds[tb.spineIds.length - 1]
      const res = attachDispatchSubtree(
        tb,
        root,
        prevId,
        'flow',
        rootEdgeLabel,
        lyr,
        sorted,
        visited,
        bot?.workspaceId,
        searchTokens,
        {
          onMainSpine: !isParallelBranch,
          workerIdentities: unlinkedWorkerIdentities,
          workerClassification: unlinkedWorkerClassification,
          handoffRole: relayRole,
          parallelWorker: isParallelBranch
        }
      )
      totalSubs += res.subagentCount
      if (res.node && !isParallelBranch) {
        tb.spineIds.push(res.spineTailId)
        lyr += 1
      }
    }

    const activeWorker = [...tb.nodes].reverse().find((n) => n.kind === 'worker' && n.status === 'working')
    const currentStepLabel = activeWorker
      ? `当前：${truncateText(activeWorker.title, 22)}`
      : grp.status === 'done'
        ? `已完成 · ${sorted.length} 步`
        : '会话任务'
    tb.currentStepLabel = currentStepLabel
    brief.currentStepLabel = currentStepLabel
    brief.subagentCount = totalSubs
    brief.stepCount = Math.max(1, tb.nodes.length - 1)
    brief.searchText = searchTokens.join(' ').toLowerCase()

    taskBuilds.set(taskId, tb)
    taskOrder.push(taskId)

    const briefList = botTaskBriefs.get(grp.botId) ?? []
    briefList.push(brief)
    botTaskBriefs.set(grp.botId, briefList)

    if (grp.status === 'working' || grp.status === 'needs_you') {
      attention.push({
        nodeId: taskId,
        taskId,
        botId: grp.botId,
        botName,
        title: groupTitle,
        status: grp.status,
        hint: sorted[sorted.length - 1].progressNote ?? '活跃会话派发',
        updatedAt: grp.latestAt,
        workspaceId: bot?.workspaceId
      })
    }
  }

  // ==================== Resolve Cross-Bot Collaborations (Global 2D Topology + Task Wake Branches) ====================
  interface CrossEvent {
    fromBotId: string
    toBotId: string
    fromTaskId?: string
    fromNodeId?: string
    toTaskId?: string
    kind: CrossBotRelationKind
    subject: string
    bodyPreview?: string
    replyStatus?: 'answered' | 'pending'
    isSameBotCrossChat?: boolean
    at: number
  }

  const resolveCrossEnd = (
    sessionId: string | undefined,
    botIdHint: string | undefined,
    msgAt: number
  ): { botId: string; taskId?: string; nodeId?: string } | null => {
    if (sessionId) {
      const workerHit = workerSessionToTask.get(sessionId)
      if (workerHit) {
        return { botId: workerHit.botId, taskId: workerHit.taskId, nodeId: workerHit.nodeId }
      }
    }
    const botId = (sessionId ? data.sessionToBotId[sessionId] : undefined) ?? botIdHint
    if (!botId) return null

    if (sessionId) {
      const anchors = chatToTaskAnchors.get(sessionId)
      if (anchors && anchors.length > 0) {
        const LIFETIME_PRE_SLACK = 10 * 60_000
        const intervalDist = (a: TaskSessionAnchor): number => {
          const start = a.createdAt - LIFETIME_PRE_SLACK
          if (msgAt < start) return start - msgAt
          if (msgAt > a.endAt) return msgAt - a.endAt
          return 0
        }
        const best = [...anchors].sort((a, b) => {
          const dDiff = intervalDist(a) - intervalDist(b)
          if (dDiff !== 0) return dDiff
          const createdDiff = Math.abs(a.createdAt - msgAt) - Math.abs(b.createdAt - msgAt)
          if (createdDiff !== 0) return createdDiff
          return Math.abs(a.lastAt - msgAt) - Math.abs(b.lastAt - msgAt)
        })[0]
        return { botId: best.botId, taskId: best.taskId, nodeId: best.taskId }
      }
    }

    // Fallback: closest visible task owned by this bot within 24h of the message
    const briefs = botTaskBriefs.get(botId) ?? []
    if (briefs.length > 0) {
      const best = [...briefs].sort(
        (a, b) => Math.abs(a.updatedAt - msgAt) - Math.abs(b.updatedAt - msgAt)
      )[0]
      if (Math.abs(best.updatedAt - msgAt) <= DAY_MS) {
        return { botId, taskId: best.taskId, nodeId: best.taskId }
      }
    }
    return { botId }
  }

  const crossEvents: CrossEvent[] = []
  const msgById = new Map(data.crossMessages.map((m) => [m.id, m]))

  const todayStartMs = startOfLocalDayMs(nowMs)
  for (const msg of data.crossMessages) {
    const inWindow =
      range === 'all' ||
      (range === '30d' && nowMs - msg.createdAt <= THIRTY_DAYS_MS) ||
      (range === '7d' && nowMs - msg.createdAt <= SEVEN_DAYS_MS) ||
      (range === 'today' && msg.createdAt >= todayStartMs) ||
      (range === 'active_24h' && nowMs - msg.createdAt <= DAY_MS) ||
      (range === 'active' && nowMs - msg.createdAt <= 6 * HOUR_MS)
    if (!inWindow) continue

    const fromHintBot = msg.fromBotNameHint
      ? data.bots.find(
          (b) => b.name === msg.fromBotNameHint || `bot:${b.name}` === msg.fromBotNameHint
        )?.id
      : undefined
    const fromEnd = resolveCrossEnd(msg.fromSessionId, fromHintBot, msg.createdAt)
    const toEnd = resolveCrossEnd(msg.toSessionId, undefined, msg.createdAt)
    if (!fromEnd || !toEnd) continue
    const replyStatus = replyStatusByMsgId.get(msg.id)
    const isSameBot = fromEnd.botId === toEnd.botId
    if (isSameBot) {
      // P1-5: Same-Bot cross-chat collaboration (distinct chat sessions of the same Bot, not internal worker dispatch)
      const distinctSessions =
        Boolean(msg.fromSessionId && msg.toSessionId && msg.fromSessionId !== msg.toSessionId) &&
        !workerSessionIdSet.has(msg.fromSessionId!) &&
        !workerSessionIdSet.has(msg.toSessionId!)
      if (!distinctSessions) continue
      if (!fromEnd.taskId && !toEnd.taskId && range !== 'all') continue
      crossEvents.push({
        fromBotId: fromEnd.botId,
        toBotId: toEnd.botId,
        fromTaskId: fromEnd.taskId,
        fromNodeId: fromEnd.nodeId,
        toTaskId: toEnd.taskId,
        kind: 'cross_chat',
        subject: truncateText(msg.subject, 52),
        bodyPreview: msg.bodyPreview ? truncateText(msg.bodyPreview, 180) : undefined,
        ...(replyStatus ? { replyStatus } : {}),
        isSameBotCrossChat: true,
        at: msg.createdAt
      })
      continue
    }
    if (!fromEnd.taskId && !toEnd.taskId && range !== 'all') continue

    const relationKind = classifyCrossBotRelation(msg.type, msg.subject, msg.bodyPreview)

    crossEvents.push({
      fromBotId: fromEnd.botId,
      toBotId: toEnd.botId,
      fromTaskId: fromEnd.taskId,
      fromNodeId: fromEnd.nodeId,
      toTaskId: toEnd.taskId,
      kind: relationKind,
      subject: truncateText(msg.subject, 52),
      bodyPreview: msg.bodyPreview ? truncateText(msg.bodyPreview, 180) : undefined,
      ...(replyStatus ? { replyStatus } : {}),
      at: msg.createdAt
    })
  }

  for (const del of data.delegations) {
    if (msgById.has(del.messageId)) continue
    const inWindow =
      range === 'all' ||
      (range === '30d' && nowMs - del.lastAt <= THIRTY_DAYS_MS) ||
      (range === '7d' && nowMs - del.lastAt <= SEVEN_DAYS_MS) ||
      (range === 'today' && del.lastAt >= todayStartMs) ||
      (range === 'active_24h' && nowMs - del.lastAt <= DAY_MS)
    if (!inWindow) continue
    const fromEnd = resolveCrossEnd(del.source, undefined, del.lastAt)
    const toEnd = resolveCrossEnd(del.target, undefined, del.lastAt)
    if (!fromEnd || !toEnd || fromEnd.botId === toEnd.botId) continue
    if (!fromEnd.taskId && !toEnd.taskId && range !== 'all') continue

    crossEvents.push({
      fromBotId: fromEnd.botId,
      toBotId: toEnd.botId,
      fromTaskId: fromEnd.taskId,
      fromNodeId: fromEnd.nodeId,
      toTaskId: toEnd.taskId,
      kind: 'question',
      subject: '跨 Bot 协作委托',
      at: del.lastAt
    })
  }

  // Aggregate Global 2D Topology collaboration edges (distinct bots + relation kind)
  const collabMap = new Map<
    string,
    {
      fromBotId: string
      toBotId: string
      kind: CrossBotRelationKind
      count: number
      latestSubject: string
      latestAt: number
      relatedTaskIds: Set<string>
      primaryTaskId?: string
      fromTaskId?: string
      toTaskId?: string
      replyStatus?: 'answered' | 'pending'
      taskLinkMap: Map<string, BotCollaborationTaskLink>
    }
  >()

  // Also aggregate outgoing cross-bot wake branches per (fromTaskId, parentNodeId, toBotId, kind)
  const taskCrossBranchMap = new Map<
    string,
    {
      taskId: string
      parentNodeId: string
      toBotId: string
      toTaskId?: string
      kind: CrossBotRelationKind
      count: number
      latestSubject: string
      latestAt: number
      replyStatus?: 'answered' | 'pending'
      timeline: TimelineEntry[]
    }
  >()

  for (const ce of crossEvents) {
    if (!ce.isSameBotCrossChat && ce.fromBotId !== ce.toBotId) {
      const collabKey = `${ce.fromBotId}->${ce.toBotId}:${ce.kind}`
      const taskLinkKey = `${ce.fromTaskId ?? ''}->${ce.toTaskId ?? ''}`
      const fromItemNumber = ce.fromTaskId ? taskBuilds.get(ce.fromTaskId)?.itemNumber : undefined
      const toItemNumber = ce.toTaskId ? taskBuilds.get(ce.toTaskId)?.itemNumber : undefined
      const existingCollab = collabMap.get(collabKey)
      if (existingCollab) {
        existingCollab.count += 1
        if (ce.fromTaskId) existingCollab.relatedTaskIds.add(ce.fromTaskId)
        if (ce.toTaskId) existingCollab.relatedTaskIds.add(ce.toTaskId)
        if (ce.replyStatus === 'pending') {
          existingCollab.replyStatus = 'pending'
        } else if (ce.replyStatus === 'answered' && !existingCollab.replyStatus) {
          existingCollab.replyStatus = 'answered'
        }
        if (ce.at >= existingCollab.latestAt) {
          existingCollab.latestAt = ce.at
          existingCollab.latestSubject = ce.subject
          existingCollab.primaryTaskId = ce.fromTaskId ?? ce.toTaskId ?? existingCollab.primaryTaskId
          existingCollab.fromTaskId = ce.fromTaskId ?? existingCollab.fromTaskId
          existingCollab.toTaskId = ce.toTaskId ?? existingCollab.toTaskId
          if (ce.replyStatus) existingCollab.replyStatus = ce.replyStatus
        }
        const existingPair = existingCollab.taskLinkMap.get(taskLinkKey)
        if (existingPair) {
          existingPair.count += 1
          if (fromItemNumber !== undefined && existingPair.fromItemNumber === undefined) {
            existingPair.fromItemNumber = fromItemNumber
          }
          if (toItemNumber !== undefined && existingPair.toItemNumber === undefined) {
            existingPair.toItemNumber = toItemNumber
          }
          if (ce.replyStatus === 'pending') {
            existingPair.replyStatus = 'pending'
          } else if (ce.replyStatus === 'answered' && !existingPair.replyStatus) {
            existingPair.replyStatus = 'answered'
          }
          if (ce.at >= existingPair.latestAt) {
            existingPair.latestAt = ce.at
            existingPair.subject = ce.subject
            if (ce.replyStatus) existingPair.replyStatus = ce.replyStatus
          }
        } else {
          existingCollab.taskLinkMap.set(taskLinkKey, {
            fromTaskId: ce.fromTaskId,
            toTaskId: ce.toTaskId,
            ...(fromItemNumber !== undefined ? { fromItemNumber } : {}),
            ...(toItemNumber !== undefined ? { toItemNumber } : {}),
            subject: ce.subject,
            count: 1,
            latestAt: ce.at,
            ...(ce.replyStatus ? { replyStatus: ce.replyStatus } : {})
          })
        }
      } else {
        const related = new Set<string>()
        if (ce.fromTaskId) related.add(ce.fromTaskId)
        if (ce.toTaskId) related.add(ce.toTaskId)
        const taskLinkMap = new Map<string, BotCollaborationTaskLink>()
        taskLinkMap.set(taskLinkKey, {
          fromTaskId: ce.fromTaskId,
          toTaskId: ce.toTaskId,
          ...(fromItemNumber !== undefined ? { fromItemNumber } : {}),
          ...(toItemNumber !== undefined ? { toItemNumber } : {}),
          subject: ce.subject,
          count: 1,
          latestAt: ce.at,
          ...(ce.replyStatus ? { replyStatus: ce.replyStatus } : {})
        })
        collabMap.set(collabKey, {
          fromBotId: ce.fromBotId,
          toBotId: ce.toBotId,
          kind: ce.kind,
          count: 1,
          latestSubject: ce.subject,
          latestAt: ce.at,
          relatedTaskIds: related,
          primaryTaskId: ce.fromTaskId ?? ce.toTaskId,
          fromTaskId: ce.fromTaskId,
          toTaskId: ce.toTaskId,
          ...(ce.replyStatus ? { replyStatus: ce.replyStatus } : {}),
          taskLinkMap
        })
      }
    }

    // Record outgoing cross-Bot links on source Task root (for right inspector drawer + card badges)
    // and only emit in-tree branch cards for same-Bot cross-chat (which does not appear in the left corridor).
    if (ce.fromTaskId && taskBuilds.has(ce.fromTaskId)) {
      const tb = taskBuilds.get(ce.fromTaskId)!
      const toBotName = botNameMap.get(ce.toBotId) ?? ce.toBotId.slice(0, 6)
      const targetTb = ce.toTaskId ? taskBuilds.get(ce.toTaskId) : undefined

      if (ce.isSameBotCrossChat) {
        const parentNodeId =
          ce.fromNodeId && tb.nodeMap.has(ce.fromNodeId) ? ce.fromNodeId : tb.taskId
        const branchKey = `${ce.fromTaskId}|${parentNodeId}|${ce.toBotId}|${ce.kind}`
        const fromBotName = botNameMap.get(ce.fromBotId) ?? ce.fromBotId.slice(0, 6)
        const tlItem: TimelineEntry = {
          id: `cross:${ce.fromBotId}:${ce.toBotId}:${ce.at}`,
          kind: ce.kind,
          actorLabel: `${fromBotName} · 跨会话`,
          summary: ce.subject,
          detail: ce.bodyPreview,
          at: ce.at
        }

        const existingBranch = taskCrossBranchMap.get(branchKey)
        if (existingBranch) {
          existingBranch.count += 1
          existingBranch.timeline.push(tlItem)
          if (ce.replyStatus === 'pending') {
            existingBranch.replyStatus = 'pending'
          } else if (ce.replyStatus === 'answered' && !existingBranch.replyStatus) {
            existingBranch.replyStatus = 'answered'
          }
          if (ce.at >= existingBranch.latestAt) {
            existingBranch.latestAt = ce.at
            existingBranch.latestSubject = ce.subject
            if (ce.toTaskId) existingBranch.toTaskId = ce.toTaskId
            if (ce.replyStatus) existingBranch.replyStatus = ce.replyStatus
          }
        } else {
          taskCrossBranchMap.set(branchKey, {
            taskId: ce.fromTaskId,
            parentNodeId,
            toBotId: ce.toBotId,
            toTaskId: ce.toTaskId,
            kind: ce.kind,
            count: 1,
            latestSubject: ce.subject,
            latestAt: ce.at,
            ...(ce.replyStatus ? { replyStatus: ce.replyStatus } : {}),
            timeline: [tlItem]
          })
        }
      } else if (ce.fromBotId !== ce.toBotId) {
        const sourceRoot = tb.nodeMap.get(tb.taskId)
        if (sourceRoot) {
          sourceRoot.crossLinks = sourceRoot.crossLinks ?? []
          const resolvedPeerTaskId = targetTb?.taskId ?? ce.toTaskId
          const existingOut = sourceRoot.crossLinks.find(
            (cl) =>
              cl.direction === 'outgoing' &&
              cl.peerBotId === ce.toBotId &&
              cl.kind === ce.kind &&
              (cl.peerTaskId ?? '') === (resolvedPeerTaskId ?? '')
          )
          if (existingOut) {
            existingOut.count += 1
            if (ce.replyStatus === 'pending') {
              existingOut.replyStatus = 'pending'
            } else if (ce.replyStatus === 'answered' && !existingOut.replyStatus) {
              existingOut.replyStatus = 'answered'
            }
            if (ce.at >= existingOut.at) {
              existingOut.at = ce.at
              existingOut.subject = ce.subject
              if (resolvedPeerTaskId) existingOut.peerTaskId = resolvedPeerTaskId
              if (targetTb?.itemNumber !== undefined) existingOut.peerTaskNumber = targetTb.itemNumber
              if (targetTb?.title) existingOut.peerTaskTitle = targetTb.title
              if (ce.replyStatus) existingOut.replyStatus = ce.replyStatus
            }
          } else {
            sourceRoot.crossLinks.push({
              direction: 'outgoing',
              kind: ce.kind,
              peerBotId: ce.toBotId,
              peerBotName: toBotName,
              peerTaskId: resolvedPeerTaskId,
              peerTaskNumber: targetTb?.itemNumber,
              peerTaskTitle: targetTb?.title,
              subject: ce.subject,
              count: 1,
              at: ce.at,
              ...(ce.replyStatus ? { replyStatus: ce.replyStatus } : {})
            })
          }
        }
      }

      tb.brief.crossBotCount += 1
      if (!tb.brief.crossBotKinds.includes(ce.kind)) {
        tb.brief.crossBotKinds.push(ce.kind)
      }
    }

    // Attach incoming cross-bot provenance link onto target TaskGraph root node (for right drawer jump!)
    if (ce.toTaskId && taskBuilds.has(ce.toTaskId)) {
      const targetTb = taskBuilds.get(ce.toTaskId)!
      const targetRoot = targetTb.nodeMap.get(targetTb.taskId)
      const fromBotName = botNameMap.get(ce.fromBotId) ?? ce.fromBotId.slice(0, 6)
      const fromTb = ce.fromTaskId ? taskBuilds.get(ce.fromTaskId) : undefined
      if (targetRoot) {
        targetRoot.crossLinks = targetRoot.crossLinks ?? []
        const resolvedPeerTaskId = fromTb?.taskId ?? ce.fromTaskId
        const existingIn = targetRoot.crossLinks.find(
          (cl) =>
            cl.direction === 'incoming' &&
            cl.peerBotId === ce.fromBotId &&
            cl.kind === ce.kind &&
            (cl.peerTaskId ?? '') === (resolvedPeerTaskId ?? '')
        )
        if (existingIn) {
          existingIn.count += 1
          if (ce.replyStatus === 'pending') {
            existingIn.replyStatus = 'pending'
          } else if (ce.replyStatus === 'answered' && !existingIn.replyStatus) {
            existingIn.replyStatus = 'answered'
          }
          if (ce.at >= existingIn.at) {
            existingIn.at = ce.at
            existingIn.subject = ce.subject
            if (resolvedPeerTaskId) existingIn.peerTaskId = resolvedPeerTaskId
            if (fromTb?.itemNumber !== undefined) existingIn.peerTaskNumber = fromTb.itemNumber
            if (fromTb?.title) existingIn.peerTaskTitle = fromTb.title
            if (ce.replyStatus) existingIn.replyStatus = ce.replyStatus
          }
        } else {
          targetRoot.crossLinks.push({
            direction: 'incoming',
            kind: ce.kind,
            peerBotId: ce.fromBotId,
            peerBotName: fromBotName,
            peerTaskId: resolvedPeerTaskId,
            peerTaskNumber: fromTb?.itemNumber,
            peerTaskTitle: fromTb?.title,
            subject: ce.subject,
            count: 1,
            at: ce.at,
            ...(ce.replyStatus ? { replyStatus: ce.replyStatus } : {})
          })
        }
      }
      targetTb.brief.crossBotCount += 1
      if (!targetTb.brief.crossBotKinds.includes(ce.kind)) {
        targetTb.brief.crossBotKinds.push(ce.kind)
      }
    }
  }

  // Emit in-tree branch cards only for same-Bot cross-chat (true cross-Bot handoff / sync_back /
  // question already live in the left corridor, task card badges, and right inspector drawer).
  for (const br of taskCrossBranchMap.values()) {
    const tb = taskBuilds.get(br.taskId)
    if (!tb) continue
    const toBot = botMap.get(br.toBotId)
    const toBotName = toBot?.name ?? `Bot ${br.toBotId.slice(0, 6)}`
    const targetTb = br.toTaskId ? taskBuilds.get(br.toTaskId) : undefined
    const edgeKind: GraphEdge['kind'] =
      br.kind === 'handoff'
        ? 'cross_bot_handoff'
        : br.kind === 'sync_back'
          ? 'cross_bot_sync'
          : 'cross_bot_question'
    const edgePrefix =
      br.kind === 'handoff'
        ? '派发'
        : br.kind === 'sync_back'
          ? '回传同步'
          : br.kind === 'cross_chat'
            ? '跨会话问询'
            : '问询'
    const edgeLabel =
      br.kind === 'cross_chat'
        ? br.count > 1
          ? `${edgePrefix} ×${br.count}`
          : edgePrefix
        : br.count > 1
          ? `${edgePrefix} · ${toBotName} ×${br.count}`
          : `${edgePrefix} · ${toBotName}`
    const crossNodeId = `cross:${br.parentNodeId}->${br.toBotId}:${br.kind}`

    const peerStatus: NodeStatus =
      br.replyStatus === 'pending'
        ? 'waiting'
        : br.replyStatus === 'answered'
          ? 'done'
          : (targetTb?.status ?? (tb.status === 'waiting' && br.kind === 'question' ? 'waiting' : 'done'))

    addTaskNode(tb, {
      id: crossNodeId,
      kind: 'cross_bot',
      botId: br.toBotId,
      itemUid: tb.itemUid,
      itemNumber: tb.itemNumber,
      title: br.latestSubject,
      subtitle:
        br.kind === 'cross_chat'
          ? targetTb
            ? `${toBotName} · 另一会话 ${targetTb.itemNumber ? `#${targetTb.itemNumber}` : ''}`.trim()
            : `${toBotName} · 跨会话`
          : targetTb
            ? `${toBotName} · ${targetTb.itemNumber ? `#${targetTb.itemNumber}` : '关联任务'}`
            : toBotName,
      badge: edgePrefix,
      status: peerStatus,
      isCurrent: br.replyStatus === 'pending',
      updatedAt: br.latestAt,
      workspaceId: toBot?.workspaceId,
      summary: br.timeline[br.timeline.length - 1]?.detail ?? br.latestSubject,
      links: [],
      timeline: br.timeline.sort((a, b) => a.at - b.at),
      eventCount: br.count,
      crossKind: br.kind,
      targetBotId: br.toBotId,
      targetBotName: toBotName,
      targetTaskId: targetTb?.taskId,
      targetTaskNumber: targetTb?.itemNumber,
      ...(br.replyStatus ? { replyStatus: br.replyStatus } : {}),
      crossLinks: [
        {
          direction: 'outgoing',
          kind: br.kind,
          peerBotId: br.toBotId,
          peerBotName: toBotName,
          peerTaskId: targetTb?.taskId,
          peerTaskNumber: targetTb?.itemNumber,
          peerTaskTitle: targetTb?.title,
          subject: br.latestSubject,
          count: br.count,
          at: br.latestAt,
          ...(br.replyStatus ? { replyStatus: br.replyStatus } : {})
        }
      ],
      layer: 2,
      x: 0,
      y: 0,
      width: L2_NODE_WIDTH,
      height: L2_NODE_HEIGHT
    })

    addTaskEdge(tb, {
      id: `edge:${br.parentNodeId}->${crossNodeId}`,
      from: br.parentNodeId,
      to: crossNodeId,
      kind: edgeKind,
      label: edgeLabel,
      subject: br.latestSubject,
      at: br.latestAt,
      isCrossBot: true
    })
  }

  // ==================== Finalize Each L2 TaskGraph (Boundary Fallback + Child Counts + Layout) ====================
  const taskGraphs: Record<string, TaskGraph> = {}
  let totalNodes = 0
  let totalEdges = 0

  for (const taskId of taskOrder) {
    const tb = taskBuilds.get(taskId)!

    // Boundary Fallback: if a lightweight task has NO worker, NO MR link, NO active blocker, NO wake children,
    // draw 1 concise progress summary card to the right of Task Root so it never looks like a lone dot!
    if (tb.nodes.length === 1) {
      tb.isLightweight = true
      const sumNodeId = `ms:${tb.itemUid ?? tb.taskId}:summary`
      const rootNode = tb.nodes[0]
      const summaryTitle =
        tb.latestSummary && tb.latestSummary.trim().length > 0
          ? truncateText(tb.latestSummary, 52)
          : tb.status === 'done'
            ? '已完成任务闭环'
            : tb.status === 'canceled'
              ? '任务已取消'
              : 'Bot 持续推进中'
      addTaskNode(tb, {
        id: sumNodeId,
        kind: 'milestone',
        milestoneKind: 'summary',
        botId: tb.botId,
        itemUid: tb.itemUid,
        itemNumber: tb.itemNumber,
        title: summaryTitle,
        subtitle: `${Math.max(1, tb.eventsCount)} 条动态`,
        badge: '进展摘要',
        status: tb.status,
        isCurrent: tb.status === 'working',
        startedAt: rootNode.startedAt,
        updatedAt: tb.updatedAt,
        workspaceId: tb.workspaceId,
        summary: tb.latestSummary ?? rootNode.title,
        links: [],
        timeline: rootNode.timeline.slice(-6),
        eventCount: Math.max(1, tb.eventsCount),
        layer: 1,
        x: 0,
        y: 0,
        width: L2_NODE_WIDTH,
        height: L2_NODE_HEIGHT
      })
      addTaskEdge(tb, {
        id: `edge:${tb.taskId}->${sumNodeId}`,
        from: tb.taskId,
        to: sumNodeId,
        kind: 'flow',
        at: tb.updatedAt
      })
      tb.spineIds.push(sumNodeId)
    }

    // Run deterministic L2 Single-Task DAG layout (horizontal spine + downward branches, zero overlap!)
    const bounds = layoutTaskGraph(tb.nodes, tb.edges)

    // Compute wakeChildCount per node strictly for downward wake branches (not horizontal spine continuations)
    const wakeCountByNode = new Map<string, number>()
    for (const e of tb.edges) {
      if (e.kind === 'flow' || e.kind === 'owns' || e.wrapCorridorY !== undefined) continue
      const fromNode = tb.nodeMap.get(e.from)
      const toNode = tb.nodeMap.get(e.to)
      if (!fromNode || !toNode) continue
      if (toNode.y >= fromNode.y + fromNode.height - 2) {
        wakeCountByNode.set(e.from, (wakeCountByNode.get(e.from) ?? 0) + 1)
      }
    }
    for (const n of tb.nodes) {
      const cnt = wakeCountByNode.get(n.id) ?? 0
      if (cnt > 0) n.wakeChildCount = cnt
      else delete n.wakeChildCount
    }

    // Keep stepCount accurate on L1 brief
    tb.brief.stepCount = Math.max(1, tb.nodes.length - 1)

    taskGraphs[taskId] = {
      taskId: tb.taskId,
      botId: tb.botId,
      botName: tb.botName,
      itemUid: tb.itemUid,
      itemNumber: tb.itemNumber,
      title: tb.title,
      status: tb.status,
      updatedAt: tb.updatedAt,
      workspaceId: tb.workspaceId,
      currentStepLabel: tb.currentStepLabel,
      lifecycle: tb.lifecycle,
      ...(tb.workerSessionsSummary && tb.workerSessionsSummary.length > 0
        ? { workerSessions: tb.workerSessionsSummary }
        : {}),
      nodes: tb.nodes,
      edges: tb.edges,
      bounds
    }

    totalNodes += tb.nodes.length
    totalEdges += tb.edges.length
  }

  // Emit Global Collaboration list
  const collaborations: BotCollaborationEdge[] = [...collabMap.values()]
    .map((c) => ({
      id: `collab:${c.fromBotId}->${c.toBotId}:${c.kind}`,
      fromBotId: c.fromBotId,
      fromBotName: botNameMap.get(c.fromBotId) ?? `Bot ${c.fromBotId.slice(0, 6)}`,
      toBotId: c.toBotId,
      toBotName: botNameMap.get(c.toBotId) ?? `Bot ${c.toBotId.slice(0, 6)}`,
      kind: c.kind,
      count: c.count,
      latestSubject: c.latestSubject,
      latestAt: c.latestAt,
      relatedTaskIds: [...c.relatedTaskIds],
      primaryTaskId: c.primaryTaskId,
      fromTaskId: c.fromTaskId,
      toTaskId: c.toTaskId,
      ...(c.replyStatus ? { replyStatus: c.replyStatus } : {}),
      taskLinks: [...c.taskLinkMap.values()].sort((a, b) => b.latestAt - a.latestAt)
    }))
    .sort((a, b) => b.latestAt - a.latestAt)

  // Build ordered BotSummary list (bots with active working/needs_you tasks on top!)
  const bots: BotSummary[] = data.bots
    .map((bot) => {
      const counts = botCounts.get(bot.id) ?? {
        workingCount: 0,
        needsYouCount: 0,
        snoozedCount: 0,
        waitingCount: 0,
        done24hCount: 0
      }
      const items = (botTaskBriefs.get(bot.id) ?? []).sort((a, b) => {
        const rank = (it: BotTaskBrief) => {
          if (it.status === 'needs_you') return it.isSnoozed ? 2 : 0
          if (it.status === 'working') return 1
          if (it.status === 'waiting') return 3
          if (it.status === 'planned') return 4
          return 5
        }
        const diff = rank(a) - rank(b)
        return diff !== 0 ? diff : b.updatedAt - a.updatedAt
      })
      const visibleDoneCount = items.filter(
        (it) => it.status === 'done' || it.status === 'canceled'
      ).length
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
        ...(counts.snoozedCount > 0 ? { snoozedCount: counts.snoozedCount } : {}),
        waitingCount: counts.waitingCount,
        done24hCount: counts.done24hCount,
        visibleDoneCount,
        totalVisibleItems: items.length,
        items
      } satisfies BotSummary
    })
    .sort((a, b) => {
      const visActive = (x: BotSummary) =>
        x.items.filter(
          (it) => it.status === 'working' || (it.status === 'needs_you' && !it.isSnoozed)
        ).length
      const visSnoozed = (x: BotSummary) =>
        x.items.filter((it) => it.status === 'needs_you' && it.isSnoozed).length
      const visWait = (x: BotSummary) =>
        x.items.filter((it) => it.status === 'waiting').length
      const score = (x: BotSummary) =>
        (x.totalVisibleItems > 0 ? 100_000 : 0) +
        visActive(x) * 2_000 +
        x.needsYouCount * 1_000 +
        x.workingCount * 500 +
        visSnoozed(x) * 300 +
        visWait(x) * 200 +
        x.totalVisibleItems * 10 +
        x.done24hCount
      const diff = score(b) - score(a)
      return diff !== 0 ? diff : a.name.localeCompare(b.name, 'zh-CN')
    })

  // Sort attention list: immediate needs_you first, then working, then snoozed needs_you, then waiting
  const attRank = (a: AttentionTask): number => {
    if (a.status === 'needs_you') return a.isSnoozed ? 2 : 0
    if (a.status === 'working') return 1
    if (a.status === 'waiting') return 3
    if (a.status === 'failed') return 4
    if (a.status === 'planned') return 5
    if (a.status === 'done') return 6
    if (a.status === 'canceled') return 7
    return 8
  }
  attention.sort((a, b) => {
    const r = attRank(a) - attRank(b)
    return r !== 0 ? r : b.updatedAt - a.updatedAt
  })

  const activeBots = bots.filter(
    (b) =>
      b.workingCount > 0 ||
      b.needsYouCount > 0 ||
      (b.snoozedCount ?? 0) > 0 ||
      b.waitingCount > 0
  ).length
  const visibleActiveBots = bots.filter((b) => b.totalVisibleItems > 0).length

  const metrics: GlobalMetrics = {
    botCount: bots.length,
    activeBots,
    visibleActiveBots,
    visibleTasks: taskOrder.length,
    working: globalWorking,
    needsYou: globalNeedsYou,
    ...(globalSnoozed > 0 ? { snoozed: globalSnoozed } : {}),
    waiting: globalWaiting,
    done24h: globalDone24h,
    totalNodes,
    totalEdges,
    crossBotEdges: collaborations.length
  }

  return {
    revision,
    generatedAt: nowMs,
    range,
    sourceStatus: data.sourceStatus,
    metrics,
    bots,
    collaborations,
    attention: attention.slice(0, 12),
    taskOrder,
    taskGraphs
  }
}
