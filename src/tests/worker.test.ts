import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, assert, hostError, mockHost, mountWorker, test } from 'orca/testing'
import * as workerMod from '../worker.ts'
import {
  HIDDEN_ANCHOR_FILENAME,
  HOME_ANCHOR_RELATIVE_PATH,
  formatStatusBar,
  selectAnchorWorkspace
} from '../worker.ts'
import { createRichFixtureEnv, type TestFixtureEnv } from './fixtures.ts'

let env: TestFixtureEnv | undefined
let prevBotsEnv: string | undefined
let prevDataEnv: string | undefined
let prevHomeEnv: string | undefined
let prevPluginEnv: string | undefined

afterEach(() => {
  if (prevBotsEnv === undefined) delete process.env.ORCA_BOT_GRAPH_BOTS_DIR
  else process.env.ORCA_BOT_GRAPH_BOTS_DIR = prevBotsEnv
  if (prevDataEnv === undefined) delete process.env.ORCA_BOT_GRAPH_DATA_DIR
  else process.env.ORCA_BOT_GRAPH_DATA_DIR = prevDataEnv
  if (prevHomeEnv === undefined) delete process.env.ORCA_BOT_GRAPH_HOME_DIR
  else process.env.ORCA_BOT_GRAPH_HOME_DIR = prevHomeEnv
  if (prevPluginEnv === undefined) delete process.env.ORCA_BOT_GRAPH_PLUGIN_DIR
  else process.env.ORCA_BOT_GRAPH_PLUGIN_DIR = prevPluginEnv
  env?.cleanup()
  env = undefined
})

