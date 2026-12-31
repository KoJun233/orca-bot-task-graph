import type {
  CrossBotRelationKind,
  GraphEdgeKind,
  GraphNodeKind,
  MilestoneKind
} from '../protocol.ts'
import type { ResolvedLocale } from './i18n.ts'

export interface GlossaryEntry {
  key?: string
  term: string
  termEn: string
  category: 'node' | 'edge' | 'stage' | 'meta'
  tone:
    | 'working'
    | 'needs_you'
    | 'waiting'
    | 'done'
    | 'followup'
    | 'subworker'
    | 'subagent'
    | 'handoff'
    | 'sync'
    | 'question'
    | 'neutral'
  description: string
  descriptionEn: string
}

export interface LocalizedGlossaryEntry {
  key: string
  term: string
  category: GlossaryEntry['category']
  tone: GlossaryEntry['tone']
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
    key: 'Worker',
    term: 'Worker',
    termEn: 'Worker',
    category: 'node',
    tone: 'subworker',
    description: '由 Bot 派发出去、在独立工作区实际执行调研、编码或审查任务的后台执行体。',
    descriptionEn:
      'A background execution agent dispatched by a Bot into an isolated workspace to run research, coding, testing, or review steps.'
  },
  问答拍板: {
    key: '问答拍板',
    term: '问答拍板',
    termEn: 'Q&A Decision',
    category: 'node',
    tone: 'needs_you',
    description:
      'Bot 提出需要你拍板决策的问题（Needs you）以及你的回复结论；回复后 Bot 常会据此向原 Worker 发起「追派」继续下一阶段。',
    descriptionEn:
      'A decision checkpoint where a Bot asks for your input (Needs you) and records your answer, often triggering a follow-up step on the same Worker.'
  },
  派发: {
    key: '派发',
    term: '派发',
    termEn: 'Handoff',
    category: 'edge',
    tone: 'handoff',
    description: '一个 Bot 通过交接（handoff）将新任务或子工作交给另一个 Bot 接手执行。',
    descriptionEn:
      'One Bot delegates a new task or workstream to a peer Bot via an explicit handoff message.'
  },
  回传同步: {
    key: '回传同步',
    term: '回传同步',
    termEn: 'Sync-back',
    category: 'edge',
    tone: 'sync',
    description: '执行方 Bot 在提 MR、待审核或完结时，主动向对方 Bot 同步状态或发起归档交接。',
    descriptionEn:
      'An executing Bot reports PR/MR review readiness, completion status, or archive handback to its coordinating peer Bot.'
  },
  追派: {
    key: '追派',
    term: '追派',
    termEn: 'Follow-up',
    category: 'edge',
    tone: 'followup',
    description:
      '复用同一个已完成 Worker 继续下一轮执行（常在你拍板回复后启动下一阶段，或 Bot 审完 diff 打回/推进下一步）。',
    descriptionEn:
      'Reuses the same physical Worker for a subsequent iteration, typically right after your Q&A decision or a Bot diff review.'
  },
  返工: {
    key: '返工',
    term: '返工',
    termEn: 'Retry',
    category: 'edge',
    tone: 'followup',
    description: '上一轮 Worker 失败或被打回后，针对同一任务重新发起的修复重试节点。',
    descriptionEn:
      'A corrective retry dispatch launched after a previous Worker step failed or was rejected.'
  },
  '子 Worker': {
    key: '子 Worker',
    term: '子 Worker',
    termEn: 'Sub-worker',
    category: 'edge',
    tone: 'subworker',
    description: '父 Worker 在运行过程中自己继续拉起的下级子 Worker 节点。',
    descriptionEn:
      'A nested helper Worker spawned directly by a parent Worker to handle a parallel sub-task.'
  },
  Subagent: {
    key: 'Subagent',
    term: 'Subagent',
    termEn: 'Subagent',
    category: 'node',
    tone: 'subagent',
    description: '单个 Agent 对话内部唤醒的轻量专项子代理，不单独创建独立工作区。',
    descriptionEn:
      'A lightweight specialist subagent invoked inside a single Agent session without creating a separate worktree.'
  },
  问询: {
    key: '问询',
    term: '问询',
    termEn: 'Question',
    category: 'edge',
    tone: 'question',
    description: '一个 Bot 向另一个 Bot 发起提问（question）并等待其回复结论。',
    descriptionEn:
      'One Bot asks a peer Bot a scoped technical question and waits for its response.'
  },
  当前卡点: {
    key: '当前卡点',
    term: '当前卡点',
    termEn: 'Active Blocker',
    category: 'node',
    tone: 'needs_you',
    description: '任务当前正停在此处等待你拍板决策（待拍板），或等待外部回调/响应（等待中）。',
    descriptionEn:
      'Where the task is currently paused, waiting either for your decision (Needs you) or an external reply / CI signal (Waiting).'
  },
  'MR 产出': {
    key: 'MR 产出',
    term: 'MR 产出',
    termEn: 'PR / MR Output',
    category: 'node',
    tone: 'done',
    description: '任务关联的代码合并请求（GitLab MR / GitHub PR）或外部交付链接。',
    descriptionEn:
      'Code merge/pull requests (GitHub PR / GitLab MR) or deliverable URLs linked to this task.'
  },
  建单: {
    key: '建单',
    term: '建单',
    termEn: 'Created',
    category: 'stage',
    tone: 'neutral',
    description: 'Bot 为当前需求创建的可追踪任务单（Item），作为整个执行图谱的起点节点。',
    descriptionEn:
      'A tracked task item created by a Bot, serving as the root node of the execution chain.'
  },
  执行: {
    key: '执行',
    term: '执行',
    termEn: 'Running',
    category: 'stage',
    tone: 'working',
    description: 'Bot 正在或已经派发后台 Worker 推进调研、编码、单测与验收工作。',
    descriptionEn:
      'The Bot has dispatched or is actively running Workers to carry out research, coding, tests, and verification.'
  },
  待拍板: {
    key: '待拍板',
    term: '待拍板',
    termEn: 'Needs you',
    category: 'stage',
    tone: 'needs_you',
    description: '任务暂停在此等待你的明确决策、方案确认或权限授权后再继续推进。',
    descriptionEn:
      'The task is paused until you confirm a plan, answer a question, or approve the next step.'
  },
  延后提醒: {
    key: '延后提醒',
    term: '延后提醒',
    termEn: 'Snoozed',
    category: 'stage',
    tone: 'neutral',
    description:
      '已被你延后到指定时间再提醒的待拍板事项；到点后自动恢复为常规待拍板，也可随时点开抽屉提前拍板。',
    descriptionEn:
      'A Needs-you item snoozed until a scheduled reminder time. It returns to urgent Needs-you automatically when due, or can be decided early in the drawer.'
  },
  等待中: {
    key: '等待中',
    term: '等待中',
    termEn: 'Waiting',
    category: 'stage',
    tone: 'waiting',
    description: '任务当前正在等待其他 Bot 的答复、CI 流水线或外部依赖状态更新。',
    descriptionEn:
      'The task is waiting on a peer Bot response, CI pipeline check, or external dependency.'
  },
  已完成: {
    key: '已完成',
    term: '已完成',
    termEn: 'Done',
    category: 'stage',
    tone: 'done',
    description: '任务已完成既定验收标准并正式归档关闭。',
    descriptionEn: 'The task met its done-means criteria and has been closed.'
  },
  'Dispatch ID': {
    key: 'Dispatch ID',
    term: 'Dispatch ID',
    termEn: 'Dispatch ID',
    category: 'meta',
    tone: 'neutral',
    description: 'Orca 编排器为单次 Worker 派发分配的唯一上下文编号，用于串联追派、返工与子 Worker。',
    descriptionEn:
      'Unique orchestration context identifier assigned to a single Worker dispatch to trace follow-ups, retries, and sub-workers.'
  },
  进展摘要: {
    key: '进展摘要',
    term: '进展摘要',
    termEn: 'Progress Summary',
    category: 'node',
    tone: 'neutral',
    description: '轻量任务未单独拉起后台 Worker 时，由 Bot 直接推进并汇总的核心进展节点。',
    descriptionEn:
      'A concise summary node for lightweight tasks handled directly by a Bot without spawning a separate Worker.'
  },
  阶段推进: {
    key: '阶段推进',
    term: '阶段推进',
    termEn: 'Next Step',
    category: 'edge',
    tone: 'neutral',
    description: '主链路上的顺序推进连线，串联任务根卡、Worker 执行阶段、MR 产出与当前卡点。',
    descriptionEn:
      'Sequential spine transition connecting the task root, Worker steps, PR/MR outputs, and active blockers.'
  },
  任务: {
    key: '任务',
    term: '任务',
    termEn: 'Task',
    category: 'node',
    tone: 'neutral',
    description: '归属于某个 Bot 的任务根单（Item），点击可在右侧查看完整描述、完成标准与全量时间线。',
    descriptionEn:
      'A root task item owned by a Bot. Click to inspect its description, done-means, links, and full timeline.'
  },
  Bot: {
    key: 'Bot',
    term: 'Bot',
    termEn: 'Bot',
    category: 'node',
    tone: 'working',
    description: '本机运行的常驻自主协调体，负责接单、拆解工作、派发 Worker 及跨 Bot 协作。',
    descriptionEn:
      'A local autonomous coordinator running on your machine that accepts items, dispatches Workers, and collaborates with peer Bots.'
  },
  自动化唤醒: {
    key: '自动化唤醒',
    term: '自动化唤醒',
    termEn: 'Automation Wake',
    category: 'node',
    tone: 'waiting',
    description: '绑定在等待中任务上的定时规则或 PR 监听触发器，条件满足或到点后自动唤醒 Bot 继续推进。',
    descriptionEn:
      'A scheduled automation rule or PR watch attached to a task that wakes the Bot automatically when triggered.'
  },
  决策闸门: {
    key: '决策闸门',
    term: '决策闸门',
    termEn: 'Decision Gate',
    category: 'node',
    tone: 'needs_you',
    description: '编排器在关键节点设置的显式阻塞闸门，需人工拍板放行后后续流水线才能继续执行。',
    descriptionEn:
      'An explicit orchestration blocking gate that pauses execution until resolved by an owner decision.'
  },
  跨会话问询: {
    key: '跨会话问询',
    term: '跨会话问询',
    termEn: 'Cross-chat',
    category: 'edge',
    tone: 'question',
    description: '同一个 Bot 在不同聊天室/会话线程之间发起的内部协同问询与消息同步。',
    descriptionEn:
      'Internal collaboration between two distinct chat sessions owned by the same Bot.'
  }
}

