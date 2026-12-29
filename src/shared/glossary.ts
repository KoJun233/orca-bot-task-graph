import type {
  CrossBotRelationKind,
  GraphEdgeKind,
  GraphNodeKind,
  MilestoneKind
} from '../protocol.ts'

export interface GlossaryEntry {
  term: string
  category: 'node' | 'edge' | 'stage' | 'meta'
  tone: 'working' | 'needs_you' | 'waiting' | 'done' | 'followup' | 'subworker' | 'subagent' | 'handoff' | 'sync' | 'question' | 'neutral'
  description: string
}

export const REQUIRED_GLOSSARY_TERMS = [
  'Worker',
  '问答拍板',
  '派发',
  '回传同步',
  '追派',
  '返工',
  '子 Worker',
  'Subagent',
  '问询',
  '当前卡点',
  'MR 产出'
] as const

export const GLOSSARY: Record<string, GlossaryEntry> = {
  Worker: {
    term: 'Worker',
    category: 'node',
    tone: 'subworker',
    description: '由 Bot 派发出去、在独立工作区实际执行调研、编码或审查任务的后台执行体。'
  },
  问答拍板: {
    term: '问答拍板',
    category: 'node',
    tone: 'needs_you',
    description: 'Bot 提出需要你拍板决策的问题（Needs you）以及你的回复结论；回复后 Bot 常会据此向原 Worker 发起「追派」继续下一阶段。'
  },
  派发: {
    term: '派发',
    category: 'edge',
    tone: 'handoff',
    description: '一个 Bot 通过交接（handoff）将新任务或子工作交给另一个 Bot 接手执行。'
  },
  回传同步: {
    term: '回传同步',
    category: 'edge',
    tone: 'sync',
    description: '执行方 Bot 在提 MR、待审核或完结时，主动向对方 Bot 同步状态或发起归档交接。'
  },
  追派: {
    term: '追派',
    category: 'edge',
    tone: 'followup',
    description: '复用同一个已完成 Worker 继续下一轮执行（常在你拍板回复后启动下一阶段，或 Bot 审完 diff 打回/推进下一步）。'
  },
  返工: {
    term: '返工',
    category: 'edge',
    tone: 'followup',
    description: '上一轮 Worker 失败或被打回后，针对同一任务重新发起的修复重试节点。'
  },
  '子 Worker': {
    term: '子 Worker',
    category: 'edge',
    tone: 'subworker',
    description: '父 Worker 在运行过程中自己继续拉起的下级子 Worker 节点。'
  },
  Subagent: {
    term: 'Subagent',
    category: 'node',
    tone: 'subagent',
    description: '单个 Agent 对话内部唤醒的轻量专项子代理，不单独创建独立工作区。'
  },
  问询: {
    term: '问询',
    category: 'edge',
    tone: 'question',
    description: '一个 Bot 向另一个 Bot 发起提问（question）并等待其回复结论。'
  },
  当前卡点: {
    term: '当前卡点',
    category: 'node',
    tone: 'needs_you',
    description: '任务当前正停在此处等待你拍板决策（待拍板），或等待外部回调/响应（等待中）。'
  },
  'MR 产出': {
    term: 'MR 产出',
    category: 'node',
    tone: 'done',
    description: '任务关联的代码合并请求（GitLab MR / GitHub PR）或外部交付链接。'
  },
  建单: {
    term: '建单',
    category: 'stage',
    tone: 'neutral',
    description: 'Bot 为当前需求创建的可追踪任务单（Item），作为整个执行图谱的起点节点。'
  },
  执行: {
    term: '执行',
    category: 'stage',
    tone: 'working',
    description: 'Bot 正在或已经派发后台 Worker 推进调研、编码、单测与验收工作。'
  },
  待拍板: {
    term: '待拍板',
    category: 'stage',
    tone: 'needs_you',
    description: '任务暂停在此等待你的明确决策、方案确认或权限授权后再继续推进。'
  },
  等待中: {
    term: '等待中',
    category: 'stage',
    tone: 'waiting',
    description: '任务当前正在等待其他 Bot 的答复、CI 流水线或外部依赖状态更新。'
  },
  已完成: {
    term: '已完成',
    category: 'stage',
    tone: 'done',
    description: '任务已完成既定验收标准并正式归档关闭。'
  },
  'Dispatch ID': {
    term: 'Dispatch ID',
    category: 'meta',
    tone: 'neutral',
    description: 'Orca 编排器为单次 Worker 派发分配的唯一上下文编号，用于串联追派、返工与子 Worker。'
  },
  进展摘要: {
    term: '进展摘要',
    category: 'node',
    tone: 'neutral',
    description: '轻量任务未单独拉起后台 Worker 时，由 Bot 直接推进并汇总的核心进展节点。'
  },
  阶段推进: {
    term: '阶段推进',
    category: 'edge',
    tone: 'neutral',
    description: '主链路上的顺序推进连线，串联任务根卡、Worker 执行阶段、MR 产出与当前卡点。'
  },
  任务: {
    term: '任务',
    category: 'node',
    tone: 'neutral',
    description: '归属于某个 Bot 的任务根单（Item），点击可在右侧查看完整描述、完成标准与全量时间线。'
  },
  Bot: {
    term: 'Bot',
    category: 'node',
    tone: 'working',
    description: '本机运行的常驻自主协调体，负责接单、拆解工作、派发 Worker 及跨 Bot 协作。'
  }
}

