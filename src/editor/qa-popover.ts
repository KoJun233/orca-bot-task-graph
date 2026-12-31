import type { GraphNode, QaRound, ResolvedLocale } from '../protocol.ts'
import { escapeHtml, formatDuration, formatSnoozeBadgeLabel } from '../shared/format.ts'
import { pluralEn, t } from '../shared/i18n.ts'

export const QA_HOVER_MAX_ROUNDS = 3

export interface QaCompactLabel {
  text: string
  countText?: string
}

export function formatQaCompactLabel(
  qaStatus: 'answered' | 'pending',
  roundCount = 1,
  locale: ResolvedLocale = 'zh-CN'
): QaCompactLabel {
  const count = Math.max(1, Math.round(roundCount))
  const text =
    qaStatus === 'pending' ? t(locale, 'qaCompactPending') : t(locale, 'qaCompactAnswered')
  return count > 1 ? { text, countText: `×${count}` } : { text }
}

/**
 * Formats a concise, readable answer preview for the hover overview card while keeping raw
 * verbatim text untouched in the data model and click detail drawer.
 * When Orca's native multi-question answer form serializes `<prompt> → <choice>` lines that
 * literally repeat the question prompt right above it, extracts the clean chosen decisions.
 */
export function formatQaHoverAnswer(round: Pick<QaRound, 'prompts' | 'answerText'>): string {
  const raw = round.answerText?.trim() ?? ''
  if (!raw) return ''
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
  if (lines.length === 0) return raw

  const arrowParts = lines.map((line) => {
    const idx = line.indexOf(' → ')
    if (idx <= 0) return null
    return {
      left: line.slice(0, idx).trim(),
      right: line.slice(idx + 3).trim()
    }
  })

  const firstPrompt = round.prompts[0]?.trim() ?? ''
  const firstMatchesPrompt =
    Boolean(firstPrompt) &&
    Boolean(arrowParts[0]?.left) &&
    (arrowParts[0]!.left === firstPrompt ||
      firstPrompt.startsWith(arrowParts[0]!.left.slice(0, 16)) ||
      arrowParts[0]!.left.startsWith(firstPrompt.slice(0, 16)))

  if (firstMatchesPrompt && arrowParts.every((p) => p && p.right.length > 0)) {
    const choices = arrowParts.map((p) => p!.right)
    if (choices.length === 1) return choices[0]
    return choices.map((c, idx) => `${idx + 1}. ${c}`).join('\n')
  }
  return raw
}

