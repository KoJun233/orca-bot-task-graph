import type {
  BotCollaborationEdge,
  BotSummary,
  BotTaskBrief,
  GraphEdge,
  GraphNode,
  NodeStatus,
  ResolvedLocale,
  WorkerCollabMode,
  WorkerContainerItem
} from '../protocol.ts'
import { getWorkerVisualSlot } from '../worker-collab.ts'
import {
  crossRelationLabel,
  edgeKindLabel,
  escapeHtml,
  formatClockTime,
  formatDuration,
  formatSnoozeBadgeLabel,
  formatSnoozeCountdown,
  formatSnoozeUntilFull,
  isHttpUrl,
  localizeActorLabel,
  localizeEdgeLabel,
  localizeTimelineSummary,
  nodeKindLabel,
  parseRemoteHostScope,
  statusLabel,
  validateExternalHttpUrl
} from '../shared/format.ts'
import { pluralEn, t } from '../shared/i18n.ts'
import { extractStepLocateKeyword, extractWorkspaceDisplayName } from '../shared/navigate.ts'
import { renderSemanticSvg, renderStatusIcon } from './icons.ts'

// ==================== Drawer Width & Persistence ====================

export const DRAWER_WIDTH_STORAGE_KEY = 'btg.drawerWidth.v1'
export const DRAWER_MIN_WIDTH = 330
export const DRAWER_MAX_WIDTH = 620
export const DRAWER_DEFAULT_WIDTH = 400
export const DRAWER_WIDE_WIDTH = 540
export const DRAWER_WIDE_THRESHOLD = 500

export function clampDrawerWidth(width: number): number {
  if (!Number.isFinite(width)) return DRAWER_DEFAULT_WIDTH
  return Math.max(DRAWER_MIN_WIDTH, Math.min(DRAWER_MAX_WIDTH, Math.round(width)))
}

export function loadDrawerWidth(storage?: Pick<Storage, 'getItem'> | null): number {
  try {
    const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : null)
    if (!store) return DRAWER_DEFAULT_WIDTH
    const raw = store.getItem(DRAWER_WIDTH_STORAGE_KEY)
    if (!raw) return DRAWER_DEFAULT_WIDTH
    const parsed = Number(raw)
    if (!Number.isFinite(parsed)) return DRAWER_DEFAULT_WIDTH
    return clampDrawerWidth(parsed)
  } catch {
    return DRAWER_DEFAULT_WIDTH
  }
}

export function saveDrawerWidth(
  width: number,
  storage?: Pick<Storage, 'setItem'> | null
): void {
  try {
    const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : null)
    if (!store) return
    store.setItem(DRAWER_WIDTH_STORAGE_KEY, String(clampDrawerWidth(width)))
  } catch {
    // ignore storage write errors in restricted webviews
  }
}

export function isWideDrawerWidth(width: number): boolean {
  return clampDrawerWidth(width) >= DRAWER_WIDE_THRESHOLD
}

export function toggleDrawerWideWidth(currentWidth: number): number {
  return isWideDrawerWidth(currentWidth) ? DRAWER_DEFAULT_WIDTH : DRAWER_WIDE_WIDTH
}

// ==================== Drawer View & Drill-Down State Machine ====================

export type DrawerStepFilter = 'all' | 'qa' | 'events'

export interface DrawerViewState {
  containerId: string | null
  drilledStepNodeId: string | null
  stepFilter: DrawerStepFilter
  expandedStepId: string | null
  techOpen: boolean
}

export function createDefaultDrawerViewState(): DrawerViewState {
  return {
    containerId: null,
    drilledStepNodeId: null,
    stepFilter: 'all',
    expandedStepId: null,
    techOpen: false
  }
}

export function openDrawerForNodeState(
  nodeId: string,
  parentContainerId: string | null = null,
  prev?: DrawerViewState
): DrawerViewState {
  if (parentContainerId) {
    return {
      containerId: parentContainerId,
      drilledStepNodeId: nodeId,
      stepFilter: prev?.containerId === parentContainerId ? prev.stepFilter : 'all',
      expandedStepId: prev?.containerId === parentContainerId ? prev.expandedStepId : null,
      techOpen: false
    }
  }
  const sameContainer = prev?.containerId === nodeId && prev.drilledStepNodeId === null
  return {
    containerId: nodeId.startsWith('wcontainer:') ? nodeId : null,
    drilledStepNodeId: null,
    stepFilter: sameContainer ? prev.stepFilter : 'all',
    expandedStepId: sameContainer ? prev.expandedStepId : null,
    techOpen: false
  }
}

export function drillIntoWorkerStepState(
  state: DrawerViewState,
  containerId: string,
  stepNodeId: string
): DrawerViewState {
  return {
    ...state,
    containerId,
    drilledStepNodeId: stepNodeId,
    techOpen: false
  }
}

export function backToWorkerContainerState(state: DrawerViewState): DrawerViewState {
  return {
    ...state,
    drilledStepNodeId: null,
    techOpen: false
  }
}

export function setDrawerStepFilterState(
  state: DrawerViewState,
  stepFilter: DrawerStepFilter
): DrawerViewState {
  return {
    ...state,
    stepFilter,
    expandedStepId: null
  }
}

export function toggleStepAccordionState(
  state: DrawerViewState,
  itemNodeId: string
): DrawerViewState {
  return {
    ...state,
    expandedStepId: state.expandedStepId === itemNodeId ? null : itemNodeId
  }
}

export function toggleTechDetailsState(state: DrawerViewState): DrawerViewState {
  return {
    ...state,
    techOpen: !state.techOpen
  }
}

// ==================== Worker Timeline Filtering ====================

export type WorkerTimelineEntry = Exclude<WorkerContainerItem, { kind: 'collapsed_group' }>

export function isWorkerEventStep(item: WorkerTimelineEntry): boolean {
  if (item.kind !== 'step') return false
  const n = item.node
  return Boolean(
    (n.midRunMessages && n.midRunMessages.length > 0) ||
      (n.workerAsks && n.workerAsks.length > 0) ||
      (n.escalations && n.escalations.length > 0) ||
      n.isRetry ||
      n.isNewWorker ||
      n.gateInfo ||
      n.status === 'failed'
  )
}

export function countWorkerTimelineBuckets(
  items: readonly WorkerTimelineEntry[]
): { all: number; qa: number; events: number } {
  let qa = 0
  let events = 0
  for (const item of items) {
    if (item.kind === 'qa') {
      qa += 1
    } else if (isWorkerEventStep(item)) {
      events += 1
    }
  }
  return { all: items.length, qa, events }
}

export function filterWorkerContainerItems(
  items: readonly WorkerTimelineEntry[],
  filter: DrawerStepFilter
): WorkerTimelineEntry[] {
  if (filter === 'all') return [...items]
  if (filter === 'qa') return items.filter((item) => item.kind === 'qa')
  return items.filter((item) => isWorkerEventStep(item))
}

// ==================== Compact Meta Ribbon & Technical Details Builders ====================

export interface MetaRibbonDatum {
  text: string
  strong?: boolean
  mono?: boolean
}

export interface TechDetailRow {
  key: string
  label: string
  value: string
  copyValue: string
}

function formatCollabModeLabel(mode: WorkerCollabMode, locale: ResolvedLocale): string {
  if (mode === 'serial_relay') return t(locale, 'collabModeSerial')
  if (mode === 'pingpong_handoff') return t(locale, 'collabModePingPong')
  if (mode === 'parallel_workers') return t(locale, 'collabModeParallel')
  return t(locale, 'collabModeSingle')
}

/**
 * Builds the 1–2 line high-density Meta Ribbon directly under the drawer title.
 * Strictly avoids duplicating "Status" (already in header pill) or "Workspace Name" (already in title)
 * and strips any local/malformed `remoteHost` JSON so only genuine remote hostnames appear.
 */
