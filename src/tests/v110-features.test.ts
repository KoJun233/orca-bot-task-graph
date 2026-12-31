import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, assert, test } from 'orca/testing'
import { collectLocalBotData } from '../collector.ts'
import {
  buildExportFilename,
  buildReviewMarkdown,
  computeExportCanvasLayout,
  decodeDataUrlToArrayBuffer
} from '../editor/export.ts'
import {
  computeBoxesBounds,
  computeMinimapGeometry,
  MINIMAP_HEIGHT,
  MINIMAP_WIDTH,
  minimapPointToCamera,
  renderMinimapSvg,
  shouldShowMinimap
} from '../editor/minimap.ts'
import {
  classifyCanvasShortcut,
  computeCenterFlyCamera,
  isEditableTarget,
  pickNextAttentionTask
} from '../editor/shortcuts.ts'
import { buildGraphSnapshot } from '../graph-builder.ts'
import { layoutUnifiedCanvas, pickDefaultTaskId } from '../layout.ts'
import {
  crossRelationLabel,
  edgeKindLabel,
  formatRelativeTime,
  localizeActorLabel,
  localizeEdgeLabel,
  localizeTimelineSummary,
  nodeKindLabel,
  statusLabel,
  validateExternalHttpUrl
} from '../shared/format.ts'
import { GLOSSARY, lookupGlossary, REQUIRED_GLOSSARY_TERMS } from '../shared/glossary.ts'
import {
  formatEmptyQueryTitle,
  formatFilterHitSummary,
  formatIdleDividerLabel,
  formatTopbarStats,
  I18N_MESSAGES,
  normalizeLanguagePref,
  resolveLocale
} from '../shared/i18n.ts'
import { createRichFixtureEnv, type TestFixtureEnv } from './fixtures.ts'

const __dirname = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = join(__dirname, '..', '..')

let env: TestFixtureEnv | undefined

afterEach(() => {
  env?.cleanup()
  env = undefined
})

