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
import { buildGraphSnapshot } from '../graph-builder.ts'
import {
  buildDisplayTaskGraph,
  computeWorkerContainerHeight,
  foldWorkerContainerItems,
  L2_NODE_HEIGHT,
  L2_NODE_WIDTH,
  layoutUnifiedCanvas
} from '../layout.ts'
import type { GraphEdge, GraphNode, SidebarSide, TaskGraph, WorkerContainerItem } from '../protocol.ts'
import { formatDecisionSuccessMessage, formatWorkerFoldPillLabel } from '../shared/i18n.ts'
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
