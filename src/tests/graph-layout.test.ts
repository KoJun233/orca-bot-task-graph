import { afterEach, assert, test } from 'orca/testing'
import { DatabaseSync } from 'node:sqlite'
import { collectLocalBotData } from '../collector.ts'
import { buildGraphSnapshot, classifyCrossBotRelation, pickDefaultTaskId } from '../graph-builder.ts'
import {
  computeFitViewport,
  L2_NODE_HEIGHT,
  L2_NODE_WIDTH,
  L2_TRUNK_OFFSET_X,
  layoutGlobalTopology,
  layoutTaskGraph
} from '../layout.ts'
import type { GraphEdge, GraphNode, TaskGraph } from '../protocol.ts'
import {
  edgeKindToGlossaryTerm,
  GLOSSARY,
  lookupGlossary,
  nodeToGlossaryTerm,
  REQUIRED_GLOSSARY_TERMS
} from '../shared/glossary.ts'
import { createRichFixtureEnv, type TestFixtureEnv } from './fixtures.ts'

let env: TestFixtureEnv | undefined

afterEach(() => {
  env?.cleanup()
  env = undefined
})

function assertNoBoxOverlaps(
  boxes: readonly { id: string; x: number; y: number; width: number; height: number }[],
  label = ''
): void {
  for (let i = 0; i < boxes.length; i += 1) {
    for (let j = i + 1; j < boxes.length; j += 1) {
      const a = boxes[i]
      const b = boxes[j]
      const overlapX = a.x < b.x + b.width && a.x + a.width > b.x
      const overlapY = a.y < b.y + b.height && a.y + a.height > b.y
      assert.equal(
        overlapX && overlapY,
        false,
        `[${label}] Boxes overlap: ${a.id} (${a.x},${a.y},${a.width}x${a.height}) vs ${b.id} (${b.x},${b.y},${b.width}x${b.height})`
      )
    }
  }
}

function assertCleanDownwardBranches(tg: TaskGraph): void {
  const nodeMap = new Map(tg.nodes.map((n) => [n.id, n]))
  const wakeEdges = tg.edges.filter((e: GraphEdge) => e.kind !== 'flow' && e.kind !== 'owns')

  for (const edge of wakeEdges) {
    const parent = nodeMap.get(edge.from)
    const child = nodeMap.get(edge.to)
    assert.ok(parent, `[${tg.taskId}] missing parent ${edge.from}`)
    assert.ok(child, `[${tg.taskId}] missing child ${edge.to}`)

    assert.ok(
      child.y >= parent.y + parent.height,
      `[${tg.taskId}] Wake child ${child.id} (y=${child.y}) should be strictly below parent ${parent.id} (bottom=${parent.y + parent.height})`
    )
    const trunkX = parent.x + L2_TRUNK_OFFSET_X
    assert.ok(
      child.x > trunkX + 30,
      `[${tg.taskId}] Wake child ${child.id} (x=${child.x}) should indent cleanly right of trunk (${trunkX})`
    )

    const segTop = parent.y + parent.height
    const segBottom = child.y + child.height / 2
    for (const other of tg.nodes) {
      if (other.id === parent.id || other.id === child.id) continue
      const hitsX = trunkX > other.x - 4 && trunkX < other.x + other.width + 4
      const hitsY = segBottom > other.y && segTop < other.y + other.height
      assert.equal(
        hitsX && hitsY,
        false,
        `[${tg.taskId}] Vertical trunk from ${parent.id} to ${child.id} at x=${trunkX} pierces card ${other.id}`
      )
    }
  }
}

