import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { host as panelHost } from 'orca'
import { afterEach, assert, hostError, mockHost, mount, mountWorker, test } from 'orca/testing'
import { collectLocalBotData } from '../collector.ts'
import {
  buildDrawerNavButtonAttrs,
  createDefaultDrawerViewState,
  renderDrawerHeaderHtml,
  renderWorkerContainerBodyHtml,
  resolveDrawerNavigationTarget,
  toggleStepAccordionState,
  type WorkerTimelineEntry
} from '../editor/drawer.ts'
import { buildGraphSnapshot } from '../graph-builder.ts'
import type { GraphNode } from '../protocol.ts'
import {
  buildNavigateRequestInput,
  buildNodeDetailRequestInput,
  buildSubmitDecisionRequestInput,
  extractStepLocateKeyword,
  formatFriendlyNavigationError,
  stripUndefinedValues
} from '../shared/navigate.ts'
import * as workerMod from '../worker.ts'
import { resolveHostWorkspaceTarget, type HostWorkspaceEntry } from '../worker.ts'
import { createRichFixtureEnv, type TestFixtureEnv } from './fixtures.ts'

const REPO_ROOT = process.cwd()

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

function assertStrictJsonNoUndefined(val: unknown, trail = 'root'): void {
  assert.notEqual(val, undefined, `Unexpected undefined at ${trail}`)
  if (Array.isArray(val)) {
    val.forEach((item, idx) => assertStrictJsonNoUndefined(item, `${trail}[${idx}]`))
  } else if (val && typeof val === 'object') {
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      assertStrictJsonNoUndefined(v, `${trail}.${k}`)
    }
  }
}

const DEMO_WS_BACKEND = '11111111-2222-3333-4444-555555555555::/mock/workspaces/demo-api/sync-opt'
const DEMO_WS_FRONTEND = '22222222-3333-4444-5555-666666666666::/mock/workspaces/demo-web/detail-cols'
const DEMO_WS_DELETED = '33333333-4444-5555-6666-777777777777::/mock/workspaces/demo-api/old-feature-pr1'

function makeStepEntry(
  index: number,
  overrides: Partial<GraphNode> = {}
): WorkerTimelineEntry {
  const id = overrides.id ?? `worker:ctx_step_${index}`
  const node: GraphNode = {
    id,
    kind: 'worker',
    milestoneKind: 'worker',
    botId: 'bot-backend',
    itemUid: 'uid-109',
    itemNumber: 109,
    dispatchId: `ctx_step_${index}`,
    sessionId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
    shortSessionId: 'aaaaaaaa',
    title: `Step ${index} implementation`,
    status: 'done',
    isCurrent: false,
    model: 'gemini-4-neon',
    workspaceId: DEMO_WS_BACKEND,
    terminalId: 'structworker_11111111-2222-4333-8444-555555555555',
    paneKey:
      'structured-agent-session-aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee:99999999-8888-4777-8666-555555555555',
    workerGroupLabel: 'sync-opt',
    description: `Prompt details for step #${index}`,
    summary: `Result summary for step #${index}`,
    links: [],
    timeline: [],
    layer: 1,
    x: 0,
    y: 0,
    width: 248,
    height: 100,
    ...overrides
  }
  return { kind: 'step', index, nodeId: id, node }
}