export function renderQaOverviewHtml(
  node: GraphNode,
  locale: ResolvedLocale = 'zh-CN'
): string {
  const qaStatus = node.qaStatus ?? (node.status === 'needs_you' ? 'pending' : 'answered')
  const isPending = qaStatus === 'pending'
  const isSnoozed = isPending && Boolean(node.isSnoozed) && typeof node.snoozedUntil === 'number'
  const snoozeText = isSnoozed
    ? formatSnoozeBadgeLabel(node.snoozedUntil!, Date.now(), locale)
    : ''
  const rawRounds = node.qaRounds ?? []
  const totalRounds = Math.max(1, rawRounds.length || node.eventCount || 1)
  const durText = node.durationMs !== undefined ? formatDuration(node.durationMs) : ''
  const isEn = locale === 'en'

  const previewRounds: QaRound[] =
    rawRounds.length > 0
      ? rawRounds.slice(0, QA_HOVER_MAX_ROUNDS)
      : [
          {
            askEventId: node.id,
            prompts: [node.qaQuestionPreview ?? node.title],
            askedAt: node.startedAt ?? node.updatedAt ?? 0,
            status: isPending ? 'pending' : 'answered',
            answerText: isPending ? undefined : node.qaAnswerPreview
          }
        ]

  const hiddenCount = Math.max(0, totalRounds - previewRounds.length)

  const roundsHtml = previewRounds
    .map((round, idx) => {
      const promptText = round.prompts[0] ?? t(locale, 'qaPopoverFallbackPrompt')
      const extraPrompts =
        round.prompts.length > 1
          ? `<span class="qa-pop-qcount">${
              isEn ? `${round.prompts.length} questions` : `共 ${round.prompts.length} 问`
            }</span>`
          : ''
      const roundHeader =
        totalRounds > 1
          ? `<div class="qa-pop-round-head"><span>${
              isEn ? `Round ${idx + 1}` : `第 ${idx + 1} 轮`
            }</span>${
              round.responseDurationMs !== undefined
                ? `<span class="qa-pop-round-dur">${escapeHtml(formatDuration(round.responseDurationMs))}</span>`
                : ''
            }</div>`
          : ''

      const answerContent =
        round.status === 'answered'
          ? `<div class="qa-pop-text qa-pop-answer-text">${escapeHtml(
              formatQaHoverAnswer(round) || t(locale, 'qaPopoverFallbackDone')
            )}</div>`
          : `<div class="qa-pop-text qa-pop-pending-text">${escapeHtml(
              isSnoozed ? snoozeText : t(locale, 'qaPopoverPendingWait')
            )}</div>`

      return `
        <div class="qa-pop-round" data-qa-status="${escapeHtml(round.status)}">
          ${roundHeader}
          <div class="qa-pop-row">
            <span class="qa-tag qa-tag-q">${escapeHtml(t(locale, 'inspectorQaAskTag'))}</span>
            <div class="qa-pop-qwrap">
              <div class="qa-pop-text qa-pop-question-text">${escapeHtml(promptText)}</div>
              ${extraPrompts}
            </div>
          </div>
          <div class="qa-pop-row ${round.status === 'pending' ? 'is-pending' : ''}">
            <span class="qa-tag qa-tag-a">${escapeHtml(t(locale, 'inspectorQaAnswerTag'))}</span>
            ${answerContent}
          </div>
        </div>
      `
    })
    .join('')

  const moreHtml =
    hiddenCount > 0
      ? `<div class="qa-pop-more">${
          isEn
            ? `+${hiddenCount} more ${pluralEn(hiddenCount, 'round')} — click to view all`
            : `还有 ${hiddenCount} 轮，点击查看全部`
        }</div>`
      : ''

  const roundsLabel = isEn
    ? `${totalRounds} Q&A ${pluralEn(totalRounds, 'round')}`
    : `共 ${totalRounds} 轮问答`

  return `
    <div class="qa-pop-head">
      <span class="qa-pop-head-left">
        <span class="qa-state-pill" data-qa-status="${escapeHtml(isSnoozed ? 'snoozed' : qaStatus)}">${escapeHtml(
          isSnoozed
            ? snoozeText
            : isPending
              ? t(locale, 'qaCompactPending')
              : t(locale, 'inspectorQaDecided')
        )}</span>
        <span class="qa-pop-rounds-label">${escapeHtml(roundsLabel)}</span>
      </span>
      ${durText ? `<span class="qa-pop-dur">${escapeHtml(durText)}</span>` : ''}
    </div>
    <div class="qa-pop-body">
      ${roundsHtml}
      ${moreHtml}
    </div>
    <div class="qa-pop-foot">
      <span>${escapeHtml(t(locale, 'qaPopoverFooter'))}</span>
      <span class="qa-pop-foot-arrow" aria-hidden="true">→</span>
    </div>
  `.trim()
}

export interface QaPopoverControllerDeps {
  win: Pick<Window, 'innerWidth' | 'innerHeight'>
  popoverEl: HTMLElement
  getCanvasLeftBound?: () => number
  getLocale?: () => ResolvedLocale
  onBeforeShow?: () => void
}

export interface QaPopoverController {
  showForNode(anchor: Element, node: GraphNode, options?: { instant?: boolean }): void
  hide(): void
  suppressUntilLeave(nodeId: string): void
  clearSuppression(nodeId?: string): void
  isSuppressed(nodeId: string): boolean
  getActiveNodeId(): string | null
  reposition(): void
}