export function buildNodeMetaRibbonItems(
  node: GraphNode,
  options: {
    locale: ResolvedLocale
    isContainer?: boolean
    containerQaCount?: number
    isSnoozed?: boolean
    isPendingQa?: boolean
    stepIndex?: number
  }
): MetaRibbonDatum[] {
  const { locale } = options
  const isEn = locale === 'en'
  const items: MetaRibbonDatum[] = []
  const remoteHost = parseRemoteHostScope(node.remoteHost)

  if (options.isContainer) {
    const stepsCnt = node.workerStepsCount ?? 0
    const qaCnt = options.containerQaCount ?? 0
    if (stepsCnt > 0) {
      items.push({
        text: isEn ? `${stepsCnt} ${pluralEn(stepsCnt, 'step')}` : `${stepsCnt} 轮`,
        strong: true
      })
    }
    if (qaCnt > 0) {
      items.push({
        text: isEn ? `${qaCnt} Q&A` : `${qaCnt} 次拍板`
      })
    }
    if (node.durationMs !== undefined) {
      const dur = formatDuration(node.durationMs)
      if (dur) {
        items.push({
          text: isEn ? `Total ${dur}` : `累计 ${dur}`
        })
      }
    }
    if (node.updatedAt ?? node.startedAt) {
      const clock = formatClockTime(node.updatedAt ?? node.startedAt)
      items.push({
        text: isEn ? `Active ${clock}` : `活跃 ${clock}`
      })
    }
    if (node.model || node.agent) {
      items.push({ text: node.model ?? node.agent ?? '', mono: true })
    }
    if (remoteHost) {
      items.push({ text: `${t(locale, 'remoteBadgePrefix')} ${remoteHost}`, mono: true })
    }
    return items
  }

  if (node.kind === 'qa') {
    const roundsCnt = Math.max(1, node.qaRounds?.length ?? node.eventCount ?? 1)
    items.push({
      text: isEn ? `${roundsCnt} ${pluralEn(roundsCnt, 'round')}` : `${roundsCnt} 轮问答`,
      strong: true
    })
    if (node.durationMs !== undefined) {
      const dur = formatDuration(node.durationMs)
      if (dur) {
        items.push({
          text: options.isPendingQa
            ? isEn
              ? `Waiting ${dur}`
              : `已等待 ${dur}`
            : isEn
              ? `Replied in ${dur}`
              : `响应 ${dur}`
        })
      }
    }
    if (node.updatedAt ?? node.startedAt) {
      items.push({ text: formatClockTime(node.updatedAt ?? node.startedAt) })
    }
    return items
  }

  if (node.milestoneKind === 'link') {
    const httpCount = node.links.filter((l) => isHttpUrl(l.ref)).length
    items.push({
      text: isEn
        ? `${httpCount} ${pluralEn(httpCount, 'link')}`
        : `${httpCount} 条外部链接`,
      strong: true
    })
    if (node.itemNumber) {
      items.push({ text: `#${node.itemNumber}`, mono: true })
    }
    if (node.updatedAt ?? node.startedAt) {
      items.push({ text: formatClockTime(node.updatedAt ?? node.startedAt) })
    }
    return items
  }

  if (node.kind === 'item') {
    if (node.updatedAt ?? node.startedAt) {
      const clock = formatClockTime(node.updatedAt ?? node.startedAt)
      items.push({ text: isEn ? `Updated ${clock}` : `更新 ${clock}` })
    }
    if (node.durationMs !== undefined) {
      const dur = formatDuration(node.durationMs)
      if (dur) items.push({ text: dur })
    }
    if (node.crossLinks && node.crossLinks.length > 0) {
      items.push({
        text: isEn
          ? `${node.crossLinks.length} cross-Bot`
          : `${node.crossLinks.length} 条跨 Bot`
      })
    }
    const httpCount = node.links.filter((l) => isHttpUrl(l.ref)).length
    if (httpCount > 0) {
      items.push({ text: isEn ? `${httpCount} PR/MR` : `${httpCount} 个 MR/PR` })
    }
    if (node.model || node.agent) {
      items.push({ text: node.model ?? node.agent ?? '', mono: true })
    }
    return items
  }

  // Single Worker step, Subagent, Cross-Bot, Automation, Gate, Summary
  if (options.stepIndex !== undefined) {
    items.push({
      text: isEn ? `Step #${options.stepIndex}` : `第 #${options.stepIndex} 轮`,
      strong: true
    })
  }
  if (node.durationMs !== undefined) {
    const dur = formatDuration(node.durationMs)
    if (dur) items.push({ text: dur, strong: options.stepIndex === undefined })
  }
  if (node.startedAt && node.endedAt) {
    items.push({
      text: `${formatClockTime(node.startedAt)} → ${formatClockTime(node.endedAt)}`
    })
  } else if (node.updatedAt ?? node.startedAt) {
    items.push({ text: formatClockTime(node.updatedAt ?? node.startedAt) })
  }
  if (node.targetBotName) {
    items.push({ text: `→ ${node.targetBotName}`, strong: true })
  }
  if (node.kind === 'subagent' && node.subtitle) {
    items.push({ text: node.subtitle, mono: true })
  }
  if (node.model || node.agent) {
    items.push({ text: node.model ?? node.agent ?? '', mono: true })
  }
  if (remoteHost) {
    items.push({ text: `${t(locale, 'remoteBadgePrefix')} ${remoteHost}`, mono: true })
  }
  return items
}

export function buildBotMetaRibbonItems(
  bot: BotSummary,
  options: {
    locale: ResolvedLocale
    visibleTaskCount: number
    isLinkedOnly?: boolean
  }
): MetaRibbonDatum[] {
  const { locale, visibleTaskCount, isLinkedOnly } = options
  const isEn = locale === 'en'
  const items: MetaRibbonDatum[] = []

  if (isLinkedOnly) {
    items.push({ text: t(locale, 'linkedBotSummary'), strong: true })
  } else {
    if (bot.workingCount > 0) {
      items.push({
        text: isEn ? `${bot.workingCount} running` : `${bot.workingCount} 运行中`,
        strong: true
      })
    }
    if (bot.needsYouCount > 0) {
      items.push({
        text: isEn ? `${bot.needsYouCount} needs you` : `${bot.needsYouCount} 待拍板`,
        strong: true
      })
    }
    if ((bot.snoozedCount ?? 0) > 0) {
      items.push({
        text: isEn ? `${bot.snoozedCount} snoozed` : `${bot.snoozedCount} 延后提醒`
      })
    }
    if (bot.waitingCount > 0) {
      items.push({
        text: isEn ? `${bot.waitingCount} waiting` : `${bot.waitingCount} 等待中`
      })
    }
    if (bot.done24hCount > 0) {
      items.push({
        text: isEn ? `${bot.done24hCount} done (24h)` : `24h 完成 ${bot.done24hCount}`
      })
    }
    if (items.length === 0) {
      items.push({
        text: isEn
          ? `${visibleTaskCount} ${pluralEn(visibleTaskCount, 'task')} in view`
          : `当前视图 ${visibleTaskCount} 任务`
      })
    }
  }
  if (bot.agent) {
    items.push({ text: bot.agent, mono: true })
  }
  return items
}

/**
 * Collects low-frequency troubleshooting IDs & technical metadata for the bottom
 * default-collapsed "Technical Details & IDs (N)" drawer section.
 */
export function buildNodeTechDetailRows(
  node: GraphNode,
  options: {
    locale: ResolvedLocale
    taskId?: string
    isContainer?: boolean
  }
): TechDetailRow[] {
  const { locale, taskId, isContainer } = options
  const rows: TechDetailRow[] = []
  const seen = new Set<string>()
  const push = (key: string, label: string, value: string | undefined, copyValue?: string) => {
    const trimmed = value?.trim()
    if (!trimmed || seen.has(key)) return
    seen.add(key)
    rows.push({ key, label, value: trimmed, copyValue: (copyValue ?? trimmed).trim() })
  }

  if (node.dispatchId) {
    push(
      'dispatchId',
      isContainer ? t(locale, 'inspectorMetaLatestDispatch') : t(locale, 'inspectorMetaDispatch'),
      node.dispatchId
    )
  }
  if (node.shortSessionId) {
    push(
      'shortSessionId',
      t(locale, 'inspectorMetaSessionId'),
      node.shortSessionId,
      node.sessionId ?? node.shortSessionId
    )
  } else if (node.sessionId) {
    push('sessionId', t(locale, 'drawerTechSessionId'), node.sessionId)
  }
  if (node.itemUid) {
    push('itemUid', t(locale, 'drawerTechItemUid'), node.itemUid)
  }
  if (node.kind === 'worker' && node.workerCollabMode) {
    push(
      'collabMode',
      t(locale, 'inspectorMetaCollabMode'),
      formatCollabModeLabel(node.workerCollabMode, locale)
    )
  }
  if (node.workerGroupLabel) {
    push('workspaceDir', t(locale, 'drawerTechWorkspaceDir'), node.workerGroupLabel)
  }
  if (node.workspaceId && node.workspaceId !== node.workerGroupLabel) {
    push('workspaceId', t(locale, 'drawerTechWorkspaceId'), node.workspaceId)
  }
  if (node.terminalId) {
    push('terminalId', t(locale, 'drawerTechTerminalId'), node.terminalId)
  }
  if (node.botId) {
    push('botId', t(locale, 'drawerTechBotId'), node.botId)
  }
  if (taskId && taskId !== node.itemUid) {
    push('taskId', t(locale, 'drawerTechTaskId'), taskId)
  }
  return rows
}

export function buildBotTechDetailRows(
  bot: BotSummary,
  locale: ResolvedLocale
): TechDetailRow[] {
  const rows: TechDetailRow[] = []
  const push = (key: string, label: string, value: string | undefined) => {
    const trimmed = value?.trim()
    if (!trimmed) return
    rows.push({ key, label, value: trimmed, copyValue: trimmed })
  }
  push('botId', t(locale, 'drawerTechBotId'), bot.id)
  push('workspaceId', t(locale, 'drawerTechWorkspaceId'), bot.workspaceId)
  push('dirPath', t(locale, 'drawerTechWorkspaceDir'), bot.dirPath)
  push('agent', t(locale, 'inspectorMetaAgent'), bot.agent)
  return rows
}

/**
 * Generates concise Markdown-friendly plain text when clicking "Copy summary".
 */
