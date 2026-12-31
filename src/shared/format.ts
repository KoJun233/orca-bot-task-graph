import type {
  CrossBotRelationKind,
  GraphEdgeKind,
  GraphNodeKind,
  MilestoneKind,
  NodeStatus,
  TimelineEntry
} from '../protocol.ts'
import type { ResolvedLocale } from './i18n.ts'

export function statusLabel(status: NodeStatus, locale: ResolvedLocale = 'zh-CN'): string {
  if (locale === 'en') {
    switch (status) {
      case 'working':
        return 'Running'
      case 'needs_you':
        return 'Needs you'
      case 'waiting':
        return 'Waiting'
      case 'planned':
        return 'Planned'
      case 'done':
        return 'Done'
      case 'failed':
        return 'Failed'
      case 'canceled':
        return 'Canceled'
      case 'idle':
        return 'Idle'
    }
  }
  switch (status) {
    case 'working':
      return '运行中'
    case 'needs_you':
      return '待拍板'
    case 'waiting':
      return '等待中'
    case 'planned':
      return '计划中'
    case 'done':
      return '已完成'
    case 'failed':
      return '已失败'
    case 'canceled':
      return '已取消'
    case 'idle':
      return '空闲'
  }
}

export function crossRelationLabel(
  kind: CrossBotRelationKind,
  locale: ResolvedLocale = 'zh-CN'
): string {
  if (locale === 'en') {
    switch (kind) {
      case 'handoff':
        return 'Handoff'
      case 'sync_back':
        return 'Sync-back'
      case 'question':
        return 'Question'
      case 'cross_chat':
        return 'Cross-chat'
    }
  }
  switch (kind) {
    case 'handoff':
      return '派发'
    case 'sync_back':
      return '回传同步'
    case 'question':
      return '问询'
    case 'cross_chat':
      return '跨会话问询'
  }
}

export function nodeKindLabel(
  kind: GraphNodeKind,
  milestoneKind?: MilestoneKind,
  crossKind?: CrossBotRelationKind,
  locale: ResolvedLocale = 'zh-CN'
): string {
  if (kind === 'bot') return 'Bot'
  if (kind === 'item') return locale === 'en' ? 'Task' : '任务'
  if (kind === 'worker') return 'Worker'
  if (kind === 'qa') return locale === 'en' ? 'Q&A' : '问答拍板'
  if (kind === 'subagent') return 'Subagent'
  if (kind === 'cross_bot') {
    return crossRelationLabel(crossKind ?? 'question', locale)
  }
  if (locale === 'en') {
    switch (milestoneKind) {
      case 'needs_you':
      case 'waiting':
        return 'Blocker'
      case 'link':
        return 'PR / MR'
      case 'automation':
        return 'Automation'
      case 'gate':
        return 'Decision Gate'
      case 'summary':
        return 'Summary'
      case 'created':
        return 'Created'
      case 'done':
        return 'Done'
      case 'canceled':
        return 'Canceled'
      default:
        return 'Update'
    }
  }
  switch (milestoneKind) {
    case 'needs_you':
    case 'waiting':
      return '当前卡点'
    case 'link':
      return 'MR 产出'
    case 'automation':
      return '自动化唤醒'
    case 'gate':
      return '决策闸门'
    case 'summary':
      return '进展摘要'
    case 'created':
      return '建单'
    case 'done':
      return '已完成'
    case 'canceled':
      return '已取消'
    default:
      return '进展'
  }
}

export function edgeKindLabel(kind: GraphEdgeKind, locale: ResolvedLocale = 'zh-CN'): string {
  if (locale === 'en') {
    switch (kind) {
      case 'owns':
        return 'Owns'
      case 'flow':
        return 'Next Step'
      case 'follow_up':
        return 'Follow-up'
      case 'retry':
        return 'Retry'
      case 'sub_worker':
        return 'Sub-worker'
      case 'subagent':
        return 'Subagent'
      case 'cross_bot_handoff':
        return 'Handoff'
      case 'cross_bot_sync':
        return 'Sync-back'
      case 'cross_bot_question':
        return 'Question'
    }
  }
  switch (kind) {
    case 'owns':
      return '归属任务'
    case 'flow':
      return '阶段推进'
    case 'follow_up':
      return '追派'
    case 'retry':
      return '返工'
    case 'sub_worker':
      return '子 Worker'
    case 'subagent':
      return 'Subagent'
    case 'cross_bot_handoff':
      return '派发'
    case 'cross_bot_sync':
      return '回传同步'
    case 'cross_bot_question':
      return '问询'
  }
}

