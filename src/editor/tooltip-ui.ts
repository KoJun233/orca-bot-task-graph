import type { GraphEdgeKind, ResolvedLocale } from '../protocol.ts'
import {
  crossRelationLabel,
  edgeKindLabel,
  escapeHtml,
  nodeKindLabel,
  statusLabel
} from '../shared/format.ts'
import { edgeKindToGlossaryTerm, lookupGlossary } from '../shared/glossary.ts'
import { t } from '../shared/i18n.ts'
import { renderSemanticSvg, renderStatusIcon } from './icons.ts'

export interface HtmlEdgePillSpec {
  edgeId: string
  label: string
  kind: GraphEdgeKind
  labelX: number
  labelY: number
  isCrossCorridor?: boolean
  replyStatus?: 'answered' | 'pending'
  compact?: boolean
  showHelpDot?: boolean
  extraClass?: string
  locale?: ResolvedLocale
}

export interface CustomTooltipContent {
  title: string
  body: string
  bodyHtml?: string
  tone?: string
  preferPlacement?: 'top' | 'bottom'
}

export interface TooltipControllerDeps {
  doc: Document
  win: Pick<Window, 'innerWidth' | 'innerHeight'>
  tooltipEl: HTMLElement
  tooltipDotEl: HTMLElement
  tooltipTitleEl: HTMLElement
  tooltipBodyEl: HTMLElement
  getSearchContainers: () => Array<Pick<Element, 'querySelector'> | null | undefined>
  stopPointerDownContainers?: Array<EventTarget | null | undefined>
  getLocale?: () => ResolvedLocale
}

export interface TooltipController {
  showForElement(anchor: Element, pin?: boolean, instant?: boolean): void
  showCustomForElement(anchor: Element, content: CustomTooltipContent, instant?: boolean): void
  hide(force?: boolean): void
  pinByTerm(term: string, instant?: boolean): boolean
  repositionPinned(): void
  isPinned(): boolean
  getActiveAnchor(): Element | null
  getPinnedAnchor(): Element | null
  dispose(): void
}

const TOOLTIP_TRIGGER_SELECTOR = '.edge-label-pill[data-term], .help-dot[data-term], .lc-pill[data-term]'