export function buildNodeSummaryCopyText(
  node: GraphNode,
  options: {
    locale: ResolvedLocale
    items?: readonly WorkerTimelineEntry[]
    stepIndex?: number
  }
): string {
  const { locale, items, stepIndex } = options
  const isEn = locale === 'en'
  const lines: string[] = []
  const prefix =
    node.kind === 'item' && node.itemNumber
      ? `#${node.itemNumber} ${node.title}`
      : stepIndex !== undefined
        ? `${isEn ? `Step #${stepIndex}` : `第 #${stepIndex} 轮`} · ${node.title}`
        : node.title
  lines.push(`${prefix} [${statusLabel(node.status, locale)}]`)

  const meta: string[] = []
  if (node.model) meta.push(node.model)
  if (node.durationMs !== undefined) {
    const d = formatDuration(node.durationMs)
    if (d) meta.push(d)
  }
  if (node.dispatchId) meta.push(`dispatch:${node.dispatchId}`)
  if (meta.length > 0) lines.push(meta.join(' · '))

  if (items && items.length > 0) {
    lines.push('')
    for (const item of items) {
      if (item.kind === 'step') {
        const dur = item.node.durationMs ? ` (${formatDuration(item.node.durationMs)})` : ''
        lines.push(`- #${item.index} ${item.node.title}${dur}`)
      } else {
        const ans = item.node.qaAnswerPreview ? ` → ${item.node.qaAnswerPreview}` : ''
        lines.push(`- [Q&A] ${item.node.title}${ans}`)
      }
    }
  } else {
    if (node.description) {
      lines.push('', node.description.slice(0, 600))
    }
    if (node.summary && node.summary !== node.description) {
      lines.push('', node.summary.slice(0, 600))
    }
  }
  return lines.join('\n')
}

// ==================== Crisp Inline SVG Helpers (Zero Emojis!) ====================

function wideToggleIconSvg(isWide: boolean): string {
  if (isWide) {
    return `<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.5 3.5v9M13.5 8H10.5M2.5 8h5M5.5 5.5 8 8 5.5 10.5"/></svg>`
  }
  return `<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 3.5v9M8 5.5 5.5 8 8 10.5M5.5 8h5.5M2.5 3.5v9"/></svg>`
}

function closeIconSvg(): string {
  return `<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>`
}

function backArrowIconSvg(): string {
  return `<svg viewBox="0 0 16 16" width="12.5" height="12.5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9.8 3.6 5.4 8l4.4 4.4"/></svg>`
}

function externalLinkSvg(size = 12): string {
  return `<svg viewBox="0 0 16 16" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9.5 2.5h4v4M13.5 2.5l-6 6M7 4H3.8A1.3 1.3 0 0 0 2.5 5.3v6.9a1.3 1.3 0 0 0 1.3 1.3h6.9a1.3 1.3 0 0 0 1.3-1.3V9"/></svg>`
}

function copyIconSvg(size = 11.5): string {
  return `<svg viewBox="0 0 16 16" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5.2" y="5.2" width="8.3" height="8.3" rx="1.6"/><path d="M10.8 5.2V3.8A1.3 1.3 0 0 0 9.5 2.5H3.8A1.3 1.3 0 0 0 2.5 3.8v5.7a1.3 1.3 0 0 0 1.3 1.3h1.4"/></svg>`
}

function chevronDownSvg(open: boolean): string {
  return `<svg class="d-chevron ${open ? 'is-open' : ''}" viewBox="0 0 16 16" width="12.5" height="12.5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.2 6.2 8 10l3.8-3.8"/></svg>`
}

// ==================== Step-Level Navigation Target Resolver ====================

export interface DrawerNavigationTarget {
  workspaceId?: string
  workspaceAvailable: boolean
  workspaceLabel?: string
  terminalId?: string
  dispatchId?: string
  sessionId?: string
  paneKey?: string
  stepIndex?: number
  stepTitle?: string
  stepKeyword?: string
  sameSessionStepCount: number
  boundToExpandedStep: boolean
  canFocusTerminal: boolean
  terminalDisabled: boolean
}

function resolveStepSessionGroupKey(node: GraphNode): string | undefined {
  return node.sessionId || node.workerSessionKey || node.paneKey || node.terminalId
}

/**
 * Resolves the exact workspace/terminal navigation target for the currently active drawer state:
 * - In a Worker Container drawer with an accordion-expanded step, binds strictly to THAT expanded step.
 * - In a drilled-in single step drawer, binds strictly to THAT drilled step.
 * - Otherwise binds to the inspected node itself.
 */
export function resolveDrawerNavigationTarget(params: {
  node: GraphNode
  isContainer?: boolean
  items?: readonly WorkerTimelineEntry[]
  expandedStepId?: string | null
  parentContainer?: GraphNode
  stepIndex?: number
}): DrawerNavigationTarget {
  const { node, isContainer, items, expandedStepId, parentContainer, stepIndex } = params
  const containerItemsList: readonly WorkerTimelineEntry[] = isContainer
    ? (items ??
      (node.allContainerItems ?? node.containerItems ?? []).filter(
        (i): i is WorkerTimelineEntry => i.kind !== 'collapsed_group'
      ))
    : parentContainer
      ? (parentContainer.allContainerItems ?? parentContainer.containerItems ?? []).filter(
          (i): i is WorkerTimelineEntry => i.kind !== 'collapsed_group'
        )
      : []

  const stepEntries = containerItemsList.filter(
    (i): i is Extract<WorkerTimelineEntry, { kind: 'step' }> => i.kind === 'step'
  )

  let targetNode = node
  let resolvedStepIndex = stepIndex
  let boundToExpandedStep = false

  if (isContainer && expandedStepId) {
    const expanded = stepEntries.find((s) => s.nodeId === expandedStepId)
    if (expanded) {
      targetNode = expanded.node
      resolvedStepIndex = expanded.index
      boundToExpandedStep = true
    }
  }

  const targetSessionKey = resolveStepSessionGroupKey(targetNode)
  let sameSessionStepCount = 1
  if (stepEntries.length > 0 && targetSessionKey) {
    const matchingSteps = stepEntries.filter(
      (s) => resolveStepSessionGroupKey(s.node) === targetSessionKey
    ).length
    if (matchingSteps > 0) sameSessionStepCount = matchingSteps
  } else if (isContainer && (node.workerStepsCount ?? 0) > 1 && (node.workerSessions?.length ?? 1) <= 1) {
    sameSessionStepCount = node.workerStepsCount ?? 1
  }

  const workspaceAvailable = targetNode.workspaceAvailable !== false
  const canFocusTerminal = Boolean(
    targetNode.terminalId || targetNode.paneKey || targetNode.sessionId
  )
  const terminalDisabled = !workspaceAvailable && targetNode.status !== 'working'
  const stepKeyword =
    targetNode.stepLocateKeyword ??
    extractStepLocateKeyword({
      spec: targetNode.description,
      title: targetNode.title,
      dispatchId: targetNode.dispatchId
    })

  return {
    workspaceId: targetNode.workspaceId,
    workspaceAvailable,
    workspaceLabel:
      targetNode.workerGroupLabel ?? extractWorkspaceDisplayName(targetNode.workspaceId),
    terminalId: targetNode.terminalId,
    dispatchId: targetNode.dispatchId,
    sessionId: targetNode.sessionId,
    paneKey: targetNode.paneKey,
    stepIndex: resolvedStepIndex,
    stepTitle: targetNode.title,
    stepKeyword,
    sameSessionStepCount,
    boundToExpandedStep,
    canFocusTerminal,
    terminalDisabled
  }
}

/**
 * Emits clean `data-nav*` HTML attributes for workspace or step-level terminal buttons.
 */
export function buildDrawerNavButtonAttrs(
  kind: 'workspace' | 'terminal',
  target: DrawerNavigationTarget
): string {
  const parts: string[] = [`data-nav="${kind}"`]
  if (target.workspaceId) parts.push(`data-workspace-id="${escapeHtml(target.workspaceId)}"`)
  if (kind === 'terminal') {
    if (target.terminalId) parts.push(`data-terminal-id="${escapeHtml(target.terminalId)}"`)
    if (target.dispatchId) parts.push(`data-dispatch-id="${escapeHtml(target.dispatchId)}"`)
    if (target.sessionId) parts.push(`data-session-id="${escapeHtml(target.sessionId)}"`)
    if (target.paneKey) parts.push(`data-pane-key="${escapeHtml(target.paneKey)}"`)
    if (target.stepIndex !== undefined) parts.push(`data-step-index="${target.stepIndex}"`)
    if (target.stepTitle) parts.push(`data-step-title="${escapeHtml(target.stepTitle)}"`)
    if (target.stepKeyword) parts.push(`data-step-keyword="${escapeHtml(target.stepKeyword)}"`)
    if (target.sameSessionStepCount > 1) {
      parts.push(`data-same-session-steps="${target.sameSessionStepCount}"`)
    }
  }
  return parts.join(' ')
}

// ==================== Drawer Header Renderer ====================

export interface DrawerActionButton {
  label: string
  primary?: boolean
  attrs: string
  iconHtml?: string
  disabled?: boolean
  title?: string
}

export interface DrawerHeaderParams {
  locale: ResolvedLocale
  eyebrowText: string
  backButton?: { label: string; targetNodeId: string }
  title: string
  statusText: string
  statusTone: NodeStatus | 'snoozed' | 'linked'
  metaItems: readonly MetaRibbonDatum[]
  actions: readonly DrawerActionButton[]
  drawerWidth: number
}

