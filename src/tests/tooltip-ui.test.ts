import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { assert, test } from 'orca/testing'
import {
  DEFAULT_DISPLAY_PREFS,
  DISPLAY_PREFS_STORAGE_KEY,
  isDefaultDisplayPrefs,
  loadDisplayPrefs,
  normalizeDisplayPrefs,
  saveDisplayPrefs
} from '../editor/display-prefs.ts'
import {
  countActiveFilters,
  createDefaultFilterState,
  FILTER_STATE_STORAGE_KEY,
  hasAnyActiveCriteria,
  isDefaultFilterState,
  loadFilterState,
  normalizeFilterState,
  pruneFilterBotIds,
  saveFilterState
} from '../editor/filter-state.ts'
import {
  createQaPopoverController,
  formatQaCompactLabel,
  formatQaHoverAnswer,
  renderQaOverviewHtml
} from '../editor/qa-popover.ts'
import {
  createTooltipController,
  renderHelpDot,
  renderHtmlEdgePill,
  renderLegendBarHtml
} from '../editor/tooltip-ui.ts'
import type { GraphNode } from '../protocol.ts'
import { GLOSSARY } from '../shared/glossary.ts'

const __dirname = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = join(__dirname, '..', '..')

// ==================== Lightweight W3C-Compatible DOM Harness (Plain Node) ====================

interface ListenerEntry {
  fn: (ev: MiniEvent) => void
  capture: boolean
}

class MiniClassList {
  private set = new Set<string>()
  constructor(initial = '') {
    for (const token of initial.split(/\s+/).filter(Boolean)) {
      this.set.add(token)
    }
  }
  add(...tokens: string[]): void {
    for (const t of tokens) if (t) this.set.add(t)
  }
  remove(...tokens: string[]): void {
    for (const t of tokens) this.set.delete(t)
  }
  contains(token: string): boolean {
    return this.set.has(token)
  }
  toggle(token: string, force?: boolean): boolean {
    const next = force === undefined ? !this.set.has(token) : force
    if (next) this.set.add(token)
    else this.set.delete(token)
    return next
  }
}

class MiniEvent {
  type: string
  bubbles: boolean
  target: MiniNode | null = null
  currentTarget: MiniNode | null = null
  relatedTarget: MiniNode | null = null
  key: string
  defaultPrevented = false
  propagationStopped = false

  constructor(
    type: string,
    init: { bubbles?: boolean; relatedTarget?: MiniNode | null; key?: string } = {}
  ) {
    this.type = type
    this.bubbles = init.bubbles ?? true
    this.relatedTarget = init.relatedTarget ?? null
    this.key = init.key ?? ''
  }

  stopPropagation(): void {
    this.propagationStopped = true
  }

  preventDefault(): void {
    this.defaultPrevented = true
  }
}

class MiniNode {
  parentElement: MiniElement | null = null
  parentNode: MiniNode | null = null
  children: MiniElement[] = []
  private listeners = new Map<string, ListenerEntry[]>()

  addEventListener(
    type: string,
    fn: (ev: MiniEvent) => void,
    options?: boolean | { capture?: boolean }
  ): void {
    const capture = typeof options === 'boolean' ? options : Boolean(options?.capture)
    const arr = this.listeners.get(type) ?? []
    arr.push({ fn, capture })
    this.listeners.set(type, arr)
  }

  removeEventListener(
    type: string,
    fn: (ev: MiniEvent) => void,
    options?: boolean | { capture?: boolean }
  ): void {
    const capture = typeof options === 'boolean' ? options : Boolean(options?.capture)
    const arr = this.listeners.get(type)
    if (!arr) return
    this.listeners.set(
      type,
      arr.filter((e) => !(e.fn === fn && e.capture === capture))
    )
  }

  appendChild(child: MiniElement): MiniElement {
    child.parentNode = this
    child.parentElement = this instanceof MiniElement ? this : null
    this.children.push(child)
    return child
  }

  dispatchEvent(ev: MiniEvent): boolean {
    ev.target = this
    const chain: MiniNode[] = []
    let curr: MiniNode | null = this
    while (curr) {
      chain.push(curr)
      curr = curr.parentNode
    }
    const ancestorsTopDown = chain.slice(1).reverse()

    // 1. Capture phase (ancestors top-down)
    for (const node of ancestorsTopDown) {
      if (ev.propagationStopped) break
      node.invokeListeners(ev, true)
    }

    // 2. Target phase
    if (!ev.propagationStopped) {
      this.invokeListeners(ev, true)
      if (!ev.propagationStopped) {
        this.invokeListeners(ev, false)
      }
    }

    // 3. Bubble phase (ancestors bottom-up)
    if (ev.bubbles) {
      for (const node of chain.slice(1)) {
        if (ev.propagationStopped) break
        node.invokeListeners(ev, false)
      }
    }

    return !ev.defaultPrevented
  }

  private invokeListeners(ev: MiniEvent, capture: boolean): void {
    const entries = [...(this.listeners.get(ev.type) ?? [])]
    ev.currentTarget = this
    for (const entry of entries) {
      if (entry.capture === capture) {
        entry.fn(ev)
      }
    }
  }

  querySelector(selector: string): MiniElement | null {
    return this.querySelectorAll(selector)[0] ?? null
  }

  querySelectorAll(selector: string): MiniElement[] {
    const out: MiniElement[] = []
    const walk = (nodes: MiniElement[]): void => {
      for (const el of nodes) {
        if (el.matches(selector)) out.push(el)
        walk(el.children)
      }
    }
    walk(this.children)
    return out
  }
}

class MiniElement extends MiniNode {
  tagName: string
  id = ''
  classList: MiniClassList
  attributes = new Map<string, string>()
  dataset: Record<string, string> = {}
  style: Record<string, string> = {}
  textContent = ''
  offsetWidth = 240
  rect = { left: 320, top: 240, right: 390, bottom: 262, width: 70, height: 22 }

