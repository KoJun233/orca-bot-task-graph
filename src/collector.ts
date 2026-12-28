import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import type { SourceStatus } from './protocol.ts'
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

export interface RawDispatch {
  dispatchId: string
  runId: string
  taskId: string
  parentTaskId?: string
  title: string
  taskStatus: string
  dispatchStatus: string
  workerState?: string
  dockState?: string
  model?: string
  agent?: string
  reason?: string
  progressNote?: string
  worktreeId?: string
  terminalHandle?: string
  paneKey?: string
  originRef?: string
  creatorDispatchId?: string
  followUpOfDispatchId?: string
  retryOfDispatchId?: string
  creatorOrcaSessionId?: string
  assigneeOrcaSessionId?: string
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
}

export interface CollectedData {
  bots: RawBot[]
  items: RawItem[]
  itemEvents: RawItemEvent[]
  itemLinks: RawItemLink[]
  waitingAsks: RawWaitingAsk[]
  dispatches: RawDispatch[]
  botWorks: RawBotWork[]
  delegations: RawDelegation[]
  crossMessages: RawCrossMessage[]
  sessions: RawSessionMeta[]
  subagents: RawSubagentRun[]
  sessionToBotId: Record<string, string>
  sourceStatus: SourceStatus
}

export function resolveDefaultPaths(overrides?: Partial<CollectorPaths>): CollectorPaths {
  const home = homedir()
  const envBots = process.env.ORCA_BOT_GRAPH_BOTS_DIR
  const envData = process.env.ORCA_BOT_GRAPH_DATA_DIR
  const dataDir = envData || join(home, 'Library', 'Application Support', 'orca')

  return {
    botsDir: overrides?.botsDir ?? envBots ?? join(home, '.orca', 'bots'),
    botItemsDb: overrides?.botItemsDb ?? join(dataDir, 'bot-items.sqlite'),
    orchestrationDb: overrides?.orchestrationDb ?? join(dataDir, 'orchestration.db'),
    botWorkDb: overrides?.botWorkDb ?? join(dataDir, 'bot-work.sqlite'),
    agentSessionsDb: overrides?.agentSessionsDb ?? join(dataDir, 'agent-session-domain.db')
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

function normalizePath(p: string): string {
  return resolve(p).replace(/\/+$/, '')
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
  sqliteOptions?: SqliteReadOptions
}): Promise<CollectedData> {
  const paths = resolveDefaultPaths(options?.paths)
  const workspaces = options?.workspaces ?? []
  const sqliteOpts = options?.sqliteOptions ?? {}
  const warnings: string[] = []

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

  // 2. Query all 4 SQLite databases read-only in parallel
  const [
    itemsRes,
    eventsRes,
    linksRes,
    asksRes,
    dispatchesRes,
    wtrRes,
    delegationsRes,
    messagesRes,
    runsRes,
    botWorkRes,
    sessionsRes,
    subagentsRes
  ] = await Promise.all([
    querySqliteReadOnly(
      paths.botItemsDb,
      `SELECT uid, number, owner_bot_id, chat_id, title, description, done_means, status, close_note,
              question_event, wait_event, created_at, updated_at, closed_at, last_activity_at
       FROM items ORDER BY last_activity_at DESC`,
      sqliteOpts
    ),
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
              substr(ji.payload_json, 1, 2000) AS payload_json
       FROM journal_item_subagent_names jn
       JOIN journal_items ji
         ON ji.session_id = jn.session_id
        AND ji.epoch = jn.epoch
        AND ji.item_id = jn.item_id
       WHERE jn.hidden = 0`,
      sqliteOpts
    )
  ])

  // Fallback for subagents if journal_item_subagent_names doesn't exist in a test/partial DB
  let subagentRows = subagentsRes.rows
  let subagentsOk = subagentsRes.ok
  if (!subagentsRes.ok && subagentsRes.warning?.includes('no such table')) {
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

  for (const res of [itemsRes, dispatchesRes, botWorkRes, sessionsRes]) {
    if (!res.ok && res.warning) warnings.push(res.warning)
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
        createdAt,
        updatedAt,
        closedAt: parseTimestampMs(r.closed_at),
        lastActivityAt: parseTimestampMs(r.last_activity_at) ?? updatedAt
      } satisfies RawItem
    })
    .filter((x): x is RawItem => x !== null)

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
      const worktreeId =
        wtr?.worktreeId ??
        asString(r.wd_worktree_id) ??
        asString(startOpts?.resolvedWorktreeId)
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
        taskStatus: asString(r.task_status) ?? 'pending',
        dispatchStatus: asString(r.dispatch_status) ?? 'pending',
        workerState: asString(r.worker_state),
        dockState: asString(r.dock_state),
        model,
        agent,
        reason: asString(r.dock_reason) ?? asString(r.wd_last_error) ?? asString(r.last_failure) ?? asString(r.termination_reason),
        progressNote: asString(r.progress_note),
        worktreeId,
        terminalHandle,
        paneKey: wtr?.paneKey ?? asString(r.assignee_pane_key),
        originRef: asString(r.origin_ref),
        creatorDispatchId: asString(r.creator_dispatch_id),
        followUpOfDispatchId: asString(r.follow_up_of_dispatch_id),
        retryOfDispatchId: asString(r.retry_of_dispatch_id),
        creatorOrcaSessionId: asString(r.creator_orca_session_id),
        assigneeOrcaSessionId: asString(r.assignee_orca_session_id),
        createdAt,
        dispatchedAt: parseTimestampMs(r.dispatched_at),
        completedAt: parseTimestampMs(r.completed_at),
        changedAt: parseTimestampMs(r.dock_changed_at)
      } satisfies RawDispatch
    })
    .filter((x): x is RawDispatch => x !== null)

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

  // Parse subagent runs
  const subagents: RawSubagentRun[] = subagentRows
    .map((r) => {
      const sessionId = asString(r.session_id)
      const itemId = asString(r.item_id)
      if (!sessionId || !itemId) return null
      const subagentId =
        asString(r.subagent_id) ?? itemId.replace(/^orca:subagent%3A/i, '')
      return parseSubagentPayload(
        sessionId,
        subagentId,
        itemId,
        asString(r.lifecycle_state),
        r.payload_json
      )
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

  return {
    bots,
    items,
    itemEvents,
    itemLinks,
    waitingAsks,
    dispatches,
    botWorks,
    delegations,
    crossMessages,
    sessions,
    subagents,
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
