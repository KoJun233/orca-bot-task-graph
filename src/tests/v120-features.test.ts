import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import { afterEach, assert, mockHost, mountWorker, test } from 'orca/testing'
import { collectLocalBotData, parseDecisionOptions } from '../collector.ts'
import {
  buildDecisionCommand,
  executeDecisionCommand,
  MAX_DECISION_ANSWER_LENGTH,
  resolveOrcaCliPath
} from '../decision-cli.ts'
import {
  DEFAULT_DISPLAY_PREFS,
  isDefaultDisplayPrefs,
  normalizeDisplayPrefs
} from '../editor/display-prefs.ts'
import { classifyCanvasShortcut, pickNextAttentionTask } from '../editor/shortcuts.ts'
import { renderLegendBarHtml } from '../editor/tooltip-ui.ts'
import {
  createSidebarZenController,
  type SidebarZenViewState
} from '../editor/sidebar-zen.ts'
import { buildReviewMarkdown } from '../editor/export.ts'
import { computeWheelCameraAction, isScrollableOverlayTarget, normalizeWheelDeltas } from '../editor/wheel-nav.ts'
import {
  nodeToIconId,
  renderSemanticSvg,
  SEMANTIC_ICON_REGISTRY,
  statusToIconId,
  type SemanticIconId
} from '../editor/icons.ts'
import { buildGraphSnapshot } from '../graph-builder.ts'
import {
  buildDisplayTaskGraph,
  computeFilterOptionCounts,
  computeWorkerContainerHeight,
  foldWorkerContainerItems,
  L2_HANDOFF_CONTAINER_WIDTH,
  L2_NODE_HEIGHT,
  L2_NODE_WIDTH,
  layoutUnifiedCanvas
} from '../layout.ts'
import type { CollectedData } from '../collector.ts'
import type { GraphEdge, GraphNode, SidebarSide, TaskGraph, WorkerContainerItem } from '../protocol.ts'
import {
  formatSnoozeBadgeLabel,
  formatSnoozeHoverTitle,
  formatSnoozeUntilCompact,
  formatSnoozeUntilFull,
  isItemSnoozed,
  parseRemoteHostScope,
  resolveRemoteHost
} from '../shared/format.ts'
import {
  formatDecisionSuccessMessage,
  formatSingleSessionCountLabel,
  formatTopbarStats,
  formatWorkerFoldPillLabel
} from '../shared/i18n.ts'
import {
  classifyTaskWorkers,
  formatShortSessionId,
  inferWorkerSessionRole,
  resolveWorkerSessionKey,
  type WorkerDispatchLike
} from '../worker-collab.ts'
import * as workerMod from '../worker.ts'
import { createRichFixtureEnv, type TestFixtureEnv } from './fixtures.ts'

const __dirname = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = join(__dirname, '..', '..')

let env: TestFixtureEnv | undefined
let prevBotsEnv: string | undefined
let prevDataEnv: string | undefined

afterEach(() => {
  if (prevBotsEnv === undefined) delete process.env.ORCA_BOT_GRAPH_BOTS_DIR
  else process.env.ORCA_BOT_GRAPH_BOTS_DIR = prevBotsEnv
  if (prevDataEnv === undefined) delete process.env.ORCA_BOT_GRAPH_DATA_DIR
  else process.env.ORCA_BOT_GRAPH_DATA_DIR = prevDataEnv
  env?.cleanup()
  env = undefined
})

function makeStepItem(
  index: number,
  overrides?: Partial<GraphNode>
): Extract<WorkerContainerItem, { kind: 'step' }> {
  const id = `worker:step-${index}`
  return {
    kind: 'step',
    index,
    nodeId: id,
    node: {
      id,
      kind: 'worker',
      botId: 'bot-api',
      dispatchId: `ctx-step-${index}`,
      title: overrides?.title ?? `Step ${index} execution`,
      status: overrides?.status ?? 'done',
      isCurrent: overrides?.status === 'working',
      startedAt: 1000 + index * 1000,
      durationMs: 120_000,
      links: [],
      timeline: [],
      workerGroupKey: 'wg:long-1',
      workerGroupLabel: 'feat-gateway-v2',
      layer: index,
      x: 0,
      y: 0,
      width: L2_NODE_WIDTH,
      height: L2_NODE_HEIGHT,
      ...overrides
    }
  }
}

function makeQaItem(
  id: string,
  qaStatus: 'answered' | 'pending' = 'answered',
  prompt = 'Confirm strategy?',
  answer = 'Approved'
): Extract<WorkerContainerItem, { kind: 'qa' }> {
  return {
    kind: 'qa',
    nodeId: id,
    node: {
      id,
      kind: 'qa',
      botId: 'bot-api',
      title: prompt,
      status: qaStatus === 'pending' ? 'needs_you' : 'done',
      isCurrent: qaStatus === 'pending',
      qaStatus,
      qaRounds: [
        {
          askEventId: id,
          prompts: [prompt],
          askedAt: 2000,
          status: qaStatus,
          ...(qaStatus === 'answered' ? { answerText: answer, answeredAt: 3000 } : {})
        }
      ],
      eventCount: 1,
      links: [],
      timeline: [],
      layer: 1,
      x: 0,
      y: 0,
      width: 96,
      height: 36
    }
  }
}

test('Long Worker container folding: <=4 steps stay unfolded; 12 steps with 4 Q&As fold to #1 + pill(9 steps, 4 Q&A) + #11/#12', () => {
  // 1. <= 4 steps MUST NOT fold
  const fourSteps: WorkerContainerItem[] = [
    makeStepItem(1),
    makeQaItem('qa-1'),
    makeStepItem(2),
    makeStepItem(3),
    makeStepItem(4)
  ]
  const res4 = foldWorkerContainerItems(fourSteps, { containerId: 'wc-4' })
  assert.equal(res4.canFold, false)
  assert.equal(res4.isFolded, false)
  assert.equal(res4.items.length, fourSteps.length)

  // 2. 12 steps + 4 inter-round answered Q&As -> #1 + collapsed(9 steps, 4 Q&A) + #11 + #12
  const twelveItems: WorkerContainerItem[] = []
  for (let i = 1; i <= 12; i += 1) {
    twelveItems.push(makeStepItem(i, { title: `阶段 ${i} 任务执行` }))
    if (i === 2 || i === 4 || i === 7 || i === 9) {
      twelveItems.push(makeQaItem(`qa-mid-${i}`, 'answered', `第 ${i} 轮决策确认？`, '按方案执行'))
    }
  }
  const res12 = foldWorkerContainerItems(twelveItems, { containerId: 'wc-12' })
  assert.equal(res12.canFold, true)
  assert.equal(res12.isFolded, true)
  assert.equal(res12.items.length, 4) // #1, collapsed_group, #11, #12
  assert.equal(res12.items[0].kind, 'step')
  assert.equal(res12.items[0].kind === 'step' ? res12.items[0].index : -1, 1)
  assert.equal(res12.items[1].kind, 'collapsed_group')
  if (res12.items[1].kind === 'collapsed_group') {
    assert.equal(res12.items[1].hiddenStepCount, 9)
    assert.equal(res12.items[1].hiddenQaCount, 4)
    assert.equal(res12.items[1].startStepIndex, 2)
    assert.equal(res12.items[1].endStepIndex, 10)
    assert.equal(
      formatWorkerFoldPillLabel('zh-CN', res12.items[1].hiddenStepCount, res12.items[1].hiddenQaCount),
      '⋯ 展开中间 9 轮步骤（含 4 轮问答） ⋯'
    )
    assert.equal(
      formatWorkerFoldPillLabel('en', res12.items[1].hiddenStepCount, res12.items[1].hiddenQaCount),
      '⋯ Show 9 hidden steps (4 Q&A) ⋯'
    )
  }
  assert.equal(res12.items[2].kind === 'step' ? res12.items[2].index : -1, 11)
  assert.equal(res12.items[3].kind === 'step' ? res12.items[3].index : -1, 12)
  assert.equal(formatWorkerFoldPillLabel('zh-CN', 5, 0), '⋯ 展开中间 5 轮步骤 ⋯')
  assert.equal(formatWorkerFoldPillLabel('en', 5, 0), '⋯ Show 5 hidden steps ⋯')

  // Folded height must be much smaller than expanded height
  const hFolded = computeWorkerContainerHeight(res12.items, 'compact')
  const hExpanded = computeWorkerContainerHeight(twelveItems, 'compact')
  assert.ok(hFolded < hExpanded / 2, `Expected folded height (${hFolded}) < half of expanded (${hExpanded})`)
})

test('Long Worker container protects running steps & pending Q&As in middle, auto-expands on search hits, and anchors hidden outgoing edges to fold capsule', () => {
  // 1. Protect live running step #5 and pending Q&A after #5 -> splits middle into two segments cleanly
  const itemsWithMidBlocker: WorkerContainerItem[] = [
    makeStepItem(1),
    makeStepItem(2),
    makeStepItem(3),
    makeStepItem(4),
    makeStepItem(5, { status: 'working', title: '正在执行灰度验证' }),
    makeQaItem('qa-pending-5', 'pending', '是否继续放量到 50%？'),
    makeStepItem(6),
    makeStepItem(7),
    makeStepItem(8),
    makeStepItem(9)
  ]
  const resProtected = foldWorkerContainerItems(itemsWithMidBlocker, { containerId: 'wc-prot' })
  assert.equal(resProtected.isFolded, true)
  const kinds = resProtected.items.map((it) =>
    it.kind === 'step'
      ? `step#${it.index}`
      : it.kind === 'qa'
        ? `qa:${it.nodeId}`
        : `fold:${it.hiddenStepCount}`
  )
  assert.deepEqual(kinds, [
    'step#1',
    'fold:3', // steps 2, 3, 4
    'step#5', // protected running step
    'qa:qa-pending-5', // protected pending Q&A
    'fold:2', // steps 6, 7
    'step#8',
    'step#9'
  ])

  // 2. Search penetration: query hitting hidden step #6 auto-expands & highlights step #6
  const searchableItems: WorkerContainerItem[] = Array.from({ length: 8 }, (_, idx) =>
    makeStepItem(idx + 1, {
      title: idx + 1 === 6 ? '配置 Redis 集群分片路由' : `常规构建步骤 ${idx + 1}`
    })
  )
  const resSearchHit = foldWorkerContainerItems(searchableItems, {
    containerId: 'wc-search',
    searchQuery: 'redis'
  })
  assert.equal(resSearchHit.canFold, true)
  assert.equal(resSearchHit.isFolded, false)
  assert.equal(resSearchHit.autoExpandedBySearch, true)
  assert.equal(resSearchHit.items.length, 8)
  const hitStep = resSearchHit.items[5]
  assert.equal(hitStep.kind === 'step' && hitStep.isSearchMatch, true)

  // 3. Outgoing Subagent & Handoff edges from a hidden middle step anchor cleanly onto the collapsed_group pill
  const nodes: GraphNode[] = [
    {
      id: 'item:long-1',
      kind: 'item',
      botId: 'bot-api',
      itemNumber: 301,
      title: '长链路网关改造',
      status: 'done',
      isCurrent: false,
      links: [],
      timeline: [],
      layer: 0,
      x: 0,
      y: 0,
      width: L2_NODE_WIDTH,
      height: L2_NODE_HEIGHT
    }
  ]
  const edges: GraphEdge[] = []
  let prevId = 'item:long-1'
  for (let i = 1; i <= 7; i += 1) {
    const step = makeStepItem(i).node
    nodes.push(step)
    edges.push({
      id: `e:${prevId}->${step.id}`,
      from: prevId,
      to: step.id,
      kind: i === 1 ? 'flow' : 'follow_up',
      label: i === 1 ? undefined : '追派'
    })
    prevId = step.id
  }
  const subNode: GraphNode = {
    id: 'subagent:sess-mid:sub-1',
    kind: 'subagent',
    botId: 'bot-api',
    title: 'Middle Step Code Reviewer',
    status: 'done',
    isCurrent: false,
    links: [],
    timeline: [],
    layer: 4,
    x: 0,
    y: 0,
    width: L2_NODE_WIDTH,
    height: L2_NODE_HEIGHT
  }
  nodes.push(subNode)
  edges.push({
    id: 'e:step4->sub1',
    from: 'worker:step-4', // hidden inside collapsed middle!
    to: subNode.id,
    kind: 'subagent',
    label: 'Subagent'
  })

  const baseGraph: TaskGraph = {
    taskId: 'item:long-1',
    botId: 'bot-api',
    botName: 'ApiBot',
    itemNumber: 301,
    title: '长链路网关改造',
    status: 'done',
    updatedAt: 9000,
    lifecycle: [],
    nodes,
    edges,
    bounds: { width: 1000, height: 400 }
  }

  const foldedDisplay = buildDisplayTaskGraph(baseGraph, { workerGrouping: 'grouped' })
  const container = foldedDisplay.nodes.find((n) => n.isWorkerContainer)
  assert.ok(container)
  assert.equal(container.workerCanFold, true)
  assert.equal(container.workerIsFolded, true)
  const subEdge = foldedDisplay.edges.find((e) => e.to === subNode.id)
  assert.ok(subEdge)
  assert.equal(subEdge.from, container.id)
  assert.equal(subEdge.originFromNodeId, 'worker:step-4')
  assert.ok(subEdge.anchoredCollapsedGroupId, 'Hidden middle outgoing edge must anchor to collapsed group')
  assert.ok(
    typeof subEdge.anchorOffsetY === 'number' &&
      subEdge.anchorOffsetY > 46 &&
      subEdge.anchorOffsetY < container.height,
    `anchorOffsetY (${subEdge.anchorOffsetY}) must lie within container body`
  )

  // Expanding container clears anchoredCollapsedGroupId & restores full 7 steps
  const expandedDisplay = buildDisplayTaskGraph(baseGraph, {
    workerGrouping: 'grouped',
    expandedWorkerContainerIds: [container.id]
  })
  const expContainer = expandedDisplay.nodes.find((n) => n.isWorkerContainer)
  assert.equal(expContainer?.workerIsFolded, undefined)
  assert.equal(expContainer?.containerItems?.length, 7)
  const expSubEdge = expandedDisplay.edges.find((e) => e.to === subNode.id)
  assert.equal(expSubEdge?.anchoredCollapsedGroupId, undefined)
})