  constructor(tagName: string, attrs: Record<string, string> = {}) {
    super()
    this.tagName = tagName.toUpperCase()
    this.classList = new MiniClassList(attrs.class ?? '')
    for (const [k, v] of Object.entries(attrs)) {
      this.setAttribute(k, v)
    }
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value)
    if (name === 'id') this.id = value
    if (name === 'class') this.classList = new MiniClassList(value)
    if (name.startsWith('data-')) {
      const camel = name
        .slice(5)
        .replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase())
      this.dataset[camel] = value
    }
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null
  }

  getBoundingClientRect(): {
    left: number
    top: number
    right: number
    bottom: number
    width: number
    height: number
  } {
    return { ...this.rect }
  }

  matches(selectorList: string): boolean {
    return selectorList
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .some((sel) => this.matchesChain(sel))
  }

  private matchesChain(selector: string): boolean {
    const parts: string[] = []
    let buf = ''
    let bracketDepth = 0
    for (const ch of selector) {
      if (ch === '[') bracketDepth += 1
      else if (ch === ']') bracketDepth = Math.max(0, bracketDepth - 1)
      if (/\s/.test(ch) && bracketDepth === 0) {
        if (buf) {
          parts.push(buf)
          buf = ''
        }
      } else {
        buf += ch
      }
    }
    if (buf) parts.push(buf)
    if (parts.length === 0) return false
    if (!this.matchesSingle(parts[parts.length - 1])) return false
    let curr = this.parentElement
    for (let i = parts.length - 2; i >= 0; i -= 1) {
      while (curr && !curr.matchesSingle(parts[i])) {
        curr = curr.parentElement
      }
      if (!curr) return false
      curr = curr.parentElement
    }
    return true
  }

  private matchesSingle(selector: string): boolean {
    let rest = selector
    const tagMatch = rest.match(/^[a-zA-Z][a-zA-Z0-9-]*/)
    if (tagMatch) {
      if (this.tagName !== tagMatch[0].toUpperCase()) return false
      rest = rest.slice(tagMatch[0].length)
    }

    const tokenRe = /(#[\w-]+)|(\.[\w-]+)|(\[([^\]]+)\])/g
    let consumed = 0
    let m: RegExpExecArray | null
    while ((m = tokenRe.exec(rest)) !== null) {
      consumed += m[0].length
      if (m[1]) {
        if (this.id !== m[1].slice(1)) return false
      } else if (m[2]) {
        if (!this.classList.contains(m[2].slice(1))) return false
      } else if (m[4]) {
        const eqIdx = m[4].indexOf('=')
        if (eqIdx === -1) {
          if (!this.attributes.has(m[4].trim())) return false
        } else {
          const attrName = m[4].slice(0, eqIdx).trim()
          const rawVal = m[4].slice(eqIdx + 1).trim()
          const expected = rawVal.replace(/^["']|["']$/g, '').replace(/\\(.)/g, '$1')
          if (this.getAttribute(attrName) !== expected) return false
        }
      }
    }
    return consumed === rest.length
  }

  closest(selector: string): MiniElement | null {
    let curr: MiniElement | null = this
    while (curr) {
      if (curr.matches(selector)) return curr
      curr = curr.parentElement
    }
    return null
  }
}

class MiniDocument extends MiniNode {
  documentElement: MiniElement
  body: MiniElement
  constructor() {
    super()
    this.documentElement = new MiniElement('html')
    this.body = new MiniElement('body')
    this.appendChild(this.documentElement)
    this.documentElement.appendChild(this.body)
  }
}

function unescapeHtmlEntities(str: string): string {
  return str
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
}

function parseHtmlInto(parent: MiniElement, html: string): MiniElement[] {
  const created: MiniElement[] = []
  const stack: MiniElement[] = [parent]
  const tokenRe = /<(\/?)([a-zA-Z0-9-]+)([^>]*)>|([^<]+)/g
  let m: RegExpExecArray | null
  while ((m = tokenRe.exec(html)) !== null) {
    if (m[4] !== undefined) {
      const text = unescapeHtmlEntities(m[4]).trim()
      if (text && stack.length > 1) {
        const curr = stack[stack.length - 1]
        curr.textContent = curr.textContent ? `${curr.textContent} ${text}` : text
      }
      continue
    }
    const isClose = m[1] === '/'
    const tag = m[2]
    const rawAttrs = m[3] ?? ''
    if (isClose) {
      if (stack.length > 1) stack.pop()
      continue
    }
    const attrs: Record<string, string> = {}
    const attrRe = /([a-zA-Z0-9_-]+)(?:="([^"]*)")?/g
    let am: RegExpExecArray | null
    while ((am = attrRe.exec(rawAttrs)) !== null) {
      attrs[am[1]] = unescapeHtmlEntities(am[2] ?? '')
    }
    const el = new MiniElement(tag, attrs)
    const currParent = stack[stack.length - 1]
    currParent.appendChild(el)
    if (currParent === parent) created.push(el)
    if (!rawAttrs.trim().endsWith('/')) {
      stack.push(el)
    }
  }
  return created
}

function setupTooltipSandbox() {
  const doc = new MiniDocument()
  const viewport = new MiniElement('main', { id: 'viewport', class: 'viewport' })
  const stage = new MiniElement('div', { id: 'stage', class: 'stage' })
  const lanesLayer = new MiniElement('div', { id: 'lanes-layer', class: 'lanes-layer' })
  const edgesLayer = new MiniElement('svg', { id: 'edges-layer', class: 'edges-layer' })
  const nodesLayer = new MiniElement('div', { id: 'nodes-layer', class: 'nodes-layer' })
  const edgeLabelsLayer = new MiniElement('div', {
    id: 'edge-labels-layer',
    class: 'edge-labels-layer'
  })
  const legendBar = new MiniElement('div', { id: 'legend-bar', class: 'legend-bar' })
  const lifecycleStrip = new MiniElement('div', { id: 'lifecycle-strip', class: 'lifecycle-strip' })
  const inspector = new MiniElement('aside', { id: 'inspector', class: 'inspector' })

  const tooltipEl = new MiniElement('div', { id: 'btg-tooltip', class: 'btg-tooltip' })
  tooltipEl.rect = { left: 0, top: 0, right: 256, bottom: 72, width: 256, height: 72 }
  const tooltipDotEl = new MiniElement('span', { id: 'btg-tooltip-dot', class: 'btg-tooltip-dot' })
  const tooltipTitleEl = new MiniElement('span', {
    id: 'btg-tooltip-title',
    class: 'btg-tooltip-title'
  })
  const tooltipBodyEl = new MiniElement('div', {
    id: 'btg-tooltip-body',
    class: 'btg-tooltip-body'
  })
  tooltipEl.appendChild(tooltipDotEl)
  tooltipEl.appendChild(tooltipTitleEl)
  tooltipEl.appendChild(tooltipBodyEl)

  stage.appendChild(lanesLayer)
  stage.appendChild(edgesLayer)
  stage.appendChild(nodesLayer)
  stage.appendChild(edgeLabelsLayer)
  viewport.appendChild(stage)
  viewport.appendChild(legendBar)
  doc.body.appendChild(lifecycleStrip)
  doc.body.appendChild(viewport)
  doc.body.appendChild(inspector)
  doc.body.appendChild(tooltipEl)

  const controller = createTooltipController({
    doc: doc as unknown as Document,
    win: { innerWidth: 1440, innerHeight: 860 },
    tooltipEl: tooltipEl as unknown as HTMLElement,
    tooltipDotEl: tooltipDotEl as unknown as HTMLElement,
    tooltipTitleEl: tooltipTitleEl as unknown as HTMLElement,
    tooltipBodyEl: tooltipBodyEl as unknown as HTMLElement,
    getSearchContainers: () => [
      edgeLabelsLayer as unknown as Element,
      nodesLayer as unknown as Element,
      legendBar as unknown as Element
    ],
    stopPointerDownContainers: [
      edgeLabelsLayer as unknown as EventTarget,
      nodesLayer as unknown as EventTarget,
      legendBar as unknown as EventTarget,
      inspector as unknown as EventTarget
    ]
  })

  return {
    doc,
    viewport,
    stage,
    nodesLayer,
    edgeLabelsLayer,
    legendBar,
    lifecycleStrip,
    inspector,
    tooltipEl,
    tooltipTitleEl,
    tooltipBodyEl,
    controller
  }
}

// ==================== Tests ====================

test('HTML & CSS enforce CJK-first font stack, anti-aliasing, font-weight 500 titles, and non-blocking edge-labels layer', () => {
  const html = readFileSync(join(REPO_ROOT, 'src/editor/canvas.html'), 'utf8')
  const themeCss = readFileSync(join(REPO_ROOT, 'src/shared/theme.css'), 'utf8')
  const canvasCss = readFileSync(join(REPO_ROOT, 'src/editor/canvas.css'), 'utf8')

  // 1. HTML layer order: #edge-labels-layer sits AFTER #edges-layer and #nodes-layer inside #stage
  const edgesIdx = html.indexOf('id="edges-layer"')
  const nodesIdx = html.indexOf('id="nodes-layer"')
  const labelsIdx = html.indexOf('id="edge-labels-layer"')
  assert.ok(edgesIdx !== -1 && nodesIdx !== -1 && labelsIdx !== -1)
  assert.ok(edgesIdx < nodesIdx && nodesIdx < labelsIdx)

  // 2. CSS pointer-events & stacking order: containers pass events through, interactive pills/nodes opt in
  assert.match(
    canvasCss,
    /\.lanes-layer,\s*\.edges-layer,\s*\.nodes-layer,\s*\.edge-labels-layer\s*\{[^}]*pointer-events:\s*none;/s
  )
  const nodesZ = Number(canvasCss.match(/\.nodes-layer\s*\{[^}]*z-index:\s*(\d+);/s)?.[1] ?? 0)
  const labelsZ = Number(
    canvasCss.match(/\.edge-labels-layer\s*\{[^}]*z-index:\s*(\d+);/s)?.[1] ?? 0
  )
  assert.ok(labelsZ > nodesZ, `Expected .edge-labels-layer z-index (${labelsZ}) > .nodes-layer (${nodesZ})`)
  assert.match(canvasCss, /\.edge-label-pill\s*\{[^}]*pointer-events:\s*auto;[^}]*cursor:\s*help;/s)
  assert.match(canvasCss, /\.g-node\s*\{[^}]*pointer-events:\s*auto;/s)
  assert.match(canvasCss, /\.help-dot\s*\{[^}]*pointer-events:\s*auto;[^}]*cursor:\s*help;/s)

  // 3. CJK-first font stack placed BEFORE var(--orca-font-sans, sans-serif) + crisp font rendering
  assert.match(
    themeCss,
    /--btg-font-sans:\s*-apple-system,\s*BlinkMacSystemFont,\s*"SF Pro Text",\s*"PingFang SC",\s*"Hiragino Sans GB",\s*"Microsoft YaHei",\s*var\(--orca-font-sans,\s*sans-serif\);/
  )
  assert.match(themeCss, /-webkit-font-smoothing:\s*antialiased;/)
  assert.match(themeCss, /-moz-osx-font-smoothing:\s*grayscale;/)
  assert.match(themeCss, /text-rendering:\s*optimizeLegibility;/)
  assert.match(themeCss, /font-synthesis-weight:\s*none;/)

  // 4. Chinese Bot/task/node titles calibrated to weight 500 (no heavy 590/620/680 faux-bold)
  assert.match(canvasCss, /\.tree-bot-name\s*\{[^}]*font-weight:\s*500;/s)
  assert.match(canvasCss, /\.tree-task-title\s*\{[^}]*font-weight:\s*500;/s)
  assert.match(canvasCss, /\.node-title\s*\{[^}]*font-weight:\s*500;/s)

  // 5. v0.4.1 structural invariants: 100% full-canvas (no left sidebar, no dual-mode tabs),
  // 6 time ranges, composite filter popover, simplified 3-item display popover (old 3 radio groups removed),
  // focus-visible discipline (no orange focus ring on mouse click), and search clear button
  assert.equal(html.includes('id="sidebar"'), false, 'Left sidebar must be completely removed')
  assert.equal(html.includes('id="btn-toggle-sidebar"'), false, 'Sidebar toggle button must be removed')
  assert.equal(html.includes('id="mode-switch"'), false, 'Dual-view mode switcher must be removed')
  assert.ok(html.includes('id="range-segment"'))
  for (const r of ['active_24h', 'active', 'today', '7d', '30d', 'all']) {
    assert.ok(html.includes(`data-range="${r}"`), `Missing time range button: ${r}`)
  }
  assert.ok(html.includes('id="btn-filter"'))
  assert.ok(html.includes('id="filter-count-badge"'))
  assert.ok(html.includes('id="btn-quick-reset-filters"'))
  assert.ok(html.includes('id="filter-popover"'))
  assert.ok(html.includes('id="filter-status-chips"'))
  assert.ok(html.includes('id="filter-bot-chips"'))
  assert.ok(html.includes('id="filter-feature-chips"'))
  assert.ok(html.includes('id="btn-toggle-hide-idle"'))
  assert.ok(html.includes('id="filter-hit-summary"'))
  assert.ok(html.includes('id="btn-reset-all-filters"'))
  assert.ok(html.includes('id="search-input"'))
  assert.ok(html.includes('id="btn-clear-search"'))
  assert.ok(html.includes('id="btg-qa-popover"'))
  assert.ok(html.includes('id="display-settings-popover"'))
  // Old 3 display radio groups must be completely removed from display settings UI
  assert.equal(html.includes('data-worker-grouping='), false, 'Old worker-grouping UI must be removed')
  assert.equal(html.includes('data-qa-display='), false, 'Old qa-display UI must be removed')
  assert.equal(html.includes('data-wrap-mode='), false, 'Old wrap-mode UI must be removed')
  // Core display controls including inline glossary hints & bottom legend switches
  assert.ok(html.includes('id="btn-toggle-cross-bot"'))
  assert.ok(html.includes('id="btn-toggle-inline-hints"'))
  assert.ok(html.includes('id="btn-toggle-bottom-legend"'))
  assert.ok(html.includes('id="btn-keep-single-expanded"'))
  assert.ok(html.includes('id="btn-collapse-all-chains"'))
  assert.ok(html.includes('id="legend-bar" class="legend-bar is-collapsed"'))
  // Focus ring rules: suppress native click outline while preserving :focus-visible
  assert.match(themeCss, /button:focus:not\(:focus-visible\)/)
  assert.match(themeCss, /button:focus-visible/)
  assert.match(canvasCss, /\.topbar button:focus:not\(:focus-visible\)/)
  assert.match(canvasCss, /\.filter-popover\s*\{/)
  assert.match(canvasCss, /\.btg-qa-popover\s*\{[^}]*position:\s*fixed;[^}]*pointer-events:\s*none;/s)
  assert.match(canvasCss, /\.g-node\.kind-worker-container\s*\{/s)
  assert.match(canvasCss, /\.g-node\.kind-tree-bot\s*\{/s)
  assert.match(canvasCss, /\.g-node\.kind-tree-task\s*\{/s)
  assert.match(canvasCss, /\.inspector\s*\{[^}]*position:\s*absolute;/s)
})

test('Task graph edge label pill 「追派 ?」 (and 返工 / 子 Worker / Subagent) responds to mouseover, pointerover, and click without triggering pan', () => {
  const sb = setupTooltipSandbox()
  try {
    parseHtmlInto(
      sb.edgeLabelsLayer,
      [
        renderHtmlEdgePill({ edgeId: 'e-fu', label: '追派', kind: 'follow_up', labelX: 420, labelY: 220 }),
        renderHtmlEdgePill({ edgeId: 'e-rt', label: '返工', kind: 'retry', labelX: 420, labelY: 320 }),
        renderHtmlEdgePill({ edgeId: 'e-sw', label: '子 Worker', kind: 'sub_worker', labelX: 520, labelY: 320 }),
        renderHtmlEdgePill({ edgeId: 'e-sa', label: 'Subagent', kind: 'subagent', labelX: 620, labelY: 320 })
      ].join('')
    )

    let viewportPointerDowns = 0
    let viewportMouseDowns = 0
    let viewportClicks = 0
    sb.viewport.addEventListener('pointerdown', () => {
      viewportPointerDowns += 1
    })
    sb.viewport.addEventListener('mousedown', () => {
      viewportMouseDowns += 1
    })
    sb.viewport.addEventListener('click', () => {
      viewportClicks += 1
    })

    const followUpPill = sb.edgeLabelsLayer.querySelector('.edge-label-pill.kind-follow_up')
    assert.ok(followUpPill, 'Expected HTML edge-label-pill for 追派')
    const followUpHelpBtn = followUpPill.querySelector('.help-dot')
    const followUpLabelSpan = followUpPill.querySelector('.edge-pill-label')
    assert.ok(followUpHelpBtn, 'Expected ? button inside 追派 edge pill')
    assert.ok(followUpLabelSpan, 'Expected label span inside 追派 edge pill')

    // 1. mouseover on `?` button inside 追派 pill shows tooltip with exact glossary text
    followUpHelpBtn.dispatchEvent(new MiniEvent('mouseover'))
    assert.equal(sb.tooltipEl.classList.contains('visible'), true)
    assert.equal(sb.tooltipEl.getAttribute('aria-hidden'), 'false')
    assert.equal(sb.tooltipTitleEl.textContent, '追派')
    assert.equal(sb.tooltipBodyEl.textContent, GLOSSARY['追派'].description)

    // Leaving to empty viewport hides unpinned tooltip
    followUpHelpBtn.dispatchEvent(new MiniEvent('mouseout', { relatedTarget: sb.viewport }))
    assert.equal(sb.tooltipEl.classList.contains('visible'), false)

    // 2. pointerover on the text part of `追派` pill also opens the tooltip
    followUpLabelSpan.dispatchEvent(new MiniEvent('pointerover'))
    assert.equal(sb.tooltipEl.classList.contains('visible'), true)
    assert.equal(sb.tooltipTitleEl.textContent, '追派')
    assert.equal(sb.tooltipBodyEl.textContent, GLOSSARY['追派'].description)

    // 3. pointerdown + mousedown + click on `?` pins tooltip AND stops propagation so canvas never pans
    followUpHelpBtn.dispatchEvent(new MiniEvent('pointerdown'))
    followUpHelpBtn.dispatchEvent(new MiniEvent('mousedown'))
    followUpHelpBtn.dispatchEvent(new MiniEvent('click'))
    assert.equal(viewportPointerDowns, 0, 'pointerdown on 追派 ? must never reach #viewport')
    assert.equal(viewportMouseDowns, 0, 'mousedown on 追派 ? must never reach #viewport')
    assert.equal(viewportClicks, 0, 'click on 追派 ? must never leak to #viewport')
    assert.equal(sb.controller.isPinned(), true)
    assert.equal(followUpPill.classList.contains('pinned'), true)
    assert.equal(sb.tooltipEl.classList.contains('visible'), true)

    // Pinned tooltip stays open on mouseout, then unpins on second click
    followUpHelpBtn.dispatchEvent(new MiniEvent('mouseout', { relatedTarget: sb.viewport }))
    assert.equal(sb.tooltipEl.classList.contains('visible'), true)
    followUpHelpBtn.dispatchEvent(new MiniEvent('click'))
    assert.equal(sb.controller.isPinned(), false)
    assert.equal(sb.tooltipEl.classList.contains('visible'), false)

    // 4. Verify 返工 / 子 Worker / Subagent pills all work cleanly on mouseover
    for (const [cls, term] of [
      ['.kind-retry', '返工'],
      ['.kind-sub_worker', '子 Worker'],
      ['.kind-subagent', 'Subagent']
    ] as const) {
      const helpBtn = sb.edgeLabelsLayer.querySelector(`.edge-label-pill${cls} .help-dot`)
      assert.ok(helpBtn, `Missing ? button for ${term}`)
      helpBtn.dispatchEvent(new MiniEvent('mouseover'))
      assert.equal(sb.tooltipEl.classList.contains('visible'), true)
      assert.equal(sb.tooltipTitleEl.textContent, term)
      assert.equal(sb.tooltipBodyEl.textContent, GLOSSARY[term].description)
    }
  } finally {
    sb.controller.dispose()
  }
})

test('Global 2D topology edge pills 「派发 ?」「回传同步 ?」「问询 ?」 display tooltips on mouseover, pointerover, and click', () => {
  const sb = setupTooltipSandbox()
  try {
    parseHtmlInto(
      sb.edgeLabelsLayer,
      [
        renderHtmlEdgePill({
          edgeId: 'topo-handoff',
          label: '派发',
          kind: 'cross_bot_handoff',
          labelX: 340,
          labelY: 180
        }),
        renderHtmlEdgePill({
          edgeId: 'topo-sync',
          label: '回传同步',
          kind: 'cross_bot_sync',
          labelX: 340,
          labelY: 240
        }),
        renderHtmlEdgePill({
          edgeId: 'topo-q',
          label: '问询',
          kind: 'cross_bot_question',
          labelX: 640,
          labelY: 200
        })
      ].join('')
    )

    for (const [cls, term] of [
      ['.kind-cross_bot_handoff', '派发'],
      ['.kind-cross_bot_sync', '回传同步'],
      ['.kind-cross_bot_question', '问询']
    ] as const) {
      const helpBtn = sb.edgeLabelsLayer.querySelector(`.edge-label-pill${cls} .help-dot`)
      assert.ok(helpBtn, `Expected topology ? button for ${term}`)

      helpBtn.dispatchEvent(new MiniEvent('pointerover'))
      assert.equal(sb.tooltipEl.classList.contains('visible'), true)
      assert.equal(sb.tooltipTitleEl.textContent, term)
      assert.equal(sb.tooltipBodyEl.textContent, GLOSSARY[term].description)

      helpBtn.dispatchEvent(new MiniEvent('click'))
      assert.equal(sb.controller.isPinned(), true)
      assert.equal(sb.tooltipTitleEl.textContent, term)
      assert.equal(sb.tooltipBodyEl.textContent, GLOSSARY[term].description)

      // Unpin for next check
      helpBtn.dispatchEvent(new MiniEvent('click'))
      assert.equal(sb.controller.isPinned(), false)
    }

    // pinByTerm prefers #edge-labels-layer pill cleanly
    assert.equal(sb.controller.pinByTerm('回传同步', true), true)
    assert.equal(sb.tooltipEl.classList.contains('visible'), true)
    assert.equal(sb.tooltipTitleEl.textContent, '回传同步')
    assert.equal(sb.tooltipBodyEl.textContent, GLOSSARY['回传同步'].description)
  } finally {
    sb.controller.dispose()
  }
})

test('All `?` dots on node cards, lifecycle strip, legend bar, and inspector chips trigger tooltips without activating parent cards/buttons', () => {
  const sb = setupTooltipSandbox()
  try {
    // 1. Node card with Worker ? / 问答拍板 ? / MR 产出 ? / Subagent ? / 当前卡点 ?
    parseHtmlInto(
      sb.nodesLayer,
      `
      <div class="g-node" data-node-id="worker:w1">
        <span class="node-kind-row"><span>Worker</span>${renderHelpDot('Worker')}</span>
      </div>
      <div class="g-node kind-qa" data-node-id="qa:item-101:e501" data-qa-status="answered">
        <span class="node-kind-row qa-kind-row"><span>问答拍板</span>${renderHelpDot('问答拍板')}</span>
      </div>
      <div class="g-node" data-node-id="ms:link">
        <span class="node-kind-row"><span>MR 产出</span>${renderHelpDot('MR 产出')}</span>
      </div>
      <div class="g-node" data-node-id="sub:s1">
        <span class="node-kind-row"><span>Subagent</span>${renderHelpDot('Subagent')}</span>
      </div>
      <div class="g-node" data-node-id="ms:ny">
        <span class="node-kind-row"><span>当前卡点</span>${renderHelpDot('当前卡点')}</span>
      </div>
      `
    )
    // 2. Lifecycle strip pill
    parseHtmlInto(
      sb.lifecycleStrip,
      `<span class="lc-pill" data-state="blocked" data-term="待拍板">● 待拍板${renderHelpDot('待拍板')}</span>`
    )
    // 3. Legend bar items (including 问答拍板 ? and 追派 ?)
    parseHtmlInto(
      sb.legendBar,
      `<span class="legend-item">问答拍板${renderHelpDot('问答拍板')}</span><span class="legend-item">追派${renderHelpDot('追派')}</span>`
    )
    // 4. Inspector nested `.rel-chip` button containing a `?`
    parseHtmlInto(
      sb.inspector,
      `
      <button class="rel-chip" type="button" data-jump-node="worker:w2">
        <span class="rel-edge-tag">追派${renderHelpDot('追派')}</span>
      </button>
      <div class="meta-cell">
        <span class="meta-label">Dispatch ID${renderHelpDot('Dispatch ID')}</span>
      </div>
      `
    )

    let nodeCardClicks = 0
    sb.nodesLayer.addEventListener('click', () => {
      nodeCardClicks += 1
    })
    let inspectorChipClicks = 0
    const relChip = sb.inspector.querySelector('.rel-chip')!
    relChip.addEventListener('click', () => {
      inspectorChipClicks += 1
    })

    // Test every node card `?` dot (including 问答拍板 ?)
    for (const term of ['Worker', '问答拍板', 'MR 产出', 'Subagent', '当前卡点'] as const) {
      const dot = sb.nodesLayer.querySelector(`.help-dot[data-term="${term}"]`)
      assert.ok(dot, `Missing node card ? for ${term}`)
      dot.dispatchEvent(new MiniEvent('mouseover'))
      assert.equal(sb.tooltipEl.classList.contains('visible'), true)
      assert.equal(sb.tooltipTitleEl.textContent, term)
      assert.equal(sb.tooltipBodyEl.textContent, GLOSSARY[term].description)

      dot.dispatchEvent(new MiniEvent('click'))
      assert.equal(sb.controller.isPinned(), true)
      dot.dispatchEvent(new MiniEvent('click'))
    }
    assert.equal(nodeCardClicks, 0, 'Clicking ? inside a node card must never trigger node selection')

    // Test lifecycle strip `?`
    const lcDot = sb.lifecycleStrip.querySelector('.help-dot[data-term="待拍板"]')
    assert.ok(lcDot)
    lcDot.dispatchEvent(new MiniEvent('pointerover'))
    assert.equal(sb.tooltipTitleEl.textContent, '待拍板')
    assert.equal(sb.tooltipBodyEl.textContent, GLOSSARY['待拍板'].description)

    // Test legend bar `?` (both 问答拍板 ? and 追派 ?)
    const legQaDot = sb.legendBar.querySelector('.help-dot[data-term="问答拍板"]')
    assert.ok(legQaDot, 'Missing legend bar ? for 问答拍板')
    legQaDot.dispatchEvent(new MiniEvent('pointerover'))
    assert.equal(sb.tooltipEl.classList.contains('visible'), true)
    assert.equal(sb.tooltipTitleEl.textContent, '问答拍板')
    assert.equal(sb.tooltipBodyEl.textContent, GLOSSARY['问答拍板'].description)
    legQaDot.dispatchEvent(new MiniEvent('click'))
    assert.equal(sb.controller.isPinned(), true)
    legQaDot.dispatchEvent(new MiniEvent('click'))

    const legDot = sb.legendBar.querySelector('.help-dot[data-term="追派"]')
    assert.ok(legDot)
    legDot.dispatchEvent(new MiniEvent('mouseover'))
    assert.equal(sb.tooltipTitleEl.textContent, '追派')

    // Test inspector nested `?` inside `.rel-chip` button and `Dispatch ID` meta label
    const inspRelDot = relChip.querySelector('.help-dot[data-term="追派"]')
    assert.ok(inspRelDot)
    inspRelDot.dispatchEvent(new MiniEvent('click'))
    assert.equal(inspectorChipClicks, 0, 'Clicking ? inside inspector .rel-chip must never trigger chip jump')
    assert.equal(sb.tooltipEl.classList.contains('visible'), true)
    assert.equal(sb.tooltipTitleEl.textContent, '追派')
    inspRelDot.dispatchEvent(new MiniEvent('click'))

    const dispDot = sb.inspector.querySelector('.help-dot[data-term="Dispatch ID"]')
    assert.ok(dispDot)
    dispDot.dispatchEvent(new MiniEvent('mouseover'))
    assert.equal(sb.tooltipTitleEl.textContent, 'Dispatch ID')
    assert.equal(sb.tooltipBodyEl.textContent, GLOSSARY['Dispatch ID'].description)
  } finally {
    sb.controller.dispose()
  }
})

test('QA hover overview popover renders multi-round summary, clamps inside viewport, and hides immediately on click to open drawer', () => {
  // 1. Compact pill label formatting (P0-2: Amber owner decision upgraded from 问答 -> 拍板 / Decided)
  assert.deepEqual(formatQaCompactLabel('answered', 1), { text: '拍板' })
  assert.deepEqual(formatQaCompactLabel('answered', 2), { text: '拍板', countText: '×2' })
  assert.deepEqual(formatQaCompactLabel('answered', 1, 'en'), { text: 'Decided' })
  assert.deepEqual(formatQaCompactLabel('pending', 1), { text: '待拍板' })
  assert.deepEqual(formatQaCompactLabel('pending', 3), { text: '待拍板', countText: '×3' })

  // 2. Smart multi-select answer formatting (preserves plain text; cleanly strips duplicate prompt prefix)
  assert.equal(
    formatQaHoverAnswer({
      prompts: ['菜单权限存储模型采用极简 1 表还是若依标准 2 表?', '默认开放哪些菜单?'],
      answerText:
        '菜单权限存储模型采用极简 1 表还是若依标准 2 表? → 标准若依 2 表\n默认开放哪些菜单? → 9 项常规业务菜单'
    }),
    '1. 标准若依 2 表\n2. 9 项常规业务菜单'
  )
  assert.equal(
    formatQaHoverAnswer({
      prompts: ['MR !10 已创建，请确认?'],
      answerText: '接口权限 你做了么？'
    }),
    '接口权限 你做了么？'
  )

  // 3. Overview HTML renders header, rounds, overflow notice (>3 rounds), and click footer
  const qa5Rounds: GraphNode = {
    id: 'qa:item-1:e100',
    kind: 'qa',
    botId: 'bot-api',
    title: '首轮问题',
    status: 'done',
    isCurrent: false,
    qaStatus: 'answered',
    durationMs: 941_000,
    links: [],
    timeline: [],
    layer: 1,
    x: 0,
    y: 0,
    width: 114,
    height: 36,
    qaRounds: Array.from({ length: 5 }, (_, i) => ({
      askEventId: `e${100 + i}`,
      prompts: [`第 ${i + 1} 轮提问内容？`],
      askedAt: 1000 + i * 60_000,
      status: 'answered' as const,
      answerText: `第 ${i + 1} 轮拍板结论`,
      answeredAt: 1000 + i * 60_000 + 30_000,
      responseDurationMs: 30_000
    }))
  }
  const html5 = renderQaOverviewHtml(qa5Rounds)
  assert.ok(html5.includes('已拍板'))
  assert.ok(html5.includes('共 5 轮问答'))
  assert.ok(html5.includes('15m 41s'))
  assert.ok(html5.includes('第 1 轮提问内容？'))
  assert.ok(html5.includes('第 3 轮拍板结论'))
  assert.equal(html5.includes('第 4 轮提问内容？'), false, 'Preview must cap at 3 rounds')
  assert.ok(html5.includes('还有 2 轮，点击查看全部'))
  assert.ok(html5.includes('点击查看完整问答详情'))

  const qaPending: GraphNode = {
    ...qa5Rounds,
    id: 'qa:item-1:pending',
    status: 'needs_you',
    qaStatus: 'pending',
    qaRounds: [
      {
        askEventId: 'e200',
        prompts: ['是否立刻合入主干？'],
        askedAt: 5000,
        status: 'pending'
      }
    ]
  }
  const htmlPending = renderQaOverviewHtml(qaPending)
  assert.ok(htmlPending.includes('待拍板'))
  assert.ok(htmlPending.includes('等待主人拍板'))

  // 4. Controller lifecycle: show on hover, clamp inside viewport, suppress immediately on click until leave
  const popoverEl = new MiniElement('div', { id: 'btg-qa-popover', class: 'btg-qa-popover' })
  popoverEl.rect = { left: 0, top: 0, right: 344, bottom: 220, width: 344, height: 220 }
  const qaAnchor = new MiniElement('button', {
    class: 'wc-qa-btn qa-pill-trigger',
    'data-qa-node-id': qa5Rounds.id
  })
  // Place anchor near right & bottom edges to test clamping + auto-flip to top
  qaAnchor.rect = { left: 1320, top: 720, right: 1430, bottom: 756, width: 110, height: 36 }

  let beforeShowCalls = 0
  const ctrl = createQaPopoverController({
    win: { innerWidth: 1440, innerHeight: 860 },
    popoverEl: popoverEl as unknown as HTMLElement,
    getCanvasLeftBound: () => 252,
    onBeforeShow: () => {
      beforeShowCalls += 1
    }
  })

  ctrl.showForNode(qaAnchor as unknown as Element, qa5Rounds)
  assert.equal(beforeShowCalls, 1)
  assert.equal(ctrl.getActiveNodeId(), qa5Rounds.id)
  assert.equal(popoverEl.classList.contains('visible'), true)
  assert.equal(popoverEl.getAttribute('aria-hidden'), 'false')
  assert.equal(popoverEl.dataset.placement, 'top', 'Must flip above anchor when near bottom edge')
  const leftPx = parseInt(popoverEl.style.left, 10)
  const topPx = parseInt(popoverEl.style.top, 10)
  assert.ok(leftPx >= 12 && leftPx + 344 <= 1440 - 12, `Clamped left=${leftPx} must stay inside viewport`)
  assert.ok(topPx >= 12 && topPx + 220 <= 860 - 12, `Clamped top=${topPx} must stay inside viewport`)

  // Clicking QA button immediately hides hover overview and suppresses re-open until pointer leaves
  ctrl.suppressUntilLeave(qa5Rounds.id)
  assert.equal(popoverEl.classList.contains('visible'), false)
  assert.equal(ctrl.getActiveNodeId(), null)
  assert.equal(ctrl.isSuppressed(qa5Rounds.id), true)

  // Hover event firing while cursor hasn't left yet stays suppressed
  ctrl.showForNode(qaAnchor as unknown as Element, qa5Rounds)
  assert.equal(popoverEl.classList.contains('visible'), false)

  // Leaving clears suppression so next hover opens normally
  ctrl.clearSuppression(qa5Rounds.id)
  assert.equal(ctrl.isSuppressed(qa5Rounds.id), false)
  ctrl.showForNode(qaAnchor as unknown as Element, qa5Rounds)
  assert.equal(popoverEl.classList.contains('visible'), true)
})

test('DisplayPrefs persists showCrossBotLines, autoCollapseLeftSidebar, showInlineGlossaryHints & showBottomLegend cleanly and migrates v1.2.0 legacy keys safely', () => {
  const mem = new Map<string, string>()
  const storage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => {
      mem.set(k, v)
    }
  }

  const expectedDefaults = {
    showCrossBotLines: true,
    hideIdleBots: false,
    autoCollapseLeftSidebar: false,
    showInlineGlossaryHints: false,
    showBottomLegend: false
  }
  assert.equal(DISPLAY_PREFS_STORAGE_KEY, 'btg.displayPrefs.v2')
  assert.deepEqual(DEFAULT_DISPLAY_PREFS, expectedDefaults)
  assert.deepEqual(loadDisplayPrefs(storage), expectedDefaults)
  assert.equal(isDefaultDisplayPrefs(DEFAULT_DISPLAY_PREFS), true)

  // Save custom toggles & reload
  const custom = {
    showCrossBotLines: false,
    hideIdleBots: true,
    autoCollapseLeftSidebar: true,
    showInlineGlossaryHints: true,
    showBottomLegend: true
  }
  saveDisplayPrefs(custom, storage)
  assert.ok(mem.has(DISPLAY_PREFS_STORAGE_KEY))
  assert.deepEqual(loadDisplayPrefs(storage), custom)
  assert.equal(isDefaultDisplayPrefs(custom), false)

  // Legacy v1.2.0 cached `{ autoCollapseSidebars: true }` MUST migrate to `autoCollapseLeftSidebar: false`
  // so upgrading users NEVER trigger automatic sidebar toggling without explicit opt-in!
  mem.set(
    DISPLAY_PREFS_STORAGE_KEY,
    JSON.stringify({ showCrossBotLines: false, autoCollapseSidebars: true })
  )
  assert.deepEqual(loadDisplayPrefs(storage), {
    showCrossBotLines: false,
    hideIdleBots: false,
    autoCollapseLeftSidebar: false,
    showInlineGlossaryHints: false,
    showBottomLegend: false
  })

  // Legacy payloads containing old keys normalize strictly to the 5 current keys with safe defaults
  assert.deepEqual(
    normalizeDisplayPrefs({
      workerGrouping: 'flat',
      qaDisplay: 'expanded',
      wrapMode: 'viewport',
      showCrossBotLines: false,
      autoCollapseSidebars: true
    }),
    {
      showCrossBotLines: false,
      hideIdleBots: false,
      autoCollapseLeftSidebar: false,
      showInlineGlossaryHints: false,
      showBottomLegend: false
    }
  )
  assert.deepEqual(normalizeDisplayPrefs({ autoCollapseLeftSidebar: true }), {
    showCrossBotLines: true,
    hideIdleBots: false,
    autoCollapseLeftSidebar: true,
    showInlineGlossaryHints: false,
    showBottomLegend: false
  })
  assert.deepEqual(normalizeDisplayPrefs({ showInlineGlossaryHints: true, showBottomLegend: true }), {
    showCrossBotLines: true,
    hideIdleBots: false,
    autoCollapseLeftSidebar: false,
    showInlineGlossaryHints: true,
    showBottomLegend: true
  })
  assert.deepEqual(normalizeDisplayPrefs({ wrapMode: 'decision' }), expectedDefaults)

  // Malformed JSON falls back safely
  mem.set(DISPLAY_PREFS_STORAGE_KEY, '{broken-json')
  assert.deepEqual(loadDisplayPrefs(storage), expectedDefaults)
})

test('Inline glossary ? toggle hides canvas help dots by default while preserving hover tooltips, and bottom legend defaults to compact pill with full ? lookup when expanded', () => {
  const sb = setupTooltipSandbox()
  try {
    // 1. Default showHelpDot=false omits `?` button on both corridor & chain edge pills while keeping data-term & reply badge
    parseHtmlInto(
      sb.edgeLabelsLayer,
      [
        renderHtmlEdgePill({
          edgeId: 'e-corridor-clean',
          label: '回传同步 ×5',
          kind: 'cross_bot_sync',
          labelX: 120,
          labelY: 180,
          isCrossCorridor: true,
          replyStatus: 'answered',
          showHelpDot: false,
          locale: 'zh-CN'
        }),
        renderHtmlEdgePill({
          edgeId: 'e-fu-clean',
          label: '追派',
          kind: 'follow_up',
          labelX: 420,
          labelY: 220,
          showHelpDot: false,
          locale: 'zh-CN'
        })
      ].join('')
    )
    assert.equal(sb.edgeLabelsLayer.querySelector('.help-dot'), null, 'Inline ? must be omitted when showHelpDot=false')
    const corridorPill = sb.edgeLabelsLayer.querySelector('.edge-label-pill.kind-cross_bot_sync')
    assert.ok(corridorPill)
    assert.equal(corridorPill.getAttribute('data-cross-corridor'), 'true')
    assert.equal(corridorPill.classList.contains('has-help'), false)
    assert.ok(corridorPill.querySelector('.edge-reply-badge.is-answered'))

    // Hovering chain edge pill body STILL opens glossary tooltip cleanly without `?` dot
    const followUpPill = sb.edgeLabelsLayer.querySelector('.edge-label-pill.kind-follow_up')
    assert.ok(followUpPill)
    followUpPill.dispatchEvent(new MiniEvent('mouseover'))
    assert.equal(sb.tooltipEl.classList.contains('visible'), true)
    assert.equal(sb.tooltipTitleEl.textContent, '追派')
    sb.controller.hide(true)

    // Turning showHelpDot=true restores `?` buttons cleanly
    sb.edgeLabelsLayer.children = []
    parseHtmlInto(
      sb.edgeLabelsLayer,
      renderHtmlEdgePill({
        edgeId: 'e-corridor-hints',
        label: '派发',
        kind: 'cross_bot_handoff',
        labelX: 120,
        labelY: 180,
        isCrossCorridor: true,
        showHelpDot: true,
        locale: 'zh-CN'
      })
    )
    assert.ok(sb.edgeLabelsLayer.querySelector('.help-dot.edge-pill-help[data-term="派发"]'))

    // 2. Bottom legend default collapsed state renders only a compact pill button (zh-CN & en)
    sb.legendBar.children = []
    parseHtmlInto(sb.legendBar, renderLegendBarHtml(false, 'zh-CN'))
    const expandBtnZh = sb.legendBar.querySelector('#btn-legend-expand')
    assert.ok(expandBtnZh, 'Collapsed legend must render #btn-legend-expand pill')
    assert.equal(expandBtnZh.getAttribute('aria-expanded'), 'false')
    assert.equal(sb.legendBar.querySelector('.legend-pill-label')?.textContent, '图例')
    assert.equal(sb.legendBar.querySelector('.legend-item'), null, 'Collapsed legend must NOT render full items')
    assert.equal(sb.legendBar.querySelector('.help-dot'), null)

    sb.legendBar.children = []
    parseHtmlInto(sb.legendBar, renderLegendBarHtml(false, 'en'))
    assert.equal(sb.legendBar.querySelector('.legend-pill-label')?.textContent, 'Legend')

    // 3. Expanded bottom legend restores all items + collapse button + clickable `?` glossary tooltips
    sb.legendBar.children = []
    parseHtmlInto(sb.legendBar, renderLegendBarHtml(true, 'zh-CN'))
    const collapseBtn = sb.legendBar.querySelector('#btn-legend-collapse')
    assert.ok(collapseBtn, 'Expanded legend must include a built-in #btn-legend-collapse button')
    assert.equal(collapseBtn.getAttribute('aria-expanded'), 'true')
    const qaLegendDot = sb.legendBar.querySelector('.help-dot[data-term="问答拍板"]')
    const handoffLegendDot = sb.legendBar.querySelector('.help-dot[data-term="派发"]')
    assert.ok(qaLegendDot && handoffLegendDot, 'Expanded legend must keep ? glossary lookup buttons')

    qaLegendDot.dispatchEvent(new MiniEvent('click'))
    assert.equal(sb.tooltipEl.classList.contains('visible'), true)
    assert.equal(sb.tooltipTitleEl.textContent, '问答拍板')
    assert.equal(sb.tooltipBodyEl.textContent, GLOSSARY['问答拍板'].description)
  } finally {
    sb.controller.dispose()
  }
})

test('FilterState persists multi-facet selections, normalizes invalid tokens, counts active conditions, and prunes stale botIds', () => {
  const mem = new Map<string, string>()
  const storage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => {
      mem.set(k, v)
    }
  }

  assert.equal(FILTER_STATE_STORAGE_KEY, 'btg.filterState.v1')
  const def = createDefaultFilterState()
  assert.deepEqual(loadFilterState(storage), def)
  assert.equal(countActiveFilters(def), 0)
  assert.equal(isDefaultFilterState(def), true)
  assert.equal(hasAnyActiveCriteria(def, '', 'active_24h'), false)
  assert.equal(hasAnyActiveCriteria(def, 'MR', 'active_24h'), true)
  assert.equal(hasAnyActiveCriteria(def, '', '30d'), true)

  // Save multi-facet combination (1 status + 1 bot + 1 feature + hideIdleBots => 4)
  const custom = {
    statuses: ['working' as const],
    botIds: ['bot-api'],
    features: ['has_mr' as const],
    hideIdleBots: true
  }
  saveFilterState(custom, storage)
  assert.deepEqual(loadFilterState(storage), custom)
  assert.equal(countActiveFilters(custom), 4)
  assert.equal(isDefaultFilterState(custom), false)

  // Deduplicates and drops invalid status/feature tokens
  assert.deepEqual(
    normalizeFilterState({
      statuses: ['working', 'working', 'bogus', 'done'],
      botIds: ['bot-a', '', 'bot-a', 'bot-b'],
      features: ['has_qa', 'unknown', 'has_mr', 'has_qa'],
      hideIdleBots: true
    }),
    {
      statuses: ['working', 'done'],
      botIds: ['bot-a', 'bot-b'],
      features: ['has_qa', 'has_mr'],
      hideIdleBots: true
    }
  )

  // Prunes vanished bot IDs without losing valid ones
  const pruned = pruneFilterBotIds(
    { statuses: [], botIds: ['bot-api', 'bot-deleted'], features: ['has_mr'], hideIdleBots: false },
    new Set(['bot-api', 'bot-planner'])
  )
  assert.deepEqual(pruned.botIds, ['bot-api'])

  // Broken storage JSON falls back safely
  mem.set(FILTER_STATE_STORAGE_KEY, '{not-json')
  assert.deepEqual(loadFilterState(storage), def)
})
