export type TimeRange = 'active_24h' | 'active' | 'today' | '7d' | '30d' | 'all'
export type ThemeOverride = 'auto' | 'dark' | 'light'
export type LanguagePref = 'auto' | 'zh-CN' | 'en'
export type ResolvedLocale = 'zh-CN' | 'en'
export type CanvasViewMode = 'task' | 'topology'
export type WorkerGroupingMode = 'grouped' | 'flat'
export type SpineWrapMode = 'none' | 'decision' | 'viewport'
export type QaDisplayMode = 'compact' | 'expanded'

export type FilterStatusKey = 'working' | 'needs_you' | 'snoozed' | 'waiting' | 'done'
export type FilterFeatureKey = 'has_mr' | 'has_cross_bot' | 'has_qa'

export interface GraphFilterState {
  statuses: FilterStatusKey[]
  botIds: string[]
  features: FilterFeatureKey[]
  hideIdleBots: boolean
}

export type CrossBotRelationKind = 'handoff' | 'sync_back' | 'question' | 'cross_chat'

export type NodeStatus =
  | 'working'
  | 'needs_you'
  | 'waiting'
  | 'planned'
  | 'done'
  | 'failed'
  | 'canceled'
  | 'idle'

export type GraphNodeKind = 'bot' | 'item' | 'milestone' | 'worker' | 'subagent' | 'cross_bot' | 'qa'

export type MilestoneKind =
  | 'created'
  | 'worker'
  | 'needs_you'
  | 'waiting'
  | 'link'
  | 'automation'
  | 'gate'
  | 'summary'
  | 'done'
  | 'canceled'
  | 'comment'

export type GraphEdgeKind =
  | 'owns'
  | 'flow'
  | 'follow_up'
  | 'retry'
  | 'sub_worker'
  | 'subagent'
  | 'cross_bot_handoff'
  | 'cross_bot_sync'
  | 'cross_bot_question'

export interface TimelineEntry {
  id: string
  kind: string
  actorLabel: string
  summary: string
  detail?: string
  at: number
}

export interface ExternalLinkRef {
  kind: 'pr' | 'url' | 'automation' | 'file' | 'dispatch'
  ref: string
  label: string
}

export interface CrossBotLinkRef {
  direction: 'incoming' | 'outgoing'
  kind: CrossBotRelationKind
  peerBotId: string
  peerBotName: string
  peerTaskId?: string
  peerTaskNumber?: number
  peerTaskTitle?: string
  subject: string
  count: number
  at: number
  replyStatus?: 'answered' | 'pending'
}

export interface DecisionOption {
  label: string
  detail?: string
  recommended?: boolean
}

export interface PendingDecisionQuestion {
  questionId?: string
  questionText: string
  options: DecisionOption[]
  multiSelect?: boolean
}

export interface PendingDecision {
  itemNumber?: number
  botName: string
  questionId?: string
  questionText: string
  contextText?: string
  options: DecisionOption[]
  multiSelect: boolean
  gateId?: string
  questions?: PendingDecisionQuestion[]
}

export interface QaRound {
  askEventId: string
  prompts: string[]
  context?: string
  askedAt: number
  status: 'answered' | 'pending'
  answerEventId?: string
  answerText?: string
  answeredAt?: number
  responseDurationMs?: number
  questionId?: string
  options?: DecisionOption[]
  multiSelect?: boolean
  questions?: PendingDecisionQuestion[]
}

export type WorkerCollabMode =
  | 'single_session'
  | 'serial_relay'
  | 'pingpong_handoff'
  | 'parallel_workers'

export type WorkerRole = 'worker' | 'review' | 'release'

export type WorkerStepTransition = 'new_worker' | 'return_session' | 'same_session'

export interface MidRunMessage {
  id: string
  dispatchId: string
  subject: string
  bodyPreview: string
  type: string
  fromLabel: string
  createdAt: number
  deliveredAt?: number
  delivered: boolean
}

export interface WorkerAskItem {
  messageId: string
  dispatchId: string
  questionSubject: string
  questionText: string
  answerText?: string
  answerMessageId?: string
  status: 'pending' | 'answered' | 'closed'
  createdAt: number
  answeredAt?: number
  responseDurationMs?: number
}

export interface EscalationEvent {
  id: string
  dispatchId?: string
  subject: string
  reason: string
  createdAt: number
  recovered: boolean
  recoveryDurationMs?: number
}