export function renderDrawerHeaderHtml(params: DrawerHeaderParams): string {
  const { locale, eyebrowText, backButton, title, statusText, statusTone, metaItems, actions, drawerWidth } = params
  const wide = isWideDrawerWidth(drawerWidth)
  const wideTitle = wide ? t(locale, 'drawerWideCollapseTitle') : t(locale, 'drawerWideExpandTitle')

  const eyebrowHtml = backButton
    ? `
      <div class="d-eyebrow">
        <button type="button" class="d-back-btn" data-drawer-back="${escapeHtml(backButton.targetNodeId)}">
          ${backArrowIconSvg()}
          <span>${escapeHtml(backButton.label)}</span>
        </button>
        <span class="d-eyebrow-sep" aria-hidden="true">/</span>
        <span class="d-eyebrow-tail">${escapeHtml(eyebrowText)}</span>
      </div>
    `
    : `<div class="d-eyebrow"><span class="d-eyebrow-tail">${escapeHtml(eyebrowText)}</span></div>`

  const statusIconHtml =
    statusTone === 'snoozed'
      ? renderSemanticSvg('status_snoozed', { size: 12 })
      : statusTone === 'linked'
        ? renderSemanticSvg('cross_sync', { size: 12 })
        : renderStatusIcon(statusTone, { size: 12, animate: statusTone === 'working' })

  const metaHtml =
    metaItems.length > 0
      ? `<div class="meta-ribbon">${metaItems
          .map((m, idx) => {
            const sep = idx > 0 ? '<span class="meta-sep" aria-hidden="true">·</span>' : ''
            const inner = m.mono
              ? `<span class="meta-mono">${escapeHtml(m.text)}</span>`
              : m.strong
                ? `<strong>${escapeHtml(m.text)}</strong>`
                : `<span>${escapeHtml(m.text)}</span>`
            return `${sep}<span class="meta-datum">${inner}</span>`
          })
          .join('')}</div>`
      : ''

  const actionsHtml =
    actions.length > 0
      ? `<div class="d-actions-row">${actions
          .map(
            (a) =>
              `<button type="button" class="${a.primary ? 'd-btn-primary' : 'd-btn-ghost'}" ${a.attrs}${a.title ? ` title="${escapeHtml(a.title)}"` : ''}${a.disabled ? ' disabled' : ''}>${a.iconHtml ?? ''}<span>${escapeHtml(a.label)}</span></button>`
          )
          .join('')}</div>`
      : ''

  return `
    <div class="d-header-top">
      ${eyebrowHtml}
      <div class="d-header-tools">
        <button type="button"
                id="btn-drawer-wide-toggle"
                class="d-icon-btn ${wide ? 'active' : ''}"
                data-drawer-wide-toggle="true"
                aria-pressed="${String(wide)}"
                title="${escapeHtml(wideTitle)}"
                aria-label="${escapeHtml(wideTitle)}">${wideToggleIconSvg(wide)}</button>
        <button type="button"
                id="btn-close-inspector"
                class="d-icon-btn"
                data-drawer-close="true"
                title="${escapeHtml(t(locale, 'inspectorCloseTitle'))}"
                aria-label="${escapeHtml(t(locale, 'inspectorCloseTitle'))}">${closeIconSvg()}</button>
      </div>
    </div>
    <div class="d-title-row">
      <h3 class="d-title">${escapeHtml(title)}</h3>
      <span id="insp-status" class="status-pill d-status-pill" data-status="${escapeHtml(statusTone)}">
        ${statusIconHtml}
        <span>${escapeHtml(statusText)}</span>
      </span>
    </div>
    ${metaHtml}
    ${actionsHtml}
    <div id="insp-feedback" class="insp-feedback" hidden></div>
  `
}

// ==================== Bottom Default-Collapsed Technical Details ====================

export function renderTechDetailsSectionHtml(
  rows: readonly TechDetailRow[],
  open: boolean,
  locale: ResolvedLocale
): string {
  if (rows.length === 0) return ''
  const isEn = locale === 'en'
  const countSuffix = isEn ? ` (${rows.length})` : `（${rows.length} 项）`
  return `
    <section class="d-tech-details ${open ? 'open' : ''}" data-tech-details="true">
      <button type="button"
              class="d-tech-toggle"
              data-drawer-tech-toggle="true"
              aria-expanded="${String(open)}">
        <span>${escapeHtml(t(locale, 'drawerTechDetailsTitle') + countSuffix)}</span>
        ${chevronDownSvg(open)}
      </button>
      <div class="d-tech-grid" ${open ? '' : 'hidden'}>
        ${rows
          .map(
            (r) => `
              <div class="d-tech-row">
                <span class="d-tech-k">${escapeHtml(r.label)}</span>
                <span class="d-tech-v">
                  <span title="${escapeHtml(r.copyValue)}">${escapeHtml(r.value)}</span>
                  <button type="button"
                          class="d-copy-btn"
                          data-copy-text="${escapeHtml(r.copyValue)}">${escapeHtml(t(locale, 'drawerCopy'))}</button>
                </span>
              </div>
            `
          )
          .join('')}
      </div>
    </section>
  `
}

// ==================== Shared Sub-Section Renderers ====================

export function renderMrCardsHtml(
  node: GraphNode,
  locale: ResolvedLocale,
  options?: { heading?: string }
): string {
  const httpLinks = node.links.filter((l) => isHttpUrl(l.ref))
  if (httpLinks.length === 0) return ''
  const heading = options?.heading
  return `
    <section class="d-section">
      ${heading ? `<div class="d-section-bar"><span class="d-section-label">${escapeHtml(heading)} (${httpLinks.length})</span></div>` : ''}
      <div class="d-mr-list">
        ${httpLinks
          .map((lnk) => {
            const validated = validateExternalHttpUrl(lnk.ref)
            const shortUrl = validated.ok ? validated.displayHostPath : lnk.ref
            return `
              <div class="d-mr-card">
                <div class="d-mr-top">
                  <span class="d-mr-title-wrap">
                    <span class="d-mr-ico">${renderSemanticSvg('node_pr_merge', { size: 13.5 })}</span>
                    <span class="d-mr-title" title="${escapeHtml(lnk.label)}">${escapeHtml(lnk.label)}</span>
                  </span>
                </div>
                <div class="d-mr-url" title="${escapeHtml(lnk.ref)}">${escapeHtml(shortUrl)}</div>
                <div class="d-mr-actions">
                  <button type="button" class="d-btn-primary d-btn-xs" data-external-url="${escapeHtml(lnk.ref)}">
                    ${externalLinkSvg(11.5)}
                    <span>${escapeHtml(t(locale, 'inspectorOpenInBrowser'))}</span>
                  </button>
                  <button type="button" class="d-btn-ghost d-btn-xs" data-copy-text="${escapeHtml(lnk.ref)}">
                    ${copyIconSvg(11)}
                    <span>${escapeHtml(t(locale, 'drawerCopyLink'))}</span>
                  </button>
                </div>
              </div>
            `
          })
          .join('')}
      </div>
    </section>
  `
}

