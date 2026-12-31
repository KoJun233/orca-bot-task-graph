export type LanguagePref = 'auto' | 'zh-CN' | 'en'
export type ResolvedLocale = 'zh-CN' | 'en'

export const PREF_LANGUAGE_STORAGE_KEY = 'pref.language'
export const LOCAL_LANGUAGE_STORAGE_KEY = 'btg.language.v1'

export function normalizeLanguagePref(raw: unknown): LanguagePref {
  if (raw === 'zh-CN' || raw === 'en' || raw === 'auto') return raw
  return 'auto'
}

export function resolveLocale(pref: LanguagePref, hostLocale?: string | null): ResolvedLocale {
  if (pref === 'zh-CN' || pref === 'en') return pref
  const normalized = (hostLocale ?? '').trim().toLowerCase()
  return normalized.startsWith('zh') ? 'zh-CN' : 'en'
}

export const I18N_MESSAGES = {
  'zh-CN': {
    // Document & Topbar
    appTitle: 'Bot 任务图谱',
    statsPillTitle: '当前筛选下的活跃 Bot 与可见任务统计',
    loading: '加载中…',
    offlineMode: '离线模式',
    bootFailed: '启动失败',
    bootFailedTitle: '编辑器启动失败',
    workerUnreachableTitle: '无法连接插件 Worker',
    workerQueryErrorTitle: '加载图谱数据时出错',
    retryLoadBtn: '重试加载',
    truncatedBannerPrefix: '历史过多，已优先加载最近',
    truncatedBannerSuffix: '项以保持流畅（可在筛选中按时间缩小范围）',

    // Time ranges
    timeRangeAria: '时间范围',
    range_active_24h: '活跃+24h',
    range_active: '仅活跃',
    range_today: '今天',
    range_7d: '近7天',
    range_30d: '近30天',
    range_all: '全部',

    // Composite filter
    filterButton: '筛选',
    filterButtonTitle: '按任务状态、指定 Bot、特征快筛与空闲显示组合筛选',
    filterQuickResetTitle: '重置全部筛选条件',
    filterPopoverAria: '复合筛选',
    filterPopoverTitle: '筛选条件',
    filterPopoverSub: '多维组合 AND 过滤',
    filterGroupStatus: '任务状态',
    filterGroupBots: '指定 Bot',
    filterGroupFeatures: '特征快筛',
    filterNoteMultiAll: '多选，空选为全部',
    filterNoteStack: '多选叠加',
    filterNoLocalBots: '暂无本地 Bot',
    filterHideIdleLabel: '隐藏纯空闲 Bot',
    filterHideIdleHint: '隐藏无任务且无协作连线的孤立空闲 Bot（有连线的保留）',
    filterHideIdleAria: '切换隐藏纯空闲 Bot',
    filterResetAll: '重置全部筛选',
    filterFeature_has_mr: '含 MR/PR 产出',
    filterFeature_has_cross_bot: '含跨 Bot 协作',
    filterFeature_has_qa: '含问答拍板',

    // Search
    searchPlaceholder: '搜索 Bot / #号 / 标题 / 问答…',
    searchClear: '清除搜索',

    // Zoom & topbar right
    zoomGroupAria: '画布缩放控制',
    zoomOutTitle: '缩小',
    zoomResetTitle: '重置为 100%',
    zoomInTitle: '放大',
    fitView: '适配全图',
    fitViewTitle: '适配含空闲 Bot 在内的完整全景图 (F / 0 / 双击空白处)',
    refreshTitle: '手动刷新本地数据',

    // Display settings
    displayButton: '显示',
    displayButtonTitle: '画布显示、语言与导出设置',
    displayPopoverAria: '画布显示设置',
    displayPopoverTitle: '显示设置',
    displayReset: '恢复默认',
    displayCrossBotLabel: '跨 Bot 协作线',
    displayCrossBotAria: '切换跨 Bot 协作线显示',
    displayCrossBotHintOn: '在最左列外廊绘制 Bot 间派发、回传与问询连线',
    displayCrossBotHintOff: '已隐藏最左列外廊的跨 Bot 协作连线',
    displayHideIdleLabel: '隐藏纯空闲 Bot',
    displayHideIdleAria: '切换隐藏纯空闲 Bot',
    displayHideIdleHintOn: '自动隐藏无任务且无协作连线的孤立空闲 Bot（有数据往来的保留显示）',
    displayHideIdleHintOff: '自动隐藏无任务且无协作连线的孤立空闲 Bot（有数据往来的保留显示）',
    displayAutoCollapseLabel: '打开时收起左侧边栏',
    displayAutoCollapseAria: '切换打开图谱时仅收起左侧边栏',
    displayAutoCollapseHintOn: '仅单次切换左侧栏，避免试探闪烁（按 Z 键手动切换专注模式）',
    displayAutoCollapseHintOff: '默认保持当前布局零闪烁，按 Z 键可随时手动切换专注模式',
    displayInlineHintsLabel: '图内术语提示 ?',
    displayInlineHintsAria: '切换画布内 ? 术语提示显示',
    displayInlineHintsHintOn: '在画布卡片与连线标签旁显示 ? 术语解说按钮',
    displayInlineHintsHintOff: '隐藏画布内零散 ? 图标，保留悬停预览与详情抽屉',
    displayBottomLegendLabel: '底部图例栏',
    displayBottomLegendAria: '切换底部图例栏展开与折叠',
    displayBottomLegendHintOn: '在画布左下角展开完整图标与术语图例条',
    displayBottomLegendHintOff: '折叠为左下角精巧「图例」按钮，点击可随时展开',
    displayLanguageLabel: '语言 / Language',
    displayLanguageAuto: '自动',
    displayLanguageZh: '中文',
    displayLanguageEn: 'EN',
    displayKeepSingle: '仅保留单条展开',
    displayCollapseAll: '全部收起链路',
    displayExportPng: '导出图谱 PNG',
    displayExportMd: '导出复盘 MD',

    // Legend & Minimap
    legendAria: '图例与名词说明',
    legendCollapsedLabel: '图例',
    legendExpandTitle: '展开底部图例与术语说明',
    legendCollapseTitle: '收起底部图例栏',
    snoozedStatusLabel: '延后提醒',
    snoozedLegendLabel: '延后提醒',
    snoozedDrawerTitlePrefix: '已延后提醒',
    snoozedDrawerActionHint: '若想提前拍板，可直接在下方提交决策并唤醒 Bot',
    snoozedSetAtPrefix: '延后于',
    minimapAria: '画布鹰眼小地图',
    minimapTitle: '鹰眼导航',
    minimapHideTitle: '收起小地图',
    minimapShowTitle: '展开小地图',

    // Canvas cards & badges
    idleBadge: '空闲',
    linkedBadge: '关联',
    linkedBotSummary: '关联协作',
    botExpandTasksTitle: '展开任务列',
    botCollapseTasksTitle: '收起任务列',
    sessionBadge: '会话',
    taskDetailBtn: '详情',
    taskDetailTitle: '查看该任务完整详情',
    taskExpandedBtn: '已展开',
    taskExpandTitle: '原地展开该任务右侧执行链路',
    taskCollapseTitle: '收起该任务右侧执行链路',
    workerContainerDefaultTitle: 'Worker 执行容器',
    workerContainerHeadTitle: '查看该 Worker 容器汇总与工作区跳转',
    workerCollapseMiddle: '收起中间',
    workerCollapseMiddleTitle: '折叠中间步骤，仅保留首步与最后 2 步',
    workerExpandMiddleTitle: '点击展开被折叠的中间执行步骤',
    stepLiveTag: '当前',
    currentTagActive: '当前',
    mrMiniBadge: 'MR',
    cardOpenBrowser: '打开',
    cardOpenBrowserTitle: '在外部浏览器打开链接',

    // Empty states
    emptyNoBotsTitle: '本机暂无可展示的 Bot 数据',
    emptyNoBotsDesc: '可切换至「近7天」或「全部」，或点击右上角刷新重试。',
    emptySwitchAll: '切换至全部',
    emptyClearFilters: '清除筛选条件',
    emptyFilterOnlyTitle: '当前筛选条件下暂无匹配任务',
    emptyFilterOnlyDesc: '可调整状态、Bot、特征快筛或「隐藏空闲 Bot」开关，或一键清除筛选条件恢复视图。',
    emptySearchOnlyDesc: '支持搜索 Bot 名称、#任务号、标题、Worker、问答内容及 MR/PR 链接，可清除搜索或切换更大时间范围。',
    emptySearchAndFilterDesc: '可一键清除筛选条件与搜索关键字，或放宽时间范围查看完整任务图谱。',

    // Inspector drawer
    inspectorDefaultKind: '节点详情',
    inspectorCloseTitle: '关闭详情 (Esc)',
    inspectorBotKind: 'Bot 节点',
    inspectorWorkerContainerKind: 'Worker 容器',
    inspectorOpenBotWorkspace: '跳转到 Bot 工作区',
    inspectorViewAllHistory: '查看全部历史任务',
    inspectorOpenWorkspace: '跳转到工作区',
    inspectorWorkspaceRemoved: '工作区已清理',
    inspectorWorkspaceRemovedTitle: '该历史工作区已删除或不在当前 Orca 工作区列表中，无法跳转',
    inspectorFocusTerminal: '聚焦终端',
    inspectorFocusStepTerminal: '聚焦此步终端',
    inspectorFocusStepTerminalTitle: '聚焦该步骤所属终端会话',
    inspectorTerminalUnavailableTitle: '该历史步骤的工作区已清理，无法聚焦会话',
    inspectorCopyLocateKeyword: '复制定位词',
    inspectorCopyLocateKeywordTitle: '复制该步骤定位关键字，在对话或终端标签页按 ⌘F 可快速跳至本轮',
    inspectorCopyLocateShort: '复制定位词 (⌘F)',
    inspectorMetaAgent: 'Agent 引擎',
    inspectorMetaRunNeedsYou: '运行 / 待拍板',
    inspectorMetaWaiting: '等待中',
    inspectorMetaDone24h: '近 24h 完成',
    inspectorMetaQaStatus: '拍板状态',
    inspectorMetaQaRounds: '问答轮次',
    inspectorMetaAskedAt: '提问时间',
    inspectorMetaLastReply: '最近回复',
    inspectorMetaStatus: '当前状态',
    inspectorMetaIterations: '迭代轮次',
    inspectorMetaLastActive: '最近活跃',
    inspectorMetaWaitDuration: '等待时长',
    inspectorMetaResponseDuration: '响应耗时',
    inspectorMetaTotalDuration: '累计执行耗时',
    inspectorMetaDuration: '执行耗时',
    inspectorMetaModelAgent: '模型 / Agent',
    inspectorMetaTaskNumber: '任务单号',
    inspectorMetaLatestDispatch: '最新 Dispatch ID',
    inspectorMetaDispatch: 'Dispatch ID',
    inspectorMetaTargetBot: '目标 Bot',
    inspectorMetaTokens: 'Token 消耗',
    inspectorDoneMeans: '完成标准 (Done Means)',
    inspectorDescription: '任务描述',
    inspectorQaHeading: '决策问答记录（Q&A）',
    inspectorQaRoundSingle: '决策问答',
    inspectorQaContextSummary: '背景上下文',
    inspectorQaAskTag: '问',
    inspectorQaAskRole: 'Bot 提问',
    inspectorQaAnswerTag: '答',
    inspectorQaAnswerRole: '你的回复',
    inspectorQaPending: '等待你的决策回复…',
    inspectorQaDecided: '已拍板',
    inspectorSummaryHeading: '进展摘要 / 上下文',
    inspectorLinksHeading: 'PR / MR 与外部链接',
    inspectorOpenInBrowser: '浏览器打开',
    inspectorUpstreamHeading: '唤醒来源 / 上游节点',
    inspectorDownstreamHeading: '唤醒的子节点 / 下游流转',
    inspectorTriggerReplyLabel: '触发回复：',
    inspectorTimelineHeading: '完整进展时间线',
    inspectorExpandPeerTask: '展开对方任务',

    // Inline Quick Decision (Needs you)
    decisionTitle: '原地拍板',
    decisionRecommendedBadge: '推荐',
    decisionMultiHint: '可多选',
    decisionContextToggle: '查看背景上下文',
    decisionInputLabel: '自定义回复 / 补充说明',
    decisionInputPlaceholder: '可直接点选上方选项，或输入自定义拍板回复 / 补充说明…',
    decisionSubmitBtn: '发送拍板并唤醒 Bot',
    decisionSubmittingBtn: '正在发送并唤醒…',
    decisionFallbackOpenWs: '打开工作区',
    decisionEmptyError: '请先选择至少一个选项，或输入自定义回复',
    decisionUnavailableError: '当前处于离线快照模式，无法发送拍板指令',
    decisionFailedPrefix: '拍板发送失败',
    decisionGateSuccess: '已提交门禁拍板，正在恢复任务推进',
    decisionSentBadge: '已发送拍板',

    // Q&A Hover Popover
    qaCompactPending: '待拍板',
    qaCompactAnswered: '拍板',
    qaPopoverPendingWait: '等待主人拍板',
    qaPopoverFallbackDone: '已完成拍板',
    qaPopoverFallbackPrompt: '等待确认决策',
    qaPopoverFooter: '点击查看完整问答详情',

    // Cross-Bot Corridor Hover Popover
    crossPopoverHint: '点击聚焦关联任务',
    crossPopoverTasksLabel: '关联任务',
    crossPopoverRecordsHeading: '当前筛选命中记录',

    // v1.3.0 Compact Drawer
    drawerWideExpandTitle: '切换宽阅模式 (540px)',
    drawerWideCollapseTitle: '切换标准宽度 (400px)',
    drawerResizeAria: '左右拖拽调整抽屉宽度',
    drawerBackToWorker: '返回 Worker 容器',
    drawerCopySummary: '复制摘要',
    drawerCopyLink: '复制链接',
    drawerCopy: '复制',
    drawerCopied: '已复制 ✓',
    drawerToastCopied: '已复制到剪贴板',
    drawerToastCopyFailed: '复制失败，请手动选中复制',
    drawerTimelineLabel: '执行时间线',
    drawerFilterAll: '全部',
    drawerFilterQa: '拍板',
    drawerFilterEvents: '追派与异常',
    drawerFilterEmpty: '当前筛选下暂无匹配步骤',
    drawerDrillStepBtn: '完整指令与正文',
    drawerTechDetailsTitle: '技术详情与 ID',
    drawerDispatchPromptHeading: '派发指令正文',
    drawerResultSummaryHeading: '执行结果正文',
    drawerCrossBotSummaryHeading: '跨 Bot 协作摘要',
    drawerLinkedMrHeading: '关联 MR / PR 产出',
    drawerCurrentViewTasksHeading: '当前视图内任务',
    drawerNoVisibleTasks: '当前筛选视图内暂无该 Bot 名下任务',
    drawerNoVisibleTasksLinked: '该 Bot 当前无自有任务，但参与了活跃跨 Bot 协作',
    drawerTechItemUid: 'Item UID',
    drawerTechBotId: 'Bot ID',
    drawerTechSessionId: '会话 ID',
    drawerTechWorkspaceDir: '工作区目录',
    drawerTechWorkspaceId: '工作区 ID',
    drawerTechTerminalId: '终端 ID',
    drawerTechTaskId: '任务 ID',
    drawerStepAccordionHint: '点击展开或收起快速摘要',

    // Feedback & Toast
    toastExternalOpened: '已在外部浏览器打开链接',
    toastExternalCancelled: '已取消打开外部链接',
    toastExternalUnavailable: '当前环境不支持打开外部浏览器',
    toastExternalDesktopOnly: '仅桌面端支持打开外部浏览器',
    toastExternalInvalidUrl: '仅支持打开 http:// 或 https:// 链接',
    toastExternalFailed: '打开外部链接失败',
    toastExportPngSaved: '已导出高清图谱 PNG',
    toastExportMdSaved: '已导出复盘 Markdown',
    toastExportCancelled: '已取消导出',
    toastExportUnavailable: '仅桌面端支持本地文件保存',
    toastExportNoGraph: '当前画布暂无可导出内容',
    toastExportFailed: '导出失败',
    toastNoAttentionTask: '当前视图下没有待拍板或运行中的任务',
    toastFocusedTerminal: '已聚焦目标终端',
    toastSwitchedWorkspace: '已切换至目标工作区',
    toastNavigateFailed: '跳转失败',
    toastSidebarsCollapsed: '已收起左侧边栏（按 Z 恢复）',
    toastSidebarsRestored: '已恢复左侧边栏（按 Z 进入专注）',
    toastSidebarsUnchanged: '未检测到可切换的侧边栏',

    // Multi-Worker Session Precision
    workerRoleDev: '开发',
    workerRoleReview: '审查',
    workerRoleRelease: '发布',
    workerRoleDevFull: '开发 Worker',
    workerRoleReviewFull: '审查 Worker',
    workerRoleReleaseFull: '发布 Worker',
    workerSingleSessionHint: '同一 Worker 会话连续追派，无跨会话切换',
    workerNewBadge: '新 Worker',
    workerNewReviewBadge: '审查 · 新',
    workerTransitionNew: '新开独立会话',
    workerTransitionReturn: '回切原会话',
    workerTransitionSame: '同会话追派',
    workerSessionLabel: '会话',
    workerWorkspaceLabel: '工作区',
    workerRelayReview: '审查',
    workerRelayHandoff: '交接',
    workerParallelBadge: '并行',
    workerHandoffHeaderPrefix: '协作交接',
    inspectorMetaSessionId: '短会话 ID',
    inspectorMetaWorkspace: '工作区',
    inspectorMetaCollabMode: '协作形态',
    collabModeSingle: '单会话追派',
    collabModeSerial: '串行接力',
    collabModePingPong: '回合交接',
    collabModeParallel: '并发多 Worker',

    // P0 + P1 Agent Interactions
    midRunBadgePrefix: '追加消息',
    midRunDelivered: '已送达',
    midRunQueued: '排队中',
    midRunDrawerHeading: '中途追加指令',
    workerAskPending: '请示中',
    workerAskAnswered: '请示',
    workerAskDrawerHeading: 'Worker 内部请示',
    workerAskQuestionTag: '请示',
    workerAskAnswerTag: '答复',
    workerAskWaitingReply: '等待 Bot 内部答复…',
    escalationRecoveredBadge: '中断已恢复',
    escalationActiveBadge: '异常中断',
    escalationDrawerHeading: '异常中断记录',
    escalationRecoveryTime: '恢复耗时',
    retryBadge: '重试',
    remoteBadgePrefix: '远程',
    gateBadgePending: '决策闸门',
    gateBadgeResolved: '闸门放行',
    gateDrawerHeading: '编排决策闸门',
    gateResolutionLabel: '放行结果',
    automationBadge: '自动化唤醒',
    prWatchBadge: 'PR 监听',
    automationDrawerHeading: '自动化 / 监听唤醒',
    automationScheduleLabel: '触发规则',
    automationNextRunLabel: '下次触发',
    crossChatBadge: '跨会话问询',
    replyAnsweredTag: '已答',
    replyPendingTag: '待答',
    inspectorLoadingDetail: '正在加载完整内容…',

    // Glossary aria
    glossaryAriaPrefix: '名词解释：'
  },
  en: {
    // Document & Topbar
    appTitle: 'Bot Task Graph',
    statsPillTitle: 'Active Bots and visible tasks under current filters',
    loading: 'Loading…',
    offlineMode: 'Offline',
    bootFailed: 'Boot failed',
    bootFailedTitle: 'Editor failed to start',
    workerUnreachableTitle: 'Unable to reach plugin Worker',
    workerQueryErrorTitle: 'Failed to load graph snapshot',
    retryLoadBtn: 'Retry',
    truncatedBannerPrefix: 'Large history: showing latest',
    truncatedBannerSuffix: 'items for speed (narrow the time range to inspect older tasks)',

    // Time ranges
    timeRangeAria: 'Time range',
    range_active_24h: 'Active+24h',
    range_active: 'Active',
    range_today: 'Today',
    range_7d: '7d',
    range_30d: '30d',
    range_all: 'All',

    // Composite filter
    filterButton: 'Filter',
    filterButtonTitle: 'Filter by task status, Bot, attributes, and idle visibility',
    filterQuickResetTitle: 'Reset all filters',
    filterPopoverAria: 'Composite filters',
    filterPopoverTitle: 'Filters',
    filterPopoverSub: 'Combined AND facets',
    filterGroupStatus: 'Status',
    filterGroupBots: 'Bots',
    filterGroupFeatures: 'Attributes',
    filterNoteMultiAll: 'Multi-select, empty = all',
    filterNoteStack: 'Stack multiple',
    filterNoLocalBots: 'No local Bots found',
    filterHideIdleLabel: 'Hide idle bots',
    filterHideIdleHint: 'Hide bots with no visible tasks or active cross-Bot links',
    filterHideIdleAria: 'Toggle hiding pure idle bots',
    filterResetAll: 'Reset filters',
    filterFeature_has_mr: 'Has PR / MR',
    filterFeature_has_cross_bot: 'Cross-Bot',
    filterFeature_has_qa: 'Has Q&A',

    // Search
    searchPlaceholder: 'Search Bot / #id / title / Q&A…',
    searchClear: 'Clear search',

    // Zoom & topbar right
    zoomGroupAria: 'Canvas zoom controls',
    zoomOutTitle: 'Zoom out',
    zoomResetTitle: 'Reset to 100%',
    zoomInTitle: 'Zoom in',
    fitView: 'Fit all',
    fitViewTitle: 'Fit full panorama including idle Bots (F / 0 / double-click canvas)',
    refreshTitle: 'Refresh local data',

    // Display settings
    displayButton: 'Display',
    displayButtonTitle: 'Display, language & export settings',
    displayPopoverAria: 'Display settings',
    displayPopoverTitle: 'Display Settings',
    displayReset: 'Reset',
    displayCrossBotLabel: 'Cross-Bot arcs',
    displayCrossBotAria: 'Toggle cross-Bot collaboration arcs',
    displayCrossBotHintOn: 'Show handoff, sync-back & question arcs in the left corridor',
    displayCrossBotHintOff: 'Left-corridor cross-Bot collaboration arcs hidden',
    displayHideIdleLabel: 'Hide idle bots',
    displayHideIdleAria: 'Toggle hiding pure idle bots',
    displayHideIdleHintOn: 'Hide bots with no visible tasks or active cross-Bot links',
    displayHideIdleHintOff: 'Hide bots with no visible tasks or active cross-Bot links',
    displayAutoCollapseLabel: 'Collapse left sidebar on open',
    displayAutoCollapseAria: 'Toggle collapsing left sidebar once on open',
    displayAutoCollapseHintOn: 'Toggle left sidebar once on open without flash (press Z for focus mode)',
    displayAutoCollapseHintOff: 'Keep current layout with zero flash (press Z anytime for focus mode)',
    displayInlineHintsLabel: 'Inline glossary hints (?)',
    displayInlineHintsAria: 'Toggle inline ? glossary hints on canvas',
    displayInlineHintsHintOn: 'Show ? glossary buttons beside canvas cards and edge labels',
    displayInlineHintsHintOff: 'Hide inline ? dots on canvas; hover previews & drawer stay active',
    displayBottomLegendLabel: 'Bottom legend',
    displayBottomLegendAria: 'Toggle bottom legend bar',
    displayBottomLegendHintOn: 'Show full icon & terminology legend bar at bottom-left',
    displayBottomLegendHintOff: 'Collapsed to a compact Legend button at bottom-left',
    displayLanguageLabel: '语言 / Language',
    displayLanguageAuto: 'Auto',
    displayLanguageZh: '中文',
    displayLanguageEn: 'EN',
    displayKeepSingle: 'Keep single chain',
    displayCollapseAll: 'Collapse all',
    displayExportPng: 'Export PNG',
    displayExportMd: 'Export Markdown',

    // Legend & Minimap
    legendAria: 'Legend and terminology',
    legendCollapsedLabel: 'Legend',
    legendExpandTitle: 'Expand bottom legend & terminology',
    legendCollapseTitle: 'Collapse bottom legend bar',
    snoozedStatusLabel: 'Snoozed',
    snoozedLegendLabel: 'Snoozed',
    snoozedDrawerTitlePrefix: 'Reminder snoozed',
    snoozedDrawerActionHint: 'Need to decide earlier? Submit directly below to wake the Bot.',
    snoozedSetAtPrefix: 'Snoozed at',
    minimapAria: 'Canvas minimap',
    minimapTitle: 'Minimap',
    minimapHideTitle: 'Collapse minimap',
    minimapShowTitle: 'Expand minimap',

    // Canvas cards & badges
    idleBadge: 'Idle',
    linkedBadge: 'Linked',
    linkedBotSummary: 'Linked',
    botExpandTasksTitle: 'Expand task column',
    botCollapseTasksTitle: 'Collapse task column',
    sessionBadge: 'Session',
    taskDetailBtn: 'Details',
    taskDetailTitle: 'View full task details',
    taskExpandedBtn: 'Expanded',
    taskExpandTitle: 'Expand execution chain in place',
    taskCollapseTitle: 'Collapse execution chain',
    workerContainerDefaultTitle: 'Worker Container',
    workerContainerHeadTitle: 'View Worker container summary & open workspace',
    workerCollapseMiddle: 'Collapse',
    workerCollapseMiddleTitle: 'Fold middle steps, keeping first step and last 2 steps',
    workerExpandMiddleTitle: 'Click to expand hidden middle steps',
    stepLiveTag: 'Live',
    currentTagActive: 'Active',
    mrMiniBadge: 'PR',
    cardOpenBrowser: 'Open',
    cardOpenBrowserTitle: 'Open link in external browser',

    // Empty states
    emptyNoBotsTitle: 'No local Bot data in this range',
    emptyNoBotsDesc: 'Switch to 7d or All, or click Refresh in the top-right to retry.',
    emptySwitchAll: 'Show all',
    emptyClearFilters: 'Clear filters',
    emptyFilterOnlyTitle: 'No tasks match current filters',
    emptyFilterOnlyDesc: 'Adjust status, Bot, attribute chips or Hide idle Bots, or reset filters to restore the view.',
    emptySearchOnlyDesc: 'Search supports Bot name, #number, title, Worker, Q&A transcripts, and PR/MR links.',
    emptySearchAndFilterDesc: 'Clear active filters and search keywords, or widen the time range to inspect all tasks.',

    // Inspector drawer
    inspectorDefaultKind: 'Node Details',
    inspectorCloseTitle: 'Close inspector (Esc)',
    inspectorBotKind: 'Bot',
    inspectorWorkerContainerKind: 'Worker Container',
    inspectorOpenBotWorkspace: 'Open Bot Workspace',
    inspectorViewAllHistory: 'View All History',
    inspectorOpenWorkspace: 'Open Workspace',
    inspectorWorkspaceRemoved: 'Workspace Removed',
    inspectorWorkspaceRemovedTitle: 'This historical workspace was removed and is no longer listed in Orca',
    inspectorFocusTerminal: 'Focus Terminal',
    inspectorFocusStepTerminal: 'Focus Step',
    inspectorFocusStepTerminalTitle: 'Focus this step’s terminal session',
    inspectorTerminalUnavailableTitle: 'This historical step’s workspace has been removed',
    inspectorCopyLocateKeyword: 'Copy Locate Keyword',
    inspectorCopyLocateKeywordTitle: 'Copy locate keyword for this step (press ⌘F in chat/terminal to jump to this turn)',
    inspectorCopyLocateShort: 'Copy Keyword (⌘F)',
    inspectorMetaAgent: 'Agent Engine',
    inspectorMetaRunNeedsYou: 'Running / Needs you',
    inspectorMetaWaiting: 'Waiting',
    inspectorMetaDone24h: 'Done (24h)',
    inspectorMetaQaStatus: 'Decision Status',
    inspectorMetaQaRounds: 'Q&A Rounds',
    inspectorMetaAskedAt: 'Asked At',
    inspectorMetaLastReply: 'Last Reply',
    inspectorMetaStatus: 'Status',
    inspectorMetaIterations: 'Iterations',
    inspectorMetaLastActive: 'Last Active',
    inspectorMetaWaitDuration: 'Waiting Time',
    inspectorMetaResponseDuration: 'Response Time',
    inspectorMetaTotalDuration: 'Total Duration',
    inspectorMetaDuration: 'Duration',
    inspectorMetaModelAgent: 'Model / Agent',
    inspectorMetaTaskNumber: 'Task ID',
    inspectorMetaLatestDispatch: 'Latest Dispatch ID',
    inspectorMetaDispatch: 'Dispatch ID',
    inspectorMetaTargetBot: 'Target Bot',
    inspectorMetaTokens: 'Token Usage',
    inspectorDoneMeans: 'Done Means',
    inspectorDescription: 'Description',
    inspectorQaHeading: 'Decision Q&A',
    inspectorQaRoundSingle: 'Decision Q&A',
    inspectorQaContextSummary: 'Context',
    inspectorQaAskTag: 'Q',
    inspectorQaAskRole: 'Bot asked',
    inspectorQaAnswerTag: 'A',
    inspectorQaAnswerRole: 'Your reply',
    inspectorQaPending: 'Waiting for your decision…',
    inspectorQaDecided: 'Decided',
    inspectorSummaryHeading: 'Summary & Context',
    inspectorLinksHeading: 'PR / MR & External Links',
    inspectorOpenInBrowser: 'Open in Browser',
    inspectorUpstreamHeading: 'Upstream / Triggered By',
    inspectorDownstreamHeading: 'Downstream / Spawned',
    inspectorTriggerReplyLabel: 'Triggered by reply: ',
    inspectorTimelineHeading: 'Timeline',
    inspectorExpandPeerTask: 'Expand Peer Task',

    // Inline Quick Decision (Needs you)
    decisionTitle: 'Quick Decision',
    decisionRecommendedBadge: 'Recommended',
    decisionMultiHint: 'Multi-select',
    decisionContextToggle: 'View context',
    decisionInputLabel: 'Custom reply / additional note',
    decisionInputPlaceholder: 'Pick an option above, or enter a custom reply / note…',
    decisionSubmitBtn: 'Send Decision & Wake Bot',
    decisionSubmittingBtn: 'Sending & waking…',
    decisionFallbackOpenWs: 'Open Workspace',
    decisionEmptyError: 'Please select an option or type a custom reply first',
    decisionUnavailableError: 'Cannot send decision in offline snapshot mode',
    decisionFailedPrefix: 'Failed to send decision',
    decisionGateSuccess: 'Decision gate resolved — resuming task',
    decisionSentBadge: 'Decision Sent',

    // Q&A Hover Popover
    qaCompactPending: 'Needs you',
    qaCompactAnswered: 'Decided',
    qaPopoverPendingWait: 'Waiting for your decision',
    qaPopoverFallbackDone: 'Decision recorded',
    qaPopoverFallbackPrompt: 'Awaiting confirmation',
    qaPopoverFooter: 'Click to view full Q&A details',

    // Cross-Bot Corridor Hover Popover
    crossPopoverHint: 'Click to focus related task',
    crossPopoverTasksLabel: 'Related tasks',
    crossPopoverRecordsHeading: 'Matching records',

    // v1.3.0 Compact Drawer
    drawerWideExpandTitle: 'Switch to wide view (540px)',
    drawerWideCollapseTitle: 'Switch to standard width (400px)',
    drawerResizeAria: 'Drag horizontally to resize drawer',
    drawerBackToWorker: 'Back to Worker',
    drawerCopySummary: 'Copy summary',
    drawerCopyLink: 'Copy link',
    drawerCopy: 'Copy',
    drawerCopied: 'Copied ✓',
    drawerToastCopied: 'Copied to clipboard',
    drawerToastCopyFailed: 'Copy failed — please select and copy manually',
    drawerTimelineLabel: 'Execution Timeline',
    drawerFilterAll: 'All',
    drawerFilterQa: 'Q&A',
    drawerFilterEvents: 'Events',
    drawerFilterEmpty: 'No steps match this filter',
    drawerDrillStepBtn: 'Full prompt & output',
    drawerTechDetailsTitle: 'Technical Details & IDs',
    drawerDispatchPromptHeading: 'Dispatch Prompt',
    drawerResultSummaryHeading: 'Execution Output',
    drawerCrossBotSummaryHeading: 'Cross-Bot Collaboration',
    drawerLinkedMrHeading: 'Linked PR / MR',
    drawerCurrentViewTasksHeading: 'Tasks in Current View',
    drawerNoVisibleTasks: 'No tasks for this Bot in current view',
    drawerNoVisibleTasksLinked: 'No own tasks in view — kept for active cross-Bot collaboration',
    drawerTechItemUid: 'Item UID',
    drawerTechBotId: 'Bot ID',
    drawerTechSessionId: 'Session ID',
    drawerTechWorkspaceDir: 'Workspace Path',
    drawerTechWorkspaceId: 'Workspace ID',
    drawerTechTerminalId: 'Terminal ID',
    drawerTechTaskId: 'Task ID',
    drawerStepAccordionHint: 'Click to expand or collapse quick summary',

    // Feedback & Toast
    toastExternalOpened: 'Opened link in external browser',
    toastExternalCancelled: 'Opening external link cancelled',
    toastExternalUnavailable: 'External browser confirmation unavailable',
    toastExternalDesktopOnly: 'Opening external browser requires Orca Desktop',
    toastExternalInvalidUrl: 'Only http:// and https:// URLs are allowed',
    toastExternalFailed: 'Failed to open external link',
    toastExportPngSaved: 'Exported 2× PNG graph',
    toastExportMdSaved: 'Exported Markdown review',
    toastExportCancelled: 'Export cancelled',
    toastExportUnavailable: 'Saving local files requires Orca Desktop',
    toastExportNoGraph: 'Nothing visible on the canvas to export',
    toastExportFailed: 'Export failed',
    toastNoAttentionTask: 'No pending decisions or running tasks in view',
    toastFocusedTerminal: 'Focused target terminal',
    toastSwitchedWorkspace: 'Switched to target workspace',
    toastNavigateFailed: 'Navigation failed',
    toastSidebarsCollapsed: 'Left sidebar collapsed (press Z to restore)',
    toastSidebarsRestored: 'Left sidebar restored (press Z for focus mode)',
    toastSidebarsUnchanged: 'No toggleable sidebars detected',

    // Multi-Worker Session Precision
    workerRoleDev: 'Dev',
    workerRoleReview: 'Review',
    workerRoleRelease: 'Release',
    workerRoleDevFull: 'Dev Worker',
    workerRoleReviewFull: 'Review Worker',
    workerRoleReleaseFull: 'Release Worker',
    workerSingleSessionHint: 'Continuous follow-ups in the same Worker session (no session switch)',
    workerNewBadge: 'New',
    workerNewReviewBadge: 'Review · New',
    workerTransitionNew: 'New independent session',
    workerTransitionReturn: 'Returned to prior session',
    workerTransitionSame: 'Same-session follow-up',
    workerSessionLabel: 'Session',
    workerWorkspaceLabel: 'Workspace',
    workerRelayReview: 'Review',
    workerRelayHandoff: 'Handoff',
    workerParallelBadge: 'Parallel',
    workerHandoffHeaderPrefix: 'Handoff',
    inspectorMetaSessionId: 'Short Session ID',
    inspectorMetaWorkspace: 'Workspace',
    inspectorMetaCollabMode: 'Collaboration',
    collabModeSingle: 'Single-session follow-ups',
    collabModeSerial: 'Serial relay',
    collabModePingPong: 'Ping-pong handoff',
    collabModeParallel: 'Parallel Workers',

    // P0 + P1 Agent Interactions
    midRunBadgePrefix: 'Msg',
    midRunDelivered: 'Delivered',
    midRunQueued: 'Queued',
    midRunDrawerHeading: 'Mid-run Messages',
    workerAskPending: 'Asking Bot',
    workerAskAnswered: 'Ask',
    workerAskDrawerHeading: 'Worker Asks',
    workerAskQuestionTag: 'Ask',
    workerAskAnswerTag: 'Reply',
    workerAskWaitingReply: 'Waiting for Bot reply…',
    escalationRecoveredBadge: 'Recovered',
    escalationActiveBadge: 'Escalated',
    escalationDrawerHeading: 'Escalation Events',
    escalationRecoveryTime: 'Recovered in',
    retryBadge: 'Retry',
    remoteBadgePrefix: 'Remote',
    gateBadgePending: 'Decision Gate',
    gateBadgeResolved: 'Gate Resolved',
    gateDrawerHeading: 'Decision Gate',
    gateResolutionLabel: 'Resolution',
    automationBadge: 'Automation',
    prWatchBadge: 'PR Watch',
    automationDrawerHeading: 'Automation Wake Trigger',
    automationScheduleLabel: 'Schedule',
    automationNextRunLabel: 'Next run',
    crossChatBadge: 'Cross-chat',
    replyAnsweredTag: 'Answered',
    replyPendingTag: 'Pending',
    inspectorLoadingDetail: 'Loading full detail…',

    // Glossary aria
    glossaryAriaPrefix: 'Glossary: '
  }
} as const satisfies Record<ResolvedLocale, Record<string, string>>