test('classifyCrossBotRelation cleanly separates 派发 (handoff), 回传同步 (sync_back), and 问询 (question)', () => {
  // Sync-back Chinese keywords
  assert.equal(classifyCrossBotRelation('handoff', '同步 #104 MR 待审核进度', ''), 'sync_back')
  assert.equal(classifyCrossBotRelation('handoff', '任务已完结并归档', ''), 'sync_back')
  assert.equal(classifyCrossBotRelation('handoff', '功能已完成', 'MR 已合入主分支'), 'sync_back')
  assert.equal(classifyCrossBotRelation('handoff', 'PR 已创建待审', ''), 'sync_back')
  assert.equal(classifyCrossBotRelation('handoff', '阶段汇报', ''), 'sync_back')

  // Sync-back English keywords & body-only fallback
  assert.equal(classifyCrossBotRelation('handoff', 'Status sync for #42', ''), 'sync_back')
  assert.equal(classifyCrossBotRelation('handoff', 'PR ready for review', ''), 'sync_back')
  assert.equal(classifyCrossBotRelation('handoff', 'Update', 'Branch merged and archived'), 'sync_back')
  assert.equal(classifyCrossBotRelation('handoff', 'Weekly summary report', ''), 'sync_back')

  // Genuine cross-bot task handoff (派发)
  assert.equal(
    classifyCrossBotRelation('handoff', '转交 GraphQL 缓存网关开发需求', '请接手实现网关路由转发'),
    'handoff'
  )
  assert.equal(
    classifyCrossBotRelation('handoff', 'Implement rate-limiter middleware', 'Build token bucket'),
    'handoff'
  )

  // Question always remains question (even if subject mentions sync/progress)
  assert.equal(classifyCrossBotRelation('question', '排查文档索引同步超时告警', '请协助排查'), 'question')
  assert.equal(classifyCrossBotRelation('question', 'sync status check?', ''), 'question')
})

test('glossary dictionary covers all 10 required terms, aliases, and node/edge mappings', () => {
  for (const term of REQUIRED_GLOSSARY_TERMS) {
    const entry = GLOSSARY[term]
    assert.ok(entry, `Missing required glossary term: ${term}`)
    assert.ok(entry.description.length >= 12, `Glossary description too short for ${term}`)
    assert.equal(lookupGlossary(term)?.term, term)
  }

  // Aliases & decorated labels resolve accurately
  assert.equal(lookupGlossary('跨 Bot 派发')?.term, '派发')
  assert.equal(lookupGlossary('回传同步 · PlannerBot ×2')?.term, '回传同步')
  assert.equal(lookupGlossary('执行 (4)')?.term, '执行')
  assert.equal(lookupGlossary('关联产出')?.term, 'MR 产出')

  // Edge & node mappings
  assert.equal(edgeKindToGlossaryTerm('follow_up'), '追派')
  assert.equal(edgeKindToGlossaryTerm('retry'), '返工')
  assert.equal(edgeKindToGlossaryTerm('sub_worker'), '子 Worker')
  assert.equal(edgeKindToGlossaryTerm('subagent'), 'Subagent')
  assert.equal(edgeKindToGlossaryTerm('cross_bot_handoff'), '派发')
  assert.equal(edgeKindToGlossaryTerm('cross_bot_sync'), '回传同步')
  assert.equal(edgeKindToGlossaryTerm('cross_bot_question'), '问询')

  assert.equal(nodeToGlossaryTerm('worker'), 'Worker')
  assert.equal(nodeToGlossaryTerm('subagent'), 'Subagent')
  assert.equal(nodeToGlossaryTerm('milestone', 'needs_you'), '当前卡点')
  assert.equal(nodeToGlossaryTerm('milestone', 'link'), 'MR 产出')
  assert.equal(nodeToGlossaryTerm('cross_bot', undefined, 'sync_back'), '回传同步')
})