function renderCrossLinksListHtml(
  node: GraphNode,
  locale: ResolvedLocale,
  canDrillTask: (taskId: string) => boolean
): string {
  if (!node.crossLinks || node.crossLinks.length === 0) return ''
  const isEn = locale === 'en'
  return `
    <section class="d-section">
      <div class="d-section-bar">
        <span class="d-section-label">${escapeHtml(t(locale, 'drawerCrossBotSummaryHeading'))} (${node.crossLinks.length})</span>
      </div>
      <div class="d-rel-list">
        ${node.crossLinks
          .map((cl) => {
            const relWord = crossRelationLabel(cl.kind, locale)
            const countSuffix = cl.count > 1 ? ` ×${cl.count}` : ''
            const replySuffix =
              cl.replyStatus === 'answered'
                ? ' ✓'
                : cl.replyStatus === 'pending'
                  ? isEn
                    ? ' · pending'
                    : ' · 待答'
                  : ''
            const dirTag = isEn
              ? cl.direction === 'incoming'
                ? `${relWord}${countSuffix} ←${replySuffix}`
                : `${relWord}${countSuffix} →${replySuffix}`
              : cl.direction === 'incoming'
                ? `来自${relWord}${countSuffix}${replySuffix}`
                : `${relWord}给${countSuffix}${replySuffix}`
            const titleText = cl.peerTaskNumber
              ? `${cl.peerBotName} · #${cl.peerTaskNumber} ${cl.peerTaskTitle ?? cl.subject}`
              : `${cl.peerBotName} · ${cl.subject}`
            const drillable = Boolean(cl.peerTaskId && canDrillTask(cl.peerTaskId))
            if (drillable) {
              return `
                <button class="d-rel-chip" type="button" data-drill-task="${escapeHtml(cl.peerTaskId!)}" title="${escapeHtml(cl.subject)}">
                  <span class="d-rel-title">${escapeHtml(titleText)}</span>
                  <span class="d-rel-tag">${escapeHtml(dirTag)} →</span>
                </button>
              `
            }
            return `
              <div class="d-rel-chip is-static" title="${escapeHtml(cl.subject)}">
                <span class="d-rel-title">${escapeHtml(titleText)}</span>
                <span class="d-rel-tag">${escapeHtml(dirTag)}</span>
              </div>
            `
          })
          .join('')}
      </div>
    </section>
  `
}

function renderInteractionBannersHtml(node: GraphNode, locale: ResolvedLocale): string {
  const parts: string[] = []
  const midRunList = node.midRunMessages ?? []
  if (midRunList.length > 0) {
    parts.push(`
      <section class="d-section">
        <div class="d-section-bar">
          <span class="d-section-label d-label-with-ico">${renderSemanticSvg('event_mid_msg', { size: 13 })}<span>${escapeHtml(t(locale, 'midRunDrawerHeading'))} (${midRunList.length})</span></span>
        </div>
        <div class="d-event-list">
          ${midRunList
            .map(
              (m) => `
                <div class="d-banner is-midmsg">
                  <div class="d-banner-body">
                    <div class="d-banner-top">
                      <span class="d-banner-title">${escapeHtml(m.subject || m.fromLabel)}</span>
                      <span class="d-banner-meta">
                        <span class="d-pill-mini ${m.delivered ? 'is-ok' : 'is-warn'}">${escapeHtml(m.delivered ? t(locale, 'midRunDelivered') : t(locale, 'midRunQueued'))}</span>
                        <span>${escapeHtml(formatClockTime(m.createdAt))}</span>
                      </span>
                    </div>
                    ${m.bodyPreview ? `<div class="d-banner-sub">${escapeHtml(m.bodyPreview)}</div>` : ''}
                  </div>
                </div>
              `
            )
            .join('')}
        </div>
      </section>
    `)
  }

  const askList = node.workerAsks ?? []
  if (askList.length > 0) {
    parts.push(`
      <section class="d-section">
        <div class="d-section-bar">
          <span class="d-section-label d-label-with-ico">${renderSemanticSvg('event_worker_ask', { size: 13 })}<span>${escapeHtml(t(locale, 'workerAskDrawerHeading'))} (${askList.length})</span></span>
        </div>
        <div class="d-event-list">
          ${askList
            .map((a) => {
              const dur = a.responseDurationMs !== undefined ? formatDuration(a.responseDurationMs) : ''
              return `
                <div class="d-banner is-ask">
                  <div class="d-banner-body">
                    <div class="d-banner-top">
                      <span class="d-banner-title">${escapeHtml(a.questionSubject)}</span>
                      <span class="d-banner-meta">${escapeHtml(formatClockTime(a.createdAt))}${dur ? ` · ${escapeHtml(dur)}` : ''}</span>
                    </div>
                    <div class="d-banner-sub">${escapeHtml(a.questionText)}</div>
                    ${
                      a.answerText
                        ? `<div class="d-ask-reply"><strong>${escapeHtml(t(locale, 'workerAskAnswerTag'))}:</strong> ${escapeHtml(a.answerText)}</div>`
                        : `<div class="d-ask-pending">${escapeHtml(t(locale, 'workerAskWaitingReply'))}</div>`
                    }
                  </div>
                </div>
              `
            })
            .join('')}
        </div>
      </section>
    `)
  }

  const escList = node.escalations ?? []
  if (escList.length > 0) {
    parts.push(`
      <section class="d-section">
        <div class="d-section-bar">
          <span class="d-section-label d-label-with-ico">${renderSemanticSvg(escList.every((e) => e.recovered) ? 'event_recovered' : 'event_escalated', { size: 13 })}<span>${escapeHtml(t(locale, 'escalationDrawerHeading'))} (${escList.length})</span></span>
        </div>
        <div class="d-event-list">
          ${escList
            .map((e) => {
              const recDur =
                e.recoveryDurationMs !== undefined
                  ? `${t(locale, 'escalationRecoveryTime')} ${formatDuration(e.recoveryDurationMs)}`
                  : ''
              return `
                <div class="d-banner ${e.recovered ? 'is-recovered' : 'is-escalated'}">
                  <div class="d-banner-body">
                    <div class="d-banner-top">
                      <span class="d-banner-title">${escapeHtml(e.subject)}</span>
                      <span class="d-banner-meta">
                        <span class="d-pill-mini ${e.recovered ? 'is-ok' : 'is-err'}">${escapeHtml(e.recovered ? t(locale, 'escalationRecoveredBadge') : t(locale, 'escalationActiveBadge'))}</span>
                        <span>${escapeHtml(formatClockTime(e.createdAt))}</span>
                      </span>
                    </div>
                    <div class="d-banner-sub">${escapeHtml(e.reason)}</div>
                    ${recDur ? `<div class="d-banner-foot">${escapeHtml(recDur)}</div>` : ''}
                  </div>
                </div>
              `
            })
            .join('')}
        </div>
      </section>
    `)
  }

  if (node.gateInfo) {
    parts.push(`
      <section class="d-section">
        <div class="d-section-bar">
          <span class="d-section-label d-label-with-ico">${renderSemanticSvg('trigger_gate', { size: 13 })}<span>${escapeHtml(t(locale, 'gateDrawerHeading'))}</span></span>
        </div>
        <div class="d-banner is-gate">
          <div class="d-banner-body">
            <div class="d-banner-top">
              <span class="d-pill-mini ${node.gateInfo.status === 'pending' ? 'is-warn' : 'is-ok'}">${escapeHtml(node.gateInfo.status === 'pending' ? t(locale, 'gateBadgePending') : t(locale, 'gateBadgeResolved'))}</span>
              <span class="d-banner-meta">${escapeHtml(formatClockTime(node.gateInfo.createdAt))}</span>
            </div>
            <div class="d-banner-sub">${escapeHtml(node.gateInfo.question)}</div>
            ${node.gateInfo.resolution ? `<div class="d-banner-foot"><strong>${escapeHtml(t(locale, 'gateResolutionLabel'))}:</strong> ${escapeHtml(node.gateInfo.resolution)}</div>` : ''}
          </div>
        </div>
      </section>
    `)
  }

  if (node.automationInfo) {
    parts.push(`
      <section class="d-section">
        <div class="d-section-bar">
          <span class="d-section-label d-label-with-ico">${renderSemanticSvg('trigger_automation', { size: 13 })}<span>${escapeHtml(t(locale, 'automationDrawerHeading'))}</span></span>
        </div>
        <div class="d-banner is-auto">
          <div class="d-banner-body">
            <div class="d-banner-title">${escapeHtml(node.automationInfo.name)}</div>
            ${node.automationInfo.schedule ? `<div class="d-banner-foot"><strong>${escapeHtml(t(locale, 'automationScheduleLabel'))}:</strong> <code>${escapeHtml(node.automationInfo.schedule)}</code></div>` : ''}
            ${node.automationInfo.nextRunAt ? `<div class="d-banner-foot"><strong>${escapeHtml(t(locale, 'automationNextRunLabel'))}:</strong> ${escapeHtml(formatClockTime(node.automationInfo.nextRunAt))}</div>` : ''}
            ${node.automationInfo.waitNote ? `<div class="d-banner-sub">${escapeHtml(node.automationInfo.waitNote)}</div>` : ''}
          </div>
        </div>
      </section>
    `)
  }

  return parts.join('')
}

function renderRelationsHtml(
  heading: string,
  rows: readonly { edge: GraphEdge; peer: GraphNode }[],
  direction: 'incoming' | 'outgoing',
  taskId: string,
  node: GraphNode,
  locale: ResolvedLocale
): string {
  if (rows.length === 0) return ''
  return `
    <section class="d-section">
      <div class="d-section-bar">
        <span class="d-section-label">${escapeHtml(heading)} (${rows.length})</span>
      </div>
      <div class="d-rel-list">
        ${rows
          .map(({ edge, peer }) => {
            const relText =
              localizeEdgeLabel(edge.kind, edge.label, locale) ?? edgeKindLabel(edge.kind, locale)
            const peerTitle =
              peer.kind === 'item' && peer.itemNumber
                ? `#${peer.itemNumber} ${peer.title}`
                : peer.kind === 'qa'
                  ? `${nodeKindLabel('qa', undefined, undefined, locale)} · ${peer.title}`
                  : peer.title
            const jumpTargetId = peer.kind === 'item' ? taskId : peer.id
            const triggerReply =
              direction === 'incoming' && peer.kind === 'qa'
                ? (node.triggeredByReplySummary ??
                  (peer.qaStatus === 'answered' ? peer.qaAnswerPreview : undefined))
                : undefined
            const isPeerSnoozed = peer.status === 'needs_you' && Boolean(peer.isSnoozed)
            const peerStatus = isPeerSnoozed
              ? 'snoozed'
              : peer.kind === 'qa'
                ? 'needs_you'
                : peer.status
            const peerIcon = isPeerSnoozed
              ? renderSemanticSvg('status_snoozed', { size: 12 })
              : renderStatusIcon(peer.kind === 'qa' ? 'needs_you' : peer.status, 12)
            return `
              <button class="d-rel-chip" type="button" data-jump-node="${escapeHtml(jumpTargetId)}">
                <span class="d-rel-main">
                  <span class="st-ico-wrap" data-status="${escapeHtml(peerStatus)}">${peerIcon}</span>
                  <span class="d-rel-title">${escapeHtml(peerTitle)}</span>
                </span>
                <span class="d-rel-tag">${escapeHtml(relText)}</span>
                ${triggerReply ? `<span class="d-rel-sub">${escapeHtml(t(locale, 'inspectorTriggerReplyLabel') + triggerReply)}</span>` : ''}
              </button>
            `
          })
          .join('')}
      </div>
    </section>
  `
}

function renderQaTranscriptHtml(
  node: GraphNode,
  locale: ResolvedLocale,
  isSnoozedActive: boolean,
  effectiveSnoozedUntil: number | undefined,
  nowMs: number
): string {
  const qaRounds = node.qaRounds ?? []
  if (qaRounds.length === 0) return ''
  const isEn = locale === 'en'
  return `
    <section class="d-section qa-drawer-section">
      <div class="d-section-bar">
        <span class="d-section-label">${escapeHtml(t(locale, 'inspectorQaHeading'))}${qaRounds.length > 1 ? ` (${qaRounds.length})` : ''}</span>
      </div>
      <div class="qa-rounds-list">
        ${qaRounds
          .map((round, idx) => {
            const roundHeading =
              qaRounds.length > 1
                ? isEn
                  ? `Round ${idx + 1}`
                  : `第 ${idx + 1} 轮`
                : t(locale, 'inspectorQaRoundSingle')
            const timeMeta = [
              formatClockTime(round.askedAt),
              round.responseDurationMs !== undefined
                ? isEn
                  ? `Replied in ${formatDuration(round.responseDurationMs)}`
                  : `响应 ${formatDuration(round.responseDurationMs)}`
                : ''
            ]
              .filter(Boolean)
              .join(' · ')
            const promptsHtml =
              round.prompts.length > 1
                ? `<ol class="qa-prompt-ol">${round.prompts.map((p) => `<li>${escapeHtml(p)}</li>`).join('')}</ol>`
                : `<div class="qa-prompt-single">${escapeHtml(round.prompts[0] ?? t(locale, 'qaPopoverFallbackPrompt'))}</div>`
            const trimmedCtx = round.context?.trim() ?? ''
            const showContext = trimmedCtx.length > 0 && trimmedCtx !== (round.prompts[0]?.trim() ?? '')
            const contextHtml = showContext
              ? `<details class="qa-context-details" ${qaRounds.length === 1 || round.status === 'pending' ? 'open' : ''}><summary>${escapeHtml(t(locale, 'inspectorQaContextSummary'))}</summary><div class="qa-context-body">${escapeHtml(trimmedCtx)}</div></details>`
              : ''
            const answerHtml =
              round.status === 'answered'
                ? `<div class="qa-bubble qa-bubble-answer"><div class="qa-bubble-role"><span class="qa-tag qa-tag-a">${escapeHtml(t(locale, 'inspectorQaAnswerTag'))}</span><span>${escapeHtml(t(locale, 'inspectorQaAnswerRole'))}</span>${round.answeredAt ? `<span class="qa-ans-time">${escapeHtml(formatClockTime(round.answeredAt))}</span>` : ''}</div><div class="qa-answer-text">${escapeHtml(round.answerText ?? '')}</div></div>`
                : isSnoozedActive && effectiveSnoozedUntil !== undefined
                  ? `<div class="qa-bubble qa-bubble-pending is-snoozed"><span class="st-ico-wrap" data-status="snoozed">${renderSemanticSvg('status_snoozed', { size: 12.5 })}</span><span>${escapeHtml(formatSnoozeBadgeLabel(effectiveSnoozedUntil, nowMs, locale))}</span></div>`
                  : `<div class="qa-bubble qa-bubble-pending"><span class="st-ico-wrap pulse-amber" data-status="needs_you">${renderStatusIcon('needs_you', 12.5)}</span><span>${escapeHtml(t(locale, 'inspectorQaPending'))}</span></div>`

            return `
              <div class="qa-round-card" data-qa-status="${escapeHtml(round.status)}">
                <div class="qa-round-meta">
                  <span class="qa-round-idx">${escapeHtml(roundHeading)}</span>
                  <span class="qa-round-times">${escapeHtml(timeMeta)}</span>
                </div>
                <div class="qa-bubble qa-bubble-ask">
                  <div class="qa-bubble-role">
                    <span class="qa-tag qa-tag-q">${escapeHtml(t(locale, 'inspectorQaAskTag'))}</span>
                    <span>${escapeHtml(t(locale, 'inspectorQaAskRole'))}</span>
                  </div>
                  ${promptsHtml}
                  ${contextHtml}
                </div>
                ${answerHtml}
              </div>
            `
          })
          .join('')}
      </div>
    </section>
  `
}

// ==================== 1. Worker Container Drawer Body ====================

export function renderWorkerContainerBodyHtml(params: {
  container: GraphNode
  items: readonly WorkerTimelineEntry[]
  viewState: DrawerViewState
  locale: ResolvedLocale
  taskId: string
  incoming: readonly { edge: GraphEdge; peer: GraphNode }[]
  outgoing: readonly { edge: GraphEdge; peer: GraphNode }[]
}): string {
  const { container, items, viewState, locale, taskId, incoming, outgoing } = params
  const isEn = locale === 'en'
  const buckets = countWorkerTimelineBuckets(items)
  const filtered = filterWorkerContainerItems(items, viewState.stepFilter)
  const isPingPong =
    container.workerCollabMode === 'pingpong_handoff' &&
    (container.workerSessions?.length ?? 0) >= 2

  const pills: Array<{ id: DrawerStepFilter; label: string; count: number }> = [
    { id: 'all', label: t(locale, 'drawerFilterAll'), count: buckets.all },
    { id: 'qa', label: t(locale, 'drawerFilterQa'), count: buckets.qa },
    { id: 'events', label: t(locale, 'drawerFilterEvents'), count: buckets.events }
  ]

  const rowsHtml =
    filtered.length > 0
      ? filtered
          .map((item) => {
            const expanded = viewState.expandedStepId === item.nodeId
            if (item.kind === 'step') {
              const s = item.node
              const dur = s.durationMs !== undefined ? formatDuration(s.durationMs) : ''
              const tags: string[] = []
              if (isPingPong && s.workerIndex !== undefined) {
                tags.push(
                  `<span class="d-tag w-slot" data-w-slot="${getWorkerVisualSlot(s.workerIndex, s.workerRole)}">W${s.workerIndex}${s.workerRole === 'review' ? `·${escapeHtml(t(locale, 'workerRoleReview'))}` : ''}</span>`
                )
              }
              if (s.midRunMessages && s.midRunMessages.length > 0) {
                tags.push(
                  `<span class="d-tag msg">${escapeHtml(t(locale, 'midRunBadgePrefix'))} ×${s.midRunMessages.length}</span>`
                )
              }
              if (s.workerAsks && s.workerAsks.length > 0) {
                tags.push(
                  `<span class="d-tag ask">${escapeHtml(t(locale, 'workerAskAnswered'))} ×${s.workerAsks.length}</span>`
                )
              }
              if (s.escalations && s.escalations.length > 0) {
                const allRec = s.escalations.every((e) => e.recovered)
                tags.push(
                  `<span class="d-tag esc">${escapeHtml(allRec ? t(locale, 'escalationRecoveredBadge') : t(locale, 'escalationActiveBadge'))}</span>`
                )
              }
              if (s.isRetry) {
                tags.push(`<span class="d-tag esc">${escapeHtml(t(locale, 'retryBadge'))}</span>`)
              }
              if (s.gateInfo) {
                tags.push(
                  `<span class="d-tag ask">${escapeHtml(s.gateInfo.status === 'pending' ? t(locale, 'gateBadgePending') : t(locale, 'gateBadgeResolved'))}</span>`
                )
              }

              const previewCopy =
                (s.summary && s.summary !== s.title ? s.summary : s.description) || s.title
              const drillLabel = isEn
                ? `View step #${item.index} ${t(locale, 'drawerDrillStepBtn').toLowerCase()} →`
                : `查看第 #${item.index} 轮${t(locale, 'drawerDrillStepBtn')} →`
              const stepNavTarget = resolveDrawerNavigationTarget({
                node: s,
                parentContainer: container,
                stepIndex: item.index
              })
              const stepFocusBtnHtml = stepNavTarget.canFocusTerminal
                ? `<button type="button"
                           class="d-mini-act-btn"
                           ${buildDrawerNavButtonAttrs('terminal', stepNavTarget)}
                           title="${escapeHtml(stepNavTarget.terminalDisabled ? t(locale, 'inspectorTerminalUnavailableTitle') : t(locale, 'inspectorFocusStepTerminalTitle'))}"
                           ${stepNavTarget.terminalDisabled ? 'disabled' : ''}>${escapeHtml(t(locale, 'inspectorFocusStepTerminal'))}</button>`
                : ''
              const stepLocateCopyHtml =
                stepNavTarget.sameSessionStepCount > 1 && stepNavTarget.stepKeyword
                  ? `<button type="button"
                             class="d-mini-act-btn"
                             data-copy-text="${escapeHtml(stepNavTarget.stepKeyword)}"
                             title="${escapeHtml(t(locale, 'inspectorCopyLocateKeywordTitle'))}">${escapeHtml(t(locale, 'inspectorCopyLocateKeyword'))}</button>`
                  : ''

              return `
                <div class="d-trow ${expanded ? 'expanded' : ''}" data-step-row="${escapeHtml(item.nodeId)}">
                  <button type="button"
                          class="d-trow-main"
                          data-drawer-step-toggle="${escapeHtml(item.nodeId)}"
                          aria-expanded="${String(expanded)}"
                          title="${escapeHtml(t(locale, 'drawerStepAccordionHint'))}">
                    <span class="d-trow-icon" data-status="${escapeHtml(s.status)}">${renderStatusIcon(s.status, 13)}</span>
                    <span class="d-trow-content">
                      <span class="d-trow-head">
                        <span class="d-trow-title"><span class="d-trow-num">#${item.index}</span> ${escapeHtml(s.title)}</span>
                        ${dur ? `<span class="d-trow-dur">${escapeHtml(dur)}</span>` : ''}
                      </span>
                      ${tags.length > 0 ? `<span class="d-trow-meta">${tags.join('')}</span>` : ''}
                    </span>
                  </button>
                  <div class="d-trow-expand" ${expanded ? '' : 'hidden'}>
                    <div class="d-trow-preview">${escapeHtml(previewCopy.slice(0, 260))}</div>
                    <div class="d-trow-actions">
                      <button type="button"
                              class="d-drill-link"
                              data-drawer-drill-step="${escapeHtml(item.nodeId)}"
                              data-drawer-container-id="${escapeHtml(container.id)}">${escapeHtml(drillLabel)}</button>
                      ${stepFocusBtnHtml || stepLocateCopyHtml ? `<span class="d-trow-quick-btns">${stepFocusBtnHtml}${stepLocateCopyHtml}</span>` : ''}
                    </div>
                  </div>
                </div>
              `
            }

            // Inter-round Q&A row
            const q = item.node
            const roundsCnt = q.qaRounds?.length ?? q.eventCount ?? 1
            const isPending = (q.qaStatus ?? (q.status === 'needs_you' ? 'pending' : 'answered')) === 'pending'
            const qaBadge = isEn
              ? roundsCnt > 1
                ? `Q&A ×${roundsCnt}`
                : 'Q&A'
              : roundsCnt > 1
                ? `拍板 ×${roundsCnt}`
                : '拍板'
            const qaPreview = q.qaAnswerPreview || q.qaQuestionPreview || q.summary || q.title
            const drillLabel = isEn ? 'View full Q&A transcript →' : '查看完整问答拍板记录 →'
            return `
              <div class="d-trow is-qa ${expanded ? 'expanded' : ''}" data-step-row="${escapeHtml(item.nodeId)}">
                <button type="button"
                        class="d-trow-main"
                        data-drawer-step-toggle="${escapeHtml(item.nodeId)}"
                        aria-expanded="${String(expanded)}">
                  <span class="d-trow-icon" data-status="${isPending ? 'needs_you' : 'done'}">${renderSemanticSvg(q.isSnoozed ? 'status_snoozed' : 'event_decision_seal', { size: 13 })}</span>
                  <span class="d-trow-content">
                    <span class="d-trow-head">
                      <span class="d-trow-title">${escapeHtml(q.title)}</span>
                      <span class="d-trow-dur">${escapeHtml(qaBadge)}</span>
                    </span>
                    ${q.qaAnswerPreview ? `<span class="d-trow-qa-ans">${escapeHtml(q.qaAnswerPreview.slice(0, 120))}</span>` : ''}
                  </span>
                </button>
                <div class="d-trow-expand" ${expanded ? '' : 'hidden'}>
                  <div class="d-trow-preview">${escapeHtml(qaPreview.slice(0, 260))}</div>
                  <button type="button"
                          class="d-drill-link"
                          data-drawer-drill-step="${escapeHtml(item.nodeId)}"
                          data-drawer-container-id="${escapeHtml(container.id)}">${escapeHtml(drillLabel)}</button>
                </div>
              </div>
            `
          })
          .join('')
      : `<div class="d-empty-inline">${escapeHtml(t(locale, 'drawerFilterEmpty'))}</div>`

  const techRows = buildNodeTechDetailRows(container, { locale, taskId, isContainer: true })

  return `
    <section class="d-section">
      <div class="d-section-bar">
        <span class="d-section-label">${escapeHtml(t(locale, 'drawerTimelineLabel'))}</span>
        <div class="d-filter-pills" role="tablist">
          ${pills
            .map(
              (p) => `
                <button type="button"
                        class="d-fpill ${viewState.stepFilter === p.id ? 'active' : ''} ${p.id !== 'all' && p.count > 0 ? 'has-count' : ''}"
                        role="tab"
                        aria-selected="${String(viewState.stepFilter === p.id)}"
                        data-drawer-step-filter="${p.id}">
                  <span>${escapeHtml(p.label)}</span>
                  ${p.count > 0 ? `<span class="d-fpill-cnt">${p.count}</span>` : ''}
                </button>
              `
            )
            .join('')}
        </div>
      </div>
      <div class="d-timeline-list">${rowsHtml}</div>
    </section>
    ${renderRelationsHtml(t(locale, 'inspectorUpstreamHeading'), incoming, 'incoming', taskId, container, locale)}
    ${renderRelationsHtml(t(locale, 'inspectorDownstreamHeading'), outgoing, 'outgoing', taskId, container, locale)}
    ${renderTechDetailsSectionHtml(techRows, viewState.techOpen, locale)}
  `
}

