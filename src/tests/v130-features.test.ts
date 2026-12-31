import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import {
  backToWorkerContainerState,
  buildBotMetaRibbonItems,
  buildBotTechDetailRows,
  buildNodeMetaRibbonItems,
  buildNodeSummaryCopyText,
  buildNodeTechDetailRows,
  clampDrawerWidth,
  countWorkerTimelineBuckets,
  createDefaultDrawerViewState,
  DRAWER_DEFAULT_WIDTH,
  DRAWER_MAX_WIDTH,
  DRAWER_MIN_WIDTH,
  DRAWER_WIDE_WIDTH,
  DRAWER_WIDTH_STORAGE_KEY,
  drillIntoWorkerStepState,
  filterWorkerContainerItems,
  isWideDrawerWidth,
  loadDrawerWidth,
  openDrawerForNodeState,
  renderBotDrawerBodyHtml,
  renderDrawerHeaderHtml,
  renderItemDrawerBodyHtml,
  renderSingleNodeDrawerBodyHtml,
  renderWorkerContainerBodyHtml,
  saveDrawerWidth,
  setDrawerStepFilterState,
  toggleDrawerWideWidth,
  toggleStepAccordionState,
  toggleTechDetailsState,
  type WorkerTimelineEntry
} from '../editor/drawer.ts'
import {
  computeMinimapRightOffset,
  loadMinimapCollapsed,
  MINIMAP_COLLAPSED_STORAGE_KEY,
  MINIMAP_HEIGHT,
  MINIMAP_WIDTH,
  saveMinimapCollapsed
} from '../editor/minimap.ts'
import { resolveEscapeAction } from '../editor/shortcuts.ts'
import { decodeBotGraphDoc } from '../editor/sync.ts'
import { filterCollaborationsForVisibleTasks, layoutUnifiedCanvas } from '../layout.ts'
import type { BotSummary, GraphNode, GraphSnapshot, TaskGraph } from '../protocol.ts'
import { I18N_MESSAGES, t } from '../shared/i18n.ts'

const REPO_ROOT = process.cwd()

function makeMemoryStorage() {
  const map = new Map<string, string>()
  return {
    map,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v)
    }
  }
}

function makeSampleStep(
  id: string,
  index: number,
  overrides: Partial<GraphNode> = {}
): WorkerTimelineEntry {
  const node: GraphNode = {
    id,
    kind: 'worker',
    milestoneKind: 'worker',
    botId: 'bot-backend',
    itemUid: 'uid-109',
    itemNumber: 109,
    dispatchId: `disp-${index}`,
    sessionId: 'sess-abcdef123456',
    shortSessionId: 'abcdef12',
    title: `Step ${index} implementation`,
    status: 'done',
    model: 'gemini-4-neon',
    startedAt: 1_767_100_000_000 + index * 120_000,
    endedAt: 1_767_100_060_000 + index * 120_000,
    updatedAt: 1_767_100_060_000 + index * 120_000,
    durationMs: 60_000,
    workspaceId: 'ws-demo-1',
    workerGroupLabel: 'demo-repo',
    description: `Prompt details for step #${index}`,
    summary: `Result summary for step #${index}`,
    links: [],
    timeline: [],
    layer: 1,
    x: 0,
    y: 0,
    width: 248,
    height: 100,
    ...overrides
  }
  return { kind: 'step', index, nodeId: id, node }
}

function makeSampleQa(id: string): WorkerTimelineEntry {
  const node: GraphNode = {
    id,
    kind: 'qa',
    milestoneKind: 'qa',
    botId: 'bot-backend',
    itemUid: 'uid-109',
    itemNumber: 109,
    title: 'Confirm drawer width default',
    status: 'done',
    qaStatus: 'answered',
    qaQuestionPreview: 'Use 400px standard and 540px wide?',
    qaAnswerPreview: 'Yes, confirmed',
    startedAt: 1_767_100_200_000,
    updatedAt: 1_767_100_250_000,
    durationMs: 50_000,
    links: [],
    timeline: [],
    layer: 1,
    x: 0,
    y: 0,
    width: 96,
    height: 36
  }
  return { kind: 'qa', nodeId: id, node }
}

