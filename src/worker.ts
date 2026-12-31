import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Disposable, OrcaWorkerApi } from 'orca/worker'
import {
  collectLocalBotData,
  getCollectorFingerprint,
  resolveDefaultPaths,
  type CollectedData,
  type CollectorPaths,
  type WorkspaceHint
} from './collector.ts'
import { executeDecisionCommand, fetchAutomationsCached } from './decision-cli.ts'
import { buildGraphSnapshot } from './graph-builder.ts'
import type {
  AutomationTriggerInfo,
  DecisionGateInfo,
  EscalationEvent,
  FocusIntent,
  GlobalMetrics,
  GraphSnapshot,
  GraphUpdatedEvent,
  LanguagePref,
  MidRunMessage,
  NavigateResult,
  NodeDetailInput,
  NodeDetailResult,
  NodeStatus,
  OpenFullGraphResult,
  OverviewPayload,
  PendingDecision,
  QaRound,
  ResolvedLocale,
  SubmitDecisionResult,
  ThemeOverride,
  TimelineEntry,
  TimeRange,
  ToggleSidebarResult,
  WorkerAskItem
} from './protocol.ts'
import { isItemSnoozed, resolveRemoteHost } from './shared/format.ts'
import { normalizeLanguagePref, PREF_LANGUAGE_STORAGE_KEY } from './shared/i18n.ts'

const PREF_THEME_OVERRIDE_KEY = 'pref.themeOverride'
const PREF_LANGUAGE_KEY = PREF_LANGUAGE_STORAGE_KEY
const STATUS_BAR_ID = 'graph-status'
const ANCHOR_MARKER_CONTENT = `${JSON.stringify({ kind: 'bot-task-graph', version: 1, mode: 'live' }, null, 2)}\n`
const DEBOUNCE_MS = 600
const POLL_INTERVAL_MS = 5000
const OPEN_RETRY_DELAY_MS = 250

const PLUGIN_ID = 'bot-task-graph'
export const HIDDEN_ANCHOR_FILENAME = '.orca-bot-task-graph.botgraph'
export const HOME_ANCHOR_RELATIVE_PATH = '.orca/bot-task-graph/Bot 任务图谱.botgraph'
export const MAX_SNAPSHOT_IPC_BYTES = 768 * 1024 // 768 KiB hard ceiling (strictly under Orca's 1 MiB RPC limit)
const MAX_NODE_DETAIL_IPC_BYTES = 512 * 1024

export interface HostWorkspaceEntry {
  id: string
  kind: 'worktree' | 'folder'
  path: string
  name?: string
  project?: string | null
}

export interface AnchorChoice {
  workspaceId: string
  workspaceName?: string
  workspacePath: string
  relativePath: string
  reason: 'home-folder' | 'plugin-repo' | 'neutral-folder' | 'focused' | 'first-available'
}

function normPath(p: string): string {
  return resolve(p).replace(/[/\\]+$/, '') || '/'
}

function resolveDefaultPluginDir(): string | undefined {
  const envDir = process.env.ORCA_BOT_GRAPH_PLUGIN_DIR?.trim()
  if (envDir) return normPath(envDir)
  try {
    if (typeof import.meta?.url === 'string' && import.meta.url.startsWith('file:')) {
      return normPath(resolve(dirname(fileURLToPath(import.meta.url)), '..'))
    }
  } catch {
    // ignore if import.meta.url is unavailable or not a file URL
  }
  return undefined
}

function isPluginManifestDir(dirPath: string): boolean {
  const manifestPath = join(dirPath, 'orca-plugin.json')
  if (!existsSync(manifestPath)) return false
  try {
    const parsed = JSON.parse(readFileSync(manifestPath, 'utf8')) as { id?: unknown }
    return parsed?.id === PLUGIN_ID
  } catch {
    return false
  }
}

/**
 * Orca's live worker IPC validates strict JSON values and rejects object keys whose
 * value is `undefined`. Round-tripping through JSON guarantees pure JSON compliance.
 */
function toPlainJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function capText(text: string | undefined, maxLen: number): string | undefined {
  if (!text) return text
  if (text.length <= maxLen) return text
  return `${text.slice(0, Math.max(1, maxLen - 1))}…`
}

function utf8JsonBytes(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value), 'utf8')
}

function isActiveStatus(status: NodeStatus): boolean {
  return status === 'working' || status === 'needs_you' || status === 'waiting' || status === 'planned'
}

/**
 * Hard IPC byte-budget gate (`<= 768 KiB` default, strictly beneath Orca's 1 MiB RPC cap).
 * Guarantees `graph.getSnapshot` NEVER throws `answered with more than 1 MiB` even with
 * 250+ tasks and multi-KB historical bodies:
 * - Stage 0: Fast path when already within budget.
 * - Stage 1: Progressive string & historical-array compaction (keeping exact badge counts so
 *   the canvas renders identically and opening the right drawer loads full details on demand).
 * - Stage 2: Prioritized pruning of oldest completed tasks (always keeping active/needs_you/waiting
 *   tasks + newest completed tasks) and setting `truncatedCount` for a gentle UI hint.
 */