test('computeFitViewport keeps typical 6-node single-task graph between 90% and 115% on widescreen viewports', () => {
  // 1) Synthetic 6-node graph (~1100 x 360 tight bounds: 4 spine nodes + 2 downward wake children)
  const makeNode = (id: string, kind: GraphNode['kind']): GraphNode => ({
    id,
    kind,
    botId: 'bot-api',
    title: id,
    status: 'done',
    isCurrent: false,
    links: [],
    timeline: [],
    layer: 0,
    x: 0,
    y: 0,
    width: L2_NODE_WIDTH,
    height: L2_NODE_HEIGHT
  })

  const sixNodes: GraphNode[] = [
    makeNode('item:6', 'item'),
    makeNode('worker:w1', 'worker'),
    makeNode('worker:w2', 'worker'),
    makeNode('ms:link', 'milestone'),
    makeNode('worker:fu1', 'worker'),
    makeNode('sub:s1', 'subagent')
  ]
  const sixEdges: GraphEdge[] = [
    { id: 'e1', from: 'item:6', to: 'worker:w1', kind: 'flow' },
    { id: 'e2', from: 'worker:w1', to: 'worker:w2', kind: 'flow' },
    { id: 'e3', from: 'worker:w2', to: 'ms:link', kind: 'flow' },
    { id: 'e4', from: 'worker:w1', to: 'worker:fu1', kind: 'follow_up', label: '追派' },
    { id: 'e5', from: 'worker:w2', to: 'sub:s1', kind: 'subagent', label: 'Subagent' }
  ]

  layoutTaskGraph(sixNodes, sixEdges)
  assertNoBoxOverlaps(sixNodes, 'synthetic-6-node')

  // Standard widescreen viewport (e.g. 1440x860 minus 252px sidebar & 52px topbar => 1188x808, plus 1280x760)
  for (const [vw, vh] of [
    [1188, 808],
    [1280, 760],
    [1400, 820]
  ]) {
    const fit = computeFitViewport(sixNodes, vw, vh, { mode: 'auto' })
    assert.ok(
      fit.scale >= 0.9 && fit.scale <= 1.15,
      `Expected 6-node scale in [0.90, 1.15] for viewport ${vw}x${vh}, got ${fit.scale.toFixed(3)} (content ${fit.contentWidth}x${fit.contentHeight})`
    )
  }

  // 2) Exact 1100x360 tight-bounds benchmark box check
  const benchBoxes = [
    { x: 48, y: 44, width: 248, height: 100 },
    { x: 354, y: 44, width: 248, height: 100 },
    { x: 660, y: 44, width: 248, height: 100 },
    { x: 900, y: 44, width: 248, height: 100 },
    { x: 480, y: 170, width: 248, height: 100 },
    { x: 606, y: 304, width: 248, height: 100 }
  ]
  const benchFit = computeFitViewport(benchBoxes, 1188, 780, { mode: 'auto' })
  assert.ok(
    benchFit.scale >= 0.9 && benchFit.scale <= 1.15,
    `Expected 1100x360 benchmark scale in [0.90, 1.15], got ${benchFit.scale.toFixed(3)}`
  )

  // 3) Small 2-node graph caps cleanly at maxScale = 1.12 (never bloated)
  const smallFit = computeFitViewport(benchBoxes.slice(0, 2), 1400, 820, { mode: 'auto' })
  assert.equal(smallFit.scale, 1.12)
})

test('buildGraphSnapshot filters accurately across all 4 time ranges and picks default task by priority', async () => {
  env = createRichFixtureEnv()
  const data = await collectLocalBotData({ paths: env.paths })

  const active = buildGraphSnapshot(data, { range: 'active', nowMs: env.nowMs })
  const active24h = buildGraphSnapshot(data, { range: 'active_24h', nowMs: env.nowMs })
  const sevenDay = buildGraphSnapshot(data, { range: '7d', nowMs: env.nowMs })
  const all = buildGraphSnapshot(data, { range: 'all', nowMs: env.nowMs })

  const itemNumbers = (snap: ReturnType<typeof buildGraphSnapshot>) =>
    Object.values(snap.taskGraphs)
      .map((tg) => tg.itemNumber)
      .filter((n): n is number => n !== undefined)
      .sort((a, b) => a - b)

  assert.deepEqual(itemNumbers(active), [101, 102, 103])
  assert.deepEqual(itemNumbers(active24h), [101, 102, 103, 104])
  assert.deepEqual(itemNumbers(sevenDay), [101, 102, 103, 104, 105])
  assert.deepEqual(itemNumbers(all), [101, 102, 103, 104, 105, 106])

  assert.equal(active.metrics.working, 1)
  assert.equal(active.metrics.needsYou, 1)
  assert.equal(active.metrics.waiting, 1)
  assert.equal(active.metrics.done24h, 1)
  assert.equal(active.metrics.visibleTasks, 3)
  assert.equal(active24h.metrics.visibleTasks, 4)
  assert.equal(all.metrics.visibleTasks, 6)

  // Auto-selection priority: working (#101) > needs_you (#102) > waiting (#103) > recent done (#104)
  assert.equal(pickDefaultTaskId(active24h), 'item:item-101')

  const withoutWorking = {
    taskOrder: active24h.taskOrder.filter((id) => id !== 'item:item-101'),
    taskGraphs: Object.fromEntries(
      Object.entries(active24h.taskGraphs).filter(([id]) => id !== 'item:item-101')
    )
  }
  assert.equal(pickDefaultTaskId(withoutWorking), 'item:item-102')

  const withoutNy = {
    taskOrder: withoutWorking.taskOrder.filter((id) => id !== 'item:item-102'),
    taskGraphs: Object.fromEntries(
      Object.entries(withoutWorking.taskGraphs).filter(([id]) => id !== 'item:item-102')
    )
  }
  assert.equal(pickDefaultTaskId(withoutNy), 'item:item-103')
})

