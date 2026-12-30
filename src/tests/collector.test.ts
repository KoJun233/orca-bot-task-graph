import { DatabaseSync } from 'node:sqlite'
import { afterEach, assert, test } from 'orca/testing'
import {
  collectLocalBotData,
  extractItemQaPairs,
  parseTimestampMs,
  resolveDefaultDataDir,
  resolveDefaultPaths
} from '../collector.ts'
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

test('extractItemQaPairs pairs structured data.ask + exact data.answers, fallback window, and pending needs_you cleanly', async () => {
  env = createRichFixtureEnv()
  const base = env.nowMs - 60 * 60_000

  {
    const db = new DatabaseSync(env.paths.botItemsDb)
    const insEv = db.prepare(
      `INSERT INTO item_events (id, item_uid, kind, actor, data, created_at) VALUES (?, ?, ?, ?, ?, ?)`
    )

    // 1. Exact pairing: data.ask (multiple questions + context) matched by actor=owner & data.answers='e501'
    insEv.run(
      501,
      'item-101',
      'commented',
      '{"kind":"bot","botId":"bot-api"}',
      JSON.stringify({
        text: '请拍板缓存淘汰策略与重试退避上限',
        ask: {
          context: '阶段一调研已完成，发现两处需要决策的配置策略。',
          questions: [
            { prompt: '缓存淘汰优先采用 LRU 还是 LFU？', options: ['LRU（推荐）', 'LFU'] },
            { prompt: '上游超时重试上限设为 2 次还是 3 次？', options: ['2 次', '3 次'] }
          ]
        }
      }),
      base
    )
    insEv.run(
      502,
      'item-101',
      'status',
      '{"kind":"bot","botId":"bot-api"}',
      '{"from":"working","to":"needs_you"}',
      base
    )
    insEv.run(
      503,
      'item-101',
      'commented',
      '{"kind":"owner"}',
      JSON.stringify({ text: '采用 LRU + 重试上限 2 次，直接推进阶段二实现。', answers: 'e501' }),
      base + 185_000
    )
    insEv.run(
      504,
      'item-101',
      'status',
      '{"kind":"owner"}',
      '{"from":"needs_you","to":"working","cause":"answer"}',
      base + 185_000
    )

    // 2. Fallback pairing: no data.answers field (plain owner comment right before needs_you -> working cause: answer)
    insEv.run(
      510,
      'item-101',
      'commented',
      '{"kind":"bot","botId":"bot-api"}',
      JSON.stringify({
        text: '是否需要同步补充压测基准脚本？',
        asks: [{ prompt: '是否同步补充压测基准脚本？' }]
      }),
      base + 600_000
    )
    insEv.run(
      511,
      'item-101',
      'status',
      '{"kind":"bot","botId":"bot-api"}',
      '{"from":"working","to":"needs_you"}',
      base + 600_000
    )
    insEv.run(
      512,
      'item-101',
      'commented',
      '{"kind":"owner"}',
      JSON.stringify({ text: '先只补核心单测，压测另起任务单。', plain: true }),
      base + 720_000
    )
    insEv.run(
      513,
      'item-101',
      'status',
      '{"kind":"owner"}',
      '{"from":"needs_you","to":"working","cause":"answer"}',
      base + 720_000
    )

    // 3. Exact numeric string answers ('520') + missing prompts falling back to text first sentence
    insEv.run(
      520,
      'item-104',
      'commented',
      '{"kind":"bot","botId":"bot-api"}',
      JSON.stringify({
        text: '确认清理策略仅清理超过 24 小时的临时目录？\n补充说明：避免误删正在运行的并行测试目录。',
        ask: { context: '临时目录清理范围确认' }
      }),
      base - 400_000
    )
    insEv.run(
      521,
      'item-104',
      'commented',
      '{"kind":"owner"}',
      JSON.stringify({ text: '确认，保留 24h 保护窗口。', answers: '520' }),
      base - 340_000
    )

    // 4. Stale unanswered ask on a done item (item-104) MUST NOT produce a false pending pair
    insEv.run(
      525,
      'item-104',
      'commented',
      '{"kind":"bot","botId":"bot-api"}',
      JSON.stringify({
        text: '历史未在评论区回复的问题',
        ask: { questions: [{ prompt: '是否顺带清理旧日志？' }] }
      }),
      base - 200_000
    )

    db.close()
  }

  const viaNative = await collectLocalBotData({
    paths: env.paths,
    sqliteOptions: { forceCliFallback: false }
  })
  const viaCli = await collectLocalBotData({
    paths: env.paths,
    sqliteOptions: { forceCliFallback: true }
  })

  for (const data of [viaNative, viaCli]) {
    const qa101 = data.itemQaPairs.filter((q) => q.itemUid === 'item-101')
    assert.equal(qa101.length, 2)

    assert.equal(qa101[0].askEventId, 'e501')
    assert.equal(qa101[0].status, 'answered')
    assert.deepEqual(qa101[0].prompts, [
      '缓存淘汰优先采用 LRU 还是 LFU？',
      '上游超时重试上限设为 2 次还是 3 次？'
    ])
    assert.equal(qa101[0].context, '阶段一调研已完成，发现两处需要决策的配置策略。')
    assert.equal(qa101[0].answerEventId, 'e503')
    assert.equal(qa101[0].answerText, '采用 LRU + 重试上限 2 次，直接推进阶段二实现。')
    assert.equal(qa101[0].responseDurationMs, 185_000)

    assert.equal(qa101[1].askEventId, 'e510')
    assert.equal(qa101[1].status, 'answered')
    assert.deepEqual(qa101[1].prompts, ['是否同步补充压测基准脚本？'])
    assert.equal(qa101[1].answerEventId, 'e512')
    assert.equal(qa101[1].answerText, '先只补核心单测，压测另起任务单。')
    assert.equal(qa101[1].responseDurationMs, 120_000)

    // Item 104: numeric-only answers='520' matched, text first sentence extracted, stale unanswered ask ignored
    const qa104 = data.itemQaPairs.filter((q) => q.itemUid === 'item-104')
    assert.equal(qa104.length, 1)
    assert.equal(qa104[0].askEventId, 'e520')
    assert.equal(qa104[0].prompts[0], '确认清理策略仅清理超过 24 小时的临时目录？')
    assert.equal(qa104[0].answerText, '确认，保留 24h 保护窗口。')
    assert.equal(qa104[0].responseDurationMs, 60_000)

    // Item 102 (currently needs_you with plain text bot comment): extracted as pending Q&A
    const qa102 = data.itemQaPairs.filter((q) => q.itemUid === 'item-102')
    assert.equal(qa102.length, 1)
    assert.equal(qa102[0].status, 'pending')
    assert.ok(qa102[0].prompts[0].includes('4 个新增配置字段'))
    assert.equal(qa102[0].answerText, undefined)
  }

  // Direct unit check: explicit questionEvent prevents false fallback matching on active pending question
  const direct = extractItemQaPairs(
    [{ uid: 'item-p', status: 'needs_you', questionEvent: 20 }],
    [
      {
        id: 20,
        itemUid: 'item-p',
        kind: 'commented',
        actor: '{"kind":"bot"}',
        data: JSON.stringify({
          text: '请确认发布窗口',
          ask: { context: '等待发布窗口确认', questions: [{ prompt: '今晚还是明早灰度发布？' }] }
        }),
        createdAt: 1000
      },
      {
        id: 21,
        itemUid: 'item-p',
        kind: 'status',
        actor: '{"kind":"bot"}',
        data: '{"from":"working","to":"needs_you"}',
        createdAt: 1000
      }
    ]
  )
  assert.equal(direct.length, 1)
  assert.equal(direct[0].status, 'pending')
  assert.equal(direct[0].askEventId, 'e20')
  assert.equal(direct[0].prompts[0], '今晚还是明早灰度发布？')
})