export function compactSnapshotForIpc(
  snapshot: GraphSnapshot,
  maxBytes: number = MAX_SNAPSHOT_IPC_BYTES
): GraphSnapshot {
  const initialJson = JSON.stringify(snapshot)
  if (Buffer.byteLength(initialJson, 'utf8') <= maxBytes) {
    return JSON.parse(initialJson) as GraphSnapshot
  }

  const compacted = JSON.parse(initialJson) as GraphSnapshot

  // Stage 1: Tighten string bounds & trim verbose arrays on inactive historical nodes
  for (const bot of compacted.bots) {
    for (const item of bot.items) {
      if (item.searchText) item.searchText = capText(item.searchText, 120)
      if (item.currentStepLabel) item.currentStepLabel = capText(item.currentStepLabel, 48)
    }
  }
  for (const tg of Object.values(compacted.taskGraphs)) {
    const active = isActiveStatus(tg.status)
    for (const node of tg.nodes) {
      node.summary = capText(node.summary, active ? 160 : 96)
      node.description = capText(node.description, active ? 140 : 80)
      node.doneMeans = capText(node.doneMeans, active ? 120 : 80)
      if (node.lastFailure) node.lastFailure = capText(node.lastFailure, 120)

      if (active) {
        if (node.timeline.length > 5) {
          node.timeline = node.timeline.slice(-5)
        }
        for (const tl of node.timeline) {
          if (tl.detail) tl.detail = capText(tl.detail, 90)
        }
        if (node.midRunMessages) {
          node.midRunMsgCount = node.midRunMsgCount ?? node.midRunMessages.length
          node.midRunMessages = node.midRunMessages.slice(-4).map((m) => ({
            ...m,
            subject: capText(m.subject, 56) ?? m.subject,
            bodyPreview: capText(m.bodyPreview, 96) ?? ''
          }))
        }
        if (node.workerAsks) {
          node.workerAskCount = node.workerAskCount ?? node.workerAsks.length
          node.workerAsks = node.workerAsks.slice(-4).map((a) => ({
            ...a,
            questionSubject: capText(a.questionSubject, 56) ?? a.questionSubject,
            questionText: capText(a.questionText, 96) ?? '',
            ...(a.answerText ? { answerText: capText(a.answerText, 96) } : {})
          }))
        }
        if (node.escalations) {
          node.escalationCount = node.escalationCount ?? node.escalations.length
          node.escalations = node.escalations.slice(-3).map((e) => ({
            ...e,
            subject: capText(e.subject, 56) ?? e.subject,
            reason: capText(e.reason, 96) ?? ''
          }))
        }
        if (node.qaRounds) {
          node.qaRounds = node.qaRounds.slice(-4).map((r) => ({
            ...r,
            prompts: r.prompts.slice(0, 3).map((p) => capText(p, 140) ?? p),
            ...(r.context ? { context: capText(r.context, 220) } : {}),
            ...(r.answerText ? { answerText: capText(r.answerText, 220) } : {})
          }))
        }
        if (node.pendingDecision?.contextText) {
          node.pendingDecision.contextText = capText(node.pendingDecision.contextText, 360)
        }
      } else {
        // Inactive/historical task: preserve badge counts, strip bulky text payloads (hydrated via getNodeDetail)
        node.timeline = node.timeline.slice(-1).map((tl) => ({
          ...tl,
          detail: capText(tl.detail, 64)
        }))
        if (node.midRunMessages && node.midRunMessages.length > 0) {
          node.midRunMsgCount = node.midRunMsgCount ?? node.midRunMessages.length
          delete node.midRunMessages
        }
        if (node.workerAsks && node.workerAsks.length > 0) {
          node.workerAskCount = node.workerAskCount ?? node.workerAsks.length
          delete node.workerAsks
        }
        if (node.escalations && node.escalations.length > 0) {
          node.escalationCount = node.escalationCount ?? node.escalations.length
          delete node.escalations
        }
        if (node.qaRounds && node.qaRounds.length > 0) {
          node.eventCount = node.eventCount ?? node.qaRounds.length
          node.qaRounds = node.qaRounds.slice(-1).map((r) => ({
            askEventId: r.askEventId,
            prompts: r.prompts.slice(0, 1).map((p) => capText(p, 100) ?? p),
            askedAt: r.askedAt,
            status: r.status,
            ...(r.answerText ? { answerText: capText(r.answerText, 100) } : {}),
            ...(r.answeredAt !== undefined ? { answeredAt: r.answeredAt } : {})
          }))
        }
        delete node.description
        delete node.doneMeans
      }
    }
  }

  if (utf8JsonBytes(compacted) <= maxBytes) {
    return compacted
  }

  // Stage 2: Prioritize active/needs_you/waiting tasks + newest completed tasks; prune oldest completed tasks
  const totalBefore = compacted.taskOrder.length
  const statusRank = (s: NodeStatus): number =>
    s === 'needs_you' ? 0 : s === 'working' ? 1 : s === 'waiting' ? 2 : s === 'planned' ? 3 : 4
  const rankedTaskIds = [...compacted.taskOrder].sort((a, b) => {
    const ga = compacted.taskGraphs[a]
    const gb = compacted.taskGraphs[b]
    const ra = ga ? statusRank(ga.status) : 5
    const rb = gb ? statusRank(gb.status) : 5
    if (ra !== rb) return ra - rb
    return (gb?.updatedAt ?? 0) - (ga?.updatedAt ?? 0)
  })

  const buildPruned = (keepCount: number, stripAllTimelines = false): GraphSnapshot => {
    const keepSet = new Set(rankedTaskIds.slice(0, Math.max(0, keepCount)))
    const nextOrder = compacted.taskOrder.filter((id) => keepSet.has(id))
    const nextGraphs: GraphSnapshot['taskGraphs'] = {}
    let totalNodes = 0
    let totalEdges = 0
    for (const id of nextOrder) {
      const tg = compacted.taskGraphs[id]
      if (!tg) continue
      const nodes = stripAllTimelines
        ? tg.nodes.map((n) => ({
            ...n,
            timeline: [],
            summary: capText(n.summary, 64),
            description: undefined,
            doneMeans: undefined
          }))
        : tg.nodes
      nextGraphs[id] = { ...tg, nodes }
      totalNodes += nodes.length
      totalEdges += tg.edges.length
    }
    const nextBots = compacted.bots.map((b) => {
      const items = b.items.filter((it) => keepSet.has(it.taskId))
      return {
        ...b,
        items,
        totalVisibleItems: items.length,
        visibleDoneCount: items.filter((it) => it.status === 'done' || it.status === 'canceled').length
      }
    })
    const nextCollabs = compacted.collaborations
      .map((c) => {
        const keptLinks = c.taskLinks?.filter(
          (l) => (!l.fromTaskId || keepSet.has(l.fromTaskId)) && (!l.toTaskId || keepSet.has(l.toTaskId))
        )
        const recomputedCount =
          keptLinks && keptLinks.length > 0
            ? keptLinks.reduce((sum, l) => sum + l.count, 0)
            : c.count
        return {
          ...c,
          count: recomputedCount,
          relatedTaskIds: c.relatedTaskIds.filter((id) => keepSet.has(id)),
          taskLinks: keptLinks
        }
      })
      .filter((c) => c.relatedTaskIds.length > 0 || !c.primaryTaskId || keepSet.has(c.primaryTaskId))

    const truncated = Math.max(0, totalBefore - nextOrder.length)
    return {
      ...compacted,
      bots: nextBots,
      collaborations: nextCollabs,
      taskOrder: nextOrder,
      taskGraphs: nextGraphs,
      metrics: {
        ...compacted.metrics,
        visibleTasks: nextOrder.length,
        visibleActiveBots: nextBots.filter((b) => b.totalVisibleItems > 0).length,
        totalNodes,
        totalEdges,
        crossBotEdges: nextCollabs.length
      },
      ...(truncated > 0
        ? { truncatedCount: truncated, totalTasksBeforeTruncate: totalBefore }
        : {})
    }
  }

  // Binary search maximum keepCount whose UTF-8 JSON payload fits strictly inside maxBytes
  let lo = 0
  let hi = rankedTaskIds.length
  let bestSnap = buildPruned(0, true)
  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2)
    const cand = buildPruned(mid, false)
    if (utf8JsonBytes(cand) <= maxBytes) {
      bestSnap = cand
      lo = mid + 1
    } else {
      hi = mid - 1
    }
  }

  // Extreme fallback: if even 1 giant active task exceeded budget with timelines, retry with stripped timelines
  if (bestSnap.taskOrder.length === 0 && rankedTaskIds.length > 0) {
    let lo2 = 1
    let hi2 = rankedTaskIds.length
    while (lo2 <= hi2) {
      const mid = Math.floor((lo2 + hi2) / 2)
      const cand = buildPruned(mid, true)
      if (utf8JsonBytes(cand) <= maxBytes) {
        bestSnap = cand
        lo2 = mid + 1
      } else {
        hi2 = mid - 1
      }
    }
  }

  return toPlainJson(bestSnap)
}