test('v1.3.0 Drawer Meta Ribbon deduplicates Status/Workspace, strips local JSON remoteHost, and emits zero ? help dots', () => {
  const step1 = makeSampleStep('w:step-1', 1)
  const qa1 = makeSampleQa('qa:round-1')
  const step2 = makeSampleStep('w:step-2', 2, {
    midRunMessages: [
      {
        id: 'mr-1',
        fromLabel: 'Coordinator',
        subject: 'Tighten padding',
        bodyPreview: 'Keep 75% first-screen budget',
        createdAt: 1_767_100_300_000,
        delivered: true
      }
    ]
  })
  const items: WorkerTimelineEntry[] = [step1, qa1, step2]

  const container: GraphNode = {
    id: 'wcontainer:wg-demo',
    kind: 'worker',
    milestoneKind: 'worker',
    botId: 'bot-backend',
    itemUid: 'uid-109',
    itemNumber: 109,
    dispatchId: 'disp-2',
    sessionId: 'sess-abcdef123456',
    shortSessionId: 'abcdef12',
    title: 'Worker · demo-repo',
    status: 'done',
    model: 'gemini-4-neon',
    updatedAt: 1_767_100_400_000,
    durationMs: 8_820_000,
    workspaceId: 'ws-demo-1',
    terminalId: 'term-demo-1',
    remoteHost: '{"kind":"local","hostId":"local"}',
    workerGroupLabel: 'demo-repo',
    workerCollabMode: 'single_session',
    isWorkerContainer: true,
    workerStepsCount: 2,
    containerItems: items,
    allContainerItems: items,
    links: [],
    timeline: [],
    layer: 1,
    x: 0,
    y: 0,
    width: 356,
    height: 220
  }

  const metaZh = buildNodeMetaRibbonItems(container, {
    locale: 'zh-CN',
    isContainer: true,
    containerQaCount: 1
  })
  const joinedMeta = metaZh.map((m) => m.text).join(' | ')
  assert.ok(joinedMeta.includes('2 轮'))
  assert.ok(joinedMeta.includes('1 次拍板'))
  assert.ok(joinedMeta.includes('gemini-4-neon'))
  // Zero duplicate status or workspace name or local JSON leak
  assert.equal(joinedMeta.includes('已完成'), false, 'Status must NOT repeat in meta ribbon')
  assert.equal(joinedMeta.includes('demo-repo'), false, 'Workspace name must NOT repeat in meta ribbon')
  assert.equal(joinedMeta.includes('local'), false, 'Local JSON remoteHost must NEVER leak')

  // Genuine remote host DOES appear cleanly
  const remoteMeta = buildNodeMetaRibbonItems(
    { ...container, remoteHost: '{"kind":"remote","hostName":"gpu-box-01"}' },
    { locale: 'en', isContainer: true, containerQaCount: 1 }
  )
  assert.ok(remoteMeta.some((m) => m.text.includes('gpu-box-01')))

  const headerHtml = renderDrawerHeaderHtml({
    locale: 'zh-CN',
    eyebrowText: 'Worker 容器 · 任务 #109',
    title: container.title,
    statusText: '已完成',
    statusTone: 'done',
    metaItems: metaZh,
    actions: [{ label: '跳转工作区', primary: true, attrs: 'data-nav="workspace"' }],
    drawerWidth: DRAWER_DEFAULT_WIDTH
  })
  assert.equal(headerHtml.includes('help-dot'), false, 'Drawer header must contain zero ? help dots')
  assert.ok(headerHtml.includes('meta-ribbon'))
  assert.ok(headerHtml.includes('btn-drawer-wide-toggle'))
  assert.ok(headerHtml.includes('btn-close-inspector'))

  // Technical details are default-collapsed and every row carries copy data
  const techRows = buildNodeTechDetailRows(container, {
    locale: 'zh-CN',
    taskId: 'item:109',
    isContainer: true
  })
  assert.ok(techRows.some((r) => r.key === 'dispatchId' && r.copyValue === 'disp-2'))
  assert.ok(techRows.some((r) => r.key === 'shortSessionId' && r.copyValue === 'sess-abcdef123456'))
  assert.ok(techRows.some((r) => r.key === 'itemUid' && r.copyValue === 'uid-109'))
  assert.ok(techRows.some((r) => r.key === 'workspaceDir' && r.copyValue === 'demo-repo'))
  assert.ok(techRows.some((r) => r.key === 'botId' && r.copyValue === 'bot-backend'))

  const viewState = createDefaultDrawerViewState()
  assert.equal(viewState.techOpen, false, 'Technical details must collapse by default')

  const bodyHtml = renderWorkerContainerBodyHtml({
    container,
    items,
    viewState,
    locale: 'zh-CN',
    taskId: 'item:109',
    incoming: [],
    outgoing: []
  })
  assert.equal(bodyHtml.includes('help-dot'), false, 'Drawer body must contain zero ? help dots')
  assert.ok(bodyHtml.includes('class="d-tech-grid" hidden'), 'Technical details grid must start hidden')
  assert.ok(bodyHtml.includes('data-copy-text="disp-2"'))

  const openTechState = toggleTechDetailsState(viewState)
  assert.equal(openTechState.techOpen, true)
  const openBodyHtml = renderWorkerContainerBodyHtml({
    container,
    items,
    viewState: openTechState,
    locale: 'zh-CN',
    taskId: 'item:109',
    incoming: [],
    outgoing: []
  })
  assert.equal(openBodyHtml.includes('class="d-tech-grid" hidden'), false)

  // Summary copy text produces readable output
  const copySummary = buildNodeSummaryCopyText(container, { locale: 'zh-CN', items })
  assert.ok(copySummary.includes('Worker · demo-repo'))
  assert.ok(copySummary.includes('#1 Step 1 implementation'))
  assert.ok(copySummary.includes('[Q&A] Confirm drawer width default'))
})

