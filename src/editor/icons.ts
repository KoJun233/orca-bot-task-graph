import type {
  CrossBotRelationKind,
  GraphNodeKind,
  MilestoneKind,
  NodeStatus,
  WorkerRole
} from '../protocol.ts'

/**
 * Unified Precision Engineering SVG Icon Registry (v1.2.0)
 * - Strictly 16x16 coordinate grid (`viewBox="0 0 16 16"`)
 * - Stroke-based technical silhouettes (`stroke="currentColor"`, `stroke-width="1.6"`, round caps/joins)
 *   paired with subtle semantic opacity fills (`0.14–0.22`) for crisp readability on light & dark themes
 * - Zero Unicode emojis anywhere
 */
export type SemanticIconId =
  // Status icons (replacing generic ● dots)
  | 'status_working'
  | 'status_needs_you'
  | 'status_snoozed'
  | 'status_waiting'
  | 'status_done'
  | 'status_failed'
  | 'status_canceled'
  | 'status_idle'
  | 'status_planned'
  // Worker roles & session flow
  | 'role_dev'
  | 'role_review'
  | 'role_release'
  | 'session_single'
  | 'session_new'
  | 'session_handoff'
  // Interaction events
  | 'event_mid_msg'
  | 'event_decision_seal'
  | 'event_worker_ask'
  | 'event_escalated'
  | 'event_recovered'
  | 'event_retry'
  // Node / derived / output icons
  | 'node_item'
  | 'node_subworker'
  | 'node_subagent'
  | 'node_pr_merge'
  | 'node_summary'
  // Cross-Bot & cross-Chat
  | 'cross_handoff'
  | 'cross_sync'
  | 'cross_question'
  | 'cross_chat'
  // Triggers, gates & remote
  | 'trigger_automation'
  | 'trigger_gate'
  | 'trigger_remote'

export interface SemanticIconSpec {
  id: SemanticIconId
  /** Raw SVG inner geometry on a 16x16 viewBox */
  svgBody: string
  /** Optional default spin/pulse animation class for CSS */
  motionClass?: string
}