function safeParseJsonObj(raw: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(raw) as unknown
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

/**
 * Resolves full untruncated node detail from live worker-memory `CollectedData` on demand
 * when the user opens the right inspector drawer (zero extra permissions, keeps `getSnapshot` lean).
 */
export function resolveNodeDetailFromData(
  data: CollectedData,
  input: NodeDetailInput,
  nowMs: number = Date.now()
): NodeDetailResult {
  const nodeId = typeof input?.nodeId === 'string' ? input.nodeId.trim() : ''
  let dispatchId = typeof input?.dispatchId === 'string' ? input.dispatchId.trim() : undefined
  let itemUid = typeof input?.itemUid === 'string' ? input.itemUid.trim() : undefined

  if (!dispatchId && nodeId.startsWith('worker:')) {
    dispatchId = nodeId.slice('worker:'.length)
  }
  if (!itemUid && typeof input?.taskId === 'string' && input.taskId.startsWith('item:')) {
    itemUid = input.taskId.slice('item:'.length)
  }
  if (!itemUid && nodeId.startsWith('item:')) {
    itemUid = nodeId.slice('item:'.length)
  } else if (!itemUid && (nodeId.startsWith('ms:') || nodeId.startsWith('qa:'))) {
    const parts = nodeId.split(':')
    if (parts.length >= 2 && parts[1]) itemUid = parts[1]
  }

  const botNameMap = new Map(data.bots.map((b) => [b.id, b.name]))
  const formatSender = (handle: string): string => {
    const clean = handle.trim()
    if (!clean) return 'Coordinator'
    if (clean.startsWith('bot:')) return clean.slice(4) || 'Bot'
    if (clean.startsWith('orca_session_id:')) {
      const sid = clean.slice('orca_session_id:'.length).trim()
      const bId = data.sessionToBotId[sid]
      return bId ? (botNameMap.get(bId) ?? 'Bot') : `Session ${sid.slice(0, 6)}`
    }
    const bId = data.sessionToBotId[clean]
    return bId ? (botNameMap.get(bId) ?? 'Bot') : clean.slice(0, 32)
  }

  const dispatch = dispatchId ? data.dispatches.find((d) => d.dispatchId === dispatchId) : undefined
  if (!itemUid && dispatch?.originRef?.startsWith('bot-item:')) {
    itemUid = dispatch.originRef.slice('bot-item:'.length)
  }
  if (!itemUid && dispatch) {
    const lnk = data.itemLinks.find((l) => l.kind === 'dispatch' && l.ref === dispatch.dispatchId)
    if (lnk) itemUid = lnk.itemUid
  }
  const item = itemUid ? data.items.find((it) => it.uid === itemUid) : undefined

  if (!dispatch && !item) {
    return { found: false, nodeId }
  }

  const result: NodeDetailResult = { found: true, nodeId }

  if (dispatch) {
    result.description = dispatch.taskDescription ?? dispatch.title
    result.summary = dispatch.progressNote ?? dispatch.reason ?? dispatch.title

    const midMsgs: MidRunMessage[] = (data.midRunMessages ?? [])
      .filter((m) => m.dispatchId === dispatch.dispatchId)
      .map((m) => ({
        id: m.id,
        dispatchId: m.dispatchId,
        subject: m.subject,
        bodyPreview: m.bodyPreview,
        type: m.type,
        fromLabel: formatSender(m.fromHandle),
        createdAt: m.createdAt,
        ...(m.deliveredAt !== undefined ? { deliveredAt: m.deliveredAt } : {}),
        delivered: m.delivered
      }))
    if (midMsgs.length > 0) result.midRunMessages = midMsgs

    const asks: WorkerAskItem[] = (data.workerAsks ?? [])
      .filter((a) => a.dispatchId === dispatch.dispatchId)
      .map((a) => ({
        messageId: a.messageId,
        dispatchId: a.dispatchId,
        questionSubject: a.questionSubject,
        questionText: a.questionText,
        ...(a.answerText ? { answerText: a.answerText } : {}),
        ...(a.answerMessageId ? { answerMessageId: a.answerMessageId } : {}),
        status: a.status,
        createdAt: a.createdAt,
        ...(a.answeredAt !== undefined ? { answeredAt: a.answeredAt } : {}),
        ...(a.answeredAt !== undefined && a.answeredAt >= a.createdAt
          ? { responseDurationMs: a.answeredAt - a.createdAt }
          : {})
      }))
    if (asks.length > 0) result.workerAsks = asks

    const escs: EscalationEvent[] = (data.escalations ?? [])
      .filter(
        (e) =>
          e.dispatchId === dispatch.dispatchId ||
          (e.taskId && e.taskId === dispatch.taskId)
      )
      .map((e) => {
        const done =
          dispatch.dispatchStatus === 'completed' ||
          dispatch.taskStatus === 'done' ||
          dispatch.workerState === 'done'
        const recEnd = done ? (dispatch.completedAt ?? dispatch.changedAt) : dispatch.changedAt
        const recovered = done || (recEnd !== undefined && recEnd > e.createdAt + 2_000)
        return {
          id: e.id,
          dispatchId: dispatch.dispatchId,
          subject: e.subject,
          reason: e.bodyPreview || e.subject,
          createdAt: e.createdAt,
          recovered,
          ...(recovered && recEnd !== undefined && recEnd >= e.createdAt
            ? { recoveryDurationMs: recEnd - e.createdAt }
            : {})
        }
      })
    if (escs.length > 0) result.escalations = escs

    const remote = (data.remoteDispatches ?? []).find((r) => r.dispatchId === dispatch.dispatchId)
    const remoteHost = resolveRemoteHost(remote?.environmentId, dispatch.hostScope)
    if (remoteHost) result.remoteHost = remoteHost

    const gate = (data.decisionGates ?? []).find((g) => g.taskId === dispatch.taskId)
    if (gate) {
      const gateInfo: DecisionGateInfo = {
        id: gate.id,
        taskId: gate.taskId,
        question: gate.question,
        options: [...gate.options],
        status: gate.status,
        ...(gate.resolution ? { resolution: gate.resolution } : {}),
        createdAt: gate.createdAt,
        ...(gate.resolvedAt !== undefined ? { resolvedAt: gate.resolvedAt } : {})
      }
      result.gateInfo = gateInfo
      if (gate.status === 'pending') {
        result.pendingDecision = {
          botName: item ? (botNameMap.get(item.ownerBotId) ?? 'Bot') : 'Bot',
          ...(item ? { itemNumber: item.number } : {}),
          questionText: gate.question,
          options: [...gate.options],
          multiSelect: false,
          gateId: gate.id
        }
      }
    }
  }

  if (item) {
    if (isItemSnoozed(item.status, item.snoozedUntil, nowMs) && item.snoozedUntil !== undefined) {
      result.snoozedUntil = item.snoozedUntil
      if (item.snoozedAt !== undefined) result.snoozedAt = item.snoozedAt
    }
    if (!dispatch) {
      if (item.description) result.description = item.description
      if (item.doneMeans) result.doneMeans = item.doneMeans
      if (item.closeNote) result.closeNote = item.closeNote
    } else if (!result.doneMeans && item.doneMeans) {
      result.doneMeans = item.doneMeans
    }

    const botName = botNameMap.get(item.ownerBotId) ?? `Bot ${item.ownerBotId.slice(0, 6)}`
    const qaPairs = (data.itemQaPairs ?? []).filter((q) => q.itemUid === item.uid)
    if (qaPairs.length > 0 && (!dispatch || nodeId.startsWith('qa:') || nodeId.includes(':needs_you'))) {
      const targetAskId = nodeId.startsWith('qa:') ? nodeId.split(':')[2] : undefined
      const selectedPairs = targetAskId
        ? qaPairs.filter((q) => q.askEventId === targetAskId)
        : qaPairs
      const list = selectedPairs.length > 0 ? selectedPairs : qaPairs
      const qaRounds: QaRound[] = list.map((r) => ({
        askEventId: r.askEventId,
        prompts: [...r.prompts],
        ...(r.context ? { context: r.context } : {}),
        askedAt: r.askedAt,
        status: r.status,
        ...(r.answerEventId ? { answerEventId: r.answerEventId } : {}),
        ...(r.answerText ? { answerText: r.answerText } : {}),
        ...(r.answeredAt !== undefined ? { answeredAt: r.answeredAt } : {}),
        ...(r.responseDurationMs !== undefined ? { responseDurationMs: r.responseDurationMs } : {}),
        ...(r.questionId ? { questionId: r.questionId } : {}),
        ...(r.options && r.options.length > 0 ? { options: r.options } : {}),
        ...(r.multiSelect ? { multiSelect: true } : {}),
        ...(r.questions && r.questions.length > 0 ? { questions: r.questions } : {})
      }))
      result.qaRounds = qaRounds

      const pendingPair = qaPairs.find((q) => q.status === 'pending')
      if (pendingPair && !result.pendingDecision) {
        const pd: PendingDecision = {
          botName,
          itemNumber: item.number,
          questionText: pendingPair.prompts[0] ?? pendingPair.context ?? '等待确认决策',
          options: pendingPair.options ? [...pendingPair.options] : [],
          multiSelect: Boolean(pendingPair.multiSelect),
          ...(pendingPair.questionId ?? pendingPair.askEventId
            ? { questionId: pendingPair.questionId ?? pendingPair.askEventId }
            : {}),
          ...(pendingPair.context ? { contextText: pendingPair.context } : {}),
          ...(pendingPair.questions && pendingPair.questions.length > 0
            ? { questions: pendingPair.questions }
            : {})
        }
        result.pendingDecision = pd
      }
    }

    // Automation detail if requested for an automation milestone
    if (nodeId.includes(':auto:')) {
      const autoLinks = data.itemLinks.filter((l) => l.itemUid === item.uid && l.kind === 'automation')
      const prWatches = (data.prWatches ?? []).filter((pw) => pw.itemUid === item.uid)
      const idx = Number(nodeId.split(':auto:')[1] ?? 0)
      if (idx < autoLinks.length) {
        const al = autoLinks[idx]
        const meta = data.automations?.[al.ref]
        const autoInfo: AutomationTriggerInfo = {
          kind: 'automation',
          id: al.ref,
          name: meta?.name ?? `自动化 #${al.ref.slice(0, 8)}`,
          ...(meta?.rrule ? { schedule: meta.rrule } : {}),
          ...(meta?.nextRunAt !== undefined ? { nextRunAt: meta.nextRunAt } : {}),
          ...(meta ? { enabled: meta.enabled } : {})
        }
        result.automationInfo = autoInfo
      } else {
        const pw = prWatches[idx - autoLinks.length]
        if (pw) {
          result.automationInfo = {
            kind: 'pr_watch',
            id: `prwatch:${pw.prSubject}`,
            name: pw.prSubject,
            prSubject: pw.prSubject,
            ...(pw.pausedReason ? { pausedReason: pw.pausedReason } : {})
          }
        }
      }
    }

    // Rich timeline for item nodes
    if (!dispatch) {
      const events = data.itemEvents.filter((ev) => ev.itemUid === item.uid).slice(-40)
      const tl: TimelineEntry[] = events.map((ev) => {
        const evData = safeParseJsonObj(ev.data)
        const actor = safeParseJsonObj(ev.actor)
        const actorLabel =
          actor.kind === 'owner'
            ? '主人'
            : actor.kind === 'bot'
              ? botName
              : String(actor.kind ?? 'System')
        const txt = String(evData.text ?? evData.note ?? evData.title ?? '').trim()
        return {
          id: `ev:${ev.id}`,
          kind: ev.kind,
          actorLabel,
          summary: ev.kind === 'status' ? `状态 → ${String(evData.to ?? '')}` : ev.kind,
          ...(txt ? { detail: txt } : {}),
          at: ev.createdAt || nowMs
        }
      })
      if (tl.length > 0) result.timeline = tl
    }
  }

  // Defensive byte cap for a single node detail payload (< 512 KiB)
  if (utf8JsonBytes(result) > MAX_NODE_DETAIL_IPC_BYTES) {
    if (result.timeline && result.timeline.length > 15) {
      result.timeline = result.timeline.slice(-15)
    }
    if (result.description && result.description.length > 16_000) {
      result.description = capText(result.description, 16_000)
    }
  }
  return toPlainJson(result)
}

export function selectAnchorWorkspace(
  workspaces: readonly HostWorkspaceEntry[],
  focusedWorkspaceId?: string,
  options?: { pluginDir?: string; homeDir?: string }
): AnchorChoice | null {
  const homeDir = normPath(
    options?.homeDir || process.env.ORCA_BOT_GRAPH_HOME_DIR?.trim() || homedir()
  )
  const rawPluginDir = options?.pluginDir?.trim() || resolveDefaultPluginDir()
  const pluginDir = rawPluginDir ? normPath(rawPluginDir) : undefined
  const botsPrefix = normPath(join(homeDir, '.orca', 'bots'))
  const isBotHome = (p?: string): boolean => {
    if (!p) return false
    const np = normPath(p)
    return np === botsPrefix || np.startsWith(`${botsPrefix}/`)
  }

  // Priority 1: user home folder workspace (~), writing ~/.orca/bot-task-graph/Bot 任务图谱.botgraph
  const homeWs = workspaces.find((w) => w.path && normPath(w.path) === homeDir)
  if (homeWs) {
    return {
      workspaceId: homeWs.id,
      workspaceName: homeWs.name,
      workspacePath: normPath(homeWs.path),
      relativePath: HOME_ANCHOR_RELATIVE_PATH,
      reason: 'home-folder'
    }
  }

  // Priority 2: plugin repository workspace (matched by dynamic pluginDir or local orca-plugin.json)
  const pluginWs = workspaces.find((w) => {
    if (!w.path || isBotHome(w.path)) return false
    const np = normPath(w.path)
    return (pluginDir !== undefined && np === pluginDir) || isPluginManifestDir(np)
  })
  if (pluginWs) {
    return {
      workspaceId: pluginWs.id,
      workspaceName: pluginWs.name,
      workspacePath: normPath(pluginWs.path),
      relativePath: HIDDEN_ANCHOR_FILENAME,
      reason: 'plugin-repo'
    }
  }

  // Priority 3: any non-git folder workspace outside ~/.orca/bots (avoid polluting business git repos)
  const neutralFolder = workspaces.find(
    (w) => w.kind === 'folder' && w.path && !isBotHome(w.path)
  )
  if (neutralFolder) {
    return {
      workspaceId: neutralFolder.id,
      workspaceName: neutralFolder.name,
      workspacePath: normPath(neutralFolder.path),
      relativePath: HIDDEN_ANCHOR_FILENAME,
      reason: 'neutral-folder'
    }
  }

  // Priority 4: currently focused non-bot workspace from the host workspace list
  if (focusedWorkspaceId) {
    const focused = workspaces.find((w) => w.id === focusedWorkspaceId && !isBotHome(w.path))
    if (focused) {
      return {
        workspaceId: focused.id,
        workspaceName: focused.name,
        workspacePath: focused.path ? normPath(focused.path) : '',
        relativePath: HIDDEN_ANCHOR_FILENAME,
        reason: 'focused'
      }
    }
  }

  // Priority 5: first available workspace (prefer non-bot workspaces)
  const firstNonBot = workspaces.find((w) => !isBotHome(w.path))
  const fallbackWs = firstNonBot ?? workspaces[0]
  if (fallbackWs) {
    return {
      workspaceId: fallbackWs.id,
      workspaceName: fallbackWs.name,
      workspacePath: fallbackWs.path ? normPath(fallbackWs.path) : '',
      relativePath: HIDDEN_ANCHOR_FILENAME,
      reason: 'first-available'
    }
  }

  if (focusedWorkspaceId) {
    return {
      workspaceId: focusedWorkspaceId,
      workspacePath: '',
      relativePath: HIDDEN_ANCHOR_FILENAME,
      reason: 'focused'
    }
  }

  return null
}

interface EnsureAnchorResult {
  ok: boolean
  absPath?: string
  created: boolean
  error?: string
}

function ensureAnchorFile(workspacePath: string, relativePath: string): EnsureAnchorResult {
  if (!workspacePath || !existsSync(workspacePath)) {
    return { ok: true, created: false }
  }
  const absPath = join(workspacePath, relativePath)
  try {
    if (existsSync(absPath)) {
      const existing = readFileSync(absPath, 'utf8')
      const parsed = JSON.parse(existing) as { kind?: string }
      if (parsed && parsed.kind === 'bot-task-graph') {
        return { ok: true, absPath, created: false }
      }
    }
  } catch {
    // rewrite invalid marker file
  }
  try {
    mkdirSync(dirname(absPath), { recursive: true })
    writeFileSync(absPath, ANCHOR_MARKER_CONTENT, 'utf8')
    return { ok: true, absPath, created: true }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    if (existsSync(absPath)) {
      return { ok: true, absPath, created: false, error: msg }
    }
    return { ok: false, absPath, created: false, error: msg }
  }
}

export function formatStatusBar(
  metrics: GlobalMetrics,
  locale: ResolvedLocale = 'zh-CN'
): {
  text: string
  tone: 'neutral' | 'accent' | 'warning'
  tooltip: string
} {
  const snoozed = metrics.snoozed ?? 0
  const tone: 'neutral' | 'accent' | 'warning' =
    metrics.needsYou > 0 ? 'warning' : metrics.working > 0 ? 'accent' : 'neutral'

  if (locale === 'en') {
    const parts: string[] = []
    if (metrics.needsYou > 0) parts.push(`${metrics.needsYou} Needs you`)
    if (metrics.working > 0) parts.push(`${metrics.working} Running`)
    if (snoozed > 0) parts.push(`${snoozed} Snoozed`)
    if (metrics.waiting > 0 && parts.length === 0) parts.push(`${metrics.waiting} Waiting`)
    const text = parts.length > 0 ? `Bot Graph · ${parts.join(' · ')}` : 'Bot Graph'
    const snoozeSegment = snoozed > 0 ? ` · Snoozed: ${snoozed}` : ''
    const tooltip = [
      `Bot Task Graph (${metrics.activeBots}/${metrics.botCount} active)`,
      `Running: ${metrics.working} · Needs you: ${metrics.needsYou}${snoozeSegment} · Waiting: ${metrics.waiting} · Done (24h): ${metrics.done24h}`,
      'Click to open full-canvas Bot Task Graph (Mod+Shift+B)'
    ].join('\n')
    return { text, tone, tooltip }
  }

  const parts: string[] = []
  if (metrics.needsYou > 0) parts.push(`${metrics.needsYou} 待拍板`)
  if (metrics.working > 0) parts.push(`${metrics.working} 运行中`)
  if (snoozed > 0) parts.push(`${snoozed} 延后待拍板`)
  if (metrics.waiting > 0 && parts.length === 0) parts.push(`${metrics.waiting} 等待中`)

  const text = parts.length > 0 ? `Bot 图谱 · ${parts.join(' · ')}` : 'Bot 图谱'
  const snoozeSegment = snoozed > 0 ? ` · 延后待拍板: ${snoozed}` : ''
  const tooltip = [
    `Bot 任务图谱 (${metrics.activeBots}/${metrics.botCount} 活跃)`,
    `运行中: ${metrics.working} · 待拍板: ${metrics.needsYou}${snoozeSegment} · 等待中: ${metrics.waiting} · 近24h完成: ${metrics.done24h}`,
    '点击打开原生全屏图谱 (Mod+Shift+B)'
  ].join('\n')

  return { text, tone, tooltip }
}

interface WorkerRuntime {
  disposables: Disposable[]
  debounceTimer?: ReturnType<typeof setTimeout>
  pollTimer?: ReturnType<typeof setInterval>
  disposed: boolean
}

let activeRuntime: WorkerRuntime | null = null

export default function activate(orca: OrcaWorkerApi): void {
  // Clean any prior runtime if hot-reloaded in tests
  deactivate()

  const runtime: WorkerRuntime = {
    disposables: [],
    disposed: false
  }
  activeRuntime = runtime

  let revision = 0
  let lastFingerprint = ''
  let cachedData: CollectedData | null = null
  let cachedOverviewSnapshot: GraphSnapshot | null = null
  let pendingFocus: { intent: FocusIntent; at: number } | null = null
  let refreshInFlight: Promise<GraphSnapshot> | null = null
  let lastAutoLocale: ResolvedLocale = 'zh-CN'

  const getPaths = (): CollectorPaths => resolveDefaultPaths()

  async function notifyError(title: string, body: string): Promise<void> {
    if (
      !orca.host.has('notifications.show') ||
      !orca.grantedCapabilities.includes('notifications:show')
    ) {
      return
    }
    try {
      await orca.host.call('notifications.show', { title, body })
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      orca.log(`[notifyError] notifications.show failed: ${msg}`)
    }
  }

  async function listHostWorkspaces(): Promise<HostWorkspaceEntry[]> {
    if (!orca.host.has('workspace.list')) return []
    try {
      const res = await orca.host.call('workspace.list', {})
      return res.workspaces.map((w) => ({
        id: w.id,
        kind: w.kind,
        path: w.path,
        name: w.name,
        project: w.project ?? null
      }))
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      orca.log(`[workspace.list] failed: ${msg}`)
      return []
    }
  }

  async function readThemeOverridePref(): Promise<ThemeOverride> {
    try {
      const raw = await orca.storage.get(PREF_THEME_OVERRIDE_KEY)
      if (raw === 'dark' || raw === 'light') return raw
      return 'auto'
    } catch {
      return 'auto'
    }
  }

  async function readLanguagePref(): Promise<LanguagePref> {
    try {
      return normalizeLanguagePref(await orca.storage.get(PREF_LANGUAGE_KEY))
    } catch {
      return 'auto'
    }
  }

  async function resolveStatusBarLocale(): Promise<ResolvedLocale> {
    const pref = await readLanguagePref()
    if (pref === 'zh-CN' || pref === 'en') return pref
    return lastAutoLocale
  }

  async function updateStatusBar(metrics: GlobalMetrics): Promise<void> {
    if (!orca.host.has('statusBar.update')) return
    const locale = await resolveStatusBarLocale()
    const bar = formatStatusBar(metrics, locale)
    try {
      await orca.host.call('statusBar.update', {
        id: STATUS_BAR_ID,
        text: bar.text,
        tone: bar.tone,
        tooltip: bar.tooltip
      })
    } catch {
      // ignore if desktop status bar is unavailable in headless/test mode
    }
  }

  async function collectAndCache(force = false, broadcast = false): Promise<GraphSnapshot> {
    if (!force && refreshInFlight) return refreshInFlight

    const run = async (): Promise<GraphSnapshot> => {
      const paths = getPaths()
      const fp = getCollectorFingerprint(paths)
      if (!force && cachedData && cachedOverviewSnapshot && fp === lastFingerprint) {
        return cachedOverviewSnapshot
      }

      const hostWorkspaces = await listHostWorkspaces()
      const workspaceHints: WorkspaceHint[] = hostWorkspaces.map((w) => ({
        id: w.id,
        path: w.path,
        name: w.name,
        kind: w.kind
      }))

      const data = await collectLocalBotData({
        paths,
        workspaces: workspaceHints
      })

      // Optional non-blocking enrichment for automation wake triggers (30s TTL cache, graceful degradation)
      if (data.itemLinks.some((l) => l.kind === 'automation')) {
        try {
          const autos = await fetchAutomationsCached({ timeoutMs: 2_000 })
          if (autos.size > 0) {
            data.automations = Object.fromEntries(autos.entries())
          }
        } catch {
          // graceful fallback to raw item_links & wait_event metadata
        }
      }

      revision += 1
      lastFingerprint = fp
      cachedData = data
      const snap = compactSnapshotForIpc(
        buildGraphSnapshot(data, {
          range: 'active_24h',
          revision
        })
      )
      cachedOverviewSnapshot = snap

      await updateStatusBar(snap.metrics)

      if (broadcast && !runtime.disposed) {
        const eventPayload: GraphUpdatedEvent = toPlainJson({
          revision: snap.revision,
          generatedAt: snap.generatedAt,
          metrics: snap.metrics,
          bots: snap.bots,
          attention: snap.attention
        })
        orca.panels.post('graph.updated', eventPayload)
      }

      return snap
    }

    refreshInFlight = run().finally(() => {
      refreshInFlight = null
    })
    return refreshInFlight
  }

  async function getSnapshotForRange(
    range: TimeRange = 'active_24h',
    forceRefresh = false
  ): Promise<GraphSnapshot> {
    const baseSnap = await collectAndCache(forceRefresh, false)
    if (range === 'active_24h') return baseSnap
    if (!cachedData) return baseSnap
    return compactSnapshotForIpc(
      buildGraphSnapshot(cachedData, {
        range,
        revision: baseSnap.revision
      })
    )
  }

  async function openFullGraph(
    intent?: FocusIntent,
    options?: { source?: 'command' | 'rpc' }
  ): Promise<OpenFullGraphResult> {
    const source = options?.source ?? 'rpc'
    orca.log(
      `[openFullGraph] start source=${source} focusBotId=${intent?.focusBotId ?? '-'} focusNodeId=${intent?.focusNodeId ?? '-'} range=${intent?.range ?? '-'}`
    )

    if (intent && (intent.focusNodeId || intent.focusBotId || intent.activeTaskId || intent.range)) {
      const cleanIntent = toPlainJson(intent)
      pendingFocus = { intent: cleanIntent, at: Date.now() }
      orca.panels.post('graph.focus', cleanIntent)
    }

    let focusedWorkspaceId: string | undefined
    if (orca.host.has('workspace.readContext')) {
      try {
        const ctx = await orca.host.call('workspace.readContext', {})
        focusedWorkspaceId = ctx?.workspaceId
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        orca.log(`[openFullGraph] workspace.readContext failed: ${msg}`)
      }
    }

    const workspaces = await listHostWorkspaces()
    const anchor = selectAnchorWorkspace(workspaces, focusedWorkspaceId)
    orca.log(
      `[openFullGraph] workspaces=${workspaces.length} focused=${focusedWorkspaceId ?? 'null'} anchor=${anchor ? `${anchor.workspaceId} (${anchor.reason}, path=${anchor.relativePath})` : 'none'}`
    )

    if (!anchor) {
      const error = '未找到可用的 Orca 工作区，请先打开任意文件夹或工作区后再试。'
      orca.log(`[openFullGraph] abort: ${error}`)
      return { opened: false, error }
    }

    const ensured = ensureAnchorFile(anchor.workspacePath, anchor.relativePath)
    if (!ensured.ok) {
      const error = `无法创建图谱锚点文件 (${anchor.relativePath})：${ensured.error ?? '写入失败'}`
      orca.log(`[openFullGraph] ensureAnchorFile failed absPath=${ensured.absPath ?? '-'} error=${ensured.error ?? '-'}`)
      return {
        opened: false,
        workspaceId: anchor.workspaceId,
        workspaceName: anchor.workspaceName,
        path: anchor.relativePath,
        error
      }
    }
    if (ensured.created) {
      orca.log(`[openFullGraph] created anchor file ${ensured.absPath}`)
    }

    if (!orca.host.has('editor.open')) {
      const error = '当前 Orca 环境不支持 editor.open（需桌面端）。'
      orca.log(`[openFullGraph] abort: ${error}`)
      return {
        opened: false,
        workspaceId: anchor.workspaceId,
        workspaceName: anchor.workspaceName,
        path: anchor.relativePath,
        error
      }
    }

    const canOpenWorkspace = orca.host.has('workspace.open')
    let workspaceOpened = false
    try {
      try {
        await orca.host.call('editor.open', {
          workspaceId: anchor.workspaceId,
          path: anchor.relativePath
        })
        orca.log(
          `[openFullGraph] editor.open ok workspaceId=${anchor.workspaceId} path=${anchor.relativePath}`
        )
      } catch (openErr) {
        const openMsg = openErr instanceof Error ? openErr.message : String(openErr)
        orca.log(
          `[openFullGraph] editor.open failed workspaceId=${anchor.workspaceId} path=${anchor.relativePath} error=${openMsg}`
        )
        if (canOpenWorkspace) {
          orca.log(
            `[openFullGraph] fallback: calling workspace.open before retrying editor.open for ${anchor.workspaceId}`
          )
          await orca.host.call('workspace.open', { workspaceId: anchor.workspaceId })
          workspaceOpened = true
          await new Promise((resolveDelay) => setTimeout(resolveDelay, OPEN_RETRY_DELAY_MS))
          await orca.host.call('editor.open', {
            workspaceId: anchor.workspaceId,
            path: anchor.relativePath
          })
          orca.log(
            `[openFullGraph] editor.open retry ok workspaceId=${anchor.workspaceId} path=${anchor.relativePath}`
          )
        } else {
          throw openErr
        }
      }

      // Crucial: Orca's `editor.open` only opens the tab inside the target workspace without
      // changing `activeWorktreeId` or `activeView` (e.g. when user is on Bots / Settings / another
      // workspace). Calling `workspace.open` brings that workspace and its active `.botgraph` tab
      // directly onto the screen.
      if (canOpenWorkspace && !workspaceOpened) {
        try {
          await orca.host.call('workspace.open', { workspaceId: anchor.workspaceId })
          workspaceOpened = true
          orca.log(
            `[openFullGraph] workspace.open ok workspaceId=${anchor.workspaceId} (wasFocused=${focusedWorkspaceId ?? 'null'})`
          )
        } catch (wsErr) {
          const wsMsg = wsErr instanceof Error ? wsErr.message : String(wsErr)
          orca.log(
            `[openFullGraph] workspace.open failed workspaceId=${anchor.workspaceId} error=${wsMsg}`
          )
          if (focusedWorkspaceId !== anchor.workspaceId) {
            return {
              opened: false,
              workspaceId: anchor.workspaceId,
              workspaceName: anchor.workspaceName,
              path: anchor.relativePath,
              switchedWorkspace: false,
              error: `已打开图谱标签，但切换到目标工作区失败：${wsMsg}`
            }
          }
        }
      }

      return {
        opened: true,
        workspaceId: anchor.workspaceId,
        workspaceName: anchor.workspaceName,
        path: anchor.relativePath,
        switchedWorkspace: workspaceOpened
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      orca.log(`[openFullGraph] failed source=${source} workspaceId=${anchor.workspaceId} error=${msg}`)
      return {
        opened: false,
        workspaceId: anchor.workspaceId,
        workspaceName: anchor.workspaceName,
        path: anchor.relativePath,
        switchedWorkspace: workspaceOpened,
        error: msg
      }
    }
  }

  function scheduleDebouncedRefresh(): void {
    if (runtime.disposed) return
    if (runtime.debounceTimer) clearTimeout(runtime.debounceTimer)
    runtime.debounceTimer = setTimeout(() => {
      runtime.debounceTimer = undefined
      if (runtime.disposed) return
      void collectAndCache(true, true)
    }, DEBOUNCE_MS)
    if (
      runtime.debounceTimer &&
      typeof (runtime.debounceTimer as unknown as { unref?: () => void }).unref === 'function'
    ) {
      ;(runtime.debounceTimer as unknown as { unref: () => void }).unref()
    }
  }

  // Register panel & custom editor RPC handlers
  runtime.disposables.push(
    orca.panels.handle('graph.getSnapshot', async (input) => {
      const range: TimeRange = input?.range ?? 'active_24h'
      return toPlainJson(await getSnapshotForRange(range, Boolean(input?.forceRefresh)))
    }),

    orca.panels.handle('graph.getNodeDetail', async (input) => {
      if (!cachedData) {
        await collectAndCache(false, false)
      }
      if (!cachedData) {
        return { found: false, nodeId: input?.nodeId ?? '' }
      }
      return toPlainJson(resolveNodeDetailFromData(cachedData, input))
    }),

    orca.panels.handle('graph.getOverview', async (input) => {
      const snap = await collectAndCache(Boolean(input?.forceRefresh), false)
      const themeOverride = await readThemeOverridePref()
      const language = await readLanguagePref()
      const payload: OverviewPayload = {
        revision: snap.revision,
        generatedAt: snap.generatedAt,
        metrics: snap.metrics,
        bots: snap.bots,
        attention: snap.attention,
        themeOverride,
        language,
        sourceWarnings: snap.sourceStatus.warnings
      }
      return toPlainJson(payload)
    }),

    orca.panels.handle('graph.openFullGraph', async (input) => {
      return toPlainJson(await openFullGraph(input, { source: 'rpc' }))
    }),

    orca.panels.handle('graph.setPreference', async (input) => {
      let themeOverride = await readThemeOverridePref()
      let language = await readLanguagePref()
      if (input?.themeOverride === 'auto' || input?.themeOverride === 'dark' || input?.themeOverride === 'light') {
        themeOverride = input.themeOverride
        await orca.storage.set(PREF_THEME_OVERRIDE_KEY, themeOverride)
      }
      let localeChanged = false
      if (input?.language === 'auto' || input?.language === 'zh-CN' || input?.language === 'en') {
        language = input.language
        await orca.storage.set(PREF_LANGUAGE_KEY, language)
        localeChanged = true
      }
      if (input?.resolvedLocale === 'zh-CN' || input?.resolvedLocale === 'en') {
        if (lastAutoLocale !== input.resolvedLocale) {
          lastAutoLocale = input.resolvedLocale
          localeChanged = true
        }
      }
      if (localeChanged && cachedOverviewSnapshot) {
        await updateStatusBar(cachedOverviewSnapshot.metrics)
      }
      return { themeOverride, language }
    }),

    orca.panels.handle('graph.consumeFocusIntent', async () => {
      if (!pendingFocus) return null
      const age = Date.now() - pendingFocus.at
      const intent = age <= 15_000 ? pendingFocus.intent : null
      pendingFocus = null
      return intent ? toPlainJson(intent) : null
    }),

    orca.panels.handle('graph.navigate', async (input): Promise<NavigateResult> => {
      if (input.kind === 'terminal' && input.terminalId && orca.host.has('terminal.focus')) {
        try {
          const res = await orca.host.call('terminal.focus', { terminalId: input.terminalId })
          if (res.focused) return { ok: true }
        } catch {
          // fallback to workspace.open if terminal is no longer live
        }
      }
      if (input.workspaceId && orca.host.has('workspace.open')) {
        try {
          await orca.host.call('workspace.open', { workspaceId: input.workspaceId })
          return { ok: true }
        } catch (err) {
          return toPlainJson({
            ok: false,
            error: err instanceof Error ? err.message : String(err)
          })
        }
      }
      return {
        ok: false,
        error: '缺少可定位的目标工作区或活跃终端'
      }
    }),

    orca.panels.handle('submitDecision', async (input): Promise<SubmitDecisionResult> => {
      const res = await executeDecisionCommand(input)
      if (res.ok) {
        orca.log(
          `[submitDecision] ok mode=${res.mode ?? '-'} bot=${res.botName ?? '-'} item=${res.itemNumber ?? '-'} gate=${res.gateId ?? '-'}`
        )
        scheduleDebouncedRefresh()
      } else {
        orca.log(`[submitDecision] failed error=${res.error ?? '-'}`)
      }
      return toPlainJson(res)
    }),

    orca.panels.handle('toggleSidebar', async (input): Promise<ToggleSidebarResult> => {
      const side = input?.side === 'left' || input?.side === 'right' ? input.side : null
      if (!side) {
        return {
          ok: false,
          side: 'left',
          ran: false,
          error: 'Invalid sidebar side (expected left or right)'
        }
      }
      if (!orca.host.has('commands.run')) {
        return {
          ok: false,
          side,
          ran: false,
          error: 'commands.run is unavailable in this Orca host'
        }
      }
      const action = side === 'left' ? 'sidebar.left.toggle' : 'sidebar.right.toggle'
      try {
        const res = await orca.host.call('commands.run', { action })
        return toPlainJson({ ok: true, side, ran: Boolean(res?.ran) })
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        orca.log(`[toggleSidebar] side=${side} failed: ${msg}`)
        return toPlainJson({ ok: false, side, ran: false, error: msg })
      }
    }),

    // Register palette / status bar / keybinding commands
    orca.commands.register('bot-task-graph.openFullGraph', async () => {
      const res = await openFullGraph(undefined, { source: 'command' })
      if (!res.opened) {
        const reason = res.error ?? '无法打开全屏 Bot 任务图谱'
        await notifyError('Bot 任务图谱打开失败', reason)
        throw new Error(reason)
      }
      return '已打开全屏 Bot 任务图谱'
    }),

    orca.commands.register('bot-task-graph.refresh', async () => {
      const snap = await collectAndCache(true, true)
      return `已刷新 Bot 图谱：${snap.metrics.working} 进行中 · ${snap.metrics.needsYou} 待拍板 · ${snap.metrics.waiting} 等待`
    }),

    // Subscribe to workspace & agent lifecycle events
    orca.events.on('agent.status.changed', () => {
      scheduleDebouncedRefresh()
    }),
    orca.events.on('workspace.changed', () => {
      scheduleDebouncedRefresh()
    }),
    orca.events.on('workspace.created', () => {
      scheduleDebouncedRefresh()
    }),
    orca.events.on('workspace.removed', () => {
      scheduleDebouncedRefresh()
    })
  )

  if (typeof orca.storage.onDidChange === 'function') {
    runtime.disposables.push(
      orca.storage.onDidChange((change) => {
        if (change.key === PREF_LANGUAGE_KEY && cachedOverviewSnapshot && !runtime.disposed) {
          void updateStatusBar(cachedOverviewSnapshot.metrics)
        }
      })
    )
  }

  // Lightweight 5s SQLite mtime/WAL fingerprint check
  runtime.pollTimer = setInterval(() => {
    if (runtime.disposed) return
    const nextFp = getCollectorFingerprint(getPaths())
    if (nextFp && nextFp !== lastFingerprint) {
      void collectAndCache(true, true)
    }
  }, POLL_INTERVAL_MS)
  if (
    runtime.pollTimer &&
    typeof (runtime.pollTimer as unknown as { unref?: () => void }).unref === 'function'
  ) {
    ;(runtime.pollTimer as unknown as { unref: () => void }).unref()
  }

  // Initial warm load + status bar update
  void collectAndCache(true, false)
  orca.log('bot-task-graph worker activated')
}

export function deactivate(): void {
  if (!activeRuntime) return
  activeRuntime.disposed = true
  if (activeRuntime.debounceTimer) {
    clearTimeout(activeRuntime.debounceTimer)
    activeRuntime.debounceTimer = undefined
  }
  if (activeRuntime.pollTimer) {
    clearInterval(activeRuntime.pollTimer)
    activeRuntime.pollTimer = undefined
  }
  for (const d of activeRuntime.disposables) {
    try {
      d.dispose()
    } catch {
      // ignore dispose errors
    }
  }
  activeRuntime.disposables = []
  activeRuntime = null
}