export interface DecisionGateInfo {
  id: string
  taskId: string
  question: string
  options: DecisionOption[]
  status: 'pending' | 'resolved' | 'timeout'
  resolution?: string
  createdAt: number
  resolvedAt?: number
}

export interface AutomationTriggerInfo {
  kind: 'automation' | 'pr_watch' | 'wait_timer'
  id: string
  name: string
  schedule?: string
  nextRunAt?: number
  enabled?: boolean
  prSubject?: string
  pausedReason?: string
  waitNote?: string
}

export interface WorkerSessionSummary {
  sessionKey: string
  shortSessionId: string
  index: number
  role: WorkerRole
  worktreeLabel?: string
  stepCount: number
  durationMs: number
  firstStartedAt: number
  lastEndedAt?: number
}

export type WorkerContainerItem =
  | {
      kind: 'step'
      index: number
      nodeId: string
      node: GraphNode
      isSearchMatch?: boolean
    }
  | {
      kind: 'qa'
      nodeId: string
      node: GraphNode
      isSearchMatch?: boolean
    }
  | {
      kind: 'collapsed_group'
      id: string
      hiddenStepCount: number
      hiddenQaCount: number
      hiddenWorkerCount?: number
      hiddenMidMsgCount?: number
      hiddenAskCount?: number
      hiddenEscalationCount?: number
      hiddenNodeIds: string[]
      startStepIndex: number
      endStepIndex: number
    }

export interface GraphNode {
  id: string
  kind: GraphNodeKind
  milestoneKind?: MilestoneKind
  botId: string
  itemUid?: string
  itemNumber?: number
  dispatchId?: string
  sessionId?: string
  title: string
  subtitle?: string
  badge?: string
  status: NodeStatus
  isCurrent: boolean
  model?: string
  agent?: string
  startedAt?: number
  endedAt?: number
  updatedAt?: number
  durationMs?: number
  workspaceId?: string
  workspaceAvailable?: boolean
  terminalId?: string
  paneKey?: string
  stepLocateKeyword?: string
  doneMeans?: string
  description?: string
  summary?: string
  links: ExternalLinkRef[]
  timeline: TimelineEntry[]
  eventCount?: number
  wakeChildCount?: number
  crossKind?: CrossBotRelationKind
  targetBotId?: string
  targetBotName?: string
  targetTaskId?: string
  targetTaskNumber?: number
  replyStatus?: 'answered' | 'pending'
  crossLinks?: CrossBotLinkRef[]
  midRunMessages?: MidRunMessage[]
  midRunMsgCount?: number
  workerAsks?: WorkerAskItem[]
  workerAskCount?: number
  escalations?: EscalationEvent[]
  escalationCount?: number
  isRetry?: boolean
  retryOfDispatchId?: string
  failureCount?: number
  lastFailure?: string
  remoteHost?: string
  gateInfo?: DecisionGateInfo
  automationInfo?: AutomationTriggerInfo
  qaStatus?: 'answered' | 'pending'
  qaRounds?: QaRound[]
  qaQuestionPreview?: string
  qaAnswerPreview?: string
  pendingDecision?: PendingDecision
  snoozedUntil?: number
  snoozedAt?: number
  isSnoozed?: boolean
  triggeredByQaNodeId?: string
  triggeredByReplySummary?: string
  workerGroupKey?: string
  workerGroupLabel?: string
  workerSessionKey?: string
  shortSessionId?: string
  workerIndex?: number
  workerRole?: WorkerRole
  workerCollabMode?: WorkerCollabMode
  workerStepTransition?: WorkerStepTransition
  isNewWorker?: boolean
  isSessionSwitch?: boolean
  isSubWorker?: boolean
  workerSessions?: WorkerSessionSummary[]
  isWorkerContainer?: boolean
  workerStepsCount?: number
  workerCanFold?: boolean
  workerIsFolded?: boolean
  workerAutoExpandedBySearch?: boolean
  containerItems?: WorkerContainerItem[]
  allContainerItems?: WorkerContainerItem[]
  layer: number
  x: number
  y: number
  width: number
  height: number
}

export interface GraphEdge {
  id: string
  from: string
  to: string
  kind: GraphEdgeKind
  label?: string
  subject?: string
  at?: number
  isCrossBot?: boolean
  wrapTurnX?: number
  wrapCorridorY?: number
  originFromNodeId?: string
  anchoredCollapsedGroupId?: string
  anchorOffsetY?: number
  handoffRole?: 'review' | 'handoff'
  parallelWorker?: boolean
}

