import type {
  NavigateInput,
  NodeDetailInput,
  ResolvedLocale,
  SubmitDecisionInput
} from '../protocol.ts'

const GIT_WORKTREE_ID_RE = /^[0-9a-f-]{8,}::(?:\/|[A-Za-z]:[\\/])/i
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/

/**
 * Recursively removes object keys whose value is `undefined` so payloads sent through
 * Orca Host API `plugin.request` strictly satisfy Zod's `JsonValue` schema
 * (preventing `input: Invalid input` rejections on optional fields).
 */
export function stripUndefinedValues<T>(value: T): T {
  if (value === null || typeof value !== 'object') {
    return value
  }
  if (Array.isArray(value)) {
    return value
      .filter((item) => item !== undefined)
      .map((item) => stripUndefinedValues(item)) as unknown as T
  }
  const out: Record<string, unknown> = {}
  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    if (val === undefined) continue
    if (typeof val === 'number' && !Number.isFinite(val)) continue
    if (typeof val === 'function' || typeof val === 'symbol') continue
    out[key] = stripUndefinedValues(val)
  }
  return out as T
}

function cleanOptionalString(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined
  const trimmed = raw.trim()
  return trimmed.length > 0 ? trimmed : undefined
}

function cleanOptionalPositiveInt(raw: unknown): number | undefined {
  if (typeof raw === 'number' && Number.isInteger(raw) && raw > 0) return raw
  if (typeof raw === 'string' && /^\d+$/.test(raw.trim())) {
    const parsed = Number(raw.trim())
    if (Number.isInteger(parsed) && parsed > 0) return parsed
  }
  return undefined
}

/**
 * Detects Orca structured chat worker handles/paneKeys (`structworker_...` or
 * `structured-agent-session-...`), which are chat tabs rather than PTY terminals.
 */
export function isChatWorkerHandle(value?: string): boolean {
  const cleaned = cleanOptionalString(value)
  if (!cleaned) return false
  return (
    cleaned.startsWith('structworker_') ||
    cleaned.startsWith('structured-agent-session-')
  )
}

/**
 * Detects canonical Orca Git worktree IDs formatted as `<repoUuid>::<absPath>`.
 */
export function isLikelyGitWorktreeId(value?: string): boolean {
  const cleaned = normalizeWorkspaceIdCandidate(value)
  if (!cleaned) return false
  return GIT_WORKTREE_ID_RE.test(cleaned)
}

/**
 * Normalizes a candidate workspace ID (trimming, stripping legacy `id:` prefix,
 * rejecting empty strings or control characters).
 */
export function normalizeWorkspaceIdCandidate(raw?: string): string | undefined {
  const cleaned = cleanOptionalString(raw)
  if (!cleaned || CONTROL_CHAR_RE.test(cleaned)) return undefined
  if (cleaned.startsWith('id:')) {
    const stripped = cleaned.slice(3).trim()
    return stripped.length > 0 ? stripped : undefined
  }
  return cleaned
}

/**
 * Extracts a filesystem path candidate from a workspace/worktree ID when present
 * (`<repoId>::<path>`, `id:<repoId>::<path>`, `path:<path>`, or raw absolute path).
 */
export function extractWorkspacePathFromId(raw?: string): string | undefined {
  const cleaned = normalizeWorkspaceIdCandidate(raw)
  if (!cleaned) return undefined
  if (cleaned.startsWith('path:')) {
    const p = cleaned.slice(5).trim()
    return p.length > 0 ? p : undefined
  }
  const sepIdx = cleaned.indexOf('::')
  if (sepIdx > 0) {
    const p = cleaned.slice(sepIdx + 2).trim()
    return p.length > 0 ? p : undefined
  }
  if (cleaned.startsWith('/') || /^[A-Za-z]:[\\/]/.test(cleaned)) {
    return cleaned
  }
  return undefined
}

/**
 * Extracts a concise human-readable workspace/worktree name for error & status messages.
 */
export function extractWorkspaceDisplayName(raw?: string): string | undefined {
  const cleaned = normalizeWorkspaceIdCandidate(raw)
  if (!cleaned) return undefined
  const pathPart = extractWorkspacePathFromId(cleaned)
  if (pathPart) {
    const trimmed = pathPart.replace(/[/\\]+$/, '')
    const segs = trimmed.split(/[/\\]/).filter(Boolean)
    const leaf = segs[segs.length - 1]
    if (leaf) return leaf
  }
  return cleaned.length > 40 ? `${cleaned.slice(0, 39)}…` : cleaned
}

