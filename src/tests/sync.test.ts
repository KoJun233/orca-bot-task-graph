import { assert, mockEditorHost, test } from 'orca/testing'
import { decodeBotGraphDoc, startDocumentSession } from '../editor/sync.ts'

test('decodeBotGraphDoc handles live marker, empty text, and snapshot documents cleanly', () => {
  assert.deepEqual(decodeBotGraphDoc(''), {
    kind: 'bot-task-graph',
    version: 1,
    mode: 'live'
  })

  const live = decodeBotGraphDoc(
    '{"kind":"bot-task-graph","version":1,"view":"task","range":"7d","activeTaskId":"item:item-101"}'
  )
  assert.equal(live.mode, 'live')
  assert.equal(live.view, 'task')
  assert.equal(live.range, '7d')
  assert.equal(live.activeTaskId, 'item:item-101')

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