export type LifecycleStageState = 'done' | 'current' | 'blocked' | 'pending'

export interface LifecycleStage {
  id: string
  label: string
  state: LifecycleStageState
  count?: number
  at?: number
  detail?: string
  termKey?: string
}

export interface TaskGraph {
  taskId: string
  botId: string
  botName: string
  itemUid?: string
  itemNumber?: number
  title: string
  status: NodeStatus
  updatedAt: number
  workspaceId?: string
  currentStepLabel?: string
  lifecycle: LifecycleStage[]
  workerSessions?: WorkerSessionSummary[]
  nodes: GraphNode[]
  edges: GraphEdge[]
  bounds: {
    width: number
    height: number
  }
}

export interface BotCollaborationTaskLink {
  fromTaskId?: string
  toTaskId?: string
  fromItemNumber?: number
  toItemNumber?: number
  subject: string
  count: number
  latestAt: number
  replyStatus?: 'answered' | 'pending'
}

export interface BotCollaborationEdge {
  id: string
  fromBotId: string
  fromBotName: string
  toBotId: string
  toBotName: string
  kind: CrossBotRelationKind
  count: number
  latestSubject: string
  latestAt: number
  relatedTaskIds: string[]
  primaryTaskId?: string
  fromTaskId?: string
  toTaskId?: string
  replyStatus?: 'answered' | 'pending'
  taskLinks?: BotCollaborationTaskLink[]
}

export interface BotTaskBrief {
  taskId: string
  nodeId: string
  itemUid?: string
  number?: number
  title: string
  status: NodeStatus
  updatedAt: number
  currentStepLabel?: string
  stepCount: number
  dispatchCount: number
  subagentCount: number
  qaCount?: number
  crossBotCount: number
  crossBotKinds: CrossBotRelationKind[]
  hasMrLink: boolean
  snoozedUntil?: number
  snoozedAt?: number
  isSnoozed?: boolean
  workspaceId?: string
  searchText?: string
}

export interface BotSummary {
  id: string
  name: string
  agent: string
  avatar?: string
  dirPath?: string
  workspaceId?: string
  status: NodeStatus
  workingCount: number
  needsYouCount: number
  snoozedCount?: number
  waitingCount: number
  done24hCount: number
  visibleDoneCount: number
  totalVisibleItems: number
  items: BotTaskBrief[]
}

export interface GlobalMetrics {
  botCount: number
  activeBots: number
  visibleActiveBots: number
  visibleTasks: number
  working: number
  needsYou: number
  snoozed?: number
  waiting: number
  done24h: number
  totalNodes: number
  totalEdges: number
  crossBotEdges: number
}

export interface AttentionTask {
  nodeId: string
  taskId: string
  botId: string
  botName: string
  itemNumber?: number
  title: string
  status: NodeStatus
  hint: string
  updatedAt: number
  snoozedUntil?: number
  isSnoozed?: boolean
  workspaceId?: string
}

export interface SourceStatus {
  botsOk: boolean
  itemsOk: boolean
  orchestrationOk: boolean
  botWorkOk: boolean
  sessionsOk: boolean
  warnings: string[]
}

export interface GraphSnapshot {
  revision: number
  generatedAt: number
  range: TimeRange
  sourceStatus: SourceStatus
  metrics: GlobalMetrics
  bots: BotSummary[]
  collaborations: BotCollaborationEdge[]
  attention: AttentionTask[]
  taskOrder: string[]
  taskGraphs: Record<string, TaskGraph>
  truncatedCount?: number
  totalTasksBeforeTruncate?: number
}

export interface NodeDetailInput {
  nodeId: string
  taskId?: string
  itemUid?: string
  dispatchId?: string
}

export interface NodeDetailResult {
  found: boolean
  nodeId: string
  description?: string
  doneMeans?: string
  summary?: string
  closeNote?: string
  pendingDecision?: PendingDecision
  qaRounds?: QaRound[]
  midRunMessages?: MidRunMessage[]
  workerAsks?: WorkerAskItem[]
  escalations?: EscalationEvent[]
  gateInfo?: DecisionGateInfo
  automationInfo?: AutomationTriggerInfo
  remoteHost?: string
  snoozedUntil?: number
  snoozedAt?: number
  timeline?: TimelineEntry[]
}

export interface OverviewPayload {
  revision: number
  generatedAt: number
  metrics: GlobalMetrics
  bots: BotSummary[]
  attention: AttentionTask[]
  themeOverride: ThemeOverride
  language?: LanguagePref
  sourceWarnings: string[]
}