export const SEMANTIC_ICON_REGISTRY: Record<SemanticIconId, SemanticIconSpec> = {
  // ---- Status Silhouettes (zero generic ● circles!) ----
  // Running: Dual counter-arcs orbiting a crisp center spark
  status_working: {
    id: 'status_working',
    motionClass: 'is-spin-orbit',
    svgBody:
      '<path class="ico-orbit" d="M8 2.1A5.9 5.9 0 0 1 13.7 6.5M8 13.9A5.9 5.9 0 0 1 2.3 9.5" stroke-width="1.65"/>' +
      '<path class="ico-orbit" d="M12.2 4.3l1.6 2.2-2.5.4M3.8 11.7L2.2 9.5l2.5-.4" stroke-width="1.45"/>' +
      '<rect x="6.6" y="6.6" width="2.8" height="2.8" rx="0.8" fill="currentColor" stroke="none"/>'
  },
  // Needs you: Amber diamond approval seal with decision notch
  status_needs_you: {
    id: 'status_needs_you',
    motionClass: 'is-breathe-seal',
    svgBody:
      '<path d="M8 1.8 14.2 8 8 14.2 1.8 8 8 1.8Z" fill="currentColor" fill-opacity="0.16" stroke-width="1.55"/>' +
      '<path d="M8 5.2v3.1M8 10.6h.01" stroke-width="1.7"/>'
  },
  // Snoozed Needs-you: Calm open reminder clock dial with crisp top-right Z snooze fold
  status_snoozed: {
    id: 'status_snoozed',
    svgBody:
      '<path d="M12.5 9a4.9 4.9 0 1 1-4.8-5.5" fill="currentColor" fill-opacity="0.15" stroke-width="1.55"/>' +
      '<path d="M7.7 6v2.6l1.8 1.1" stroke-width="1.55"/>' +
      '<path d="M10.3 2.1h3.6l-3.6 3.5h3.6" stroke-width="1.55"/>'
  },
  // Waiting: Precision hourglass with top/bottom sand meniscus
  status_waiting: {
    id: 'status_waiting',
    svgBody:
      '<path d="M4.2 2.2h7.6M4.2 13.8h7.6" stroke-width="1.55"/>' +
      '<path d="M5.2 2.2v2.4c0 1.4 2.8 2.2 2.8 3.4s-2.8 2-2.8 3.4v2.4h5.6v-2.4c0-1.4-2.8-2.2-2.8-3.4s2.8-2 2.8-3.4V2.2" fill="currentColor" fill-opacity="0.14" stroke-width="1.5"/>'
  },
  // Done: Squircle verification check badge
  status_done: {
    id: 'status_done',
    svgBody:
      '<rect x="2.1" y="2.1" width="11.8" height="11.8" rx="3.4" fill="currentColor" fill-opacity="0.16" stroke-width="1.55"/>' +
      '<path d="M5.1 8.2 7.1 10.2 11 6" stroke-width="1.75"/>'
  },
  // Failed / Blocked: Octagonal circuit-break warning
  status_failed: {
    id: 'status_failed',
    svgBody:
      '<path d="M5.3 2h5.4L14 5.3v5.4L10.7 14H5.3L2 10.7V5.3L5.3 2Z" fill="currentColor" fill-opacity="0.16" stroke-width="1.55"/>' +
      '<path d="M6 6l4 4M10 6l-4 4" stroke-width="1.65"/>'
  },
  // Canceled: Slashed stop ring
  status_canceled: {
    id: 'status_canceled',
    svgBody:
      '<circle cx="8" cy="8" r="5.6" fill="currentColor" fill-opacity="0.1" stroke-width="1.5"/>' +
      '<path d="M4.4 11.6 11.6 4.4" stroke-width="1.55"/>'
  },
  // Idle: Quiet double concentric dashed/hollow standby ring
  status_idle: {
    id: 'status_idle',
    svgBody:
      '<circle cx="8" cy="8" r="5.5" stroke-dasharray="2.4 2.2" stroke-width="1.45"/>' +
      '<circle cx="8" cy="8" r="1.9" fill="currentColor" fill-opacity="0.22" stroke-width="1.35"/>'
  },
  // Planned: Draft dotted square with corner tick
  status_planned: {
    id: 'status_planned',
    svgBody:
      '<rect x="2.6" y="2.6" width="10.8" height="10.8" rx="2.6" stroke-dasharray="2.5 2" stroke-width="1.45"/>' +
      '<path d="M6 8h4" stroke-width="1.5"/>'
  },

  // ---- Worker Roles & Session Flow ----
  // Dev Worker: Rounded terminal prompt `>_`
  role_dev: {
    id: 'role_dev',
    svgBody:
      '<rect x="1.8" y="2.6" width="12.4" height="10.8" rx="2.4" fill="currentColor" fill-opacity="0.14" stroke-width="1.55"/>' +
      '<path d="M4.8 6.1 7 8 4.8 9.9M8.5 9.9h2.7" stroke-width="1.6"/>'
  },
  // Independent Review Worker: Code-audit verification shield (replaces generic eye)
  role_review: {
    id: 'role_review',
    svgBody:
      '<path d="M8 1.8 13.4 4v4.1c0 3.2-2.2 5.2-5.4 6.2-3.2-1-5.4-3-5.4-6.2V4L8 1.8Z" fill="currentColor" fill-opacity="0.16" stroke-width="1.55"/>' +
      '<path d="M5.7 8.1 7.3 9.7 10.6 6.3" stroke-width="1.65"/>'
  },
  // Release / Delivery Worker: Version tag & launch anchor
  role_release: {
    id: 'role_release',
    svgBody:
      '<path d="M2.6 8.3V3.6a1 1 0 0 1 1-1h4.7l5.3 5.3a1.3 1.3 0 0 1 0 1.8l-3.9 3.9a1.3 1.3 0 0 1-1.8 0L2.6 8.3Z" fill="currentColor" fill-opacity="0.15" stroke-width="1.55"/>' +
      '<circle cx="5.9" cy="5.9" r="1.1" fill="currentColor" stroke="none"/>'
  },
  // Single-session continuous rail track
  session_single: {
    id: 'session_single',
    svgBody:
      '<path d="M2.2 8h11.6" stroke-width="1.6"/>' +
      '<circle cx="4.5" cy="8" r="1.7" fill="currentColor" fill-opacity="0.22" stroke-width="1.5"/>' +
      '<circle cx="11.5" cy="8" r="1.7" fill="currentColor" fill-opacity="0.22" stroke-width="1.5"/>'
  },
  // New Worker track-switch spark
  session_new: {
    id: 'session_new',
    svgBody:
      '<path d="M2.5 11.5h3.3c1.6 0 2.4-1.2 3-3s1.4-3 3-3h1.7" stroke-width="1.55"/>' +
      '<path d="M11.6 3.6 13.7 5.5 11.6 7.4" stroke-width="1.5"/>' +
      '<path d="M4.8 3.2v2.6M3.5 4.5h2.6" stroke-width="1.5"/>'
  },
  // Ping-pong handoff staggered bidirectional arrows
  session_handoff: {
    id: 'session_handoff',
    svgBody:
      '<path d="M2.4 5.5h10.8M10.6 3 13.4 5.5 10.6 8" stroke-width="1.55"/>' +
      '<path d="M13.6 10.5H2.8M5.4 8 2.6 10.5 5.4 13" stroke-width="1.55"/>'
  },

  // ---- Interaction Events (P0 + P1) ----
  // Mid-run injected message: envelope with live stream injection arrow
  event_mid_msg: {
    id: 'event_mid_msg',
    svgBody:
      '<path d="M2.2 4.5h8.8a1.4 1.4 0 0 1 1.4 1.4v5.7a1.4 1.4 0 0 1-1.4 1.4H3.6a1.4 1.4 0 0 1-1.4-1.4V4.5Z" fill="currentColor" fill-opacity="0.16" stroke-width="1.5"/>' +
      '<path d="M2.4 5.2 6.6 8.4l4.2-3.2M10.5 2.4l3.3 2.1-2.5 2.2" stroke-width="1.5"/>'
  },
  // Owner approval seal (Amber — completely distinct from Teal worker_ask!)
  event_decision_seal: {
    id: 'event_decision_seal',
    svgBody:
      '<path d="M8 1.9 10.1 3l2.3.2.8 2.2 1.7 1.6-.6 2.3.6 2.3-1.7 1.6-.8 2.2-2.3.2L8 14.1 5.9 13l-2.3-.2-.8-2.2L1.1 9l.6-2.3L1.1 4.4l1.7-1.6.8-2.2 2.3-.2L8 1.9Z" fill="currentColor" fill-opacity="0.18" stroke-width="1.35"/>' +
      '<path d="M5.5 8.1 7.2 9.8 10.7 6.2" stroke-width="1.75"/>'
  },
  // Worker internal ask to Bot (Teal — bidirectional signal chat bubble)
  event_worker_ask: {
    id: 'event_worker_ask',
    svgBody:
      '<path d="M2.5 4.2a1.8 1.8 0 0 1 1.8-1.8h7.4a1.8 1.8 0 0 1 1.8 1.8v5.2a1.8 1.8 0 0 1-1.8 1.8H6.6l-3 2.4v-2.4H4.3a1.8 1.8 0 0 1-1.8-1.8V4.2Z" fill="currentColor" fill-opacity="0.16" stroke-width="1.5"/>' +
      '<path d="M5.6 6.8h4.8M8.8 5.2l1.6 1.6-1.6 1.6" stroke-width="1.5"/>'
  },
  // Escalated / Interrupted: broken circuit lightning alert
  event_escalated: {
    id: 'event_escalated',
    svgBody:
      '<path d="M9.1 1.8 3.6 8.6h4l-1.1 5.6 5.9-7.1H8.3l.8-5.3Z" fill="currentColor" fill-opacity="0.2" stroke-width="1.5"/>'
  },
  // Interrupted then Recovered: lightning bridged by recovery arc
  event_recovered: {
    id: 'event_recovered',
    svgBody:
      '<path d="M8.5 2.4 4.8 7.6h3l-.8 4 4.2-5.1h-3l.3-4.1Z" fill="currentColor" fill-opacity="0.18" stroke-width="1.4"/>' +
      '<path d="M12.6 8.6a4.8 4.8 0 0 1-4.6 5.2 4.9 4.9 0 0 1-3.2-1.2" stroke-width="1.55"/>' +
      '<path d="M11 8.4l1.8-.3.5 1.8" stroke-width="1.45"/>'
  },
  // Retry: crisp replay loop arrow
  event_retry: {
    id: 'event_retry',
    svgBody:
      '<path d="M3.1 7.6A4.9 4.9 0 1 1 4.6 11.4" stroke-width="1.6"/>' +
      '<path d="M2.4 4.7v3.2h3.2" stroke-width="1.55"/>'
  },

  // ---- Nodes, Derived Branches & Outputs ----
  // Task item card
  node_item: {
    id: 'node_item',
    svgBody:
      '<rect x="2.6" y="2.4" width="10.8" height="11.6" rx="2.1" fill="currentColor" fill-opacity="0.12" stroke-width="1.5"/>' +
      '<path d="M5.5 2.4V1.8h5v.6M5.4 6.5h5.2M5.4 9.6h3.6" stroke-width="1.5"/>'
  },
  // Sub-worker: hierarchical tree branch split (clearly heavyweight vs Subagent)
  node_subworker: {
    id: 'node_subworker',
    svgBody:
      '<path d="M4.2 3.2v9.6M4.2 8h4.2c1.2 0 1.8-.7 1.8-1.8V5.2M4.2 8h4.2c1.2 0 1.8.7 1.8 1.8v1" stroke-width="1.55"/>' +
      '<rect x="9.6" y="2.6" width="3.8" height="3.2" rx="0.9" fill="currentColor" fill-opacity="0.18" stroke-width="1.4"/>' +
      '<rect x="9.6" y="10.2" width="3.8" height="3.2" rx="0.9" fill="currentColor" fill-opacity="0.18" stroke-width="1.4"/>'
  },
  // Subagent: lightweight precision 4-point spark star
  node_subagent: {
    id: 'node_subagent',
    svgBody:
      '<path d="M8 1.8 9.6 6.4 14.2 8 9.6 9.6 8 14.2 6.4 9.6 1.8 8 6.4 6.4 8 1.8Z" fill="currentColor" fill-opacity="0.18" stroke-width="1.45"/>'
  },
  // PR / MR Output: standard Git Merge Request fork-and-merge icon (replaces generic chain link)
  node_pr_merge: {
    id: 'node_pr_merge',
    svgBody:
      '<circle cx="4.5" cy="3.8" r="1.8" fill="currentColor" fill-opacity="0.18" stroke-width="1.5"/>' +
      '<circle cx="4.5" cy="12.2" r="1.8" fill="currentColor" fill-opacity="0.18" stroke-width="1.5"/>' +
      '<circle cx="11.8" cy="11.2" r="1.8" fill="currentColor" fill-opacity="0.18" stroke-width="1.5"/>' +
      '<path d="M4.5 5.6v4.8M8.8 3.8h1.5a1.5 1.5 0 0 1 1.5 1.5v4.1M10 2.4 8.4 3.8 10 5.2" stroke-width="1.5"/>'
  },
  // Summary / Progress milestone
  node_summary: {
    id: 'node_summary',
    svgBody:
      '<rect x="2.2" y="2.8" width="11.6" height="10.4" rx="2.2" fill="currentColor" fill-opacity="0.12" stroke-width="1.5"/>' +
      '<path d="M4.8 6.2h6.4M4.8 9.4h4.2" stroke-width="1.55"/>'
  },

  // ---- Cross-Bot & Cross-Chat ----
  // Cross-Bot Handoff: directional dispatch relay arrow
  cross_handoff: {
    id: 'cross_handoff',
    svgBody:
      '<path d="M2.2 8h10.8M9.5 4.4 13.4 8 9.5 11.6" stroke-width="1.65"/>' +
      '<circle cx="3.2" cy="8" r="1.5" fill="currentColor" stroke="none"/>'
  },
  // Cross-Bot Sync-back: dual-rail return loop
  cross_sync: {
    id: 'cross_sync',
    svgBody:
      '<path d="M12.8 5.2H4.6a2.4 2.4 0 0 0 0 4.8h6.8" stroke-width="1.55"/>' +
      '<path d="M10.4 3 12.8 5.2 10.4 7.4M5.6 12.8 3.2 10.6 5.6 8.4" stroke-width="1.5"/>'
  },
  // Cross-Bot Question: cross-rail inquiry zig-zag
  cross_question: {
    id: 'cross_question',
    svgBody:
      '<path d="M2.2 5.2h4.4l2.8 5.6h4.4" stroke-width="1.55"/>' +
      '<circle cx="3.2" cy="5.2" r="1.3" fill="currentColor" stroke="none"/>' +
      '<path d="M11.6 8.8 13.8 10.8 11.6 12.8" stroke-width="1.5"/>'
  },
  // Same-Bot Cross-Chat: overlapping dual chat windows
  cross_chat: {
    id: 'cross_chat',
    svgBody:
      '<rect x="1.9" y="2.5" width="8.2" height="6.8" rx="1.6" fill="currentColor" fill-opacity="0.14" stroke-width="1.45"/>' +
      '<rect x="5.9" y="6.7" width="8.2" height="6.8" rx="1.6" fill="currentColor" fill-opacity="0.2" stroke-width="1.45"/>'
  },

  // ---- Triggers, Gates & Remote ----
  // Automation / Scheduled wake trigger: clock dial with pulse ring
  trigger_automation: {
    id: 'trigger_automation',
    svgBody:
      '<circle cx="8" cy="8.4" r="5.1" fill="currentColor" fill-opacity="0.15" stroke-width="1.5"/>' +
      '<path d="M8 5.6v2.9l2 1.2M6.2 1.9h3.6M12.2 3.1l1.4 1.3" stroke-width="1.5"/>'
  },
  // Decision Gate: dual gate pillars with interlock bar
  trigger_gate: {
    id: 'trigger_gate',
    svgBody:
      '<path d="M3 13.5V4.2a1.6 1.6 0 0 1 1.6-1.6h6.8A1.6 1.6 0 0 1 13 4.2v9.3" fill="currentColor" fill-opacity="0.14" stroke-width="1.55"/>' +
      '<path d="M1.9 13.5h12.2M5.8 7.8h4.4M8 5.7v4.2" stroke-width="1.55"/>'
  },
  // Remote Dispatch host: cloud-globe meridian node
  trigger_remote: {
    id: 'trigger_remote',
    svgBody:
      '<circle cx="8" cy="8" r="5.8" fill="currentColor" fill-opacity="0.14" stroke-width="1.45"/>' +
      '<ellipse cx="8" cy="8" rx="2.7" ry="5.8" stroke-width="1.35"/>' +
      '<path d="M2.4 8h11.2" stroke-width="1.35"/>'
  }
}