test('v1.3.0 Worker timeline filter pills, inline accordion, and in-place step drill-down / back breadcrumb state machine', () => {
  const step1 = makeSampleStep('w:s1', 1)
  const qa1 = makeSampleQa('qa:q1')
  const step2 = makeSampleStep('w:s2', 2, {
    workerAsks: [
      {
        id: 'ask-1',
        questionSubject: 'API schema',
        questionText: 'Keep optional field?',
        answerText: 'Yes',
        status: 'answered',
        createdAt: 1_767_100_310_000
      }
    ]
  })
  const step3 = makeSampleStep('w:s3', 3, { status: 'failed' })
  const items: WorkerTimelineEntry[] = [step1, qa1, step2, step3]

  const buckets = countWorkerTimelineBuckets(items)
  assert.deepEqual(buckets, { all: 4, qa: 1, events: 2 })
  assert.equal(filterWorkerContainerItems(items, 'all').length, 4)
  assert.deepEqual(
    filterWorkerContainerItems(items, 'qa').map((i) => i.nodeId),
    ['qa:q1']
  )
  assert.deepEqual(
    filterWorkerContainerItems(items, 'events').map((i) => i.nodeId),
    ['w:s2', 'w:s3']
  )

  // State machine: open container -> filter -> expand accordion -> drill into step -> back to container
  let st = openDrawerForNodeState('wcontainer:wg-demo')
  assert.equal(st.containerId, 'wcontainer:wg-demo')
  assert.equal(st.drilledStepNodeId, null)

  st = setDrawerStepFilterState(st, 'events')
  assert.equal(st.stepFilter, 'events')
  assert.equal(st.expandedStepId, null)

  st = toggleStepAccordionState(st, 'w:s2')
  assert.equal(st.expandedStepId, 'w:s2')
  st = toggleStepAccordionState(st, 'w:s2')
  assert.equal(st.expandedStepId, null)
  st = toggleStepAccordionState(st, 'w:s2')

  st = drillIntoWorkerStepState(st, 'wcontainer:wg-demo', 'w:s2')
  assert.equal(st.containerId, 'wcontainer:wg-demo')
  assert.equal(st.drilledStepNodeId, 'w:s2')
  assert.equal(st.techOpen, false)

  // Drilled header renders back breadcrumb
  const drilledHeader = renderDrawerHeaderHtml({
    locale: 'zh-CN',
    eyebrowText: '第 #2 轮',
    backButton: { label: t('zh-CN', 'drawerBackToWorker'), targetNodeId: 'wcontainer:wg-demo' },
    title: step2.node.title,
    statusText: '已完成',
    statusTone: 'done',
    metaItems: buildNodeMetaRibbonItems(step2.node, { locale: 'zh-CN', stepIndex: 2 }),
    actions: [],
    drawerWidth: DRAWER_WIDE_WIDTH
  })
  assert.ok(drilledHeader.includes('data-drawer-back="wcontainer:wg-demo"'))
  assert.ok(drilledHeader.includes('返回 Worker 容器'))
  assert.ok(drilledHeader.includes('第 #2 轮'))

  // Drilled step body puts banners + Dispatch Prompt + Execution Output right on first screen
  const drilledBody = renderSingleNodeDrawerBodyHtml({
    node: step2.node,
    locale: 'zh-CN',
    taskId: 'item:109',
    nowMs: 1_767_100_500_000,
    isSnoozedActive: false,
    quickDecisionHtml: '',
    incoming: [],
    outgoing: [],
    canDrillTask: () => false,
    techOpen: false
  })
  assert.ok(drilledBody.includes('Worker 内部请示'))
  assert.ok(drilledBody.includes('派发指令正文'))
  assert.ok(drilledBody.includes('执行结果正文'))
  assert.equal(drilledBody.includes('help-dot'), false)

  // Back returns cleanly to container preserving filter & accordion
  st = backToWorkerContainerState(st)
  assert.equal(st.drilledStepNodeId, null)
  assert.equal(st.containerId, 'wcontainer:wg-demo')
  assert.equal(st.stepFilter, 'events')
  assert.equal(st.expandedStepId, 'w:s2')
})

