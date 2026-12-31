import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, posix, resolve, win32 } from 'node:path'
import type { DecisionOption, PendingDecisionQuestion, SourceStatus } from './protocol.ts'
import {
  extractWorkspacePathFromId,
  isLikelyGitWorktreeId,
  normalizeWorkspaceIdCandidate
} from './shared/navigate.ts'
import { getFilesFingerprint, querySqliteReadOnly, type SqliteReadOptions } from './sqlite-reader.ts'

export interface WorkspaceHint {
  id: string
  path: string
  name?: string
  kind?: 'worktree' | 'folder'
}

export interface CollectorPaths {
  botsDir: string
  botItemsDb: string
  orchestrationDb: string
  botWorkDb: string
  agentSessionsDb: string
}

export interface RawBot {
  id: string
  name: string
  agent: string
  avatar?: string
  dirPath: string
  folderName: string
  workspaceId?: string
}

export interface RawItem {
  uid: string
  number: number
  ownerBotId: string
  chatId: string
  title: string
  description?: string
  doneMeans?: string
  status: 'planned' | 'working' | 'waiting' | 'needs_you' | 'done' | 'canceled'
  closeNote?: string
  questionEvent?: number
  waitEvent?: number
  snoozedUntil?: number
  snoozedAt?: number
  createdAt: number
  updatedAt: number
  closedAt?: number
  lastActivityAt: number
}

export interface RawItemEvent {
  id: number
  itemUid: string
  kind: string
  actor: string
  data: string
  createdAt: number
}

export interface RawItemLink {
  itemUid: string
  kind: 'dispatch' | 'pr' | 'url' | 'file' | 'automation'
  ref: string
  addedEvent: number
}

export interface RawWaitingAsk {
  itemUid: string
  ask: number
  at: number
}

export interface RawItemQaPair {
  itemUid: string
  askEventId: string
  askEventNum: number
  prompts: string[]
  context: string
  askedAt: number
  status: 'answered' | 'pending'
  answerEventId?: string
  answerEventNum?: number
  answerText?: string
  answeredAt?: number
  responseDurationMs?: number
  questionId?: string
  options?: DecisionOption[]
  multiSelect?: boolean
  questions?: PendingDecisionQuestion[]
}

export interface RawDecisionGate {
  id: string
  runId: string
  taskId: string
  question: string
  options: DecisionOption[]
  status: 'pending' | 'resolved' | 'timeout'
  resolution?: string
  createdAt: number
  resolvedAt?: number
}

export interface RawMidRunMessage {
  id: string
  runId: string
  dispatchId: string
  fromHandle: string
  toHandle: string
  subject: string
  bodyPreview: string
  type: string
  createdAt: number
  deliveredAt?: number
  delivered: boolean
}

export interface RawWorkerAsk {
  messageId: string
  runId: string
  dispatchId: string
  askerHandle: string
  questionSubject: string
  questionText: string
  answerMessageId?: string
  answerText?: string
  status: 'pending' | 'answered' | 'closed'
  createdAt: number
  answeredAt?: number
}

export interface RawEscalation {
  id: string
  runId: string
  dispatchId?: string
  taskId?: string
  fromHandle: string
  subject: string
  bodyPreview: string
  createdAt: number
}

export interface RawBotRequestOutcome {
  messageId: string
  fromBotId?: string
  toBotId?: string
  purpose?: string
  awaiting?: boolean
  outcome?: 'answered' | 'posted' | 'unanswered' | 'dropped'
  recordedAt?: number
}

export interface RawPrWatch {
  botId: string
  prSubject: string
  itemUid: string
  pausedReason?: string
  updatedAt: number
}

export interface RawRemoteDispatch {
  dispatchId: string
  environmentId: string
  taskId: string
  status: string
  workerState?: string
  agent?: string
  worktreeId?: string
}

export interface RawAutomationMeta {
  id: string
  name: string
  rrule?: string
  nextRunAt?: number
  enabled: boolean
}

export interface RawDispatch {
  dispatchId: string
  runId: string
  taskId: string
  parentTaskId?: string
  title: string
  taskDescription?: string
  taskStatus: string
  dispatchStatus: string
  workerState?: string
  dockState?: string
  model?: string
  agent?: string
  reason?: string
  progressNote?: string
  worktreeId?: string
  worktreeMissing?: boolean
  terminalHandle?: string
  assigneeHandle?: string
  paneKey?: string
  originRef?: string
  creatorDispatchId?: string
  followUpOfDispatchId?: string
  retryOfDispatchId?: string
  creatorOrcaSessionId?: string
  assigneeOrcaSessionId?: string
  failureCount?: number
  lastFailure?: string
  terminationReason?: string
  hostScope?: string
  createdAt: number
  dispatchedAt?: number
  completedAt?: number
  changedAt?: number
}

export interface RawBotWork {
  id: string
  botId: string
  source: string
  externalId: string
  taskId: string
  dispatchId: string
  current: boolean
  createdAt: number
  closedAt?: number
  closeReason?: string
}

export interface RawDelegation {
  source: string
  target: string
  lastAt: number
  messageId: string
}

export interface RawCrossMessage {
  id: string
  runId: string
  fromSessionId?: string
  toSessionId?: string
  fromHandle: string
  toHandle: string
  fromBotNameHint?: string
  subject: string
  bodyPreview: string
  type: 'handoff' | 'question'
  replyTo?: string
  createdAt: number
}

export interface RawSessionMeta {
  sessionId: string
  launchDirectory?: string
  workspaceId?: string
  provider?: string
  model?: string
  title?: string
  conversationName?: string
  createdAt?: number
  updatedAt?: number
  lastTurnState?: string
  lastTurnAt?: number
}

export interface RawSubagentRun {
  sessionId: string
  subagentId: string
  itemId: string
  label: string
  state: string
  tokens?: number
  startedAt?: number
  settledAt?: number
  lastMessage?: string
  turnId?: string
  turnPromptPreview?: string
}

export interface CollectedData {
  bots: RawBot[]
  items: RawItem[]
  itemEvents: RawItemEvent[]
  itemQaPairs: RawItemQaPair[]
  itemLinks: RawItemLink[]
  waitingAsks: RawWaitingAsk[]
  dispatches: RawDispatch[]
  botWorks: RawBotWork[]
  delegations: RawDelegation[]
  crossMessages: RawCrossMessage[]
  sessions: RawSessionMeta[]
  subagents: RawSubagentRun[]
  decisionGates?: RawDecisionGate[]
  midRunMessages?: RawMidRunMessage[]
  workerAsks?: RawWorkerAsk[]
  escalations?: RawEscalation[]
  botRequestOutcomes?: RawBotRequestOutcome[]
  repliedMessageIds?: string[]
  prWatches?: RawPrWatch[]
  remoteDispatches?: RawRemoteDispatch[]
  automations?: Record<string, RawAutomationMeta>
  sessionToBotId: Record<string, string>
  sourceStatus: SourceStatus
}

export interface ResolvePathsRuntime {
  platform?: NodeJS.Platform
  homeDir?: string
  env?: NodeJS.ProcessEnv
}

export function resolveDefaultDataDir(runtime?: ResolvePathsRuntime): string {
  const platform = runtime?.platform ?? process.platform
  const env = runtime?.env ?? process.env
  const home = runtime?.homeDir ?? homedir()
  const pathJoin = platform === 'win32' ? win32.join : platform === process.platform ? join : posix.join

  const envData = env.ORCA_BOT_GRAPH_DATA_DIR?.trim()
  if (envData) return envData

  if (platform === 'darwin') {
    return pathJoin(home, 'Library', 'Application Support', 'orca')
  }
  if (platform === 'win32') {
    const appData = env.APPDATA?.trim()
    return appData ? pathJoin(appData, 'orca') : pathJoin(home, 'AppData', 'Roaming', 'orca')
  }
  const xdgConfig = env.XDG_CONFIG_HOME?.trim()
  return xdgConfig ? pathJoin(xdgConfig, 'orca') : pathJoin(home, '.config', 'orca')
}

export function resolveDefaultPaths(
  overrides?: Partial<CollectorPaths>,
  runtime?: ResolvePathsRuntime
): CollectorPaths {
  const platform = runtime?.platform ?? process.platform
  const env = runtime?.env ?? process.env
  const home = runtime?.homeDir ?? homedir()
  const pathJoin = platform === 'win32' ? win32.join : platform === process.platform ? join : posix.join

  const envBots = env.ORCA_BOT_GRAPH_BOTS_DIR?.trim()
  const dataDir = resolveDefaultDataDir({ platform, homeDir: home, env })

  return {
    botsDir: overrides?.botsDir ?? (envBots || pathJoin(home, '.orca', 'bots')),
    botItemsDb: overrides?.botItemsDb ?? pathJoin(dataDir, 'bot-items.sqlite'),
    orchestrationDb: overrides?.orchestrationDb ?? pathJoin(dataDir, 'orchestration.db'),
    botWorkDb: overrides?.botWorkDb ?? pathJoin(dataDir, 'bot-work.sqlite'),
    agentSessionsDb: overrides?.agentSessionsDb ?? pathJoin(dataDir, 'agent-session-domain.db')
  }
}