test('i18n dictionary maintains 100% zh-CN / en key parity, glossary bilingual coverage, and locale auto-detection', () => {
  const zhKeys = Object.keys(I18N_MESSAGES['zh-CN']).sort()
  const enKeys = Object.keys(I18N_MESSAGES.en).sort()
  assert.deepEqual(zhKeys, enKeys, 'zh-CN and en dictionaries must have identical key sets')

  for (const key of zhKeys as Array<keyof typeof I18N_MESSAGES['zh-CN']>) {
    assert.ok(I18N_MESSAGES['zh-CN'][key].trim().length > 0, `Empty zh-CN value for ${key}`)
    assert.ok(I18N_MESSAGES.en[key].trim().length > 0, `Empty en value for ${key}`)
  }

  // Locale resolution: zh* -> zh-CN, all others -> en, explicit overrides win
  assert.equal(normalizeLanguagePref('auto'), 'auto')
  assert.equal(normalizeLanguagePref('zh-CN'), 'zh-CN')
  assert.equal(normalizeLanguagePref('en'), 'en')
  assert.equal(normalizeLanguagePref('fr-FR'), 'auto')

  assert.equal(resolveLocale('auto', 'zh-CN'), 'zh-CN')
  assert.equal(resolveLocale('auto', 'zh-Hans-SG'), 'zh-CN')
  assert.equal(resolveLocale('auto', 'ZH'), 'zh-CN')
  assert.equal(resolveLocale('auto', 'en-US'), 'en')
  assert.equal(resolveLocale('auto', 'ja-JP'), 'en')
  assert.equal(resolveLocale('auto', ''), 'en')
  assert.equal(resolveLocale('auto', undefined), 'en')
  assert.equal(resolveLocale('zh-CN', 'en-US'), 'zh-CN')
  assert.equal(resolveLocale('en', 'zh-CN'), 'en')

  // Every glossary entry has complete English term & description, and English aliases resolve cleanly
  for (const [key, entry] of Object.entries(GLOSSARY)) {
    assert.ok(entry.termEn.trim().length > 0, `Missing termEn for glossary ${key}`)
    assert.ok(entry.descriptionEn.trim().length >= 16, `English description too short for ${key}`)
    const localized = lookupGlossary(key, 'en')
    assert.equal(localized?.key, key)
    assert.equal(localized?.term, entry.termEn)
    assert.equal(localized?.description, entry.descriptionEn)
  }
  for (const term of REQUIRED_GLOSSARY_TERMS) {
    assert.ok(lookupGlossary(term, 'en'))
  }
  assert.equal(lookupGlossary('Follow-up', 'en')?.key, '追派')
  assert.equal(lookupGlossary('Handoff · ReviewBot ×2', 'en')?.key, '派发')
  assert.equal(lookupGlossary('Sync-back', 'en')?.key, '回传同步')
  assert.equal(lookupGlossary('PR / MR', 'en')?.key, 'MR 产出')
  assert.equal(lookupGlossary('Q&A', 'en')?.key, '问答拍板')

  // Localized format helpers
  assert.equal(statusLabel('needs_you', 'en'), 'Needs you')
  assert.equal(statusLabel('working', 'en'), 'Running')
  assert.equal(crossRelationLabel('sync_back', 'en'), 'Sync-back')
  assert.equal(nodeKindLabel('milestone', 'link', undefined, 'en'), 'PR / MR')
  assert.equal(edgeKindLabel('sub_worker', 'en'), 'Sub-worker')
  assert.equal(localizeEdgeLabel('cross_bot_handoff', '派发 · ReviewBot ×2', 'en'), 'Handoff · ReviewBot ×2')
  assert.equal(localizeEdgeLabel('follow_up', '追派', 'en'), 'Follow-up')
  assert.equal(localizeActorLabel('主人', 'en'), 'Owner')
  assert.equal(localizeActorLabel('第 2 轮', 'en'), 'Step 2')
  assert.equal(
    localizeTimelineSummary({ kind: 'status', summary: '状态流转 working → done', actorLabel: 'Bot' }, 'en'),
    'Status working → done'
  )
  assert.equal(formatRelativeTime(1000, 121_000, 'en'), '2m ago')
  assert.equal(formatRelativeTime(1000, 121_000, 'zh-CN'), '2 分钟前')
  assert.equal(
    formatTopbarStats('en', {
      hasFacetOrSearch: false,
      visibleTaskCount: 1,
      taskedBotCount: 1,
      totalBotCount: 3,
      activeBotCount: 1
    }),
    '1 active Bot · 1 task'
  )
  assert.equal(
    formatFilterHitSummary('en', { visibleTaskCount: 2, taskedBotCount: 1, totalBotCount: 3 }),
    '2 tasks · 1 Bot'
  )
  assert.equal(formatIdleDividerLabel('en', 2, false), 'Idle Bots in range (2)')
  assert.equal(formatEmptyQueryTitle('en', 'oauth', true), 'No tasks match "oauth" with active filters')
})

test('Unified layout renders localized English labels and attaches cross-Bot hover metadata cleanly', async () => {
  env = createRichFixtureEnv()
  const data = await collectLocalBotData({ paths: env.paths })
  const snap = buildGraphSnapshot(data, { range: 'active_24h', nowMs: env.nowMs })
  const defaultTask = pickDefaultTaskId(snap)!

  const gEn = layoutUnifiedCanvas(snap, {
    expandedTaskIds: [defaultTask],
    locale: 'en'
  })

  assert.ok(gEn.bots.some((b) => b.summaryText.includes('running') || b.summaryText.includes('needs you')))
  assert.ok(gEn.bots.some((b) => b.isCollabLinked && b.summaryText === 'Linked'))
  const gEnNoCross = layoutUnifiedCanvas(snap, {
    expandedTaskIds: [defaultTask],
    showCrossBotLines: false,
    locale: 'en'
  })
  assert.ok(gEnNoCross.bots.some((b) => b.isIdle && b.summaryText === 'Idle'))
  const crossEdges = gEn.edges.filter((e) => e.category === 'cross_bot_corridor')
  assert.equal(crossEdges.length, 3)
  assert.ok(crossEdges.some((e) => e.label === 'Handoff'))
  assert.ok(crossEdges.some((e) => e.label === 'Sync-back'))
  assert.ok(crossEdges.some((e) => e.label === 'Question'))
  for (const ce of crossEdges) {
    assert.ok(ce.fromBotName && ce.toBotName, 'Cross-Bot edge must expose bot names for hover summary')
    assert.ok(Array.isArray(ce.relatedTaskIds), 'Cross-Bot edge must expose relatedTaskIds for hover spotlight')
  }
})