// ==================== 2. Item (Task Card) Drawer Body ====================

export function renderItemDrawerBodyHtml(params: {
  node: GraphNode
  locale: ResolvedLocale
  taskId: string
  nowMs: number
  isSnoozedActive: boolean
  effectiveSnoozedUntil?: number
  effectiveSnoozedAt?: number
  quickDecisionHtml: string
  incoming: readonly { edge: GraphEdge; peer: GraphNode }[]
  outgoing: readonly { edge: GraphEdge; peer: GraphNode }[]
  canDrillTask: (taskId: string) => boolean
  techOpen: boolean
}): string {
  const {
    node,
    locale,
    taskId,
    nowMs,
    isSnoozedActive,
    effectiveSnoozedUntil,
    effectiveSnoozedAt,
    quickDecisionHtml,
    incoming,
    outgoing,
    canDrillTask,
    techOpen
  } = params

  const snoozeBannerHtml =
    isSnoozedActive && effectiveSnoozedUntil !== undefined
      ? `
        <section class="d-banner is-snooze" role="note" aria-label="${escapeHtml(t(locale, 'snoozedDrawerTitlePrefix'))}">
          <span class="d-banner-ico" data-status="snoozed">${renderSemanticSvg('status_snoozed', { size: 15 })}</span>
          <div class="d-banner-body">
            <div class="d-banner-top">
              <span class="d-banner-title">${escapeHtml(t(locale, 'snoozedDrawerTitlePrefix'))} · ${escapeHtml(formatSnoozeUntilFull(effectiveSnoozedUntil))}</span>
              <span class="d-snooze-cd">${escapeHtml(formatSnoozeCountdown(effectiveSnoozedUntil, nowMs, locale))}</span>
            </div>
            <div class="d-banner-sub">${effectiveSnoozedAt ? `${escapeHtml(t(locale, 'snoozedSetAtPrefix'))} ${escapeHtml(formatClockTime(effectiveSnoozedAt))} · ` : ''}${escapeHtml(t(locale, 'snoozedDrawerActionHint'))}</div>
          </div>
        </section>
      `
      : ''

  const proseBlocks: string[] = []
  if (node.doneMeans) {
    proseBlocks.push(
      `<section class="d-prose-block"><h4>${escapeHtml(t(locale, 'inspectorDoneMeans'))}</h4><div class="d-prose-text">${escapeHtml(node.doneMeans)}</div></section>`
    )
  }
  if (node.description && node.description !== node.summary) {
    proseBlocks.push(
      `<section class="d-prose-block"><h4>${escapeHtml(t(locale, 'inspectorDescription'))}</h4><div class="d-prose-text">${escapeHtml(node.description)}</div></section>`
    )
  }
  if (node.summary) {
    proseBlocks.push(
      `<section class="d-prose-block"><h4>${escapeHtml(t(locale, 'inspectorSummaryHeading'))}</h4><div class="d-prose-text">${escapeHtml(node.summary)}</div></section>`
    )
  }

  const timelineHtml =
    node.timeline.length > 0
      ? `
        <section class="d-section">
          <div class="d-section-bar">
            <span class="d-section-label">${escapeHtml(t(locale, 'inspectorTimelineHeading'))} (${node.timeline.length})</span>
          </div>
          <div class="timeline">
            ${[...node.timeline]
              .reverse()
              .slice(0, 18)
              .map(
                (entry) => `
                  <div class="tl-item">
                    <div class="tl-head">
                      <span class="tl-actor">${escapeHtml(localizeActorLabel(entry.actorLabel, locale))}</span>
                      <span class="tl-time">${escapeHtml(formatClockTime(entry.at))}</span>
                    </div>
                    <div class="tl-summary">${escapeHtml(localizeTimelineSummary(entry, locale))}</div>
                    ${entry.detail ? `<div class="tl-detail">${escapeHtml(entry.detail)}</div>` : ''}
                  </div>
                `
              )
              .join('')}
          </div>
        </section>
      `
      : ''

  const techRows = buildNodeTechDetailRows(node, { locale, taskId })

  return `
    ${snoozeBannerHtml}
    ${quickDecisionHtml}
    ${renderInteractionBannersHtml(node, locale)}
    ${renderCrossLinksListHtml(node, locale, canDrillTask)}
    ${renderMrCardsHtml(node, locale, { heading: t(locale, 'drawerLinkedMrHeading') })}
    ${proseBlocks.join('')}
    ${renderRelationsHtml(t(locale, 'inspectorDownstreamHeading'), outgoing, 'outgoing', taskId, node, locale)}
    ${renderRelationsHtml(t(locale, 'inspectorUpstreamHeading'), incoming, 'incoming', taskId, node, locale)}
    ${timelineHtml}
    ${renderTechDetailsSectionHtml(techRows, techOpen, locale)}
  `
}

