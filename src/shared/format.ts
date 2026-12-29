import type {
  CrossBotRelationKind,
  GraphEdgeKind,
  GraphNodeKind,
  MilestoneKind,
  NodeStatus
} from '../protocol.ts'

export function statusLabel(status: NodeStatus): string {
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

export function crossRelationLabel(kind: CrossBotRelationKind): string {
  switch (kind) {
    case 'handoff':
      return '派发'
    case 'sync_back':
      return '回传同步'
    case 'question':
      return '问询'
  }
}

export function nodeKindLabel(
  kind: GraphNodeKind,
  milestoneKind?: MilestoneKind,
  crossKind?: CrossBotRelationKind
): string {
  if (kind === 'bot') return 'Bot'
  if (kind === 'item') return '任务'
  if (kind === 'worker') return 'Worker'
  if (kind === 'qa') return '问答拍板'
  if (kind === 'subagent') return 'Subagent'
  if (kind === 'cross_bot') {
    return crossRelationLabel(crossKind ?? 'question')
  }
  switch (milestoneKind) {
    case 'needs_you':
    case 'waiting':
      return '当前卡点'
    case 'link':
      return 'MR 产出'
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

export function edgeKindLabel(kind: GraphEdgeKind): string {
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

export function formatRelativeTime(at: number | undefined, nowMs = Date.now()): string {
  if (!at || !Number.isFinite(at)) return '—'
  const diff = Math.max(0, nowMs - at)
  const secs = Math.floor(diff / 1000)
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

export function isHttpUrl(url: string): boolean {
  return /^https?:\/\//i.test(url.trim())
}