/**
 * Localizes edge pill labels dynamically (including decorated cross-bot labels like
 * `派发 · ReviewBot ×2` -> `Handoff · ReviewBot ×2`) so live language switching works
 * immediately without re-querying SQLite.
 */
export function localizeEdgeLabel(
  kind: GraphEdgeKind,
  rawLabel: string | undefined,
  locale: ResolvedLocale = 'zh-CN'
): string | undefined {
  if (!rawLabel) return undefined
  if (locale === 'zh-CN') return rawLabel
  if (rawLabel === '审查') return 'Review'
  if (rawLabel === '交接') return 'Handoff'
  if (rawLabel === '并行') return 'Parallel'
  if (rawLabel === '自动唤醒') return 'Auto-wake'
  if (rawLabel.startsWith('跨会话问询')) {
    const cnt = rawLabel.match(/\s*×\d+$/)
    return cnt ? `Cross-chat${cnt[0]}` : 'Cross-chat'
  }
  const base = edgeKindLabel(kind, 'en')
  if (
    kind === 'follow_up' ||
    kind === 'retry' ||
    kind === 'sub_worker' ||
    kind === 'subagent' ||
    kind === 'flow' ||
    kind === 'owns'
  ) {
    return base
  }
  // Preserve ` · TargetBot` and/or ` ×N` suffix from cross-bot labels
  const suffixMatch = rawLabel.match(/(\s*·\s*.+?|\s*×\d+)$/)
  if (suffixMatch) {
    return `${base}${suffixMatch[1]}`
  }
  return base
}

export function localizeActorLabel(actor: string, locale: ResolvedLocale = 'zh-CN'): string {
  if (locale === 'zh-CN') return actor
  if (actor === '主人') return 'Owner'
  if (actor === 'Orca 系统') return 'Orca System'
  if (actor === '系统') return 'System'
  if (actor === '问答拍板') return 'Q&A'
  const roundMatch = actor.match(/^第\s*(\d+)\s*轮$/)
  if (roundMatch) return `Step ${roundMatch[1]}`
  return actor
}

export function localizeTimelineSummary(
  entry: Pick<TimelineEntry, 'kind' | 'summary' | 'actorLabel'>,
  locale: ResolvedLocale = 'zh-CN'
): string {
  if (locale === 'zh-CN') return entry.summary
  const s = entry.summary
  if (s === '创建任务单') return 'Task created'
  if (s === '关联资源') return 'Linked resource'
  if (s === '更新任务信息') return 'Updated task metadata'
  if (s === '等待条件解除') return 'Wait condition cleared'
  if (s === '主人延后提醒') return 'Owner snoozed reminder'
  if (s === '主人拍板回复') return 'Owner replied'
  if (s === '进展记录') return 'Progress update'
  if (s === '执行完成') return 'Completed'
  if (s === '执行失败') return 'Failed'
  if (s === '已中止') return 'Canceled'
  const statusFlow = s.match(/^状态流转\s+(\S+)\s*→\s*(\S+)$/)
  if (statusFlow) return `Status ${statusFlow[1]} → ${statusFlow[2]}`
  const statusSet = s.match(/^状态变更为\s+(\S+)$/)
  if (statusSet) return `Status changed to ${statusSet[1]}`
  const commentBy = s.match(/^(.+?)\s*评论$/)
  if (commentBy) return `${localizeActorLabel(commentBy[1], 'en')} commented`
  const botAsk = s.match(/^Bot 提问：(.*)$/)
  if (botAsk) return `Bot asked: ${botAsk[1]}`
  const dispWorker = s.match(/^派发 Worker \((.+)\)$/)
  if (dispWorker) return `Dispatched Worker (${dispWorker[1]})`
  const qaRounds = s.match(/^决策问答\s*×(\d+)\s*轮$/)
  if (qaRounds) return `Decision Q&A ×${qaRounds[1]}`
  return s
}

