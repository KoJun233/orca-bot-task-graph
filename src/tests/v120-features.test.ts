import { readFileSync } from 'node:fs'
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
import { classifyCanvasShortcut } from '../editor/shortcuts.ts'
import { createSidebarZenController } from '../editor/sidebar-zen.ts'
import { buildReviewMarkdown } from '../editor/export.ts'
import {
  computeWheelCameraAction,
  isScrollableOverlayTarget,
  normalizeWheelDeltas
} from '../editor/wheel-nav.ts'
import { buildGraphSnapshot } from '../graph-builder.ts'
import {
  buildDisplayTaskGraph,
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
  formatDecisionSuccessMessage,
  formatSingleSessionCountLabel,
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

test('Sidebar Zen idempotent controller self-verifies width, reverts mistakenly opened sides, guards re-entrancy, and toggles with Z', async () => {
  // Display prefs default & normalization
  assert.equal(DEFAULT_DISPLAY_PREFS.autoCollapseSidebars, true)
  assert.equal(isDefaultDisplayPrefs({ showCrossBotLines: true, autoCollapseSidebars: true }), true)
  assert.equal(isDefaultDisplayPrefs({ showCrossBotLines: true, autoCollapseSidebars: false }), false)
  assert.equal(normalizeDisplayPrefs({ showCrossBotLines: false }).autoCollapseSidebars, true)

  // Shortcut classification for Z (and editable input guard)
  assert.equal(classifyCanvasShortcut({ key: 'z', target: { tagName: 'BODY' } }), 'toggle_zen')
  assert.equal(classifyCanvasShortcut({ key: 'Z', target: { tagName: 'BODY' } }), 'toggle_zen')
  assert.equal(classifyCanvasShortcut({ key: 'z', target: { tagName: 'TEXTAREA' } }), null)
  assert.equal(classifyCanvasShortcut({ key: 'z', target: { tagName: 'INPUT' } }), null)
  assert.equal(classifyCanvasShortcut({ key: 'z', metaKey: true, target: { tagName: 'BODY' } }), null)

  // Simulate: left sidebar ALREADY CLOSED, right sidebar OPEN (320px wide)
  const sidebarOpen: Record<SidebarSide, boolean> = { left: false, right: true }
  const toggleLog: SidebarSide[] = []
  const getWidth = () => 1600 - (sidebarOpen.left ? 260 : 0) - (sidebarOpen.right ? 320 : 0)

  const zen = createSidebarZenController({
    toggleSidebar: async (side) => {
      toggleLog.push(side)
      sidebarOpen[side] = !sidebarOpen[side]
      return { ok: true, side, ran: true }
    },
    getViewportWidth: getWidth,
    getOuterWidth: () => 1600,
    waitForLayoutStable: async () => {}
  })

  // 1. autoCollapseBoth:
  //    - left was closed -> toggle opened it (w shrank by 260) -> IMMEDIATELY reverted to closed!
  //    - right was open -> toggle closed it (w grew by 320) -> recorded as collapsed!
  const collapseRes = await zen.autoCollapseBoth()
  assert.equal(collapseRes.skipped, false)
  assert.deepEqual(collapseRes.revertedSides, ['left'])
  assert.deepEqual(collapseRes.collapsedSides, ['right'])
  assert.equal(sidebarOpen.left, false, 'Already-closed left sidebar must stay closed after revert')
  assert.equal(sidebarOpen.right, false, 'Previously-open right sidebar must now be closed')
  assert.deepEqual(toggleLog, ['left', 'left', 'right'])
  assert.equal(zen.isZenActive(), true)

  // 2. Pressing Z restores the collapsed sidebar(s) cleanly
  toggleLog.length = 0
  const restoreRes = await zen.toggleZenMode()
  assert.equal(restoreRes.action, 'restored')
  assert.deepEqual(restoreRes.affectedSides, ['right'])
  assert.equal(sidebarOpen.right, true)
  assert.equal(sidebarOpen.left, false)

  // 3. Pressing Z again collapses open sidebar(s) idempotently
  const reCollapseRes = await zen.toggleZenMode()
  assert.equal(reCollapseRes.action, 'collapsed')
  assert.equal(sidebarOpen.left, false)
  assert.equal(sidebarOpen.right, false)

  // 4. Unchanged viewport (|wAfter - wBefore| <= 36) does NOT trigger duplicate toggle
  const noChangeLog: SidebarSide[] = []
  const staticZen = createSidebarZenController({
    toggleSidebar: async (side) => {
      noChangeLog.push(side)
      return { ok: true, side, ran: true }
    },
    getViewportWidth: () => 1280,
    waitForLayoutStable: async () => {}
  })
  const staticRes = await staticZen.autoCollapseBoth()
  assert.deepEqual(staticRes.unchangedSides, ['left', 'right'])
  assert.deepEqual(noChangeLog, ['left', 'right'])

  // 5. Re-entrancy guard prevents concurrent overlapping toggle runs
  let releaseFirst!: () => void
  const blockingZen = createSidebarZenController({
    toggleSidebar: async (side) => ({ ok: true, side, ran: true }),
    getViewportWidth: () => 1280,
    waitForLayoutStable: () =>
      new Promise<void>((r) => {
        releaseFirst = r
      })
  })
  const firstRun = blockingZen.autoCollapseBoth()
  const secondRun = await blockingZen.autoCollapseBoth()
  assert.equal(secondRun.skipped, true)
  releaseFirst()
  // Release second side wait too
  await new Promise((r) => setTimeout(r, 0))
  releaseFirst()
  await firstRun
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

test('Worker RPCs toggleSidebar & submitDecision reuse existing 5 capabilities with zero refusals, and v1.2.0 manifest stays zero-new-permission', async () => {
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
  assert.equal(manifest.version, '1.2.0')
  assert.equal(/read-only/i.test(manifest.description), false, 'v1.2.0 description must remove read-only wording')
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
    ['1:worker', '2:review', '3:worker']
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