export function renderSemanticSvg(
  id: SemanticIconId,
  options: { size?: number; className?: string; ariaLabel?: string } = {}
): string {
  const spec = SEMANTIC_ICON_REGISTRY[id]
  const size = options.size ?? 14
  const cls = ['sem-ico', `ico-${id}`, spec.motionClass ?? '', options.className ?? '']
    .filter(Boolean)
    .join(' ')
  const aria = options.ariaLabel
    ? `role="img" aria-label="${options.ariaLabel.replace(/"/g, '&quot;')}"`
    : 'aria-hidden="true"'
  return `<svg class="${cls}" viewBox="0 0 16 16" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" ${aria}>${spec.svgBody}</svg>`
}

export function statusToIconId(status: NodeStatus): SemanticIconId {
  switch (status) {
    case 'working':
      return 'status_working'
    case 'needs_you':
      return 'status_needs_you'
    case 'waiting':
      return 'status_waiting'
    case 'done':
      return 'status_done'
    case 'failed':
      return 'status_failed'
    case 'canceled':
      return 'status_canceled'
    case 'planned':
      return 'status_planned'
    default:
      return 'status_idle'
  }
}

export function renderStatusIcon(
  status: NodeStatus,
  options: number | { size?: number; className?: string; animate?: boolean } = {}
): string {
  const opts = typeof options === 'number' ? { size: options } : options
  const id = statusToIconId(status)
  const cls = [
    'status-ico',
    opts.animate === false ? 'no-motion' : '',
    opts.className ?? ''
  ]
    .filter(Boolean)
    .join(' ')
  return `<span class="status-ico-wrap" data-status="${status}">${renderSemanticSvg(id, {
    size: opts.size ?? 13.5,
    className: cls
  })}</span>`
}