const ALIAS_MAP: Record<string, string> = {
  '跨 Bot 派发': '派发',
  '跨 Bot 回传同步': '回传同步',
  '跨 Bot 问询': '问询',
  关联产出: 'MR 产出',
  拍板: '问答拍板',
  已拍板: '问答拍板',
  'PR 监听': '自动化唤醒',
  自动唤醒: '自动化唤醒',
  'Auto-wake': '自动化唤醒',
  Automation: '自动化唤醒',
  'Decision Gate': '决策闸门',
  'Cross-chat': '跨会话问询',
  历史拍板: '待拍板',
  历史等待: '等待中',
  推进中: '执行',
  完成: '已完成',
  运行中: '执行',
  // English aliases
  'Q&A': '问答拍板',
  'Q&A Decision': '问答拍板',
  Decided: '问答拍板',
  Handoff: '派发',
  'Sync-back': '回传同步',
  'Follow-up': '追派',
  Retry: '返工',
  'Sub-worker': '子 Worker',
  Question: '问询',
  Blocker: '当前卡点',
  'Active Blocker': '当前卡点',
  'PR / MR': 'MR 产出',
  'PR / MR Output': 'MR 产出',
  Created: '建单',
  Running: '执行',
  'Needs you': '待拍板',
  Snoozed: '延后提醒',
  延后待拍板: '延后提醒',
  Waiting: '等待中',
  Done: '已完成',
  Summary: '进展摘要',
  'Progress Summary': '进展摘要',
  'Next Step': '阶段推进',
  Task: '任务'
}

