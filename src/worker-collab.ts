import type {
  WorkerCollabMode,
  WorkerRole,
  WorkerSessionSummary,
  WorkerStepTransition
} from './protocol.ts'

export interface WorkerDispatchLike {
  dispatchId: string
  taskId: string
  title: string
  reason?: string
  progressNote?: string
  worktreeId?: string
  assigneeOrcaSessionId?: string
  assigneeHandle?: string
  followUpOfDispatchId?: string
  retryOfDispatchId?: string
  creatorDispatchId?: string
  parentTaskId?: string
  createdAt: number
  dispatchedAt?: number
  completedAt?: number
  changedAt?: number
  taskStatus?: string
  dispatchStatus?: string
  workerState?: string
  dockState?: string
}

export interface DispatchWorkerClassification {
  sessionKey: string
  shortSessionId: string
  workerIndex: number
  workerRole: WorkerRole
  collabMode: WorkerCollabMode
  groupKey: string
  groupLabel?: string
  isNewWorker: boolean
  isSessionSwitch: boolean
  stepTransition: WorkerStepTransition
}

export interface TaskWorkerClassificationResult {
  mode: WorkerCollabMode
  sessions: WorkerSessionSummary[]
  byDispatchId: Map<string, DispatchWorkerClassification>
  topLevelDispatchIds: Set<string>
  subWorkerDispatchIds: Set<string>
}

export const SERIAL_CLOCK_TOLERANCE_MS = 5_000

const REVIEW_SIGNAL_RE =
  /(?:代码审查|独立审查|安全审计|并发审计|硬审|复审|验收评审|评审|审阅|审查|审计|code\s*review|security\s*audit|peer\s*review|pr\s*review|mr\s*review|re-?review|\breview(?:er|ing)?\b|\baudit(?:or|ing)?\b)/i

const REVIEW_LEAD_RE =
  /^\s*(?:(?:首轮|二轮|三轮|再次|最终|独立|全量|并发|安全|代码|接口|回归)\s*)*(?:复审|审查|审阅|评审|审计|re-?review|review(?:ing)?|audit(?:ing)?)(?!\s*(?:通过|完成|意见))/i

const IMPL_CODE_RE =
  /(?:实现|开发|编码|重构|修改|补齐|新增|初始化|搭建|implement(?:ing|ed)?|develop(?:ing|ed)?|refactor(?:ing|ed)?|build(?:ing)?)/i

const SHIP_RELEASE_RE =
  /(?:执行单提交|HTTPS\s*推送|推送分支|提交\s*(?:PR|MR|补丁|代码)|发布|合入|部署|归档|打\s*tag|发版|push(?:ing|ed)?|commit(?:ting|ted)?|release|deploy(?:ing|ed)?|merge\s+(?:pr|mr)|open\s+(?:pr|mr)|publish)/i

const IMPL_OR_SHIP_RE =
  /(?:执行单提交|HTTPS\s*推送|推送分支|提交\s*(?:PR|MR|补丁|代码)|实现|开发|编码|重构|修改|补齐|新增|初始化|搭建|推送|发布|合入|部署|implement(?:ing|ed)?|develop(?:ing|ed)?|refactor(?:ing|ed)?|build(?:ing)?|push(?:ing|ed)?|commit(?:ting|ted)?|release|deploy(?:ing|ed)?|merge\s+(?:pr|mr)|open\s+(?:pr|mr))/i

const FIX_ACTION_RE = /(?:^|[：:\s，,、])(?:按审查意见|根据审查|继续|尝试)?(?:修复|fix(?:ing|ed)?\b)/i

export function resolveWorkerSessionKey(
  d: Pick<WorkerDispatchLike, 'assigneeOrcaSessionId' | 'assigneeHandle' | 'dispatchId'>
): string {
  const sess = d.assigneeOrcaSessionId?.trim()
  if (sess) return sess
  const handle = d.assigneeHandle?.trim()
  if (handle) return handle
  return d.dispatchId
}

export function formatShortSessionId(sessionKey: string | undefined): string {
  if (!sessionKey) return 'unknown'
  const trimmed = sessionKey.trim()
  if (!trimmed) return 'unknown'
  const withoutPrefix = trimmed
    .replace(/^orca_session_id:/i, '')
    .replace(/^sess[-_:]/i, '')
    .replace(/^ctx[-_:]/i, '')
  const cleaned = withoutPrefix.replace(/[^a-zA-Z0-9-]/g, '')
  if (!cleaned) return trimmed.slice(0, 8)
  const firstSeg = cleaned.split('-')[0] ?? cleaned
  const picked = firstSeg.length >= 6 ? firstSeg : cleaned.replace(/-/g, '')
  return picked.slice(0, 8) || trimmed.slice(0, 8)
}