const ALIAS_MAP: Record<string, string> = {
  '跨 Bot 派发': '派发',
  '跨 Bot 回传同步': '回传同步',
  '跨 Bot 问询': '问询',
  关联产出: 'MR 产出',
  已拍板: '问答拍板',
  历史拍板: '待拍板',
  历史等待: '等待中',
  推进中: '执行',
  完成: '已完成',
  运行中: '执行'
}

export function lookupGlossary(rawTerm: string | undefined): GlossaryEntry | undefined {
  if (!rawTerm) return undefined
  const trimmed = rawTerm.trim()
  if (!trimmed) return undefined
  if (GLOSSARY[trimmed]) return GLOSSARY[trimmed]
  const aliased = ALIAS_MAP[trimmed]
  if (aliased && GLOSSARY[aliased]) return GLOSSARY[aliased]

  // Strip trailing counts/targets like "执行 (4)" or "派发 · ApiBot ×2"
  const prefix = trimmed.split(/[·(（×]/)[0]?.trim()
  if (prefix && GLOSSARY[prefix]) return GLOSSARY[prefix]
  if (prefix && ALIAS_MAP[prefix] && GLOSSARY[ALIAS_MAP[prefix]]) {
    return GLOSSARY[ALIAS_MAP[prefix]]
  }
  return undefined
}

export function edgeKindToGlossaryTerm(kind: GraphEdgeKind): string | undefined {
  switch (kind) {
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
    case 'owns':
      return undefined
  }
}

export function crossRelationToGlossaryTerm(kind: CrossBotRelationKind): string {
  switch (kind) {
    case 'handoff':
      return '派发'
    case 'sync_back':
      return '回传同步'
    case 'question':
      return '问询'
  }
}

export function nodeToGlossaryTerm(
  kind: GraphNodeKind,
  milestoneKind?: MilestoneKind,
  crossKind?: CrossBotRelationKind
): string | undefined {
  if (kind === 'bot') return 'Bot'
  if (kind === 'item') return '任务'
  if (kind === 'worker') return 'Worker'
  if (kind === 'qa') return '问答拍板'
  if (kind === 'subagent') return 'Subagent'
  if (kind === 'cross_bot') {
    return crossRelationToGlossaryTerm(crossKind ?? 'question')
  }
  switch (milestoneKind) {
    case 'needs_you':
    case 'waiting':
      return '当前卡点'
    case 'link':
      return 'MR 产出'
    case 'summary':
      return '进展摘要'
    default:
      return undefined
  }
}