export function resolveGlossaryKey(rawTerm: string | undefined): string | undefined {
  if (!rawTerm) return undefined
  const trimmed = rawTerm.trim()
  if (!trimmed) return undefined
  if (GLOSSARY[trimmed]) return trimmed
  const aliased = ALIAS_MAP[trimmed]
  if (aliased && GLOSSARY[aliased]) return aliased

  // Strip trailing counts/targets like "执行 (4)" or "派发 · ApiBot ×2" or "Handoff · ApiBot ×2"
  const prefix = trimmed.split(/[·(（×]/)[0]?.trim()
  if (prefix && GLOSSARY[prefix]) return prefix
  if (prefix && ALIAS_MAP[prefix] && GLOSSARY[ALIAS_MAP[prefix]]) {
    return ALIAS_MAP[prefix]
  }
  return undefined
}

export function lookupGlossary(
  rawTerm: string | undefined,
  locale: ResolvedLocale = 'zh-CN'
): LocalizedGlossaryEntry | undefined {
  const key = resolveGlossaryKey(rawTerm)
  if (!key) return undefined
  const entry = GLOSSARY[key]
  if (!entry) return undefined
  return {
    key,
    term: locale === 'en' ? entry.termEn : entry.term,
    category: entry.category,
    tone: entry.tone,
    description: locale === 'en' ? entry.descriptionEn : entry.description
  }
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