test('v1.3.0 Item (Snoozed + Quick Decision), MR/PR Cards, and Bot Swimlane drawers prioritize first-screen content', () => {
  const nowMs = 1_767_100_000_000
  const itemNode: GraphNode = {
    id: 'item:201',
    kind: 'item',
    milestoneKind: 'created',
    botId: 'bot-backend',
    itemUid: 'uid-201',
    itemNumber: 201,
    title: 'Approve cache rollout',
    status: 'needs_you',
    isSnoozed: true,
    snoozedUntil: nowMs + 7_200_000,
    snoozedAt: nowMs - 1_800_000,
    doneMeans: 'Zero P99 regression',
    summary: 'Ready for staged deploy',
    links: [{ kind: 'mr', label: 'MR !88', ref: 'https://git.example.com/demo/app/-/merge_requests/88' }],
    timeline: [],
    layer: 0,
    x: 0,
    y: 0,
    width: 262,
    height: 96
  }
  const itemHtml = renderItemDrawerBodyHtml({
    node: itemNode,
    locale: 'zh-CN',
    taskId: 'item:201',
    nowMs,
    isSnoozedActive: true,
    effectiveSnoozedUntil: itemNode.snoozedUntil,
    effectiveSnoozedAt: itemNode.snoozedAt,
    quickDecisionHtml: '<section class="qd-card">QD_MARKER</section>',
    incoming: [],
    outgoing: [],
    canDrillTask: () => false,
    techOpen: false
  })
  const snoozePos = itemHtml.indexOf('is-snooze')
  const qdPos = itemHtml.indexOf('QD_MARKER')
  const mrPos = itemHtml.indexOf('d-mr-card')
  const techPos = itemHtml.indexOf('d-tech-details')
  assert.ok(snoozePos > -1 && qdPos > snoozePos && mrPos > qdPos && techPos > mrPos)

  // MR / PR Output drawer renders structured cards with Open + Copy Link directly on first screen
  const mrNode: GraphNode = {
    ...itemNode,
    id: 'mr:88',
    kind: 'milestone',
    milestoneKind: 'link',
    status: 'done',
    isSnoozed: false
  }
  const mrHtml = renderSingleNodeDrawerBodyHtml({
    node: mrNode,
    locale: 'en',
    taskId: 'item:201',
    nowMs,
    isSnoozedActive: false,
    quickDecisionHtml: '',
    incoming: [],
    outgoing: [],
    canDrillTask: () => false,
    techOpen: false
  })
  assert.ok(mrHtml.includes('data-external-url="https://git.example.com/demo/app/-/merge_requests/88"'))
  assert.ok(mrHtml.includes('data-copy-text="https://git.example.com/demo/app/-/merge_requests/88"'))
  assert.ok(mrHtml.includes('Copy link'))

  // Linked-only Bot drawer shows linked summary & filtered collaborations
  const linkedBot: BotSummary = {
    id: 'bot-task',
    name: '任务Bot',
    agent: 'antigravity',
    status: 'idle',
    workingCount: 0,
    needsYouCount: 0,
    waitingCount: 0,
    done24hCount: 0,
    visibleDoneCount: 0,
    totalVisibleItems: 0,
    items: []
  }
  const botMeta = buildBotMetaRibbonItems(linkedBot, {
    locale: 'zh-CN',
    visibleTaskCount: 0,
    isLinkedOnly: true
  })
  assert.ok(botMeta.some((m) => m.text === '关联协作'))
  assert.ok(buildBotTechDetailRows(linkedBot, 'zh-CN').some((r) => r.key === 'botId'))
  const botBody = renderBotDrawerBodyHtml({
    bot: linkedBot,
    visibleTasks: [],
    expandedTaskIds: new Set(),
    collaborations: [],
    isLinkedOnly: true,
    locale: 'zh-CN',
    nowMs,
    canDrillTask: () => false,
    techOpen: false
  })
  assert.ok(botBody.includes('参与了活跃跨 Bot 协作'))
})