test('Collector & graph builder expose full PendingDecision metadata (options, detail, recommended, multiSelect, questionId, gateId)', async () => {
  // Unit check parseDecisionOptions across real Orca object format & string format
  const parsedObj = parseDecisionOptions(
    [
      { label: '渐进灰度方案', detail: '先放量 10%，观察 24h 无异常再全量' },
      { label: '直接全量切换', detail: '发布窗口短但回滚面大' }
    ],
    0
  )
  assert.equal(parsedObj.length, 2)
  assert.equal(parsedObj[0].label, '渐进灰度方案')
  assert.equal(parsedObj[0].detail, '先放量 10%，观察 24h 无异常再全量')
  assert.equal(parsedObj[0].recommended, true)
  assert.equal(parsedObj[1].recommended, undefined)

  const parsedStr = parseDecisionOptions(['LRU（推荐）', '(Recommended) Fast', 'LFU'])
  assert.equal(parsedStr[0].label, 'LRU')
  assert.equal(parsedStr[0].recommended, true)
  assert.equal(parsedStr[1].label, 'Fast')
  assert.equal(parsedStr[1].recommended, true)
  assert.equal(parsedStr[2].recommended, undefined)

  // End-to-end fixture check with real Orca ask JSON + decision_gates table
  env = createRichFixtureEnv()
  const now = env.nowMs
  {
    const db = new DatabaseSync(env.paths.botItemsDb)
    db.prepare(
      `INSERT INTO item_events (id, item_uid, kind, actor, data, created_at) VALUES (?, 'item-102', 'commented', '{"kind":"bot","botId":"bot-planner"}', ?, ?)`
    ).run(
      901,
      JSON.stringify({
        text: '请确认 4 个新增配置字段兼容策略',
        ask: {
          context: '历史版本客户端仍在运行 v1.0 Schema，需要确认灰度与回退策略。',
          questions: [
            {
              id: 'q-compat-1',
              prompt: '请选择向后兼容策略？',
              multiSelect: true,
              recommended: 0,
              options: [
                { label: '双写兼容 + 默认值回退', detail: '零停机平滑升级，老客户端无感知' },
                { label: '强制升级校验', detail: '立即拒绝缺少新字段的旧配置' }
              ]
            }
          ]
        }
      }),
      now - 10 * 60_000
    )
    db.prepare(`UPDATE items SET question_event = 901 WHERE uid = 'item-102'`).run()
    db.close()
  }
  {
    const db = new DatabaseSync(env.paths.orchestrationDb)
    db.exec(`
      CREATE TABLE decision_gates (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL,
        task_id TEXT NOT NULL,
        question TEXT NOT NULL,
        options TEXT NOT NULL DEFAULT '[]',
        status TEXT NOT NULL DEFAULT 'pending',
        resolution TEXT,
        created_at TEXT NOT NULL,
        resolved_at TEXT
      );
    `)
    db.prepare(
      `INSERT INTO decision_gates (id, run_id, task_id, question, options, status, created_at)
       VALUES ('gate-w2-01', 'run-1', 'task-w2', '确认是否批准发布路由缓存网关？', ?, 'pending', '2026-12-25 07:55:00')`
    ).run(JSON.stringify([{ label: '批准发布', detail: '进入灰度验证', recommended: true }, '暂缓发布']))
    db.close()
  }

  const data = await collectLocalBotData({ paths: env.paths })
  assert.equal(data.decisionGates?.length, 1)
  assert.equal(data.decisionGates?.[0].id, 'gate-w2-01')

  const snap = buildGraphSnapshot(data, { range: 'active_24h', nowMs: now })
  const tg102 = snap.taskGraphs['item:item-102']
  const root102 = tg102.nodes.find((n) => n.kind === 'item')
  const tail102 = tg102.nodes.find((n) => n.kind === 'qa' && n.qaStatus === 'pending')
  assert.ok(root102?.pendingDecision)
  assert.ok(tail102?.pendingDecision)
  for (const pd of [root102.pendingDecision, tail102.pendingDecision]) {
    assert.equal(pd.botName, 'PlannerBot')
    assert.equal(pd.itemNumber, 102)
    assert.equal(pd.questionId, 'q-compat-1')
    assert.equal(pd.questionText, '请选择向后兼容策略？')
    assert.ok(pd.contextText?.includes('历史版本客户端'))
    assert.equal(pd.multiSelect, true)
    assert.equal(pd.options.length, 2)
    assert.equal(pd.options[0].label, '双写兼容 + 默认值回退')
    assert.equal(pd.options[0].detail, '零停机平滑升级，老客户端无感知')
    assert.equal(pd.options[0].recommended, true)
  }

  // Gate attaches cleanly to task-w2 worker & #101 root
  const tg101 = snap.taskGraphs['item:item-101']
  const w2 = tg101.nodes.find((n) => n.id === 'worker:ctx-w2')
  assert.equal(w2?.pendingDecision?.gateId, 'gate-w2-01')
  assert.equal(w2?.pendingDecision?.options[0]?.recommended, true)
})

test('Zero-flash Sidebar Zen controller defaults off (even with legacy v1.2.0 cache), toggles left once without probe/revert, respects viewState, and switches cleanly with Z', async () => {
  // 1. Default display prefs & v1.2.0 legacy migration: autoCollapseLeftSidebar defaults to FALSE
  //    even if localStorage still holds old `{ autoCollapseSidebars: true }` from v1.2.0!
  assert.equal(DEFAULT_DISPLAY_PREFS.autoCollapseLeftSidebar, false)
  assert.equal(DEFAULT_DISPLAY_PREFS.showInlineGlossaryHints, false)
  assert.equal(DEFAULT_DISPLAY_PREFS.showBottomLegend, false)
  assert.equal(
    isDefaultDisplayPrefs({
      showCrossBotLines: true,
      hideIdleBots: false,
      autoCollapseLeftSidebar: false,
      showInlineGlossaryHints: false,
      showBottomLegend: false
    }),
    true
  )
  assert.equal(
    isDefaultDisplayPrefs({
      showCrossBotLines: true,
      hideIdleBots: false,
      autoCollapseLeftSidebar: true,
      showInlineGlossaryHints: false,
      showBottomLegend: false
    }),
    false
  )
  assert.equal(
    normalizeDisplayPrefs({ showCrossBotLines: false, autoCollapseSidebars: true })
      .autoCollapseLeftSidebar,
    false,
    'Legacy v1.2.0 autoCollapseSidebars:true cache must NOT enable autoCollapseLeftSidebar'
  )

  // Shortcut classification for Z (and editable input guard)
  assert.equal(classifyCanvasShortcut({ key: 'z', target: { tagName: 'BODY' } }), 'toggle_zen')
  assert.equal(classifyCanvasShortcut({ key: 'Z', target: { tagName: 'BODY' } }), 'toggle_zen')
  assert.equal(classifyCanvasShortcut({ key: 'z', target: { tagName: 'TEXTAREA' } }), null)
  assert.equal(classifyCanvasShortcut({ key: 'z', target: { tagName: 'INPUT' } }), null)
  assert.equal(classifyCanvasShortcut({ key: 'z', metaKey: true, target: { tagName: 'BODY' } }), null)

  // 2. When default pref is OFF, opening the graph NEVER calls toggleSidebar (0 calls)
  const defaultOpenLog: SidebarSide[] = []
  const legacyPrefs = normalizeDisplayPrefs({ autoCollapseSidebars: true })
  assert.equal(legacyPrefs.autoCollapseLeftSidebar, false)
  if (legacyPrefs.autoCollapseLeftSidebar) {
    defaultOpenLog.push('left')
  }
  assert.deepEqual(defaultOpenLog, [], 'Default/migrated open path must make 0 toggleSidebar calls')

  // 3. When user explicitly opts in (`autoCollapseLeftSidebar = true`):
  //    Non-full-width (`1600 - 1320 = 280 > 140`) toggles `left` EXACTLY ONCE — NEVER touches `right`,
  //    NEVER triggers a second revert toggle!
  const toggleLog: SidebarSide[] = []
  let persistedViewState: SidebarZenViewState | null = null
  const zen = createSidebarZenController({
    toggleSidebar: async (side) => {
      toggleLog.push(side)
      return { ok: true, side, ran: true }
    },
    getViewportWidth: () => 1320,
    getOuterWidth: () => 1600,
    getViewState: () => persistedViewState,
    setViewState: (next) => {
      persistedViewState = next
    }
  })

  const collapseRes = await zen.autoCollapseLeftOnOpen()
  assert.equal(collapseRes.skipped, false)
  assert.equal(collapseRes.collapsed, true)
  assert.deepEqual(toggleLog, ['left'], 'Must toggle ONLY left sidebar ONCE (never right, never revert)')
  assert.equal(zen.isZenActive(), true)
  assert.deepEqual(persistedViewState, { autoCollapsedLeft: true, zenActive: true })

  // Calling autoCollapseLeftOnOpen again in the same tab is skipped (0 calls)
  const repeatRes = await zen.autoCollapseLeftOnOpen()
  assert.equal(repeatRes.skipped, true)
  assert.equal(repeatRes.reason, 'already_collapsed_tab')
  assert.deepEqual(toggleLog, ['left'])

  // 4. Reloading frame on tab switch with persisted viewState makes 0 toggle calls!
  const reloadedLog: SidebarSide[] = []
  const reloadedZen = createSidebarZenController({
    toggleSidebar: async (side) => {
      reloadedLog.push(side)
      return { ok: true, side, ran: true }
    },
    getViewportWidth: () => 1320,
    getOuterWidth: () => 1600,
    getViewState: () => persistedViewState,
    setViewState: (next) => {
      persistedViewState = next
    }
  })
  const afterReloadRes = await reloadedZen.autoCollapseLeftOnOpen()
  assert.equal(afterReloadRes.skipped, true)
  assert.equal(afterReloadRes.reason, 'already_collapsed_tab')
  assert.deepEqual(reloadedLog, [], 'Tab switch reload with persisted viewState must make 0 toggle calls')
  assert.equal(reloadedZen.isZenActive(), true)

  // 5. Pressing Z restores left sidebar with 1 single toggle (no revert, no right touch),
  //    then pressing Z again collapses it with 1 single toggle!
  const restoreRes = await reloadedZen.toggleZenMode()
  assert.equal(restoreRes.skipped, false)
  assert.equal(restoreRes.action, 'restored')
  assert.equal(restoreRes.side, 'left')
  assert.deepEqual(reloadedLog, ['left'])
  assert.equal(reloadedZen.isZenActive(), false)

  const reCollapseRes = await reloadedZen.toggleZenMode()
  assert.equal(reCollapseRes.skipped, false)
  assert.equal(reCollapseRes.action, 'collapsed')
  assert.equal(reCollapseRes.side, 'left')
  assert.deepEqual(reloadedLog, ['left', 'left'])
  assert.equal(reloadedZen.isZenActive(), true)

  // 6. Full-width (`outer - inner <= 140`) or isolated equal widths (`outer === inner`) make 0 toggle calls
  const fullWidthLog: SidebarSide[] = []
  const fullWidthZen = createSidebarZenController({
    toggleSidebar: async (side) => {
      fullWidthLog.push(side)
      return { ok: true, side, ran: true }
    },
    getViewportWidth: () => 1520,
    getOuterWidth: () => 1600
  })
  const fullRes = await fullWidthZen.autoCollapseLeftOnOpen()
  assert.equal(fullRes.skipped, true)
  assert.equal(fullRes.reason, 'full_width_or_unknown')
  assert.deepEqual(fullWidthLog, [])

  const equalWidthZen = createSidebarZenController({
    toggleSidebar: async (side) => {
      fullWidthLog.push(side)
      return { ok: true, side, ran: true }
    },
    getViewportWidth: () => 1280,
    getOuterWidth: () => 1280
  })
  const eqRes = await equalWidthZen.autoCollapseLeftOnOpen()
  assert.equal(eqRes.skipped, true)
  assert.equal(eqRes.reason, 'full_width_or_unknown')
  assert.deepEqual(fullWidthLog, [])

  // 7. Re-entrancy guard prevents overlapping toggles
  let releaseFirst!: () => void
  const blockingZen = createSidebarZenController({
    toggleSidebar: () =>
      new Promise((resolveToggle) => {
        releaseFirst = () => resolveToggle({ ok: true, side: 'left', ran: true })
      }),
    getViewportWidth: () => 1200,
    getOuterWidth: () => 1600
  })
  const firstRun = blockingZen.toggleZenMode()
  const secondRun = await blockingZen.toggleZenMode()
  assert.equal(secondRun.skipped, true)
  releaseFirst()
  const firstDone = await firstRun
  assert.equal(firstDone.skipped, false)
  assert.equal(firstDone.action, 'collapsed')
})

