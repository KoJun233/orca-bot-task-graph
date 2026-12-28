import { afterEach, assert, test } from 'orca/testing'
import { collectLocalBotData } from '../collector.ts'
import { buildGraphSnapshot } from '../graph-builder.ts'
import type { GraphNode } from '../protocol.ts'
import { createRichFixtureEnv, type TestFixtureEnv } from './fixtures.ts'

let env: TestFixtureEnv | undefined

afterEach(() => {
  env?.cleanup()
  env = undefined
})

function assertNoNodeOverlaps(nodes: readonly GraphNode[]): void {
  for (let i = 0; i < nodes.length; i += 1) {
    for (let j = i + 1; j < nodes.length; j += 1) {
      const a = nodes[i]
      const b = nodes[j]
      const overlapX = a.x < b.x + b.width && a.x + a.width > b.x
      const overlapY = a.y < b.y + b.height && a.y + a.height > b.y
      assert.equal(
        overlapX && overlapY,
        false,
        `Nodes overlap: ${a.id} (${a.x},${a.y},${a.width}x${a.height}) vs ${b.id} (${b.x},${b.y},${b.width}x${b.height})`
      )
    }
  }
}

test('buildGraphSnapshot filters accurately across all 4 time ranges', async () => {
  env = createRichFixtureEnv()
  const data = await collectLocalBotData({ paths: env.paths })

  const active = buildGraphSnapshot(data, { range: 'active', nowMs: env.nowMs })
  const active24h = buildGraphSnapshot(data, { range: 'active_24h', nowMs: env.nowMs })
  const sevenDay = buildGraphSnapshot(data, { range: '7d', nowMs: env.nowMs })
  const all = buildGraphSnapshot(data, { range: 'all', nowMs: env.nowMs })

  const itemNumbers = (snap: ReturnType<typeof buildGraphSnapshot>) =>
    snap.nodes
      .filter((n) => n.kind === 'item' && n.itemNumber !== undefined)
      .map((n) => n.itemNumber)
      .sort((a, b) => (a ?? 0) - (b ?? 0))

  // active: 101 (working), 102 (needs_you), 103 (waiting)
  assert.deepEqual(itemNumbers(active), [101, 102, 103])
  // active_24h: adds 104 (done 5h ago)
  assert.deepEqual(itemNumbers(active24h), [101, 102, 103, 104])
  // 7d: adds 105 (done 4d ago)
  assert.deepEqual(itemNumbers(sevenDay), [101, 102, 103, 104, 105])
  // all: adds 106 (done 18d ago)
  assert.deepEqual(itemNumbers(all), [101, 102, 103, 104, 105, 106])

  // Global metrics stay consistent regardless of active view filter
  assert.equal(active.metrics.working, 1)
  assert.equal(active.metrics.needsYou, 1)
  assert.equal(active.metrics.waiting, 1)
  assert.equal(active.metrics.done24h, 1)
})

test('milestone compaction, current-step highlight, wake children, and zero-overlap DAG layout', async () => {
  env = createRichFixtureEnv()
  const data = await collectLocalBotData({ paths: env.paths })
  const snap = buildGraphSnapshot(data, { range: 'active_24h', nowMs: env.nowMs })

  // 1. Noisy 24 comments on item-101 must be compacted (not 24 milestone nodes!)
  const item101Nodes = snap.nodes.filter((n) => n.itemUid === 'item-101')
  assert.ok(item101Nodes.length <= 10, `Expected compacted nodes for item-101, got ${item101Nodes.length}`)

  // Item 101 node preserves timeline entries and MR link
  const item101 = snap.nodes.find((n) => n.id === 'item:item-101')
  assert.ok(item101)
  assert.ok(item101.timeline.length >= 10)
  assert.equal(item101.links.length, 1)
  assert.ok(item101.links[0].label.includes('MR !42'))

  // 2. Current-step highlight on working follow-up worker (ctx-w2), needs_you milestone (item-102), waiting milestone (item-103)
  const w2 = snap.nodes.find((n) => n.id === 'worker:ctx-w2')
  assert.ok(w2)
  assert.equal(w2.status, 'working')
  assert.equal(w2.isCurrent, true)
  assert.equal(w2.terminalId, 'term-w2')

  const ny102 = snap.nodes.find((n) => n.id === 'ms:item-102:needs_you')
  assert.ok(ny102)
  assert.equal(ny102.status, 'needs_you')
  assert.equal(ny102.isCurrent, true)

  const wait103 = snap.nodes.find((n) => n.id === 'ms:item-103:waiting')
  assert.ok(wait103)
  assert.equal(wait103.status, 'waiting')
  assert.equal(wait103.isCurrent, true)

  // 3. Verify wake child edge types: follow_up, sub_worker, retry, subagent, cross_bot_handoff, cross_bot_question
  const edgeKinds = new Set(snap.edges.map((e) => e.kind))
  assert.ok(edgeKinds.has('follow_up'), 'missing follow_up edge')
  assert.ok(edgeKinds.has('sub_worker'), 'missing sub_worker edge')
  assert.ok(edgeKinds.has('retry'), 'missing retry edge')
  assert.ok(edgeKinds.has('subagent'), 'missing subagent edge')
  assert.ok(edgeKinds.has('cross_bot_handoff'), 'missing cross_bot_handoff edge')
  assert.ok(edgeKinds.has('cross_bot_question'), 'missing cross_bot_question edge')

  // Verify zero dangling edges
  const nodeIds = new Set(snap.nodes.map((n) => n.id))
  for (const e of snap.edges) {
    assert.ok(nodeIds.has(e.from), `Dangling edge.from: ${e.from}`)
    assert.ok(nodeIds.has(e.to), `Dangling edge.to: ${e.to}`)
  }

  // 4. Verify strict zero-overlap AABB layout across all nodes
  assertNoNodeOverlaps(snap.nodes)
  assert.ok(snap.bounds.width >= 960)
  assert.ok(snap.bounds.height >= 540)
  assert.ok(snap.bandHeaders.length >= 4)
})