export type I18nKey = keyof (typeof I18N_MESSAGES)['zh-CN']

export function t(locale: ResolvedLocale, key: I18nKey): string {
  return I18N_MESSAGES[locale][key]
}

export function pluralEn(count: number, singular: string, plural = `${singular}s`): string {
  return count === 1 ? singular : plural
}

export function formatTopbarStats(
  locale: ResolvedLocale,
  params: {
    hasFacetOrSearch: boolean
    visibleTaskCount: number
    taskedBotCount: number
    totalBotCount: number
    activeBotCount: number
    workingCount?: number
    needsYouCount?: number
    snoozedCount?: number
  }
): string {
  const {
    hasFacetOrSearch,
    visibleTaskCount,
    taskedBotCount,
    totalBotCount,
    activeBotCount,
    workingCount = 0,
    needsYouCount = 0,
    snoozedCount = 0
  } = params
  if (hasFacetOrSearch) {
    const botHitCnt = visibleTaskCount > 0 ? taskedBotCount : totalBotCount
    return locale === 'en'
      ? `${visibleTaskCount} ${pluralEn(visibleTaskCount, 'match', 'matches')} · ${botHitCnt} ${pluralEn(botHitCnt, 'Bot')}`
      : `命中 ${visibleTaskCount} 任务 · ${botHitCnt} Bot`
  }
  if (snoozedCount > 0) {
    const parts: string[] = []
    if (locale === 'en') {
      if (needsYouCount > 0) parts.push(`${needsYouCount} needs you`)
      if (workingCount > 0) parts.push(`${workingCount} running`)
      parts.push(`${snoozedCount} snoozed`)
      return parts.join(' · ')
    }
    if (needsYouCount > 0) parts.push(`${needsYouCount} 待拍板`)
    if (workingCount > 0) parts.push(`${workingCount} 运行中`)
    parts.push(`${snoozedCount} 延后待拍板`)
    return parts.join(' · ')
  }
  if (locale === 'en') {
    const botLabel =
      activeBotCount > 0
        ? `${activeBotCount} active ${pluralEn(activeBotCount, 'Bot')}`
        : `${totalBotCount} ${pluralEn(totalBotCount, 'Bot')}`
    return `${botLabel} · ${visibleTaskCount} ${pluralEn(visibleTaskCount, 'task')}`
  }
  const botLabel = activeBotCount > 0 ? `${activeBotCount} 活跃 Bot` : `${totalBotCount} Bot`
  return `${botLabel} · ${visibleTaskCount} 任务`
}