export function getCollectorFingerprint(paths: CollectorPaths): string {
  const files: string[] = [
    paths.botItemsDb,
    paths.orchestrationDb,
    paths.botWorkDb,
    paths.agentSessionsDb
  ]
  if (existsSync(paths.botsDir)) {
    try {
      for (const entry of readdirSync(paths.botsDir, { withFileTypes: true })) {
        if (entry.isDirectory()) {
          files.push(join(paths.botsDir, entry.name, 'bot.json'))
        }
      }
    } catch {
      // ignore directory scan errors
    }
  }
  return getFilesFingerprint(files)
}

export function parseTimestampMs(raw: unknown): number | undefined {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    return raw < 1e12 ? Math.round(raw * 1000) : Math.round(raw)
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim()
    if (!trimmed) return undefined
    if (/^\d+(\.\d+)?$/.test(trimmed)) {
      const n = Number(trimmed)
      if (!Number.isFinite(n) || n <= 0) return undefined
      return n < 1e12 ? Math.round(n * 1000) : Math.round(n)
    }
    const iso = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(trimmed)
      ? trimmed.replace(' ', 'T') + (trimmed.endsWith('Z') ? '' : 'Z')
      : trimmed
    const parsed = Date.parse(iso)
    if (Number.isFinite(parsed) && parsed > 0) return parsed
  }
  return undefined
}

function asString(v: unknown): string | undefined {
  return typeof v === 'string' && v.trim().length > 0 ? v.trim() : undefined
}

function asNumber(v: unknown): number | undefined {
  if (typeof v === 'number' && Number.isFinite(v)) return v
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v)
    if (Number.isFinite(n)) return n
  }
  return undefined
}

function extractSessionFromHandle(
  handle: string | undefined,
  runToSession: Map<string, string>
): string | undefined {
  if (!handle) return undefined
  if (handle.startsWith('orca_session_id:')) return handle.slice('orca_session_id:'.length)
  if (handle.startsWith('run:')) return runToSession.get(handle.slice('run:'.length))
  return undefined
}

function safeJsonParse(raw: unknown): Record<string, unknown> | null {
  if (typeof raw !== 'string' || !raw.trim()) return null
  try {
    const parsed = JSON.parse(raw) as unknown
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null
  } catch {
    return null
  }
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v)
}

function parseEventIdRef(raw: unknown): number | undefined {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) return Math.round(raw)
  if (typeof raw === 'string') {
    const m = raw.trim().match(/^e?(\d+)$/i)
    if (m) return Number(m[1])
  }
  return undefined
}

function extractFirstSentence(raw: string, maxLen = 140): string {
  const lines = raw
    .split(/\r?\n/)
    .map((line) =>
      line
        .replace(/^\s*#{1,6}\s+/, '')
        .replace(/^\s*(?:[-*•]|\d+[.)、])\s+/, '')
        .replace(/\*\*(.+?)\*\*/g, '$1')
        .replace(/__(.+?)__/g, '$1')
        .trim()
    )
    .filter((line) => line.length > 0 && !/^[-*_]{3,}$/.test(line))

  const firstLine = lines[0] ?? raw.replace(/\s+/g, ' ').trim()
  if (!firstLine) return ''
  const sentenceMatch = firstLine.match(/^(.+?[？?。!！])(?:\s|$)/)
  const sentence = (sentenceMatch ? sentenceMatch[1] : firstLine).trim()
  if (sentence.length <= maxLen) return sentence
  return `${sentence.slice(0, maxLen - 1)}…`
}

const LEADING_REC_RE = /^\s*[(（]\s*(?:推荐|recommended)\s*[)）]\s*/i
const TRAILING_REC_RE = /\s*[(（]\s*(?:推荐|recommended)\s*[)）]\s*$/i

export function parseDecisionOptions(
  rawOptions: unknown,
  recommendedRaw?: unknown
): DecisionOption[] {
  if (!Array.isArray(rawOptions)) return []
  const recIdx =
    typeof recommendedRaw === 'number' && Number.isInteger(recommendedRaw) && recommendedRaw >= 0
      ? recommendedRaw
      : undefined
  const recLabel =
    typeof recommendedRaw === 'string' && recommendedRaw.trim().length > 0
      ? recommendedRaw.trim()
      : undefined

  const out: DecisionOption[] = []
  for (let idx = 0; idx < rawOptions.length; idx += 1) {
    const entry = rawOptions[idx]
    if (typeof entry === 'string') {
      const raw = entry.trim()
      if (!raw) continue
      const inlineRec = LEADING_REC_RE.test(raw) || TRAILING_REC_RE.test(raw)
      const cleaned = raw.replace(LEADING_REC_RE, '').replace(TRAILING_REC_RE, '').trim() || raw
      const isRec =
        inlineRec ||
        recIdx === idx ||
        (recLabel !== undefined && (raw === recLabel || cleaned === recLabel))
      const opt: DecisionOption = { label: cleaned }
      if (isRec) opt.recommended = true
      out.push(opt)
    } else if (isRecord(entry)) {
      const rawLabel = asString(entry.label ?? entry.title ?? entry.text ?? entry.value)
      if (!rawLabel) continue
      const inlineRec = LEADING_REC_RE.test(rawLabel) || TRAILING_REC_RE.test(rawLabel)
      const cleaned =
        rawLabel.replace(LEADING_REC_RE, '').replace(TRAILING_REC_RE, '').trim() || rawLabel
      const detail = asString(entry.detail ?? entry.description ?? entry.hint)
      const isRec =
        Boolean(entry.recommended) ||
        inlineRec ||
        recIdx === idx ||
        (recLabel !== undefined && (rawLabel === recLabel || cleaned === recLabel))
      const opt: DecisionOption = { label: cleaned }
      if (detail) opt.detail = detail
      if (isRec) opt.recommended = true
      out.push(opt)
    }
  }
  return out
}

function parseSingleAskQuestion(
  q: unknown,
  parentMultiSelect: boolean
): PendingDecisionQuestion | null {
  if (typeof q === 'string') {
    const s = asString(q)
    return s ? { questionText: s, options: [], multiSelect: parentMultiSelect } : null
  }
  if (!isRecord(q)) return null
  const questionText = asString(q.prompt ?? q.question ?? q.title ?? q.text)
  if (!questionText) return null
  const questionId = asString(q.id ?? q.questionId)
  const options = parseDecisionOptions(q.options ?? q.choices, q.recommended)
  const multiSelect = Boolean(
    q.multiSelect ?? q.isMultiSelect ?? q.allowMultiple ?? q.multiple ?? parentMultiSelect
  )
  const parsed: PendingDecisionQuestion = { questionText, options }
  if (questionId) parsed.questionId = questionId
  if (multiSelect) parsed.multiSelect = true
  return parsed
}

function extractPromptsFromAskData(data: Record<string, unknown>): {
  isStructured: boolean
  prompts: string[]
  context: string
  questionId?: string
  options: DecisionOption[]
  multiSelect: boolean
  questions: PendingDecisionQuestion[]
} | null {
  const askObj = isRecord(data.ask) ? data.ask : undefined
  const asksArr = Array.isArray(data.asks) ? data.asks : undefined
  const asksObj = !asksArr && isRecord(data.asks) ? data.asks : undefined
  if (!askObj && !asksArr && !asksObj) return null

  const parentMulti = Boolean(
    askObj?.multiSelect ??
      askObj?.isMultiSelect ??
      askObj?.allowMultiple ??
      asksObj?.multiSelect ??
      asksObj?.isMultiSelect ??
      data.multiSelect
  )

  const parsedQuestions: PendingDecisionQuestion[] = []
  const pushQuestion = (q: unknown): void => {
    const parsed = parseSingleAskQuestion(q, parentMulti)
    if (parsed) parsedQuestions.push(parsed)
  }

  if (askObj) {
    if (Array.isArray(askObj.questions)) {
      for (const q of askObj.questions) pushQuestion(q)
    } else {
      pushQuestion(askObj)
    }
  } else if (asksArr) {
    for (const q of asksArr) pushQuestion(q)
  } else if (asksObj) {
    if (Array.isArray(asksObj.questions)) {
      for (const q of asksObj.questions) pushQuestion(q)
    } else {
      pushQuestion(asksObj)
    }
  }

  const prompts = parsedQuestions.map((q) => q.questionText)
  const rawText = asString(data.text) ?? ''
  const context =
    asString(askObj?.context) ??
    asString(asksObj?.context) ??
    asString(data.context) ??
    rawText

  if (prompts.length === 0) {
    const fallbackPrompt = extractFirstSentence(rawText || context)
    if (fallbackPrompt) {
      prompts.push(fallbackPrompt)
      const fallbackOptions = parseDecisionOptions(
        askObj?.options ?? asksObj?.options ?? data.options,
        askObj?.recommended ?? asksObj?.recommended ?? data.recommended
      )
      parsedQuestions.push({
        questionText: fallbackPrompt,
        options: fallbackOptions,
        ...(parentMulti ? { multiSelect: true } : {})
      })
    }
  }

  const firstQ = parsedQuestions[0]
  const questionId =
    firstQ?.questionId ??
    asString(askObj?.id ?? askObj?.questionId) ??
    asString(asksObj?.id ?? asksObj?.questionId) ??
    asString(data.questionId)
  const options =
    firstQ?.options && firstQ.options.length > 0
      ? firstQ.options
      : parseDecisionOptions(
          askObj?.options ?? asksObj?.options ?? data.options,
          askObj?.recommended ?? asksObj?.recommended ?? data.recommended
        )
  const multiSelect = Boolean(firstQ?.multiSelect ?? parentMulti)

  return {
    isStructured: true,
    prompts,
    context,
    questionId,
    options,
    multiSelect,
    questions: parsedQuestions
  }
}