test('v1.3.1 RPC payload sanitizers strip all undefined keys and pass Orca Host API plugin.request strict JsonValue validation', async () => {
  // 1. Live Orca mockHost proof: raw `{ terminalId: undefined }` is refused with `invalid_params` (`input: Invalid input`),
  //    while `buildNavigateRequestInput` passes with ZERO refusals!
  const panelMock = mockHost({
    requests: {
      'graph.navigate': () => ({ ok: true })
    }
  })
  let rawErr: unknown
  let cleanRes: unknown
  const panel = await mount(
    {
      setup() {
        return () => {}
      },
      default: () => null
    },
    { host: panelMock }
  )
  try {
    try {
      await panelHost.call('plugin.request', {
        name: 'graph.navigate',
        input: {
          kind: 'workspace',
          workspaceId: DEMO_WS_BACKEND,
          terminalId: undefined
        } as unknown as Record<string, string>
      })
    } catch (err) {
      rawErr = err
    }
    assert.ok(rawErr instanceof Error, 'Raw undefined key must be rejected by Orca Host API')
    assert.equal((rawErr as { code?: string }).code, 'invalid_params')
    assert.match(rawErr.message, /Invalid input/i)

    const cleanInput = buildNavigateRequestInput({
      kind: 'workspace',
      workspaceId: `id:${DEMO_WS_BACKEND}`,
      terminalId: undefined,
      dispatchId: '',
      sessionId: undefined,
      paneKey: undefined,
      locale: 'zh-CN'
    })
    assertStrictJsonNoUndefined(cleanInput)
    assert.equal('terminalId' in cleanInput, false)
    assert.equal(cleanInput.workspaceId, DEMO_WS_BACKEND)

    cleanRes = await panelHost.call('plugin.request', {
      name: 'graph.navigate',
      input: cleanInput as unknown as Record<string, string>
    })
    assert.deepEqual(cleanRes, { output: { ok: true } })
    assert.equal(
      panelMock.refusals.length,
      1,
      'Only the intentional raw undefined probe may trigger a refusal; sanitized payload must have 0 refusals'
    )
  } finally {
    await panel.unmount()
  }

  // 2. Other Frame -> Worker request builders also omit every undefined optional key
  const detailPayload = buildNodeDetailRequestInput({
    nodeId: 'item:109',
    taskId: 'item:109',
    itemUid: 'uid-109',
    dispatchId: undefined
  })
  assertStrictJsonNoUndefined(detailPayload)
  assert.equal('dispatchId' in detailPayload, false)

  const decisionPayload = buildSubmitDecisionRequestInput({
    botName: 'DemoBot',
    itemNumber: 109,
    answerText: 'Proceed with Option A',
    questionText: undefined,
    questionId: undefined,
    gateId: undefined
  })
  assertStrictJsonNoUndefined(decisionPayload)
  assert.equal('gateId' in decisionPayload, false)
  assert.equal('questionId' in decisionPayload, false)

  const stripped = stripUndefinedValues({
    a: 'ok',
    b: undefined,
    nested: { keep: 1, drop: undefined, nanVal: Number.NaN },
    arr: ['x', undefined, 'y']
  })
  assertStrictJsonNoUndefined(stripped)
  assert.deepEqual(stripped, { a: 'ok', nested: { keep: 1 }, arr: ['x', 'y'] })

  // 3. Step locate keyword extraction preserves verbatim prompt heading without unclosed parens or ellipsis
  assert.equal(
    extractStepLocateKeyword({
      spec: '# Item 109 Step 2 逐行 Diff 硬审打回修正（4 项精简与防坑核验，修正后先停在未 commit 复审）\n\n详细内容...',
      title: 'Step 2 逐行硬审打回：消除 OrderSyncService 7 处双轨重复分支 + 3 …',
      dispatchId: 'ctx_demo_step11'
    }),
    'Item 109 Step 2 逐行 Diff 硬审打回修正'
  )
  assert.equal(
    extractStepLocateKeyword({
      title: 'Step 2 逐行硬审打回：消除 OrderSyncService 7 处双轨重复分支 + 3 …',
      dispatchId: 'ctx_demo_step11'
    }),
    'Step 2 逐行硬审打回：消除 OrderSyncService 7'
  )
  assert.equal(extractStepLocateKeyword({ dispatchId: 'ctx_only_id' }), 'ctx_only_id')

  // 4. Friendly error mapper never leaks raw Zod/host codes
  const errNotFound = formatFriendlyNavigationError('selector_not_found', 'zh-CN', {
    workspaceLabel: 'old-feature-pr1',
    kind: 'workspace'
  })
  assert.ok(errNotFound.includes('old-feature-pr1'))
  assert.equal(errNotFound.includes('selector_not_found'), false)

  const errInvalid = formatFriendlyNavigationError('input: Invalid input', 'zh-CN', {
    kind: 'workspace'
  })
  assert.equal(errInvalid.includes('Invalid input'), false)

  // 5. Static audit: canvas.ts must not pass `|| undefined` directly into graph.navigate
  const canvasTs = readFileSync(join(REPO_ROOT, 'src/editor/canvas.ts'), 'utf8')
  assert.equal(canvasTs.includes('workspaceId: navBtn.dataset.workspaceId || undefined'), false)
  assert.equal(canvasTs.includes('terminalId: navBtn.dataset.terminalId || undefined'), false)
})

