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

  // 3. Item 102 upgrades active needs_you blocker to pending Q&A node + keeps outgoing 派发 branch
  const tg102 = snap.taskGraphs['item:item-102']
  assert.ok(tg102)
  const pending102 = tg102.nodes.find((n) => n.milestoneKind === 'needs_you' && n.isCurrent)
  assert.ok(pending102)
  assert.equal(pending102.kind, 'qa')
  assert.equal(pending102.qaStatus, 'pending')
  assert.ok(pending102.qaQuestionPreview?.includes('4 个新增配置字段'))
  assert.equal(pending102.qaAnswerPreview, '等待你的决策回复...')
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
    width: kind === 'qa' ? 264 : L2_NODE_WIDTH,
    height: kind === 'qa' ? 104 : L2_NODE_HEIGHT
  })

  // 1. 5-column horizontal spine: Item -> W1 -> QA1 —追派→ W2 -> MR (plus Subagent below W1)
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
  assertNoBoxOverlaps(nodesA, '5-col-horizontal-qa-chain')

  // All 5 spine nodes sit on the exact same horizontal centerline (no staircase!)
  const spineA = nodesA.slice(0, 5)
  const centerY0 = spineA[0].y + spineA[0].height / 2
  for (let i = 1; i < spineA.length; i += 1) {
    assert.ok(
      Math.abs(spineA[i].y + spineA[i].height / 2 - centerY0) <= 2,
      `Spine node ${spineA[i].id} should share horizontal centerline with root`
    )
    assert.ok(spineA[i].x > spineA[i - 1].x + spineA[i - 1].width)
  }
  // Subagent branches strictly below W1
  assert.ok(nodesA[5].y >= nodesA[1].y + nodesA[1].height)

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