test('Global 2D topology lays out active Bots, tasks, and all 3 cross-Bot relation types with zero overlap', async () => {
  env = createRichFixtureEnv()
  const data = await collectLocalBotData({ paths: env.paths })
  const snap = buildGraphSnapshot(data, { range: 'active_24h', nowMs: env.nowMs })

  // All 3 cross-bot collaboration semantics must be classified distinctly
  assert.equal(snap.collaborations.length, 3)
  const handoff = snap.collaborations.find((c) => c.kind === 'handoff')
  const syncBack = snap.collaborations.find((c) => c.kind === 'sync_back')
  const question = snap.collaborations.find((c) => c.kind === 'question')

  assert.ok(handoff, 'Expected 派发 (handoff) collaboration')
  assert.equal(handoff.fromBotName, 'PlannerBot')
  assert.equal(handoff.toBotName, 'ApiBot')

  assert.ok(syncBack, 'Expected 回传同步 (sync_back) collaboration')
  assert.equal(syncBack.fromBotName, 'ApiBot')
  assert.equal(syncBack.toBotName, 'PlannerBot')

  assert.ok(question, 'Expected 问询 (question) collaboration')
  assert.equal(question.fromBotName, 'DocsBot')
  assert.equal(question.toBotName, 'OpsBot')

  // Build & verify Global 2D Topology layout
  const topo = layoutGlobalTopology(snap)
  assert.equal(topo.activeBotCount, 4, 'Includes 3 bots with visible tasks + OpsBot receiving question')
  assert.equal(topo.visibleTaskCount, 4)
  assert.equal(topo.crossEdgeCount, 3)

  // Zero AABB overlap across all Bot + Task cards AND across Bot column lanes
  assertNoBoxOverlaps(topo.nodes, 'global-topology-nodes')
  assertNoBoxOverlaps(
    topo.columns.map((c) => ({ id: `lane:${c.botId}`, x: c.x, y: c.y, width: c.width, height: c.height })),
    'global-topology-lanes'
  )

  // Zero dangling edges & all 3 cross-bot edge kinds rendered with clear labels
  const topoNodeIds = new Set(topo.nodes.map((n) => n.id))
  for (const e of topo.edges) {
    assert.ok(topoNodeIds.has(e.from), `Dangling topology edge.from: ${e.from}`)
    assert.ok(topoNodeIds.has(e.to), `Dangling topology edge.to: ${e.to}`)
  }

  const crossKinds = new Set(topo.edges.filter((e) => e.isCrossBot).map((e) => e.kind))
  assert.ok(crossKinds.has('cross_bot_handoff'))
  assert.ok(crossKinds.has('cross_bot_sync'))
  assert.ok(crossKinds.has('cross_bot_question'))

  const crossLabels = new Set(topo.edges.filter((e) => e.isCrossBot).map((e) => e.label))
  assert.ok(crossLabels.has('派发'))
  assert.ok(crossLabels.has('回传同步'))
  assert.ok(crossLabels.has('问询'))

  // Fits cleanly in standard widescreen viewport
  const topoFit = computeFitViewport(topo.columns, 1188, 808, { mode: 'auto' })
  assert.ok(
    topoFit.scale >= 0.78 && topoFit.scale <= 1.12,
    `Expected topology fit scale in [0.78, 1.12], got ${topoFit.scale.toFixed(3)}`
  )
})