test('selectAnchorWorkspace prioritizes user home (~) then non-polluting fallbacks without dedicated view', () => {
  const homeDir = '/mock/home'
  const pluginDir = '/mock/home/projects/orca-bot-task-graph'

  // 1. Prefers user home workspace (~) with ~/.orca/bot-task-graph/Bot 任务图谱.botgraph (zero repo pollution)
  const choiceHome = selectAnchorWorkspace(
    [
      { id: 'ws-demo', kind: 'worktree', path: '/mock/home/code/demo-repo' },
      { id: 'ws-plugin', kind: 'worktree', path: pluginDir, name: 'orca-bot-task-graph' },
      { id: 'ws-home', kind: 'folder', path: homeDir, name: '~' }
    ],
    'ws-demo',
    { pluginDir, homeDir }
  )
  assert.equal(choiceHome?.workspaceId, 'ws-home')
  assert.equal(choiceHome?.relativePath, HOME_ANCHOR_RELATIVE_PATH)
  assert.equal(choiceHome?.reason, 'home-folder')

  // 2. Falls back to plugin repo when ~ is not in workspace list
  const choicePlugin = selectAnchorWorkspace(
    [
      { id: 'ws-demo', kind: 'worktree', path: '/mock/home/code/demo-repo' },
      { id: 'ws-plugin', kind: 'worktree', path: pluginDir, name: 'orca-bot-task-graph' }
    ],
    'ws-demo',
    { pluginDir, homeDir }
  )
  assert.equal(choicePlugin?.workspaceId, 'ws-plugin')
  assert.equal(choicePlugin?.relativePath, HIDDEN_ANCHOR_FILENAME)
  assert.equal(choicePlugin?.reason, 'plugin-repo')

  // 2b. Detects plugin repo workspace dynamically via local orca-plugin.json manifest
  env = createRichFixtureEnv()
  const manifestPluginDir = join(env.rootDir, 'custom-plugin-checkout')
  mkdirSync(manifestPluginDir, { recursive: true })
  writeFileSync(
    join(manifestPluginDir, 'orca-plugin.json'),
    JSON.stringify({ id: 'bot-task-graph', manifestVersion: 2 }),
    'utf8'
  )
  const choiceByManifest = selectAnchorWorkspace(
    [
      { id: 'ws-demo', kind: 'worktree', path: '/mock/home/code/demo-repo' },
      { id: 'ws-manifest-plugin', kind: 'worktree', path: manifestPluginDir, name: 'custom-checkout' }
    ],
    'ws-demo',
    { pluginDir: '/mock/nonexistent-plugin-dir', homeDir }
  )
  assert.equal(choiceByManifest?.workspaceId, 'ws-manifest-plugin')
  assert.equal(choiceByManifest?.relativePath, HIDDEN_ANCHOR_FILENAME)
  assert.equal(choiceByManifest?.reason, 'plugin-repo')

  // 3. Falls back to neutral non-git folder workspace (never ~/.orca/bots/*)
  const choiceNeutral = selectAnchorWorkspace(
    [
      { id: 'ws-bot', kind: 'folder', path: '/mock/home/.orca/bots/bot-3' },
      { id: 'ws-demo', kind: 'worktree', path: '/mock/home/code/demo-repo' },
      { id: 'ws-docs', kind: 'folder', path: '/mock/home/Documents' }
    ],
    'ws-demo',
    { pluginDir, homeDir }
  )
  assert.equal(choiceNeutral?.workspaceId, 'ws-docs')
  assert.equal(choiceNeutral?.relativePath, HIDDEN_ANCHOR_FILENAME)
  assert.equal(choiceNeutral?.reason, 'neutral-folder')

  // 4. Falls back to focused non-bot workspace when only worktrees exist
  const choiceFocused = selectAnchorWorkspace(
    [{ id: 'ws-demo', kind: 'worktree', path: '/mock/home/code/demo-repo' }],
    'ws-demo',
    { pluginDir, homeDir }
  )
  assert.equal(choiceFocused?.workspaceId, 'ws-demo')
  assert.equal(choiceFocused?.relativePath, HIDDEN_ANCHOR_FILENAME)
  assert.equal(choiceFocused?.reason, 'focused')

  // 5. When focused on a Bot chat workspace not in workspace.list (or under ~/.orca/bots/*), picks first non-bot workspace
  const choiceFromBotsPage = selectAnchorWorkspace(
    [
      { id: 'ws-bot', kind: 'folder', path: '/mock/home/.orca/bots/bot-1' },
      { id: 'ws-demo', kind: 'worktree', path: '/mock/home/code/demo-repo' }
    ],
    'folder:bot-home-1',
    { pluginDir, homeDir }
  )
  assert.equal(choiceFromBotsPage?.workspaceId, 'ws-demo')
  assert.equal(choiceFromBotsPage?.relativePath, HIDDEN_ANCHOR_FILENAME)
  assert.equal(choiceFromBotsPage?.reason, 'first-available')
})

test('formatStatusBar renders warning/accent/neutral tones and compact bilingual labels accurately', () => {
  const baseMetrics = {
    botCount: 4,
    activeBots: 2,
    visibleActiveBots: 2,
    visibleTasks: 4,
    working: 0,
    needsYou: 0,
    waiting: 0,
    done24h: 5,
    totalNodes: 20,
    totalEdges: 19,
    crossBotEdges: 2
  }

  // 1. Needs you + working -> warning tone prioritizing pending decision count
  const needsAndWorking = formatStatusBar({ ...baseMetrics, working: 2, needsYou: 1, waiting: 1 })
  assert.equal(needsAndWorking.text, 'Bot 图谱 · 1 待拍板 · 2 运行中')
  assert.equal(needsAndWorking.tone, 'warning')

  const needsOnly = formatStatusBar({ ...baseMetrics, needsYou: 2 })
  assert.equal(needsOnly.text, 'Bot 图谱 · 2 待拍板')
  assert.equal(needsOnly.tone, 'warning')

  // 2. Working only (no needs_you) -> accent tone with compact running count
  const workingOnly = formatStatusBar({ ...baseMetrics, working: 3 })
  assert.equal(workingOnly.text, 'Bot 图谱 · 3 运行中')
  assert.equal(workingOnly.tone, 'accent')

  // 3. Idle -> neutral tone with default compact text
  const idle = formatStatusBar({ ...baseMetrics, activeBots: 0 })
  assert.equal(idle.text, 'Bot 图谱')
  assert.equal(idle.tone, 'neutral')

  // 4. English locale formatting
  const enNeeds = formatStatusBar({ ...baseMetrics, needsYou: 2 }, 'en')
  assert.equal(enNeeds.text, 'Bot Graph · 2 Needs you')
  assert.equal(enNeeds.tone, 'warning')

  const enWorking = formatStatusBar({ ...baseMetrics, working: 3 }, 'en')
  assert.equal(enWorking.text, 'Bot Graph · 3 Running')
  assert.equal(enWorking.tone, 'accent')

  const enIdle = formatStatusBar({ ...baseMetrics, activeBots: 0 }, 'en')
  assert.equal(enIdle.text, 'Bot Graph')
  assert.equal(enIdle.tone, 'neutral')
})