export function formatFilterHitSummary(
  locale: ResolvedLocale,
  params: { visibleTaskCount: number; taskedBotCount: number; totalBotCount: number }
): string {
  const { visibleTaskCount, taskedBotCount, totalBotCount } = params
  if (visibleTaskCount > 0) {
    return locale === 'en'
      ? `${visibleTaskCount} ${pluralEn(visibleTaskCount, 'task')} · ${taskedBotCount} ${pluralEn(taskedBotCount, 'Bot')}`
      : `命中 ${visibleTaskCount} 条任务 · ${taskedBotCount} 个 Bot`
  }
  if (totalBotCount > 0) {
    return locale === 'en'
      ? `0 tasks · ${totalBotCount} idle ${pluralEn(totalBotCount, 'Bot')}`
      : `命中 0 条任务 · ${totalBotCount} 个空闲 Bot`
  }
  return locale === 'en' ? '0 tasks · 0 Bots' : '命中 0 条任务 · 0 个 Bot'
}

export function formatIdleDividerLabel(
  locale: ResolvedLocale,
  count: number,
  hasFilters: boolean
): string {
  if (locale === 'en') {
    return hasFilters
      ? `Idle Bots under filter (${count})`
      : `Idle Bots in range (${count})`
  }
  return hasFilters ? `当前筛选下空闲 Bot (${count})` : `当前范围内空闲 Bot (${count})`
}

