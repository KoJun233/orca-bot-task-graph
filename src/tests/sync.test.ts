import { assert, mockEditorHost, test } from 'orca/testing'
import { decodeBotGraphDoc, startDocumentSession } from '../editor/sync.ts'

test('decodeBotGraphDoc handles live marker, task/topology views, legacy overview mapping, and snapshot documents cleanly', () => {
  assert.deepEqual(decodeBotGraphDoc(''), {
    kind: 'bot-task-graph',
    version: 1,
    mode: 'live'
  })

  const live = decodeBotGraphDoc(
    '{"kind":"bot-task-graph","version":1,"view":"task","range":"7d","activeTaskId":"item:item-101","sidebarCollapsed":true,"pinnedTooltipTerm":"追派","previewQaNodeId":"qa:1:e10","workerGrouping":"flat","wrapMode":"viewport","qaDisplay":"expanded","showDisplaySettings":true}'
  )
  assert.equal(live.mode, 'live')
  assert.equal(live.view, 'task')
  assert.equal(live.range, '7d')
  assert.equal(live.activeTaskId, 'item:item-101')
  assert.equal(live.sidebarCollapsed, true)
  assert.equal(live.pinnedTooltipTerm, '追派')
  assert.equal(live.previewQaNodeId, 'qa:1:e10')
  assert.equal(live.workerGrouping, 'flat')
  assert.equal(live.wrapMode, 'viewport')
  assert.equal(live.qaDisplay, 'expanded')
  assert.equal(live.showDisplaySettings, true)

  const topo = decodeBotGraphDoc('{"kind":"bot-task-graph","version":1,"view":"topology"}')
  assert.equal(topo.view, 'topology')

  const legacyOverview = decodeBotGraphDoc('{"kind":"bot-task-graph","version":1,"view":"overview"}')
  assert.equal(legacyOverview.view, 'topology')

  const noneWrap = decodeBotGraphDoc(
    '{"kind":"bot-task-graph","version":1,"range":"30d","wrapMode":"none","expandedTaskIds":["item:1","item:2"],"collapsedBotIds":["bot-idle"],"showCrossBotLines":false,"showFilterPopover":true,"filterStatuses":["working","done","invalid"],"filterBotIds":["bot-api"],"filterFeatures":["has_mr","has_qa","bogus"],"hideIdleBots":true,"searchQuery":"网关","fitMode":"all"}'
  )
  assert.equal(noneWrap.range, '30d')
  assert.equal(noneWrap.wrapMode, 'none')
  assert.deepEqual(noneWrap.expandedTaskIds, ['item:1', 'item:2'])
  assert.deepEqual(noneWrap.collapsedBotIds, ['bot-idle'])
  assert.equal(noneWrap.showCrossBotLines, false)
  assert.equal(noneWrap.showFilterPopover, true)
  assert.deepEqual(noneWrap.filterStatuses, ['working', 'done'])
  assert.deepEqual(noneWrap.filterBotIds, ['bot-api'])
  assert.deepEqual(noneWrap.filterFeatures, ['has_mr', 'has_qa'])
  assert.equal(noneWrap.hideIdleBots, true)
  assert.equal(noneWrap.searchQuery, '网关')
  assert.equal(noneWrap.fitMode, 'all')

  const todayRange = decodeBotGraphDoc('{"kind":"bot-task-graph","version":1,"range":"today"}')
  assert.equal(todayRange.range, 'today')

  const badRange = decodeBotGraphDoc('{"kind":"bot-task-graph","version":1,"range":"999d"}')
  assert.equal(badRange.range, undefined)

  const invalid = decodeBotGraphDoc('{not-json')
  assert.equal(invalid.mode, 'live')
})

test('startDocumentSession syncs .botgraph document and merges concurrent writes cleanly', async () => {
  const host = mockEditorHost({
    text: '{"kind":"bot-task-graph","version":1,"mode":"live"}'
  })
  try {
    const session = await startDocumentSession()
    assert.equal(session.value.kind, 'bot-task-graph')
    assert.equal(session.value.mode, 'live')

    session.change({ ...session.value, range: '7d' })
    host.replace('{"kind":"bot-task-graph","version":1,"mode":"live","focusBotId":"bot-api"}')
    await host.flush()

    const saved = JSON.parse(host.text ?? '{}') as { range?: string; focusBotId?: string }
    assert.equal(saved.range, '7d')
    assert.equal(saved.focusBotId, 'bot-api')
    session.dispose()
  } finally {
    host.dispose()
  }
})