// ==================== 3. Single / Drilled Step & Generic Node Drawer Body ====================

export function renderSingleNodeDrawerBodyHtml(params: {
  node: GraphNode
  locale: ResolvedLocale
  taskId: string
  nowMs: number
  isSnoozedActive: boolean
  effectiveSnoozedUntil?: number
  effectiveSnoozedAt?: number
  quickDecisionHtml: string
  incoming: readonly { edge: GraphEdge; peer: GraphNode }[]
  outgoing: readonly { edge: GraphEdge; peer: GraphNode }[]
  canDrillTask: (taskId: string) => boolean
  techOpen: boolean
}): string {
  const {
    node,
    locale,
    taskId,
    nowMs,
    isSnoozedActive,
    effectiveSnoozedUntil,
    effectiveSnoozedAt,
    quickDecisionHtml,
    incoming,
    outgoing,
    canDrillTask,
    techOpen
  } = params

  const isLinkMilestone = node.milestoneKind === 'link'
  const isWorker = node.kind === 'worker'
  const isQa = node.kind === 'qa'

  const snoozeBannerHtml =
    isSnoozedActive && effectiveSnoozedUntil !== undefined
      ? `
        <section class="d-banner is-snooze" role="note" aria-label="${escapeHtml(t(locale, 'snoozedDrawerTitlePrefix'))}">
          <span class="d-banner-ico" data-status="snoozed">${renderSemanticSvg('status_snoozed', { size: 15 })}</span>
          <div class="d-banner-body">
            <div class="d-banner-top">
              <span class="d-banner-title">${escapeHtml(t(locale, 'snoozedDrawerTitlePrefix'))} · ${escapeHtml(formatSnoozeUntilFull(effectiveSnoozedUntil))}</span>
              <span class="d-snooze-cd">${escapeHtml(formatSnoozeCountdown(effectiveSnoozedUntil, nowMs, locale))}</span>
            </div>
            <div class="d-banner-sub">${effectiveSnoozedAt ? `${escapeHtml(t(locale, 'snoozedSetAtPrefix'))} ${escapeHtml(formatClockTime(effectiveSnoozedAt))} · ` : ''}${escapeHtml(t(locale, 'snoozedDrawerActionHint'))}</div>
          </div>
        </section>
      `
      : ''

  // MR / PR Output Drawer: structured MR cards right on first screen!
  if (isLinkMilestone) {
    const techRows = buildNodeTechDetailRows(node, { locale, taskId })
    return `
      ${renderMrCardsHtml(node, locale)}
      ${node.summary ? `<section class="d-prose-block"><h4>${escapeHtml(t(locale, 'inspectorSummaryHeading'))}</h4><div class="d-prose-text">${escapeHtml(node.summary)}</div></section>` : ''}
      ${renderRelationsHtml(t(locale, 'inspectorUpstreamHeading'), incoming, 'incoming', taskId, node, locale)}
      ${renderRelationsHtml(t(locale, 'inspectorDownstreamHeading'), outgoing, 'outgoing', taskId, node, locale)}
      ${renderTechDetailsSectionHtml(techRows, techOpen, locale)}
    `
  }

  const proseBlocks: string[] = []
  if (isWorker) {
    if (node.description) {
      proseBlocks.push(
        `<section class="d-prose-block"><h4>${escapeHtml(t(locale, 'drawerDispatchPromptHeading'))}</h4><div class="d-prose-text">${escapeHtml(node.description)}</div></section>`
      )
    }
    if (node.summary && node.summary !== node.description) {
      proseBlocks.push(
        `<section class="d-prose-block"><h4>${escapeHtml(t(locale, 'drawerResultSummaryHeading'))}</h4><div class="d-prose-text">${escapeHtml(node.summary)}</div></section>`
      )
    }
  } else {
    if (node.doneMeans) {
      proseBlocks.push(
        `<section class="d-prose-block"><h4>${escapeHtml(t(locale, 'inspectorDoneMeans'))}</h4><div class="d-prose-text">${escapeHtml(node.doneMeans)}</div></section>`
      )
    }
    if (node.description && node.description !== node.summary) {
      proseBlocks.push(
        `<section class="d-prose-block"><h4>${escapeHtml(t(locale, 'inspectorDescription'))}</h4><div class="d-prose-text">${escapeHtml(node.description)}</div></section>`
      )
    }
    if (node.summary && !isQa) {
      proseBlocks.push(
        `<section class="d-prose-block"><h4>${escapeHtml(t(locale, 'inspectorSummaryHeading'))}</h4><div class="d-prose-text">${escapeHtml(node.summary)}</div></section>`
      )
    }
  }

  const techRows = buildNodeTechDetailRows(node, { locale, taskId })

  return `
    ${snoozeBannerHtml}
    ${quickDecisionHtml}
    ${renderInteractionBannersHtml(node, locale)}
    ${isQa ? renderQaTranscriptHtml(node, locale, isSnoozedActive, effectiveSnoozedUntil, nowMs) : ''}
    ${proseBlocks.join('')}
    ${renderMrCardsHtml(node, locale, { heading: t(locale, 'drawerLinkedMrHeading') })}
    ${renderCrossLinksListHtml(node, locale, canDrillTask)}
    ${renderRelationsHtml(t(locale, 'inspectorUpstreamHeading'), incoming, 'incoming', taskId, node, locale)}
    ${renderRelationsHtml(t(locale, 'inspectorDownstreamHeading'), outgoing, 'outgoing', taskId, node, locale)}
    ${renderTechDetailsSectionHtml(techRows, techOpen, locale)}
  `
}