test('submitDecision validates inputs strictly, blocks injection, resolves CLI path, and builds official execFile argv arrays', async () => {
  // 1. CLI path resolution priority: ORCA_CLI_COMMAND > PATH > common paths > fallback
  assert.equal(
    resolveOrcaCliPath({
      env: { ORCA_CLI_COMMAND: '/custom/bin/orca', PATH: '/usr/bin' },
      platform: 'darwin',
      exists: () => true
    }),
    '/custom/bin/orca'
  )
  assert.equal(
    resolveOrcaCliPath({
      env: { PATH: '/my/tools:/usr/bin' },
      platform: 'darwin',
      exists: (p) => p === '/my/tools/orca'
    }),
    '/my/tools/orca'
  )
  assert.equal(
    resolveOrcaCliPath({
      env: { PATH: '' },
      platform: 'darwin',
      exists: (p) => p === '/opt/homebrew/bin/orca'
    }),
    '/opt/homebrew/bin/orca'
  )
  assert.equal(
    resolveOrcaCliPath({
      env: { PATH: '' },
      platform: 'darwin',
      exists: (p) => p === '/Applications/Orca.app/Contents/Resources/bin/orca'
    }),
    '/Applications/Orca.app/Contents/Resources/bin/orca'
  )

  // 2. Strict validation & anti-injection rejection
  assert.equal(buildDecisionCommand({ botName: '', itemNumber: 12, answerText: 'ok' }).ok, false)
  assert.equal(buildDecisionCommand({ botName: '--evil', itemNumber: 12, answerText: 'ok' }).ok, false)
  assert.equal(buildDecisionCommand({ botName: 'Bot;rm -rf /', itemNumber: 12, answerText: 'ok' }).ok, false)
  assert.equal(buildDecisionCommand({ botName: 'Bot\nInject', itemNumber: 12, answerText: 'ok' }).ok, false)
  assert.equal(buildDecisionCommand({ botName: 'PlannerBot', itemNumber: 0, answerText: 'ok' }).ok, false)
  assert.equal(buildDecisionCommand({ botName: 'PlannerBot', itemNumber: -3, answerText: 'ok' }).ok, false)
  assert.equal(buildDecisionCommand({ botName: 'PlannerBot', itemNumber: 1.5, answerText: 'ok' }).ok, false)
  assert.equal(buildDecisionCommand({ botName: 'PlannerBot', itemNumber: 12, answerText: '   ' }).ok, false)
  assert.equal(
    buildDecisionCommand({
      botName: 'PlannerBot',
      itemNumber: 12,
      answerText: 'a'.repeat(MAX_DECISION_ANSWER_LENGTH + 1)
    }).ok,
    false
  )
  assert.equal(buildDecisionCommand({ gateId: '--bad-gate', answerText: 'ok' }).ok, false)

  // 3. Valid Bot Item argv array (no shell interpolation, passes special chars safely inside argv)
  const itemCmd = buildDecisionCommand({
    botName: 'PlannerBot',
    itemNumber: 102,
    questionId: 'e901',
    questionText: '请选择向后兼容策略？',
    answerText: '采用双写兼容 $(whoami) `id` && 继续推进'
  })
  assert.equal(itemCmd.ok, true)
  if (itemCmd.ok) {
    assert.equal(itemCmd.mode, 'bot_item')
    assert.equal(itemCmd.args[0], 'orchestration')
    assert.equal(itemCmd.args[1], 'send')
    assert.equal(itemCmd.args[2], '--to')
    assert.equal(itemCmd.args[3], 'bot:PlannerBot')
    assert.equal(itemCmd.args[4], '--item')
    assert.equal(itemCmd.args[5], '102')
    assert.equal(itemCmd.args[6], '--type')
    assert.equal(itemCmd.args[7], 'handoff')
    assert.equal(itemCmd.args[8], '--subject')
    assert.equal(itemCmd.args[9], 'Owner decision for #102')
    assert.equal(itemCmd.args[10], '--body')
    assert.ok(itemCmd.args[11].includes('请选择向后兼容策略？'))
    assert.ok(itemCmd.args[11].includes('采用双写兼容'))
    assert.equal(itemCmd.args[12], '--json')
  }

  // 4. Valid Decision Gate argv array
  const gateCmd = buildDecisionCommand({
    gateId: 'gate-w2-01',
    answerText: '批准发布并灰度 10%'
  })
  assert.equal(gateCmd.ok, true)
  if (gateCmd.ok) {
    assert.equal(gateCmd.mode, 'decision_gate')
    assert.deepEqual(gateCmd.args, [
      'orchestration',
      'gate-resolve',
      '--id',
      'gate-w2-01',
      '--resolution',
      '批准发布并灰度 10%',
      '--json'
    ])
  }

  // 5. executeDecisionCommand with injected execFile mock: success + CLI error propagation
  const capturedCalls: Array<{ file: string; args: readonly string[] }> = []
  const okRes = await executeDecisionCommand(
    { botName: 'PlannerBot', itemNumber: 102, answerText: '采用方案 A' },
    {
      orcaBin: '/mock/bin/orca',
      execFileFn: async (file, args) => {
        capturedCalls.push({ file, args })
        return {
          stdout: JSON.stringify({ ok: true, result: { message: { id: 'msg-dec-99' } } }),
          stderr: ''
        }
      }
    }
  )
  assert.equal(okRes.ok, true)
  assert.equal(okRes.mode, 'bot_item')
  assert.equal(okRes.messageId, 'msg-dec-99')
  assert.equal(capturedCalls[0]?.file, '/mock/bin/orca')

  const failRes = await executeDecisionCommand(
    { botName: 'PlannerBot', itemNumber: 102, answerText: '采用方案 A' },
    {
      orcaBin: '/mock/bin/orca',
      execFileFn: async () => {
        const err = new Error('exit 1') as Error & { stderr?: string }
        err.stderr = JSON.stringify({ ok: false, error: { message: 'Bot offline' } })
        throw err
      }
    }
  )
  assert.equal(failRes.ok, false)
  assert.equal(failRes.error, 'Bot offline')

  assert.equal(
    formatDecisionSuccessMessage('zh-CN', 'PlannerBot'),
    '已发送拍板指令，正在唤醒 PlannerBot 处理'
  )
  assert.equal(
    formatDecisionSuccessMessage('en', 'PlannerBot'),
    'Decision sent — waking PlannerBot to proceed'
  )
})

test('Worker RPCs toggleSidebar & submitDecision reuse existing 5 capabilities with zero refusals, and v1.2.1 manifest stays zero-new-permission', async () => {
  const manifest = JSON.parse(readFileSync(join(REPO_ROOT, 'orca-plugin.json'), 'utf8')) as {
    version: string
    description: string
    execution: string
    capabilities: Array<{ kind: string }>
    contributes: {
      statusBarItems: Array<{ id: string }>
      keybindings: Array<{ key: string }>
    }
  }
  assert.equal(manifest.version, '1.3.0')
  assert.equal(/read-only/i.test(manifest.description), false, 'v1.2.1 description must remove read-only wording')
  assert.equal(manifest.execution, 'trusted-worker')
  assert.deepEqual(
    manifest.capabilities.map((c) => c.kind),
    ['workspace:read', 'workspace:write', 'agent:read', 'notifications:show', 'storage:own']
  )
  assert.equal(manifest.contributes.statusBarItems.length, 1)
  assert.equal(manifest.contributes.keybindings[0]?.key, 'Mod+Shift+B')

  const html = readFileSync(join(REPO_ROOT, 'src/editor/canvas.html'), 'utf8')
  assert.ok(html.includes('id="btn-toggle-auto-collapse-sidebars"'))

  // Worker RPC integration check
  env = createRichFixtureEnv()
  prevBotsEnv = process.env.ORCA_BOT_GRAPH_BOTS_DIR
  prevDataEnv = process.env.ORCA_BOT_GRAPH_DATA_DIR
  process.env.ORCA_BOT_GRAPH_BOTS_DIR = env.paths.botsDir
  process.env.ORCA_BOT_GRAPH_DATA_DIR = `${env.rootDir}/data`

  const host = mockHost({
    capabilities: [
      'workspace:read',
      'workspace:write',
      'agent:read',
      'notifications:show',
      'storage:own'
    ],
    results: {
      'workspace.list': { workspaces: [], truncated: false },
      'statusBar.update': { ok: true },
      'commands.run': { ran: true }
    }
  })

  const worker = await mountWorker(workerMod, { host })
  try {
    const leftRes = await worker.request('toggleSidebar', { side: 'left' })
    assert.equal(leftRes.ok, true)
    assert.equal(leftRes.ran, true)
    const rightRes = await worker.request('toggleSidebar', { side: 'right' })
    assert.equal(rightRes.ok, true)
    assert.equal(rightRes.ran, true)
    assert.deepEqual(host.callsOf('commands.run'), [
      { action: 'sidebar.left.toggle' },
      { action: 'sidebar.right.toggle' }
    ])

    // Invalid submitDecision payload fails cleanly without invoking CLI
    const invalidRes = await worker.request('submitDecision', {
      botName: '--invalid',
      itemNumber: 1,
      answerText: 'yes'
    })
    assert.equal(invalidRes.ok, false)
    assert.ok(invalidRes.error?.includes('Invalid botName'))

    // Unified canvas with search hits expands folded worker cleanly with 0 overlaps
    const data = await collectLocalBotData({ paths: env.paths })
    const snap = buildGraphSnapshot(data, { range: 'active_24h', nowMs: env.nowMs })
    const g = layoutUnifiedCanvas(snap, { expandedTaskIds: ['item:item-101'] })
    assert.ok(g.bots.length === 4)

    assert.deepEqual(worker.refusals, [])
  } finally {
    await worker.deactivate()
  }
})

// ==================== v1.2.0 Multi-Worker Session Precision & Trackpad Navigation ====================

function makeRawDispatch(
  id: string,
  title: string,
  sessionId: string | undefined,
  startMinAgo: number,
  endMinAgo: number | null,
  extra: Partial<WorkerDispatchLike> = {}
): WorkerDispatchLike {
  const base = Date.parse('2026-06-20T12:00:00.000Z')
  const start = base - startMinAgo * 60_000
  const end = endMinAgo === null ? undefined : base - endMinAgo * 60_000
  return {
    dispatchId: id,
    taskId: `t-${id}`,
    title,
    assigneeOrcaSessionId: sessionId,
    worktreeId: 'wt-gateway-v2',
    createdAt: start,
    dispatchedAt: start,
    completedAt: end,
    changedAt: end ?? start,
    taskStatus: end === undefined ? 'in_progress' : 'done',
    dispatchStatus: end === undefined ? 'active' : 'completed',
    workerState: end === undefined ? 'working' : 'done',
    ...extra
  }
}

function assertNoOverlaps(boxes: readonly { id: string; x: number; y: number; width: number; height: number }[], label: string): void {
  for (let i = 0; i < boxes.length; i += 1) {
    for (let j = i + 1; j < boxes.length; j += 1) {
      const a = boxes[i]
      const b = boxes[j]
      const overlapX = a.x < b.x + b.width - 1 && a.x + a.width > b.x + 1
      const overlapY = a.y < b.y + b.height - 1 && a.y + a.height > b.y + 1
      assert.equal(
        overlapX && overlapY,
        false,
        `${label}: overlap between ${a.id} (${a.x},${a.y},${a.width}x${a.height}) and ${b.id} (${b.x},${b.y},${b.width}x${b.height})`
      )
    }
  }
}

test('classifyTaskWorkers distinguishes all 4 collaboration modes, protects anti-false-positive role inference, and isolates Sub-workers', () => {
  const now = Date.parse('2026-06-20T12:00:00.000Z')

  // 1. Single-session follow-ups with "硬审通过：执行单提交、HTTPS 推送" MUST stay single_session & worker (no false review split)
  const singleSteps = [
    makeRawDispatch('d1', '初始化网关限流模块', '89c18371-1111-4444-8888-aaaaaaaaaaaa', 90, 80),
    makeRawDispatch('d2', '实现滑动窗口核心逻辑', '89c18371-1111-4444-8888-aaaaaaaaaaaa', 78, 66, {
      followUpOfDispatchId: 'd1'
    }),
    makeRawDispatch('d3', 'Step 1 硬审通过：执行单提交、HTTPS 推送', '89c18371-1111-4444-8888-aaaaaaaaaaaa', 64, 58, {
      followUpOfDispatchId: 'd2'
    }),
    // Nested sub-worker with different session MUST NOT pollute top-level classification!
    makeRawDispatch('d2-sub', '并发竞态静态审查子任务', 'sub99999-2222-4444-8888-bbbbbbbbbbbb', 74, 70, {
      creatorDispatchId: 'd2',
      parentTaskId: 't-d2'
    })
  ]
  const singleRes = classifyTaskWorkers(singleSteps, 'item:s1', now)
  assert.equal(singleRes.mode, 'single_session')
  assert.equal(singleRes.sessions.length, 1)
  assert.equal(singleRes.sessions[0].shortSessionId, '89c18371')
  assert.equal(singleRes.sessions[0].role, 'worker')
  assert.equal(singleRes.subWorkerDispatchIds.has('d2-sub'), true)
  assert.equal(singleRes.byDispatchId.has('d2-sub'), false)
  assert.equal(formatSingleSessionCountLabel('zh-CN', 12), '单会话 · 12 轮')
  assert.equal(formatSingleSessionCountLabel('en', 12), '1 session · 12 steps')

  // Role inference directly verifies pure review vs mixed impl/ship
  assert.equal(
    inferWorkerSessionRole([makeRawDispatch('r1', '独立代码审查与安全审计', 'rev-1', 30, 20)]),
    'review'
  )
  assert.equal(
    inferWorkerSessionRole([makeRawDispatch('r2', 'Step 1 硬审通过：执行单提交、HTTPS 推送', 'dev-1', 30, 20)]),
    'worker'
  )

  // Session key fallback precedence: assigneeOrcaSessionId > assigneeHandle > dispatchId
  assert.equal(
    resolveWorkerSessionKey({ dispatchId: 'd', assigneeOrcaSessionId: 'sess-1', assigneeHandle: 'term-1' }),
    'sess-1'
  )
  assert.equal(resolveWorkerSessionKey({ dispatchId: 'd', assigneeHandle: 'term-1' }), 'term-1')
  assert.equal(resolveWorkerSessionKey({ dispatchId: 'd' }), 'd')
  assert.equal(formatShortSessionId('orca_session_id:d180880a-9999-4444'), 'd180880a')

  // 2. Serial relay: W1 (dev) -> W2 (review) -> W3 (release) with <= 5s tolerance
  const serialSteps = [
    makeRawDispatch('s1', '开发限流核心与单元测试', 'a1111111-0000', 80, 60),
    makeRawDispatch('s2', '独立代码审查与并发安全审计', 'b2222222-0000', 60, 45), // 0ms delta (within 5s tolerance)
    makeRawDispatch('s3', '整理发布清单并推送分支提交 PR', 'c3333333-0000', 40, 30)
  ]
  const serialRes = classifyTaskWorkers(serialSteps, 'item:serial', now)
  assert.equal(serialRes.mode, 'serial_relay')
  assert.equal(serialRes.sessions.length, 3)
  assert.deepEqual(
    serialRes.sessions.map((s) => `${s.index}:${s.role}`),
    ['1:worker', '2:review', '3:release']
  )

  // 3. Ping-pong handoff: W1 -> W1 -> W2(review) -> W1 -> W2(review) -> W1
  const pingSteps = [
    makeRawDispatch('p1', '搭建核心 API 骨架', 'dev11111-aa', 90, 82),
    makeRawDispatch('p2', '补齐单测与边界校验', 'dev11111-aa', 80, 72, { followUpOfDispatchId: 'p1' }),
    makeRawDispatch('p3', '独立代码审查与接口评审', 'rev22222-bb', 70, 62),
    makeRawDispatch('p4', '按审查意见修复锁粒度问题', 'dev11111-aa', 60, 50, { followUpOfDispatchId: 'p2' }),
    makeRawDispatch('p5', '复审并发修复与安全审计', 'rev22222-bb', 48, 42, { followUpOfDispatchId: 'p3' }),
    makeRawDispatch('p6', '最终提交并推送分支', 'dev11111-aa', 40, 34, { followUpOfDispatchId: 'p4' })
  ]
  const pingRes = classifyTaskWorkers(pingSteps, 'item:ping', now)
  assert.equal(pingRes.mode, 'pingpong_handoff')
  assert.equal(pingRes.sessions.length, 2)
  assert.equal(pingRes.sessions[0].role, 'worker')
  assert.equal(pingRes.sessions[1].role, 'review')
  assert.equal(pingRes.byDispatchId.get('p1')?.isNewWorker, false)
  assert.equal(pingRes.byDispatchId.get('p1')?.isSessionSwitch, false)
  assert.equal(pingRes.byDispatchId.get('p2')?.stepTransition, 'same_session')
  assert.equal(pingRes.byDispatchId.get('p3')?.isNewWorker, true)
  assert.equal(pingRes.byDispatchId.get('p3')?.isSessionSwitch, true)
  assert.equal(pingRes.byDispatchId.get('p3')?.stepTransition, 'new_worker')
  assert.equal(pingRes.byDispatchId.get('p4')?.isNewWorker, false)
  assert.equal(pingRes.byDispatchId.get('p4')?.isSessionSwitch, true)
  assert.equal(pingRes.byDispatchId.get('p4')?.stepTransition, 'return_session')
  assert.equal(pingRes.byDispatchId.get('p5')?.stepTransition, 'return_session')
  assert.equal(pingRes.byDispatchId.get('p6')?.stepTransition, 'return_session')

  // 4. Parallel Workers: W1 & W2 run with overlapping active windows (no return)
  const parSteps = [
    makeRawDispatch('par1', '前端画布渲染实现', 'fe111111-00', 50, 20),
    makeRawDispatch('par2', '后端聚合查询实现', 'be222222-00', 45, 15)
  ]
  const parRes = classifyTaskWorkers(parSteps, 'item:par', now)
  assert.equal(parRes.mode, 'parallel_workers')
  assert.equal(parRes.sessions.length, 2)
})