function escapeCssAttrValue(value: string): string {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
    return CSS.escape(value)
  }
  return value.replace(/["\\]/g, '\\$&')
}

export function renderHelpDot(
  term: string | undefined,
  extraClass = '',
  locale: ResolvedLocale = 'zh-CN'
): string {
  const entry = lookupGlossary(term, locale)
  if (!entry) return ''
  const cls = extraClass ? `help-dot ${extraClass}` : 'help-dot'
  const aria = `${t(locale, 'glossaryAriaPrefix')}${entry.term}`
  return `<span class="${cls}" role="button" tabindex="0" data-term="${escapeHtml(entry.key)}" aria-label="${escapeHtml(aria)}">?</span>`
}

export function renderHtmlEdgePill(spec: HtmlEdgePillSpec): string {
  const locale = spec.locale ?? 'zh-CN'
  const term = spec.compact ? undefined : edgeKindToGlossaryTerm(spec.kind)
  const entry = spec.compact ? undefined : lookupGlossary(term ?? spec.label, locale)
  const resolvedKey = entry?.key
  const resolvedTitle = entry?.term
  const showHelpDot = spec.showHelpDot !== false
  const hasHelp = Boolean(resolvedKey && showHelpDot)
  const cls = [
    'edge-label-pill',
    `kind-${spec.kind}`,
    hasHelp ? 'has-help' : '',
    spec.isCrossCorridor ? 'is-cross-corridor' : '',
    spec.compact ? 'is-compact-pill' : '',
    spec.extraClass ?? ''
  ]
    .filter(Boolean)
    .join(' ')
  const aria = resolvedTitle ? `${t(locale, 'glossaryAriaPrefix')}${resolvedTitle}` : ''
  const helpBtn = hasHelp
    ? `<button type="button" class="help-dot edge-pill-help" data-term="${escapeHtml(resolvedKey!)}" aria-label="${escapeHtml(aria)}">?</button>`
    : ''
  const replyBadge =
    spec.replyStatus === 'answered'
      ? `<span class="edge-reply-badge is-answered" title="${escapeHtml(t(locale, 'replyAnsweredTag'))}" aria-label="${escapeHtml(t(locale, 'replyAnsweredTag'))}"><svg viewBox="0 0 12 12" width="10" height="10" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 6.3 5 8.8 9.6 3.5"/></svg></span>`
      : spec.replyStatus === 'pending'
        ? `<span class="edge-reply-badge is-pending" title="${escapeHtml(t(locale, 'replyPendingTag'))}" aria-label="${escapeHtml(t(locale, 'replyPendingTag'))}"><span class="edge-reply-pulse" aria-hidden="true"></span></span>`
        : ''

  return `
    <div class="${cls}"
         data-edge-id="${escapeHtml(spec.edgeId)}"
         ${spec.isCrossCorridor ? 'data-cross-corridor="true"' : ''}
         ${resolvedKey ? `data-term="${escapeHtml(resolvedKey)}"` : ''}
         style="left: ${spec.labelX.toFixed(1)}px; top: ${spec.labelY.toFixed(1)}px;">
      <span class="edge-pill-label">${escapeHtml(spec.label)}</span>
      ${replyBadge}
      ${helpBtn}
    </div>
  `.trim()
}

export function renderLegendBarHtml(
  expanded: boolean,
  locale: ResolvedLocale = 'zh-CN'
): string {
  if (!expanded) {
    const label = t(locale, 'legendCollapsedLabel')
    const title = t(locale, 'legendExpandTitle')
    return `
      <button id="btn-legend-expand"
              class="legend-collapsed-btn"
              type="button"
              aria-expanded="false"
              aria-controls="legend-bar"
              title="${escapeHtml(title)}">
        <span class="legend-pill-ico" aria-hidden="true">
          <svg viewBox="0 0 16 16" width="12.5" height="12.5" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round">
            <rect x="2" y="2.5" width="4.5" height="4.5" rx="1.1"></rect>
            <path d="M9 4.75h5"></path>
            <circle cx="4.25" cy="11.25" r="2.1"></circle>
            <path d="M9 11.25h5"></path>
          </svg>
        </span>
        <span class="legend-pill-label">${escapeHtml(label)}</span>
      </button>
    `.trim()
  }

  const collapseTitle = t(locale, 'legendCollapseTitle')
  return `
    <span class="legend-item"><span class="st-ico-wrap" data-status="working">${renderStatusIcon('working', 12.5)}</span>${escapeHtml(statusLabel('working', locale))}</span>
    <span class="legend-item"><span class="legend-ico is-needs-you">${renderSemanticSvg('event_decision_seal', { size: 12.5 })}</span>${escapeHtml(nodeKindLabel('qa', undefined, undefined, locale))}${renderHelpDot('问答拍板', '', locale)}</span>
    <span class="legend-item"><span class="legend-ico is-snoozed">${renderSemanticSvg('status_snoozed', { size: 12.5 })}</span>${escapeHtml(t(locale, 'snoozedLegendLabel'))}${renderHelpDot('延后提醒', '', locale)}</span>
    <span class="legend-item"><span class="legend-ico is-ask">${renderSemanticSvg('event_worker_ask', { size: 12.5 })}</span>${escapeHtml(t(locale, 'workerAskAnswered'))}</span>
    <span class="legend-item"><span class="legend-ico is-midmsg">${renderSemanticSvg('event_mid_msg', { size: 12.5 })}</span>${escapeHtml(t(locale, 'midRunBadgePrefix'))}</span>
    <span class="legend-item"><span class="legend-ico is-done">${renderSemanticSvg('node_pr_merge', { size: 12.5 })}</span>${escapeHtml(nodeKindLabel('milestone', 'link', undefined, locale))}${renderHelpDot('MR 产出', '', locale)}</span>
    <span class="legend-sep"></span>
    <span class="legend-item"><span class="legend-ico is-worker">${renderSemanticSvg('role_dev', { size: 12.5 })}</span>Worker${renderHelpDot('Worker', '', locale)}</span>
    <span class="legend-item"><span class="legend-ico is-review">${renderSemanticSvg('role_review', { size: 12.5 })}</span>${escapeHtml(t(locale, 'workerRoleReview'))}</span>
    <span class="legend-item"><span class="legend-ico is-subworker">${renderSemanticSvg('node_subworker', { size: 12.5 })}</span>${escapeHtml(edgeKindLabel('sub_worker', locale))}${renderHelpDot('子 Worker', '', locale)}</span>
    <span class="legend-item"><span class="legend-ico is-subagent">${renderSemanticSvg('node_subagent', { size: 12.5 })}</span>Subagent${renderHelpDot('Subagent', '', locale)}</span>
    <span class="legend-item"><span class="legend-ico is-auto">${renderSemanticSvg('trigger_automation', { size: 12.5 })}</span>${escapeHtml(t(locale, 'automationBadge'))}${renderHelpDot('自动化唤醒', '', locale)}</span>
    <span class="legend-sep"></span>
    <span class="legend-item"><span class="legend-ico is-handoff">${renderSemanticSvg('cross_handoff', { size: 12.5 })}</span>${escapeHtml(crossRelationLabel('handoff', locale))}${renderHelpDot('派发', '', locale)}</span>
    <span class="legend-item"><span class="legend-ico is-sync">${renderSemanticSvg('cross_sync', { size: 12.5 })}</span>${escapeHtml(crossRelationLabel('sync_back', locale))}${renderHelpDot('回传同步', '', locale)}</span>
    <span class="legend-item"><span class="legend-ico is-question">${renderSemanticSvg('cross_question', { size: 12.5 })}</span>${escapeHtml(crossRelationLabel('question', locale))}${renderHelpDot('问询', '', locale)}</span>
    <button id="btn-legend-collapse"
            class="legend-collapse-btn"
            type="button"
            aria-expanded="true"
            aria-controls="legend-bar"
            title="${escapeHtml(collapseTitle)}"
            aria-label="${escapeHtml(collapseTitle)}">
      <svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" aria-hidden="true">
        <path d="M3.5 8h9"></path>
      </svg>
    </button>
  `.trim()
}

export function resolveTooltipAnchor(target: EventTarget | null): Element | null {
  if (!target || typeof (target as Element).closest !== 'function') return null
  const el = target as Element
  const helpDot = el.closest('.help-dot[data-term]')
  if (helpDot) {
    const parentEdgePill = helpDot.closest('.edge-label-pill[data-term]')
    if (parentEdgePill && !parentEdgePill.matches('.is-cross-corridor')) {
      return parentEdgePill
    }
    return helpDot
  }
  const edgePill = el.closest('.edge-label-pill[data-term]')
  if (edgePill) {
    // Cross-Bot corridor pills show the rich collaboration summary on body hover,
    // while their `?` help dot still opens the glossary tooltip cleanly!
    if (edgePill.matches('.is-cross-corridor')) return null
    return edgePill
  }
  const lcPill = el.closest('.lc-pill[data-term]')
  if (lcPill) return lcPill
  return el.closest('[data-term]')
}

export function resolveTooltipClickTrigger(target: EventTarget | null): Element | null {
  if (!target || typeof (target as Element).closest !== 'function') return null
  const el = target as Element
  if (!el.closest(TOOLTIP_TRIGGER_SELECTOR)) return null
  return resolveTooltipAnchor(el)
}

export function createTooltipController(deps: TooltipControllerDeps): TooltipController {
  const {
    doc,
    win,
    tooltipEl,
    tooltipDotEl,
    tooltipTitleEl,
    tooltipBodyEl,
    getSearchContainers,
    stopPointerDownContainers = [],
    getLocale
  } = deps

  const activeLocale = (): ResolvedLocale => getLocale?.() ?? 'zh-CN'

  let activeAnchor: Element | null = null
  let pinnedAnchor: Element | null = null

  const positionForAnchor = (
    anchor: Element,
    preferPlacement: 'top' | 'bottom' = 'top'
  ): void => {
    const rect = anchor.getBoundingClientRect()
    if (rect.width === 0 && rect.height === 0) {
      hide(true)
      return
    }

    const tipRect = tooltipEl.getBoundingClientRect()
    const tipW = tipRect.width || 256
    const tipH = tipRect.height || 72
    const vw = win.innerWidth || 1280
    const vh = win.innerHeight || 800
    const margin = 12
    const gap = 14

    let left = rect.left + rect.width / 2 - tipW / 2
    left = Math.max(margin, Math.min(vw - tipW - margin, left))

    let placement: 'top' | 'bottom' = preferPlacement
    let top: number
    if (preferPlacement === 'bottom') {
      top = rect.bottom + gap
      if (top + tipH > vh - 48) {
        placement = 'top'
        top = rect.top - tipH - gap
        if (top < margin) {
          top = Math.max(margin, vh - tipH - margin)
        }
      }
    } else {
      top = rect.top - tipH - gap
      if (top < margin) {
        placement = 'bottom'
        top = rect.bottom + gap
        if (top + tipH > vh - margin) {
          top = Math.max(margin, vh - tipH - margin)
        }
      }
    }

    tooltipEl.dataset.placement = placement
    tooltipEl.style.left = `${Math.round(left)}px`
    tooltipEl.style.top = `${Math.round(top)}px`
  }

  const showCustomForElement = (
    anchor: Element,
    content: CustomTooltipContent,
    instant = false
  ): void => {
    if (pinnedAnchor) return
    activeAnchor = anchor
    tooltipTitleEl.textContent = content.title
    if (content.bodyHtml !== undefined) {
      tooltipBodyEl.innerHTML = content.bodyHtml
    } else {
      tooltipBodyEl.textContent = content.body
    }
    tooltipDotEl.dataset.tone = content.tone ?? 'subworker'
    tooltipEl.classList.add('is-worker-detail')
    tooltipEl.setAttribute('aria-hidden', 'false')

    if (instant) {
      tooltipEl.style.transition = 'none'
    }
    tooltipEl.style.left = '12px'
    tooltipEl.style.top = '12px'
    positionForAnchor(anchor, content.preferPlacement ?? 'top')
    tooltipEl.classList.add('visible')
    if (instant) {
      void tooltipEl.offsetWidth
      tooltipEl.style.transition = ''
    }
  }

  const hide = (force = false): void => {
    if (!force && pinnedAnchor) return
    if (pinnedAnchor) {
      pinnedAnchor.classList.remove('pinned')
      pinnedAnchor = null
    }
    activeAnchor = null
    tooltipEl.classList.remove('visible')
    tooltipEl.classList.remove('is-worker-detail')
    tooltipEl.setAttribute('aria-hidden', 'true')
  }

  const showForElement = (anchor: Element, pin = false, instant = false): void => {
    const rawTerm = anchor.getAttribute('data-term') ?? undefined
    const entry = lookupGlossary(rawTerm, activeLocale())
    if (!entry) return

    if (pinnedAnchor && pinnedAnchor !== anchor) {
      pinnedAnchor.classList.remove('pinned')
    }

    activeAnchor = anchor
    if (pin) {
      pinnedAnchor = anchor
      anchor.classList.add('pinned')
    }

    tooltipEl.classList.remove('is-worker-detail')
    tooltipTitleEl.textContent = entry.term
    tooltipBodyEl.textContent = entry.description
    tooltipDotEl.dataset.tone = entry.tone
    tooltipEl.setAttribute('aria-hidden', 'false')

    if (instant) {
      tooltipEl.style.transition = 'none'
    }
    tooltipEl.style.left = '12px'
    tooltipEl.style.top = '12px'
    positionForAnchor(anchor)
    tooltipEl.classList.add('visible')
    if (instant) {
      void tooltipEl.offsetWidth
      tooltipEl.style.transition = ''
    }
  }

  const pinByTerm = (term: string, instant = false): boolean => {
    const entry = lookupGlossary(term, activeLocale())
    if (!entry) return false
    const selector = `[data-term="${escapeCssAttrValue(entry.key)}"]`
    const containers = [...getSearchContainers(), doc]
    for (const container of containers) {
      const hit = container?.querySelector(selector)
      if (hit) {
        const canonical = resolveTooltipAnchor(hit) ?? hit
        showForElement(canonical, true, instant)
        return true
      }
    }
    return false
  }

  const isCustomWorkerTrigger = (target: EventTarget | null): boolean => {
    if (!target || typeof (target as Element).closest !== 'function') return false
    return Boolean(
      (target as Element).closest(
        '[data-worker-tip], [data-worker-legend], [data-session-badge], [data-midmsg-tip], [data-ask-tip], [data-esc-tip], [data-gate-tip]'
      )
    )
  }

  const onHover = (ev: Event): void => {
    if (pinnedAnchor) return
    if (isCustomWorkerTrigger(ev.target)) return
    const anchor = resolveTooltipAnchor(ev.target)
    if (anchor) {
      if (anchor !== activeAnchor) {
        showForElement(anchor, false)
      }
    } else if (activeAnchor && !isCustomWorkerTrigger(activeAnchor)) {
      hide(false)
    }
  }

  const onOut = (ev: Event): void => {
    if (pinnedAnchor || !activeAnchor) return
    if (isCustomWorkerTrigger(activeAnchor)) return
    const related = (ev as MouseEvent).relatedTarget ?? null
    const nextAnchor = resolveTooltipAnchor(related)
    if (!nextAnchor) {
      hide(false)
    }
  }

  const onFocusIn = (ev: Event): void => {
    if (pinnedAnchor) return
    const anchor = resolveTooltipAnchor(ev.target)
    if (anchor) {
      showForElement(anchor, false)
    }
  }

  const onFocusOut = (): void => {
    if (!pinnedAnchor) hide(false)
  }

  const onPointerOrMouseDown = (ev: Event): void => {
    const trigger = resolveTooltipClickTrigger(ev.target)
    if (trigger) {
      ev.stopPropagation()
    }
  }

  const onClickCapture = (ev: Event): void => {
    const trigger = resolveTooltipClickTrigger(ev.target)
    if (trigger) {
      ev.stopPropagation()
      ev.preventDefault()
      if (pinnedAnchor === trigger) {
        hide(true)
      } else {
        showForElement(trigger, true)
      }
      return
    }
    if (pinnedAnchor) {
      hide(true)
    }
  }

  const onKeyDown = (ev: Event): void => {
    const kev = ev as KeyboardEvent
    if (kev.key === 'Enter' || kev.key === ' ') {
      const trigger = resolveTooltipClickTrigger(kev.target)
      if (trigger) {
        kev.stopPropagation()
        kev.preventDefault()
        if (pinnedAnchor === trigger) {
          hide(true)
        } else {
          showForElement(trigger, true)
        }
      }
    }
  }

  const onDocMouseLeave = (): void => {
    if (!pinnedAnchor && activeAnchor) {
      hide(false)
    }
  }

  doc.addEventListener('pointerover', onHover)
  doc.addEventListener('mouseover', onHover)
  doc.addEventListener('pointerout', onOut)
  doc.addEventListener('mouseout', onOut)
  doc.addEventListener('focusin', onFocusIn)
  doc.addEventListener('focusout', onFocusOut)
  for (const container of stopPointerDownContainers) {
    container?.addEventListener('pointerdown', onPointerOrMouseDown)
    container?.addEventListener('mousedown', onPointerOrMouseDown)
  }
  doc.addEventListener('click', onClickCapture, true)
  doc.addEventListener('keydown', onKeyDown)
  doc.documentElement?.addEventListener('mouseleave', onDocMouseLeave)

  return {
    showForElement,
    showCustomForElement,
    hide,
    pinByTerm,
    repositionPinned() {
      if (pinnedAnchor) positionForAnchor(pinnedAnchor)
    },
    isPinned() {
      return Boolean(pinnedAnchor)
    },
    getActiveAnchor() {
      return activeAnchor
    },
    getPinnedAnchor() {
      return pinnedAnchor
    },
    dispose() {
      doc.removeEventListener('pointerover', onHover)
      doc.removeEventListener('mouseover', onHover)
      doc.removeEventListener('pointerout', onOut)
      doc.removeEventListener('mouseout', onOut)
      doc.removeEventListener('focusin', onFocusIn)
      doc.removeEventListener('focusout', onFocusOut)
      for (const container of stopPointerDownContainers) {
        container?.removeEventListener('pointerdown', onPointerOrMouseDown)
        container?.removeEventListener('mousedown', onPointerOrMouseDown)
      }
      doc.removeEventListener('click', onClickCapture, true)
      doc.removeEventListener('keydown', onKeyDown)
      doc.documentElement?.removeEventListener('mouseleave', onDocMouseLeave)
    }
  }
}