test('Minimap auto-hides when content fits inside viewport, auto-shows on overflow, and maps clicks to camera accurately', async () => {
  env = createRichFixtureEnv()
  const data = await collectLocalBotData({ paths: env.paths })
  const snap = buildGraphSnapshot(data, { range: 'active_24h', nowMs: env.nowMs })
  const g = layoutUnifiedCanvas(snap, { expandedTaskIds: ['item:item-101', 'item:item-102'] })

  const bounds = computeBoxesBounds(g.allBoxes)
  assert.ok(bounds && bounds.width > 400 && bounds.height > 200)

  // 1. Fits completely within viewport -> auto-hide (overflows === false)
  const fitScale = Math.min(1200 / (bounds.width + 120), 800 / (bounds.height + 120))
  const fitCam = {
    scale: fitScale,
    tx: 40 - bounds.minX * fitScale,
    ty: 40 - bounds.minY * fitScale
  }
  assert.equal(shouldShowMinimap(bounds, 1200, 800, fitCam), false)
  const geomFit = computeMinimapGeometry(g.allBoxes, 1200, 800, fitCam)
  assert.ok(geomFit)
  assert.equal(geomFit.overflows, false)

  // 2. Zoomed in so content overflows viewport -> auto-show (overflows === true)
  const zoomedCam = { scale: 1.35, tx: 20, ty: 20 }
  assert.equal(shouldShowMinimap(bounds, 1200, 800, zoomedCam), true)
  const geomZoom = computeMinimapGeometry(g.allBoxes, 1200, 800, zoomedCam)
  assert.ok(geomZoom)
  assert.equal(geomZoom.overflows, true)
  assert.equal(geomZoom.mapWidth, MINIMAP_WIDTH)
  assert.equal(geomZoom.mapHeight, MINIMAP_HEIGHT)
  assert.ok(geomZoom.viewportRect.x >= 2 && geomZoom.viewportRect.y >= 2)
  assert.ok(geomZoom.viewportRect.width >= 12 && geomZoom.viewportRect.height >= 10)

  // 3. Clicking a world point projected onto the minimap centers that exact world point in viewport
  const targetWorldX = bounds.minX + bounds.width * 0.7
  const targetWorldY = bounds.minY + bounds.height * 0.6
  const miniX = geomZoom.offsetX + targetWorldX * geomZoom.mapScale
  const miniY = geomZoom.offsetY + targetWorldY * geomZoom.mapScale
  const cam = minimapPointToCamera(miniX, miniY, geomZoom, 1200, 800, zoomedCam.scale, 0)
  const screenCenterX = cam.tx + targetWorldX * zoomedCam.scale
  const screenCenterY = cam.ty + targetWorldY * zoomedCam.scale
  assert.ok(Math.abs(screenCenterX - 600) < 0.01)
  assert.ok(Math.abs(screenCenterY - 400) < 0.01)

  // 4. SVG renderer produces valid SVG containing bands, bots, tasks, chain nodes, and viewport box
  const svg = renderMinimapSvg(g, geomZoom)
  assert.ok(svg.startsWith('<svg class="minimap-svg"'))
  assert.ok(svg.includes('mm-bot'))
  assert.ok(svg.includes('mm-task'))
  assert.ok(svg.includes('mm-chain'))
  assert.ok(svg.includes('mm-viewport-box'))
})