export function createQaPopoverController(deps: QaPopoverControllerDeps): QaPopoverController {
  const { win, popoverEl, getCanvasLeftBound, getLocale, onBeforeShow } = deps
  let activeAnchor: Element | null = null
  let activeNodeId: string | null = null
  let suppressedNodeId: string | null = null

  const positionForAnchor = (anchor: Element): void => {
    const rect = anchor.getBoundingClientRect()
    if (rect.width === 0 && rect.height === 0) {
      hide()
      return
    }

    const popRect = popoverEl.getBoundingClientRect()
    const popW = popRect.width || 344
    const popH = popRect.height || 180
    const vw = win.innerWidth || 1280
    const vh = win.innerHeight || 800
    const margin = 12
    const gap = 12

    const canvasLeft = getCanvasLeftBound ? getCanvasLeftBound() : margin
    const minLeft =
      canvasLeft > margin && vw - canvasLeft - margin >= popW ? canvasLeft + 8 : margin
    const maxLeft = Math.max(margin, vw - popW - margin)

    // Keep row-start QA popovers cleanly aligned inside the canvas (not overhanging the sidebar)
    let left =
      rect.left - minLeft < popW / 3
        ? rect.left
        : rect.left + rect.width / 2 - popW / 2
    left = Math.max(minLeft, Math.min(maxLeft, left))

    // Prefer placing below if anchor is near top, or above if room allows; choose whichever fits better
    let placement: 'top' | 'bottom' = 'bottom'
    const spaceBelow = vh - rect.bottom - margin - gap
    const spaceAbove = rect.top - margin - gap
    let top: number

    if (spaceBelow >= popH) {
      placement = 'bottom'
      top = rect.bottom + gap
    } else if (spaceAbove >= popH) {
      placement = 'top'
      top = rect.top - popH - gap
    } else if (spaceBelow >= spaceAbove) {
      placement = 'bottom'
      top = Math.max(margin, vh - popH - margin)
    } else {
      placement = 'top'
      top = margin
    }

    popoverEl.dataset.placement = placement
    popoverEl.style.left = `${Math.round(left)}px`
    popoverEl.style.top = `${Math.round(top)}px`
  }

  const hide = (): void => {
    activeAnchor = null
    activeNodeId = null
    popoverEl.classList.remove('visible')
    popoverEl.setAttribute('aria-hidden', 'true')
  }

  const showForNode = (
    anchor: Element,
    node: GraphNode,
    options?: { instant?: boolean }
  ): void => {
    if (suppressedNodeId === node.id) return
    onBeforeShow?.()

    activeAnchor = anchor
    activeNodeId = node.id
    popoverEl.innerHTML = renderQaOverviewHtml(node, getLocale?.() ?? 'zh-CN')
    popoverEl.dataset.qaStatus =
      node.qaStatus ?? (node.status === 'needs_you' ? 'pending' : 'answered')
    popoverEl.setAttribute('aria-hidden', 'false')

    if (options?.instant) {
      popoverEl.style.transition = 'none'
    }
    popoverEl.style.left = '12px'
    popoverEl.style.top = '12px'
    positionForAnchor(anchor)
    popoverEl.classList.add('visible')
    if (options?.instant) {
      void popoverEl.offsetWidth
      popoverEl.style.transition = ''
    }
  }

  return {
    showForNode,
    hide,
    suppressUntilLeave(nodeId: string) {
      suppressedNodeId = nodeId
      hide()
    },
    clearSuppression(nodeId?: string) {
      if (!nodeId || suppressedNodeId === nodeId) {
        suppressedNodeId = null
      }
    },
    isSuppressed(nodeId: string) {
      return suppressedNodeId === nodeId
    },
    getActiveNodeId() {
      return activeNodeId
    },
    reposition() {
      if (activeAnchor) positionForAnchor(activeAnchor)
    }
  }
}