export function workerRoleToIconId(role: WorkerRole | undefined): SemanticIconId {
  if (role === 'review') return 'role_review'
  if (role === 'release') return 'role_release'
  return 'role_dev'
}

export function renderWorkerRoleIcon(role: WorkerRole | undefined, size = 12): string {
  return renderSemanticSvg(workerRoleToIconId(role), { size })
}

export function nodeToIconId(node: {
  kind: GraphNodeKind
  milestoneKind?: MilestoneKind
  crossKind?: CrossBotRelationKind
  workerRole?: WorkerRole
  isSubWorker?: boolean
  isSnoozed?: boolean
}): SemanticIconId {
  if (node.kind === 'item') return 'node_item'
  if (node.kind === 'worker') {
    if (node.isSubWorker) return 'node_subworker'
    return workerRoleToIconId(node.workerRole)
  }
  if (node.kind === 'qa') return node.isSnoozed ? 'status_snoozed' : 'event_decision_seal'
  if (node.kind === 'subagent') return 'node_subagent'
  if (node.kind === 'cross_bot') {
    if (node.crossKind === 'cross_chat') return 'cross_chat'
    if (node.crossKind === 'sync_back') return 'cross_sync'
    if (node.crossKind === 'question') return 'cross_question'
    return 'cross_handoff'
  }
  if (node.milestoneKind === 'link') return 'node_pr_merge'
  if (node.milestoneKind === 'automation') return 'trigger_automation'
  if (node.milestoneKind === 'gate') return 'trigger_gate'
  if (node.milestoneKind === 'needs_you') return node.isSnoozed ? 'status_snoozed' : 'status_needs_you'
  if (node.milestoneKind === 'waiting') return 'status_waiting'
  if (node.milestoneKind === 'summary') return 'node_summary'
  return 'status_done'
}