test('v1.3.0 Drawer width clamping, wide toggle, persistence, Esc layered priority, minimap avoidance, and Worker header CSS fix', () => {
  const store = makeMemoryStorage()

  // Drawer width persistence & wide toggle
  assert.equal(loadDrawerWidth(store), DRAWER_DEFAULT_WIDTH)
  assert.equal(clampDrawerWidth(120), DRAWER_MIN_WIDTH)
  assert.equal(clampDrawerWidth(999), DRAWER_MAX_WIDTH)
  assert.equal(clampDrawerWidth(480), 480)
  assert.equal(isWideDrawerWidth(400), false)
  assert.equal(isWideDrawerWidth(540), true)
  assert.equal(toggleDrawerWideWidth(400), DRAWER_WIDE_WIDTH)
  assert.equal(toggleDrawerWideWidth(540), DRAWER_DEFAULT_WIDTH)

  saveDrawerWidth(512, store)
  assert.equal(store.map.get(DRAWER_WIDTH_STORAGE_KEY), '512')
  assert.equal(loadDrawerWidth(store), 512)

  // Snapshot document decodes new v1.3.0 drawer & minimap snapshot hints
  const decoded = decodeBotGraphDoc(
    JSON.stringify({
      kind: 'bot-task-graph',
      version: 1,
      drawerWidth: 540,
      minimapCollapsed: true,
      drawerStepFilter: 'events',
      drawerExpandedStepId: 'w:s2',
      drawerTechOpen: true
    })
  )
  assert.equal(decoded.drawerWidth, 540)
  assert.equal(decoded.minimapCollapsed, true)
  assert.equal(decoded.drawerStepFilter, 'events')
  assert.equal(decoded.drawerExpandedStepId, 'w:s2')
  assert.equal(decoded.drawerTechOpen, true)

  // Esc priority: popovers -> tooltips -> focused editable input -> close drawer
  assert.equal(
    resolveEscapeAction({ filterPopoverOpen: true, activeEditableTarget: true, drawerOpen: true }),
    'close_filter_popover'
  )
  assert.equal(
    resolveEscapeAction({ displayPopoverOpen: true, drawerOpen: true }),
    'close_display_popover'
  )
  assert.equal(
    resolveEscapeAction({ qaPopoverOpen: true, drawerOpen: true }),
    'close_qa_popover'
  )
  assert.equal(
    resolveEscapeAction({ crossPopoverOpen: true, drawerOpen: true }),
    'close_cross_popover'
  )
  assert.equal(
    resolveEscapeAction({ tooltipPinned: true, drawerOpen: true }),
    'dismiss_tooltip'
  )
  assert.equal(
    resolveEscapeAction({ activeEditableTarget: true, drawerOpen: true }),
    'blur_editable',
    'Esc while typing in Quick Decision textarea or search must blur input without closing drawer'
  )
  assert.equal(resolveEscapeAction({ drawerOpen: true }), 'close_drawer')
  assert.equal(resolveEscapeAction({}), 'none')

  // Minimap compact sizing, collapse persistence & dynamic drawer avoidance
  assert.equal(MINIMAP_WIDTH, 168)
  assert.equal(MINIMAP_HEIGHT, 96)
  assert.equal(loadMinimapCollapsed(store), false)
  saveMinimapCollapsed(true, store)
  assert.equal(store.map.get(MINIMAP_COLLAPSED_STORAGE_KEY), '1')
  assert.equal(loadMinimapCollapsed(store), true)
  assert.equal(computeMinimapRightOffset(false, 400), 14)
  assert.equal(computeMinimapRightOffset(true, 400), 414)
  assert.equal(computeMinimapRightOffset(true, 540), 554)

  // Canvas CSS & HTML structural guarantees for Worker header overflow, minimap avoidance, Display hideIdleBots & zero emojis
  const css = readFileSync(join(REPO_ROOT, 'src/editor/canvas.css'), 'utf8')
  const html = readFileSync(join(REPO_ROOT, 'src/editor/canvas.html'), 'utf8')
  const canvasTs = readFileSync(join(REPO_ROOT, 'src/editor/canvas.ts'), 'utf8')
  const drawerTs = readFileSync(join(REPO_ROOT, 'src/editor/drawer.ts'), 'utf8')

  assert.match(css, /\.wc-head-left\s*\{[^}]*min-width:\s*0;[^}]*overflow:\s*hidden;/s)
  assert.match(css, /\.wc-head-right\s*\{[^}]*flex-shrink:\s*0;/s)
  assert.match(
    css,
    /\.workspace-body\.inspector-open\s+\.minimap\s*\{[^}]*right:\s*calc\(var\(--btg-inspector-width,\s*400px\)\s*\+\s*14px\);/s
  )
  assert.ok(html.includes('id="btn-toggle-display-hide-idle"'))
  assert.ok(html.includes('id="inspector-resize-handle"'))
  assert.ok(html.includes('id="minimap-head"'))
  // Collapse middle button rendered in wc-head-right (never inside wc-head-left)
  const wcRightIdx = canvasTs.indexOf('<span class="wc-head-right">')
  const collapseBtnIdx = canvasTs.indexOf('${collapseMiddleBtnHtml}')
  assert.ok(wcRightIdx > 0 && collapseBtnIdx > wcRightIdx)
  // Zero emojis in drawer.ts
  assert.equal(/[⚙👁💬❓⚡⏰👤🔗]/u.test(drawerTs), false)
  // Exact bilingual copy for Hide idle bots
  assert.equal(I18N_MESSAGES['zh-CN'].displayHideIdleLabel, '隐藏纯空闲 Bot')
  assert.equal(
    I18N_MESSAGES['zh-CN'].displayHideIdleHintOn,
    '自动隐藏无任务且无协作连线的孤立空闲 Bot（有数据往来的保留显示）'
  )
  assert.equal(I18N_MESSAGES.en.displayHideIdleLabel, 'Hide idle bots')
  assert.equal(
    I18N_MESSAGES.en.displayHideIdleHintOn,
    'Hide bots with no visible tasks or active cross-Bot links'
  )
})