export function extractItemQaPairs(
  items: readonly Pick<RawItem, 'uid' | 'status' | 'questionEvent'>[],
  itemEvents: readonly RawItemEvent[]
): RawItemQaPair[] {
  const itemMetaMap = new Map(items.map((it) => [it.uid, it]))
  const eventsByItem = new Map<string, RawItemEvent[]>()
  for (const ev of itemEvents) {
    const arr = eventsByItem.get(ev.itemUid) ?? []
    arr.push(ev)
    eventsByItem.set(ev.itemUid, arr)
  }

  interface AskCandidate {
    ev: RawItemEvent
    prompts: string[]
    context: string
    structured: boolean
    questionId?: string
    options?: DecisionOption[]
    multiSelect?: boolean
    questions?: PendingDecisionQuestion[]
    needsYouEventId?: number
    answerEventId?: string
    answerEventNum?: number
    answerTexts: string[]
    answeredAt?: number
  }

  interface ParsedEv {
    ev: RawItemEvent
    actorKind: string
    data: Record<string, unknown>
  }

  const results: RawItemQaPair[] = []

  for (const [itemUid, rawEvents] of eventsByItem.entries()) {
    const sorted = [...rawEvents].sort((a, b) => a.id - b.id)
    const itemMeta = itemMetaMap.get(itemUid)
    const parsed: ParsedEv[] = sorted.map((ev) => {
      const actor = safeJsonParse(ev.actor) ?? {}
      const data = safeJsonParse(ev.data) ?? {}
      return {
        ev,
        actorKind: typeof actor.kind === 'string' ? actor.kind : '',
        data
      }
    })

    const candidates: AskCandidate[] = []
    const candidateById = new Map<number, AskCandidate>()
    const ownerComments: { ev: RawItemEvent; data: Record<string, unknown>; text: string }[] = []
    const resumeTransitions: { ev: RawItemEvent; isAnswerCause: boolean }[] = []
    const needsYouStatusIds: number[] = []

    // 1. Collect structured Asks, owner comments, and needs_you status transitions
    for (let i = 0; i < parsed.length; i += 1) {
      const p = parsed[i]
      if (p.ev.kind === 'commented') {
        if (p.actorKind === 'owner') {
          const text = asString(p.data.text)
          if (text) {
            ownerComments.push({ ev: p.ev, data: p.data, text })
          }
          continue
        }
        const askInfo = extractPromptsFromAskData(p.data)
        if (askInfo && (askInfo.prompts.length > 0 || askInfo.context.length > 0)) {
          const cand: AskCandidate = {
            ev: p.ev,
            prompts: askInfo.prompts.length > 0 ? askInfo.prompts : ['等待确认决策'],
            context: askInfo.context,
            structured: true,
            questionId: askInfo.questionId,
            options: askInfo.options.length > 0 ? askInfo.options : undefined,
            multiSelect: askInfo.multiSelect || undefined,
            questions: askInfo.questions.length > 0 ? askInfo.questions : undefined,
            answerTexts: []
          }
          candidates.push(cand)
          candidateById.set(p.ev.id, cand)
        }
      } else if (p.ev.kind === 'status') {
        const to = asString(p.data.to)
        const from = asString(p.data.from)
        if (to === 'needs_you') {
          needsYouStatusIds.push(p.ev.id)
          // Check if a structured Ask already covers this needs_you episode
          let hasRecentStructured = false
          for (let j = i - 1; j >= 0; j -= 1) {
            const prev = parsed[j]
            if (prev.ev.kind === 'status') break
            if (prev.ev.kind === 'commented' && prev.actorKind === 'owner') break
            const existing = candidateById.get(prev.ev.id)
            if (existing) {
              existing.needsYouEventId = existing.needsYouEventId ?? p.ev.id
              hasRecentStructured = true
              break
            }
          }
          if (!hasRecentStructured) {
            // Pure text fallback: find nearest preceding non-owner comment in this episode
            for (let j = i - 1; j >= 0; j -= 1) {
              const prev = parsed[j]
              if (prev.ev.kind === 'status') break
              if (prev.ev.kind === 'commented' && prev.actorKind === 'owner') break
              if (prev.ev.kind === 'commented' && !candidateById.has(prev.ev.id)) {
                const txt = asString(prev.data.text)
                if (txt) {
                  const first = extractFirstSentence(txt)
                  const cand: AskCandidate = {
                    ev: prev.ev,
                    prompts: [first || txt],
                    context: txt,
                    structured: false,
                    needsYouEventId: p.ev.id,
                    answerTexts: []
                  }
                  candidates.push(cand)
                  candidateById.set(prev.ev.id, cand)
                  break
                }
              }
            }
          }
        } else if (from === 'needs_you' && to === 'working') {
          const cause = asString(p.data.cause)
          resumeTransitions.push({
            ev: p.ev,
            isAnswerCause: cause === 'answer' || p.actorKind === 'owner'
          })
        }
      }
    }

    // Also ensure item.questionEvent (if currently needs_you and pointing to a plain text comment) is captured
    if (
      itemMeta?.status === 'needs_you' &&
      itemMeta.questionEvent !== undefined &&
      !candidateById.has(itemMeta.questionEvent)
    ) {
      const qEv = parsed.find((p) => p.ev.id === itemMeta.questionEvent && p.ev.kind === 'commented')
      if (qEv) {
        const txt = asString(qEv.data.text)
        if (txt) {
          const cand: AskCandidate = {
            ev: qEv.ev,
            prompts: [extractFirstSentence(txt) || txt],
            context: txt,
            structured: false,
            answerTexts: []
          }
          candidates.push(cand)
          candidateById.set(qEv.ev.id, cand)
        }
      }
    }

    if (candidates.length === 0) continue
    candidates.sort((a, b) => a.ev.id - b.ev.id)

    const consumedOwnerIds = new Set<number>()

    // 2. Pass 1: Exact match via actor.kind === 'owner' && data.answers === 'e<id>' | '<id>'
    for (const oc of ownerComments) {
      const refId = parseEventIdRef(oc.data.answers)
      if (refId === undefined) continue
      const target = candidateById.get(refId)
      if (!target) continue
      consumedOwnerIds.add(oc.ev.id)
      target.answerTexts.push(oc.text)
      target.answerEventId = `e${oc.ev.id}`
      target.answerEventNum = oc.ev.id
      target.answeredAt =
        target.answeredAt !== undefined ? Math.max(target.answeredAt, oc.ev.createdAt) : oc.ev.createdAt
    }

    // 3. Pass 2: Fallback pairing via needs_you -> working transition window (or structured ask followed by owner reply)
    for (let idx = 0; idx < candidates.length; idx += 1) {
      const cand = candidates[idx]
      if (cand.answerTexts.length > 0) continue

      const isExplicitPending =
        itemMeta?.status === 'needs_you' &&
        (itemMeta.questionEvent !== undefined
          ? cand.ev.id === itemMeta.questionEvent
          : idx === candidates.length - 1)

      const nextAskId = idx + 1 < candidates.length ? candidates[idx + 1].ev.id : Infinity
      const nyId =
        cand.needsYouEventId ??
        needsYouStatusIds.find((id) => id >= cand.ev.id && id < nextAskId)

      const resume = resumeTransitions.find(
        (rt) => rt.ev.id > (nyId ?? cand.ev.id) && rt.ev.id < nextAskId
      )

      const availableOwnerInWindow = ownerComments.filter(
        (oc) => !consumedOwnerIds.has(oc.ev.id) && oc.ev.id > cand.ev.id && oc.ev.id < nextAskId
      )

      let matchedOwner: (typeof ownerComments)[number] | undefined
      if (resume && availableOwnerInWindow.length > 0) {
        // Prefer owner comment immediately preceding or at the needs_you -> working transition
        const preferred = availableOwnerInWindow
          .filter(
            (oc) =>
              (nyId === undefined || oc.ev.id > nyId || oc.ev.createdAt >= cand.ev.createdAt) &&
              (oc.ev.id <= resume.ev.id || Math.abs(oc.ev.createdAt - resume.ev.createdAt) <= 15_000)
          )
          .sort((a, b) => {
            const aBefore = a.ev.id <= resume.ev.id ? 0 : 1
            const bBefore = b.ev.id <= resume.ev.id ? 0 : 1
            if (aBefore !== bBefore) return aBefore - bBefore
            return Math.abs(a.ev.id - resume.ev.id) - Math.abs(b.ev.id - resume.ev.id)
          })[0]
        matchedOwner = preferred
      } else if (cand.structured && !isExplicitPending && availableOwnerInWindow.length > 0) {
        matchedOwner = availableOwnerInWindow[0]
      }

      if (matchedOwner) {
        consumedOwnerIds.add(matchedOwner.ev.id)
        cand.answerTexts.push(matchedOwner.text)
        cand.answerEventId = `e${matchedOwner.ev.id}`
        cand.answerEventNum = matchedOwner.ev.id
        cand.answeredAt = matchedOwner.ev.createdAt
      }
    }

    // 4. Emit answered pairs + active pending pair (only while item.status === 'needs_you')
    const activePendingId =
      itemMeta?.status === 'needs_you'
        ? (itemMeta.questionEvent ?? candidates[candidates.length - 1]?.ev.id)
        : undefined

    for (const cand of candidates) {
      if (cand.answerTexts.length > 0 && cand.answeredAt !== undefined) {
        const pair: RawItemQaPair = {
          itemUid,
          askEventId: `e${cand.ev.id}`,
          askEventNum: cand.ev.id,
          prompts: cand.prompts,
          context: cand.context,
          askedAt: cand.ev.createdAt,
          status: 'answered',
          answerEventId: cand.answerEventId,
          answerEventNum: cand.answerEventNum,
          answerText: cand.answerTexts.join('\n'),
          answeredAt: cand.answeredAt,
          responseDurationMs: Math.max(0, cand.answeredAt - cand.ev.createdAt)
        }
        if (cand.questionId) pair.questionId = cand.questionId
        if (cand.options && cand.options.length > 0) pair.options = cand.options
        if (cand.multiSelect) pair.multiSelect = true
        if (cand.questions && cand.questions.length > 0) pair.questions = cand.questions
        results.push(pair)
      } else if (itemMeta?.status === 'needs_you' && cand.ev.id === activePendingId) {
        const pair: RawItemQaPair = {
          itemUid,
          askEventId: `e${cand.ev.id}`,
          askEventNum: cand.ev.id,
          prompts: cand.prompts,
          context: cand.context,
          askedAt: cand.ev.createdAt,
          status: 'pending'
        }
        if (cand.questionId) pair.questionId = cand.questionId
        if (cand.options && cand.options.length > 0) pair.options = cand.options
        if (cand.multiSelect) pair.multiSelect = true
        if (cand.questions && cand.questions.length > 0) pair.questions = cand.questions
        results.push(pair)
      }
    }
  }

  return results
}