export function renderNodeIcon(
  node: {
    kind: GraphNodeKind
    milestoneKind?: MilestoneKind
    crossKind?: CrossBotRelationKind
    workerRole?: WorkerRole
    isSubWorker?: boolean
    isSnoozed?: boolean
  },
  size = 13.5
): string {
  return renderSemanticSvg(nodeToIconId(node), { size })
}

/**
 * Canvas 2D mirror of the precision semantic icon silhouettes so 2x PNG exports
 * use the exact same iconography as the live SVG canvas (no dots, no emojis).
 */
export function drawSemanticIconOnCanvas(
  ctx: CanvasRenderingContext2D,
  id: SemanticIconId,
  cx: number,
  cy: number,
  size: number,
  color: string
): void {
  const s = size / 16
  ctx.save()
  ctx.translate(cx - size / 2, cy - size / 2)
  ctx.scale(s, s)
  ctx.strokeStyle = color
  ctx.fillStyle = color
  ctx.lineWidth = 1.65
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'

  const softFill = () => {
    ctx.save()
    ctx.globalAlpha *= 0.18
    ctx.fill()
    ctx.restore()
  }

  switch (id) {
    case 'status_working': {
      ctx.beginPath()
      ctx.arc(8, 8, 5.8, -Math.PI / 2, -0.22)
      ctx.stroke()
      ctx.beginPath()
      ctx.arc(8, 8, 5.8, Math.PI / 2, Math.PI - 0.22)
      ctx.stroke()
      ctx.fillRect(6.5, 6.5, 3, 3)
      break
    }
    case 'status_needs_you':
    case 'event_decision_seal': {
      ctx.beginPath()
      ctx.moveTo(8, 1.8)
      ctx.lineTo(14.2, 8)
      ctx.lineTo(8, 14.2)
      ctx.lineTo(1.8, 8)
      ctx.closePath()
      softFill()
      ctx.stroke()
      ctx.beginPath()
      if (id === 'event_decision_seal') {
        ctx.moveTo(5.3, 8.2)
        ctx.lineTo(7.1, 10)
        ctx.lineTo(10.8, 6.1)
      } else {
        ctx.moveTo(8, 5.1)
        ctx.lineTo(8, 8.3)
        ctx.moveTo(8, 10.6)
        ctx.lineTo(8.05, 10.6)
      }
      ctx.stroke()
      break
    }
    case 'status_snoozed': {
      ctx.beginPath()
      ctx.arc(7.7, 8.6, 4.9, 0.08, Math.PI * 1.5)
      softFill()
      ctx.stroke()
      ctx.beginPath()
      ctx.moveTo(7.7, 6)
      ctx.lineTo(7.7, 8.6)
      ctx.lineTo(9.5, 9.7)
      ctx.moveTo(10.3, 2.1)
      ctx.lineTo(13.9, 2.1)
      ctx.lineTo(10.3, 5.6)
      ctx.lineTo(13.9, 5.6)
      ctx.stroke()
      break
    }
    case 'status_waiting': {
      ctx.beginPath()
      ctx.moveTo(4.2, 2.2)
      ctx.lineTo(11.8, 2.2)
      ctx.moveTo(4.2, 13.8)
      ctx.lineTo(11.8, 13.8)
      ctx.moveTo(5.2, 2.2)
      ctx.lineTo(5.2, 4.8)
      ctx.lineTo(10.8, 11.2)
      ctx.lineTo(10.8, 13.8)
      ctx.moveTo(10.8, 2.2)
      ctx.lineTo(10.8, 4.8)
      ctx.lineTo(5.2, 11.2)
      ctx.lineTo(5.2, 13.8)
      ctx.stroke()
      break
    }
    case 'status_done': {
      ctx.beginPath()
      ctx.roundRect(2.1, 2.1, 11.8, 11.8, 3.2)
      softFill()
      ctx.stroke()
      ctx.beginPath()
      ctx.moveTo(5.1, 8.2)
      ctx.lineTo(7.1, 10.2)
      ctx.lineTo(11, 6)
      ctx.stroke()
      break
    }
    case 'status_failed': {
      ctx.beginPath()
      ctx.moveTo(5.3, 2)
      ctx.lineTo(10.7, 2)
      ctx.lineTo(14, 5.3)
      ctx.lineTo(14, 10.7)
      ctx.lineTo(10.7, 14)
      ctx.lineTo(5.3, 14)
      ctx.lineTo(2, 10.7)
      ctx.lineTo(2, 5.3)
      ctx.closePath()
      softFill()
      ctx.stroke()
      ctx.beginPath()
      ctx.moveTo(6, 6)
      ctx.lineTo(10, 10)
      ctx.moveTo(10, 6)
      ctx.lineTo(6, 10)
      ctx.stroke()
      break
    }
    case 'role_review': {
      ctx.beginPath()
      ctx.moveTo(8, 1.8)
      ctx.lineTo(13.4, 4)
      ctx.lineTo(13.4, 8.1)
      ctx.quadraticCurveTo(13.4, 12.2, 8, 14.2)
      ctx.quadraticCurveTo(2.6, 12.2, 2.6, 8.1)
      ctx.lineTo(2.6, 4)
      ctx.closePath()
      softFill()
      ctx.stroke()
      ctx.beginPath()
      ctx.moveTo(5.6, 8.1)
      ctx.lineTo(7.3, 9.7)
      ctx.lineTo(10.6, 6.2)
      ctx.stroke()
      break
    }
    case 'role_release': {
      ctx.beginPath()
      ctx.moveTo(2.6, 8.3)
      ctx.lineTo(2.6, 2.8)
      ctx.lineTo(8.3, 2.8)
      ctx.lineTo(13.5, 8)
      ctx.lineTo(8, 13.5)
      ctx.closePath()
      softFill()
      ctx.stroke()
      ctx.beginPath()
      ctx.arc(5.8, 5.8, 1.1, 0, Math.PI * 2)
      ctx.fill()
      break
    }
    case 'role_dev': {
      ctx.beginPath()
      ctx.roundRect(1.8, 2.6, 12.4, 10.8, 2.4)
      softFill()
      ctx.stroke()
      ctx.beginPath()
      ctx.moveTo(4.8, 6.1)
      ctx.lineTo(7, 8)
      ctx.lineTo(4.8, 9.9)
      ctx.moveTo(8.5, 9.9)
      ctx.lineTo(11.2, 9.9)
      ctx.stroke()
      break
    }
    case 'node_pr_merge': {
      ctx.beginPath()
      ctx.arc(4.5, 3.8, 1.8, 0, Math.PI * 2)
      softFill()
      ctx.stroke()
      ctx.beginPath()
      ctx.arc(4.5, 12.2, 1.8, 0, Math.PI * 2)
      softFill()
      ctx.stroke()
      ctx.beginPath()
      ctx.arc(11.8, 11.2, 1.8, 0, Math.PI * 2)
      softFill()
      ctx.stroke()
      ctx.beginPath()
      ctx.moveTo(4.5, 5.6)
      ctx.lineTo(4.5, 10.4)
      ctx.moveTo(8.8, 3.8)
      ctx.lineTo(11.8, 3.8)
      ctx.lineTo(11.8, 9.4)
      ctx.stroke()
      break
    }
    case 'node_subagent': {
      ctx.beginPath()
      ctx.moveTo(8, 1.8)
      ctx.lineTo(9.6, 6.4)
      ctx.lineTo(14.2, 8)
      ctx.lineTo(9.6, 9.6)
      ctx.lineTo(8, 14.2)
      ctx.lineTo(6.4, 9.6)
      ctx.lineTo(1.8, 8)
      ctx.lineTo(6.4, 6.4)
      ctx.closePath()
      softFill()
      ctx.stroke()
      break
    }
    case 'trigger_automation': {
      ctx.beginPath()
      ctx.arc(8, 8.4, 5.1, 0, Math.PI * 2)
      softFill()
      ctx.stroke()
      ctx.beginPath()
      ctx.moveTo(8, 5.6)
      ctx.lineTo(8, 8.5)
      ctx.lineTo(10, 9.7)
      ctx.moveTo(6.2, 1.9)
      ctx.lineTo(9.8, 1.9)
      ctx.stroke()
      break
    }
    case 'trigger_gate': {
      ctx.beginPath()
      ctx.roundRect(3, 2.6, 10, 10.9, 1.8)
      softFill()
      ctx.stroke()
      ctx.beginPath()
      ctx.moveTo(5.8, 7.8)
      ctx.lineTo(10.2, 7.8)
      ctx.moveTo(8, 5.7)
      ctx.lineTo(8, 9.9)
      ctx.stroke()
      break
    }
    case 'trigger_remote': {
      ctx.beginPath()
      ctx.arc(8, 8, 5.7, 0, Math.PI * 2)
      softFill()
      ctx.stroke()
      ctx.beginPath()
      ctx.ellipse(8, 8, 2.6, 5.7, 0, 0, Math.PI * 2)
      ctx.stroke()
      ctx.beginPath()
      ctx.moveTo(2.4, 8)
      ctx.lineTo(13.6, 8)
      ctx.stroke()
      break
    }
    case 'event_mid_msg':
    case 'event_worker_ask': {
      ctx.beginPath()
      ctx.roundRect(2.2, 3.2, 11.4, 8.6, 1.8)
      softFill()
      ctx.stroke()
      ctx.beginPath()
      if (id === 'event_mid_msg') {
        ctx.moveTo(2.5, 4.4)
        ctx.lineTo(7.9, 8.2)
        ctx.lineTo(13.3, 4.4)
      } else {
        ctx.moveTo(5.2, 7.5)
        ctx.lineTo(10.6, 7.5)
        ctx.moveTo(8.8, 5.8)
        ctx.lineTo(10.6, 7.5)
        ctx.lineTo(8.8, 9.2)
      }
      ctx.stroke()
      break
    }
    case 'event_escalated':
    case 'event_recovered': {
      ctx.beginPath()
      ctx.moveTo(9, 2)
      ctx.lineTo(4.2, 8.2)
      ctx.lineTo(7.8, 8.2)
      ctx.lineTo(6.8, 13.8)
      ctx.lineTo(12, 7.2)
      ctx.lineTo(8.2, 7.2)
      ctx.closePath()
      softFill()
      ctx.stroke()
      break
    }
    case 'event_retry': {
      ctx.beginPath()
      ctx.arc(8, 8, 4.8, -Math.PI * 0.8, Math.PI * 0.75)
      ctx.stroke()
      ctx.beginPath()
      ctx.moveTo(2.5, 4.8)
      ctx.lineTo(2.5, 8)
      ctx.lineTo(5.7, 8)
      ctx.stroke()
      break
    }
    case 'cross_chat': {
      ctx.beginPath()
      ctx.roundRect(2, 2.5, 8, 6.8, 1.5)
      softFill()
      ctx.stroke()
      ctx.beginPath()
      ctx.roundRect(6, 6.7, 8, 6.8, 1.5)
      softFill()
      ctx.stroke()
      break
    }
    default: {
      ctx.beginPath()
      ctx.arc(8, 8, 5.2, 0, Math.PI * 2)
      ctx.setLineDash([2.4, 2.2])
      ctx.stroke()
      ctx.setLineDash([])
      ctx.beginPath()
      ctx.arc(8, 8, 1.8, 0, Math.PI * 2)
      softFill()
      ctx.stroke()
      break
    }
  }
  ctx.restore()
}