function buildSyntheticSnapshotForCollabTests(now: number): CollectedData {
  const m = (minsAgo: number) => now - minsAgo * 60_000
  const dispatches: CollectedData['dispatches'] = [
    // Item 501: Serial Relay W1 (2 steps) -> W2 (review, 1 step) -> W3 (release, 1 step) + PR link
    {
      dispatchId: 'sr-1a',
      runId: 'run-501',
      taskId: 't-sr-1a',
      title: '实现自适应限流核心算法',
      taskStatus: 'done',
      dispatchStatus: 'completed',
      workerState: 'done',
      worktreeId: 'ws-gateway-v2',
      assigneeOrcaSessionId: 'a1111111-serial',
      creatorOrcaSessionId: 'sess-bot',
      createdAt: m(95),
      dispatchedAt: m(95),
      completedAt: m(82),
      changedAt: m(82)
    },
    {
      dispatchId: 'sr-1b',
      runId: 'run-501',
      taskId: 't-sr-1b',
      title: '补齐基准压测与回归单测',
      taskStatus: 'done',
      dispatchStatus: 'completed',
      workerState: 'done',
      worktreeId: 'ws-gateway-v2',
      followUpOfDispatchId: 'sr-1a',
      assigneeOrcaSessionId: 'a1111111-serial',
      creatorOrcaSessionId: 'sess-bot',
      createdAt: m(80),
      dispatchedAt: m(80),
      completedAt: m(68),
      changedAt: m(68)
    },
    {
      dispatchId: 'sr-2',
      runId: 'run-501',
      taskId: 't-sr-2',
      title: '独立代码审查与并发安全审计',
      taskStatus: 'done',
      dispatchStatus: 'completed',
      workerState: 'done',
      worktreeId: 'ws-gateway-v2',
      assigneeOrcaSessionId: 'b2222222-review',
      creatorOrcaSessionId: 'sess-bot',
      createdAt: m(65),
      dispatchedAt: m(65),
      completedAt: m(50),
      changedAt: m(50)
    },
    {
      dispatchId: 'sr-3',
      runId: 'run-501',
      taskId: 't-sr-3',
      title: '整理发布清单并推送分支提交 PR',
      taskStatus: 'done',
      dispatchStatus: 'completed',
      workerState: 'done',
      worktreeId: 'ws-gateway-v2',
      assigneeOrcaSessionId: 'c3333333-release',
      creatorOrcaSessionId: 'sess-bot',
      createdAt: m(45),
      dispatchedAt: m(45),
      completedAt: m(35),
      changedAt: m(35)
    },
    // Item 502: Ping-pong Handoff W1 <-> Review W2 (6 steps -> tests folding with hiddenWorkerCount!)
    {
      dispatchId: 'pp-1',
      runId: 'run-502',
      taskId: 't-pp-1',
      title: '重构会话路由分片结构',
      taskStatus: 'done',
      dispatchStatus: 'completed',
      workerState: 'done',
      worktreeId: 'ws-router-v3',
      assigneeOrcaSessionId: '11aa22bb-dev',
      creatorOrcaSessionId: 'sess-bot',
      createdAt: m(90),
      dispatchedAt: m(90),
      completedAt: m(82),
      changedAt: m(82)
    },
    {
      dispatchId: 'pp-2',
      runId: 'run-502',
      taskId: 't-pp-2',
      title: '实现分片缓存预热与降级回退',
      taskStatus: 'done',
      dispatchStatus: 'completed',
      workerState: 'done',
      worktreeId: 'ws-router-v3',
      followUpOfDispatchId: 'pp-1',
      assigneeOrcaSessionId: '11aa22bb-dev',
      creatorOrcaSessionId: 'sess-bot',
      createdAt: m(80),
      dispatchedAt: m(80),
      completedAt: m(72),
      changedAt: m(72)
    },
    {
      dispatchId: 'pp-3',
      runId: 'run-502',
      taskId: 't-pp-3',
      title: '首轮独立代码审查与竞态审计',
      taskStatus: 'done',
      dispatchStatus: 'completed',
      workerState: 'done',
      worktreeId: 'ws-router-v3',
      assigneeOrcaSessionId: 'd180880a-rev',
      creatorOrcaSessionId: 'sess-bot',
      createdAt: m(70),
      dispatchedAt: m(70),
      completedAt: m(62),
      changedAt: m(62)
    },
    {
      dispatchId: 'pp-4',
      runId: 'run-502',
      taskId: 't-pp-4',
      title: '修复审查发现的锁竞争与边界问题',
      taskStatus: 'done',
      dispatchStatus: 'completed',
      workerState: 'done',
      worktreeId: 'ws-router-v3',
      followUpOfDispatchId: 'pp-2',
      assigneeOrcaSessionId: '11aa22bb-dev',
      creatorOrcaSessionId: 'sess-bot',
      createdAt: m(58),
      dispatchedAt: m(58),
      completedAt: m(50),
      changedAt: m(50)
    },
    {
      dispatchId: 'pp-5',
      runId: 'run-502',
      taskId: 't-pp-5',
      title: '复审锁竞争修复与回归评审',
      taskStatus: 'done',
      dispatchStatus: 'completed',
      workerState: 'done',
      worktreeId: 'ws-router-v3',
      followUpOfDispatchId: 'pp-3',
      assigneeOrcaSessionId: 'd180880a-rev',
      creatorOrcaSessionId: 'sess-bot',
      createdAt: m(46),
      dispatchedAt: m(46),
      completedAt: m(40),
      changedAt: m(40)
    },
    {
      dispatchId: 'pp-6',
      runId: 'run-502',
      taskId: 't-pp-6',
      title: '提交最终补丁并推送 PR #512',
      taskStatus: 'done',
      dispatchStatus: 'completed',
      workerState: 'done',
      worktreeId: 'ws-router-v3',
      followUpOfDispatchId: 'pp-4',
      assigneeOrcaSessionId: '11aa22bb-dev',
      creatorOrcaSessionId: 'sess-bot',
      createdAt: m(36),
      dispatchedAt: m(36),
      completedAt: m(30),
      changedAt: m(30)
    },
    // Item 503: Parallel Workers W1 || W2
    {
      dispatchId: 'par-1',
      runId: 'run-503',
      taskId: 't-par-1',
      title: '前端图表组件开发',
      taskStatus: 'done',
      dispatchStatus: 'completed',
      workerState: 'done',
      worktreeId: 'ws-ui',
      assigneeOrcaSessionId: 'fe111111-par',
      creatorOrcaSessionId: 'sess-bot',
      createdAt: m(40),
      dispatchedAt: m(40),
      completedAt: m(15),
      changedAt: m(15)
    },
    {
      dispatchId: 'par-2',
      runId: 'run-503',
      taskId: 't-par-2',
      title: '后端聚合接口开发',
      taskStatus: 'done',
      dispatchStatus: 'completed',
      workerState: 'done',
      worktreeId: 'ws-api',
      assigneeOrcaSessionId: 'be222222-par',
      creatorOrcaSessionId: 'sess-bot',
      createdAt: m(36),
      dispatchedAt: m(36),
      completedAt: m(12),
      changedAt: m(12)
    }
  ]

  return {
    bots: [
      {
        id: 'bot-cloud',
        name: 'CloudBot',
        agent: 'claude',
        dirPath: '/demo/cloud',
        folderName: 'cloud',
        workspaceId: 'ws-gateway-v2'
      }
    ],
    items: [
      {
        uid: 'item-501',
        number: 501,
        ownerBotId: 'bot-cloud',
        chatId: 'chat-cloud',
        title: '网关限流串行接力交付',
        status: 'done',
        createdAt: m(100),
        updatedAt: m(35),
        closedAt: m(35),
        lastActivityAt: m(35)
      },
      {
        uid: 'item-502',
        number: 502,
        ownerBotId: 'bot-cloud',
        chatId: 'chat-cloud',
        title: '会话路由开发与独立审查回合交接',
        status: 'done',
        createdAt: m(95),
        updatedAt: m(30),
        closedAt: m(30),
        lastActivityAt: m(30)
      },
      {
        uid: 'item-503',
        number: 503,
        ownerBotId: 'bot-cloud',
        chatId: 'chat-cloud',
        title: '前后端并发双 Worker 交付',
        status: 'done',
        createdAt: m(45),
        updatedAt: m(12),
        closedAt: m(12),
        lastActivityAt: m(12)
      }
    ],
    itemEvents: [],
    itemQaPairs: [],
    itemLinks: [
      { itemUid: 'item-501', kind: 'dispatch', ref: 'sr-1a', addedEvent: 1 },
      { itemUid: 'item-501', kind: 'dispatch', ref: 'sr-2', addedEvent: 2 },
      { itemUid: 'item-501', kind: 'dispatch', ref: 'sr-3', addedEvent: 3 },
      { itemUid: 'item-501', kind: 'pr', ref: 'https://example.com/org/gw/pull/501', addedEvent: 4 },
      { itemUid: 'item-502', kind: 'dispatch', ref: 'pp-1', addedEvent: 1 },
      { itemUid: 'item-502', kind: 'dispatch', ref: 'pp-3', addedEvent: 2 },
      { itemUid: 'item-503', kind: 'dispatch', ref: 'par-1', addedEvent: 1 },
      { itemUid: 'item-503', kind: 'dispatch', ref: 'par-2', addedEvent: 2 }
    ],
    waitingAsks: [],
    dispatches,
    botWorks: dispatches.map((d, i) => ({
      id: `bw-${i}`,
      botId: 'bot-cloud',
      source: 'item',
      externalId: d.dispatchId.startsWith('sr') ? '501' : d.dispatchId.startsWith('pp') ? '502' : '503',
      taskId: d.taskId,
      dispatchId: d.dispatchId,
      current: false,
      createdAt: d.createdAt,
      closedAt: d.completedAt
    })),
    delegations: [],
    crossMessages: [],
    sessions: [],
    subagents: [],
    decisionGates: [],
    sessionToBotId: { 'sess-bot': 'bot-cloud' },
    sourceStatus: {
      botsFound: 1,
      botItemsOk: true,
      orchestrationOk: true,
      botWorkOk: true,
      agentSessionsOk: true,
      warnings: []
    }
  }
}

test('Serial relay chain, Ping-pong handoff container, Parallel Workers & Markdown export render cleanly with 0 overlaps', () => {
  const now = Date.parse('2026-06-20T12:00:00.000Z')
  const snap = buildGraphSnapshot(buildSyntheticSnapshotForCollabTests(now), {
    range: 'active_24h',
    nowMs: now
  })

  // 1. Serial relay (Item 501): Item -> W1(container) —审查→ W2(review card) —交接→ W3(card) -> PR
  const tg501 = snap.taskGraphs['item:item-501']
  assert.ok(tg501)
  const zh501 = buildDisplayTaskGraph(tg501, { workerGrouping: 'grouped', locale: 'zh-CN' })
  assertNoOverlaps(zh501.nodes, 'serial-501-zh')
  const w1Box = zh501.nodes.find((n) => n.isWorkerContainer && n.workerIndex === 1)
  const w2Box = zh501.nodes.find((n) => n.kind === 'worker' && n.workerIndex === 2)
  const w3Box = zh501.nodes.find((n) => n.kind === 'worker' && n.workerIndex === 3)
  const prBox = zh501.nodes.find((n) => n.milestoneKind === 'link')
  assert.ok(w1Box && w2Box && w3Box && prBox)
  assert.equal(w2Box.workerRole, 'review')
  assert.ok(w1Box.x + w1Box.width < w2Box.x && w2Box.x + w2Box.width < w3Box.x && w3Box.x + w3Box.width < prBox.x)
  const reviewEdgeZh = zh501.edges.find((e) => e.from === w1Box.id && e.to === w2Box.id)
  const handoffEdgeZh = zh501.edges.find((e) => e.from === w2Box.id && e.to === w3Box.id)
  assert.equal(reviewEdgeZh?.label, '审查')
  assert.equal(reviewEdgeZh?.handoffRole, 'review')
  assert.equal(handoffEdgeZh?.label, '交接')
  assert.equal(handoffEdgeZh?.handoffRole, 'handoff')

  const en501 = buildDisplayTaskGraph(tg501, { workerGrouping: 'grouped', locale: 'en' })
  assert.equal(en501.edges.find((e) => e.handoffRole === 'review')?.label, 'Review')
  assert.equal(en501.edges.find((e) => e.handoffRole === 'handoff')?.label, 'Handoff')

  // 2. Ping-pong handoff (Item 502): 6 steps -> single chronological handoff container, folded by default with hiddenWorkerCount!
  const tg502 = snap.taskGraphs['item:item-502']
  assert.ok(tg502)
  const folded502 = buildDisplayTaskGraph(tg502, { workerGrouping: 'grouped', locale: 'zh-CN' })
  assertNoOverlaps(folded502.nodes, 'pingpong-502-folded')
  const ppContainer = folded502.nodes.find((n) => n.isWorkerContainer)
  assert.ok(ppContainer)
  assert.equal(ppContainer.workerCollabMode, 'pingpong_handoff')
  assert.equal(ppContainer.width, L2_HANDOFF_CONTAINER_WIDTH)
  assert.equal(ppContainer.workerIsFolded, true)
  const foldPill = ppContainer.containerItems?.find((i) => i.kind === 'collapsed_group')
  assert.ok(foldPill && foldPill.kind === 'collapsed_group')
  assert.equal(foldPill.hiddenStepCount, 3)
  assert.equal(foldPill.hiddenWorkerCount, 2)
  assert.equal(
    formatWorkerFoldPillLabel('zh-CN', foldPill.hiddenStepCount, foldPill.hiddenQaCount, foldPill.hiddenWorkerCount),
    '⋯ 展开中间 3 轮步骤（含 2 Worker 交接） ⋯'
  )
  assert.equal(
    formatWorkerFoldPillLabel('en', foldPill.hiddenStepCount, 2, foldPill.hiddenWorkerCount),
    '⋯ Show 3 hidden steps (2 Workers · 2 Q&A) ⋯'
  )

  // Search penetration by short session ID 'd180880a' auto-expands ping-pong container!
  const search502 = buildDisplayTaskGraph(tg502, {
    workerGrouping: 'grouped',
    searchQuery: 'd180880a',
    locale: 'zh-CN'
  })
  const expandedBySearch = search502.nodes.find((n) => n.isWorkerContainer)
  assert.equal(expandedBySearch?.workerIsFolded, undefined)
  assert.equal(expandedBySearch?.workerAutoExpandedBySearch, true)
  assert.equal(expandedBySearch?.containerItems?.length, 6)

  // 3. Parallel Workers (Item 503): W1 on spine, W2 parallel below with `并行` / `Parallel` label & 0 overlaps
  const tg503 = snap.taskGraphs['item:item-503']
  assert.ok(tg503)
  const par503 = buildDisplayTaskGraph(tg503, { workerGrouping: 'grouped', locale: 'zh-CN' })
  assertNoOverlaps(par503.nodes, 'parallel-503')
  const parEdge = par503.edges.find((e) => e.parallelWorker)
  assert.ok(parEdge)
  assert.equal(parEdge.label, '并行')
  const par503En = buildDisplayTaskGraph(tg503, { workerGrouping: 'grouped', locale: 'en' })
  assert.equal(par503En.edges.find((e) => e.parallelWorker)?.label, 'Parallel')

  // 4. Unified canvas & bilingual Markdown export tag Worker steps clearly ([W1], [W2 · 审查 · 新 Worker])
  const unifiedZh = layoutUnifiedCanvas(snap, {
    expandedTaskIds: ['item:item-501', 'item:item-502', 'item:item-503'],
    locale: 'zh-CN'
  })
  assertNoOverlaps(
    [...unifiedZh.bots, ...unifiedZh.tasks, ...unifiedZh.chainNodes],
    'unified-all-collab-modes'
  )
  const mdZh = buildReviewMarkdown(snap, unifiedZh, { locale: 'zh-CN', range: 'active_24h', exportedAt: now })
  assert.ok(mdZh.includes('[W1]'), 'ZH markdown should tag W1 steps')
  assert.ok(mdZh.includes('[W2 · 审查 · 新 Worker]'), 'ZH markdown should tag new review W2 step')
  assert.ok(mdZh.includes('串行接力') && mdZh.includes('回合交接') && mdZh.includes('并发多 Worker'))

  const unifiedEn = layoutUnifiedCanvas(snap, { expandedTaskIds: ['item:item-502'], locale: 'en' })
  const mdEn = buildReviewMarkdown(snap, unifiedEn, { locale: 'en', range: 'active_24h', exportedAt: now })
  assert.ok(mdEn.includes('[W2 · Review · New]'), 'EN markdown should tag new review W2 step')
})