/**
 * Extracts a short, verbatim locate keyword from a step's actual task spec (first line)
 * or title so the user can press ⌘F inside a multi-turn Orca chat/terminal tab to jump
 * directly to that round. Never appends an ellipsis that would break verbatim search.
 */
export function extractStepLocateKeyword(options: {
  spec?: string
  title?: string
  dispatchId?: string
}): string | undefined {
  const pickCleanLine = (raw?: string): string | undefined => {
    const text = cleanOptionalString(raw)
    if (!text) return undefined
    const lines = text
      .split(/\r?\n/)
      .map((line) =>
        line
          .replace(/^\s*#{1,6}\s+/, '')
          .replace(/^\s*(?:[-*•])\s+/, '')
          .replace(/\*\*(.+?)\*\*/g, '$1')
          .replace(/`([^`]+)`/g, '$1')
          .replace(/\s+/g, ' ')
          .trim()
      )
      .filter((line) => line.length > 0 && !/^[-*_]{3,}$/.test(line))
    return lines[0]
  }

  const candidate = pickCleanLine(options.spec) ?? pickCleanLine(options.title)
  if (candidate) {
    const noEllipsis = candidate.replace(/[…\.]{1,3}$/, '').trim()
    const maxLen = 36
    if (noEllipsis.length <= maxLen) {
      return noEllipsis || cleanOptionalString(options.dispatchId)
    }
    // Prefer splitting cleanly before an unclosed parenthetical or half-word if within bounds
    let slice = noEllipsis.slice(0, maxLen)
    const openParenIdx = Math.max(slice.lastIndexOf('（'), slice.lastIndexOf('('))
    const closeParenIdx = Math.max(slice.lastIndexOf('）'), slice.lastIndexOf(')'))
    if (openParenIdx >= 12 && openParenIdx > closeParenIdx) {
      slice = slice.slice(0, openParenIdx)
    } else if (/[A-Za-z0-9_]$/.test(slice) && /^[A-Za-z0-9_]/.test(noEllipsis.slice(maxLen))) {
      const lastBreak = Math.max(
        slice.lastIndexOf(' '),
        slice.lastIndexOf('：'),
        slice.lastIndexOf(':'),
        slice.lastIndexOf('（'),
        slice.lastIndexOf('('),
        slice.lastIndexOf('、'),
        slice.lastIndexOf('，')
      )
      if (lastBreak >= 14) {
        slice = slice.slice(0, lastBreak)
      }
    }
    const trimmed = slice.replace(/[\s（(\[【：:,，、+/\-]+$/, '').trim()
    if (trimmed.length >= 4) return trimmed
    return noEllipsis.slice(0, maxLen).trim()
  }

  return cleanOptionalString(options.dispatchId)
}

/**
 * Builds a strictly JSON-compliant payload for `orca.plugin.request('graph.navigate', ...)`.
 * Every absent/empty optional field is omitted (never `undefined`).
 */
export function buildNavigateRequestInput(params: {
  kind: 'workspace' | 'terminal'
  workspaceId?: string
  terminalId?: string
  dispatchId?: string
  sessionId?: string
  paneKey?: string
  stepIndex?: number | string
  stepTitle?: string
  sameSessionStepCount?: number | string
  locale?: ResolvedLocale
}): NavigateInput {
  const payload: NavigateInput = { kind: params.kind }
  const workspaceId = normalizeWorkspaceIdCandidate(params.workspaceId)
  const terminalId = cleanOptionalString(params.terminalId)
  const dispatchId = cleanOptionalString(params.dispatchId)
  const sessionId = cleanOptionalString(params.sessionId)
  const paneKey = cleanOptionalString(params.paneKey)
  const stepIndex = cleanOptionalPositiveInt(params.stepIndex)
  const stepTitle = cleanOptionalString(params.stepTitle)
  const sameSessionStepCount = cleanOptionalPositiveInt(params.sameSessionStepCount)

  if (workspaceId) payload.workspaceId = workspaceId
  if (terminalId) payload.terminalId = terminalId
  if (dispatchId) payload.dispatchId = dispatchId
  if (sessionId) payload.sessionId = sessionId
  if (paneKey) payload.paneKey = paneKey
  if (stepIndex !== undefined) payload.stepIndex = stepIndex
  if (stepTitle) payload.stepTitle = stepTitle
  if (sameSessionStepCount !== undefined) payload.sameSessionStepCount = sameSessionStepCount
  if (params.locale === 'zh-CN' || params.locale === 'en') payload.locale = params.locale

  return stripUndefinedValues(payload)
}

/**
 * Builds a strictly JSON-compliant payload for `orca.plugin.request('graph.getNodeDetail', ...)`.
 */
export function buildNodeDetailRequestInput(params: {
  nodeId: string
  taskId?: string
  itemUid?: string
  dispatchId?: string
}): NodeDetailInput {
  const payload: NodeDetailInput = { nodeId: params.nodeId.trim() }
  const taskId = cleanOptionalString(params.taskId)
  const itemUid = cleanOptionalString(params.itemUid)
  const dispatchId = cleanOptionalString(params.dispatchId)
  if (taskId) payload.taskId = taskId
  if (itemUid) payload.itemUid = itemUid
  if (dispatchId) payload.dispatchId = dispatchId
  return stripUndefinedValues(payload)
}

/**
 * Builds a strictly JSON-compliant payload for `orca.plugin.request('submitDecision', ...)`.
 */
export function buildSubmitDecisionRequestInput(params: {
  botName?: string
  itemNumber?: number
  answerText: string
  questionText?: string
  questionId?: string
  gateId?: string
}): SubmitDecisionInput {
  const payload: SubmitDecisionInput = { answerText: params.answerText }
  const botName = cleanOptionalString(params.botName)
  const questionText = cleanOptionalString(params.questionText)
  const questionId = cleanOptionalString(params.questionId)
  const gateId = cleanOptionalString(params.gateId)
  if (botName) payload.botName = botName
  if (typeof params.itemNumber === 'number' && Number.isFinite(params.itemNumber)) {
    payload.itemNumber = params.itemNumber
  }
  if (questionText) payload.questionText = questionText
  if (questionId) payload.questionId = questionId
  if (gateId) payload.gateId = gateId
  return stripUndefinedValues(payload)
}

/**
 * Maps raw Orca Host API / Zod error strings into clear, actionable bilingual messages so
 * users never see raw codes like `input: Invalid input` or `selector_not_found`.
 */
export function formatFriendlyNavigationError(
  rawError: string | undefined,
  locale: ResolvedLocale,
  context?: { workspaceLabel?: string; kind?: 'workspace' | 'terminal' }
): string {
  const raw = (rawError ?? '').trim()
  const lower = raw.toLowerCase()
  const wsSuffixZh = context?.workspaceLabel ? `（${context.workspaceLabel}）` : ''
  const wsSuffixEn = context?.workspaceLabel ? ` (${context.workspaceLabel})` : ''

  if (
    lower.includes('selector_not_found') ||
    lower.includes('workspace not found') ||
    lower.includes('no workspace') ||
    lower.includes('does not exist')
  ) {
    return locale === 'en'
      ? `Target workspace${wsSuffixEn} was removed or is no longer listed in Orca.`
      : `目标工作区${wsSuffixZh}已删除或不在当前 Orca 工作区列表中，无法跳转。`
  }

  if (lower.includes('invalid input') || lower.includes('invalid_params')) {
    return locale === 'en'
      ? `Target${wsSuffixEn} identifier is invalid or no longer recognized by Orca.`
      : `目标${wsSuffixZh}标识格式无效或不被当前 Orca 宿主识别，请刷新图谱后重试。`
  }

  if (lower.includes('terminal_handle_stale') || lower.includes('terminal not found')) {
    return locale === 'en'
      ? `Target terminal session has closed or become stale${wsSuffixEn}.`
      : `目标终端会话已关闭或失效${wsSuffixZh}。`
  }

  if (lower.includes('is a chat worker')) {
    return locale === 'en'
      ? `This step runs in an Orca Chat Worker (not a PTY terminal); open its chat tab inside the workspace${wsSuffixEn}.`
      : `该步骤为 Orca Chat 对话型 Worker（非终端面板），请在工作区${wsSuffixZh}内打开对应对话标签页。`
  }

  if (lower.includes('desktop') || lower.includes('not_permitted')) {
    return locale === 'en'
      ? 'Workspace/terminal navigation requires the Orca Desktop app.'
      : '工作区与终端跳转仅支持在 Orca 桌面端使用。'
  }

  if (lower.includes('capability_denied') || lower.includes('consent_required')) {
    return locale === 'en'
      ? 'Plugin lacks workspace navigation approval; please re-enable it in Settings → Plugins.'
      : '插件缺少工作区跳转授权，请在 Orca 设置 → 插件中检查权限。'
  }

  if (raw) {
    return locale === 'en'
      ? `Navigation failed${wsSuffixEn}: ${raw}`
      : `跳转失败${wsSuffixZh}：${raw}`
  }

  return locale === 'en'
    ? 'No live target workspace or terminal available for this node.'
    : '缺少可定位的目标工作区或活跃终端。'
}