test('v1.3.1 resolveHostWorkspaceTarget matches canonical IDs, remapped paths, and flags removed historical worktrees', () => {
  const liveWorkspaces: HostWorkspaceEntry[] = [
    {
      id: DEMO_WS_BACKEND,
      kind: 'worktree',
      path: '/mock/workspaces/demo-api/sync-opt',
      name: 'sync-opt'
    },
    {
      id: 'folder:44444444-5555-6666-7777-888888888888',
      kind: 'folder',
      path: '/mock/home/.orca/bots/bot-demo',
      name: 'DemoBot'
    }
  ]

  // 1. Exact live match
  const exact = resolveHostWorkspaceTarget(DEMO_WS_BACKEND, liveWorkspaces, { truncated: false })
  assert.equal(exact.kind, 'matched')
  if (exact.kind === 'matched') {
    assert.equal(exact.workspaceId, liveWorkspaces[0].id)
    assert.equal(exact.label, 'sync-opt')
  }

  // 2. Legacy id: prefix & remapped repoId resolved by normalized path
  const byPath = resolveHostWorkspaceTarget(
    'id:old-repo-uuid::/mock/workspaces/demo-api/sync-opt/',
    liveWorkspaces,
    { truncated: false }
  )
  assert.equal(byPath.kind, 'matched')
  if (byPath.kind === 'matched') {
    assert.equal(byPath.workspaceId, liveWorkspaces[0].id)
  }

  // 3. Deleted historical Git worktree flagged cleanly as missing (no doomed workspace.open)
  const missing = resolveHostWorkspaceTarget(DEMO_WS_DELETED, liveWorkspaces, { truncated: false })
  assert.equal(missing.kind, 'missing')
  if (missing.kind === 'missing') {
    assert.equal(missing.label, 'old-feature-pr1')
  }

  // 4. Truncated list keeps unknown worktree as unverified so host can still check
  const truncatedRes = resolveHostWorkspaceTarget(DEMO_WS_DELETED, liveWorkspaces, {
    truncated: true
  })
  assert.equal(truncatedRes.kind, 'unverified')

  // 5. Empty or control-char inputs rejected safely
  assert.equal(resolveHostWorkspaceTarget('   ', liveWorkspaces).kind, 'empty')
  assert.equal(resolveHostWorkspaceTarget('ws\u0000bad', liveWorkspaces).kind, 'empty')
})

