import { afterEach, assert, test } from 'orca/testing'
import { DatabaseSync } from 'node:sqlite'
import { collectLocalBotData } from '../collector.ts'
import { buildGraphSnapshot } from '../graph-builder.ts'
import { L2_TRUNK_OFFSET_X } from '../layout.ts'
import type { GraphEdge, GraphNode, TaskGraph } from '../protocol.ts'
import { createRichFixtureEnv, type TestFixtureEnv } from './fixtures.ts'

let env: TestFixtureEnv | undefined

afterEach(() => {
  env?.cleanup()
  env = undefined
})

function assertNoNodeOverlaps(nodes: readonly GraphNode[], label = ''): void {
  for (let i = 0; i < nodes.length; i += 1) {
    for (let j = i + 1; j < nodes.length; j += 1) {
      const a = nodes[i]
      const b = nodes[j]
      const overlapX = a.x < b.x + b.width && a.x + a.width > b.x
      const overlapY = a.y < b.y + b.height && a.y + a.height > b.y
      assert.equal(
        overlapX && overlapY,
        false,
        `[${label}] Nodes overlap: ${a.id} (${a.x},${a.y},${a.width}x${a.height}) vs ${b.id} (${b.x},${b.y},${b.width}x${b.height})`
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

    // Every wake child must branch strictly BELOW its parent and indented to the right of trunk!
    assert.ok(
      child.y >= parent.y + parent.height,
      `[${tg.taskId}] Wake child ${child.id} (y=${child.y}) should be strictly below parent ${parent.id} (bottom=${parent.y + parent.height})`
    )
    const trunkX = parent.x + L2_TRUNK_OFFSET_X
    assert.ok(
      child.x > trunkX + 30,
      `[${tg.taskId}] Wake child ${child.id} (x=${child.x}) should indent cleanly right of trunk (${trunkX})`
    )

    // Verify vertical trunk segment [parent.bottom .. child.midY] at x=trunkX NEVER pierces any other card!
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

test('buildGraphSnapshot filters accurately across all 4 time ranges and preserves global metrics', async () => {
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

  // Global metrics stay consistent regardless of active time-range filter
  assert.equal(active.metrics.working, 1)
  assert.equal(active.metrics.needsYou, 1)
  assert.equal(active.metrics.waiting, 1)
  assert.equal(active.metrics.done24h, 1)
  assert.equal(active.metrics.visibleTasks, 3)
  assert.equal(active24h.metrics.visibleTasks, 4)
  assert.equal(all.metrics.visibleTasks, 6)
})

test('L1 overview aggregates active bots, folds idle bots, and builds cross-bot collaboration topology', async () => {
  env = createRichFixtureEnv()
  const data = await collectLocalBotData({ paths: env.paths })
  const snap = buildGraphSnapshot(data, { range: 'active_24h', nowMs: env.nowMs })

  // Active bots (have visible items in active_24h): PlannerBot (#102 needs_you), ApiBot (#101 working, #104 done), DocsBot (#103 waiting)
  const activeBots = snap.bots.filter((b) => b.totalVisibleItems > 0)
  const idleBots = snap.bots.filter((b) => b.totalVisibleItems === 0)

  assert.equal(activeBots.length, 3)
  assert.equal(idleBots.length, 1)
  assert.equal(idleBots[0].name, 'OpsBot')
  assert.equal(snap.metrics.visibleActiveBots, 3)

  // Bots with needs_you / working float to the top ahead of waiting-only bots
  assert.ok(
    activeBots[0].name === 'PlannerBot' || activeBots[0].name === 'ApiBot',
    `Expected needs_you/working bot first, got ${activeBots[0].name}`
  )
  assert.equal(activeBots[2].name, 'DocsBot')

  // L1 task briefs carry step labels, dispatch counts, subagent counts, cross-bot tags & worker searchText
  const apiBot = activeBots.find((b) => b.name === 'ApiBot')!
  assert.equal(apiBot.visibleDoneCount, 1)
  const brief101 = apiBot.items.find((t) => t.number === 101)!
  assert.equal(brief101.dispatchCount, 4)
  assert.equal(brief101.subagentCount, 1)
  assert.equal(brief101.crossBotCount, 1)
  assert.ok(brief101.crossBotKinds.includes('handoff'))
  assert.equal(brief101.hasMrLink, true)
  assert.ok(brief101.currentStepLabel?.includes('阶段二'))
  assert.ok(brief101.searchText?.includes('阶段一'))

  // L1 Bot Collaboration Strip has PlannerBot -> ApiBot (handoff) and DocsBot -> OpsBot (question)
  assert.equal(snap.collaborations.length, 2)
  const handoff = snap.collaborations.find((c) => c.kind === 'handoff')
  const question = snap.collaborations.find((c) => c.kind === 'question')
  assert.ok(handoff)
  assert.equal(handoff.fromBotName, 'PlannerBot')
  assert.equal(handoff.toBotName, 'ApiBot')
  assert.equal(handoff.count, 1)
  assert.ok(handoff.relatedTaskIds.includes('item:item-101'))
  assert.ok(handoff.relatedTaskIds.includes('item:item-102'))

  assert.ok(question)
  assert.equal(question.fromBotName, 'DocsBot')
  assert.equal(question.toBotName, 'OpsBot')
  assert.equal(question.count, 1)
  assert.ok(question.relatedTaskIds.includes('item:item-103'))
})

test('L2 task graphs denoise low-value shells, preserve lifecycle + timeline, keep active blockers, and lay out wake branches cleanly', async () => {
  env = createRichFixtureEnv()
  // Add a historical resolved needs_you event on item-101 to verify resolved blockers do NOT clutter canvas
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

  // Every TaskGraph must have zero dangling edges, zero overlaps, zero trunk crossings, and ZERO shell nodes!
  for (const tg of Object.values(snap.taskGraphs)) {
    const nodeIds = new Set(tg.nodes.map((n) => n.id))
    for (const e of tg.edges) {
      assert.ok(nodeIds.has(e.from), `[${tg.taskId}] Dangling edge.from: ${e.from}`)
      assert.ok(nodeIds.has(e.to), `[${tg.taskId}] Dangling edge.to: ${e.to}`)
    }

    // Forbidden low-value shell nodes must NEVER appear on L2 canvas
    for (const n of tg.nodes) {
      assert.notEqual(n.milestoneKind, 'created', `[${tg.taskId}] 'created' shell must not be on L2 canvas`)
      assert.notEqual(n.milestoneKind, 'done', `[${tg.taskId}] 'done' shell must not be on L2 canvas`)
      assert.notEqual(n.milestoneKind, 'canceled', `[${tg.taskId}] 'canceled' shell must not be on L2 canvas`)
    }

    assertNoNodeOverlaps(tg.nodes, tg.taskId)
    assertCleanDownwardBranches(tg)
    assert.ok(tg.lifecycle.length >= 2, `[${tg.taskId}] must include top lifecycle stages`)
  }

  // 1. Item 101 (working, rich worker chain + subagent + MR + resolved historical needs_you)
  const tg101 = snap.taskGraphs['item:item-101']
  assert.ok(tg101)
  // Historical needs_you is NOT on canvas, but IS preserved in lifecycle strip and root timeline!
  assert.equal(tg101.nodes.some((n) => n.milestoneKind === 'needs_you'), false)
  assert.ok(tg101.lifecycle.some((s) => s.label.includes('历史拍板')))
  const root101 = tg101.nodes.find((n) => n.id === 'item:item-101')!
  assert.ok(root101.timeline.length >= 10)
  assert.ok(root101.crossLinks?.some((cl) => cl.direction === 'incoming' && cl.peerBotName === 'PlannerBot'))

  // Active running worker ctx-w2 highlighted as isCurrent
  const w2 = tg101.nodes.find((n) => n.id === 'worker:ctx-w2')!
  assert.equal(w2.status, 'working')
  assert.equal(w2.isCurrent, true)
  assert.equal(w2.terminalId, 'term-w2')

  // MR !42 node present on spine, plus wake edge kinds: follow_up, sub_worker, retry, subagent
  assert.ok(tg101.nodes.some((n) => n.milestoneKind === 'link' && n.title.includes('MR !42')))
  const edgeKinds101 = new Set(tg101.edges.map((e) => e.kind))
  assert.ok(edgeKinds101.has('flow'))
  assert.ok(edgeKinds101.has('follow_up'))
  assert.ok(edgeKinds101.has('sub_worker'))
  assert.ok(edgeKinds101.has('retry'))
  assert.ok(edgeKinds101.has('subagent'))

  // 2. Item 102 (currently needs_you -> keeps active blocker card + outgoing cross_bot handoff branch!)
  const tg102 = snap.taskGraphs['item:item-102']
  assert.ok(tg102)
  const blocker102 = tg102.nodes.find((n) => n.milestoneKind === 'needs_you')
  assert.ok(blocker102, 'Active needs_you task must render current blocker node')
  assert.equal(blocker102.isCurrent, true)
  const crossHandoff102 = tg102.nodes.find((n) => n.kind === 'cross_bot' && n.crossKind === 'handoff')
  assert.ok(crossHandoff102, 'Outgoing handoff from PlannerBot should branch below #102')
  assert.equal(crossHandoff102.targetBotName, 'ApiBot')
  assert.equal(crossHandoff102.targetTaskId, 'item:item-101')

  // 3. Item 103 (currently waiting -> keeps active waiting blocker card + outgoing cross_bot question to OpsBot!)
  const tg103 = snap.taskGraphs['item:item-103']
  assert.ok(tg103)
  const blocker103 = tg103.nodes.find((n) => n.milestoneKind === 'waiting')
  assert.ok(blocker103, 'Active waiting task must render current waiting node')
  assert.equal(blocker103.isCurrent, true)
  const crossQ103 = tg103.nodes.find((n) => n.kind === 'cross_bot' && n.crossKind === 'question')
  assert.ok(crossQ103, 'Outgoing question to OpsBot should branch below #103')
  assert.equal(crossQ103.targetBotName, 'OpsBot')

  // 4. Item 105 (lightweight done item with 0 workers, 0 MR, 0 children -> boundary fallback summary card!)
  const tg105 = snap.taskGraphs['item:item-105']
  assert.ok(tg105)
  assert.equal(tg105.nodes.length, 2)
  assert.equal(tg105.nodes[0].kind, 'item')
  assert.equal(tg105.nodes[1].milestoneKind, 'summary')
  assert.equal(tg105.edges.length, 1)
  assert.equal(tg105.edges[0].kind, 'flow')
})