test('status bar command opens fullscreen graph via ~ home anchor (editor.open + workspace.open) without bot-task-graph-view', async () => {
  env = createRichFixtureEnv()
  const mockHome = join(env.rootDir, 'mock-home')
  mkdirSync(mockHome, { recursive: true })
  prevBotsEnv = process.env.ORCA_BOT_GRAPH_BOTS_DIR
  prevDataEnv = process.env.ORCA_BOT_GRAPH_DATA_DIR
  prevHomeEnv = process.env.ORCA_BOT_GRAPH_HOME_DIR
  prevPluginEnv = process.env.ORCA_BOT_GRAPH_PLUGIN_DIR
  process.env.ORCA_BOT_GRAPH_BOTS_DIR = env.paths.botsDir
  process.env.ORCA_BOT_GRAPH_DATA_DIR = `${env.rootDir}/data`
  process.env.ORCA_BOT_GRAPH_HOME_DIR = mockHome
  process.env.ORCA_BOT_GRAPH_PLUGIN_DIR = join(env.rootDir, 'orca-bot-graph')

  const host = mockHost({
    capabilities: [
      'workspace:read',
      'workspace:write',
      'agent:read',
      'notifications:show',
      'storage:own'
    ],
    results: {
      'workspace.list': {
        workspaces: [
          {
            id: 'ws-demo-repo',
            kind: 'worktree',
            name: 'demo-repo',
            path: join(env.rootDir, 'demo-repo'),
            branch: 'main',
            hostId: 'local'
          },
          {
            id: 'ws-home',
            kind: 'folder',
            name: '~',
            path: mockHome,
            branch: null,
            hostId: 'local'
          }
        ],
        truncated: false
      },
      'workspace.readContext': {
        workspaceId: 'folder:bot-home-1',
        branch: '',
        displayName: 'PlannerBot',
        terminals: []
      },
      'editor.open': { opened: true },
      'workspace.open': { opened: true },
      'terminal.focus': { focused: true },
      'statusBar.update': { ok: true },
      'notifications.show': { delivered: true }
    }
  })

  const worker = await mountWorker(workerMod, { host })

  try {
    // 1. Clicking bottom-left status bar triggers bot-task-graph.openFullGraph via ~ home workspace
    const cmdMsg = await worker.command('bot-task-graph.openFullGraph')
    assert.equal(cmdMsg, '已打开全屏 Bot 任务图谱')
    assert.equal(host.callsOf('editor.open').length, 1)
    assert.deepEqual(host.callsOf('editor.open')[0], {
      workspaceId: 'ws-home',
      path: HOME_ANCHOR_RELATIVE_PATH
    })
    assert.equal(host.callsOf('workspace.open').length, 1)
    assert.deepEqual(host.callsOf('workspace.open')[0], { workspaceId: 'ws-home' })

    // Confirm editor.open ran BEFORE workspace.open
    const allCalls = host.calls.map((c) => c.method)
    const firstEditorIdx = allCalls.indexOf('editor.open')
    const firstWsOpenIdx = allCalls.indexOf('workspace.open')
    assert.ok(firstEditorIdx !== -1 && firstWsOpenIdx !== -1 && firstEditorIdx < firstWsOpenIdx)

    // Anchor file must be created cleanly inside ~/.orca/bot-task-graph/Bot 任务图谱.botgraph
    const anchorOnDisk = join(mockHome, HOME_ANCHOR_RELATIVE_PATH)
    assert.equal(existsSync(anchorOnDisk), true)
    const parsedAnchor = JSON.parse(readFileSync(anchorOnDisk, 'utf8')) as {
      kind?: string
      mode?: string
    }
    assert.equal(parsedAnchor.kind, 'bot-task-graph')
    assert.equal(parsedAnchor.mode, 'live')

    // Structured diagnostic logs must be emitted
    assert.ok(worker.logs.some((line) => line.includes('[openFullGraph] editor.open ok')))
    assert.ok(worker.logs.some((line) => line.includes('[openFullGraph] workspace.open ok')))

    // 2. workspace.changed refreshes graph data only and never auto-opens editor tabs
    await worker.emit('workspace.changed', {
      context: {
        workspaceId: 'ws-home',
        branch: '',
        displayName: '~',
        terminals: []
      }
    })
    await new Promise((r) => setTimeout(r, 20))
    assert.equal(host.callsOf('editor.open').length, 1)

    // 3. Fullscreen canvas RPCs & strict JSON compliance (zero undefined-valued keys)
    const overview = await worker.request('graph.getOverview', { forceRefresh: true })
    assert.equal(overview.metrics.botCount, 4)
    assert.equal(overview.metrics.working, 1)
    assert.equal(overview.metrics.needsYou, 1)
    assert.equal('autoOpenOnSidebar' in overview, false)

    const snap = await worker.request('graph.getSnapshot', { range: 'all' })
    assert.equal(snap.range, 'all')
    assert.equal(snap.taskOrder.length, 6)
    assert.ok(snap.collaborations.length >= 2)
    assert.ok(snap.taskGraphs['item:item-101']?.nodes.length >= 5)

    const assertNoUndefined = (val: unknown, trail = 'root'): void => {
      assert.notEqual(val, undefined, `Found undefined at ${trail}`)
      if (Array.isArray(val)) {
        val.forEach((v, i) => assertNoUndefined(v, `${trail}[${i}]`))
      } else if (val && typeof val === 'object') {
        for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
          assertNoUndefined(v, `${trail}.${k}`)
        }
      }
    }
    assertNoUndefined(overview, 'overview')
    assertNoUndefined(snap, 'snapshot')

    // 4. Theme & language preference persistence via storage:own + reactive statusBar update
    const pref = await worker.request('graph.setPreference', {
      themeOverride: 'dark',
      language: 'en',
      resolvedLocale: 'en'
    })
    assert.equal(pref.themeOverride, 'dark')
    assert.equal(pref.language, 'en')
    assert.equal(host.data().storage['pref.themeOverride'], 'dark')
    assert.equal(host.data().storage['pref.language'], 'en')
    const statusCalls = host.callsOf('statusBar.update') as Array<{ text?: string; tone?: string }>
    const latestStatus = statusCalls[statusCalls.length - 1]
    assert.ok(latestStatus?.text?.startsWith('Bot Graph · 1 Needs you'))
    assert.equal(latestStatus?.tone, 'warning')

    // 5. openFullGraph RPC stores focus intent consumed by canvas
    const opened = await worker.request('graph.openFullGraph', {
      focusNodeId: 'item:item-101',
      focusBotId: 'bot-api'
    })
    assert.equal(opened.opened, true)
    assert.equal(opened.workspaceId, 'ws-home')
    assert.equal(opened.path, HOME_ANCHOR_RELATIVE_PATH)
    assert.equal(opened.switchedWorkspace, true)

    const consumed = await worker.request('graph.consumeFocusIntent')
    assert.equal(consumed?.focusNodeId, 'item:item-101')
    assert.equal(await worker.request('graph.consumeFocusIntent'), null)

    // 6. Read-only navigation actions
    const navWs = await worker.request('graph.navigate', {
      kind: 'workspace',
      workspaceId: 'folder:ws-api'
    })
    assert.equal(navWs.ok, true)

    const navTerm = await worker.request('graph.navigate', {
      kind: 'terminal',
      terminalId: 'term-w2',
      workspaceId: 'ws-api-wt'
    })
    assert.equal(navTerm.ok, true)
    assert.equal(host.callsOf('terminal.focus').length, 1)

    // 7. Refresh command broadcasts graph.updated
    const refreshMsg = await worker.command('bot-task-graph.refresh')
    assert.equal(typeof refreshMsg, 'string')
    assert.ok(worker.posts.some((p) => p.event === 'graph.updated'))

    // 8. Status bar was updated and zero host refusals occurred
    assert.ok(host.callsOf('statusBar.update').length >= 1)
    assert.deepEqual(worker.refusals, [])
  } finally {
    await worker.deactivate()
  }
})