test('Keyboard shortcuts guard editable inputs, cycle needs_you before working, and compute centered fly-to camera', async () => {
  // Editable target guards
  assert.equal(isEditableTarget({ tagName: 'INPUT' }), true)
  assert.equal(isEditableTarget({ tagName: 'textarea' }), true)
  assert.equal(isEditableTarget({ tagName: 'SELECT' }), true)
  assert.equal(isEditableTarget({ tagName: 'DIV', isContentEditable: true }), true)
  assert.equal(isEditableTarget({ tagName: 'DIV', isContentEditable: false }), false)
  assert.equal(isEditableTarget({ tagName: 'BODY' }), false)

  // Shortcut classification
  assert.equal(classifyCanvasShortcut({ key: '/', target: { tagName: 'BODY' } }), 'focus_search')
  assert.equal(classifyCanvasShortcut({ key: 'n', target: { tagName: 'BODY' } }), 'next_attention')
  assert.equal(classifyCanvasShortcut({ key: 'N', target: { tagName: 'BODY' } }), 'next_attention')
  assert.equal(classifyCanvasShortcut({ key: 'f', target: { tagName: 'BODY' } }), 'fit_all')
  assert.equal(classifyCanvasShortcut({ key: '0', target: { tagName: 'BODY' } }), 'fit_all')
  assert.equal(classifyCanvasShortcut({ key: 'Escape', target: { tagName: 'INPUT' } }), 'escape')

  // Must NOT intercept single-letter shortcuts while typing or with Cmd/Ctrl/Alt modifiers
  assert.equal(classifyCanvasShortcut({ key: '/', target: { tagName: 'INPUT' } }), null)
  assert.equal(classifyCanvasShortcut({ key: 'n', target: { tagName: 'TEXTAREA' } }), null)
  assert.equal(classifyCanvasShortcut({ key: 'f', metaKey: true, target: { tagName: 'BODY' } }), null)
  assert.equal(classifyCanvasShortcut({ key: 'n', ctrlKey: true, target: { tagName: 'BODY' } }), null)

  // Attention cycling: prioritizes needs_you; falls back to working when none need attention
  env = createRichFixtureEnv()
  const data = await collectLocalBotData({ paths: env.paths })
  const snap = buildGraphSnapshot(data, { range: 'active_24h', nowMs: env.nowMs })
  const g = layoutUnifiedCanvas(snap)

  const pick1 = pickNextAttentionTask(g, null)
  assert.equal(pick1?.kind, 'needs_you')
  assert.equal(pick1?.task.itemNumber, 102)
  assert.equal(pick1?.index, 1)
  assert.equal(pick1?.total, 1)

  // Without needs_you, cycles working tasks
  const gWorkingOnly = { tasks: g.tasks.filter((t) => t.status !== 'needs_you') }
  const pick2 = pickNextAttentionTask(gWorkingOnly, null)
  assert.equal(pick2?.kind, 'working')
  assert.equal(pick2?.task.itemNumber, 101)

  // With only done/waiting tasks, returns null
  const gIdle = { tasks: g.tasks.filter((t) => t.status === 'done' || t.status === 'waiting') }
  assert.equal(pickNextAttentionTask(gIdle, null), null)

  // Centered fly-to camera centers target box cleanly accounting for inspector drawer inset
  const targetBox = { x: 400, y: 300, width: 262, height: 96 }
  const cam = computeCenterFlyCamera(targetBox, 1400, 860, 0.5, { drawerInset: 356 })
  const visibleW = 1400 - 356
  const cx = cam.tx + (targetBox.x + targetBox.width / 2) * cam.scale
  const cy = cam.ty + (targetBox.y + targetBox.height / 2) * cam.scale
  assert.ok(cam.scale >= 0.86 && cam.scale <= 1.08)
  assert.ok(Math.abs(cx - visibleW / 2) < 0.01)
  assert.ok(Math.abs(cy - 430) < 0.01)
})

test('validateExternalHttpUrl strictly permits http(s) URLs and rejects unsafe protocols', () => {
  const okHttps = validateExternalHttpUrl('https://github.com/acme/gateway/pull/142')
  assert.equal(okHttps.ok, true)
  if (okHttps.ok) {
    assert.equal(okHttps.displayHostPath, 'github.com/acme/gateway/pull/142')
  }
  const okHttp = validateExternalHttpUrl('  http://git.example.com/team/repo/-/merge_requests/9  ')
  assert.equal(okHttp.ok, true)

  for (const unsafe of [
    'javascript:alert(1)',
    'file:///etc/passwd',
    'data:text/html,<h1>x</h1>',
    'mailto:ops@example.com',
    'ftp://example.com/file',
    'vbscript:msgbox(1)'
  ]) {
    const res = validateExternalHttpUrl(unsafe)
    assert.equal(res.ok, false, `Must reject protocol: ${unsafe}`)
    if (!res.ok) assert.equal(res.reason, 'disallowed_protocol')
  }

  assert.equal(validateExternalHttpUrl('').ok, false)
  assert.equal(validateExternalHttpUrl('not a url').ok, false)
})