test('resolveDefaultDataDir & resolveDefaultPaths support macOS, Windows, Linux standard paths and preserve env override precedence', () => {
  // 1. macOS (darwin)
  assert.equal(
    resolveDefaultDataDir({ platform: 'darwin', homeDir: '/Users/alice', env: {} }),
    '/Users/alice/Library/Application Support/orca'
  )
  const macPaths = resolveDefaultPaths(undefined, {
    platform: 'darwin',
    homeDir: '/Users/alice',
    env: {}
  })
  assert.equal(macPaths.botsDir, '/Users/alice/.orca/bots')
  assert.equal(macPaths.botItemsDb, '/Users/alice/Library/Application Support/orca/bot-items.sqlite')

  // 2. Windows (win32) with APPDATA and fallback without APPDATA
  assert.equal(
    resolveDefaultDataDir({
      platform: 'win32',
      homeDir: 'C:\\Users\\alice',
      env: { APPDATA: 'C:\\Users\\alice\\AppData\\Roaming' }
    }),
    'C:\\Users\\alice\\AppData\\Roaming\\orca'
  )
  assert.equal(
    resolveDefaultDataDir({
      platform: 'win32',
      homeDir: 'C:\\Users\\alice',
      env: {}
    }),
    'C:\\Users\\alice\\AppData\\Roaming\\orca'
  )
  const winPaths = resolveDefaultPaths(undefined, {
    platform: 'win32',
    homeDir: 'C:\\Users\\alice',
    env: { APPDATA: 'D:\\Roaming' }
  })
  assert.equal(winPaths.botsDir, 'C:\\Users\\alice\\.orca\\bots')
  assert.equal(winPaths.orchestrationDb, 'D:\\Roaming\\orca\\orchestration.db')

  // 3. Linux with XDG_CONFIG_HOME and fallback ~/.config/orca
  assert.equal(
    resolveDefaultDataDir({
      platform: 'linux',
      homeDir: '/home/alice',
      env: { XDG_CONFIG_HOME: '/home/alice/.xdg' }
    }),
    '/home/alice/.xdg/orca'
  )
  assert.equal(
    resolveDefaultDataDir({
      platform: 'linux',
      homeDir: '/home/alice',
      env: {}
    }),
    '/home/alice/.config/orca'
  )
  const linuxPaths = resolveDefaultPaths(undefined, {
    platform: 'linux',
    homeDir: '/home/alice',
    env: {}
  })
  assert.equal(linuxPaths.botsDir, '/home/alice/.orca/bots')
  assert.equal(linuxPaths.agentSessionsDb, '/home/alice/.config/orca/agent-session-domain.db')

  // 4. ORCA_BOT_GRAPH_* env overrides take highest precedence across all platforms
  for (const plat of ['darwin', 'win32', 'linux'] as const) {
    const overridden = resolveDefaultPaths(undefined, {
      platform: plat,
      homeDir: plat === 'win32' ? 'C:\\Users\\alice' : '/home/alice',
      env: {
        ORCA_BOT_GRAPH_DATA_DIR: '/custom/orca-data',
        ORCA_BOT_GRAPH_BOTS_DIR: '/custom/orca-bots',
        APPDATA: 'C:\\ShouldNotWin',
        XDG_CONFIG_HOME: '/should/not/win'
      }
    })
    assert.equal(overridden.botsDir, '/custom/orca-bots')
    assert.ok(overridden.botItemsDb.includes('custom') && overridden.botItemsDb.endsWith('bot-items.sqlite'))
  }
})