function dispatchStartTime(d: WorkerDispatchLike): number {
  return d.dispatchedAt ?? d.createdAt
}

function isDispatchTerminal(d: WorkerDispatchLike): boolean {
  const states = [d.dockState, d.workerState, d.dispatchStatus, d.taskStatus]
    .filter((s): s is string => typeof s === 'string' && s.length > 0)
    .map((s) => s.toLowerCase())
  return states.some(
    (s) =>
      s === 'completed' ||
      s === 'done' ||
      s === 'succeeded' ||
      s === 'failed' ||
      s === 'canceled' ||
      s === 'cancelled' ||
      s === 'abandoned' ||
      s === 'stopped' ||
      s === 'circuit_broken'
  )
}

function dispatchEndTime(d: WorkerDispatchLike): number | undefined {
  if (d.completedAt !== undefined) return d.completedAt
  if (isDispatchTerminal(d)) return d.changedAt
  return undefined
}

function extractWorktreeLeaf(worktreeId?: string): string | undefined {
  if (!worktreeId) return undefined
  const pathPart = worktreeId.includes('::')
    ? worktreeId.split('::').slice(1).join('::')
    : worktreeId
  const cleaned = pathPart.replace(/[\\/]+$/, '')
  if (!cleaned) return undefined
  const segs = cleaned.split(/[\\/]/).filter(Boolean)
  const leaf = segs[segs.length - 1]
  if (!leaf || /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(leaf)) return undefined
  return leaf.length > 32 ? `${leaf.slice(0, 31)}…` : leaf
}

/**
 * Infers whether an independent Worker session acts primarily as a `review` Worker vs general `worker`.
 * Strict anti-false-positive rule: any step implementing code, fixing, committing, or pushing disqualifies
 * the session from being labeled a pure review Worker (e.g. "Step 1 硬审通过：执行单提交、HTTPS 推送"),
 * while pure re-review titles (e.g. "复审并发修复与安全审计") remain accurately recognized as `review`.
 */
export function inferWorkerSessionRole(
  steps: readonly WorkerDispatchLike[],
  options: { allowReleaseRole?: boolean } = {}
): WorkerRole {
  if (steps.length === 0) return 'worker'
  let pureReviewCount = 0
  let implOrShipCount = 0
  let pureReleaseCount = 0
  let implCodeCount = 0

  for (const step of steps) {
    const title = step.title.trim()
    const text = [title, step.progressNote, step.reason].filter(Boolean).join(' ')
    const hasShipOrImpl = IMPL_OR_SHIP_RE.test(text)
    const hasImplCode = IMPL_CODE_RE.test(text)
    const hasShip = SHIP_RELEASE_RE.test(text)
    const leadsWithReview = REVIEW_LEAD_RE.test(title) && !hasShipOrImpl
    const hasFixAction = !leadsWithReview && FIX_ACTION_RE.test(text)
    const hasReview = REVIEW_SIGNAL_RE.test(text)

    if (hasImplCode || hasFixAction) {
      implCodeCount += 1
    } else if (hasShip) {
      pureReleaseCount += 1
    }

    if (hasShipOrImpl || hasFixAction) {
      implOrShipCount += 1
    } else if (leadsWithReview || hasReview) {
      pureReviewCount += 1
    }
  }

  if (pureReviewCount > 0 && implOrShipCount === 0) {
    return 'review'
  }
  if (options.allowReleaseRole && pureReleaseCount > 0 && implCodeCount === 0) {
    return 'release'
  }
  return 'worker'
}

/**
 * Partitions an item's dispatches into top-level Workers vs nested Sub-workers, then classifies
 * the top-level Worker sessions into one of 4 data-driven collaboration modes:
 * 1. `single_session`: 1 distinct session (continuous follow-ups in the same Worker)
 * 2. `serial_relay`: >= 2 sessions, each contiguous (no A->B->A return) & sequential (<= 5s tolerance)
 * 3. `pingpong_handoff`: >= 2 sessions with at least one A->B->A return across time
 * 4. `parallel_workers`: >= 2 sessions, no return, with overlapping active intervals
 */