export interface FocusIntent {
  focusNodeId?: string
  focusBotId?: string
  activeTaskId?: string
  range?: TimeRange
}

export interface OpenFullGraphResult {
  opened: boolean
  workspaceId?: string
  workspaceName?: string
  path?: string
  switchedWorkspace?: boolean
  error?: string
}

export interface NavigateInput {
  kind: 'workspace' | 'terminal'
  workspaceId?: string
  terminalId?: string
  dispatchId?: string
  sessionId?: string
  paneKey?: string
  stepIndex?: number
  stepTitle?: string
  sameSessionStepCount?: number
  locale?: ResolvedLocale
}

export type NavigateFocusMode =
  | 'terminal_focused'
  | 'workspace_opened'
  | 'chat_worker_workspace_opened'
  | 'terminal_fallback_workspace_opened'

export interface NavigateResult {
  ok: boolean
  mode?: NavigateFocusMode
  workspaceId?: string
  terminalId?: string
  stepKeyword?: string
  message?: string
  error?: string
}

export interface SubmitDecisionInput {
  botName?: string
  itemNumber?: number
  answerText: string
  questionText?: string
  questionId?: string
  gateId?: string
}

export interface SubmitDecisionResult {
  ok: boolean
  mode?: 'bot_item' | 'decision_gate'
  botName?: string
  itemNumber?: number
  gateId?: string
  messageId?: string
  error?: string
}

export type SidebarSide = 'left' | 'right'

export interface ToggleSidebarInput {
  side: SidebarSide
}

export interface ToggleSidebarResult {
  ok: boolean
  side: SidebarSide
  ran: boolean
  error?: string
}

export interface GraphUpdatedEvent {
  revision: number
  generatedAt: number
  metrics: GlobalMetrics
  bots: BotSummary[]
  attention: AttentionTask[]
}

export interface BotGraphDocument {
  kind: 'bot-task-graph'
  version: number
  mode?: 'live' | 'snapshot'
  view?: CanvasViewMode
  range?: TimeRange
  themeOverride?: ThemeOverride
  activeTaskId?: string
  expandedTaskIds?: string[]
  collapsedBotIds?: string[]
  focusNodeId?: string
  focusBotId?: string
  selectedNodeId?: string
  sidebarCollapsed?: boolean
  searchQuery?: string
  fitMode?: 'focus' | 'all'
  pinnedTooltipTerm?: string
  previewQaNodeId?: string
  workerGrouping?: WorkerGroupingMode
  wrapMode?: SpineWrapMode
  qaDisplay?: QaDisplayMode
  showCrossBotLines?: boolean
  showDisplaySettings?: boolean
  showBottomLegend?: boolean
  showInlineGlossaryHints?: boolean
  showFilterPopover?: boolean
  filterStatuses?: FilterStatusKey[]
  filterBotIds?: string[]
  filterFeatures?: FilterFeatureKey[]
  hideIdleBots?: boolean
  drawerWidth?: number
  minimapCollapsed?: boolean
  drawerStepFilter?: 'all' | 'qa' | 'events'
  drawerExpandedStepId?: string
  drawerTechOpen?: boolean
  snapshot?: GraphSnapshot
}

declare module 'orca' {
  interface PluginRequests {
    'graph.getSnapshot': {
      input?: { range?: TimeRange; forceRefresh?: boolean }
      output: GraphSnapshot
    }
    'graph.getNodeDetail': {
      input: NodeDetailInput
      output: NodeDetailResult
    }
    'graph.getOverview': {
      input?: { forceRefresh?: boolean }
      output: OverviewPayload
    }
    'graph.openFullGraph': {
      input?: FocusIntent
      output: OpenFullGraphResult
    }
    'graph.setPreference': {
      input: {
        themeOverride?: ThemeOverride
        language?: LanguagePref
        resolvedLocale?: ResolvedLocale
      }
      output: { themeOverride: ThemeOverride; language: LanguagePref }
    }
    'graph.navigate': {
      input: NavigateInput
      output: NavigateResult
    }
    'graph.consumeFocusIntent': {
      output: FocusIntent | null
    }
    submitDecision: {
      input: SubmitDecisionInput
      output: SubmitDecisionResult
    }
    toggleSidebar: {
      input: ToggleSidebarInput
      output: ToggleSidebarResult
    }
  }

  interface PluginPanelEvents {
    'graph.updated': GraphUpdatedEvent
    'graph.focus': FocusIntent
  }
}