// ==================== 4. Bot Swimlane Drawer Body ====================

export function renderBotDrawerBodyHtml(params: {
  bot: BotSummary
  visibleTasks: readonly BotTaskBrief[]
  expandedTaskIds: ReadonlySet<string>
  collaborations: readonly BotCollaborationEdge[]
  isLinkedOnly: boolean
  locale: ResolvedLocale
  nowMs: number
  canDrillTask: (taskId: string) => boolean
  techOpen: boolean
}): string {
  const {
    bot,
    visibleTasks,
    expandedTaskIds,
    collaborations,
    isLinkedOnly,
    locale,
    nowMs,
    canDrillTask,
    techOpen
  } = params
  const isEn = locale === 'en'

  const tasksSectionHtml =
    visibleTasks.length > 0
      ? `
        <section class="d-section">
          <div class="d-section-bar">
            <span class="d-section-label">${escapeHtml(t(locale, 'drawerCurrentViewTasksHeading'))} (${visibleTasks.length})</span>
          </div>
          <div class="d-rel-list">
            ${visibleTasks
              .map((tItem) => {
                const isExp = expandedTaskIds.has(tItem.taskId)
                const isSnoozed =
                  tItem.status === 'needs_you' &&
                  Boolean(tItem.isSnoozed) &&
                  typeof tItem.snoozedUntil === 'number'
                const tag = isExp
                  ? `${t(locale, 'taskExpandedBtn')} →`
                  : isSnoozed && tItem.snoozedUntil !== undefined
                    ? `${formatSnoozeBadgeLabel(tItem.snoozedUntil, nowMs, locale)} →`
                    : `${statusLabel(tItem.status, locale)} →`
                const iconStatus = isSnoozed ? 'snoozed' : tItem.status
                const iconHtml = isSnoozed
                  ? renderSemanticSvg('status_snoozed', { size: 12.5 })
                  : renderStatusIcon(tItem.status, 12.5)
                return `
                  <button class="d-rel-chip" type="button" data-drill-task="${escapeHtml(tItem.taskId)}">
                    <span class="d-rel-main">
                      <span class="st-ico-wrap" data-status="${escapeHtml(iconStatus)}">${iconHtml}</span>
                      <span class="d-rel-title">${escapeHtml(tItem.number ? `#${tItem.number} ${tItem.title}` : tItem.title)}</span>
                    </span>
                    <span class="d-rel-tag">${escapeHtml(tag)}</span>
                  </button>
                `
              })
              .join('')}
          </div>
        </section>
      `
      : `<div class="d-empty-inline">${escapeHtml(isLinkedOnly ? t(locale, 'drawerNoVisibleTasksLinked') : t(locale, 'drawerNoVisibleTasks'))}</div>`

  const collabsHtml =
    collaborations.length > 0
      ? `
        <section class="d-section">
          <div class="d-section-bar">
            <span class="d-section-label">${escapeHtml(t(locale, 'drawerCrossBotSummaryHeading'))} (${collaborations.length})</span>
          </div>
          <div class="d-rel-list">
            ${collaborations
              .map((c) => {
                const isOut = c.fromBotId === bot.id
                const peerName = isOut ? c.toBotName : c.fromBotName
                const relLabel = crossRelationLabel(c.kind, locale)
                const cnt = c.count > 1 ? ` ×${c.count}` : ''
                const dirText = isEn
                  ? isOut
                    ? `${relLabel}${cnt} → ${peerName}`
                    : `${relLabel}${cnt} ← ${peerName}`
                  : isOut
                    ? `${relLabel}${cnt} → ${peerName}`
                    : `来自 ${peerName} · ${relLabel}${cnt}`
                const targetTask = c.primaryTaskId && canDrillTask(c.primaryTaskId) ? c.primaryTaskId : ''
                return targetTask
                  ? `
                    <button class="d-rel-chip" type="button" data-drill-task="${escapeHtml(targetTask)}">
                      <span class="d-rel-title">${escapeHtml(c.latestSubject)}</span>
                      <span class="d-rel-tag">${escapeHtml(dirText)}</span>
                    </button>
                  `
                  : `
                    <div class="d-rel-chip is-static">
                      <span class="d-rel-title">${escapeHtml(c.latestSubject)}</span>
                      <span class="d-rel-tag">${escapeHtml(dirText)}</span>
                    </div>
                  `
              })
              .join('')}
          </div>
        </section>
      `
      : ''

  const techRows = buildBotTechDetailRows(bot, locale)

  return `
    ${tasksSectionHtml}
    ${collabsHtml}
    ${renderTechDetailsSectionHtml(techRows, techOpen, locale)}
  `
}