test('Single-task 2D graphs denoise shells, preserve lifecycle + timeline, emit 回传同步 branches, and keep fit >= 90%', async () => {
  env = createRichFixtureEnv()
  {
    const db = new DatabaseSync(env.paths.botItemsDb)
    db.prepare(
      `INSERT INTO item_events (item_uid, kind, actor, data, created_at) VALUES (?, 'status', '{"kind":"bot","botId":"bot-api"}', '{"from":"working","to":"needs_you","note":"历史方案确认"}', ?)`
    ).run('item-101', env.nowMs - 90 * 60_000)
    db.prepare(
      `INSERT INTO item_events (item_uid, kind, actor, data, created_at) VALUES (?, 'status', '{"kind":"owner"}', '{"from":"needs_you","to":"working","note":"已确认继续"}', ?)`
    ).run('item-101', env.nowMs - 85 * 60_000)
    db.close()
  }

  const data = await collectLocalBotData({ paths: env.paths })
  const snap = buildGraphSnapshot(data, { range: 'all', nowMs: env.nowMs })

  for (const tg of Object.values(snap.taskGraphs)) {
    const nodeIds = new Set(tg.nodes.map((n) => n.id))
    for (const e of tg.edges) {
      assert.ok(nodeIds.has(e.from), `[${tg.taskId}] Dangling edge.from: ${e.from}`)
      assert.ok(nodeIds.has(e.to), `[${tg.taskId}] Dangling edge.to: ${e.to}`)
    }

    for (const n of tg.nodes) {
      assert.notEqual(n.milestoneKind, 'created')
      assert.notEqual(n.milestoneKind, 'done')
      assert.notEqual(n.milestoneKind, 'canceled')
    }

    assertNoBoxOverlaps(tg.nodes, tg.taskId)
    assertCleanDownwardBranches(tg)
    assert.ok(tg.lifecycle.length >= 2)
  }

  // 1. Item 101 fits comfortably >= 90% on standard widescreen canvas!
  const tg101 = snap.taskGraphs['item:item-101']
  assert.ok(tg101)
  const fit101 = computeFitViewport(tg101.nodes, 1188, 808, { mode: 'auto' })
  assert.ok(
    fit101.scale >= 0.9 && fit101.scale <= 1.15,
    `Expected #101 fit scale in [0.90, 1.15], got ${fit101.scale.toFixed(3)}`
  )
  assert.equal(tg101.nodes.some((n) => n.milestoneKind === 'needs_you'), false)
  assert.ok(tg101.lifecycle.some((s) => s.label.includes('历史拍板')))

  // 2. Item 104 emits a `cross_bot_sync` (回传同步) branch to PlannerBot!
  const tg104 = snap.taskGraphs['item:item-104']
  assert.ok(tg104)
  const syncNode104 = tg104.nodes.find((n) => n.kind === 'cross_bot' && n.crossKind === 'sync_back')
  assert.ok(syncNode104, 'Expected 回传同步 cross_bot node on #104')
  assert.equal(syncNode104.badge, '回传同步')
  assert.ok(
    tg104.edges.some((e) => e.kind === 'cross_bot_sync' && e.label?.includes('回传同步')),
    'Expected cross_bot_sync edge labeled 回传同步 on #104'
  )

  // 3. Item 102 keeps active needs_you blocker + outgoing 派发 branch
  const tg102 = snap.taskGraphs['item:item-102']
  assert.ok(tg102)
  assert.ok(tg102.nodes.find((n) => n.milestoneKind === 'needs_you' && n.isCurrent))
  assert.ok(tg102.nodes.find((n) => n.kind === 'cross_bot' && n.crossKind === 'handoff'))

  // 4. Item 103 keeps active waiting blocker + outgoing 问询 branch
  const tg103 = snap.taskGraphs['item:item-103']
  assert.ok(tg103)
  assert.ok(tg103.nodes.find((n) => n.milestoneKind === 'waiting' && n.isCurrent))
  assert.ok(tg103.nodes.find((n) => n.kind === 'cross_bot' && n.crossKind === 'question'))

  // 5. Item 105 lightweight fallback summary node
  const tg105 = snap.taskGraphs['item:item-105']
  assert.ok(tg105)
  assert.equal(tg105.nodes.length, 2)
  assert.equal(tg105.nodes[1].milestoneKind, 'summary')
})