function normalizePath(p: string): string {
  return resolve(p).replace(/[/\\]+$/, '')
}

function scanBots(botsDir: string, workspaces: readonly WorkspaceHint[]): { bots: RawBot[]; ok: boolean; warning?: string } {
  if (!existsSync(botsDir)) {
    return { bots: [], ok: false, warning: `bots directory not found: ${botsDir}` }
  }

  const wsByPath = new Map<string, string>()
  for (const ws of workspaces) {
    if (ws.path && ws.id) {
      wsByPath.set(normalizePath(ws.path), ws.id)
    }
  }

  const bots: RawBot[] = []
  try {
    for (const entry of readdirSync(botsDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      const dirPath = join(botsDir, entry.name)
      const manifestPath = join(dirPath, 'bot.json')
      if (!existsSync(manifestPath)) continue
      try {
        const parsed = JSON.parse(readFileSync(manifestPath, 'utf8')) as Record<string, unknown>
        const id = asString(parsed.id)
        if (!id) continue
        const normDir = normalizePath(dirPath)
        bots.push({
          id,
          name: asString(parsed.name) ?? entry.name,
          agent: asString(parsed.agent) ?? 'antigravity',
          avatar: asString(parsed.avatar),
          dirPath: normDir,
          folderName: entry.name,
          workspaceId: wsByPath.get(normDir)
        })
      } catch {
        // skip invalid bot.json
      }
    }
    return { bots, ok: true }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    return { bots: [], ok: false, warning: `failed scanning bots dir: ${msg}` }
  }
}

function parseSubagentPayload(
  sessionId: string,
  subagentId: string,
  itemId: string,
  lifecycleState: string | undefined,
  payloadRaw: unknown
): RawSubagentRun {
  const payload = safeJsonParse(payloadRaw)
  let label = subagentId.slice(0, 12)
  let state = lifecycleState ?? 'completed'
  let tokens: number | undefined
  let startedAt: number | undefined
  let settledAt: number | undefined
  let lastMessage: string | undefined

  if (payload) {
    const body = payload.body as Record<string, unknown> | undefined
    const blocks = Array.isArray(body?.blocks) ? (body?.blocks as Record<string, unknown>[]) : []
    for (const b of blocks) {
      if (b.type === 'subagent') {
        label = asString(b.label) ?? label
        state = asString(b.state) ?? state
        tokens = asNumber(b.tokens)
        startedAt = parseTimestampMs(b.startedAt)
        settledAt = parseTimestampMs(b.settledAt)
        lastMessage = asString(b.lastMessage)
      } else if (b.type === 'text' && label === subagentId.slice(0, 12)) {
        const txt = asString(b.text)
        if (txt) {
          label = txt.replace(/^Ran subagent\s+/i, '').trim() || label
        }
      }
    }
    if (!startedAt) {
      startedAt = parseTimestampMs(payload.observedAt)
    }
  }

  return {
    sessionId,
    subagentId,
    itemId,
    label,
    state,
    tokens,
    startedAt,
    settledAt,
    lastMessage
  }
}

export async function collectLocalBotData(options?: {
  paths?: Partial<CollectorPaths>
  workspaces?: readonly WorkspaceHint[]
  workspaceListComplete?: boolean
  sqliteOptions?: SqliteReadOptions
  automations?: ReadonlyMap<string, RawAutomationMeta> | Record<string, RawAutomationMeta>
}): Promise<CollectedData> {
  const paths = resolveDefaultPaths(options?.paths)
  const workspaces = options?.workspaces ?? []
  const workspaceListComplete = Boolean(options?.workspaceListComplete) && workspaces.length > 0
  const sqliteOpts = options?.sqliteOptions ?? {}
  const warnings: string[] = []

  const liveWsById = new Map<string, WorkspaceHint>()
  const liveWsByPath = new Map<string, WorkspaceHint>()
  let hasLiveWorktreeEntry = false
  for (const ws of workspaces) {
    if (ws.id) liveWsById.set(ws.id, ws)
    if (ws.path) liveWsByPath.set(normalizePath(ws.path), ws)
    if (ws.kind === 'worktree') hasLiveWorktreeEntry = true
  }

  // 1. Scan bots
  const botScan = scanBots(paths.botsDir, workspaces)
  if (botScan.warning) warnings.push(botScan.warning)
  const bots = botScan.bots
  const botByDir = new Map<string, RawBot>()
  const botByName = new Map<string, RawBot>()
  for (const b of bots) {
    botByDir.set(b.dirPath, b)
    botByName.set(b.name, b)
    botByName.set(`bot:${b.name}`, b)
  }

  // Check optional newer `items.snoozed_until` column gracefully before querying so older Orca DBs never warn
  const itemColsRes = await querySqliteReadOnly(
    paths.botItemsDb,
    `PRAGMA table_info(items)`,
    sqliteOpts
  )
  const hasSnoozedUntilCol =
    itemColsRes.ok &&
    itemColsRes.rows.some((r) => asString(r.name)?.toLowerCase() === 'snoozed_until')
  const itemsSelectSql = hasSnoozedUntilCol
    ? `SELECT uid, number, owner_bot_id, chat_id, title, description, done_means, status, close_note,
              question_event, wait_event, snoozed_until, created_at, updated_at, closed_at, last_activity_at
       FROM items ORDER BY last_activity_at DESC`
    : `SELECT uid, number, owner_bot_id, chat_id, title, description, done_means, status, close_note,
              question_event, wait_event, created_at, updated_at, closed_at, last_activity_at
       FROM items ORDER BY last_activity_at DESC`

  // 2. Query all 4 SQLite databases read-only in parallel
  const [
    itemsRes,
    eventsRes,
    linksRes,
    asksRes,
    dispatchesRes,
    dispatchExtrasRes,
    taskDescRes,
    wtrRes,
    delegationsRes,
    messagesRes,
    runsRes,
    gatesRes,
    midMsgsRes,
    asksThreadsRes,
    escalationsRes,
    botReqsRes,
    repliedMsgsRes,
    remoteDispatchesRes,
    prWatchesRes,
    botWorkRes,
    sessionsRes,
    subagentsRes
  ] = await Promise.all([
    querySqliteReadOnly(paths.botItemsDb, itemsSelectSql, sqliteOpts),
    querySqliteReadOnly(
      paths.botItemsDb,
      `SELECT id, item_uid, kind, actor, data, created_at
       FROM item_events ORDER BY item_uid, id ASC`,
      sqliteOpts
    ),
    querySqliteReadOnly(
      paths.botItemsDb,
      `SELECT item_uid, kind, ref, added_event FROM item_links ORDER BY added_event ASC`,
      sqliteOpts
    ),
    querySqliteReadOnly(
      paths.botItemsDb,
      `SELECT item_uid, ask, at FROM item_waiting_asks`,
      sqliteOpts
    ),
    querySqliteReadOnly(
      paths.orchestrationDb,
      `SELECT dc.id AS dispatch_id,
              dc.run_id,
              dc.task_id,
              t.parent_id AS parent_task_id,
              COALESCE(t.display_name, t.task_title, dc.task_id) AS title,
              t.status AS task_status,
              dc.status AS dispatch_status,
              wd.state AS worker_state,
              wd.worktree_id AS wd_worktree_id,
              wd.agent_terminal_handle AS wd_terminal_handle,
              wd.start_options AS start_options,
              wd.last_error AS wd_last_error,
              wdf.state AS dock_state,
              wdf.model AS dock_model,
              wdf.reason AS dock_reason,
              wdf.changed_at AS dock_changed_at,
              dc.assignee_handle,
              dc.assignee_pane_key,
              dc.assignee_orca_session_id,
              dc.creator_orca_session_id,
              dc.creator_dispatch_id,
              dc.follow_up_of_dispatch_id,
              dc.retry_of_dispatch_id,
              dc.origin_ref,
              dc.progress_note,
              dc.last_failure,
              dc.termination_reason,
              dc.created_at,
              dc.dispatched_at,
              dc.completed_at
       FROM dispatch_contexts dc
       LEFT JOIN tasks t ON t.id = dc.task_id
       LEFT JOIN worker_dispatches wd ON wd.dispatch_id = dc.id
       LEFT JOIN worker_dock_facts wdf ON wdf.dispatch_id = dc.id
       ORDER BY dc.created_at DESC`,
      sqliteOpts
    ),
    querySqliteReadOnly(
      paths.orchestrationDb,
      `SELECT id, failure_count, host_scope FROM dispatch_contexts`,
      sqliteOpts
    ),
    querySqliteReadOnly(
      paths.orchestrationDb,
      `SELECT id, substr(spec, 1, 16000) AS description FROM tasks`,
      sqliteOpts
    ),
    querySqliteReadOnly(
      paths.orchestrationDb,
      `SELECT origin_dispatch_id, owner_dispatch_id, worktree_id, terminal_handle, pane_key, ownership_state, release_state
       FROM worker_terminal_resources`,
      sqliteOpts
    ),
    querySqliteReadOnly(
      paths.orchestrationDb,
      `SELECT source, target, last_at, message_id FROM worker_dock_delegations ORDER BY last_at DESC`,
      sqliteOpts
    ),
    querySqliteReadOnly(
      paths.orchestrationDb,
      `SELECT id, run_id, from_handle, to_handle, subject, substr(body, 1, 360) AS body_preview,
              type, payload, created_at
       FROM messages
       WHERE type IN ('handoff', 'question')
       ORDER BY created_at DESC`,
      sqliteOpts
    ),
    querySqliteReadOnly(
      paths.orchestrationDb,
      `SELECT id, coordinator_orca_session_id FROM runs WHERE coordinator_orca_session_id IS NOT NULL`,
      sqliteOpts
    ),
    querySqliteReadOnly(
      paths.orchestrationDb,
      `SELECT id, run_id, task_id, question, options, status, resolution, created_at, resolved_at
       FROM decision_gates
       ORDER BY created_at DESC`,
      sqliteOpts
    ),
    // P0-1: Mid-run messages addressed to a running dispatch (`to_handle = 'dispatch:<id>'`)
    querySqliteReadOnly(
      paths.orchestrationDb,
      `SELECT id, run_id, from_handle, to_handle, subject, substr(body, 1, 16000) AS body_preview,
              type, created_at, delivered_at
       FROM messages
       WHERE to_handle LIKE 'dispatch:%'
         AND (reply_to IS NULL OR reply_to = '')
         AND type NOT IN ('heartbeat', 'worker_done')
       ORDER BY created_at ASC`,
      sqliteOpts
    ),
    // P0-2: Worker internal asks to Bot (question_threads joined with messages)
    querySqliteReadOnly(
      paths.orchestrationDb,
      `SELECT qt.message_id, qt.run_id, qt.dispatch_id, qt.asker_handle, qt.status,
              qt.answer_message_id, substr(qt.answer_body, 1, 16000) AS answer_body,
              qt.created_at, qt.answered_at,
              m.subject AS q_subject, substr(m.body, 1, 16000) AS q_body
       FROM question_threads qt
       LEFT JOIN messages m ON m.id = qt.message_id
       ORDER BY qt.created_at ASC`,
      sqliteOpts
    ),
    // P0-3: Escalations linked via message_dispatch_provenance (or fallback from_handle + timestamp)
    querySqliteReadOnly(
      paths.orchestrationDb,
      `SELECT m.id, m.run_id, m.from_handle, m.subject, substr(m.body, 1, 16000) AS body_preview,
              m.created_at, mdp.dispatch_id AS prov_dispatch_id, mdp.task_id AS prov_task_id
       FROM messages m
       LEFT JOIN message_dispatch_provenance mdp ON mdp.message_id = m.id
       WHERE m.type = 'escalation'
       ORDER BY m.created_at ASC`,
      sqliteOpts
    ),
    // P1-5: Cross-Bot request reply status (bot_requests + bot_request_outcomes)
    querySqliteReadOnly(
      paths.orchestrationDb,
      `SELECT br.message_id, br.from_bot_id, br.to_bot_id, br.purpose, br.awaiting,
              bro.outcome, bro.recorded_at
       FROM bot_requests br
       LEFT JOIN bot_request_outcomes bro ON bro.message_id = br.message_id`,
      sqliteOpts
    ),
    // P1-5 fallback: messages that received explicit reply_to answers
    querySqliteReadOnly(
      paths.orchestrationDb,
      `SELECT DISTINCT reply_to FROM messages WHERE reply_to IS NOT NULL AND reply_to != ''`,
      sqliteOpts
    ),
    // P1-7: Remote dispatches across paired hosts
    querySqliteReadOnly(
      paths.orchestrationDb,
      `SELECT dispatch_id, environment_id, task_id, status, worker_state, agent, worktree_id
       FROM remote_dispatches`,
      sqliteOpts
    ),
    // P1-6: PR watches in bot-items.sqlite
    querySqliteReadOnly(
      paths.botItemsDb,
      `SELECT bot_id, pr_subject, item_uid, paused_reason, updated_at
       FROM bot_pr_watches`,
      sqliteOpts
    ),
    querySqliteReadOnly(
      paths.botWorkDb,
      `SELECT id, bot_id, source, external_id, task_id, dispatch_id, current, created_at, closed_at, close_reason
       FROM bot_work`,
      sqliteOpts
    ),
    querySqliteReadOnly(
      paths.agentSessionsDb,
      `SELECT session_id,
              json_extract(record_json, '$.launchDirectory') AS launch_dir,
              json_extract(record_json, '$.location.workspaceId') AS workspace_id,
              json_extract(record_json, '$.provider') AS provider,
              json_extract(record_json, '$.options.model') AS model,
              json_extract(record_json, '$.conversationName') AS conversation_name,
              json_extract(record_json, '$.providerConversationTitle.title') AS provider_title,
              json_extract(record_json, '$.createdAt') AS created_at,
              json_extract(record_json, '$.updatedAt') AS updated_at,
              json_extract(record_json, '$.lastTurn.state') AS last_turn_state,
              json_extract(record_json, '$.lastTurn.at') AS last_turn_at
       FROM agent_session_records`,
      sqliteOpts
    ),
    querySqliteReadOnly(
      paths.agentSessionsDb,
      `SELECT jn.session_id,
              jn.subagent_id,
              jn.item_id,
              ji.lifecycle_state,
              ji.turn_id,
              ji.turn_completed_at,
              substr(ji.payload_json, 1, 2000) AS payload_json,
              (SELECT substr(jp.payload_json, 1, 480)
               FROM journal_items jp
               WHERE jp.session_id = ji.session_id
                 AND jp.epoch = ji.epoch
                 AND jp.turn_id = ji.turn_id
                 AND jp.prompt = 1
                 AND jp.hidden = 0
               ORDER BY jp.sequence ASC
               LIMIT 1) AS turn_prompt_json
       FROM journal_item_subagent_names jn
       JOIN journal_items ji
         ON ji.session_id = jn.session_id
        AND ji.epoch = jn.epoch
        AND ji.item_id = jn.item_id
       WHERE jn.hidden = 0`,
      sqliteOpts
    )
  ])

  // Graceful fallbacks for optional/newer columns on older DB schemas
  let midMsgRows = midMsgsRes.rows
  if (!midMsgsRes.ok && midMsgsRes.warning?.includes('no such column')) {
    const fbMid = await querySqliteReadOnly(
      paths.orchestrationDb,
      `SELECT id, run_id, from_handle, to_handle, subject, substr(body, 1, 16000) AS body_preview,
              type, created_at
       FROM messages
       WHERE to_handle LIKE 'dispatch:%'
         AND type NOT IN ('heartbeat', 'worker_done')
       ORDER BY created_at ASC`,
      sqliteOpts
    )
    if (fbMid.ok) midMsgRows = fbMid.rows
  }

  let escalationRows = escalationsRes.rows
  if (!escalationsRes.ok && escalationsRes.warning?.includes('no such table')) {
    const fbEsc = await querySqliteReadOnly(
      paths.orchestrationDb,
      `SELECT id, run_id, from_handle, subject, substr(body, 1, 16000) AS body_preview, created_at
       FROM messages
       WHERE type = 'escalation'
       ORDER BY created_at ASC`,
      sqliteOpts
    )
    if (fbEsc.ok) escalationRows = fbEsc.rows
  }

  const dispatchExtrasById = new Map<string, { failureCount?: number; hostScope?: string }>()
  if (dispatchExtrasRes.ok) {
    for (const r of dispatchExtrasRes.rows) {
      const id = asString(r.id)
      if (!id) continue
      dispatchExtrasById.set(id, {
        failureCount: asNumber(r.failure_count),
        hostScope: asString(r.host_scope)
      })
    }
  }

  const taskDescById = new Map<string, string>()
  let taskDescRows = taskDescRes.rows
  if (!taskDescRes.ok && taskDescRes.warning?.includes('no such column')) {
    const fbDesc = await querySqliteReadOnly(
      paths.orchestrationDb,
      `SELECT id, substr(description, 1, 16000) AS description FROM tasks`,
      sqliteOpts
    )
    if (fbDesc.ok) taskDescRows = fbDesc.rows
  }
  for (const r of taskDescRows) {
    const id = asString(r.id)
    const desc = asString(r.description)
    if (id && desc) taskDescById.set(id, desc)
  }

  // Fallback for subagents if turn_id / prompt columns or journal_item_subagent_names don't exist in partial DB
  let subagentRows = subagentsRes.rows
  let subagentsOk = subagentsRes.ok
  if (!subagentsRes.ok) {
    const fbSimple = await querySqliteReadOnly(
      paths.agentSessionsDb,
      `SELECT jn.session_id,
              jn.subagent_id,
              jn.item_id,
              ji.lifecycle_state,
              substr(ji.payload_json, 1, 2000) AS payload_json
       FROM journal_item_subagent_names jn
       JOIN journal_items ji
         ON ji.session_id = jn.session_id
        AND ji.epoch = jn.epoch
        AND ji.item_id = jn.item_id
       WHERE jn.hidden = 0`,
      sqliteOpts
    )
    if (fbSimple.ok) {
      subagentRows = fbSimple.rows
      subagentsOk = true
    } else if (fbSimple.warning?.includes('no such table')) {
      const fb = await querySqliteReadOnly(
        paths.agentSessionsDb,
        `SELECT session_id, item_id, lifecycle_state, substr(payload_json, 1, 2000) AS payload_json
         FROM journal_items
         WHERE subagent_row = 1 AND hidden = 0
         LIMIT 200`,
        sqliteOpts
      )
      if (fb.ok) {
        subagentRows = fb.rows
        subagentsOk = true
      }
    }
  }

  for (const res of [itemsRes, dispatchesRes, botWorkRes, sessionsRes]) {
    if (!res.ok && res.warning) warnings.push(res.warning)
  }

  const itemEvents: RawItemEvent[] = eventsRes.rows
    .map((r) => {
      const id = asNumber(r.id)
      const itemUid = asString(r.item_uid)
      const kind = asString(r.kind)
      if (id === undefined || !itemUid || !kind) return null
      return {
        id,
        itemUid,
        kind,
        actor: asString(r.actor) ?? '{}',
        data: asString(r.data) ?? '{}',
        createdAt: parseTimestampMs(r.created_at) ?? 0
      }
    })
    .filter((x): x is RawItemEvent => x !== null)

  // Track latest owner `snoozed` event timestamp per item
  const latestSnoozedAtByItem = new Map<string, number>()
  for (const ev of itemEvents) {
    if (ev.kind === 'snoozed' && ev.createdAt > 0) {
      const prev = latestSnoozedAtByItem.get(ev.itemUid) ?? 0
      if (ev.createdAt >= prev) {
        latestSnoozedAtByItem.set(ev.itemUid, ev.createdAt)
      }
    }
  }

  // Parse items
  const items: RawItem[] = itemsRes.rows
    .map((r) => {
      const uid = asString(r.uid)
      const ownerBotId = asString(r.owner_bot_id)
      const number = asNumber(r.number)
      if (!uid || !ownerBotId || number === undefined) return null
      const status = (asString(r.status) ?? 'planned') as RawItem['status']
      const createdAt = parseTimestampMs(r.created_at) ?? Date.now()
      const updatedAt = parseTimestampMs(r.updated_at) ?? createdAt
      const snoozedUntil = hasSnoozedUntilCol ? parseTimestampMs(r.snoozed_until) : undefined
      const snoozedAt = snoozedUntil !== undefined ? latestSnoozedAtByItem.get(uid) : undefined
      return {
        uid,
        number,
        ownerBotId,
        chatId: asString(r.chat_id) ?? '',
        title: asString(r.title) ?? `#${number}`,
        description: asString(r.description),
        doneMeans: asString(r.done_means),
        status,
        closeNote: asString(r.close_note),
        questionEvent: asNumber(r.question_event),
        waitEvent: asNumber(r.wait_event),
        ...(snoozedUntil !== undefined ? { snoozedUntil } : {}),
        ...(snoozedAt !== undefined ? { snoozedAt } : {}),
        createdAt,
        updatedAt,
        closedAt: parseTimestampMs(r.closed_at),
        lastActivityAt: parseTimestampMs(r.last_activity_at) ?? updatedAt
      } satisfies RawItem
    })
    .filter((x): x is RawItem => x !== null)

  const itemQaPairs = extractItemQaPairs(items, itemEvents)

  const itemLinks: RawItemLink[] = linksRes.rows
    .map((r) => {
      const itemUid = asString(r.item_uid)
      const kind = asString(r.kind) as RawItemLink['kind'] | undefined
      const ref = asString(r.ref)
      if (!itemUid || !kind || !ref) return null
      return {
        itemUid,
        kind,
        ref,
        addedEvent: asNumber(r.added_event) ?? 0
      }
    })
    .filter((x): x is RawItemLink => x !== null)

  const waitingAsks: RawWaitingAsk[] = asksRes.rows
    .map((r) => {
      const itemUid = asString(r.item_uid)
      if (!itemUid) return null
      return {
        itemUid,
        ask: asNumber(r.ask) ?? 0,
        at: asNumber(r.at) ?? 0
      }
    })
    .filter((x): x is RawWaitingAsk => x !== null)

  // Map worker_terminal_resources by dispatch_id (prefer owner_dispatch_id, also origin_dispatch_id)
  const wtrByDispatch = new Map<
    string,
    { worktreeId?: string; terminalHandle?: string; paneKey?: string; active: boolean }
  >()
  for (const r of wtrRes.rows) {
    const ownerId = asString(r.owner_dispatch_id)
    const originId = asString(r.origin_dispatch_id)
    const entry = {
      worktreeId: asString(r.worktree_id),
      terminalHandle: asString(r.terminal_handle),
      paneKey: asString(r.pane_key),
      active: asString(r.release_state) !== 'released' && asString(r.ownership_state) !== 'released'
    }
    if (ownerId) wtrByDispatch.set(ownerId, entry)
    if (originId && !wtrByDispatch.has(originId)) wtrByDispatch.set(originId, entry)
  }

  // Parse dispatches
  const dispatches: RawDispatch[] = dispatchesRes.rows
    .map((r) => {
      const dispatchId = asString(r.dispatch_id)
      const taskId = asString(r.task_id)
      if (!dispatchId || !taskId) return null
      const startOpts = safeJsonParse(r.start_options)
      const launch = startOpts?.launch as Record<string, unknown> | undefined
      const effective = launch?.effective as Record<string, unknown> | undefined
      const requested = launch?.requested as Record<string, unknown> | undefined
      const model =
        asString(r.dock_model) ??
        asString(effective?.model) ??
        asString(requested?.model)
      const agent =
        asString(effective?.agent) ??
        asString(startOpts?.agent) ??
        asString(requested?.agent)
      const wtr = wtrByDispatch.get(dispatchId)
      const rawWorktreeId = normalizeWorkspaceIdCandidate(
        wtr?.worktreeId ??
          asString(r.wd_worktree_id) ??
          asString(startOpts?.resolvedWorktreeId)
      )
      let worktreeId = rawWorktreeId
      let worktreeMissing = false
      if (rawWorktreeId) {
        const directWs = liveWsById.get(rawWorktreeId)
        if (directWs) {
          worktreeId = directWs.id
        } else {
          const pathCandidate = extractWorkspacePathFromId(rawWorktreeId)
          const byPathWs = pathCandidate ? liveWsByPath.get(normalizePath(pathCandidate)) : undefined
          if (byPathWs) {
            worktreeId = byPathWs.id
          } else if (
            workspaceListComplete &&
            hasLiveWorktreeEntry &&
            isLikelyGitWorktreeId(rawWorktreeId)
          ) {
            worktreeMissing = true
          }
        }
      }
      const terminalHandle =
        (wtr?.active ? wtr.terminalHandle : undefined) ??
        asString(r.wd_terminal_handle) ??
        asString(r.assignee_handle)

      const createdAt = parseTimestampMs(r.created_at) ?? Date.now()
      return {
        dispatchId,
        runId: asString(r.run_id) ?? '',
        taskId,
        parentTaskId: asString(r.parent_task_id),
        title: asString(r.title) ?? taskId,
        taskDescription: taskDescById.get(taskId),
        taskStatus: asString(r.task_status) ?? 'pending',
        dispatchStatus: asString(r.dispatch_status) ?? 'pending',
        workerState: asString(r.worker_state),
        dockState: asString(r.dock_state),
        model,
        agent,
        reason: asString(r.dock_reason) ?? asString(r.wd_last_error) ?? asString(r.last_failure) ?? asString(r.termination_reason),
        progressNote: asString(r.progress_note),
        worktreeId,
        ...(worktreeMissing ? { worktreeMissing: true } : {}),
        terminalHandle,
        assigneeHandle: asString(r.assignee_handle),
        paneKey: wtr?.paneKey ?? asString(r.assignee_pane_key),
        originRef: asString(r.origin_ref),
        creatorDispatchId: asString(r.creator_dispatch_id),
        followUpOfDispatchId: asString(r.follow_up_of_dispatch_id),
        retryOfDispatchId: asString(r.retry_of_dispatch_id),
        creatorOrcaSessionId: asString(r.creator_orca_session_id),
        assigneeOrcaSessionId: asString(r.assignee_orca_session_id),
        failureCount: dispatchExtrasById.get(dispatchId)?.failureCount,
        lastFailure: asString(r.last_failure),
        terminationReason: asString(r.termination_reason),
        hostScope: dispatchExtrasById.get(dispatchId)?.hostScope,
        createdAt,
        dispatchedAt: parseTimestampMs(r.dispatched_at),
        completedAt: parseTimestampMs(r.completed_at),
        changedAt: parseTimestampMs(r.dock_changed_at)
      } satisfies RawDispatch
    })
    .filter((x): x is RawDispatch => x !== null)

  // Parse orchestration decision gates (pending, resolved, timeout — optional table)
  const decisionGates: RawDecisionGate[] = gatesRes.rows
    .map((r) => {
      const id = asString(r.id)
      const taskId = asString(r.task_id)
      const question = asString(r.question)
      if (!id || !taskId || !question) return null
      let parsedOptions: DecisionOption[] = []
      if (typeof r.options === 'string' && r.options.trim()) {
        try {
          parsedOptions = parseDecisionOptions(JSON.parse(r.options))
        } catch {
          parsedOptions = []
        }
      }
      const status = (asString(r.status) ?? 'pending') as RawDecisionGate['status']
      const resolution = asString(r.resolution)
      const resolvedAt = parseTimestampMs(r.resolved_at)
      return {
        id,
        runId: asString(r.run_id) ?? '',
        taskId,
        question,
        options: parsedOptions,
        status,
        ...(resolution ? { resolution } : {}),
        createdAt: parseTimestampMs(r.created_at) ?? 0,
        ...(resolvedAt !== undefined ? { resolvedAt } : {})
      } satisfies RawDecisionGate
    })
    .filter((x): x is RawDecisionGate => x !== null)

  // Parse P0-1 mid-run messages addressed to dispatch:<id>
  const midRunMessages: RawMidRunMessage[] = midMsgRows
    .map((r) => {
      const id = asString(r.id)
      const toHandle = asString(r.to_handle)
      if (!id || !toHandle || !toHandle.startsWith('dispatch:')) return null
      const dispatchId = toHandle.slice('dispatch:'.length).trim()
      if (!dispatchId) return null
      const deliveredAt = parseTimestampMs(r.delivered_at)
      return {
        id,
        runId: asString(r.run_id) ?? '',
        dispatchId,
        fromHandle: asString(r.from_handle) ?? 'coordinator',
        toHandle,
        subject: asString(r.subject) ?? '追加指令',
        bodyPreview: asString(r.body_preview) ?? '',
        type: asString(r.type) ?? 'status',
        createdAt: parseTimestampMs(r.created_at) ?? 0,
        ...(deliveredAt !== undefined ? { deliveredAt } : {}),
        delivered: deliveredAt !== undefined
      } satisfies RawMidRunMessage
    })
    .filter((x): x is RawMidRunMessage => x !== null)

  // Parse P0-2 Worker internal asks (question_threads)
  const workerAsks: RawWorkerAsk[] = asksThreadsRes.rows
    .map((r) => {
      const messageId = asString(r.message_id)
      const dispatchId = asString(r.dispatch_id)
      if (!messageId || !dispatchId) return null
      const rawStatus = asString(r.status) ?? 'pending'
      const status: RawWorkerAsk['status'] =
        rawStatus === 'answered' ? 'answered' : rawStatus === 'closed' ? 'closed' : 'pending'
      const answerMessageId = asString(r.answer_message_id)
      const answerText = asString(r.answer_body)
      const answeredAt = parseTimestampMs(r.answered_at)
      const qSubject = asString(r.q_subject) ?? 'Worker 请示'
      const qBody = asString(r.q_body) ?? qSubject
      return {
        messageId,
        runId: asString(r.run_id) ?? '',
        dispatchId,
        askerHandle: asString(r.asker_handle) ?? '',
        questionSubject: qSubject,
        questionText: qBody,
        ...(answerMessageId ? { answerMessageId } : {}),
        ...(answerText ? { answerText } : {}),
        status,
        createdAt: parseTimestampMs(r.created_at) ?? 0,
        ...(answeredAt !== undefined ? { answeredAt } : {})
      } satisfies RawWorkerAsk
    })
    .filter((x): x is RawWorkerAsk => x !== null)

  // Parse P0-3 Escalations
  const escalations: RawEscalation[] = escalationRows
    .map((r) => {
      const id = asString(r.id)
      if (!id) return null
      const dispatchId = asString(r.prov_dispatch_id)
      const taskId = asString(r.prov_task_id)
      return {
        id,
        runId: asString(r.run_id) ?? '',
        ...(dispatchId ? { dispatchId } : {}),
        ...(taskId ? { taskId } : {}),
        fromHandle: asString(r.from_handle) ?? '',
        subject: asString(r.subject) ?? '异常中断',
        bodyPreview: asString(r.body_preview) ?? '',
        createdAt: parseTimestampMs(r.created_at) ?? 0
      } satisfies RawEscalation
    })
    .filter((x): x is RawEscalation => x !== null)

  // Parse P1-5 Bot request outcomes & explicit reply_to message IDs
  const botRequestOutcomes: RawBotRequestOutcome[] = botReqsRes.rows
    .map((r) => {
      const messageId = asString(r.message_id)
      if (!messageId) return null
      const outcomeRaw = asString(r.outcome)
      const outcome =
        outcomeRaw === 'answered' ||
        outcomeRaw === 'posted' ||
        outcomeRaw === 'unanswered' ||
        outcomeRaw === 'dropped'
          ? outcomeRaw
          : undefined
      const recordedAt = parseTimestampMs(r.recorded_at)
      return {
        messageId,
        fromBotId: asString(r.from_bot_id),
        toBotId: asString(r.to_bot_id),
        purpose: asString(r.purpose),
        awaiting: asNumber(r.awaiting) === 1,
        ...(outcome ? { outcome } : {}),
        ...(recordedAt !== undefined ? { recordedAt } : {})
      } satisfies RawBotRequestOutcome
    })
    .filter((x): x is RawBotRequestOutcome => x !== null)

  const repliedMessageIds: string[] = repliedMsgsRes.rows
    .map((r) => asString(r.reply_to))
    .filter((x): x is string => Boolean(x))

  // Parse P1-7 Remote dispatches
  const remoteDispatches: RawRemoteDispatch[] = remoteDispatchesRes.rows
    .map((r) => {
      const dispatchId = asString(r.dispatch_id)
      const environmentId = asString(r.environment_id)
      if (!dispatchId || !environmentId) return null
      return {
        dispatchId,
        environmentId,
        taskId: asString(r.task_id) ?? '',
        status: asString(r.status) ?? 'pending',
        workerState: asString(r.worker_state),
        agent: asString(r.agent),
        worktreeId: asString(r.worktree_id)
      } satisfies RawRemoteDispatch
    })
    .filter((x): x is RawRemoteDispatch => x !== null)

  // Parse P1-6 PR watches
  const prWatches: RawPrWatch[] = prWatchesRes.rows
    .map((r) => {
      const botId = asString(r.bot_id)
      const prSubject = asString(r.pr_subject)
      const itemUid = asString(r.item_uid)
      if (!botId || !prSubject || !itemUid) return null
      return {
        botId,
        prSubject,
        itemUid,
        pausedReason: asString(r.paused_reason),
        updatedAt: parseTimestampMs(r.updated_at) ?? 0
      } satisfies RawPrWatch
    })
    .filter((x): x is RawPrWatch => x !== null)

  // Parse bot_work
  const botWorks: RawBotWork[] = botWorkRes.rows
    .map((r) => {
      const id = asString(r.id)
      const botId = asString(r.bot_id)
      const dispatchId = asString(r.dispatch_id)
      if (!id || !botId || !dispatchId) return null
      return {
        id,
        botId,
        source: asString(r.source) ?? 'chat',
        externalId: asString(r.external_id) ?? '',
        taskId: asString(r.task_id) ?? '',
        dispatchId,
        current: asNumber(r.current) === 1,
        createdAt: parseTimestampMs(r.created_at) ?? Date.now(),
        closedAt: parseTimestampMs(r.closed_at),
        closeReason: asString(r.close_reason)
      } satisfies RawBotWork
    })
    .filter((x): x is RawBotWork => x !== null)

  // Parse delegations & cross-bot messages
  const delegations: RawDelegation[] = delegationsRes.rows
    .map((r) => {
      const source = asString(r.source)
      const target = asString(r.target)
      const messageId = asString(r.message_id)
      if (!source || !target || !messageId) return null
      return {
        source,
        target,
        lastAt: parseTimestampMs(r.last_at) ?? 0,
        messageId
      }
    })
    .filter((x): x is RawDelegation => x !== null)

  const runToSession = new Map<string, string>()
  for (const r of runsRes.rows) {
    const id = asString(r.id)
    const sid = asString(r.coordinator_orca_session_id)
    if (id && sid) runToSession.set(id, sid)
  }

  const crossMessages: RawCrossMessage[] = messagesRes.rows
    .map((r) => {
      const id = asString(r.id)
      const fromHandle = asString(r.from_handle)
      const toHandle = asString(r.to_handle)
      const type = asString(r.type)
      if (!id || !fromHandle || !toHandle || (type !== 'handoff' && type !== 'question')) {
        return null
      }
      const payload = safeJsonParse(r.payload)
      const botReq = payload?.botRequest as Record<string, unknown> | undefined
      return {
        id,
        runId: asString(r.run_id) ?? '',
        fromSessionId: extractSessionFromHandle(fromHandle, runToSession),
        toSessionId: extractSessionFromHandle(toHandle, runToSession),
        fromHandle,
        toHandle,
        fromBotNameHint: asString(botReq?.from),
        subject: asString(r.subject) ?? (type === 'handoff' ? '任务转交' : '跨 Bot 问询'),
        bodyPreview: asString(r.body_preview) ?? '',
        type,
        createdAt: parseTimestampMs(r.created_at) ?? 0
      } satisfies RawCrossMessage
    })
    .filter((x): x is RawCrossMessage => x !== null)

  // Parse sessions & attach bot home workspaceId fallback
  const sessions: RawSessionMeta[] = sessionsRes.rows
    .map((r) => {
      const sessionId = asString(r.session_id)
      if (!sessionId) return null
      return {
        sessionId,
        launchDirectory: asString(r.launch_dir),
        workspaceId: asString(r.workspace_id),
        provider: asString(r.provider),
        model: asString(r.model),
        title: asString(r.provider_title) ?? asString(r.conversation_name),
        conversationName: asString(r.conversation_name),
        createdAt: parseTimestampMs(r.created_at),
        updatedAt: parseTimestampMs(r.updated_at),
        lastTurnState: asString(r.last_turn_state),
        lastTurnAt: parseTimestampMs(r.last_turn_at)
      } satisfies RawSessionMeta
    })
    .filter((x): x is RawSessionMeta => x !== null)

  // Parse subagent runs (carrying turn_id, turn_completed_at & turn prompt preview for exact P0-4 attribution)
  const subagents: RawSubagentRun[] = subagentRows
    .map((r) => {
      const sessionId = asString(r.session_id)
      const itemId = asString(r.item_id)
      if (!sessionId || !itemId) return null
      const subagentId =
        asString(r.subagent_id) ?? itemId.replace(/^orca:subagent%3A/i, '')
      const parsed = parseSubagentPayload(
        sessionId,
        subagentId,
        itemId,
        asString(r.lifecycle_state),
        r.payload_json
      )
      const turnId = asString(r.turn_id)
      if (turnId) parsed.turnId = turnId
      const turnCompletedAt = parseTimestampMs(r.turn_completed_at)
      if (parsed.settledAt === undefined && turnCompletedAt !== undefined) {
        parsed.settledAt = turnCompletedAt
      }
      const turnPromptObj = safeJsonParse(r.turn_prompt_json)
      if (turnPromptObj) {
        const body = turnPromptObj.body as Record<string, unknown> | undefined
        const text =
          asString(body?.text) ??
          (Array.isArray(body?.blocks)
            ? (body.blocks as Record<string, unknown>[])
                .map((b) => asString(b.text))
                .filter(Boolean)
                .join(' ')
            : undefined)
        if (text) parsed.turnPromptPreview = text.slice(0, 320)
      }
      return parsed
    })
    .filter((x): x is RawSubagentRun => x !== null)

  // Build sessionId -> botId correlation map from all reliable signals
  const sessionToBotId: Record<string, string> = {}

  for (const s of sessions) {
    if (s.launchDirectory) {
      const norm = normalizePath(s.launchDirectory)
      const bot = botByDir.get(norm)
      if (bot) {
        sessionToBotId[s.sessionId] = bot.id
        if (!bot.workspaceId && s.workspaceId) {
          bot.workspaceId = s.workspaceId
        }
      }
    }
  }

  for (const item of items) {
    if (item.chatId && item.ownerBotId) {
      sessionToBotId[item.chatId] = item.ownerBotId
    }
  }

  for (const bw of botWorks) {
    if (bw.source === 'chat' && bw.externalId && bw.botId) {
      sessionToBotId[bw.externalId] = bw.botId
    }
  }

  for (const msg of crossMessages) {
    if (msg.fromSessionId && !sessionToBotId[msg.fromSessionId] && msg.fromBotNameHint) {
      const cleanName = msg.fromBotNameHint.replace(/^bot:/, '').trim()
      const matched = botByName.get(msg.fromBotNameHint) ?? botByName.get(cleanName)
      if (matched) {
        sessionToBotId[msg.fromSessionId] = matched.id
      }
    }
  }

  // Synthesize placeholder bot entries if items reference a botId whose folder was deleted
  const knownBotIds = new Set(bots.map((b) => b.id))
  for (const item of items) {
    if (!knownBotIds.has(item.ownerBotId)) {
      knownBotIds.add(item.ownerBotId)
      bots.push({
        id: item.ownerBotId,
        name: `Bot ${item.ownerBotId.slice(0, 6)}`,
        agent: 'antigravity',
        dirPath: '',
        folderName: item.ownerBotId.slice(0, 8)
      })
    }
  }

  let automationsRecord: Record<string, RawAutomationMeta> | undefined
  if (options?.automations) {
    automationsRecord = {}
    if (options.automations instanceof Map) {
      for (const [k, v] of options.automations.entries()) {
        automationsRecord[k] = v
      }
    } else {
      for (const [k, v] of Object.entries(options.automations)) {
        automationsRecord[k] = v
      }
    }
  }

  return {
    bots,
    items,
    itemEvents,
    itemQaPairs,
    itemLinks,
    waitingAsks,
    dispatches,
    botWorks,
    delegations,
    crossMessages,
    sessions,
    subagents,
    decisionGates,
    midRunMessages,
    workerAsks,
    escalations,
    botRequestOutcomes,
    repliedMessageIds,
    prWatches,
    remoteDispatches,
    ...(automationsRecord ? { automations: automationsRecord } : {}),
    sessionToBotId,
    sourceStatus: {
      botsOk: botScan.ok,
      itemsOk: itemsRes.ok,
      orchestrationOk: dispatchesRes.ok,
      botWorkOk: botWorkRes.ok,
      sessionsOk: sessionsRes.ok && subagentsOk,
      warnings
    }
  }
}