export function formatEmptyQueryTitle(
  locale: ResolvedLocale,
  query: string,
  hasFilters: boolean
): string {
  if (locale === 'en') {
    return hasFilters
      ? `No tasks match "${query}" with active filters`
      : `No tasks or Bots match "${query}"`
  }
  return hasFilters
    ? `未找到同时匹配「${query}」与当前筛选的任务`
    : `未找到匹配「${query}」的任务或 Bot`
}

export function formatWorkerFoldPillLabel(
  locale: ResolvedLocale,
  hiddenStepCount: number,
  hiddenQaCount: number,
  hiddenWorkerCount?: number,
  extra?: {
    hiddenMidMsgCount?: number
    hiddenAskCount?: number
    hiddenEscalationCount?: number
  }
): string {
  const hasMultiWorkers = (hiddenWorkerCount ?? 0) >= 2
  const midMsgs = extra?.hiddenMidMsgCount ?? 0
  const asks = extra?.hiddenAskCount ?? 0
  const escs = extra?.hiddenEscalationCount ?? 0
  if (locale === 'en') {
    const stepWord = pluralEn(hiddenStepCount, 'step')
    const extras: string[] = []
    if (hasMultiWorkers) extras.push(`${hiddenWorkerCount} Workers`)
    if (hiddenQaCount > 0) extras.push(`${hiddenQaCount} Q&A`)
    if (midMsgs > 0) extras.push(`${midMsgs} mid-run ${pluralEn(midMsgs, 'msg')}`)
    if (asks > 0) extras.push(`${asks} ${pluralEn(asks, 'ask')}`)
    if (escs > 0) extras.push(`${escs} ${pluralEn(escs, 'alert')}`)
    return extras.length > 0
      ? `⋯ Show ${hiddenStepCount} hidden ${stepWord} (${extras.join(' · ')}) ⋯`
      : `⋯ Show ${hiddenStepCount} hidden ${stepWord} ⋯`
  }
  const extras: string[] = []
  if (hasMultiWorkers) extras.push(`${hiddenWorkerCount} Worker 交接`)
  if (hiddenQaCount > 0) extras.push(`${hiddenQaCount} 轮问答`)
  if (midMsgs > 0) extras.push(`${midMsgs} 条中途消息`)
  if (asks > 0) extras.push(`${asks} 次请示`)
  if (escs > 0) extras.push(`${escs} 次中断`)
  return extras.length > 0
    ? `⋯ 展开中间 ${hiddenStepCount} 轮步骤（含 ${extras.join(' · ')}） ⋯`
    : `⋯ 展开中间 ${hiddenStepCount} 轮步骤 ⋯`
}

