import { afterEach, assert, test } from 'orca/testing'
import { DatabaseSync } from 'node:sqlite'
import { collectLocalBotData } from '../collector.ts'
import {
  buildGraphSnapshot,
  classifyCrossBotRelation,
  extractWorktreeLabel,
  pickDefaultTaskId,
  startOfLocalDayMs
} from '../graph-builder.ts'
import {
  buildDisplayTaskGraph,
  computeCanvasMaxRowWidth,
  computeFilterOptionCounts,
  computeFitViewport,
  computeQaNodeWidth,
  computeUnifiedFocusViewport,
  computeWorkerContainerHeight,
  L2_NODE_HEIGHT,
  L2_NODE_WIDTH,
  L2_QA_EXPANDED_HEIGHT,
  L2_QA_EXPANDED_WIDTH,
  L2_QA_NODE_HEIGHT,
  L2_TRUNK_OFFSET_X,
  L2_WORKER_CONTAINER_WIDTH,
  layoutTaskGraph,
  layoutUnifiedCanvas,
  pickPriorityTaskFromList,
  shouldShowEdgeLabel,
  UNIFIED_BOT_HEIGHT,
  UNIFIED_BOT_WIDTH,
  UNIFIED_TASK_HEIGHT,
  UNIFIED_TASK_WIDTH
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

    // Single sequential `follow_up` edges promoted onto the horizontal main spine
    // either flow left-to-right on the same row or wrap via a reserved inter-row corridor
    const isHorizontalSpineFollowUp =
      edge.kind === 'follow_up' &&
      (edge.wrapCorridorY !== undefined ||
        (child.x > parent.x + parent.width - 1 &&
          Math.abs(child.y + child.height / 2 - (parent.y + parent.height / 2)) <= 12))
    if (isHorizontalSpineFollowUp) {
      continue
    }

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

test('glossary dictionary covers all 11 required terms (including 问答拍板), aliases, and node/edge mappings', () => {
  for (const term of REQUIRED_GLOSSARY_TERMS) {
    const entry = GLOSSARY[term]
    assert.ok(entry, `Missing required glossary term: ${term}`)
    assert.ok(entry.description.length >= 12, `Glossary description too short for ${term}`)
    assert.equal(lookupGlossary(term)?.term, term)
  }

  // Verify v0.3.2 问答拍板 & updated 追派 descriptions
  assert.ok(GLOSSARY['问答拍板'].description.includes('追派'))
  assert.ok(GLOSSARY['追派'].description.includes('拍板回复'))

  // Aliases & decorated labels resolve accurately
  assert.equal(lookupGlossary('跨 Bot 派发')?.term, '派发')
  assert.equal(lookupGlossary('回传同步 · PlannerBot ×2')?.term, '回传同步')
  assert.equal(lookupGlossary('执行 (4)')?.term, '执行')
  assert.equal(lookupGlossary('关联产出')?.term, 'MR 产出')
  assert.equal(lookupGlossary('已拍板')?.term, '问答拍板')

  // Edge & node mappings
  assert.equal(edgeKindToGlossaryTerm('follow_up'), '追派')
  assert.equal(edgeKindToGlossaryTerm('retry'), '返工')
  assert.equal(edgeKindToGlossaryTerm('sub_worker'), '子 Worker')
  assert.equal(edgeKindToGlossaryTerm('subagent'), 'Subagent')
  assert.equal(edgeKindToGlossaryTerm('cross_bot_handoff'), '派发')
  assert.equal(edgeKindToGlossaryTerm('cross_bot_sync'), '回传同步')
  assert.equal(edgeKindToGlossaryTerm('cross_bot_question'), '问询')

  assert.equal(nodeToGlossaryTerm('worker'), 'Worker')
  assert.equal(nodeToGlossaryTerm('qa'), '问答拍板')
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

test('Unified full-canvas tree lays out all Bots on leftmost column, expands default/multiple tasks with 0 overlaps, routes cross-Bot left corridor, and frames crisp focus viewport', async () => {
  env = createRichFixtureEnv()
  const data = await collectLocalBotData({ paths: env.paths })
  const snap = buildGraphSnapshot(data, { range: 'active_24h', nowMs: env.nowMs })

  // All 3 cross-bot collaboration semantics must be classified distinctly
  assert.equal(snap.collaborations.length, 3)
  const handoff = snap.collaborations.find((c) => c.kind === 'handoff')
  const syncBack = snap.collaborations.find((c) => c.kind === 'sync_back')
  const question = snap.collaborations.find((c) => c.kind === 'question')
  assert.ok(handoff && syncBack && question)
  assert.equal(handoff.fromBotName, 'PlannerBot')
  assert.equal(handoff.toBotName, 'ApiBot')
  assert.equal(syncBack.fromBotName, 'ApiBot')
  assert.equal(syncBack.toBotName, 'PlannerBot')
  assert.equal(question.fromBotName, 'DocsBot')
  assert.equal(question.toBotName, 'OpsBot')

  // 1. Default view: all 4 Bots on leftmost column (3 tasked Bots first, 1 idle Bot softly below divider),
  //    ONLY 1 highest-priority task (#101 working) expanded by default
  const defaultTaskId = pickDefaultTaskId(snap)!
  assert.equal(defaultTaskId, 'item:item-101')

  const g1 = layoutUnifiedCanvas(snap, { expandedTaskIds: [defaultTaskId] })
  assert.equal(g1.bots.length, 4, 'All 4 Bots (including collab-linked OpsBot) must appear in Column 1')
  assert.equal(g1.taskedBotCount, 3)
  assert.equal(g1.linkedBotCount, 1, 'OpsBot receives active cross-Bot question from DocsBot #103 so it is Linked, not pure idle')
  assert.equal(g1.idleBotCount, 0)
  assert.equal(g1.visibleTaskCount, 4)
  assert.deepEqual(g1.expandedTaskIds, ['item:item-101'])
  assert.equal(g1.crossEdgeCount, 3)

  // Active working Bot (ApiBot) first, collab-linked OpsBot after tasked Bots; all Bots aligned on exact Column 1 X
  assert.equal(g1.bots[0].botName, 'ApiBot')
  assert.equal(g1.bots[g1.bots.length - 1].botName, 'OpsBot')
  assert.equal(g1.bots[g1.bots.length - 1].isCollabLinked, true)
  assert.equal(g1.bots[g1.bots.length - 1].isIdle, false)
  const col1X = g1.bots[0].x
  for (const b of g1.bots) {
    assert.equal(b.x, col1X, `Bot ${b.botName} must align strictly on Column 1`)
    assert.equal(b.width, UNIFIED_BOT_WIDTH)
    assert.equal(b.height, UNIFIED_BOT_HEIGHT)
  }
  const col2X = g1.tasks[0].x
  assert.ok(col2X > col1X + UNIFIED_BOT_WIDTH)
  for (const t of g1.tasks) {
    assert.equal(t.x, col2X, `Task ${t.id} must align strictly on Column 2`)
    assert.equal(t.width, UNIFIED_TASK_WIDTH)
    assert.equal(t.height, UNIFIED_TASK_HEIGHT)
  }

  // Zero AABB overlap across ALL Bots + Tasks + Chain nodes + zero dangling edges
  const boxesOf = (g: ReturnType<typeof layoutUnifiedCanvas>) => [
    ...g.bots,
    ...g.tasks,
    ...g.chainNodes
  ]
  assertNoBoxOverlaps(boxesOf(g1), 'unified-default-1-expanded')
  const g1Ids = new Set(boxesOf(g1).map((n) => n.id))
  for (const e of g1.edges) {
    assert.ok(g1Ids.has(e.from) && g1Ids.has(e.to), `Dangling unified edge ${e.from} -> ${e.to}`)
  }

  // All 3 cross-Bot edges route strictly inside the left outer corridor (< col1X, never crossing Col 2/3!)
  const crossEdges = g1.edges.filter((e) => e.category === 'cross_bot_corridor')
  assert.equal(crossEdges.length, 3)
  const crossKinds = new Set(crossEdges.map((e) => e.kind))
  assert.ok(crossKinds.has('cross_bot_handoff'))
  assert.ok(crossKinds.has('cross_bot_sync'))
  assert.ok(crossKinds.has('cross_bot_question'))
  for (const ce of crossEdges) {
    assert.ok(ce.corridorX !== undefined && ce.corridorX < col1X - 40, 'Cross-bot arc must stay strictly left of Column 1')
  }

  // Toggling showCrossBotLines=false removes corridor arcs and reclaims left corridor margin cleanly
  const gNoCross = layoutUnifiedCanvas(snap, {
    expandedTaskIds: [defaultTaskId],
    showCrossBotLines: false
  })
  assert.equal(gNoCross.crossEdgeCount, 0)
  assert.equal(gNoCross.idleBotCount, 1, 'With cross-Bot lines off, unlinked OpsBot becomes pure idle')
  assert.ok(gNoCross.idleDividerY !== undefined, 'Expected idle divider above pure idle OpsBot')
  assert.ok(gNoCross.bots[0].x < col1X, 'Disabling cross-Bot lines should reclaim left corridor margin')

  // 2. Collapsing a Bot hides its Column 2 tasks & Col 3+ chain without overlap
  const gCollapsedBot = layoutUnifiedCanvas(snap, {
    expandedTaskIds: [defaultTaskId],
    collapsedBotIds: ['bot-api']
  })
  assert.equal(gCollapsedBot.bots.find((b) => b.botId === 'bot-api')?.isCollapsed, true)
  assert.equal(gCollapsedBot.tasks.some((t) => t.botId === 'bot-api'), false)
  assert.equal(gCollapsedBot.chainNodes.some((c) => c.botId === 'bot-api'), false)
  assertNoBoxOverlaps(boxesOf(gCollapsedBot), 'unified-collapsed-bot')

  // 3. Simultaneous multi-task expansion (3 tasks across 3 Bots!) -> 0 overlaps across all 24 display combinations
  const multiIds = ['item:item-101', 'item:item-102', 'item:item-103']
  for (const workerGrouping of ['grouped', 'flat'] as const) {
    for (const qaDisplay of ['compact', 'expanded'] as const) {
      for (const wrapMode of ['none', 'decision', 'viewport'] as const) {
        for (const showCrossBotLines of [true, false] as const) {
          const gm = layoutUnifiedCanvas(snap, {
            expandedTaskIds: multiIds,
            workerGrouping,
            qaDisplay,
            wrapMode,
            showCrossBotLines,
            maxChainRowWidth: 920
          })
          assert.equal(gm.expandedTaskIds.length, 3)
          assertNoBoxOverlaps(
            boxesOf(gm),
            `unified-multi-${workerGrouping}-${qaDisplay}-${wrapMode}-${showCrossBotLines}`
          )
          const ids = new Set(boxesOf(gm).map((n) => n.id))
          for (const e of gm.edges) {
            assert.ok(ids.has(e.from) && ids.has(e.to), `Dangling edge in multi-expanded ${e.id}`)
          }
        }
      }
    }
  }

  // 4. Search filtering matches by #number, Bot name, and Worker keyword
  const gByNum = layoutUnifiedCanvas(snap, { expandedTaskIds: [], searchQuery: '#102' })
  assert.equal(gByNum.bots.length, 1)
  assert.equal(gByNum.bots[0].botName, 'PlannerBot')
  assert.equal(gByNum.tasks.length, 1)
  assert.equal(gByNum.tasks[0].itemNumber, 102)
  assert.equal(gByNum.tasks[0].isSearchMatch, true)

  const gByBot = layoutUnifiedCanvas(snap, { expandedTaskIds: [], searchQuery: 'DocsBot' })
  assert.equal(gByBot.bots.length, 1)
  assert.equal(gByBot.bots[0].botName, 'DocsBot')
  assert.equal(gByBot.bots[0].isSearchMatch, true)

  // 5. Initial focus viewport stays crisp (75%~105%) even when 6 extra idle Bots are stacked below!
  const snapManyIdle = {
    ...snap,
    bots: [
      ...snap.bots,
      ...Array.from({ length: 6 }, (_, i) => ({
        id: `bot-extra-idle-${i}`,
        name: `IdleBot-${i}`,
        agent: 'codex',
        status: 'idle' as const,
        workingCount: 0,
        needsYouCount: 0,
        waitingCount: 0,
        done24hCount: 0,
        visibleDoneCount: 0,
        totalVisibleItems: 0,
        items: []
      }))
    ]
  }
  const gManyIdle = layoutUnifiedCanvas(snapManyIdle, { expandedTaskIds: [defaultTaskId] })
  assert.equal(gManyIdle.linkedBotCount, 1)
  assert.equal(gManyIdle.idleBotCount, 6)
  assert.ok(gManyIdle.idleDividerY !== undefined, 'Expected idle divider above 6 pure idle Bots')
  assertNoBoxOverlaps(boxesOf(gManyIdle), 'unified-many-idle-bots')

  const focusFit = computeUnifiedFocusViewport(gManyIdle, 1400, 820, 'focus')
  const fullFit = computeUnifiedFocusViewport(gManyIdle, 1400, 820, 'fit')
  assert.ok(
    focusFit.scale >= 0.75 && focusFit.scale <= 1.05,
    `Expected crisp initial focus scale in [0.75, 1.05] despite 7 idle Bots below, got ${focusFit.scale.toFixed(3)}`
  )
  assert.ok(
    focusFit.scale > fullFit.scale,
    `Initial focus scale (${focusFit.scale.toFixed(3)}) should stay larger than full panorama fit (${fullFit.scale.toFixed(3)})`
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

  // 2. Item 104 omits redundant in-tree cross_bot child cards while keeping left corridor, card badge & drawer crossLinks!
  const tg104 = snap.taskGraphs['item:item-104']
  assert.ok(tg104)
  assert.equal(
    tg104.nodes.some((n) => n.kind === 'cross_bot'),
    false,
    '#104 must NOT emit redundant cross_bot child cards underneath the expanded item'
  )
  assert.equal(
    tg104.edges.some((e) => e.kind === 'cross_bot_sync' || e.kind === 'cross_bot_handoff' || e.kind === 'cross_bot_question'),
    false,
    '#104 must NOT emit redundant in-tree cross-Bot branch edges'
  )
  const root104 = tg104.nodes.find((n) => n.id === 'item:item-104')
  const outSync104 = root104?.crossLinks?.find((cl) => cl.direction === 'outgoing' && cl.kind === 'sync_back')
  assert.ok(outSync104, 'Expected outgoing sync_back link preserved on #104 root for right inspector drawer')
  assert.equal(outSync104.peerBotName, 'PlannerBot')
  const brief104 = snap.bots.flatMap((b) => b.items).find((it) => it.taskId === 'item:item-104')
  assert.ok(brief104 && brief104.crossBotCount >= 1 && brief104.crossBotKinds.includes('sync_back'))

  // 3. Item 102 upgrades active needs_you blocker to pending Q&A node; outgoing 派发 lives on drawer crossLinks + left corridor (no redundant child card)
  const tg102 = snap.taskGraphs['item:item-102']
  assert.ok(tg102)
  const pending102 = tg102.nodes.find((n) => n.milestoneKind === 'needs_you' && n.isCurrent)
  assert.ok(pending102)
  assert.equal(pending102.kind, 'qa')
  assert.equal(pending102.qaStatus, 'pending')
  assert.ok(pending102.qaQuestionPreview?.includes('4 个新增配置字段'))
  assert.equal(pending102.qaAnswerPreview, '等待你的决策回复...')
  assert.equal(tg102.nodes.some((n) => n.kind === 'cross_bot'), false)
  const root102 = tg102.nodes.find((n) => n.id === 'item:item-102')
  assert.ok(root102?.crossLinks?.some((cl) => cl.direction === 'outgoing' && cl.kind === 'handoff'))
  const brief102 = snap.bots.flatMap((b) => b.items).find((it) => it.taskId === 'item:item-102')
  assert.ok(brief102 && brief102.crossBotKinds.includes('handoff'))

  // 4. Item 103 keeps active waiting blocker; outgoing 问询 lives on drawer crossLinks + left corridor (no redundant child card)
  const tg103 = snap.taskGraphs['item:item-103']
  assert.ok(tg103)
  assert.ok(tg103.nodes.find((n) => n.milestoneKind === 'waiting' && n.isCurrent))
  assert.equal(tg103.nodes.some((n) => n.kind === 'cross_bot'), false)
  const root103 = tg103.nodes.find((n) => n.id === 'item:item-103')
  assert.ok(root103?.crossLinks?.some((cl) => cl.direction === 'outgoing' && cl.kind === 'question'))
  const brief103 = snap.bots.flatMap((b) => b.items).find((it) => it.taskId === 'item:item-103')
  assert.ok(brief103 && brief103.crossBotKinds.includes('question'))

  // 5. Item 105 lightweight fallback summary node
  const tg105 = snap.taskGraphs['item:item-105']
  assert.ok(tg105)
  assert.equal(tg105.nodes.length, 2)
  assert.equal(tg105.nodes[1].milestoneKind, 'summary')
})

test('Consecutive multi-round Q&A merges into 1 node (×5 轮), while inter-stage Q&A splices Worker → 问答拍板 —追派→ 下游 Worker horizontally with clean row wrap', async () => {
  env = createRichFixtureEnv()
  const now = env.nowMs
  const toSqlUtc = (ms: number) => new Date(ms).toISOString().replace('T', ' ').slice(0, 19)

  // Inject Item 201: 5 pre-work Q&As (merged into 1 node) -> Stage 1 -> QA1 —追派→ Stage 2 -> QA2 —追派→ Stage 3 -> MR
  // Plus a Subagent on Stage 1 and a 子 Worker on Stage 2 to verify horizontal trunk + downward branch separation!
  {
    const db = new DatabaseSync(env.paths.botItemsDb)
    db.prepare(
      `INSERT INTO items (uid, number, owner_bot_id, chat_id, source, title, description, done_means, status, last_activity_at, created_at, updated_at)
       VALUES ('item-201', 201, 'bot-api', 'sess-api-qa', 'chat', '灰度网关协议升级与发布闭环', '多阶段决策与追派演示', '全部阶段完成并提交 MR', 'working', ?, ?, ?)`
    ).run(now - 2 * 60_000, now - 120 * 60_000, now - 2 * 60_000)

    const insEv = db.prepare(
      `INSERT INTO item_events (id, item_uid, kind, actor, data, created_at) VALUES (?, 'item-201', ?, ?, ?, ?)`
    )
    insEv.run(700, 'made', '{"kind":"bot","botId":"bot-api"}', '{"title":"灰度网关协议升级"}', now - 120 * 60_000)

    // 5 consecutive pre-work Q&A rounds BEFORE first Worker (no worker activity between them => merge into 1 ×5 轮 node!)
    for (let r = 1; r <= 5; r += 1) {
      const askId = 700 + r * 2 - 1
      const ansId = 700 + r * 2
      const tAsk = now - (118 - r * 2) * 60_000
      const tAns = tAsk + 45_000
      insEv.run(
        askId,
        'commented',
        '{"kind":"bot","botId":"bot-api"}',
        JSON.stringify({
          text: `需求澄清第 ${r} 轮`,
          ask: {
            context: `第 ${r} 轮方案范围澄清说明`,
            questions: [{ prompt: `开工确认 Q${r}：是否纳入灰度协议字段 v${r}？` }]
          }
        }),
        tAsk
      )
      insEv.run(
        ansId,
        'commented',
        '{"kind":"owner"}',
        JSON.stringify({ text: `第 ${r} 轮确认：按方案 v${r} 执行。`, answers: `e${askId}` }),
        tAns
      )
    }

    // Inter-stage QA #1 (between Stage 1 completion at -80m and Stage 2 follow_up start at -68m)
    insEv.run(
      720,
      'commented',
      '{"kind":"bot","botId":"bot-api"}',
      JSON.stringify({
        text: '调研已完成，请拍板改造范围',
        ask: {
          context: '阶段一调研定位到 3 处路由解析兼容点，建议一并重构路由表缓存。',
          questions: [{ prompt: '是否在本迭代一并重构路由表缓存？' }]
        }
      }),
      now - 76 * 60_000
    )
    insEv.run(
      721,
      'commented',
      '{"kind":"owner"}',
      JSON.stringify({ text: '同意一并重构路由表缓存，先跑通单测再提 MR。', answers: 'e720' }),
      now - 72 * 60_000
    )

    // Inter-stage QA #2 (between Stage 2 completion at -40m and Stage 3 follow_up start at -28m)
    insEv.run(
      730,
      'commented',
      '{"kind":"bot","botId":"bot-api"}',
      JSON.stringify({
        text: '开发与单测全部通过，确认推送分支',
        ask: {
          context: '28 项单测全部通过，diff 涉及 6 个文件，无破坏性变更。',
          questions: [{ prompt: '是否推送分支并创建草案 MR？' }]
        }
      }),
      now - 35 * 60_000
    )
    insEv.run(
      731,
      'commented',
      '{"kind":"owner"}',
      JSON.stringify({ text: '确认推送分支并创建 MR，补充变更清单。', answers: 'e730' }),
      now - 31 * 60_000
    )

    db.prepare(`INSERT INTO item_links VALUES ('item-201', 'dispatch', 'ctx-q1', 712)`).run()
    db.prepare(
      `INSERT INTO item_links VALUES ('item-201', 'pr', 'https://git.example.com/acme/demo-gateway/-/merge_requests/88', 740)`
    ).run()
    db.close()
  }

  {
    const db = new DatabaseSync(env.paths.orchestrationDb)
    // Stage 1: Research (-95m -> -80m)
    db.prepare(`INSERT INTO tasks VALUES ('task-q1', 'run-q', NULL, '阶段一：协议兼容调研', '阶段一：协议兼容调研', '', 'completed', ?)`).run(
      toSqlUtc(now - 95 * 60_000)
    )
    db.prepare(
      `INSERT INTO dispatch_contexts (id, run_id, task_id, assignee_orca_session_id, creator_orca_session_id, origin_ref, status, dispatched_at, completed_at, created_at)
       VALUES ('ctx-q1', 'run-q', 'task-q1', 'sess-q1', 'sess-api-qa', 'bot-item:item-201', 'completed', ?, ?, ?)`
    ).run(toSqlUtc(now - 95 * 60_000), toSqlUtc(now - 80 * 60_000), toSqlUtc(now - 95 * 60_000))
    db.prepare(`INSERT INTO worker_dispatches VALUES ('ctx-q1', 'succeeded', 'ws-api-wt', 'term-q1', '{}', NULL)`).run()

    // Stage 2: Follow-up Implementation (-68m -> -40m)
    db.prepare(`INSERT INTO tasks VALUES ('task-q2', 'run-q', NULL, '阶段二：重构路由表缓存与核心开发', '阶段二：重构路由表缓存与核心开发', '', 'completed', ?)`).run(
      toSqlUtc(now - 68 * 60_000)
    )
    db.prepare(
      `INSERT INTO dispatch_contexts (id, run_id, task_id, assignee_orca_session_id, creator_orca_session_id, origin_ref, status, follow_up_of_dispatch_id, dispatched_at, completed_at, created_at)
       VALUES ('ctx-q2', 'run-q', 'task-q2', 'sess-q2', 'sess-api-qa', 'bot-item:item-201', 'completed', 'ctx-q1', ?, ?, ?)`
    ).run(toSqlUtc(now - 68 * 60_000), toSqlUtc(now - 40 * 60_000), toSqlUtc(now - 68 * 60_000))
    db.prepare(`INSERT INTO worker_dispatches VALUES ('ctx-q2', 'succeeded', 'ws-api-wt', 'term-q2', '{}', NULL)`).run()

    // Sub-worker under Stage 2 (parallel downward branch)
    db.prepare(`INSERT INTO tasks VALUES ('task-q2-sub', 'run-q', 'task-q2', '集成测试校验子 Worker', '集成测试校验子 Worker', '', 'completed', ?)`).run(
      toSqlUtc(now - 52 * 60_000)
    )
    db.prepare(
      `INSERT INTO dispatch_contexts (id, run_id, task_id, creator_dispatch_id, creator_orca_session_id, status, dispatched_at, completed_at, created_at)
       VALUES ('ctx-q2-sub', 'run-q', 'task-q2-sub', 'ctx-q2', 'sess-q2', 'completed', ?, ?, ?)`
    ).run(toSqlUtc(now - 52 * 60_000), toSqlUtc(now - 44 * 60_000), toSqlUtc(now - 52 * 60_000))
    db.prepare(`INSERT INTO worker_dispatches VALUES ('ctx-q2-sub', 'succeeded', 'ws-api-wt', 'term-q2s', '{}', NULL)`).run()

    // Stage 3: Follow-up Push & MR (-28m -> running)
    db.prepare(`INSERT INTO tasks VALUES ('task-q3', 'run-q', NULL, '阶段三：推送分支并创建 MR !88', '阶段三：推送分支并创建 MR !88', '', 'dispatched', ?)`).run(
      toSqlUtc(now - 28 * 60_000)
    )
    db.prepare(
      `INSERT INTO dispatch_contexts (id, run_id, task_id, assignee_orca_session_id, creator_orca_session_id, origin_ref, status, follow_up_of_dispatch_id, dispatched_at, created_at)
       VALUES ('ctx-q3', 'run-q', 'task-q3', 'sess-q3', 'sess-api-qa', 'bot-item:item-201', 'dispatched', 'ctx-q2', ?, ?)`
    ).run(toSqlUtc(now - 28 * 60_000), toSqlUtc(now - 28 * 60_000))
    db.prepare(`INSERT INTO worker_dispatches VALUES ('ctx-q3', 'ready', 'ws-api-wt', 'term-q3', '{}', NULL)`).run()
    db.close()
  }

  {
    const db = new DatabaseSync(env.paths.agentSessionsDb)
    // Subagent under Stage 1 (sess-q1)
    db.prepare(`INSERT INTO journal_item_subagent_names VALUES ('sess-q1', 'ep-1', 'sub-q1', 'orca:subagent%3Asub-q1', 1, 0, 1, 0)`).run()
    db.prepare(`INSERT INTO journal_items VALUES ('sess-q1', 'ep-1', 'orca:subagent%3Asub-q1', 0, 1, 'completed', ?)`).run(
      JSON.stringify({
        itemId: 'orca:subagent%3Asub-q1',
        body: {
          blocks: [
            {
              type: 'subagent',
              id: 'sub-q1',
              label: 'Protocol Diff Analyzer',
              state: 'completed',
              tokens: 64000,
              startedAt: now - 90 * 60_000,
              settledAt: now - 84 * 60_000,
              lastMessage: '已定位 3 处路由解析兼容点。'
            }
          ]
        }
      })
    )
    db.close()
  }

  const data = await collectLocalBotData({ paths: env.paths })
  const snap = buildGraphSnapshot(data, { range: 'active_24h', nowMs: now })
  const tg = snap.taskGraphs['item:item-201']
  assert.ok(tg, 'Expected TaskGraph for item-201')

  // 1. Verify 5 consecutive pre-work rounds merged into 1 node, while 2 inter-stage rounds stayed separate (total 3 QA nodes)
  const qaNodes = tg.nodes.filter((n) => n.kind === 'qa')
  assert.equal(qaNodes.length, 3, 'Expected 1 merged pre-work QA node + 2 distinct inter-stage QA nodes')

  const preQa = qaNodes.find((n) => n.id === 'qa:item-201:e701')
  const midQa1 = qaNodes.find((n) => n.id === 'qa:item-201:e720')
  const midQa2 = qaNodes.find((n) => n.id === 'qa:item-201:e730')
  assert.ok(preQa && midQa1 && midQa2)
  assert.equal(preQa.qaRounds?.length, 5, 'Expected 5 consecutive pre-work Q&A rounds merged into 1 node')
  assert.equal(preQa.eventCount, 5)
  assert.equal(midQa1.qaRounds?.length, 1)
  assert.equal(midQa2.qaRounds?.length, 1)

  // 2. Verify exact causal wiring:
  // item -> preQa -> W1 -> midQa1 —追派→ W2 -> midQa2 —追派→ W3 -> MR
  const hasEdge = (from: string, to: string, kind?: GraphEdge['kind']) =>
    tg.edges.some((e) => e.from === from && e.to === to && (!kind || e.kind === kind))

  assert.equal(hasEdge('item:item-201', preQa.id, 'flow'), true)
  assert.equal(hasEdge(preQa.id, 'worker:ctx-q1', 'flow'), true)
  assert.equal(hasEdge('worker:ctx-q1', midQa1.id, 'flow'), true)
  assert.equal(hasEdge(midQa1.id, 'worker:ctx-q2', 'follow_up'), true)
  assert.equal(hasEdge('worker:ctx-q2', midQa2.id, 'flow'), true)
  assert.equal(hasEdge(midQa2.id, 'worker:ctx-q3', 'follow_up'), true)
  assert.equal(hasEdge('worker:ctx-q3', 'ms:item-201:links', 'flow'), true)

  // Verify downstream follow_up Workers record triggering QA node + reply summary for right drawer
  const w2 = tg.nodes.find((n) => n.id === 'worker:ctx-q2')
  const w3 = tg.nodes.find((n) => n.id === 'worker:ctx-q3')
  assert.equal(w2?.triggeredByQaNodeId, midQa1.id)
  assert.ok(w2?.triggeredByReplySummary?.includes('同意一并重构路由表缓存'))
  assert.equal(w3?.triggeredByQaNodeId, midQa2.id)
  assert.ok(w3?.triggeredByReplySummary?.includes('确认推送分支并创建 MR'))

  // 3. Verify horizontal spine progression + clean row wrap (> 5 spine columns => 2 rows, QA —追派→ W stays unbroken!)
  assertNoBoxOverlaps(tg.nodes, 'qa-multi-stage-201')
  assertCleanDownwardBranches(tg)

  const midQa1Edge = tg.edges.find((e) => e.from === midQa1.id && e.to === 'worker:ctx-q2')
  const midQa2Edge = tg.edges.find((e) => e.from === midQa2.id && e.to === 'worker:ctx-q3')
  assert.ok(midQa1Edge && midQa2Edge)
  assert.equal(midQa1Edge.wrapCorridorY, undefined, 'QA1 —追派→ W2 should stay unbroken on the same row')
  assert.equal(midQa2Edge.wrapCorridorY, undefined, 'QA2 —追派→ W3 should stay unbroken on the same row')
  assert.ok(
    Math.abs(midQa1.y + midQa1.height / 2 - (w2!.y + w2!.height / 2)) <= 4,
    'QA1 and W2 should align horizontally'
  )
  assert.ok(
    Math.abs(midQa2.y + midQa2.height / 2 - (w3!.y + w3!.height / 2)) <= 4,
    'QA2 and W3 should align horizontally'
  )

  // Downward parallel children (Subagent on W1, Sub-worker on W2) sit strictly below their parents
  const w1 = tg.nodes.find((n) => n.id === 'worker:ctx-q1')!
  const sub1 = tg.nodes.find((n) => n.kind === 'subagent')!
  const subW2 = tg.nodes.find((n) => n.id === 'worker:ctx-q2-sub')!
  assert.ok(sub1.y >= w1.y + w1.height)
  assert.ok(subW2.y >= w2!.y + w2!.height)

  // Fit viewport remains crisp and readable (not microscopic!)
  const fit = computeFitViewport(tg.nodes, 1188, 808, { mode: 'auto' })
  assert.ok(
    fit.scale >= 0.72 && fit.scale <= 1.12,
    `Expected wrapped 8-spine-node + 2-branch graph fit scale >= 0.72, got ${fit.scale.toFixed(3)}`
  )
})

test('Single sequential follow_up chain (<= 5 columns) flows on 1 horizontal row while parallel multi-follow-up forks drop downward', () => {
  // 1. Verify compact QA pill sizing, vertical centering, and deduplicated follow_up edge labels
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
    width: kind === 'qa' ? computeQaNodeWidth('answered', 2) : L2_NODE_WIDTH,
    height: kind === 'qa' ? L2_QA_NODE_HEIGHT : L2_NODE_HEIGHT
  })

  // 1a. Under default wrapMode ('none'), 5-column horizontal spine flows cleanly on 1 horizontal row
  // without U-turn wrap corridors and aligns compact QA pill strictly on row vertical centerline
  const nodesA: GraphNode[] = [
    makeNode('item:a', 'item'),
    makeNode('worker:w1', 'worker'),
    makeNode('qa:a1', 'qa'),
    makeNode('worker:w2', 'worker'),
    makeNode('ms:mr', 'milestone'),
    makeNode('sub:s1', 'subagent')
  ]
  const edgesA: GraphEdge[] = [
    { id: 'e1', from: 'item:a', to: 'worker:w1', kind: 'flow' },
    { id: 'e2', from: 'worker:w1', to: 'qa:a1', kind: 'flow' },
    { id: 'e3', from: 'qa:a1', to: 'worker:w2', kind: 'follow_up', label: '追派' },
    { id: 'e4', from: 'worker:w2', to: 'ms:mr', kind: 'flow' },
    { id: 'e5', from: 'worker:w1', to: 'sub:s1', kind: 'subagent', label: 'Subagent' }
  ]

  layoutTaskGraph(nodesA, edgesA)
  assertNoBoxOverlaps(nodesA, '5-col-horizontal-qa-chain-default-none')
  assert.equal(edgesA.some((e) => e.wrapCorridorY !== undefined), false, 'Default wrapMode none must produce zero U-turn wrap corridors')

  const spineA = nodesA.slice(0, 5)
  const centerY0 = spineA[0].y + spineA[0].height / 2
  for (let i = 1; i < spineA.length; i += 1) {
    assert.ok(
      Math.abs(spineA[i].y + spineA[i].height / 2 - centerY0) <= 1,
      `Spine node ${spineA[i].id} should share exact horizontal centerline with root`
    )
    assert.ok(spineA[i].x > spineA[i - 1].x + spineA[i - 1].width)
  }
  // Compact QA pill must be centered strictly at rowTopY + (L2_NODE_HEIGHT - L2_QA_NODE_HEIGHT) / 2
  assert.equal(nodesA[2].height, L2_QA_NODE_HEIGHT)
  assert.equal(nodesA[2].y, nodesA[0].y + (L2_NODE_HEIGHT - L2_QA_NODE_HEIGHT) / 2)
  // Subagent branches strictly below W1
  assert.ok(nodesA[5].y >= nodesA[1].y + nodesA[1].height)

  // 1b. Under explicit decision wrapMode, QA starts Row 2 at column 0 (aligned with root.x)
  layoutTaskGraph(nodesA, edgesA, { wrapMode: 'decision', maxRowWidth: 1240 })
  assertNoBoxOverlaps(nodesA, '5-col-decision-wrap')
  assert.equal(nodesA[2].x, nodesA[0].x, 'Decision QA node should start new row at column 0')
  assert.ok(nodesA[2].y > nodesA[5].y + nodesA[5].height, 'Decision row 2 must clear downward subagent branch')
  assert.equal(
    nodesA[2].y + nodesA[2].height / 2,
    nodesA[3].y + nodesA[3].height / 2,
    'QA pill at row start must center vertically with its triggered Worker'
  )

  // 2. Parallel multi-follow-up fork: W1 spawns TWO follow_up children (fuA, fuB) => both branch downward
  const nodesB: GraphNode[] = [
    makeNode('item:b', 'item'),
    makeNode('worker:w1', 'worker'),
    makeNode('worker:fuA', 'worker'),
    makeNode('worker:fuB', 'worker')
  ]
  const edgesB: GraphEdge[] = [
    { id: 'eb1', from: 'item:b', to: 'worker:w1', kind: 'flow' },
    { id: 'eb2', from: 'worker:w1', to: 'worker:fuA', kind: 'follow_up', label: '追派' },
    { id: 'eb3', from: 'worker:w1', to: 'worker:fuB', kind: 'follow_up', label: '追派' }
  ]
  layoutTaskGraph(nodesB, edgesB)
  assertNoBoxOverlaps(nodesB, 'parallel-multi-followup-fork')
  assert.ok(nodesB[2].y >= nodesB[1].y + nodesB[1].height, 'Parallel follow-up A should branch below W1')
  assert.ok(nodesB[3].y >= nodesB[2].y + nodesB[2].height, 'Parallel follow-up B should branch below A')
})

test('Compact QA sizing, deduplicated follow_up labels, adaptive viewport wrapping, and anti-orphan QA rules work across widths', () => {
  // Compact pill widths strictly within [96, 132]
  assert.equal(computeQaNodeWidth('answered', 1), 96)
  assert.equal(computeQaNodeWidth('answered', 2), 114)
  assert.equal(computeQaNodeWidth('answered', 12), 124)
  assert.equal(computeQaNodeWidth('pending', 1), 106)
  assert.equal(computeQaNodeWidth('pending', 3), 124)
  assert.equal(computeQaNodeWidth('pending', 10), 132)

  // Deduplicate redundant `追派 ?` capsule strictly on `qa -> follow_up -> worker`, keeping pure `worker -> worker`
  assert.equal(shouldShowEdgeLabel({ kind: 'follow_up', label: '追派' }, { kind: 'qa' }), false)
  assert.equal(shouldShowEdgeLabel({ kind: 'follow_up', label: '追派' }, { kind: 'worker' }), true)
  assert.equal(shouldShowEdgeLabel({ kind: 'retry', label: '返工' }, { kind: 'qa' }), true)
  assert.equal(shouldShowEdgeLabel({ kind: 'flow' }, { kind: 'worker' }), false)

  // Stage width -> maxRowWidth clamping
  assert.equal(computeCanvasMaxRowWidth(500), 620)
  assert.equal(computeCanvasMaxRowWidth(1188), 1124)
  assert.equal(computeCanvasMaxRowWidth(2400), 1760)
  assert.equal(extractWorktreeLabel('uuid::/some/workspace/feat-role-menu'), 'feat-role-menu')

  // Build a 10-node spine alternating Workers and QA pills
  const makeChain = () => {
    const mk = (id: string, kind: GraphNode['kind']): GraphNode => ({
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
      width: kind === 'qa' ? computeQaNodeWidth('answered', 2) : L2_NODE_WIDTH,
      height: kind === 'qa' ? L2_QA_NODE_HEIGHT : L2_NODE_HEIGHT
    })
    const nodes: GraphNode[] = [
      mk('item:long', 'item'),
      mk('w1', 'worker'),
      mk('qa1', 'qa'),
      mk('w2', 'worker'),
      mk('w3', 'worker'),
      mk('qa2', 'qa'),
      mk('w4', 'worker'),
      mk('w5', 'worker'),
      mk('qa3', 'qa'),
      mk('w6', 'worker')
    ]
    const edges: GraphEdge[] = [
      { id: 'e1', from: 'item:long', to: 'w1', kind: 'flow' },
      { id: 'e2', from: 'w1', to: 'qa1', kind: 'flow' },
      { id: 'e3', from: 'qa1', to: 'w2', kind: 'follow_up' },
      { id: 'e4', from: 'w2', to: 'w3', kind: 'follow_up', label: '追派' },
      { id: 'e5', from: 'w3', to: 'qa2', kind: 'flow' },
      { id: 'e6', from: 'qa2', to: 'w4', kind: 'follow_up' },
      { id: 'e7', from: 'w4', to: 'w5', kind: 'follow_up', label: '追派' },
      { id: 'e8', from: 'w5', to: 'qa3', kind: 'flow' },
      { id: 'e9', from: 'qa3', to: 'w6', kind: 'follow_up' }
    ]
    return { nodes, edges }
  }

  const groupRowsByCenterY = (nodes: readonly GraphNode[]): GraphNode[][] => {
    const groups: GraphNode[][] = []
    for (const n of nodes) {
      const cy = n.y + n.height / 2
      const hit = groups.find((g) => Math.abs(g[0].y + g[0].height / 2 - cy) <= 4)
      if (hit) hit.push(n)
      else groups.push([n])
    }
    return groups.map((g) => g.sort((a, b) => a.x - b.x)).sort((a, b) => a[0].y - b[0].y)
  }

  // 0. Default wrapMode ('none') keeps entire 10-node chain on 1 horizontal row with exact centerline alignment
  const singleRow = makeChain()
  layoutTaskGraph(singleRow.nodes, singleRow.edges, { wrapMode: 'none', maxRowWidth: 680 })
  assertNoBoxOverlaps(singleRow.nodes, 'none-single-row-even-narrow-budget')
  assert.equal(groupRowsByCenterY(singleRow.nodes).length, 1, 'wrapMode none must stay on 1 single horizontal row')
  assert.equal(singleRow.edges.some((e) => e.wrapCorridorY !== undefined), false)
  const cySingle = singleRow.nodes[0].y + singleRow.nodes[0].height / 2
  for (let i = 1; i < singleRow.nodes.length; i += 1) {
    assert.ok(
      Math.abs(singleRow.nodes[i].y + singleRow.nodes[i].height / 2 - cySingle) <= 1,
      `Node ${singleRow.nodes[i].id} must align on single-row horizontal centerline`
    )
    assert.ok(singleRow.nodes[i].x > singleRow.nodes[i - 1].x + singleRow.nodes[i - 1].width)
  }

  // 1. Wide vs narrow adaptive wrapping under `viewport` mode
  const wide = makeChain()
  layoutTaskGraph(wide.nodes, wide.edges, { wrapMode: 'viewport', maxRowWidth: 1400 })
  assertNoBoxOverlaps(wide.nodes, 'viewport-wide-1400')
  const wideRows = groupRowsByCenterY(wide.nodes)

  const narrow = makeChain()
  layoutTaskGraph(narrow.nodes, narrow.edges, { wrapMode: 'viewport', maxRowWidth: 700 })
  assertNoBoxOverlaps(narrow.nodes, 'viewport-narrow-700')
  const narrowRows = groupRowsByCenterY(narrow.nodes)

  assert.ok(
    narrowRows.length > wideRows.length,
    `Narrow viewport (${narrowRows.length} rows) should wrap earlier than wide viewport (${wideRows.length} rows)`
  )
  // Anti-orphan QA guarantees in viewport mode: never QA-only row, never wrapped row starting with QA
  for (let r = 0; r < narrowRows.length; r += 1) {
    const row = narrowRows[r]
    assert.ok(
      row.some((n) => n.kind !== 'qa'),
      `Row ${r} must contain at least one non-QA card`
    )
    if (r > 0) {
      assert.notEqual(row[0].kind, 'qa', `Wrapped row ${r} must not start with a QA pill in viewport mode`)
    }
    const rowSpan = row[row.length - 1].x + row[row.length - 1].width - row[0].x
    assert.ok(rowSpan <= 700, `Row ${r} width ${rowSpan}px exceeded maxRowWidth 700px`)
  }

  // 2. Decision-stage wrapping + intra-stage overflow fallback on a 6-Worker QA-free chain
  const decision = makeChain()
  layoutTaskGraph(decision.nodes, decision.edges, { wrapMode: 'decision', maxRowWidth: 1240 })
  assertNoBoxOverlaps(decision.nodes, 'decision-1240')
  const decRows = groupRowsByCenterY(decision.nodes)
  assert.equal(decRows.length, 4, 'Expected 4 decision rows (initial + 3 QA-triggered stages)')
  assert.equal(decRows[1][0].id, 'qa1')
  assert.equal(decRows[2][0].id, 'qa2')
  assert.equal(decRows[3][0].id, 'qa3')

  // Intra-stage overflow fallback when a single stage exceeds narrow maxRowWidth
  const decNarrow = makeChain()
  layoutTaskGraph(decNarrow.nodes, decNarrow.edges, { wrapMode: 'decision', maxRowWidth: 680 })
  assertNoBoxOverlaps(decNarrow.nodes, 'decision-narrow-680')
  const decNarrowRows = groupRowsByCenterY(decNarrow.nodes)
  assert.ok(decNarrowRows.length > 4, 'Over-wide decision stages must fall back to maxRowWidth wrapping')
  for (const row of decNarrowRows) {
    const span = row[row.length - 1].x + row[row.length - 1].width - row[0].x
    assert.ok(span <= 680, `Decision fallback row width ${span}px exceeded 680px`)
  }

  // 3. All-QA edge case never crashes or drops nodes
  const allQa: GraphNode[] = [
    { id: 'q1', kind: 'qa', botId: 'b', title: 'q1', status: 'done', isCurrent: false, links: [], timeline: [], layer: 0, x: 0, y: 0, width: 96, height: 36 },
    { id: 'q2', kind: 'qa', botId: 'b', title: 'q2', status: 'done', isCurrent: false, links: [], timeline: [], layer: 1, x: 0, y: 0, width: 96, height: 36 }
  ]
  const allQaEdges: GraphEdge[] = [{ id: 'qe1', from: 'q1', to: 'q2', kind: 'flow' }]
  layoutTaskGraph(allQa, allQaEdges, { wrapMode: 'viewport', maxRowWidth: 640 })
  assertNoBoxOverlaps(allQa, 'all-qa-spine')
})

test('Same-Worker multi-round follow_ups fold into 1 vertical Worker Container with interleaved Q&As while keeping distinct Workers separate across all display modes', async () => {
  env = createRichFixtureEnv()
  const now = env.nowMs
  const toSqlUtc = (ms: number) => new Date(ms).toISOString().replace('T', ' ').slice(0, 19)

  // Item 301:
  // - Physical Worker A (same session 'sess-shared-a', same terminal 'term-shared-a', worktree '.../feat-role-menu'):
  //   Round 1 -> QA1 -> Round 2 -> Round 3 -> QA2 -> Round 4 (4 rounds + 2 interleaved QAs + 1 Subagent on Round 1 + 1 Sub-worker on Round 2)
  // - Distinct Physical Worker B (different session 'sess-worker-b', different terminal 'term-worker-b', 1 round)
  // - MR link + terminal pending QA
  {
    const db = new DatabaseSync(env.paths.botItemsDb)
    db.prepare(
      `INSERT INTO items (uid, number, owner_bot_id, chat_id, source, title, status, question_event, last_activity_at, created_at, updated_at)
       VALUES ('item-301', 301, 'bot-api', 'sess-api-301', 'chat', '用户体系 V2 角色菜单权限闭环', 'needs_you', 930, ?, ?, ?)`
    ).run(now - 60_000, now - 90 * 60_000, now - 60_000)

    const insEv = db.prepare(
      `INSERT INTO item_events (id, item_uid, kind, actor, data, created_at) VALUES (?, 'item-301', ?, ?, ?, ?)`
    )
    insEv.run(900, 'made', '{"kind":"bot","botId":"bot-api"}', '{"title":"用户体系 V2"}', now - 90 * 60_000)

    // Inter-round QA1 (between Round 1 and Round 2 of Worker A)
    insEv.run(
      910,
      'commented',
      '{"kind":"bot","botId":"bot-api"}',
      JSON.stringify({
        text: '请确认存储模型',
        ask: { questions: [{ prompt: '采用 1 表还是若依标准 2 表?' }] }
      }),
      now - 74 * 60_000
    )
    insEv.run(
      911,
      'commented',
      '{"kind":"owner"}',
      JSON.stringify({ text: '采用 1 表还是若依标准 2 表? → 标准若依 2 表', answers: 'e910' }),
      now - 70 * 60_000
    )

    // Inter-round QA2 (between Round 3 and Round 4 of Worker A)
    insEv.run(
      920,
      'commented',
      '{"kind":"bot","botId":"bot-api"}',
      JSON.stringify({
        text: '请确认接口拦截',
        ask: { questions: [{ prompt: '是否补齐全站 @RequirePerm 拦截?' }] }
      }),
      now - 44 * 60_000
    )
    insEv.run(
      921,
      'commented',
      '{"kind":"owner"}',
      JSON.stringify({ text: '补齐 @RequirePerm 拦截', answers: 'e920' }),
      now - 40 * 60_000
    )

    // Pending terminal QA after MR
    insEv.run(
      930,
      'commented',
      '{"kind":"bot","botId":"bot-api"}',
      JSON.stringify({
        text: 'MR 已刷新请确认合入',
        ask: { questions: [{ prompt: 'MR !99 已刷新，请确认合入与结单?' }] }
      }),
      now - 2 * 60_000
    )
    insEv.run(931, 'status', '{"kind":"bot","botId":"bot-api"}', '{"from":"working","to":"needs_you"}', now - 2 * 60_000)

    db.prepare(`INSERT INTO item_links VALUES ('item-301', 'dispatch', 'ctx-a1', 901)`).run()
    db.prepare(`INSERT INTO item_links VALUES ('item-301', 'dispatch', 'ctx-b1', 925)`).run()
    db.prepare(
      `INSERT INTO item_links VALUES ('item-301', 'pr', 'https://git.example.com/acme/demo/-/merge_requests/99', 928)`
    ).run()
    db.close()
  }

  {
    const db = new DatabaseSync(env.paths.orchestrationDb)
    const addDisp = (
      id: string,
      taskId: string,
      title: string,
      sessId: string,
      termId: string,
      wtId: string,
      startMinAgo: number,
      endMinAgo: number | null,
      opts: { followUp?: string; creator?: string; parentTask?: string } = {}
    ) => {
      db.prepare(`INSERT INTO tasks VALUES (?, 'run-301', ?, ?, ?, '', ?, ?)`).run(
        taskId,
        opts.parentTask ?? null,
        title,
        title,
        endMinAgo === null ? 'dispatched' : 'completed',
        toSqlUtc(now - startMinAgo * 60_000)
      )
      db.prepare(
        `INSERT INTO dispatch_contexts (id, run_id, task_id, assignee_orca_session_id, creator_orca_session_id, creator_dispatch_id, follow_up_of_dispatch_id, origin_ref, status, dispatched_at, completed_at, created_at)
         VALUES (?, 'run-301', ?, ?, 'sess-api-301', ?, ?, 'bot-item:item-301', ?, ?, ?, ?)`
      ).run(
        id,
        taskId,
        sessId,
        opts.creator ?? null,
        opts.followUp ?? null,
        endMinAgo === null ? 'dispatched' : 'completed',
        toSqlUtc(now - startMinAgo * 60_000),
        endMinAgo === null ? null : toSqlUtc(now - endMinAgo * 60_000),
        toSqlUtc(now - startMinAgo * 60_000)
      )
      db.prepare(`INSERT INTO worker_dispatches VALUES (?, ?, ?, ?, ?, NULL)`).run(
        id,
        endMinAgo === null ? 'ready' : 'succeeded',
        wtId,
        termId,
        JSON.stringify({ agent: 'antigravity', launch: { effective: { agent: 'antigravity', model: 'gemini-4-neon' } } })
      )
    }

    const wtA = 'uuid-a::/workspace/demo-service/feat-role-menu'
    addDisp('ctx-a1', 't-a1', '只读架构调研', 'sess-shared-a', 'term-shared-a', wtA, 85, 76)
    addDisp('ctx-a2', 't-a2', '阶段一：后端菜单权限与 SQL', 'sess-shared-a', 'term-shared-a', wtA, 68, 56, { followUp: 'ctx-a1' })
    addDisp('ctx-a3', 't-a3', '阶段二：前端路由与权限抽屉', 'sess-shared-a', 'term-shared-a', wtA, 54, 46, { followUp: 'ctx-a2' })
    addDisp('ctx-a4', 't-a4', '阶段三：补齐 @RequirePerm 拦截', 'sess-shared-a', 'term-shared-a', wtA, 38, 25, { followUp: 'ctx-a3' })

    // External sub-worker spawned by ctx-a2 (different session & terminal)
    addDisp('ctx-a2-sub', 't-a2-sub', 'SQL 静态语法校验子 Worker', 'sess-sub-1', 'term-sub-1', wtA, 62, 58, {
      creator: 'ctx-a2',
      parentTask: 't-a2'
    })

    // Separate distinct physical Worker B (1 round only => stays regular single card!)
    addDisp('ctx-b1', 't-b1', '独立端到端验收 Worker', 'sess-worker-b', 'term-worker-b', 'uuid-b::/workspace/e2e-runner', 20, 10)
    db.close()
  }

  {
    const db = new DatabaseSync(env.paths.agentSessionsDb)
    db.prepare(`INSERT INTO journal_item_subagent_names VALUES ('sess-shared-a', 'ep-1', 'sub-301', 'orca:subagent%3Asub-301', 1, 0, 1, 0)`).run()
    db.prepare(`INSERT INTO journal_items VALUES ('sess-shared-a', 'ep-1', 'orca:subagent%3Asub-301', 0, 1, 'completed', ?)`).run(
      JSON.stringify({
        itemId: 'orca:subagent%3Asub-301',
        body: {
          blocks: [
            {
              type: 'subagent',
              id: 'sub-301',
              label: 'SQL Compatibility Auditor',
              state: 'completed',
              tokens: 42000,
              startedAt: now - 82 * 60_000,
              settledAt: now - 78 * 60_000,
              lastMessage: 'MySQL 5.7 语法兼容核查通过'
            }
          ]
        }
      })
    )
    db.close()
  }

  const data = await collectLocalBotData({ paths: env.paths })
  const snap = buildGraphSnapshot(data, { range: 'active_24h', nowMs: now })
  const baseTg = snap.taskGraphs['item:item-301']
  assert.ok(baseTg)

  // Verify base graph stamped identical workerGroupKey on all 4 rounds of Worker A, distinct on Worker B and Sub-worker
  const aNodes = ['worker:ctx-a1', 'worker:ctx-a2', 'worker:ctx-a3', 'worker:ctx-a4'].map((id) =>
    baseTg.nodes.find((n) => n.id === id)
  )
  assert.ok(aNodes.every(Boolean))
  const groupAKey = aNodes[0]!.workerGroupKey
  assert.ok(groupAKey)
  for (const n of aNodes) {
    assert.equal(n!.workerGroupKey, groupAKey)
    assert.equal(n!.workerGroupLabel, 'feat-role-menu')
  }
  const bNode = baseTg.nodes.find((n) => n.id === 'worker:ctx-b1')!
  const subWorkerNode = baseTg.nodes.find((n) => n.id === 'worker:ctx-a2-sub')!
  assert.notEqual(bNode.workerGroupKey, groupAKey, 'Distinct physical Worker B must not merge into Worker A')
  assert.notEqual(subWorkerNode.workerGroupKey, groupAKey, 'Sub-worker must not merge into parent Worker A')

  // Verify qa -> follow_up -> worker omitted redundant `追派` edge label while worker -> worker kept `追派`
  const qaToA2Edge = baseTg.edges.find((e) => e.from === 'qa:item-301:e910' && e.to === 'worker:ctx-a2')
  const a2ToA3Edge = baseTg.edges.find((e) => e.from === 'worker:ctx-a2' && e.to === 'worker:ctx-a3')
  assert.equal(qaToA2Edge?.kind, 'follow_up')
  assert.equal(qaToA2Edge?.label, undefined, 'qa -> follow_up -> worker must omit redundant 追派 pill')
  assert.equal(a2ToA3Edge?.kind, 'follow_up')
  assert.equal(a2ToA3Edge?.label, '追派', 'Pure worker -> worker follow_up must retain 追派 label')

  // 1. Grouped default projection (default wrapMode='none'): Worker A folds into 1 vertical container
  // and all external spine nodes (Item -> Worker Container A -> Worker B -> MR -> Pending QA) sit on 1 horizontal row!
  const grouped = buildDisplayTaskGraph(baseTg, {
    workerGrouping: 'grouped',
    qaDisplay: 'compact',
    maxRowWidth: 1124
  })
  assertNoBoxOverlaps(grouped.nodes, 'item-301-grouped-compact-none')
  assertCleanDownwardBranches(grouped)
  assert.equal(
    grouped.edges.some((e) => e.wrapCorridorY !== undefined),
    false,
    'Default grouped single-row layout must produce zero wrap corridors'
  )

  const containers = grouped.nodes.filter((n) => n.isWorkerContainer)
  assert.equal(containers.length, 1, 'Only multi-round Worker A becomes a container; single-round Worker B stays a card')
  const wcA = containers[0]
  assert.equal(wcA.width, L2_WORKER_CONTAINER_WIDTH)
  assert.equal(wcA.workerStepsCount, 4)
  assert.equal(wcA.workerGroupLabel, 'feat-role-menu')
  assert.equal(wcA.title, 'Worker · feat-role-menu')
  assert.deepEqual(
    wcA.containerItems?.map((it) => (it.kind === 'step' ? `S${it.index}:${it.nodeId}` : `QA:${it.nodeId}`)),
    [
      'S1:worker:ctx-a1',
      'QA:qa:item-301:e910',
      'S2:worker:ctx-a2',
      'S3:worker:ctx-a3',
      'QA:qa:item-301:e920',
      'S4:worker:ctx-a4'
    ]
  )
  assert.equal(wcA.height, computeWorkerContainerHeight(wcA.containerItems!, 'compact'))

  // Verify all external spine nodes (Item, Worker Container A, Worker B, MR, Pending QA) share horizontal centerline!
  const groupedRoot = grouped.nodes.find((n) => n.id === 'item:item-301')!
  const groupedExtB = grouped.nodes.find((n) => n.id === 'worker:ctx-b1')!
  const groupedMr = grouped.nodes.find((n) => n.id === 'ms:item-301:links')!
  const groupedPending = grouped.nodes.find((n) => n.id === 'ms:item-301:needs_you')!
  const spineCenterY = wcA.y + wcA.height / 2
  for (const sn of [groupedRoot, groupedExtB, groupedMr, groupedPending]) {
    assert.ok(
      Math.abs(sn.y + sn.height / 2 - spineCenterY) <= 1,
      `External spine node ${sn.id} must vertically center-align with Worker Container A`
    )
  }

  // Single-round Worker B, external Sub-worker, external Subagent, MR, and pending QA all stay external!
  const extB = groupedExtB
  assert.ok(extB && !extB.isWorkerContainer, 'Single-round Worker B stays regular single card')
  assert.equal(extB.width, L2_NODE_WIDTH)
  assert.equal(extB.height, L2_NODE_HEIGHT)
  assert.ok(grouped.nodes.some((n) => n.id === 'worker:ctx-a2-sub'), 'Sub-worker stays external')
  assert.ok(grouped.nodes.some((n) => n.kind === 'subagent'), 'Subagent stays external')
  assert.ok(grouped.nodes.some((n) => n.id === 'ms:item-301:links'), 'MR stays external')
  assert.ok(grouped.nodes.some((n) => n.id === 'ms:item-301:needs_you'), 'Pending terminal QA stays external')

  // External Subagent & Sub-worker edges connect cleanly out of Worker Container A
  assert.ok(
    grouped.edges.some((e) => e.from === wcA.id && e.to === 'worker:ctx-a2-sub' && e.kind === 'sub_worker'),
    'Sub-worker edge must originate from Worker Container A'
  )
  assert.ok(
    grouped.edges.some((e) => e.from === wcA.id && e.kind === 'subagent'),
    'Subagent edge must originate from Worker Container A'
  )

  // 2. Verify ALL 12 combinations of (workerGrouping × qaDisplay × wrapMode) produce 0 overlaps & valid edges!
  for (const workerGrouping of ['grouped', 'flat'] as const) {
    for (const qaDisplay of ['compact', 'expanded'] as const) {
      for (const wrapMode of ['none', 'decision', 'viewport'] as const) {
        const proj = buildDisplayTaskGraph(baseTg, {
          workerGrouping,
          qaDisplay,
          wrapMode,
          maxRowWidth: 1080
        })
        assertNoBoxOverlaps(proj.nodes, `item-301-${workerGrouping}-${qaDisplay}-${wrapMode}`)
        const ids = new Set(proj.nodes.map((n) => n.id))
        for (const e of proj.edges) {
          assert.ok(ids.has(e.from) && ids.has(e.to), `Dangling edge in ${workerGrouping}/${qaDisplay}/${wrapMode}`)
        }
        if (wrapMode === 'none') {
          assert.equal(proj.edges.some((e) => e.wrapCorridorY !== undefined), false)
        }
        if (workerGrouping === 'flat') {
          assert.equal(proj.nodes.some((n) => n.isWorkerContainer), false)
          const qaNodes = proj.nodes.filter((n) => n.kind === 'qa')
          for (const qn of qaNodes) {
            if (qaDisplay === 'expanded') {
              assert.equal(qn.width, L2_QA_EXPANDED_WIDTH)
              assert.equal(qn.height, L2_QA_EXPANDED_HEIGHT)
            } else {
              assert.equal(qn.height, L2_QA_NODE_HEIGHT)
              assert.ok(qn.width >= 96 && qn.width <= 132)
            }
          }
        } else {
          const c = proj.nodes.find((n) => n.isWorkerContainer)!
          assert.equal(c.height, computeWorkerContainerHeight(c.containerItems!, qaDisplay))
        }
      }
    }
  }
})

test('6 time ranges (including today & 30d), composite AND filters, hideIdleBots, Q&A + MR/PR search, and empty states work accurately', async () => {
  env = createRichFixtureEnv()
  const now = env.nowMs
  const todayStart = startOfLocalDayMs(now)
  const DAY = 24 * 3_600_000

  // Inject timezone-safe boundary tasks:
  // - Item 107: done 30 minutes BEFORE local midnight (within 24h -> IN active_24h, NOT in today!)
  // - Item 108: done 45 days ago (OUTSIDE 30d -> ONLY in all!)
  // - Add structured answered Q&A onto item-101 so we can verify Q&A question & owner reply keyword search!
  {
    const db = new DatabaseSync(env.paths.botItemsDb)
    const yesterdayLate = Math.min(todayStart - 30 * 60_000, now - 10 * 3_600_000)
    // Ensure yesterdayLate is strictly within 24h of now AND strictly before local midnight
    const safeYesterday =
      now - yesterdayLate < DAY ? yesterdayLate : todayStart - 5 * 60_000
    db.prepare(
      `INSERT INTO items (uid, number, owner_bot_id, chat_id, source, title, status, last_activity_at, created_at, updated_at, closed_at)
       VALUES ('item-107', 107, 'bot-docs', 'sess-docs-1', 'chat', '昨晚发布前文档校对', 'done', ?, ?, ?, ?)`
    ).run(safeYesterday, safeYesterday - 600_000, safeYesterday, safeYesterday)

    const old45d = now - 45 * DAY
    db.prepare(
      `INSERT INTO items (uid, number, owner_bot_id, chat_id, source, title, status, last_activity_at, created_at, updated_at, closed_at)
       VALUES ('item-108', 108, 'bot-ops', 'sess-ops-1', 'chat', '季度历史告警规则归档', 'done', ?, ?, ?, ?)`
    ).run(old45d, old45d - 600_000, old45d, old45d)

    // Ensure item-104 is strictly after todayStart (today) regardless of CI timezone
    const todayTs = Math.max(todayStart + 15 * 60_000, now - 30 * 60_000)
    db.prepare(
      `UPDATE items SET last_activity_at = ?, updated_at = ?, closed_at = ? WHERE uid = 'item-104'`
    ).run(todayTs, todayTs, todayTs)

    // Structured Q&A pair on item-101 with distinct searchable question & owner answer keywords
    db.prepare(
      `INSERT INTO item_events (id, item_uid, kind, actor, data, created_at) VALUES (?, 'item-101', 'commented', ?, ?, ?)`
    ).run(
      880,
      '{"kind":"bot","botId":"bot-api"}',
      JSON.stringify({
        text: '请确认缓存分片策略',
        ask: {
          context: '一致性哈希环节点数量评估',
          questions: [{ prompt: '缓存分片算法采用一致性哈希还是取模分片？' }]
        }
      }),
      now - 70 * 60_000
    )
    db.prepare(
      `INSERT INTO item_events (id, item_uid, kind, actor, data, created_at) VALUES (?, 'item-101', 'commented', '{"kind":"owner"}', ?, ?)`
    ).run(
      881,
      JSON.stringify({ text: '拍板采用虚拟节点一致性哈希方案。', answers: 'e880' }),
      now - 68 * 60_000
    )
    db.close()
  }

  const data = await collectLocalBotData({ paths: env.paths })
  const itemNums = (snap: ReturnType<typeof buildGraphSnapshot>) =>
    Object.values(snap.taskGraphs)
      .map((tg) => tg.itemNumber)
      .filter((n): n is number => n !== undefined)
      .sort((a, b) => a - b)

  const snapActive = buildGraphSnapshot(data, { range: 'active', nowMs: now })
  const snapToday = buildGraphSnapshot(data, { range: 'today', nowMs: now })
  const snap24h = buildGraphSnapshot(data, { range: 'active_24h', nowMs: now })
  const snap7d = buildGraphSnapshot(data, { range: '7d', nowMs: now })
  const snap30d = buildGraphSnapshot(data, { range: '30d', nowMs: now })
  const snapAll = buildGraphSnapshot(data, { range: 'all', nowMs: now })

  assert.deepEqual(itemNums(snapActive), [101, 102, 103])
  assert.deepEqual(itemNums(snapToday), [101, 102, 103, 104])
  assert.deepEqual(itemNums(snap24h), [101, 102, 103, 104, 107])
  assert.deepEqual(itemNums(snap7d), [101, 102, 103, 104, 105, 107])
  assert.deepEqual(itemNums(snap30d), [101, 102, 103, 104, 105, 106, 107])
  assert.deepEqual(itemNums(snapAll), [101, 102, 103, 104, 105, 106, 107, 108])

  // Verify option counts helper on snap24h
  const counts = computeFilterOptionCounts(snap24h)
  assert.equal(counts.totalTasks, 5)
  assert.equal(counts.statuses.working, 1)
  assert.equal(counts.statuses.needs_you, 1)
  assert.equal(counts.statuses.waiting, 1)
  assert.equal(counts.statuses.done, 2)
  assert.equal(counts.features.has_mr, 2) // #101, #104
  assert.equal(counts.features.has_qa, 2) // #101 (answered QA), #102 (pending needs_you)
  assert.ok(counts.features.has_cross_bot >= 3) // #101, #102, #103, #104

  // 1. Status multi-select (working + needs_you) with hideIdleBots=false vs hideIdleBots=true
  const gStatusShowIdle = layoutUnifiedCanvas(snap24h, {
    filter: { statuses: ['working', 'needs_you'], hideIdleBots: false }
  })
  assert.deepEqual(
    gStatusShowIdle.tasks.map((t) => t.itemNumber).sort((a, b) => (a ?? 0) - (b ?? 0)),
    [101, 102]
  )
  assert.equal(gStatusShowIdle.taskedBotCount, 2)
  assert.equal(gStatusShowIdle.idleBotCount, 2) // DocsBot & OpsBot have 0 matching tasks under this filter

  const gStatusHideIdle = layoutUnifiedCanvas(snap24h, {
    filter: { statuses: ['working', 'needs_you'], hideIdleBots: true }
  })
  assert.equal(gStatusHideIdle.bots.length, 2)
  assert.equal(gStatusHideIdle.idleBotCount, 0)
  assert.deepEqual(
    gStatusHideIdle.bots.map((b) => b.botName).sort(),
    ['ApiBot', 'PlannerBot']
  )

  // 2. Specified Bot multi-select + feature AND combo (ApiBot + PlannerBot, has_mr + has_qa => #101)
  //    Under v1.3.0 "Linked != Idle", PlannerBot handed off #101 to ApiBot so PlannerBot stays linked when cross lines are ON,
  //    and hides cleanly when cross lines are OFF.
  const gCombo = layoutUnifiedCanvas(snap24h, {
    expandedTaskIds: ['item:item-101'],
    filter: {
      botIds: ['bot-api', 'bot-planner'],
      features: ['has_mr', 'has_qa'],
      hideIdleBots: true
    }
  })
  assert.equal(gCombo.bots.length, 2)
  assert.equal(gCombo.bots[0].botName, 'ApiBot')
  assert.equal(gCombo.bots[1].botName, 'PlannerBot')
  assert.equal(gCombo.bots[1].isCollabLinked, true)
  assert.deepEqual(gCombo.tasks.map((t) => t.itemNumber), [101])
  assert.equal(gCombo.crossEdgeCount, 1, 'Filtered handoff arc PlannerBot -> ApiBot for #101 stays visible')

  const gComboNoCross = layoutUnifiedCanvas(snap24h, {
    expandedTaskIds: ['item:item-101'],
    showCrossBotLines: false,
    filter: {
      botIds: ['bot-api', 'bot-planner'],
      features: ['has_mr', 'has_qa'],
      hideIdleBots: true
    }
  })
  assert.equal(gComboNoCross.bots.length, 1)
  assert.equal(gComboNoCross.bots[0].botName, 'ApiBot')
  assert.equal(gComboNoCross.crossEdgeCount, 0)

  // 3. has_cross_bot feature filter
  const gCross = layoutUnifiedCanvas(snap24h, {
    filter: { features: ['has_cross_bot'], hideIdleBots: true }
  })
  assert.ok(gCross.tasks.some((t) => t.itemNumber === 101))
  assert.ok(gCross.tasks.some((t) => t.itemNumber === 103))
  assert.equal(gCross.tasks.some((t) => t.itemNumber === 107), false)

  // 4. Priority auto-expansion picker on filtered subset (needs_you > waiting > done)
  const gNoWorking = layoutUnifiedCanvas(snap24h, {
    filter: { statuses: ['waiting', 'done'], hideIdleBots: true }
  })
  assert.equal(pickPriorityTaskFromList(gNoWorking.tasks), 'item:item-103')

  // 5. Enhanced search: matches Q&A question prompt, Q&A owner reply, MR/PR link/label, and multi-token AND
  const gSearchQaQuestion = layoutUnifiedCanvas(snap24h, { searchQuery: '取模分片' })
  assert.deepEqual(gSearchQaQuestion.tasks.map((t) => t.itemNumber), [101])

  const gSearchQaAnswer = layoutUnifiedCanvas(snap24h, { searchQuery: '虚拟节点一致性哈希' })
  assert.deepEqual(gSearchQaAnswer.tasks.map((t) => t.itemNumber), [101])

  const gSearchMrUrl = layoutUnifiedCanvas(snap24h, { searchQuery: 'merge_requests/19' })
  assert.deepEqual(gSearchMrUrl.tasks.map((t) => t.itemNumber), [104])

  const gSearchMrLabel = layoutUnifiedCanvas(snap24h, { searchQuery: 'MR !42' })
  assert.deepEqual(gSearchMrLabel.tasks.map((t) => t.itemNumber), [101])

  const gSearchMultiToken = layoutUnifiedCanvas(snap24h, { searchQuery: 'ApiBot demo-sdk' })
  assert.deepEqual(gSearchMultiToken.tasks.map((t) => t.itemNumber), [104])

  // 6. Zero-match empty state (both contradictory filter combo and non-existent search)
  const gEmptyFilter = layoutUnifiedCanvas(snap24h, {
    filter: { statuses: ['waiting'], features: ['has_mr'] }
  })
  assert.equal(gEmptyFilter.bots.length, 0)
  assert.equal(gEmptyFilter.visibleTaskCount, 0)

  const gEmptySearch = layoutUnifiedCanvas(snap24h, {
    searchQuery: 'definitely-nonexistent-keyword-xyz'
  })
  assert.equal(gEmptySearch.bots.length, 0)
  assert.equal(gEmptySearch.visibleTaskCount, 0)
})