test('v1.3.1 drawer resolves step-level bindings for expanded accordion rows, drilled steps, multi-Worker ping-pong, and removed worktrees', () => {
  const stepW1 = makeStepEntry(1, {
    id: 'worker:ctx_w1_1',
    dispatchId: 'ctx_w1_1',
    sessionId: 'sess-backend-1111',
    shortSessionId: 'sessback',
    paneKey: 'structured-agent-session-sess-backend-1111:pane-1',
    terminalId: 'term-backend-1',
    workspaceId: DEMO_WS_BACKEND,
    workerGroupLabel: 'sync-opt',
    workerIndex: 1,
    title: 'Step 1 后端接口批查改造',
    stepLocateKeyword: 'Step 1 后端接口批查改造'
  })
  const stepW2 = makeStepEntry(2, {
    id: 'worker:ctx_w2_2',
    dispatchId: 'ctx_w2_2',
    sessionId: 'sess-frontend-2222',
    shortSessionId: 'sessfron',
    paneKey: 'structured-agent-session-sess-frontend-2222:pane-2',
    terminalId: 'term-frontend-2',
    workspaceId: DEMO_WS_FRONTEND,
    workerGroupLabel: 'detail-cols',
    workerIndex: 2,
    title: 'Step 2 前端列渲染改造',
    stepLocateKeyword: 'Step 2 前端列渲染改造'
  })
  const stepW1Second = makeStepEntry(3, {
    id: 'worker:ctx_w1_3',
    dispatchId: 'ctx_w1_3',
    sessionId: 'sess-backend-1111',
    shortSessionId: 'sessback',
    paneKey: 'structured-agent-session-sess-backend-1111:pane-1',
    terminalId: 'term-backend-1',
    workspaceId: DEMO_WS_BACKEND,
    workerGroupLabel: 'sync-opt',
    workerIndex: 1,
    title: 'Step 3 后端终审修正',
    stepLocateKeyword: 'Step 3 后端终审修正'
  })
  const stepRemoved = makeStepEntry(4, {
    id: 'worker:ctx_old_4',
    dispatchId: 'ctx_old_4',
    sessionId: 'sess-old-4444',
    terminalId: 'structworker_old_4444',
    workspaceId: DEMO_WS_DELETED,
    workspaceAvailable: false,
    workerGroupLabel: 'old-feature-pr1',
    title: 'Step 4 历史已删工作区步骤'
  })

  const items: WorkerTimelineEntry[] = [stepW1, stepW2, stepW1Second, stepRemoved]
  const container: GraphNode = {
    id: 'wcontainer:whandoff:item:109',
    kind: 'worker',
    milestoneKind: 'worker',
    botId: 'bot-backend',
    itemUid: 'uid-109',
    itemNumber: 109,
    dispatchId: stepW1Second.node.dispatchId,
    sessionId: stepW1Second.node.sessionId,
    paneKey: stepW1Second.node.paneKey,
    terminalId: stepW1Second.node.terminalId,
    workspaceId: stepW1Second.node.workspaceId,
    title: '协作交接 · 2 Worker',
    status: 'done',
    isCurrent: false,
    workerCollabMode: 'pingpong_handoff',
    isWorkerContainer: true,
    workerStepsCount: 4,
    containerItems: items,
    allContainerItems: items,
    links: [],
    timeline: [],
    layer: 1,
    x: 0,
    y: 0,
    width: 380,
    height: 240
  }

  // 1. Expanding Step #2 (W2 frontend) inside container binds header strictly to W2 (NOT W1 default!)
  const expandedW2 = resolveDrawerNavigationTarget({
    node: container,
    isContainer: true,
    items,
    expandedStepId: stepW2.nodeId
  })
  assert.equal(expandedW2.boundToExpandedStep, true)
  assert.equal(expandedW2.stepIndex, 2)
  assert.equal(expandedW2.dispatchId, 'ctx_w2_2')
  assert.equal(expandedW2.sessionId, 'sess-frontend-2222')
  assert.equal(expandedW2.terminalId, 'term-frontend-2')
  assert.equal(expandedW2.workspaceId, DEMO_WS_FRONTEND)
  assert.equal(expandedW2.sameSessionStepCount, 1)

  // 2. Expanding Step #1 (W1 backend) binds strictly to W1 with sameSessionStepCount = 2
  const expandedW1 = resolveDrawerNavigationTarget({
    node: container,
    isContainer: true,
    items,
    expandedStepId: stepW1.nodeId
  })
  assert.equal(expandedW1.dispatchId, 'ctx_w1_1')
  assert.equal(expandedW1.sessionId, 'sess-backend-1111')
  assert.equal(expandedW1.terminalId, 'term-backend-1')
  assert.equal(expandedW1.sameSessionStepCount, 2)

  // 3. Drilling into Step #2 binds strictly to Step #2 (even without expandedStepId)
  const drilledW2 = resolveDrawerNavigationTarget({
    node: stepW2.node,
    isContainer: false,
    parentContainer: container,
    stepIndex: 2
  })
  assert.equal(drilledW2.boundToExpandedStep, false)
  assert.equal(drilledW2.dispatchId, 'ctx_w2_2')
  assert.equal(drilledW2.terminalId, 'term-frontend-2')
  assert.equal(drilledW2.workspaceId, DEMO_WS_FRONTEND)
  assert.equal(drilledW2.paneKey, stepW2.node.paneKey)

  const attrsW2 = buildDrawerNavButtonAttrs('terminal', drilledW2)
  assert.ok(attrsW2.includes('data-dispatch-id="ctx_w2_2"'))
  assert.ok(attrsW2.includes('data-session-id="sess-frontend-2222"'))
  assert.ok(attrsW2.includes('data-terminal-id="term-frontend-2"'))
  assert.ok(attrsW2.includes('data-pane-key="structured-agent-session-sess-frontend-2222:pane-2"'))

  // 4. Expanded timeline accordion renders per-step Focus Step + opt-in Copy Locate Keyword (zero silent copy)
  let viewState = createDefaultDrawerViewState()
  viewState = toggleStepAccordionState(viewState, stepW1.nodeId)
  const bodyHtml = renderWorkerContainerBodyHtml({
    container,
    items,
    viewState,
    locale: 'zh-CN',
    taskId: 'item:109',
    incoming: [],
    outgoing: []
  })
  assert.ok(bodyHtml.includes('聚焦此步终端'))
  assert.ok(bodyHtml.includes('data-dispatch-id="ctx_w1_1"'))
  assert.ok(bodyHtml.includes('data-dispatch-id="ctx_w2_2"'))
  assert.ok(bodyHtml.includes('复制定位词'))
  assert.ok(bodyHtml.includes('data-copy-text="Step 1 后端接口批查改造"'))

  // 5. Removed worktree step disables workspace & terminal buttons cleanly
  const removedNav = resolveDrawerNavigationTarget({
    node: stepRemoved.node,
    isContainer: false,
    parentContainer: container,
    stepIndex: 4
  })
  assert.equal(removedNav.workspaceAvailable, false)
  assert.equal(removedNav.terminalDisabled, true)
  const headerRemoved = renderDrawerHeaderHtml({
    locale: 'zh-CN',
    eyebrowText: '第 #4 轮',
    title: stepRemoved.node.title,
    statusText: '已完成',
    statusTone: 'done',
    metaItems: [],
    actions: [
      {
        label: '工作区已清理',
        attrs: 'data-nav-disabled="workspace"',
        disabled: true,
        title: '该历史工作区已删除'
      }
    ],
    drawerWidth: 400
  })
  assert.ok(headerRemoved.includes(' disabled>'))
  assert.ok(headerRemoved.includes('工作区已清理'))
})