test('buildReviewMarkdown & PNG export utilities generate complete bilingual reports and binary buffers', async () => {
  env = createRichFixtureEnv()
  const data = await collectLocalBotData({ paths: env.paths })
  const snap = buildGraphSnapshot(data, { range: 'active_24h', nowMs: env.nowMs })
  const gZh = layoutUnifiedCanvas(snap, { expandedTaskIds: ['item:item-101'], locale: 'zh-CN' })
  const gEn = layoutUnifiedCanvas(snap, { expandedTaskIds: ['item:item-101'], locale: 'en' })

  const mdZh = buildReviewMarkdown(snap, gZh, {
    locale: 'zh-CN',
    range: 'active_24h',
    searchQuery: '网关',
    exportedAt: env.nowMs
  })
  assert.ok(mdZh.includes('# Bot 任务图谱复盘报告'))
  assert.ok(mdZh.includes('## 总览统计'))
  assert.ok(mdZh.includes('## 按 Bot 分组任务明细'))
  assert.ok(mdZh.includes('## 跨 Bot 协作汇总'))
  assert.ok(mdZh.includes('#101 实现 GraphQL 缓存网关并支持路由转发'))
  assert.ok(mdZh.includes('https://git.example.com/acme/demo-gateway/-/merge_requests/42'))
  assert.ok(mdZh.includes('决策问答结论'))

  const mdEn = buildReviewMarkdown(snap, gEn, {
    locale: 'en',
    range: 'active_24h',
    filterState: {
      statuses: ['working'],
      botIds: [],
      features: ['has_mr'],
      hideIdleBots: true
    },
    exportedAt: env.nowMs
  })
  assert.ok(mdEn.includes('# Bot Task Graph Review'))
  assert.ok(mdEn.includes('## Overview'))
  assert.ok(mdEn.includes('## Tasks by Bot'))
  assert.ok(mdEn.includes('## Cross-Bot Collaborations'))
  assert.ok(mdEn.includes('PR / MR & Links'))
  assert.ok(mdEn.includes('Status=Running'))

  // Export filenames & binary DataURL decoding & HiDPI layout bounds
  assert.match(buildExportFilename('png', env.nowMs), /^bot-task-graph-\d{8}-\d{4}\.png$/)
  assert.match(buildExportFilename('md', env.nowMs), /^bot-task-graph-\d{8}-\d{4}\.md$/)

  const sampleBytes = decodeDataUrlToArrayBuffer('data:image/png;base64,iVBORw0KGgo=')
  const view = new Uint8Array(sampleBytes)
  assert.equal(view[0], 0x89)
  assert.equal(view[1], 0x50) // 'P'
  assert.equal(view[2], 0x4e) // 'N'
  assert.equal(view[3], 0x47) // 'G'

  const layout2x = computeExportCanvasLayout(gEn, 2)
  assert.equal(layout2x.dpr, 2)
  assert.equal(layout2x.pixelWidth, layout2x.logicalWidth * 2)
  assert.equal(layout2x.pixelHeight, layout2x.logicalHeight * 2)

  // Oversized graph clamps DPR safely to <= 8192px
  const hugeLayout = computeExportCanvasLayout({ bounds: { width: 6000, height: 2000 } }, 2)
  assert.ok(hugeLayout.pixelWidth <= 8192)
  assert.ok(hugeLayout.pixelHeight <= 8192)
})

test('manifest keeps exact zero-new-permission contract and canvas HTML wires controls cleanly', () => {
  const manifest = JSON.parse(readFileSync(join(REPO_ROOT, 'orca-plugin.json'), 'utf8')) as {
    version: string
    manifestVersion: number
    execution: string
    license: string
    publisher?: string
    capabilities: Array<{ kind: string }>
    contributes: {
      statusBarItems: Array<{ id: string }>
      keybindings: Array<{ key: string }>
    }
  }
  assert.equal(manifest.version, '1.3.1')
  assert.equal(manifest.manifestVersion, 2)
  assert.equal(manifest.execution, 'trusted-worker')
  assert.equal(manifest.license, 'MIT')
  assert.equal('publisher' in manifest, false)
  assert.deepEqual(
    manifest.capabilities.map((c) => c.kind),
    ['workspace:read', 'workspace:write', 'agent:read', 'notifications:show', 'storage:own']
  )
  assert.equal(manifest.contributes.statusBarItems.length, 1)
  assert.equal(manifest.contributes.keybindings[0]?.key, 'Mod+Shift+B')

  const html = readFileSync(join(REPO_ROOT, 'src/editor/canvas.html'), 'utf8')
  assert.ok(html.includes('id="language-segment"'))
  assert.ok(html.includes('id="btn-export-png"'))
  assert.ok(html.includes('id="btn-export-md"'))
  assert.ok(html.includes('id="minimap"'))
  assert.ok(html.includes('id="btn-minimap-toggle"'))
  assert.ok(html.includes('id="btg-cross-popover"'))
  assert.ok(html.includes('id="btg-toast"'))
})