test('status bar command surfaces failures via notifications.show and rejection (never silently swallows)', async () => {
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
      'workspace.readContext': null,
      'statusBar.update': { ok: true },
      'notifications.show': { delivered: true }
    }
  })

  const worker = await mountWorker(workerMod, { host })
  try {
    let threw = false
    try {
      await worker.command('bot-task-graph.openFullGraph')
    } catch (err) {
      threw = true
      assert.match(err instanceof Error ? err.message : String(err), /未找到可用的 Orca 工作区/)
    }
    assert.equal(threw, true, 'openFullGraph command must reject when unable to open')
    assert.equal(host.callsOf('notifications.show').length, 1)
    assert.ok(worker.logs.some((line) => line.includes('[openFullGraph] abort')))
    assert.deepEqual(worker.refusals, [])
  } finally {
    await worker.deactivate()
  }
})

test('openFullGraph retries editor.open after workspace.open if renderer has not listed workspace yet', async () => {
  env = createRichFixtureEnv()
  const mockHome = join(env.rootDir, 'mock-home-retry')
  mkdirSync(mockHome, { recursive: true })
  prevBotsEnv = process.env.ORCA_BOT_GRAPH_BOTS_DIR
  prevDataEnv = process.env.ORCA_BOT_GRAPH_DATA_DIR
  prevHomeEnv = process.env.ORCA_BOT_GRAPH_HOME_DIR
  process.env.ORCA_BOT_GRAPH_BOTS_DIR = env.paths.botsDir
  process.env.ORCA_BOT_GRAPH_DATA_DIR = `${env.rootDir}/data`
  process.env.ORCA_BOT_GRAPH_HOME_DIR = mockHome

  let editorAttempts = 0
  const host = mockHost({
    capabilities: [
      'workspace:read',
      'workspace:write',
      'agent:read',
      'notifications:show',
      'storage:own'
    ],
    results: {
      'workspace.list': {
        workspaces: [
          {
            id: 'ws-home',
            kind: 'folder',
            name: '~',
            path: mockHome,
            branch: null,
            hostId: 'local'
          }
        ],
        truncated: false
      },
      'workspace.readContext': {
        workspaceId: 'folder:bot-home-1',
        branch: '',
        displayName: 'PlannerBot',
        terminals: []
      },
      'editor.open': () => {
        editorAttempts += 1
        if (editorAttempts === 1) {
          throw hostError('action_failed', 'This window does not list ws-home.')
        }
        return { opened: true }
      },
      'workspace.open': { opened: true },
      'statusBar.update': { ok: true },
      'notifications.show': { delivered: true }
    }
  })

  const worker = await mountWorker(workerMod, { host })
  try {
    const res = await worker.request('graph.openFullGraph')
    assert.equal(res.opened, true)
    assert.equal(res.workspaceId, 'ws-home')
    assert.equal(res.path, HOME_ANCHOR_RELATIVE_PATH)
    assert.equal(res.switchedWorkspace, true)
    assert.equal(editorAttempts, 2)
    assert.equal(host.callsOf('workspace.open').length, 1)
    assert.ok(worker.logs.some((l) => l.includes('editor.open retry ok')))
    assert.deepEqual(worker.refusals, [])
  } finally {
    await worker.deactivate()
  }
})