test('v1.3.1 worker graph.navigate: workspace-first PTY step focus, Chat Worker honest boundary, missing worktree guard & zero refusals', async () => {
  env = createRichFixtureEnv()
  prevBotsEnv = process.env.ORCA_BOT_GRAPH_BOTS_DIR
  prevDataEnv = process.env.ORCA_BOT_GRAPH_DATA_DIR
  process.env.ORCA_BOT_GRAPH_BOTS_DIR = env.paths.botsDir
  process.env.ORCA_BOT_GRAPH_DATA_DIR = `${env.rootDir}/data`

  let focusedWs = 'folder:ws-home'
  const callSequence: string[] = []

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
            id: DEMO_WS_BACKEND,
            kind: 'worktree',
            name: 'sync-opt',
            path: '/mock/workspaces/demo-api/sync-opt',
            branch: 'feat/sync-opt',
            hostId: 'local'
          },
          {
            id: DEMO_WS_FRONTEND,
            kind: 'worktree',
            name: 'detail-cols',
            path: '/mock/workspaces/demo-web/detail-cols',
            branch: 'feat/detail-cols',
            hostId: 'local'
          }
        ],
        truncated: false
      },
      'workspace.readContext': () => ({
        workspaceId: focusedWs,
        branch: '',
        displayName: focusedWs,
        terminals: []
      }),
      'workspace.open': (params: { workspaceId: string }) => {
        callSequence.push(`workspace.open:${params.workspaceId}`)
        focusedWs = params.workspaceId
        return { opened: true }
      },
      'agents.list': (params?: { workspaceId?: string }) => {
        if (params?.workspaceId === DEMO_WS_FRONTEND) {
          return {
            agents: [
              {
                terminalId: 'term-live-frontend-2',
                title: 'Frontend Worker',
                agent: 'codex',
                state: 'working',
                stateStartedAt: Date.now(),
                sessionId: 'sess-frontend-live'
              }
            ]
          }
        }
        return {
          agents: [
            {
              terminalId: null,
              title: 'Demo Sync Worker',
              agent: 'antigravity',
              state: 'done',
              stateStartedAt: Date.now(),
              sessionId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'
            }
          ]
        }
      },
      'terminal.list': (params: { workspaceId: string }) => {
        if (params.workspaceId === DEMO_WS_FRONTEND) {
          return {
            terminals: [{ id: 'term-live-frontend-2', title: 'Frontend Worker' }],
            truncated: false
          }
        }
        return { terminals: [], truncated: false }
      },
      'terminal.focus': (params: { terminalId: string }) => {
        callSequence.push(`terminal.focus:${params.terminalId}`)
        if (params.terminalId === 'term-stale-dead') {
          throw hostError('action_failed', 'terminal_handle_stale')
        }
        return { focused: true }
      },
      'statusBar.update': { ok: true },
      'notifications.show': { delivered: true }
    }
  })

  const worker = await mountWorker(workerMod, { host })
  try {
    // 1. Live workspace jump (with remapped legacy id: prefix) succeeds cleanly
    const wsOk = await worker.request('graph.navigate', {
      kind: 'workspace',
      workspaceId: 'id:stale-repo::/mock/workspaces/demo-api/sync-opt',
      locale: 'zh-CN'
    })
    assert.equal(wsOk.ok, true)
    assert.equal(wsOk.mode, 'workspace_opened')
    assert.equal(wsOk.workspaceId, DEMO_WS_BACKEND)

    // 2. Deleted historical worktree returns friendly error WITHOUT calling workspace.open
    const prevOpenCount = host.callsOf('workspace.open').length
    const wsDeleted = await worker.request('graph.navigate', {
      kind: 'workspace',
      workspaceId: DEMO_WS_DELETED,
      locale: 'zh-CN'
    })
    assert.equal(wsDeleted.ok, false)
    assert.ok(wsDeleted.error?.includes('old-feature-pr1'))
    assert.equal(wsDeleted.error?.includes('selector_not_found'), false)
    assert.equal(wsDeleted.error?.includes('Invalid input'), false)
    assert.equal(host.callsOf('workspace.open').length, prevOpenCount)

    // 3. Multi-Worker PTY step in background workspace: opens workspace FIRST, resolves live terminal via sessionId, then focuses exact terminal!
    callSequence.length = 0
    focusedWs = 'folder:ws-home'
    const ptyStep = await worker.request('graph.navigate', {
      kind: 'terminal',
      workspaceId: DEMO_WS_FRONTEND,
      terminalId: 'term-old-before-reconnect',
      dispatchId: 'ctx_fe_step_2',
      sessionId: 'sess-frontend-live',
      stepIndex: 2,
      stepTitle: '前端列表渲染改造',
      sameSessionStepCount: 5,
      locale: 'zh-CN'
    })
    assert.equal(ptyStep.ok, true)
    assert.equal(ptyStep.mode, 'terminal_focused')
    assert.equal(ptyStep.terminalId, 'term-live-frontend-2')
    assert.equal(ptyStep.stepKeyword, '前端列表渲染改造')
    assert.ok(ptyStep.message?.includes('第 #2 轮'))
    assert.ok(ptyStep.message?.includes('Host API 1.11'))
    assert.deepEqual(callSequence, [
      `workspace.open:${DEMO_WS_FRONTEND}`,
      'terminal.focus:term-live-frontend-2'
    ])

    // 4. Structured Chat Worker (single-session 12-round Step #11): NEVER calls terminal.focus with structworker_...,
    //    opens exact workspace and explains Host API 1.11 boundary honestly!
    callSequence.length = 0
    const chatStep = await worker.request('graph.navigate', {
      kind: 'terminal',
      workspaceId: DEMO_WS_BACKEND,
      terminalId: 'structworker_11111111-2222-4333-8444-555555555555',
      paneKey:
        'structured-agent-session-aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee:99999999-8888-4777-8666-555555555555',
      dispatchId: 'ctx_demo_step11',
      sessionId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
      stepIndex: 11,
      stepTitle: 'Step 2 逐行硬审打回：消除 OrderSyncService 7 处双轨重复分支 + 3 …',
      sameSessionStepCount: 12,
      locale: 'zh-CN'
    })
    assert.equal(chatStep.ok, true)
    assert.equal(chatStep.mode, 'chat_worker_workspace_opened')
    assert.equal(chatStep.workspaceId, DEMO_WS_BACKEND)
    assert.ok(chatStep.stepKeyword && chatStep.stepKeyword.length > 0)
    assert.ok(chatStep.message?.includes('第 #11 轮'))
    assert.ok(chatStep.message?.includes('Host API 1.11'))
    assert.deepEqual(callSequence, [`workspace.open:${DEMO_WS_BACKEND}`])

    // 5. Stale PTY terminal gracefully falls back to workspace.open
    callSequence.length = 0
    focusedWs = DEMO_WS_BACKEND
    const stalePty = await worker.request('graph.navigate', {
      kind: 'terminal',
      workspaceId: DEMO_WS_BACKEND,
      terminalId: 'term-stale-dead',
      stepIndex: 1,
      locale: 'en'
    })
    assert.equal(stalePty.ok, true)
    assert.equal(stalePty.mode, 'terminal_fallback_workspace_opened')
    assert.ok(stalePty.message?.includes('Original terminal closed'))

    // 6. Zero Host API refusals across the entire run!
    assert.deepEqual(worker.refusals, [])
  } finally {
    await worker.deactivate()
  }
})