export function classifyTaskWorkers(
  itemDispatches: readonly WorkerDispatchLike[],
  taskId: string,
  nowMs = Date.now()
): TaskWorkerClassificationResult {
  const byId = new Map<string, WorkerDispatchLike>(itemDispatches.map((d) => [d.dispatchId, d]))
  const taskIdSet = new Set<string>(itemDispatches.map((d) => d.taskId))
  const subWorkerDispatchIds = new Set<string>()

  // Identify direct sub-workers first (creatorDispatchId or parentTaskId inside the same item)
  for (const d of itemDispatches) {
    if (
      (d.creatorDispatchId && byId.has(d.creatorDispatchId)) ||
      (d.parentTaskId && taskIdSet.has(d.parentTaskId))
    ) {
      subWorkerDispatchIds.add(d.dispatchId)
    }
  }

  // Propagate sub-worker status transitively to follow-up / retry children of sub-workers
  let changed = true
  let guard = 0
  while (changed && guard < 10) {
    changed = false
    guard += 1
    for (const d of itemDispatches) {
      if (subWorkerDispatchIds.has(d.dispatchId)) continue
      const parentId = d.followUpOfDispatchId ?? d.retryOfDispatchId
      if (parentId && subWorkerDispatchIds.has(parentId)) {
        subWorkerDispatchIds.add(d.dispatchId)
        changed = true
      }
    }
  }

  const topLevel = itemDispatches
    .filter((d) => !subWorkerDispatchIds.has(d.dispatchId))
    .sort((a, b) => {
      const cDiff = a.createdAt - b.createdAt
      if (cDiff !== 0) return cDiff
      const sDiff = dispatchStartTime(a) - dispatchStartTime(b)
      if (sDiff !== 0) return sDiff
      return a.dispatchId.localeCompare(b.dispatchId)
    })

  const topLevelDispatchIds = new Set<string>(topLevel.map((d) => d.dispatchId))
  const byDispatchId = new Map<string, DispatchWorkerClassification>()

  if (topLevel.length === 0) {
    return {
      mode: 'single_session',
      sessions: [],
      byDispatchId,
      topLevelDispatchIds,
      subWorkerDispatchIds
    }
  }

  // Build ordered distinct session registry (W1, W2, W3... by first appearance)
  const sessionOrder: string[] = []
  const dispatchesBySession = new Map<string, WorkerDispatchLike[]>()
  for (const d of topLevel) {
    const key = resolveWorkerSessionKey(d)
    let arr = dispatchesBySession.get(key)
    if (!arr) {
      arr = []
      dispatchesBySession.set(key, arr)
      sessionOrder.push(key)
    }
    arr.push(d)
  }

  const isMultiSession = sessionOrder.length >= 2
  const sessions: WorkerSessionSummary[] = sessionOrder.map((sessionKey, idx) => {
    const steps = dispatchesBySession.get(sessionKey) ?? []
    const role = inferWorkerSessionRole(steps, { allowReleaseRole: isMultiSession && idx > 0 })
    const worktreeLabel = steps.map((s) => extractWorktreeLeaf(s.worktreeId)).find(Boolean)
    const firstStartedAt = Math.min(...steps.map(dispatchStartTime))
    let allEnded = true
    let maxEnd = 0
    let durationMs = 0
    for (const s of steps) {
      const st = dispatchStartTime(s)
      const en = dispatchEndTime(s)
      if (en !== undefined) {
        maxEnd = Math.max(maxEnd, en)
        if (en >= st) durationMs += en - st
      } else {
        allEnded = false
        if (nowMs >= st) durationMs += nowMs - st
      }
    }
    return {
      sessionKey,
      shortSessionId: formatShortSessionId(sessionKey),
      index: idx + 1,
      role,
      ...(worktreeLabel ? { worktreeLabel } : {}),
      stepCount: steps.length,
      durationMs,
      firstStartedAt,
      ...(allEnded && maxEnd > 0 ? { lastEndedAt: maxEnd } : {})
    }
  })

  const sessionSummaryMap = new Map<string, WorkerSessionSummary>(
    sessions.map((s) => [s.sessionKey, s])
  )

  // Determine collaboration mode strictly from session chronology
  let mode: WorkerCollabMode = 'single_session'
  if (sessions.length >= 2) {
    // Check for A -> B -> A ping-pong return
    const finishedSessionKeys = new Set<string>()
    let currentKey = resolveWorkerSessionKey(topLevel[0])
    let hasPingPongReturn = false
    for (let i = 1; i < topLevel.length; i += 1) {
      const k = resolveWorkerSessionKey(topLevel[i])
      if (k !== currentKey) {
        if (finishedSessionKeys.has(k)) {
          hasPingPongReturn = true
          break
        }
        finishedSessionKeys.add(currentKey)
        currentKey = k
      }
    }

    if (hasPingPongReturn) {
      mode = 'pingpong_handoff'
    } else {
      // No return: check if all adjacent sessions form a non-overlapping sequential relay (<= 5s tolerance)
      let allSequential = true
      for (let i = 0; i < sessions.length - 1; i += 1) {
        const prev = sessions[i]
        const next = sessions[i + 1]
        if (prev.lastEndedAt === undefined) {
          allSequential = false
          break
        }
        if (next.firstStartedAt < prev.lastEndedAt - SERIAL_CLOCK_TOLERANCE_MS) {
          allSequential = false
          break
        }
      }
      mode = allSequential ? 'serial_relay' : 'parallel_workers'
    }
  }

  // Stamp per-dispatch classification metadata
  const seenSessions = new Set<string>()
  let prevSessionKey: string | undefined

  for (let i = 0; i < topLevel.length; i += 1) {
    const d = topLevel[i]
    const sessionKey = resolveWorkerSessionKey(d)
    const summary = sessionSummaryMap.get(sessionKey)!
    const isFirstOfSession = !seenSessions.has(sessionKey)
    const isSwitch = i > 0 && prevSessionKey !== sessionKey
    const isNewWorker = i > 0 && isFirstOfSession
    const stepTransition: WorkerStepTransition = isFirstOfSession
      ? 'new_worker'
      : isSwitch
        ? 'return_session'
        : 'same_session'

    const groupKey =
      mode === 'pingpong_handoff' ? `whandoff:${taskId}` : `wsess:${taskId}:${sessionKey}`

    byDispatchId.set(d.dispatchId, {
      sessionKey,
      shortSessionId: summary.shortSessionId,
      workerIndex: summary.index,
      workerRole: summary.role,
      collabMode: mode,
      groupKey,
      groupLabel: summary.worktreeLabel,
      isNewWorker,
      isSessionSwitch: isSwitch,
      stepTransition
    })

    seenSessions.add(sessionKey)
    prevSessionKey = sessionKey
  }

  return {
    mode,
    sessions,
    byDispatchId,
    topLevelDispatchIds,
    subWorkerDispatchIds
  }
}

