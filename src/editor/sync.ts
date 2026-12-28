import type { BotGraphDocument } from '../protocol.ts'

export const DEFAULT_BOTGRAPH_DOC: BotGraphDocument = {
  kind: 'bot-task-graph',
  version: 1,
  mode: 'live'
}

export function decodeBotGraphDoc(rawText: string): BotGraphDocument {
  const trimmed = rawText.trim()
  if (!trimmed) return { ...DEFAULT_BOTGRAPH_DOC }
  try {
    const parsed = JSON.parse(trimmed) as Partial<BotGraphDocument>
    if (parsed && typeof parsed === 'object') {
      return {
        kind: 'bot-task-graph',
        version: typeof parsed.version === 'number' ? parsed.version : 1,
        mode: parsed.mode === 'snapshot' ? 'snapshot' : 'live',
        view: parsed.view === 'task' ? 'task' : parsed.view === 'overview' ? 'overview' : undefined,
        range: parsed.range,
        themeOverride:
          parsed.themeOverride === 'dark' || parsed.themeOverride === 'light'
            ? parsed.themeOverride
            : undefined,
        activeTaskId: parsed.activeTaskId,
        focusNodeId: parsed.focusNodeId,
        focusBotId: parsed.focusBotId,
        selectedNodeId: parsed.selectedNodeId,
        snapshot: parsed.snapshot
      }
    }
  } catch {
    // fallback to live default if anchor file is empty or malformed
  }
  return { ...DEFAULT_BOTGRAPH_DOC }
}

export function encodeBotGraphDoc(doc: BotGraphDocument): string {
  return `${JSON.stringify(doc, null, 2)}\n`
}

export function mergeBotGraphDoc(
  base: BotGraphDocument,
  outside: BotGraphDocument,
  mine: BotGraphDocument
): BotGraphDocument {
  if (JSON.stringify(mine) === JSON.stringify(base)) return outside
  if (JSON.stringify(outside) === JSON.stringify(base)) return mine
  return {
    ...outside,
    view: mine.view ?? outside.view,
    range: mine.range ?? outside.range,
    activeTaskId: mine.activeTaskId ?? outside.activeTaskId,
    focusBotId: mine.focusBotId ?? outside.focusBotId,
    focusNodeId: mine.focusNodeId ?? outside.focusNodeId
  }
}

export function startDocumentSession() {
  const documentApi = orca.document
  if (!documentApi) {
    throw new Error('bot-task-graph canvas must run inside a custom editor frame')
  }
  return documentApi.session<BotGraphDocument>({
    decode: (content) =>
      content.kind === 'text' ? decodeBotGraphDoc(content.text) : { ...DEFAULT_BOTGRAPH_DOC },
    encode: (doc) => ({ kind: 'text', text: encodeBotGraphDoc(doc) }),
    merge: mergeBotGraphDoc
  })
}