export function formatDuration(ms: number | undefined): string {
  if (ms === undefined || !Number.isFinite(ms) || ms < 0) return ''
  const secs = Math.floor(ms / 1000)
  if (secs < 1) return '<1s'
  if (secs < 60) return `${secs}s`
  const mins = Math.floor(secs / 60)
  if (mins < 60) return `${mins}m ${secs % 60}s`
  const hours = Math.floor(mins / 60)
  if (hours < 24) return `${hours}h ${mins % 60}m`
  const days = Math.floor(hours / 24)
  return `${days}d ${hours % 24}h`
}

export function formatRelativeTime(
  at: number | undefined,
  nowMs = Date.now(),
  locale: ResolvedLocale = 'zh-CN'
): string {
  if (!at || !Number.isFinite(at)) return '—'
  const diff = Math.max(0, nowMs - at)
  const secs = Math.floor(diff / 1000)
  if (locale === 'en') {
    if (secs < 45) return 'just now'
    const mins = Math.floor(secs / 60)
    if (mins < 60) return `${mins}m ago`
    const hours = Math.floor(mins / 60)
    if (hours < 24) return `${hours}h ago`
    const days = Math.floor(hours / 24)
    if (days < 30) return `${days}d ago`
    return formatClockTime(at)
  }
  if (secs < 45) return '刚刚'
  const mins = Math.floor(secs / 60)
  if (mins < 60) return `${mins} 分钟前`
  const hours = Math.floor(mins / 60)
  if (hours < 24) return `${hours} 小时前`
  const days = Math.floor(hours / 24)
  if (days < 30) return `${days} 天前`
  return formatClockTime(at)
}

export function formatClockTime(at: number | undefined): string {
  if (!at || !Number.isFinite(at)) return '—'
  const d = new Date(at)
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  const hh = String(d.getHours()).padStart(2, '0')
  const mi = String(d.getMinutes()).padStart(2, '0')
  return `${mm}-${dd} ${hh}:${mi}`
}

export function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export function botInitials(name: string): string {
  const clean = name.replace(/Bot$/i, '').trim()
  if (!clean) return 'B'
  return clean.slice(0, 2).toUpperCase()
}

export type ExternalUrlValidationResult =
  | { ok: true; url: string; displayHostPath: string }
  | { ok: false; reason: 'empty' | 'invalid' | 'disallowed_protocol' }

export function validateExternalHttpUrl(rawUrl: string | undefined): ExternalUrlValidationResult {
  const trimmed = (rawUrl ?? '').trim()
  if (!trimmed) return { ok: false, reason: 'empty' }
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { ok: false, reason: 'disallowed_protocol' }
    }
    if (!parsed.hostname) {
      return { ok: false, reason: 'invalid' }
    }
    const pathClean = parsed.pathname.replace(/\/+$/, '')
    const displayHostPath = pathClean ? `${parsed.hostname}${pathClean}` : parsed.hostname
    return { ok: true, url: parsed.toString(), displayHostPath }
  } catch {
    return { ok: false, reason: 'invalid' }
  }
}

export function isHttpUrl(url: string): boolean {
  return validateExternalHttpUrl(url).ok
}

function pickNonLocalString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  if (!trimmed || trimmed.toLowerCase() === 'local') return undefined
  return trimmed
}

/**
 * Parses `dispatch_contexts.host_scope` (or `remote_dispatches.environment_id`) into a concise
 * friendly remote host label.
 *
 * Returns `undefined` for empty values, `"local"`, JSON objects whose `kind` or `hostId` is
 * `"local"` (e.g. `'{"kind":"local","hostId":"local"}'`), or malformed JSON strings so raw JSON
 * never leaks onto UI badges.
 */