test('macOS trackpad Figma-style wheel-nav separates pan vs cursor-centered pinch/Cmd+wheel zoom and protects scrollable overlays', () => {
  const opts = {
    viewportWidth: 1200,
    viewportHeight: 800,
    viewportLeft: 0,
    viewportTop: 50,
    minScale: 0.28,
    maxScale: 2.0
  }
  const cam = { scale: 1.0, tx: 100, ty: 80 }

  // 1. Plain wheel (ctrlKey=false, metaKey=false) => Pan ONLY, scale unchanged
  const panAct = computeWheelCameraAction(
    cam,
    { deltaX: 24, deltaY: 40, deltaMode: 0, ctrlKey: false, metaKey: false, clientX: 600, clientY: 450 },
    opts
  )
  assert.equal(panAct.kind, 'pan')
  assert.equal(panAct.next.scale, 1.0)
  assert.equal(panAct.next.tx, 76)
  assert.equal(panAct.next.ty, 40)

  // 2. Shift + vertical wheel (deltaX=0) => Horizontal pan
  const shiftPan = computeWheelCameraAction(
    cam,
    { deltaX: 0, deltaY: 60, shiftKey: true, ctrlKey: false, metaKey: false, clientX: 600, clientY: 450 },
    opts
  )
  assert.equal(shiftPan.kind, 'pan')
  assert.equal(shiftPan.next.tx, 40)
  assert.equal(shiftPan.next.ty, 80)
  assert.equal(shiftPan.next.scale, 1.0)

  // 3. deltaMode line (1) & page (2) normalization
  assert.deepEqual(normalizeWheelDeltas({ deltaX: 2, deltaY: 3, deltaMode: 1 }, 800), { dx: 32, dy: 48 })
  assert.deepEqual(normalizeWheelDeltas({ deltaX: 0, deltaY: 1, deltaMode: 2 }, 800), { dx: 0, dy: 680 })

  // 4. Trackpad pinch (ctrlKey=true) => Smooth cursor-centered zoom (world coordinate under cursor stays invariant!)
  const cursorX = 500
  const cursorY = 350
  const worldBeforeX = (cursorX - opts.viewportLeft - cam.tx) / cam.scale
  const worldBeforeY = (cursorY - opts.viewportTop - cam.ty) / cam.scale
  const pinchZoom = computeWheelCameraAction(
    cam,
    { deltaX: 0, deltaY: -10, ctrlKey: true, metaKey: false, clientX: cursorX, clientY: cursorY },
    opts
  )
  assert.equal(pinchZoom.kind, 'zoom')
  assert.ok(pinchZoom.next.scale > cam.scale && pinchZoom.next.scale < 1.12)
  const worldAfterX = (cursorX - opts.viewportLeft - pinchZoom.next.tx) / pinchZoom.next.scale
  const worldAfterY = (cursorY - opts.viewportTop - pinchZoom.next.ty) / pinchZoom.next.scale
  assert.ok(Math.abs(worldAfterX - worldBeforeX) < 1e-6)
  assert.ok(Math.abs(worldAfterY - worldBeforeY) < 1e-6)

  // 5. Cmd + wheel (metaKey=true) zooms out smoothly & clamps within [minScale, maxScale]
  const cmdZoomOut = computeWheelCameraAction(
    { scale: 0.3, tx: 0, ty: 0 },
    { deltaX: 0, deltaY: 120, ctrlKey: false, metaKey: true, clientX: 400, clientY: 300 },
    opts
  )
  assert.equal(cmdZoomOut.kind, 'zoom')
  assert.ok(cmdZoomOut.next.scale >= opts.minScale && cmdZoomOut.next.scale < 0.3)

  // 6. Overlay target guard prevents hijacking scrollable drawers/popovers
  const makeTarget = (matchedSelector: string | null) =>
    ({
      closest: (sel: string) =>
        matchedSelector && sel.includes(matchedSelector) ? ({} as Element) : null
    }) as unknown as EventTarget

  assert.equal(isScrollableOverlayTarget(makeTarget('.inspector')), true)
  assert.equal(isScrollableOverlayTarget(makeTarget('.display-popover')), true)
  assert.equal(isScrollableOverlayTarget(makeTarget('.filter-popover')), true)
  assert.equal(isScrollableOverlayTarget(makeTarget('.qa-popover')), true)
  assert.equal(isScrollableOverlayTarget(makeTarget('.cross-popover')), true)
  assert.equal(isScrollableOverlayTarget(makeTarget(null)), false)
  assert.equal(isScrollableOverlayTarget(null), false)
})

// ==================== v1.2.0 Ultimate Iteration: P0+P1 Interactions, Subagent Attribution, SVG Registry & IPC Stress ====================

test('P0-1/2/3 & P1-5/6/7: midRunMessages, workerAsks, escalations, retries, replyStatus, cross_chat, automation, gates & remote host', () => {
  const now = Date.parse('2026-06-21T10:00:00.000Z')
  const m = (minsAgo: number) => now - minsAgo * 60_000

  const data: CollectedData = {
    bots: [
      { id: 'bot-a', name: 'AlphaBot', agent: 'claude', dirPath: '/demo/alpha', folderName: 'alpha', workspaceId: 'ws-a' },
      { id: 'bot-b', name: 'BetaBot', agent: 'codex', dirPath: '/demo/beta', folderName: 'beta', workspaceId: 'ws-b' }
    ],
    items: [
      {
        uid: 'item-p0',
        number: 601,
        ownerBotId: 'bot-a',
        chatId: 'chat-a-home',
        title: '全量交互验证任务',
        status: 'waiting',
        waitEvent: 2,
        createdAt: m(120),
        updatedAt: m(5),
        lastActivityAt: m(5)
      },
      {
        uid: 'item-b1',
        number: 602,
        ownerBotId: 'bot-b',
        chatId: 'chat-b-home',
        title: '下游协作任务',
        status: 'done',
        createdAt: m(100),
        updatedAt: m(10),
        closedAt: m(10),
        lastActivityAt: m(10)
      }
    ],
    itemEvents: [
      {
        id: 2,
        itemUid: 'item-p0',
        kind: 'status',
        actor: '{"kind":"bot"}',
        data: '{"from":"working","to":"waiting","note":"等待 CI 自动化巡检触发"}',
        createdAt: m(10)
      }
    ],
    itemQaPairs: [],
    itemLinks: [
      { itemUid: 'item-p0', kind: 'dispatch', ref: 'd-p0-1', addedEvent: 1 },
      { itemUid: 'item-p0', kind: 'automation', ref: 'auto-ci-watch', addedEvent: 2 }
    ],
    waitingAsks: [],
    dispatches: [
      {
        dispatchId: 'd-p0-1',
        runId: 'run-p0',
        taskId: 't-p0-1',
        title: '实现核心网关熔断器',
        taskStatus: 'done',
        dispatchStatus: 'completed',
        workerState: 'done',
        worktreeId: 'ws-gw',
        assigneeOrcaSessionId: 'sess-w-p0',
        creatorOrcaSessionId: 'chat-a-home',
        createdAt: m(110),
        dispatchedAt: m(110),
        completedAt: m(60),
        changedAt: m(60)
      },
      {
        dispatchId: 'd-p0-2',
        runId: 'run-p0',
        taskId: 't-p0-2',
        title: '修复重试并验证分布式锁',
        taskStatus: 'done',
        dispatchStatus: 'completed',
        workerState: 'done',
        worktreeId: 'ws-gw',
        retryOfDispatchId: 'd-p0-1',
        assigneeOrcaSessionId: 'sess-w-p0',
        creatorOrcaSessionId: 'chat-a-home',
        failureCount: 1,
        createdAt: m(55),
        dispatchedAt: m(55),
        completedAt: m(20),
        changedAt: m(20)
      }
    ],
    midRunMessages: [
      {
        id: 'mm-1',
        runId: 'run-p0',
        dispatchId: 'd-p0-1',
        fromHandle: 'bot:AlphaBot',
        toHandle: 'dispatch:d-p0-1',
        subject: '追加约束：保留旧版指标名兼容',
        bodyPreview: '请同时保留旧版 prometheus 指标别名避免告警面板断流。',
        type: 'handoff',
        createdAt: m(95),
        deliveredAt: m(94),
        delivered: true
      }
    ],
    workerAsks: [
      {
        messageId: 'wa-1',
        runId: 'run-p0',
        dispatchId: 'd-p0-1',
        askerHandle: 'orca_session_id:sess-w-p0',
        questionSubject: '熔断阈值默认值确认',
        questionText: '错误率阈值默认用 5% 还是 10%？',
        answerMessageId: 'wa-1-ans',
        answerText: '默认 5%，支持环境变量覆盖。',
        status: 'answered',
        createdAt: m(85),
        answeredAt: m(83)
      }
    ],
    escalations: [
      {
        id: 'esc-1',
        runId: 'run-p0',
        dispatchId: 'd-p0-1',
        taskId: 't-p0-1',
        fromHandle: 'orca_session_id:sess-w-p0',
        subject: 'Blocked: Redis 测试容器启动超时',
        bodyPreview: '端口 6379 已被占用，等待切换隔离端口后自动恢复。',
        createdAt: m(78)
      }
    ],
    decisionGates: [
      {
        id: 'gate-p0',
        runId: 'run-p0',
        taskId: 't-p0-2',
        question: '确认放行生产熔断开关？',
        options: [{ label: '放行', recommended: true }, { label: '暂缓' }],
        status: 'resolved',
        resolution: '放行',
        createdAt: m(30),
        resolvedAt: m(25)
      }
    ],
    remoteDispatches: [
      {
        dispatchId: 'd-p0-2',
        environmentId: 'prod-gpu-02',
        taskId: 't-p0-2',
        status: 'completed'
      }
    ],
    automations: {
      'auto-ci-watch': {
        id: 'auto-ci-watch',
        name: 'CI 夜间回归巡检',
        rrule: 'FREQ=HOURLY;INTERVAL=2',
        nextRunAt: now + 30 * 60_000,
        enabled: true
      }
    },
    prWatches: [
      {
        botId: 'bot-a',
        prSubject: 'org/gw#601',
        itemUid: 'item-p0',
        updatedAt: m(8)
      }
    ],
    botWorks: [],
    delegations: [],
    crossMessages: [
      {
        id: 'cm-cross-1',
        runId: 'run-p0',
        fromSessionId: 'chat-a-home',
        toSessionId: 'chat-b-home',
        fromHandle: 'orca_session_id:chat-a-home',
        toHandle: 'orca_session_id:chat-b-home',
        subject: '请确认下游接口字段兼容',
        bodyPreview: '核对 v2 响应结构',
        type: 'question',
        createdAt: m(40)
      },
      {
        id: 'cm-samebot-1',
        runId: 'run-p0',
        fromSessionId: 'chat-a-home',
        toSessionId: 'chat-a-side',
        fromHandle: 'orca_session_id:chat-a-home',
        toHandle: 'orca_session_id:chat-a-side',
        subject: '同步设计群的灰度配置结论',
        bodyPreview: '同一 Bot 的另一会话返回配置参数',
        type: 'question',
        createdAt: m(35)
      }
    ],
    botRequestOutcomes: [
      { messageId: 'cm-cross-1', outcome: 'answered', recordedAt: m(38) },
      { messageId: 'cm-samebot-1', awaiting: true }
    ],
    repliedMessageIds: ['cm-cross-1'],
    sessions: [],
    subagents: [],
    sessionToBotId: {
      'chat-a-home': 'bot-a',
      'chat-a-side': 'bot-a',
      'chat-b-home': 'bot-b'
    },
    sourceStatus: {
      botsOk: true,
      itemsOk: true,
      orchestrationOk: true,
      botWorkOk: true,
      sessionsOk: true,
      warnings: []
    }
  }

  const snap = buildGraphSnapshot(data, { range: 'active_24h', nowMs: now })
  const tg = snap.taskGraphs['item:item-p0']
  assert.ok(tg)

  const w1 = tg.nodes.find((n) => n.id === 'worker:d-p0-1')
  const w2 = tg.nodes.find((n) => n.id === 'worker:d-p0-2')
  assert.ok(w1 && w2)
  // P0-1 mid-run message
  assert.equal(w1.midRunMessages?.length, 1)
  assert.equal(w1.midRunMessages?.[0].delivered, true)
  // P0-2 worker internal ask
  assert.equal(w1.workerAsks?.length, 1)
  assert.equal(w1.workerAsks?.[0].status, 'answered')
  assert.equal(w1.workerAsks?.[0].responseDurationMs, 2 * 60_000)
  // P0-3 escalation recovered + retry flag
  assert.equal(w1.escalations?.length, 1)
  assert.equal(w1.escalations?.[0].recovered, true)
  assert.equal(w2.isRetry, true)
  assert.equal(w2.retryOfDispatchId, 'd-p0-1')
  // P1-7 remote host & decision gate
  assert.equal(w2.remoteHost, 'prod-gpu-02')
  assert.equal(w2.gateInfo?.status, 'resolved')
  assert.equal(w2.gateInfo?.resolution, '放行')
  // P1-6 automation & PR watch nodes emitted cleanly
  const autoNodes = tg.nodes.filter((n) => n.milestoneKind === 'automation')
  assert.equal(autoNodes.length, 2)
  assert.ok(autoNodes.some((n) => n.automationInfo?.name === 'CI 夜间回归巡检'))
  assert.ok(autoNodes.some((n) => n.automationInfo?.kind === 'pr_watch' && n.automationInfo?.prSubject === 'org/gw#601'))
  // P1-5 cross-bot replyStatus = answered (corridor + drawer crossLinks, no redundant cross-bot child card) + same-bot cross_chat kept in-tree!
  assert.equal(snap.collaborations.length, 1, 'Same-bot cross_chat must NOT create a self-loop corridor arc')
  assert.equal(snap.collaborations[0].replyStatus, 'answered')
  assert.equal(
    tg.nodes.some((n) => n.kind === 'cross_bot' && n.crossKind !== 'cross_chat'),
    false,
    'Cross-Bot question/handoff/sync_back must NOT duplicate dashed child cards inside expanded TaskGraph'
  )
  const rootP0 = tg.nodes.find((n) => n.id === 'item:item-p0')
  const outCrossLink = rootP0?.crossLinks?.find(
    (cl) => cl.direction === 'outgoing' && cl.kind === 'question' && cl.peerBotId === 'bot-b'
  )
  assert.ok(outCrossLink, 'Expected outgoing cross-Bot link retained on Task root for right inspector drawer')
  assert.equal(outCrossLink.replyStatus, 'answered')
  const crossChatNode = tg.nodes.find((n) => n.kind === 'cross_bot' && n.crossKind === 'cross_chat')
  assert.ok(crossChatNode, 'Expected dedicated cross_chat branch card for same-Bot distinct session')
  assert.equal(crossChatNode.replyStatus, 'pending')

  // Layout & container height accommodate interaction badge sub-rows with 0 overlaps
  const unified = layoutUnifiedCanvas(snap, { expandedTaskIds: ['item:item-p0'], locale: 'zh-CN' })
  assertNoOverlaps([...unified.bots, ...unified.tasks, ...unified.chainNodes], 'p0-p1-all-interactions')
  const md = buildReviewMarkdown(snap, unified, { locale: 'zh-CN', range: 'active_24h', exportedAt: now })
  assert.ok(md.includes('追加消息 ×1'))
  assert.ok(md.includes('请示 ×1'))
  assert.ok(md.includes('中断已恢复'))
  assert.ok(md.includes('CI 夜间回归巡检'))
  assert.ok(md.includes('prod-gpu-02'))

  // Fold pill includes hidden mid-run message / ask / escalation counts cleanly
  assert.equal(
    formatWorkerFoldPillLabel('zh-CN', 5, 1, undefined, { hiddenMidMsgCount: 2, hiddenAskCount: 1 }),
    '⋯ 展开中间 5 轮步骤（含 1 轮问答 · 2 条中途消息 · 1 次请示） ⋯'
  )
  assert.equal(
    formatWorkerFoldPillLabel('en', 5, 0, undefined, { hiddenMidMsgCount: 1 }),
    '⋯ Show 5 hidden steps (1 mid-run msg) ⋯'
  )
})