test('v1.3.0 Section 5 regression: cross-Bot corridor counts recompute strictly from filtered tasks (×9 -> ×2), isolated idle Bot hides, and linked receiver 任务Bot stays visible', () => {
  const nowMs = 1_767_100_000_000
  const makeTaskGraph = (taskId: string, num: number, status: 'needs_you' | 'done', title: string): TaskGraph => ({
    taskId,
    botId: 'bot-backend',
    botName: '后台Bot',
    itemNumber: num,
    title,
    status,
    updatedAt: nowMs - num * 1000,
    lifecycle: [],
    nodes: [
      {
        id: taskId,
        kind: 'item',
        milestoneKind: 'created',
        botId: 'bot-backend',
        itemNumber: num,
        title,
        status,
        updatedAt: nowMs - num * 1000,
        links: [],
        timeline: [],
        layer: 0,
        x: 0,
        y: 0,
        width: 262,
        height: 96
      }
    ],
    edges: [],
    bounds: { width: 320, height: 140 }
  })

  const snap: GraphSnapshot = {
    revision: 1,
    generatedAt: nowMs,
    range: 'active_24h',
    sourceStatus: {
      botsOk: true,
      itemsOk: true,
      orchestrationOk: true,
      botWorkOk: true,
      sessionsOk: true,
      warnings: []
    },
    metrics: {
      botCount: 3,
      activeBots: 1,
      visibleActiveBots: 1,
      visibleTasks: 3,
      working: 0,
      needsYou: 1,
      waiting: 0,
      done24h: 2,
      totalNodes: 3,
      totalEdges: 0,
      crossBotEdges: 1
    },
    bots: [
      {
        id: 'bot-backend',
        name: '后台Bot',
        agent: 'antigravity',
        status: 'needs_you',
        workingCount: 0,
        needsYouCount: 1,
        waitingCount: 0,
        done24hCount: 2,
        visibleDoneCount: 2,
        totalVisibleItems: 3,
        items: [
          {
            taskId: 'item:t-needs',
            nodeId: 'item:t-needs',
            number: 201,
            title: '待拍板发布审批',
            status: 'needs_you',
            updatedAt: nowMs - 10_000,
            stepCount: 2,
            dispatchCount: 1,
            subagentCount: 0,
            crossBotCount: 2,
            crossBotKinds: ['sync_back'],
            hasMrLink: false
          },
          {
            taskId: 'item:t-done-1',
            nodeId: 'item:t-done-1',
            number: 202,
            title: '已完成接口联调',
            status: 'done',
            updatedAt: nowMs - 60_000,
            stepCount: 3,
            dispatchCount: 1,
            subagentCount: 0,
            crossBotCount: 4,
            crossBotKinds: ['sync_back'],
            hasMrLink: false
          },
          {
            taskId: 'item:t-done-2',
            nodeId: 'item:t-done-2',
            number: 203,
            title: '已完成回归验证',
            status: 'done',
            updatedAt: nowMs - 120_000,
            stepCount: 2,
            dispatchCount: 1,
            subagentCount: 0,
            crossBotCount: 3,
            crossBotKinds: ['sync_back'],
            hasMrLink: false
          }
        ]
      },
      {
        id: 'bot-task',
        name: '任务Bot',
        agent: 'antigravity',
        status: 'idle',
        workingCount: 0,
        needsYouCount: 0,
        waitingCount: 0,
        done24hCount: 0,
        visibleDoneCount: 0,
        totalVisibleItems: 0,
        items: []
      },
      {
        id: 'bot-isolated-idle',
        name: '孤立空闲Bot',
        agent: 'codex',
        status: 'idle',
        workingCount: 0,
        needsYouCount: 0,
        waitingCount: 0,
        done24hCount: 0,
        visibleDoneCount: 0,
        totalVisibleItems: 0,
        items: []
      }
    ],
    collaborations: [
      {
        id: 'collab:bot-backend->bot-task:sync_back',
        fromBotId: 'bot-backend',
        fromBotName: '后台Bot',
        toBotId: 'bot-task',
        toBotName: '任务Bot',
        kind: 'sync_back',
        count: 9,
        latestSubject: '回传待拍板发布进展',
        latestAt: nowMs - 5_000,
        relatedTaskIds: ['item:t-needs', 'item:t-done-1', 'item:t-done-2'],
        primaryTaskId: 'item:t-needs',
        taskLinks: [
          {
            fromTaskId: 'item:t-needs',
            fromItemNumber: 201,
            subject: '回传待拍板发布进展',
            count: 2,
            latestAt: nowMs - 5_000
          },
          {
            fromTaskId: 'item:t-done-1',
            fromItemNumber: 202,
            subject: '回传接口联调完成',
            count: 4,
            latestAt: nowMs - 50_000
          },
          {
            fromTaskId: 'item:t-done-2',
            fromItemNumber: 203,
            subject: '回传回归验证完成',
            count: 3,
            latestAt: nowMs - 110_000
          }
        ]
      }
    ],
    attention: [],
    taskOrder: ['item:t-needs', 'item:t-done-1', 'item:t-done-2'],
    taskGraphs: {
      'item:t-needs': makeTaskGraph('item:t-needs', 201, 'needs_you', '待拍板发布审批'),
      'item:t-done-1': makeTaskGraph('item:t-done-1', 202, 'done', '已完成接口联调'),
      'item:t-done-2': makeTaskGraph('item:t-done-2', 203, 'done', '已完成回归验证')
    }
  }

  // 1. Unfiltered view: total count is ×9; 任务Bot is Linked (not idle); 孤立空闲Bot is pure idle
  const gAll = layoutUnifiedCanvas(snap, { locale: 'zh-CN' })
  const arcAll = gAll.edges.find((e) => e.category === 'cross_bot_corridor')
  assert.ok(arcAll)
  assert.equal(arcAll.count, 9)
  assert.equal(arcAll.label, '回传同步 ×9')
  assert.equal(gAll.bots.find((b) => b.botName === '任务Bot')?.isCollabLinked, true)
  assert.equal(gAll.bots.find((b) => b.botName === '任务Bot')?.isIdle, false)
  assert.equal(gAll.bots.find((b) => b.botName === '任务Bot')?.summaryText, '关联协作')
  assert.equal(gAll.bots.find((b) => b.botName === '孤立空闲Bot')?.isIdle, true)

  // 2. Filter "仅看待拍板" + hideIdleBots=true:
  //    - Arc count MUST become strictly ×2 (NOT ×9!)
  //    - Hover taskLinks MUST contain ONLY #201's link
  //    - 孤立空闲Bot MUST be hidden
  //    - 任务Bot MUST be retained because it is an active receiver of the filtered arc
  const gNeedsOnly = layoutUnifiedCanvas(snap, {
    locale: 'zh-CN',
    hideIdleBots: true,
    filter: { statuses: ['needs_you'], botIds: [], features: [], hideIdleBots: false }
  })
  assert.deepEqual(
    gNeedsOnly.bots.map((b) => b.botName),
    ['后台Bot', '任务Bot'],
    'Isolated idle Bot must be hidden while linked receiver 任务Bot is retained'
  )
  assert.equal(gNeedsOnly.hiddenIdleBotCount, 1)
  assert.equal(gNeedsOnly.linkedBotCount, 1)
  assert.equal(gNeedsOnly.idleBotCount, 0)
  const taskBotNode = gNeedsOnly.bots.find((b) => b.botName === '任务Bot')!
  assert.equal(taskBotNode.isCollabLinked, true)
  assert.equal(taskBotNode.summaryText, '关联协作')

  const arcFiltered = gNeedsOnly.edges.find((e) => e.category === 'cross_bot_corridor')
  assert.ok(arcFiltered, 'Filtered cross-Bot arc must still render')
  assert.equal(arcFiltered.count, 2, 'Filtered arc count must be 2 (never 9)')
  assert.equal(arcFiltered.label, '回传同步 ×2')
  assert.equal(arcFiltered.taskLinks?.length, 1)
  assert.equal(arcFiltered.taskLinks?.[0]?.fromItemNumber, 201)
  assert.deepEqual(arcFiltered.relatedTaskIds, ['item:t-needs'])

  // 3. Turning OFF cross-Bot arcs while hideIdleBots=true cascades cleanly: 任务Bot has 0 tasks & 0 visible arcs -> hidden!
  const gNoLines = layoutUnifiedCanvas(snap, {
    locale: 'en',
    showCrossBotLines: false,
    hideIdleBots: true,
    filter: { statuses: ['needs_you'], botIds: [], features: [], hideIdleBots: false }
  })
  assert.deepEqual(
    gNoLines.bots.map((b) => b.botName),
    ['后台Bot']
  )
  assert.equal(gNoLines.crossEdgeCount, 0)
  assert.equal(gNoLines.hiddenIdleBotCount, 2)

  // 4. Direct helper check: 0 matching visible tasks drops edge completely
  const zeroEdges = filterCollaborationsForVisibleTasks(snap.collaborations, {
    eligibleBotIds: new Set(['bot-backend', 'bot-task']),
    visibleTaskIds: new Set(['item:unrelated']),
    showCrossBotLines: true,
    hasTaskOrSearchFilter: true
  })
  assert.equal(zeroEdges.length, 0)
})