export function formatTruncatedBanner(
  locale: ResolvedLocale,
  visibleCount: number,
  truncatedCount: number
): string {
  if (locale === 'en') {
    return `Large history (${truncatedCount} older hidden): showing latest ${visibleCount} items for speed — narrow the time range to inspect older tasks.`
  }
  return `历史过多（已省略 ${truncatedCount} 项较早记录）：已优先加载最近 ${visibleCount} 项以保持流畅，可在筛选中按时间缩小范围。`
}

export function formatSingleSessionCountLabel(locale: ResolvedLocale, stepCount: number): string {
  if (locale === 'en') {
    return `1 session · ${stepCount} ${pluralEn(stepCount, 'step')}`
  }
  return `单会话 · ${stepCount} 轮`
}

export function formatWorkerParticipationSummary(
  locale: ResolvedLocale,
  stepCount: number,
  durationText?: string
): string {
  if (locale === 'en') {
    const base = `${stepCount} ${pluralEn(stepCount, 'step')} in this task`
    return durationText ? `${base} · ${durationText}` : base
  }
  const base = `共参与 ${stepCount} 轮`
  return durationText ? `${base} · ${durationText}` : base
}

export function formatDecisionSuccessMessage(locale: ResolvedLocale, botName: string): string {
  if (locale === 'en') {
    return `Decision sent — waking ${botName} to proceed`
  }
  return `已发送拍板指令，正在唤醒 ${botName} 处理`
}

export function formatFocusStepButtonLabel(stepIndex: number, locale: ResolvedLocale): string {
  return locale === 'en' ? `Focus #${stepIndex} Terminal` : `聚焦 #${stepIndex} 终端`
}