test('P0-4 Regression: Home Chat subagents from earlier Item #110 (Cover/Icon Designer) NEVER leak onto later Item #113', () => {
  const now = Date.parse('2026-06-21T12:00:00.000Z')
  const day = 24 * 3_600_000
  const hour = 3_600_000

  const data: CollectedData = {
    bots: [
      { id: 'bot-personal', name: '个人Bot', agent: 'antigravity', dirPath: '/demo/p', folderName: 'p' }
    ],
    items: [
      {
        uid: 'item-110',
        number: 110,
        ownerBotId: 'bot-personal',
        chatId: 'home-chat-personal',
        title: '设计商店封面图与插件图标',
        status: 'done',
        createdAt: now - 3 * day,
        updatedAt: now - 2 * day,
        closedAt: now - 2 * day,
        lastActivityAt: now - 2 * day
      },
      {
        uid: 'item-113',
        number: 113,
        ownerBotId: 'bot-personal',
        chatId: 'home-chat-personal',
        title: '开发 Bot Task Graph v1.2.0',
        status: 'working',
        createdAt: now - 2 * hour,
        updatedAt: now - 5 * 60_000,
        lastActivityAt: now - 5 * 60_000
      }
    ],
    itemEvents: [],
    itemQaPairs: [],
    itemLinks: [],
    waitingAsks: [],
    dispatches: [],
    botWorks: [],
    delegations: [],
    crossMessages: [],
    sessions: [],
    subagents: [
      {
        sessionId: 'home-chat-personal',
        subagentId: 'sub-cover',
        itemId: 'ji-1',
        label: 'Cover Designer',
        state: 'completed',
        startedAt: now - 3 * day + 15 * 60_000,
        settledAt: now - 3 * day + 25 * 60_000
      },
      {
        sessionId: 'home-chat-personal',
        subagentId: 'sub-icon',
        itemId: 'ji-2',
        label: 'Icon Designer',
        state: 'completed',
        startedAt: now - 3 * day + 30 * 60_000,
        settledAt: now - 3 * day + 40 * 60_000
      },
      {
        sessionId: 'home-chat-personal',
        subagentId: 'sub-audit-113',
        itemId: 'ji-3',
        label: 'Interaction Audit Researcher',
        state: 'completed',
        startedAt: now - 1 * hour,
        settledAt: now - 45 * 60_000
      }
    ],
    sessionToBotId: { 'home-chat-personal': 'bot-personal' },
    sourceStatus: {
      botsOk: true,
      itemsOk: true,
      orchestrationOk: true,
      botWorkOk: true,
      sessionsOk: true,
      warnings: []
    }
  }

  // 1. Under range='all': #110 owns Cover/Icon Designer ONLY; #113 owns Audit Researcher ONLY
  const snapAll = buildGraphSnapshot(data, { range: 'all', nowMs: now })
  const subs110 = snapAll.taskGraphs['item:item-110'].nodes.filter((n) => n.kind === 'subagent').map((n) => n.title)
  const subs113All = snapAll.taskGraphs['item:item-113'].nodes.filter((n) => n.kind === 'subagent').map((n) => n.title)
  assert.deepEqual(subs110.sort(), ['Cover Designer', 'Icon Designer'])
  assert.deepEqual(subs113All, ['Interaction Audit Researcher'])

  // 2. Under range='active_24h' (#110 is outside window!): #113 MUST STILL NEVER steal Cover/Icon Designer!
  const snap24h = buildGraphSnapshot(data, { range: 'active_24h', nowMs: now })
  assert.equal(snap24h.taskGraphs['item:item-110'], undefined)
  const subs113Active = snap24h.taskGraphs['item:item-113'].nodes.filter((n) => n.kind === 'subagent').map((n) => n.title)
  assert.deepEqual(subs113Active, ['Interaction Audit Researcher'])
})

test('Custom Semantic SVG Icon Registry has zero emojis, unique paths per status/interaction, and clean canvas sources', () => {
  const iconIds = Object.keys(SEMANTIC_ICON_REGISTRY) as SemanticIconId[]
  assert.ok(iconIds.length >= 30, `Expected >= 30 custom semantic icons, got ${iconIds.length}`)

  const emojiRe = /\p{Extended_Pictographic}/u
  const statusList = ['working', 'needs_you', 'waiting', 'done', 'failed', 'canceled', 'planned', 'idle'] as const
  const statusIconIds = new Set(statusList.map((s) => statusToIconId(s)))
  assert.equal(statusIconIds.size, statusList.length, 'Every NodeStatus must map to its own distinct semantic icon')

  const svgBodySet = new Set<string>()
  for (const id of iconIds) {
    const svg = renderSemanticSvg(id, { size: 16 })
    assert.ok(svg.includes('viewBox="0 0 16 16"'), `Icon ${id} must use uniform 16x16 viewBox`)
    assert.equal(emojiRe.test(svg), false, `Icon ${id} must not contain Unicode emojis`)
    svgBodySet.add(SEMANTIC_ICON_REGISTRY[id].svgBody.trim())
  }
  assert.equal(svgBodySet.size, iconIds.length, 'Every registered semantic icon must have unique SVG geometry')

  // Distinct icons for Owner approval vs Worker ask, Sub-worker vs Subagent, Dev vs Review vs Release, PR vs Automation vs Gate
  assert.equal(nodeToIconId({ kind: 'qa' }), 'event_decision_seal')
  assert.notEqual(nodeToIconId({ kind: 'qa' }), 'event_worker_ask')
  assert.equal(nodeToIconId({ kind: 'milestone', milestoneKind: 'link' }), 'node_pr_merge')
  assert.equal(nodeToIconId({ kind: 'milestone', milestoneKind: 'automation' }), 'trigger_automation')
  assert.equal(nodeToIconId({ kind: 'milestone', milestoneKind: 'gate' }), 'trigger_gate')
  assert.equal(nodeToIconId({ kind: 'cross_bot', crossKind: 'cross_chat' }), 'cross_chat')

  // Ensure ZERO cheap UI emojis remain in icons.ts, canvas.ts, or canvas.html
  const forbiddenEmojis = /[⚙👁💬❓⚡⏰👤🔗]/u
  for (const rel of ['src/editor/icons.ts', 'src/editor/canvas.ts', 'src/editor/canvas.html']) {
    const src = readFileSync(join(REPO_ROOT, rel), 'utf8')
    assert.equal(forbiddenEmojis.test(src), false, `Forbidden UI emoji found in ${rel}`)
  }
})

