import { afterEach, assert, test } from 'orca/testing'
import { collectLocalBotData, parseTimestampMs } from '../collector.ts'
import { createRichFixtureEnv, type TestFixtureEnv } from './fixtures.ts'

let env: TestFixtureEnv | undefined

afterEach(() => {
  env?.cleanup()
  env = undefined
})

test('collectLocalBotData reads all 5 sources via node:sqlite and sqlite3 CLI fallback identically', async () => {
  env = createRichFixtureEnv()

  const viaNative = await collectLocalBotData({
    paths: env.paths,
    sqliteOptions: { forceCliFallback: false }
  })
  const viaCli = await collectLocalBotData({
    paths: env.paths,
    sqliteOptions: { forceCliFallback: true }
  })

  for (const data of [viaNative, viaCli]) {
    assert.equal(data.sourceStatus.botsOk, true)
    assert.equal(data.sourceStatus.itemsOk, true)
    assert.equal(data.sourceStatus.orchestrationOk, true)
    assert.equal(data.sourceStatus.botWorkOk, true)
    assert.equal(data.sourceStatus.sessionsOk, true)
    assert.deepEqual(data.sourceStatus.warnings, [])

    assert.equal(data.bots.length, 4)
    assert.equal(data.items.length, 6)
    assert.equal(data.dispatches.length, 4)
    assert.equal(data.subagents.length, 1)
    assert.equal(data.subagents[0].label, 'Architecture Reviewer')
    assert.equal(data.subagents[0].tokens, 185000)

    // Verify run:<id> target resolution mapped msg-q1 -> sess-ops-1 -> bot-ops
    const q1 = data.crossMessages.find((m) => m.id === 'msg-q1')
    assert.ok(q1)
    assert.equal(q1.toSessionId, 'sess-ops-1')
    assert.equal(data.sessionToBotId['sess-ops-1'], 'bot-ops')

    // Verify Bot home workspaceId fallback from agent_session_records
    const apiBot = data.bots.find((b) => b.id === 'bot-api')
    assert.equal(apiBot?.workspaceId, 'folder:ws-api')
  }

  assert.equal(viaNative.items.length, viaCli.items.length)
  assert.equal(viaNative.dispatches.length, viaCli.dispatches.length)
  assert.equal(viaNative.subagents.length, viaCli.subagents.length)
})

test('collectLocalBotData degrades gracefully when SQLite files do not exist', async () => {
  const data = await collectLocalBotData({
    paths: {
      botsDir: '/nonexistent/bots-dir',
      botItemsDb: '/nonexistent/bot-items.sqlite',
      orchestrationDb: '/nonexistent/orchestration.db',
      botWorkDb: '/nonexistent/bot-work.sqlite',
      agentSessionsDb: '/nonexistent/agent-session-domain.db'
    }
  })

  assert.equal(data.sourceStatus.botsOk, false)
  assert.equal(data.sourceStatus.itemsOk, false)
  assert.equal(data.bots.length, 0)
  assert.equal(data.items.length, 0)
  assert.ok(data.sourceStatus.warnings.length > 0)
})

test('parseTimestampMs normalizes epoch seconds, epoch ms, SQLite UTC datetime and ISO strings', () => {
  const expected = Date.UTC(2026, 11, 25, 7, 25, 28)
  assert.equal(parseTimestampMs(expected), expected)
  assert.equal(parseTimestampMs(Math.floor(expected / 1000)), expected)
  assert.equal(parseTimestampMs('2026-12-25 07:25:28'), expected)
  assert.equal(parseTimestampMs('2026-12-25T07:25:28.000Z'), expected)
  assert.equal(parseTimestampMs(''), undefined)
  assert.equal(parseTimestampMs(null), undefined)
})
