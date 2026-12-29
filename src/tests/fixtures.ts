import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { CollectorPaths } from '../collector.ts'

export interface TestFixtureEnv {
  rootDir: string
  paths: CollectorPaths
  nowMs: number
  cleanup(): void
}

export function createRichFixtureEnv(): TestFixtureEnv {
  const rootDir = mkdtempSync(join(tmpdir(), 'orca-bot-graph-test-'))
  const botsDir = join(rootDir, 'bots')
  const dataDir = join(rootDir, 'data')
  mkdirSync(botsDir, { recursive: true })
  mkdirSync(dataDir, { recursive: true })

  const nowMs = Date.UTC(2026, 11, 25, 8, 0, 0) // 2026-12-25T08:00:00Z
  const HOUR = 3_600_000
  const DAY = 24 * HOUR

  // 1. Write 4 bots
  const botDefs = [
    { dir: 'bot-planner', id: 'bot-planner', name: 'PlannerBot', agent: 'antigravity', avatar: 'mascot:A1' },
    { dir: 'bot-api', id: 'bot-api', name: 'ApiBot', agent: 'antigravity', avatar: 'mascot:F1' },
    { dir: 'bot-ops', id: 'bot-ops', name: 'OpsBot', agent: 'antigravity', avatar: 'mascot:I1' },
    { dir: 'bot-docs', id: 'bot-docs', name: 'DocsBot', agent: 'claude', avatar: 'mascot:M1' }
  ]
  for (const b of botDefs) {
    const dir = join(botsDir, b.dir)
    mkdirSync(dir, { recursive: true })
    writeFileSync(
      join(dir, 'bot.json'),
      JSON.stringify({ id: b.id, name: b.name, agent: b.agent, avatar: b.avatar, members: [] }, null, 2),
      'utf8'
    )
  }

  // 2. bot-items.sqlite
  const botItemsDb = join(dataDir, 'bot-items.sqlite')
  {
    const db = new DatabaseSync(botItemsDb)
    db.exec(`
      CREATE TABLE items (
        uid TEXT PRIMARY KEY,
        number INTEGER NOT NULL UNIQUE,
        owner_bot_id TEXT NOT NULL,
        chat_id TEXT NOT NULL,
        source TEXT NOT NULL,
        title TEXT NOT NULL,
        description TEXT,
        done_means TEXT,
        status TEXT NOT NULL,
        question_event INTEGER,
        close_note TEXT,
        version INTEGER NOT NULL DEFAULT 1,
        last_event_id INTEGER NOT NULL DEFAULT 1,
        last_activity_at INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        closed_at INTEGER,
        wait_event INTEGER
      );
      CREATE TABLE item_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        item_uid TEXT NOT NULL,
        kind TEXT NOT NULL,
        actor TEXT NOT NULL,
        data TEXT NOT NULL,
        action INTEGER NOT NULL DEFAULT 1,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE item_links (
        item_uid TEXT NOT NULL,
        kind TEXT NOT NULL,
        ref TEXT NOT NULL,
        added_event INTEGER NOT NULL
      );
      CREATE TABLE item_waiting_asks (
        item_uid TEXT PRIMARY KEY,
        ask INTEGER NOT NULL,
        at INTEGER NOT NULL,
        rules TEXT NOT NULL DEFAULT ''
      );
    `)

    // Item 101: working (with follow-up, sub-worker, subagent, MR link, and 24 noisy comments)
    db.prepare(
      `INSERT INTO items (uid, number, owner_bot_id, chat_id, source, title, description, done_means, status, last_activity_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'chat', ?, ?, ?, 'working', ?, ?, ?)`
    ).run(
      'item-101',
      101,
      'bot-api',
      'sess-api-1',
      '实现 GraphQL 缓存网关并支持路由转发',
      '将核心查询服务接入本地缓存网关',
      '8 个示例端点全部通过集成测试与自动化验收',
      nowMs - 5 * 60_000,
      nowMs - 3 * HOUR,
      nowMs - 5 * 60_000
    )

    // Item 102: needs_you (waiting on owner decision)
    db.prepare(
      `INSERT INTO items (uid, number, owner_bot_id, chat_id, source, title, description, done_means, status, last_activity_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'chat', ?, ?, ?, 'needs_you', ?, ?, ?)`
    ).run(
      'item-102',
      102,
      'bot-planner',
      'sess-planner-1',
      '评审配置 Schema 字段变更兼容方案',
      '配置模板新增 4 个可选扩展字段',
      'Owner 拍板向后兼容策略后派发实现',
      nowMs - 20 * 60_000,
      nowMs - 2 * HOUR,
      nowMs - 20 * 60_000
    )

    // Item 103: waiting (waiting on OpsBot)
    db.prepare(
      `INSERT INTO items (uid, number, owner_bot_id, chat_id, source, title, status, last_activity_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'chat', ?, 'waiting', ?, ?, ?)`
    ).run(
      'item-103',
      103,
      'bot-docs',
      'sess-docs-1',
      '排查文档索引同步超时告警',
      nowMs - 15 * 60_000,
      nowMs - 90 * 60_000,
      nowMs - 15 * 60_000
    )

    // Item 104: done within 24h (5h ago)
    db.prepare(
      `INSERT INTO items (uid, number, owner_bot_id, chat_id, source, title, status, close_note, last_activity_at, created_at, updated_at, closed_at)
       VALUES (?, ?, ?, ?, 'chat', ?, 'done', 'MR 已合入', ?, ?, ?, ?)`
    ).run(
      'item-104',
      104,
      'bot-api',
      'sess-api-1',
      '修复测试脚手架临时目录清理逻辑',
      nowMs - 5 * HOUR,
      nowMs - 6 * HOUR,
      nowMs - 5 * HOUR,
      nowMs - 5 * HOUR
    )

    // Item 105: done 4 days ago (should appear in 7d & all, NOT active or active_24h)
    db.prepare(
      `INSERT INTO items (uid, number, owner_bot_id, chat_id, source, title, status, last_activity_at, created_at, updated_at, closed_at)
       VALUES (?, ?, ?, ?, 'chat', ?, 'done', ?, ?, ?, ?)`
    ).run(
      'item-105',
      105,
      'bot-planner',
      'sess-planner-1',
      '每周构建缓存健康巡检',
      nowMs - 4 * DAY,
      nowMs - 4 * DAY - HOUR,
      nowMs - 4 * DAY,
      nowMs - 4 * DAY
    )

    // Item 106: done 18 days ago (should appear ONLY in all)
    db.prepare(
      `INSERT INTO items (uid, number, owner_bot_id, chat_id, source, title, status, last_activity_at, created_at, updated_at, closed_at)
       VALUES (?, ?, ?, ?, 'chat', ?, 'done', ?, ?, ?, ?)`
    ).run(
      'item-106',
      106,
      'bot-ops',
      'sess-ops-1',
      '历史指标快照归档策略梳理',
      nowMs - 18 * DAY,
      nowMs - 18 * DAY - HOUR,
      nowMs - 18 * DAY,
      nowMs - 18 * DAY
    )

    // Populate item_events including 24 noisy comments on item-101
    const insEv = db.prepare(
      `INSERT INTO item_events (item_uid, kind, actor, data, created_at) VALUES (?, ?, ?, ?, ?)`
    )
    insEv.run('item-101', 'made', '{"kind":"bot","botId":"bot-api"}', '{"title":"实现 GraphQL 缓存网关"}', nowMs - 3 * HOUR)
    for (let i = 1; i <= 24; i++) {
      insEv.run(
        'item-101',
        'commented',
        '{"kind":"bot","botId":"bot-api"}',
        JSON.stringify({ text: `自动同步进度记录 #${i}` }),
        nowMs - 3 * HOUR + i * 60_000
      )
    }
    insEv.run('item-101', 'status', '{"kind":"bot","botId":"bot-api"}', '{"from":"planned","to":"working"}', nowMs - 2 * HOUR)

    insEv.run('item-102', 'made', '{"kind":"bot","botId":"bot-planner"}', '{"title":"配置 Schema 变更评审"}', nowMs - 2 * HOUR)
    insEv.run(
      'item-102',
      'commented',
      '{"kind":"bot","botId":"bot-planner"}',
      '{"text":"请确认 4 个新增配置字段是否仅对新配置生效，保持历史版本向后兼容？"}',
      nowMs - 25 * 60_000
    )
    insEv.run(
      'item-102',
      'status',
      '{"kind":"bot","botId":"bot-planner"}',
      '{"from":"working","to":"needs_you"}',
      nowMs - 20 * 60_000
    )

    insEv.run('item-103', 'made', '{"kind":"bot","botId":"bot-docs"}', '{"title":"排查索引超时告警"}', nowMs - 90 * 60_000)
    insEv.run(
      'item-103',
      'status',
      '{"kind":"bot","botId":"bot-docs"}',
      '{"from":"working","to":"waiting","note":"已问询 OpsBot 协助排查索引同步超时日志"}',
      nowMs - 15 * 60_000
    )

    insEv.run('item-104', 'made', '{"kind":"bot","botId":"bot-api"}', '{"title":"修复测试临时目录清理"}', nowMs - 6 * HOUR)
    insEv.run('item-104', 'status', '{"kind":"bot","botId":"bot-api"}', '{"from":"working","to":"done"}', nowMs - 5 * HOUR)

    // Links
    const insLink = db.prepare(
      `INSERT INTO item_links (item_uid, kind, ref, added_event) VALUES (?, ?, ?, ?)`
    )
    insLink.run('item-101', 'dispatch', 'ctx-w1', 2)
    insLink.run('item-101', 'url', 'https://git.example.com/acme/demo-gateway/-/merge_requests/42', 20)
    insLink.run('item-104', 'pr', 'https://git.example.com/acme/demo-sdk/-/merge_requests/19', 2)

    db.prepare(`INSERT INTO item_waiting_asks (item_uid, ask, at) VALUES (?, ?, ?)`).run(
      'item-103',
      1,
      nowMs - 15 * 60_000
    )
    db.close()
  }

  // 3. orchestration.db
  const orchestrationDb = join(dataDir, 'orchestration.db')
  {
    const db = new DatabaseSync(orchestrationDb)
    db.exec(`
      CREATE TABLE runs (
        id TEXT PRIMARY KEY,
        objective TEXT NOT NULL,
        coordinator_orca_session_id TEXT
      );
      CREATE TABLE tasks (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL,
        parent_id TEXT,
        task_title TEXT,
        display_name TEXT,
        spec TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE TABLE dispatch_contexts (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL,
        task_id TEXT NOT NULL,
        assignee_handle TEXT,
        assignee_pane_key TEXT,
        assignee_orca_session_id TEXT,
        retry_of_dispatch_id TEXT,
        creator_dispatch_id TEXT,
        creator_orca_session_id TEXT,
        origin_ref TEXT,
        status TEXT NOT NULL,
        last_failure TEXT,
        termination_reason TEXT,
        progress_note TEXT,
        follow_up_of_dispatch_id TEXT,
        dispatched_at TEXT,
        completed_at TEXT,
        created_at TEXT NOT NULL
      );
      CREATE TABLE worker_dispatches (
        dispatch_id TEXT PRIMARY KEY,
        state TEXT NOT NULL,
        worktree_id TEXT,
        agent_terminal_handle TEXT,
        start_options TEXT NOT NULL DEFAULT '{}',
        last_error TEXT
      );
      CREATE TABLE worker_dock_facts (
        dispatch_id TEXT PRIMARY KEY,
        source TEXT,
        home TEXT NOT NULL,
        state TEXT NOT NULL,
        changed_at INTEGER,
        model TEXT,
        reason TEXT
      );
      CREATE TABLE worker_terminal_resources (
        id TEXT PRIMARY KEY,
        origin_dispatch_id TEXT NOT NULL,
        owner_dispatch_id TEXT NOT NULL,
        worktree_id TEXT,
        terminal_handle TEXT NOT NULL,
        pane_key TEXT,
        ownership_state TEXT NOT NULL,
        release_state TEXT NOT NULL
      );
      CREATE TABLE worker_dock_delegations (
        source TEXT NOT NULL,
        target TEXT NOT NULL,
        last_at INTEGER NOT NULL,
        message_id TEXT NOT NULL
      );
      CREATE TABLE messages (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL,
        from_handle TEXT NOT NULL,
        to_handle TEXT NOT NULL,
        subject TEXT NOT NULL,
        body TEXT NOT NULL DEFAULT '',
        type TEXT NOT NULL,
        payload TEXT,
        created_at TEXT NOT NULL
      );
    `)

    db.prepare(`INSERT INTO runs VALUES (?, ?, ?)`).run('run-ops-1', '运维巡检', 'sess-ops-1')

    const toSqlUtc = (ms: number) => new Date(ms).toISOString().replace('T', ' ').slice(0, 19)

    // Worker 1 (root on item-101, completed)
    db.prepare(`INSERT INTO tasks VALUES (?, 'run-1', NULL, ?, ?, '', 'completed', ?)`).run(
      'task-w1',
      '阶段一：只读架构调研',
      '阶段一：只读架构调研',
      toSqlUtc(nowMs - 2.5 * HOUR)
    )
    db.prepare(
      `INSERT INTO dispatch_contexts (id, run_id, task_id, assignee_handle, assignee_orca_session_id, creator_orca_session_id, origin_ref, status, dispatched_at, completed_at, created_at)
       VALUES ('ctx-w1', 'run-1', 'task-w1', 'term-w1', 'sess-w1', 'sess-api-1', 'bot-item:item-101', 'completed', ?, ?, ?)`
    ).run(toSqlUtc(nowMs - 2.5 * HOUR), toSqlUtc(nowMs - 2 * HOUR), toSqlUtc(nowMs - 2.5 * HOUR))
    db.prepare(`INSERT INTO worker_dispatches VALUES ('ctx-w1', 'succeeded', 'ws-api-wt', 'term-w1', ?, NULL)`).run(
      JSON.stringify({ agent: 'antigravity', launch: { effective: { agent: 'antigravity', model: 'gemini-4-neon' } } })
    )
    db.prepare(`INSERT INTO worker_dock_facts VALUES ('ctx-w1', 'sess-api-1', 'home', 'succeeded', ?, 'gemini-4-neon', NULL)`).run(
      nowMs - 2 * HOUR
    )

    // Worker 2 (follow-up of ctx-w1, currently running!)
    db.prepare(`INSERT INTO tasks VALUES (?, 'run-1', NULL, ?, ?, '', 'dispatched', ?)`).run(
      'task-w2',
      '阶段二：实现缓存网关路由与转发',
      '阶段二：实现缓存网关路由与转发',
      toSqlUtc(nowMs - 30 * 60_000)
    )
    db.prepare(
      `INSERT INTO dispatch_contexts (id, run_id, task_id, assignee_handle, assignee_orca_session_id, creator_orca_session_id, origin_ref, status, progress_note, follow_up_of_dispatch_id, dispatched_at, created_at)
       VALUES ('ctx-w2', 'run-1', 'task-w2', 'term-w2', 'sess-w2', 'sess-api-1', 'bot-item:item-101', 'dispatched', '正在跑集成验收', 'ctx-w1', ?, ?)`
    ).run(toSqlUtc(nowMs - 30 * 60_000), toSqlUtc(nowMs - 30 * 60_000))
    db.prepare(`INSERT INTO worker_dispatches VALUES ('ctx-w2', 'ready', 'ws-api-wt', 'term-w2', ?, NULL)`).run(
      JSON.stringify({ agent: 'antigravity', launch: { effective: { agent: 'antigravity', model: 'gemini-4-neon' } } })
    )
    db.prepare(`INSERT INTO worker_terminal_resources VALUES ('wtr-2', 'ctx-w2', 'ctx-w2', 'ws-api-wt', 'term-w2', 'pane-2', 'owned', 'not_requested')`).run()

    // Worker 3 (sub-worker spawned by ctx-w2)
    db.prepare(`INSERT INTO tasks VALUES (?, 'run-1', 'task-w2', ?, ?, '', 'completed', ?)`).run(
      'task-w3',
      '单测与契约检查子 Worker',
      '单测与契约检查子 Worker',
      toSqlUtc(nowMs - 15 * 60_000)
    )
    db.prepare(
      `INSERT INTO dispatch_contexts (id, run_id, task_id, assignee_handle, assignee_orca_session_id, creator_dispatch_id, creator_orca_session_id, status, dispatched_at, completed_at, created_at)
       VALUES ('ctx-w3', 'run-1', 'task-w3', 'term-w3', 'sess-w3', 'ctx-w2', 'sess-w2', 'completed', ?, ?, ?)`
    ).run(toSqlUtc(nowMs - 15 * 60_000), toSqlUtc(nowMs - 8 * 60_000), toSqlUtc(nowMs - 15 * 60_000))
    db.prepare(`INSERT INTO worker_dispatches VALUES ('ctx-w3', 'succeeded', 'ws-api-wt', 'term-w3', ?, NULL)`).run(
      JSON.stringify({ agent: 'claude', launch: { effective: { agent: 'claude', model: 'claude-sonnet' } } })
    )

    // Worker 4 (retry of ctx-w3, failed)
    db.prepare(`INSERT INTO tasks VALUES (?, 'run-1', NULL, ?, ?, '', 'failed', ?)`).run(
      'task-w4',
      '重试边界用例压测',
      '重试边界用例压测',
      toSqlUtc(nowMs - 7 * 60_000)
    )
    db.prepare(
      `INSERT INTO dispatch_contexts (id, run_id, task_id, assignee_handle, retry_of_dispatch_id, creator_orca_session_id, status, last_failure, dispatched_at, completed_at, created_at)
       VALUES ('ctx-w4', 'run-1', 'task-w4', 'term-w4', 'ctx-w3', 'sess-api-1', 'failed', 'timeout waiting upstream', ?, ?, ?)`
    ).run(toSqlUtc(nowMs - 7 * 60_000), toSqlUtc(nowMs - 6 * 60_000), toSqlUtc(nowMs - 7 * 60_000))
    db.prepare(`INSERT INTO worker_dispatches VALUES ('ctx-w4', 'failed', 'ws-api-wt', 'term-w4', '{}', 'timeout')`).run()

    // Cross-bot messages:
    // 1) handoff (派发) from PlannerBot -> ApiBot (via orca_session_id)
    db.prepare(`INSERT INTO messages VALUES (?, 'run-1', ?, ?, ?, '交给你实现缓存网关核心路由', 'handoff', ?, ?)`).run(
      'msg-h1',
      'orca_session_id:sess-planner-1',
      'orca_session_id:sess-api-1',
      '转交 GraphQL 缓存网关开发需求',
      JSON.stringify({ botRequest: { from: 'bot:PlannerBot', kind: 'handoff' } }),
      toSqlUtc(nowMs - 3 * HOUR)
    )

    // 2) handoff (回传同步) from ApiBot -> PlannerBot (MR merged / archive sync)
    db.prepare(`INSERT INTO messages VALUES (?, 'run-1', ?, ?, ?, 'MR !19 已合入，同步归档状态', 'handoff', ?, ?)`).run(
      'msg-s1',
      'orca_session_id:sess-api-1',
      'orca_session_id:sess-planner-1',
      '同步 #104 测试脚手架清理 MR 已合入归档',
      JSON.stringify({ botRequest: { from: 'bot:ApiBot', kind: 'handoff' } }),
      toSqlUtc(nowMs - 5 * HOUR)
    )

    // 3) question (问询) from DocsBot -> OpsBot (via run:run-ops-1 !)
    db.prepare(`INSERT INTO messages VALUES (?, 'run-1', ?, ?, ?, '请协助排查超时', 'question', ?, ?)`).run(
      'msg-q1',
      'orca_session_id:sess-docs-1',
      'run:run-ops-1',
      '排查文档索引同步与上游连接超时告警',
      JSON.stringify({ botRequest: { from: 'DocsBot', kind: 'question' } }),
      toSqlUtc(nowMs - 14 * 60_000)
    )

    db.close()
  }

  // 4. bot-work.sqlite
  const botWorkDb = join(dataDir, 'bot-work.sqlite')
  {
    const db = new DatabaseSync(botWorkDb)
    db.exec(`
      CREATE TABLE bot_work (
        id TEXT PRIMARY KEY,
        bot_id TEXT NOT NULL,
        source TEXT NOT NULL,
        external_id TEXT NOT NULL,
        generation INTEGER NOT NULL DEFAULT 1,
        task_id TEXT NOT NULL,
        dispatch_id TEXT NOT NULL,
        host TEXT NOT NULL DEFAULT 'local',
        current INTEGER NOT NULL DEFAULT 1,
        created_at INTEGER NOT NULL,
        closed_at INTEGER,
        close_reason TEXT
      );
    `)
    db.prepare(
      `INSERT INTO bot_work (id, bot_id, source, external_id, task_id, dispatch_id, current, created_at)
       VALUES ('bw-1', 'bot-api', 'chat', 'sess-api-1', 'task-w2', 'ctx-w2', 1, ?)`
    ).run(nowMs - 30 * 60_000)
    db.close()
  }

  // 5. agent-session-domain.db (lightweight metadata + subagent rows)
  const agentSessionsDb = join(dataDir, 'agent-session-domain.db')
  {
    const db = new DatabaseSync(agentSessionsDb)
    db.exec(`
      CREATE TABLE agent_session_records (
        session_id TEXT PRIMARY KEY,
        record_json TEXT NOT NULL
      );
      CREATE TABLE journal_item_subagent_names (
        session_id TEXT NOT NULL,
        epoch TEXT NOT NULL,
        subagent_id TEXT NOT NULL,
        item_id TEXT NOT NULL,
        sequence INTEGER NOT NULL DEFAULT 1,
        sequence_index INTEGER NOT NULL DEFAULT 0,
        ordinal INTEGER NOT NULL DEFAULT 1,
        hidden INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE journal_items (
        session_id TEXT NOT NULL,
        epoch TEXT NOT NULL,
        item_id TEXT NOT NULL,
        hidden INTEGER NOT NULL DEFAULT 0,
        subagent_row INTEGER NOT NULL DEFAULT 0,
        lifecycle_state TEXT,
        payload_json TEXT NOT NULL,
        PRIMARY KEY (session_id, epoch, item_id)
      );
    `)

    const insSess = db.prepare(`INSERT INTO agent_session_records VALUES (?, ?)`)
    for (const [sid, bdir, wsId] of [
      ['sess-planner-1', 'bot-planner', 'folder:ws-planner'],
      ['sess-api-1', 'bot-api', 'folder:ws-api'],
      ['sess-ops-1', 'bot-ops', 'folder:ws-ops'],
      ['sess-docs-1', 'bot-docs', 'folder:ws-docs']
    ]) {
      insSess.run(
        sid,
        JSON.stringify({
          sessionId: sid,
          launchDirectory: join(botsDir, bdir),
          location: { workspaceId: wsId },
          provider: 'antigravity',
          options: { model: 'gemini-4-neon' },
          conversationName: 'Home',
          createdAt: nowMs - DAY,
          updatedAt: nowMs - 10 * 60_000
        })
      )
    }

    // Subagent spawned inside ctx-w1's session (sess-w1)
    const subPayload = JSON.stringify({
      itemId: 'orca:subagent%3Asub-rev-1',
      body: {
        kind: 'message',
        role: 'system',
        blocks: [
          { type: 'text', text: 'Ran subagent Architecture Reviewer' },
          {
            type: 'subagent',
            id: 'sub-rev-1',
            label: 'Architecture Reviewer',
            state: 'completed',
            tokens: 185000,
            startedAt: nowMs - 2.3 * HOUR,
            settledAt: nowMs - 2.1 * HOUR,
            lastMessage: '架构设计评审通过，零阻塞问题。'
          }
        ]
      }
    })
    db.prepare(`INSERT INTO journal_item_subagent_names VALUES ('sess-w1', 'ep-1', 'sub-rev-1', 'orca:subagent%3Asub-rev-1', 1, 0, 1, 0)`).run()
    db.prepare(`INSERT INTO journal_items VALUES ('sess-w1', 'ep-1', 'orca:subagent%3Asub-rev-1', 0, 1, 'completed', ?)`).run(
      subPayload
    )
    db.close()
  }

  return {
    rootDir,
    paths: {
      botsDir,
      botItemsDb,
      orchestrationDb,
      botWorkDb,
      agentSessionsDb
    },
    nowMs,
    cleanup() {
      rmSync(rootDir, { recursive: true, force: true })
    }
  }
}