test('IPC 1 MiB Stress Test: 260 tasks x multi-round x 4 KB bodies (>10 MB raw) compacts strictly < 850 KiB while getNodeDetail stays lossless', async () => {
  const now = Date.parse('2026-06-21T14:00:00.000Z')
  const makeBigText = (tag: string, len = 4200): string => {
    const prefix = `[FULL-BODY:${tag}] `
    return prefix + 'X'.repeat(Math.max(0, len - prefix.length - 12)) + ` [END:${tag}]`
  }

  const items: CollectedData['items'] = []
  const itemEvents: CollectedData['itemEvents'] = []
  const itemLinks: CollectedData['itemLinks'] = []
  const dispatches: CollectedData['dispatches'] = []
  const midRunMessages: NonNullable<CollectedData['midRunMessages']> = []
  const workerAsks: NonNullable<CollectedData['workerAsks']> = []
  const escalations: NonNullable<CollectedData['escalations']> = []

  const TOTAL_TASKS = 260
  for (let i = 0; i < TOTAL_TASKS; i += 1) {
    const uid = `stress-item-${i}`
    const status: CollectedData['items'][number]['status'] =
      i < 3 ? 'needs_you' : i < 7 ? 'working' : i < 10 ? 'waiting' : 'done'
    const ts = now - i * 600_000
    items.push({
      uid,
      number: 1000 + i,
      ownerBotId: 'bot-stress',
      chatId: 'chat-stress',
      title: `Stress Task #${1000 + i} — 分布式编排压测与长文本验证`,
      description: makeBigText(`desc-${i}`),
      doneMeans: makeBigText(`done-${i}`, 2400),
      status,
      createdAt: ts - 120_000,
      updatedAt: ts,
      closedAt: status === 'done' ? ts : undefined,
      lastActivityAt: ts
    })
    for (let r = 0; r < 3; r += 1) {
      const dId = `stress-d-${i}-${r}`
      dispatches.push({
        dispatchId: dId,
        runId: `run-stress-${i}`,
        taskId: `t-stress-${i}-${r}`,
        title: `Round ${r + 1} 实施与压测验证`,
        taskDescription: makeBigText(`task-desc-${i}-${r}`),
        taskStatus: status === 'working' && r === 2 ? 'in_progress' : 'done',
        dispatchStatus: status === 'working' && r === 2 ? 'active' : 'completed',
        workerState: status === 'working' && r === 2 ? 'working' : 'done',
        progressNote: makeBigText(`prog-${i}-${r}`),
        followUpOfDispatchId: r > 0 ? `stress-d-${i}-${r - 1}` : undefined,
        assigneeOrcaSessionId: `sess-stress-${i}`,
        creatorOrcaSessionId: 'chat-stress',
        createdAt: ts - (3 - r) * 30_000,
        dispatchedAt: ts - (3 - r) * 30_000,
        completedAt: status === 'working' && r === 2 ? undefined : ts - (2 - r) * 20_000,
        changedAt: ts - (2 - r) * 20_000
      })
      if (r === 0) {
        itemLinks.push({ itemUid: uid, kind: 'dispatch', ref: dId, addedEvent: 1 })
        midRunMessages.push({
          id: `mm-stress-${i}`,
          runId: `run-stress-${i}`,
          dispatchId: dId,
          fromHandle: 'bot:StressBot',
          toHandle: `dispatch:${dId}`,
          subject: `追加指令 #${i}`,
          bodyPreview: makeBigText(`midmsg-${i}`),
          type: 'handoff',
          createdAt: ts - 80_000,
          deliveredAt: ts - 79_000,
          delivered: true
        })
        workerAsks.push({
          messageId: `wa-stress-${i}`,
          runId: `run-stress-${i}`,
          dispatchId: dId,
          askerHandle: `orca_session_id:sess-stress-${i}`,
          questionSubject: `内部请示 #${i}`,
          questionText: makeBigText(`ask-q-${i}`),
          answerText: makeBigText(`ask-a-${i}`),
          status: 'answered',
          createdAt: ts - 70_000,
          answeredAt: ts - 65_000
        })
        escalations.push({
          id: `esc-stress-${i}`,
          runId: `run-stress-${i}`,
          dispatchId: dId,
          fromHandle: `orca_session_id:sess-stress-${i}`,
          subject: `瞬时超时 #${i}`,
          bodyPreview: makeBigText(`esc-${i}`),
          createdAt: ts - 60_000
        })
      }
    }
  }

  const rawData: CollectedData = {
    bots: [{ id: 'bot-stress', name: 'StressBot', agent: 'claude', dirPath: '/demo/s', folderName: 's' }],
    items,
    itemEvents,
    itemQaPairs: [],
    itemLinks,
    waitingAsks: [],
    dispatches,
    midRunMessages,
    workerAsks,
    escalations,
    botWorks: [],
    delegations: [],
    crossMessages: [],
    sessions: [],
    subagents: [],
    sessionToBotId: { 'chat-stress': 'bot-stress' },
    sourceStatus: {
      botsOk: true,
      itemsOk: true,
      orchestrationOk: true,
      botWorkOk: true,
      sessionsOk: true,
      warnings: []
    }
  }

  // Verify synthetic input genuinely exceeds 10 MB!
  const rawBytes = Buffer.byteLength(JSON.stringify(rawData), 'utf8')
  assert.ok(rawBytes > 10 * 1024 * 1024, `Expected raw synthetic payload > 10 MB, got ${(rawBytes / 1024 / 1024).toFixed(2)} MB`)

  // Compacted snapshot MUST stay strictly within 768 KiB (< 850 KiB ceiling, well under 1 MiB IPC cap)
  const fullSnap = buildGraphSnapshot(rawData, { range: 'all', nowMs: now })
  const compacted = workerMod.compactSnapshotForIpc(fullSnap)
  const compactedBytes = Buffer.byteLength(JSON.stringify(compacted), 'utf8')
  assert.ok(
    compactedBytes <= workerMod.MAX_SNAPSHOT_IPC_BYTES && compactedBytes < 850 * 1024,
    `Compacted snapshot (${compactedBytes} bytes) must stay <= 768 KiB and strictly < 850 KiB`
  )
  // All 10 active/needs_you/waiting tasks MUST be prioritized and preserved!
  for (let i = 0; i < 10; i += 1) {
    assert.ok(compacted.taskGraphs[`item:stress-item-${i}`], `Active task stress-item-${i} must never be dropped`)
  }
  assert.ok(compacted.taskOrder.length > 10, 'Should retain active tasks plus newest completed history')

  // On-demand getNodeDetail MUST return FULL untruncated 4 KB bodies losslessly!
  const stepDetail = workerMod.resolveNodeDetailFromData(rawData, {
    nodeId: 'worker:stress-d-0-0',
    taskId: 'item:stress-item-0',
    itemUid: 'stress-item-0',
    dispatchId: 'stress-d-0-0'
  })
  assert.equal(stepDetail.found, true)
  assert.equal(stepDetail.description, makeBigText('task-desc-0-0'))
  assert.equal(stepDetail.midRunMessages?.[0].bodyPreview, makeBigText('midmsg-0'))
  assert.equal(stepDetail.workerAsks?.[0].questionText, makeBigText('ask-q-0'))
  assert.equal(stepDetail.workerAsks?.[0].answerText, makeBigText('ask-a-0'))
  assert.equal(stepDetail.escalations?.[0].reason, makeBigText('esc-0'))

  const itemDetail = workerMod.resolveNodeDetailFromData(rawData, {
    nodeId: 'item:stress-item-0',
    itemUid: 'stress-item-0'
  })
  assert.equal(itemDetail.found, true)
  assert.equal(itemDetail.description, makeBigText('desc-0'))
  assert.equal(itemDetail.doneMeans, makeBigText('done-0', 2400))

  // Also verify mounted worker RPC `graph.getNodeDetail` works cleanly with 0 capability refusals
  env = createRichFixtureEnv()
  prevBotsEnv = process.env.ORCA_BOT_GRAPH_BOTS_DIR
  prevDataEnv = process.env.ORCA_BOT_GRAPH_DATA_DIR
  process.env.ORCA_BOT_GRAPH_BOTS_DIR = env.paths.botsDir
  process.env.ORCA_BOT_GRAPH_DATA_DIR = `${env.rootDir}/data`

  const host = mockHost({
    capabilities: ['workspace:read', 'workspace:write', 'agent:read', 'notifications:show', 'storage:own'],
    results: { 'workspace.list': { workspaces: [], truncated: false }, 'statusBar.update': { ok: true } }
  })
  const worker = await mountWorker(workerMod, { host })
  try {
    const snapRpc = await worker.request('graph.getSnapshot', { range: 'active_24h' })
    assert.ok(Buffer.byteLength(JSON.stringify(snapRpc), 'utf8') < 850 * 1024)
    const detailRpc = await worker.request('graph.getNodeDetail', {
      nodeId: 'item:item-101',
      itemUid: 'item-101'
    })
    assert.equal(detailRpc.found, true)
    assert.ok(detailRpc.description && detailRpc.description.length > 0)
    assert.deepEqual(worker.refusals, [])
  } finally {
    await worker.deactivate()
  }
})

test('Regression v1.2.1: JSON host_scope local never renders remote badge, while remote JSON & remote_dispatches extract friendly host names cleanly', () => {
  // 1. Direct unit checks on parseRemoteHostScope & resolveRemoteHost
  assert.equal(parseRemoteHostScope(undefined), undefined)
  assert.equal(parseRemoteHostScope(''), undefined)
  assert.equal(parseRemoteHostScope('local'), undefined)
  assert.equal(parseRemoteHostScope(' LOCAL '), undefined)
  assert.equal(parseRemoteHostScope('{"kind":"local","hostId":"local"}'), undefined)
  assert.equal(parseRemoteHostScope('{"kind":"local","hostName":"my-macbook"}'), undefined)
  assert.equal(parseRemoteHostScope('{"kind":"remote","hostId":"local"}'), undefined)
  assert.equal(parseRemoteHostScope('{"kind":"local'), undefined, 'Malformed/truncated JSON must never leak to UI')
  assert.equal(parseRemoteHostScope('{"kind":"remote"}'), undefined)
  assert.equal(parseRemoteHostScope('{"kind":"remote","hostId":"gpu-node-02"}'), 'gpu-node-02')
  assert.equal(
    parseRemoteHostScope('{"kind":"ssh","environmentName":"Staging GPU","hostId":"ssh:stg-1"}'),
    'Staging GPU'
  )
  assert.equal(parseRemoteHostScope('{"kind":"remote","hostName":"build-box-01"}'), 'build-box-01')
  assert.equal(parseRemoteHostScope('{"kind":"remote","label":"Cloud Runner"}'), 'Cloud Runner')
  assert.equal(
    resolveRemoteHost('prod-gpu-02', '{"kind":"local","hostId":"local"}'),
    'prod-gpu-02'
  )
  assert.equal(
    resolveRemoteHost(undefined, '{"kind":"local","hostId":"local"}'),
    undefined
  )

  // 2. End-to-end buildGraphSnapshot & worker resolveNodeDetailFromData verification
  const now = Date.parse('2026-12-31T10:00:00.000Z')
  const rawData: CollectedData = {
    bots: [
      { id: 'bot-a', name: 'DevBot', agent: 'codex', dirPath: '/tmp/bot-a', folderName: 'devbot' }
    ],
    items: [
      {
        uid: 'item-host',
        number: 116,
        ownerBotId: 'bot-a',
        chatId: 'chat-a',
        title: '验证本地与远程 host_scope 解析',
        status: 'working',
        createdAt: now - 30 * 60_000,
        updatedAt: now - 60_000,
        lastActivityAt: now - 60_000
      }
    ],
    itemEvents: [],
    itemLinks: [
      { itemUid: 'item-host', kind: 'dispatch', ref: 'd-local-json', addedEvent: 1 },
      { itemUid: 'item-host', kind: 'dispatch', ref: 'd-remote-json', addedEvent: 2 },
      { itemUid: 'item-host', kind: 'dispatch', ref: 'd-remote-table', addedEvent: 3 }
    ],
    waitingAsks: [],
    itemQaPairs: [],
    dispatches: [
      {
        dispatchId: 'd-local-json',
        runId: 'run-host',
        taskId: 't-local-json',
        title: '本地 Worker 实施',
        taskStatus: 'done',
        dispatchStatus: 'completed',
        workerState: 'done',
        assigneeOrcaSessionId: 'sess-local',
        creatorOrcaSessionId: 'chat-a',
        hostScope: '{"kind":"local","hostId":"local"}',
        createdAt: now - 20 * 60_000,
        completedAt: now - 15 * 60_000,
        changedAt: now - 15 * 60_000
      },
      {
        dispatchId: 'd-remote-json',
        runId: 'run-host',
        taskId: 't-remote-json',
        title: '远程 GPU 训练验证',
        taskStatus: 'done',
        dispatchStatus: 'completed',
        workerState: 'done',
        assigneeOrcaSessionId: 'sess-remote-json',
        creatorOrcaSessionId: 'chat-a',
        hostScope: '{"kind":"remote","hostId":"gpu-node-02"}',
        createdAt: now - 14 * 60_000,
        completedAt: now - 10 * 60_000,
        changedAt: now - 10 * 60_000
      },
      {
        dispatchId: 'd-remote-table',
        runId: 'run-host',
        taskId: 't-remote-table',
        title: '远端环境回归验收',
        taskStatus: 'in_progress',
        dispatchStatus: 'active',
        workerState: 'working',
        assigneeOrcaSessionId: 'sess-remote-table',
        creatorOrcaSessionId: 'chat-a',
        hostScope: '{"kind":"local","hostId":"local"}',
        createdAt: now - 5 * 60_000,
        changedAt: now - 60_000
      }
    ],
    decisionGates: [],
    midRunMessages: [],
    workerAsks: [],
    escalations: [],
    remoteDispatches: [
      {
        dispatchId: 'd-remote-table',
        environmentId: 'prod-eu-01',
        taskId: 't-remote-table',
        status: 'running'
      }
    ],
    prWatches: [],
    botWorks: [],
    delegations: [],
    crossMessages: [],
    botRequestOutcomes: [],
    repliedMessageIds: [],
    sessions: [],
    subagents: [],
    sessionToBotId: { 'chat-a': 'bot-a' },
    sourceStatus: {
      botsOk: true,
      itemsOk: true,
      orchestrationOk: true,
      botWorkOk: true,
      sessionsOk: true,
      warnings: []
    }
  }

  const snap = buildGraphSnapshot(rawData, { range: 'active_24h', nowMs: now })
  const tg = snap.taskGraphs['item:item-host']
  assert.ok(tg)

  const localWorker = tg.nodes.find((n) => n.id === 'worker:d-local-json')
  const remoteJsonWorker = tg.nodes.find((n) => n.id === 'worker:d-remote-json')
  const remoteTableWorker = tg.nodes.find((n) => n.id === 'worker:d-remote-table')
  assert.ok(localWorker && remoteJsonWorker && remoteTableWorker)

  assert.equal(localWorker.remoteHost, undefined, 'Local JSON host_scope MUST leave remoteHost undefined')
  assert.equal(remoteJsonWorker.remoteHost, 'gpu-node-02')
  assert.equal(remoteTableWorker.remoteHost, 'prod-eu-01')

  // Worker on-demand getNodeDetail must agree identically
  const localDetail = workerMod.resolveNodeDetailFromData(rawData, {
    nodeId: 'worker:d-local-json',
    dispatchId: 'd-local-json'
  })
  const remoteJsonDetail = workerMod.resolveNodeDetailFromData(rawData, {
    nodeId: 'worker:d-remote-json',
    dispatchId: 'd-remote-json'
  })
  const remoteTableDetail = workerMod.resolveNodeDetailFromData(rawData, {
    nodeId: 'worker:d-remote-table',
    dispatchId: 'd-remote-table'
  })
  assert.equal(localDetail.remoteHost, undefined)
  assert.equal(remoteJsonDetail.remoteHost, 'gpu-node-02')
  assert.equal(remoteTableDetail.remoteHost, 'prod-eu-01')
})