export function parseRemoteHostScope(raw: string | undefined): string | undefined {
  if (typeof raw !== 'string') return undefined
  const trimmed = raw.trim()
  if (!trimmed || trimmed.toLowerCase() === 'local') return undefined

  if (trimmed.startsWith('"')) {
    try {
      const parsed = JSON.parse(trimmed) as unknown
      return pickNonLocalString(parsed)
    } catch {
      return undefined
    }
  }

  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed) as unknown
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return undefined
      }
      const obj = parsed as Record<string, unknown>
      const kind = typeof obj.kind === 'string' ? obj.kind.trim().toLowerCase() : undefined
      const rawHostId =
        typeof obj.hostId === 'string'
          ? obj.hostId.trim()
          : typeof obj.host_id === 'string'
            ? obj.host_id.trim()
            : undefined
      if (kind === 'local' || rawHostId?.toLowerCase() === 'local') {
        return undefined
      }
      const candidates = [
        obj.environmentName,
        obj.environment_name,
        obj.hostName,
        obj.host_name,
        obj.hostname,
        obj.label,
        obj.name,
        rawHostId,
        obj.environmentId,
        obj.environment_id
      ]
      for (const cand of candidates) {
        const picked = pickNonLocalString(cand)
        if (picked) return picked
      }
      return undefined
    } catch {
      // Never leak truncated or malformed JSON strings onto Worker badges
      return undefined
    }
  }

  return trimmed
}

export function resolveRemoteHost(
  remoteEnvironmentId?: string,
  hostScope?: string
): string | undefined {
  return parseRemoteHostScope(remoteEnvironmentId) ?? parseRemoteHostScope(hostScope)
}

/**
 * Determines whether an open item is actively snoozed at `nowMs`.
 * Once `snoozedUntil <= nowMs`, or if the item is done/canceled, it is no longer snoozed.
 */
export function isItemSnoozed(
  status: NodeStatus,
  snoozedUntil: number | undefined,
  nowMs: number = Date.now()
): boolean {
  if (status === 'done' || status === 'canceled') return false
  return (
    typeof snoozedUntil === 'number' &&
    Number.isFinite(snoozedUntil) &&
    snoozedUntil > nowMs
  )
}

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

/** Always returns `YYYY-MM-DD HH:mm` in local time. */
export function formatSnoozeUntilFull(untilMs: number): string {
  const d = new Date(untilMs)
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}

/**
 * Same-year dates use compact `MM-DD HH:mm`; cross-year dates include full year `YYYY-MM-DD HH:mm`
 * (e.g. `2027-01-04 10:00` when `nowMs` is in 2026).
 */
export function formatSnoozeUntilCompact(untilMs: number, nowMs: number = Date.now()): string {
  const dUntil = new Date(untilMs)
  const dNow = new Date(nowMs)
  const mdhm = `${pad2(dUntil.getMonth() + 1)}-${pad2(dUntil.getDate())} ${pad2(dUntil.getHours())}:${pad2(dUntil.getMinutes())}`
  if (dUntil.getFullYear() !== dNow.getFullYear()) {
    return `${dUntil.getFullYear()}-${mdhm}`
  }
  return mdhm
}

export function formatSnoozeCountdown(
  untilMs: number,
  nowMs: number = Date.now(),
  locale: ResolvedLocale = 'zh-CN'
): string {
  const diff = Math.max(0, untilMs - nowMs)
  const mins = Math.max(1, Math.round(diff / 60_000))
  if (mins < 60) {
    return locale === 'en' ? `in ${mins}m` : `${mins} 分钟后`
  }
  const hours = diff / 3_600_000
  if (hours < 20) {
    const h = Math.max(1, Math.round(hours))
    return locale === 'en' ? `in ${h}h` : `${h} 小时后`
  }
  const days = Math.max(1, Math.round(diff / 86_400_000))
  return locale === 'en' ? (days === 1 ? 'in 1 day' : `in ${days} days`) : `${days} 天后`
}

export function formatSnoozeBadgeLabel(
  untilMs: number,
  nowMs: number = Date.now(),
  locale: ResolvedLocale = 'zh-CN'
): string {
  const compact = formatSnoozeUntilCompact(untilMs, nowMs)
  return locale === 'en' ? `Snoozed · ${compact}` : `延后至 ${compact}`
}

export function formatSnoozeHoverTitle(
  untilMs: number,
  nowMs: number = Date.now(),
  locale: ResolvedLocale = 'zh-CN'
): string {
  const full = formatSnoozeUntilFull(untilMs)
  const countdown = formatSnoozeCountdown(untilMs, nowMs, locale)
  return locale === 'en'
    ? `Reminder scheduled ${countdown} (${full})`
    : `预计 ${countdown}（${full}）再次提醒`
}