test('v1.3.1 collector tags missing historical Git worktrees as workspaceAvailable: false and preserves real task spec', async () => {
  env = createRichFixtureEnv()
  // Rewrite fixture dispatches to realistic <uuid>::<path> worktree IDs (1 live, 1 removed) and real task spec
  {
    const db = new DatabaseSync(env.paths.orchestrationDb)
    db.prepare(`UPDATE worker_dispatches SET worktree_id = ? WHERE dispatch_id = 'ctx-w1'`).run(
      DEMO_WS_BACKEND
    )
    db.prepare(`UPDATE worker_dispatches SET worktree_id = ? WHERE dispatch_id = 'ctx-w2'`).run(
      DEMO_WS_DELETED
    )
    db.prepare(`UPDATE worker_terminal_resources SET worktree_id = ? WHERE owner_dispatch_id = 'ctx-w2'`).run(
      DEMO_WS_DELETED
    )
    db.prepare(`UPDATE tasks SET spec = ? WHERE id = 'task-w1'`).run(
      '# Step 1 批查优化方案（仅限同步链路）\n\n详情正文'
    )
    db.close()
  }

  const data = await collectLocalBotData({
    paths: env.paths,
    workspaces: [
      {
        id: DEMO_WS_BACKEND,
        kind: 'worktree',
        path: '/mock/workspaces/demo-api/sync-opt',
        name: 'sync-opt'
      }
    ],
    workspaceListComplete: true
  })
  const dLive = data.dispatches.find((d) => d.dispatchId === 'ctx-w1')
  const dDeleted = data.dispatches.find((d) => d.dispatchId === 'ctx-w2')
  assert.equal(dLive?.worktreeMissing, undefined)
  assert.equal(dDeleted?.worktreeMissing, true)
  assert.ok(dLive?.taskDescription?.includes('Step 1 批查优化方案'))

  const snap = buildGraphSnapshot(data, { range: 'all', revision: 1 })
  const workerNodes = Object.values(snap.taskGraphs)
    .flatMap((tg) => tg.nodes)
    .filter((n) => n.kind === 'worker')
  const liveNode = workerNodes.find((n) => n.dispatchId === 'ctx-w1')
  const deletedNode = workerNodes.find((n) => n.dispatchId === 'ctx-w2')
  assert.ok(liveNode)
  assert.ok(deletedNode)
  assert.equal(liveNode.workspaceAvailable, undefined)
  assert.equal(liveNode.stepLocateKeyword, 'Step 1 批查优化方案（仅限同步链路）')
  assert.equal(deletedNode.workspaceAvailable, false)
  assert.ok(
    workerNodes.some((n) => Boolean(n.paneKey)),
    'Worker nodes must preserve paneKey from orchestration.db'
  )

  // Verify manifest version bumped to 1.3.1 with exact zero-new-permission 5 capabilities
  const manifest = JSON.parse(readFileSync(join(REPO_ROOT, 'orca-plugin.json'), 'utf8')) as {
    version: string
    capabilities: Array<{ kind: string }>
    contributes: { statusBarItems: Array<{ id: string; alignment?: string }> }
  }
  assert.equal(manifest.version, '1.3.1')
  assert.deepEqual(
    manifest.capabilities.map((c) => c.kind),
    ['workspace:read', 'workspace:write', 'agent:read', 'notifications:show', 'storage:own']
  )
  assert.equal(manifest.contributes.statusBarItems.length, 1)
  assert.equal(manifest.contributes.statusBarItems[0]?.alignment, 'left')
})