test('Feature v1.2.1: Snoozed Needs-You (items.snoozed_until) collection, legacy DB fallback, Active+24h visibility, formatting, filters & exports', async () => {
  const now = new Date(2026, 11, 31, 10, 0, 0).getTime() // 2026-12-31 10:00 local
  const crossYearUntil = new Date(2027, 0, 4, 10, 0, 0).getTime() // 2027-01-04 10:00 local
  const sameYearUntil = new Date(2026, 11, 31, 18, 30, 0).getTime() // 2026-12-31 18:30 local
  const expiredUntil = now - 60_000

  // 1. Formatting: same-year compact vs cross-year full + bilingual badge & hover countdown
  assert.equal(isItemSnoozed('needs_you', crossYearUntil, now), true)
  assert.equal(isItemSnoozed('needs_you', expiredUntil, now), false)
  assert.equal(isItemSnoozed('done', crossYearUntil, now), false)
  assert.equal(formatSnoozeUntilFull(crossYearUntil), '2027-01-04 10:00')
  assert.equal(formatSnoozeUntilCompact(crossYearUntil, now), '2027-01-04 10:00')
  assert.equal(formatSnoozeUntilCompact(sameYearUntil, now), '12-31 18:30')
  assert.equal(formatSnoozeBadgeLabel(crossYearUntil, now, 'zh-CN'), '延后至 2027-01-04 10:00')
  assert.equal(formatSnoozeBadgeLabel(crossYearUntil, now, 'en'), 'Snoozed · 2027-01-04 10:00')
  assert.equal(formatSnoozeBadgeLabel(sameYearUntil, now, 'zh-CN'), '延后至 12-31 18:30')
  assert.ok(
    formatSnoozeHoverTitle(crossYearUntil, now, 'zh-CN').includes('4 天后') &&
      formatSnoozeHoverTitle(crossYearUntil, now, 'zh-CN').includes('2027-01-04 10:00')
  )
  assert.ok(
    formatSnoozeHoverTitle(crossYearUntil, now, 'en').includes('in 4 days') &&
      formatSnoozeHoverTitle(crossYearUntil, now, 'en').includes('2027-01-04 10:00')
  )

  // 2. Collector reads snoozed_until + snoozedAt AND degrades cleanly on legacy DBs without snoozed_until
  const tmpRoot = mkdtempSync(join(tmpdir(), 'btg-snooze-test-'))
  try {
    const botsDir = join(tmpRoot, 'bots')
    const dataWithCol = join(tmpRoot, 'data-modern')
    const dataLegacy = join(tmpRoot, 'data-legacy')
    mkdirSync(join(botsDir, 'taskbot'), { recursive: true })
    mkdirSync(dataWithCol, { recursive: true })
    mkdirSync(dataLegacy, { recursive: true })
    writeFileSync(
      join(botsDir, 'taskbot', 'bot.json'),
      JSON.stringify({ id: 'bot-task', name: 'TaskBot', agent: 'codex' })
    )

    const snoozedEventAt = now - 50 * 60_000
    const dbModern = new DatabaseSync(join(dataWithCol, 'bot-items.sqlite'))
    dbModern.exec(`
      CREATE TABLE items (
        uid TEXT PRIMARY KEY,
        number INTEGER,
        owner_bot_id TEXT,
        chat_id TEXT,
        title TEXT,
        description TEXT,
        done_means TEXT,
        status TEXT,
        close_note TEXT,
        question_event INTEGER,
        wait_event INTEGER,
        snoozed_until INTEGER,
        created_at INTEGER,
        updated_at INTEGER,
        closed_at INTEGER,
        last_activity_at INTEGER
      );
      CREATE TABLE item_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        item_uid TEXT,
        kind TEXT,
        actor TEXT,
        data TEXT,
        created_at INTEGER
      );
      CREATE TABLE item_links (
        item_uid TEXT,
        kind TEXT,
        ref TEXT,
        added_event INTEGER
      );
      CREATE TABLE item_waiting_asks (
        item_uid TEXT,
        ask INTEGER,
        at INTEGER
      );
    `)
    dbModern
      .prepare(
        `INSERT INTO items (uid, number, owner_bot_id, chat_id, title, status, created_at, updated_at, last_activity_at, snoozed_until)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        'u-108',
        108,
        'bot-task',
        'chat-task',
        '待节后拍板方案',
        'needs_you',
        now - 72 * 3_600_000,
        snoozedEventAt,
        now - 50 * 3_600_000, // > 48h old last_activity_at!
        crossYearUntil
      )
    dbModern
      .prepare(
        `INSERT INTO item_events (item_uid, kind, actor, data, created_at) VALUES (?, ?, ?, ?, ?)`
      )
      .run(
        'u-108',
        'snoozed',
        '{"kind":"owner"}',
        JSON.stringify({ until: crossYearUntil }),
        snoozedEventAt
      )
    dbModern.close()

    const modernCollected = await collectLocalBotData({
      paths: {
        botsDir,
        botItemsDb: join(dataWithCol, 'bot-items.sqlite'),
        orchestrationDb: join(dataWithCol, 'orchestration.db'),
        botWorkDb: join(dataWithCol, 'bot-work.sqlite'),
        agentSessionsDb: join(dataWithCol, 'agent-session-domain.db')
      }
    })
    assert.equal(modernCollected.items.length, 1)
    assert.equal(modernCollected.items[0].snoozedUntil, crossYearUntil)
    assert.equal(modernCollected.items[0].snoozedAt, snoozedEventAt)

    // Legacy DB lacking snoozed_until column must not throw and degrades gracefully
    const dbLegacy = new DatabaseSync(join(dataLegacy, 'bot-items.sqlite'))
    dbLegacy.exec(`
      CREATE TABLE items (
        uid TEXT PRIMARY KEY,
        number INTEGER,
        owner_bot_id TEXT,
        chat_id TEXT,
        title TEXT,
        description TEXT,
        done_means TEXT,
        status TEXT,
        close_note TEXT,
        question_event INTEGER,
        wait_event INTEGER,
        created_at INTEGER,
        updated_at INTEGER,
        closed_at INTEGER,
        last_activity_at INTEGER
      );
      CREATE TABLE item_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        item_uid TEXT,
        kind TEXT,
        actor TEXT,
        data TEXT,
        created_at INTEGER
      );
      CREATE TABLE item_links (
        item_uid TEXT,
        kind TEXT,
        ref TEXT,
        added_event INTEGER
      );
      CREATE TABLE item_waiting_asks (
        item_uid TEXT,
        ask INTEGER,
        at INTEGER
      );
    `)
    dbLegacy
      .prepare(
        `INSERT INTO items (uid, number, owner_bot_id, chat_id, title, status, created_at, updated_at, last_activity_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run('u-old', 42, 'bot-task', 'chat-task', '旧库任务', 'needs_you', now - 10_000, now - 5_000, now - 5_000)
    dbLegacy.close()

    const legacyCollected = await collectLocalBotData({
      paths: {
        botsDir,
        botItemsDb: join(dataLegacy, 'bot-items.sqlite'),
        orchestrationDb: join(dataLegacy, 'orchestration.db'),
        botWorkDb: join(dataLegacy, 'bot-work.sqlite'),
        agentSessionsDb: join(dataLegacy, 'agent-session-domain.db')
      }
    })
    assert.equal(legacyCollected.items.length, 1)
    assert.equal(legacyCollected.items[0].snoozedUntil, undefined)
    assert.equal(legacyCollected.sourceStatus.itemsOk, true)
  } finally {
    rmSync(tmpRoot, { recursive: true, force: true })
  }

  // 3. Snapshot range retention, expired auto-recovery, stats separation, filters, drawer & exports
  const rawData: CollectedData = {
    bots: [
      { id: 'bot-a', name: 'ReleaseBot', agent: 'codex', dirPath: '/tmp/a', folderName: 'a' },
      { id: 'bot-b', name: 'SnoozeOnlyBot', agent: 'claude', dirPath: '/tmp/b', folderName: 'b' }
    ],
    items: [
      {
        uid: 'item-snoozed-old',
        number: 108,
        ownerBotId: 'bot-a',
        chatId: 'chat-a',
        title: '延后至节后拍板架构升级',
        status: 'needs_you',
        createdAt: now - 96 * 3_600_000,
        updatedAt: now - 30 * 60_000,
        lastActivityAt: now - 60 * 3_600_000, // 60h old (>24h), MUST still appear in active_24h & active!
        snoozedUntil: crossYearUntil,
        snoozedAt: now - 30 * 60_000
      },
      {
        uid: 'item-expired',
        number: 109,
        ownerBotId: 'bot-a',
        chatId: 'chat-a',
        title: '到期恢复为常规待拍板',
        status: 'needs_you',
        createdAt: now - 72 * 3_600_000,
        updatedAt: now - 5 * 60_000,
        lastActivityAt: now - 48 * 3_600_000,
        snoozedUntil: expiredUntil
      },
      {
        uid: 'item-working',
        number: 110,
        ownerBotId: 'bot-a',
        chatId: 'chat-a',
        title: '正在执行中的回归任务',
        status: 'working',
        createdAt: now - 20 * 60_000,
        updatedAt: now - 2 * 60_000,
        lastActivityAt: now - 2 * 60_000
      },
      {
        uid: 'item-snooze-only-bot',
        number: 111,
        ownerBotId: 'bot-b',
        chatId: 'chat-b',
        title: '仅延后提醒的待拍板事项',
        status: 'needs_you',
        createdAt: now - 80 * 3_600_000,
        updatedAt: now - 45 * 60_000,
        lastActivityAt: now - 55 * 3_600_000,
        snoozedUntil: crossYearUntil,
        snoozedAt: now - 45 * 60_000
      }
    ],
    itemEvents: [
      {
        id: 1,
        itemUid: 'item-snoozed-old',
        kind: 'snoozed',
        actor: '{"kind":"owner"}',
        data: JSON.stringify({ until: crossYearUntil }),
        createdAt: now - 30 * 60_000
      }
    ],
    itemLinks: [],
    waitingAsks: [],
    itemQaPairs: [
      {
        itemUid: 'item-snoozed-old',
        askEventId: '10',
        askEventNum: 10,
        askedAt: now - 60 * 3_600_000,
        context: '',
        prompts: ['是否将数据库迁移安排在节后窗口？'],
        status: 'pending'
      }
    ],
    dispatches: [],
    decisionGates: [],
    midRunMessages: [],
    workerAsks: [],
    escalations: [],
    remoteDispatches: [],
    prWatches: [],
    botWorks: [],
    delegations: [],
    crossMessages: [],
    botRequestOutcomes: [],
    repliedMessageIds: [],
    sessions: [],
    subagents: [],
    sessionToBotId: { 'chat-a': 'bot-a', 'chat-b': 'bot-b' },
    sourceStatus: {
      botsOk: true,
      itemsOk: true,
      orchestrationOk: true,
      botWorkOk: true,
      sessionsOk: true,
      warnings: []
    }
  }

  for (const range of ['active_24h', 'active'] as const) {
    const snap = buildGraphSnapshot(rawData, { range, nowMs: now })
    assert.ok(snap.taskGraphs['item:item-snoozed-old'], `Snoozed >48h item must be included in ${range}`)
    assert.ok(snap.taskGraphs['item:item-expired'], `Expired snoozed item must be included in ${range}`)
    assert.equal(snap.metrics.needsYou, 1, 'Only expired item #109 counts as immediate needsYou')
    assert.equal(snap.metrics.snoozed, 2, 'Two active snoozed items (#108 & #111) counted separately')

    const botA = snap.bots.find((b) => b.id === 'bot-a')!
    const botB = snap.bots.find((b) => b.id === 'bot-b')!
    assert.equal(botA.needsYouCount, 1)
    assert.equal(botA.snoozedCount, 1)
    assert.equal(botB.needsYouCount, 0)
    assert.equal(botB.snoozedCount, 1)

    const snoozedRoot = snap.taskGraphs['item:item-snoozed-old'].nodes.find((n) => n.kind === 'item')!
    assert.equal(snoozedRoot.isSnoozed, true)
    assert.equal(snoozedRoot.snoozedUntil, crossYearUntil)
    const snoozedQa = snap.taskGraphs['item:item-snoozed-old'].nodes.find((n) => n.kind === 'qa')!
    assert.equal(snoozedQa.isSnoozed, true)
    assert.equal(snoozedQa.snoozedUntil, crossYearUntil)

    const expiredRoot = snap.taskGraphs['item:item-expired'].nodes.find((n) => n.kind === 'item')!
    assert.equal(expiredRoot.isSnoozed, undefined, 'Expired snooze automatically returns to immediate needs_you')
  }

  const snap = buildGraphSnapshot(rawData, { range: 'active_24h', nowMs: now })
  const counts = computeFilterOptionCounts(snap)
  assert.equal(counts.statuses.needs_you, 1)
  assert.equal(counts.statuses.snoozed, 2)
  assert.equal(counts.statuses.working, 1)

  // Layout summaries & filter partitioning
  const fullGraph = layoutUnifiedCanvas(snap, { locale: 'zh-CN' })
  const botBNode = fullGraph.bots.find((b) => b.botId === 'bot-b')!
  assert.equal(botBNode.isSnoozedOnly, true)
  assert.equal(botBNode.summaryText, '1 延后待拍板')

  const fullGraphEn = layoutUnifiedCanvas(snap, { locale: 'en' })
  const botBNodeEn = fullGraphEn.bots.find((b) => b.botId === 'bot-b')!
  assert.equal(botBNodeEn.summaryText, '1 snoozed')

  const onlySnoozedGraph = layoutUnifiedCanvas(snap, {
    filter: { statuses: ['snoozed'], botIds: [], features: [], hideIdleBots: true },
    locale: 'zh-CN'
  })
  assert.equal(onlySnoozedGraph.tasks.length, 2)
  assert.ok(onlySnoozedGraph.tasks.every((t) => t.isSnoozed === true))

  const onlyImmediateNeedsYou = layoutUnifiedCanvas(snap, {
    filter: { statuses: ['needs_you'], botIds: [], features: [], hideIdleBots: true },
    locale: 'zh-CN'
  })
  assert.equal(onlyImmediateNeedsYou.tasks.length, 1)
  assert.equal(onlyImmediateNeedsYou.tasks[0].itemNumber, 109)

  // N shortcut prioritizes immediate needs_you -> working -> snoozed
  assert.equal(pickNextAttentionTask(fullGraph, null)?.task.taskId, 'item:item-expired')
  assert.equal(
    pickNextAttentionTask(
      { tasks: fullGraph.tasks.filter((t) => t.taskId !== 'item:item-expired') },
      null
    )?.task.taskId,
    'item:item-working'
  )
  assert.equal(pickNextAttentionTask(onlySnoozedGraph, null)?.task.taskId, 'item:item-snoozed-old')

  // Topbar stats separate immediate needs_you vs working vs snoozed
  assert.equal(
    formatTopbarStats('zh-CN', {
      hasFacetOrSearch: false,
      visibleTaskCount: 4,
      taskedBotCount: 2,
      totalBotCount: 2,
      activeBotCount: 2,
      workingCount: 1,
      needsYouCount: 1,
      snoozedCount: 2
    }),
    '1 待拍板 · 1 运行中 · 2 延后待拍板'
  )
  assert.equal(
    formatTopbarStats('en', {
      hasFacetOrSearch: false,
      visibleTaskCount: 4,
      taskedBotCount: 2,
      totalBotCount: 2,
      activeBotCount: 2,
      workingCount: 1,
      needsYouCount: 0,
      snoozedCount: 2
    }),
    '1 running · 2 snoozed'
  )

  // Drawer on-demand detail hydration exposes snoozedUntil & snoozedAt
  const detail = workerMod.resolveNodeDetailFromData(rawData, {
    nodeId: 'item:item-snoozed-old',
    itemUid: 'item-snoozed-old'
  })
  assert.equal(detail.snoozedUntil, crossYearUntil)
  assert.equal(detail.snoozedAt, now - 30 * 60_000)

  // Markdown export outputs explicit [延后至 YYYY-MM-DD HH:mm] & [Snoozed until ...]
  const mdZh = buildReviewMarkdown(snap, fullGraph, { locale: 'zh-CN', range: 'active_24h', exportedAt: now })
  assert.ok(mdZh.includes('| 延后提醒 | 2 |'))
  assert.ok(mdZh.includes('[延后至 2027-01-04 10:00]'))
  const mdEn = buildReviewMarkdown(snap, fullGraphEn, { locale: 'en', range: 'active_24h', exportedAt: now })
  assert.ok(mdEn.includes('| Snoozed | 2 |'))
  assert.ok(mdEn.includes('[Snoozed until 2027-01-04 10:00]'))

  // Expanded legend includes status_snoozed in both locales & registry includes custom SVG
  assert.ok(SEMANTIC_ICON_REGISTRY.status_snoozed.svgBody.length > 20)
  assert.ok(renderLegendBarHtml(true, 'zh-CN').includes('ico-status_snoozed'))
  assert.ok(renderLegendBarHtml(true, 'zh-CN').includes('延后提醒'))
  assert.ok(renderLegendBarHtml(true, 'en').includes('Snoozed'))
})