export interface WorkerVisualTone {
  slot: 1 | 2 | 3 | 4
  accentLight: string
  accentDark: string
  softLight: string
  softDark: string
}

/**
 * Deterministic restrained engineering palette for multi-Worker badges & step markers:
 * - Review role prefers indigo-violet / warm amber-violet contrast when index === 2 (or distinct review tint)
 * - W1: tech blue, W2: violet (or amber-violet for review), W3: emerald-teal, W4+: rose-slate
 */
export function getWorkerVisualSlot(index: number | undefined, role?: WorkerRole): 1 | 2 | 3 | 4 {
  const idx = Math.max(1, index ?? 1)
  if (role === 'review' && idx === 1) return 2
  if (role === 'release') return 3
  const mod = ((idx - 1) % 4) + 1
  return mod as 1 | 2 | 3 | 4
}

export function getWorkerPaletteColors(
  index: number | undefined,
  role: WorkerRole | undefined,
  theme: 'light' | 'dark'
): { accent: string; soft: string; border: string } {
  const slot = getWorkerVisualSlot(index, role)
  if (theme === 'dark') {
    switch (slot) {
      case 1:
        return { accent: '#60a5fa', soft: 'rgba(56, 189, 248, 0.14)', border: 'rgba(96, 165, 250, 0.48)' }
      case 2:
        return role === 'review'
          ? { accent: '#c084fc', soft: 'rgba(168, 85, 247, 0.16)', border: 'rgba(192, 132, 252, 0.52)' }
          : { accent: '#a78bfa', soft: 'rgba(167, 139, 250, 0.15)', border: 'rgba(167, 139, 250, 0.48)' }
      case 3:
        return { accent: '#2dd4bf', soft: 'rgba(45, 212, 191, 0.14)', border: 'rgba(45, 212, 191, 0.48)' }
      case 4:
        return { accent: '#fb7185', soft: 'rgba(251, 113, 133, 0.14)', border: 'rgba(251, 113, 133, 0.48)' }
    }
  }
  switch (slot) {
    case 1:
      return { accent: '#0284c7', soft: '#eaf5fd', border: '#93c5fd' }
    case 2:
      return role === 'review'
        ? { accent: '#7c3aed', soft: '#f3eeff', border: '#c4b5fd' }
        : { accent: '#6d28d9', soft: '#f4f0fe', border: '#c4b5fd' }
    case 3:
      return { accent: '#0d9488', soft: '#e9faf7', border: '#99f6e4' }
    case 4:
      return { accent: '#be123c', soft: '#fff1f2', border: '#fda4af' }
  }
}
