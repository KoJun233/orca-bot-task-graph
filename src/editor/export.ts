import type { UnifiedCanvasGraph, UnifiedEdge } from '../layout.ts'
import { L2_TRUNK_OFFSET_X, shouldShowEdgeLabel, stepHasInteractionBadges } from '../layout.ts'
import type {
  ExternalLinkRef,
  GraphFilterState,
  GraphNode,
  GraphSnapshot,
  NodeStatus,
  ResolvedLocale,
  TimeRange
} from '../protocol.ts'
import {
  botInitials,
  crossRelationLabel,
  formatClockTime,
  formatDuration,
  formatRelativeTime,
  formatSnoozeBadgeLabel,
  formatSnoozeUntilFull,
  isHttpUrl,
  nodeKindLabel,
  statusLabel
} from '../shared/format.ts'
import { formatSingleSessionCountLabel, formatWorkerFoldPillLabel, t } from '../shared/i18n.ts'
import { getWorkerPaletteColors } from '../worker-collab.ts'
import {
  drawSemanticIconOnCanvas,
  nodeToIconId,
  statusToIconId,
  workerRoleToIconId,
  type SemanticIconId
} from './icons.ts'
import { formatQaCompactLabel } from './qa-popover.ts'

export function buildExportFilename(ext: 'png' | 'md', nowMs = Date.now()): string {
  const d = new Date(nowMs)
  const yyyy = d.getFullYear()
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  const hh = String(d.getHours()).padStart(2, '0')
  const mi = String(d.getMinutes()).padStart(2, '0')
  return `bot-task-graph-${yyyy}${mm}${dd}-${hh}${mi}.${ext}`
}

export function decodeDataUrlToArrayBuffer(dataUrl: string): ArrayBuffer {
  const commaIdx = dataUrl.indexOf(',')
  if (commaIdx === -1) {
    throw new Error('Invalid data URL')
  }
  const b64 = dataUrl.slice(commaIdx + 1)
  if (typeof atob === 'function') {
    const bin = atob(b64)
    const bytes = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i += 1) {
      bytes[i] = bin.charCodeAt(i)
    }
    return bytes.buffer
  }
  const buf = Buffer.from(b64, 'base64')
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
}

export interface ReviewMarkdownOptions {
  locale: ResolvedLocale
  range: TimeRange
  filterState?: GraphFilterState
  searchQuery?: string
  exportedAt?: number
}

function formatRangeDisplay(range: TimeRange, locale: ResolvedLocale): string {
  return t(locale, `range_${range}`)
}

function escapeMdInline(text: string): string {
  return text.replace(/\r?\n/g, ' ').replace(/\|/g, '\\|').trim()
}

export function buildReviewMarkdown(
  snapshot: GraphSnapshot,
  graph: UnifiedCanvasGraph,
  options: ReviewMarkdownOptions
): string {
  const { locale, range, filterState, searchQuery } = options
  const exportedAt = options.exportedAt ?? Date.now()
  const isEn = locale === 'en'
  const lines: string[] = []

  lines.push(isEn ? '# Bot Task Graph Review' : '# Bot 任务图谱复盘报告')
  lines.push('')

  const metaParts: string[] = [
    `${isEn ? 'Exported' : '导出时间'}: ${formatClockTime(exportedAt)}`,
    `${isEn ? 'Range' : '时间范围'}: ${formatRangeDisplay(range, locale)}`
  ]
  if (searchQuery?.trim()) {
    metaParts.push(`${isEn ? 'Search' : '搜索关键字'}: \`${escapeMdInline(searchQuery)}\``)
  }
  if (filterState) {
    const activeFilterDescs: string[] = []
    if (filterState.statuses.length > 0) {
      activeFilterDescs.push(
        `${isEn ? 'Status' : '状态'}=${filterState.statuses
          .map((s) => (s === 'snoozed' ? t(locale, 'snoozedStatusLabel') : statusLabel(s, locale)))
          .join(',')}`
      )
    }
    if (filterState.botIds.length > 0) {
      const botNames = filterState.botIds.map(
        (id) => snapshot.bots.find((b) => b.id === id)?.name ?? id
      )
      activeFilterDescs.push(`Bot=${botNames.join(',')}`)
    }
    if (filterState.features.length > 0) {
      activeFilterDescs.push(
        `${isEn ? 'Attributes' : '特征'}=${filterState.features.map((f) => t(locale, `filterFeature_${f}`)).join(',')}`
      )
    }
    if (filterState.hideIdleBots) {
      activeFilterDescs.push(t(locale, 'filterHideIdleLabel'))
    }
    if (activeFilterDescs.length > 0) {
      metaParts.push(`${isEn ? 'Filters' : '筛选条件'}: ${activeFilterDescs.join(' · ')}`)
    }
  }
  lines.push(`> ${metaParts.join(' | ')}`)
  lines.push('')

  // Count statuses strictly across currently visible tasks
  let workingCnt = 0
  let needsYouCnt = 0
  let snoozedCnt = 0
  let waitingCnt = 0
  let doneCnt = 0
  let otherCnt = 0
  for (const task of graph.tasks) {
    if (task.status === 'working') workingCnt += 1
    else if (task.status === 'needs_you') {
      if (task.isSnoozed) snoozedCnt += 1
      else needsYouCnt += 1
    } else if (task.status === 'waiting') waitingCnt += 1
    else if (task.status === 'done') doneCnt += 1
    else otherCnt += 1
  }

  lines.push(isEn ? '## Overview' : '## 总览统计')
  lines.push('')
  if (isEn) {
    lines.push('| Metric | Count |')
    lines.push('| --- | ---: |')
    lines.push(`| Visible Bots (Active) | ${graph.bots.length} (${graph.activeBotCount}) |`)
    lines.push(`| Visible Tasks | ${graph.visibleTaskCount} |`)
    lines.push(`| Running | ${workingCnt} |`)
    lines.push(`| Needs you | ${needsYouCnt} |`)
    if (snoozedCnt > 0) lines.push(`| Snoozed | ${snoozedCnt} |`)
    lines.push(`| Waiting | ${waitingCnt} |`)
    lines.push(`| Done | ${doneCnt} |`)
    if (otherCnt > 0) lines.push(`| Other (Planned/Failed/Canceled) | ${otherCnt} |`)
    lines.push(`| Cross-Bot Collaborations | ${graph.crossEdgeCount} |`)
  } else {
    lines.push('| 指标 | 数量 |')
    lines.push('| --- | ---: |')
    lines.push(`| 可见 Bot（活跃） | ${graph.bots.length}（${graph.activeBotCount}） |`)
    lines.push(`| 可见任务数 | ${graph.visibleTaskCount} |`)
    lines.push(`| 运行中 | ${workingCnt} |`)
    lines.push(`| 待拍板 | ${needsYouCnt} |`)
    if (snoozedCnt > 0) lines.push(`| 延后提醒 | ${snoozedCnt} |`)
    lines.push(`| 等待中 | ${waitingCnt} |`)
    lines.push(`| 已完成 | ${doneCnt} |`)
    if (otherCnt > 0) lines.push(`| 其他（计划/失败/取消） | ${otherCnt} |`)
    lines.push(`| 跨 Bot 协作弧线 | ${graph.crossEdgeCount} |`)
  }
  lines.push('')

  // Tasks grouped by Bot
  lines.push(isEn ? '## Tasks by Bot' : '## 按 Bot 分组任务明细')
  lines.push('')

  const tasksByBot = new Map<string, typeof graph.tasks>()
  for (const task of graph.tasks) {
    const arr = tasksByBot.get(task.botId) ?? []
    arr.push(task)
    tasksByBot.set(task.botId, arr)
  }

  const idleBotNames: string[] = []
  for (const bot of graph.bots) {
    const botTasks = tasksByBot.get(bot.botId) ?? []
    if (botTasks.length === 0) {
      idleBotNames.push(bot.botName)
      continue
    }

    lines.push(`### ${bot.botName} (\`${bot.agent}\`) — ${bot.summaryText}`)
    lines.push('')

    for (const task of botTasks) {
      const tg = snapshot.taskGraphs[task.taskId]
      const rootNode = tg?.nodes.find((n) => n.kind === 'item') ?? tg?.nodes[0]
      const numPrefix = task.itemNumber ? `#${task.itemNumber} ` : ''
      const snoozeHeadingSuffix =
        task.status === 'needs_you' && task.isSnoozed && typeof task.snoozedUntil === 'number'
          ? isEn
            ? ` [Snoozed until ${formatSnoozeUntilFull(task.snoozedUntil)}]`
            : ` [延后至 ${formatSnoozeUntilFull(task.snoozedUntil)}]`
          : ''
      lines.push(
        `#### ${numPrefix}${escapeMdInline(task.title)} — ${statusLabel(task.status, locale)}${snoozeHeadingSuffix}`
      )

      const details: string[] = []
      if (rootNode?.durationMs !== undefined) {
        details.push(
          `${isEn ? 'Duration' : '耗时'}: ${formatDuration(rootNode.durationMs)}`
        )
      }
      details.push(
        `${isEn ? 'Updated' : '最近活跃'}: ${formatClockTime(task.updatedAt)}`
      )
      if (task.roundCount > 0) {
        details.push(
          isEn
            ? `Workers: ${task.workerCount} (${task.roundCount} steps)`
            : `Worker: ${task.workerCount} 个（${task.roundCount} 轮）`
        )
      }
      if (task.subagentCount > 0) {
        details.push(`Subagents: ${task.subagentCount}`)
      }
      lines.push(`- ${details.join(' · ')}`)

      // Worker execution steps with multi-Worker session tags ([W1], [W2 · 审查 · 新 Worker])
      const workerStepNodes = (tg?.nodes.filter((n) => n.kind === 'worker' && !n.isSubWorker) ?? [])
        .slice()
        .sort((a, b) => (a.startedAt ?? 0) - (b.startedAt ?? 0))
      if (workerStepNodes.length > 0) {
        const mode = workerStepNodes[0]?.workerCollabMode
        const modeLabel =
          mode === 'serial_relay'
            ? t(locale, 'collabModeSerial')
            : mode === 'pingpong_handoff'
              ? t(locale, 'collabModePingPong')
              : mode === 'parallel_workers'
                ? t(locale, 'collabModeParallel')
                : t(locale, 'collabModeSingle')
        const stepHeading = isEn
          ? `- **Worker Steps** (${modeLabel}):`
          : `- **Worker 执行步骤**（${modeLabel}）：`
        lines.push(stepHeading)
        for (let si = 0; si < workerStepNodes.length; si += 1) {
          const wn = workerStepNodes[si]
          const wIdx = wn.workerIndex ?? 1
          const rolePart =
            wn.workerRole === 'review'
              ? ` · ${t(locale, 'workerRoleReview')}`
              : wn.workerRole === 'release'
                ? ` · ${t(locale, 'workerRoleRelease')}`
                : ''
          const newPart = wn.isNewWorker ? ` · ${t(locale, 'workerNewBadge')}` : ''
          const tag = `[W${wIdx}${rolePart}${newPart}]`
          const sessSuffix = wn.shortSessionId ? ` \`${wn.shortSessionId}\`` : ''
          const durSuffix = wn.durationMs ? ` (${formatDuration(wn.durationMs)})` : ''
          const extras: string[] = []
          const midCnt = wn.midRunMsgCount ?? wn.midRunMessages?.length ?? 0
          if (midCnt > 0) extras.push(`${t(locale, 'midRunBadgePrefix')} ×${midCnt}`)
          const askCnt = wn.workerAskCount ?? wn.workerAsks?.length ?? 0
          if (askCnt > 0) extras.push(`${t(locale, 'workerAskAnswered')} ×${askCnt}`)
          const escCnt = wn.escalationCount ?? wn.escalations?.length ?? 0
          if (escCnt > 0) {
            const rec = wn.escalations?.every((e) => e.recovered) ?? wn.status === 'done'
            extras.push(rec ? t(locale, 'escalationRecoveredBadge') : t(locale, 'escalationActiveBadge'))
          }
          if (wn.isRetry) extras.push(t(locale, 'retryBadge'))
          if (wn.remoteHost) extras.push(`${t(locale, 'remoteBadgePrefix')}: ${wn.remoteHost}`)
          if (wn.gateInfo) {
            extras.push(
              wn.gateInfo.status === 'pending'
                ? t(locale, 'gateBadgePending')
                : t(locale, 'gateBadgeResolved')
            )
          }
          const extraSuffix = extras.length > 0 ? ` — _${extras.join(' · ')}_` : ''
          lines.push(
            `  - #${si + 1} ${tag} ${escapeMdInline(wn.title)} — ${statusLabel(wn.status, locale)}${durSuffix}${sessSuffix}${extraSuffix}`
          )
        }
      }

      // Q&A decisions from TaskGraph
      const qaNodes = tg?.nodes.filter((n) => n.kind === 'qa') ?? []
      if (qaNodes.length > 0) {
        lines.push(isEn ? '- **Q&A Decisions**:' : '- **决策问答结论**：')
        for (const qn of qaNodes) {
          const rounds = qn.qaRounds ?? []
          if (rounds.length > 0) {
            for (const r of rounds) {
              const qText = escapeMdInline(r.prompts[0] ?? qn.title)
              const aText =
                r.status === 'answered'
                  ? escapeMdInline(r.answerText ?? (isEn ? 'Decided' : '已拍板'))
                  : isEn
                    ? '_Pending your decision_'
                    : '_待拍板_'
              const dur =
                r.responseDurationMs !== undefined ? ` (${formatDuration(r.responseDurationMs)})` : ''
              lines.push(
                isEn
                  ? `  - **Q:** ${qText} → **A:** ${aText}${dur}`
                  : `  - **问：** ${qText} → **答：** ${aText}${dur}`
              )
            }
          } else {
            const qText = escapeMdInline(qn.qaQuestionPreview ?? qn.title)
            const aText =
              qn.qaStatus === 'pending'
                ? isEn
                  ? '_Pending your decision_'
                  : '_待拍板_'
                : escapeMdInline(qn.qaAnswerPreview ?? '')
            lines.push(
              isEn
                ? `  - **Q:** ${qText} → **A:** ${aText}`
                : `  - **问：** ${qText} → **答：** ${aText}`
            )
          }
        }
      }

      // Automation / PR-Watch wake triggers & standalone decision gates
      const autoNodes = tg?.nodes.filter((n) => n.milestoneKind === 'automation' && n.automationInfo) ?? []
      if (autoNodes.length > 0) {
        lines.push(isEn ? '- **Automation Triggers**:' : '- **自动化 / 监听唤醒**：')
        for (const an of autoNodes) {
          const ai = an.automationInfo!
          const sched = ai.schedule ? ` (\`${ai.schedule}\`)` : ''
          lines.push(`  - ${escapeMdInline(ai.name)}${sched}`)
        }
      }

      // Deduplicated PR/MR & HTTP links across the task
      const linkMap = new Map<string, ExternalLinkRef>()
      if (tg) {
        for (const n of tg.nodes) {
          for (const lnk of n.links) {
            if (isHttpUrl(lnk.ref) && !linkMap.has(lnk.ref)) {
              linkMap.set(lnk.ref, lnk)
            }
          }
        }
      }
      if (linkMap.size > 0) {
        lines.push(isEn ? '- **PR / MR & Links**:' : '- **PR / MR 链接**：')
        for (const lnk of linkMap.values()) {
          lines.push(`  - [${escapeMdInline(lnk.label)}](${lnk.ref})`)
        }
      }

      lines.push('')
    }
  }

  if (idleBotNames.length > 0) {
    lines.push(
      isEn
        ? `> Idle Bots in current view (${idleBotNames.length}): ${idleBotNames.join(', ')}`
        : `> 当前视图下空闲 Bot（${idleBotNames.length}）：${idleBotNames.join('、')}`
    )
    lines.push('')
  }

  // Visible Cross-Bot Collaborations
  const crossEdges = graph.edges.filter((e) => e.category === 'cross_bot_corridor')
  if (crossEdges.length > 0) {
    lines.push(isEn ? '## Cross-Bot Collaborations' : '## 跨 Bot 协作汇总')
    lines.push('')
    if (isEn) {
      lines.push('| From | Relation | To | Count | Latest Subject |')
      lines.push('| --- | --- | --- | ---: | --- |')
    } else {
      lines.push('| 发起方 | 协作类型 | 接收方 | 次数 | 最新主题 |')
      lines.push('| --- | --- | --- | ---: | --- |')
    }
    for (const ce of crossEdges) {
      const relKind =
        ce.kind === 'cross_bot_handoff'
          ? 'handoff'
          : ce.kind === 'cross_bot_sync'
            ? 'sync_back'
            : 'question'
      lines.push(
        `| ${escapeMdInline(ce.fromBotName ?? ce.from)} | ${crossRelationLabel(relKind, locale)} | ${escapeMdInline(ce.toBotName ?? ce.to)} | ${ce.count ?? 1} | ${escapeMdInline(ce.subject ?? '—')} |`
      )
    }
    lines.push('')
  }

  return `${lines.join('\n').trimEnd()}\n`
}

// ==================== Offscreen 2× HiDPI Pure Canvas 2D PNG Exporter ====================

export interface ExportCanvasLayout {
  logicalWidth: number
  logicalHeight: number
  pixelWidth: number
  pixelHeight: number
  dpr: number
  offsetX: number
  offsetY: number
  headerHeight: number
  legendHeight: number
}

export function computeExportCanvasLayout(
  graph: Pick<UnifiedCanvasGraph, 'bounds'>,
  requestedDpr = 2
): ExportCanvasLayout {
  const padX = 32
  const headerHeight = 56
  const legendHeight = 52
  const padBottom = 18

  const logicalWidth = Math.max(960, Math.ceil(graph.bounds.width + padX * 2))
  const logicalHeight = Math.max(
    480,
    Math.ceil(headerHeight + graph.bounds.height + legendHeight + padBottom)
  )

  // Cap physical bitmap safely at 8192px so giant graphs never fail canvas allocation
  const maxDim = 8192
  const safeDpr = Math.min(requestedDpr, maxDim / logicalWidth, maxDim / logicalHeight)
  const dpr = Math.max(1, Math.round(safeDpr * 100) / 100)

  return {
    logicalWidth,
    logicalHeight,
    pixelWidth: Math.round(logicalWidth * dpr),
    pixelHeight: Math.round(logicalHeight * dpr),
    dpr,
    offsetX: padX,
    offsetY: headerHeight,
    headerHeight,
    legendHeight
  }
}

interface ExportThemePalette {
  bg: string
  surface: string
  elevated: string
  mutedBg: string
  fg: string
  fgMuted: string
  border: string
  borderSubtle: string
  laneBg: string
  laneBorder: string
  gridDot: string
  working: string
  workingSoft: string
  workingInk: string
  needsYou: string
  needsYouSoft: string
  needsYouInk: string
  snoozed: string
  snoozedSoft: string
  snoozedInk: string
  snoozedBorder: string
  waiting: string
  waitingSoft: string
  waitingInk: string
  done: string
  doneSoft: string
  doneInk: string
  failed: string
  failedSoft: string
  edgeFlow: string
  edgeFlowActive: string
  edgeFollowup: string
  edgeSubworker: string
  edgeSubagent: string
  edgeHandoff: string
  edgeSync: string
  edgeQuestion: string
  fontSans: string
  fontMono: string
}

function readExportPalette(): ExportThemePalette {
  const cs = getComputedStyle(document.documentElement)
  const get = (name: string, fallback: string) => cs.getPropertyValue(name).trim() || fallback
  const isLight =
    document.documentElement.classList.contains('light') ||
    document.documentElement.dataset.themeOverride === 'light'

  return {
    bg: get('--btg-bg', isLight ? '#f6f8fb' : '#0c1017'),
    surface: get('--btg-surface', isLight ? '#ffffff' : '#141a23'),
    elevated: get('--btg-elevated', isLight ? '#ffffff' : '#1b2330'),
    mutedBg: get('--btg-muted-bg', isLight ? '#eef2f7' : '#1e2633'),
    fg: get('--btg-fg', isLight ? '#1f2937' : '#e8eef6'),
    fgMuted: get('--btg-fg-muted', isLight ? '#5b687a' : '#8b9bb0'),
    border: get('--btg-border', isLight ? '#dce3ee' : '#2a3546'),
    borderSubtle: get('--btg-border-subtle', isLight ? '#e6ecf4' : 'rgba(42,53,70,0.72)'),
    laneBg: get('--btg-lane-bg', isLight ? 'rgba(255,255,255,0.68)' : 'rgba(20,26,35,0.52)'),
    laneBorder: get('--btg-lane-border', isLight ? '#dce4ef' : 'rgba(42,53,70,0.72)'),
    gridDot: get('--btg-grid-dot', isLight ? 'rgba(100,116,139,0.22)' : 'rgba(148,163,184,0.18)'),
    working: get('--st-working', isLight ? '#0284c7' : '#38bdf8'),
    workingSoft: get('--st-working-soft', isLight ? '#eef7fd' : '#152736'),
    workingInk: get('--st-working-ink', isLight ? '#0369a1' : '#7dd3fc'),
    needsYou: get('--st-needs-you', isLight ? '#d97706' : '#f59e0b'),
    needsYouSoft: get('--st-needs-you-soft', isLight ? '#fef7e6' : '#2a2215'),
    needsYouInk: get('--st-needs-you-ink', isLight ? '#b45309' : '#fbbf24'),
    snoozed: get('--st-snoozed', isLight ? '#5b6d96' : '#93a8d8'),
    snoozedSoft: get('--st-snoozed-soft', isLight ? '#f1f4fa' : '#1b2232'),
    snoozedInk: get('--st-snoozed-ink', isLight ? '#3f4f73' : '#c2d2f4'),
    snoozedBorder: get('--st-snoozed-border', isLight ? '#c4d0e6' : '#4a5a7a'),
    waiting: get('--st-waiting', isLight ? '#7c3aed' : '#a78bfa'),
    waitingSoft: get('--st-waiting-soft', isLight ? '#f4f0fe' : '#211c33'),
    waitingInk: get('--st-waiting-ink', isLight ? '#6d28d9' : '#c4b5fd'),
    done: get('--st-done', isLight ? '#059669' : '#34d399'),
    doneSoft: get('--st-done-soft', isLight ? '#ecfaf4' : '#122822'),
    doneInk: get('--st-done-ink', isLight ? '#047857' : '#6ee7b7'),
    failed: get('--st-failed', isLight ? '#dc2626' : '#f87171'),
    failedSoft: get('--st-failed-soft', isLight ? '#fef1f1' : '#2d181c'),
    edgeFlow: get('--edge-flow', isLight ? 'rgba(100,116,139,0.56)' : 'rgba(148,163,184,0.54)'),
    edgeFlowActive: get('--edge-flow-active', isLight ? '#0284c7' : '#38bdf8'),
    edgeFollowup: get('--edge-followup', isLight ? '#b45309' : '#fbbf24'),
    edgeSubworker: get('--edge-subworker', isLight ? '#2563eb' : '#60a5fa'),
    edgeSubagent: get('--edge-subagent', isLight ? '#9333ea' : '#c084fc'),
    edgeHandoff: get('--edge-handoff', isLight ? '#e11d48' : '#fb7185'),
    edgeSync: get('--edge-sync', isLight ? '#0891b2' : '#22d3ee'),
    edgeQuestion: get('--edge-question', isLight ? '#0d9488' : '#2dd4bf'),
    fontSans:
      '-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Microsoft YaHei", sans-serif',
    fontMono: 'ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace'
  }
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const rad = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + rad, y)
  ctx.arcTo(x + w, y, x + w, y + h, rad)
  ctx.arcTo(x + w, y + h, x, y + h, rad)
  ctx.arcTo(x, y + h, x, y, rad)
  ctx.arcTo(x, y, x + w, y, rad)
  ctx.closePath()
}

function truncateCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string {
  if (maxWidth <= 8) return ''
  if (ctx.measureText(text).width <= maxWidth) return text
  let lo = 0
  let hi = text.length
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2)
    if (ctx.measureText(`${text.slice(0, mid)}…`).width <= maxWidth) {
      lo = mid
    } else {
      hi = mid - 1
    }
  }
  return lo > 0 ? `${text.slice(0, lo)}…` : '…'
}

function drawWrappedTwoLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight: number
): void {
  if (ctx.measureText(text).width <= maxWidth) {
    ctx.fillText(text, x, y)
    return
  }
  let split = text.length
  for (let i = 1; i <= text.length; i += 1) {
    if (ctx.measureText(text.slice(0, i)).width > maxWidth) {
      split = Math.max(1, i - 1)
      break
    }
  }
  // Prefer breaking cleanly on space for Latin text
  const lastSpace = text.lastIndexOf(' ', split)
  if (lastSpace > split * 0.55) {
    split = lastSpace
  }
  const line1 = text.slice(0, split).trimEnd()
  const rest = text.slice(split).trimStart()
  ctx.fillText(line1, x, y)
  ctx.fillText(truncateCanvasText(ctx, rest, maxWidth), x, y + lineHeight)
}

function statusStrokeColor(status: NodeStatus, p: ExportThemePalette): string {
  switch (status) {
    case 'working':
      return p.working
    case 'needs_you':
      return p.needsYou
    case 'waiting':
      return p.waiting
    case 'done':
      return p.done
    case 'failed':
      return p.failed
    default:
      return p.fgMuted
  }
}

function drawArrowHead(
  ctx: CanvasRenderingContext2D,
  tipX: number,
  tipY: number,
  fromX: number,
  fromY: number,
  color: string
): void {
  const angle = Math.atan2(tipY - fromY, tipX - fromX)
  const size = 6.5
  ctx.save()
  ctx.fillStyle = color
  ctx.beginPath()
  ctx.moveTo(tipX, tipY)
  ctx.lineTo(tipX - size * Math.cos(angle - Math.PI / 6), tipY - size * Math.sin(angle - Math.PI / 6))
  ctx.lineTo(tipX - size * Math.cos(angle + Math.PI / 6), tipY - size * Math.sin(angle + Math.PI / 6))
  ctx.closePath()
  ctx.fill()
  ctx.restore()
}

export function renderGraphToPngArrayBuffer(params: {
  graph: UnifiedCanvasGraph
  locale: ResolvedLocale
  statsText: string
  generatedAt?: number
  dpr?: number
}): ArrayBuffer {
  const { graph, locale, statsText, generatedAt, dpr = 2 } = params
  const palette = readExportPalette()
  const theme: 'light' | 'dark' =
    document.documentElement.classList.contains('light') ||
    document.documentElement.dataset.themeOverride === 'light'
      ? 'light'
      : 'dark'
  const layout = computeExportCanvasLayout(graph, dpr)

  const canvas = document.createElement('canvas')
  canvas.width = layout.pixelWidth
  canvas.height = layout.pixelHeight
  const ctx = canvas.getContext('2d')
  if (!ctx) {
    throw new Error('2D canvas context unavailable')
  }

  ctx.scale(layout.dpr, layout.dpr)
  ctx.textBaseline = 'middle'

  // 1. Background + engineering dot-grid
  ctx.fillStyle = palette.bg
  ctx.fillRect(0, 0, layout.logicalWidth, layout.logicalHeight)
  ctx.fillStyle = palette.gridDot
  for (let gx = 12; gx < layout.logicalWidth; gx += 24) {
    for (let gy = layout.headerHeight + 12; gy < layout.logicalHeight - layout.legendHeight; gy += 24) {
      ctx.beginPath()
      ctx.arc(gx, gy, 1.05, 0, Math.PI * 2)
      ctx.fill()
    }
  }

  // 2. Clean Top Header Strip
  ctx.fillStyle = palette.surface
  ctx.fillRect(0, 0, layout.logicalWidth, layout.headerHeight)
  ctx.strokeStyle = palette.borderSubtle
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.moveTo(0, layout.headerHeight - 0.5)
  ctx.lineTo(layout.logicalWidth, layout.headerHeight - 0.5)
  ctx.stroke()

  ctx.fillStyle = palette.working
  drawRoundedRect(ctx, 20, 16, 24, 24, 7)
  ctx.fill()
  ctx.fillStyle = '#ffffff'
  ctx.font = `600 11px ${palette.fontMono}`
  ctx.textAlign = 'center'
  ctx.fillText('BG', 32, 28.5)
  ctx.textAlign = 'left'

  ctx.fillStyle = palette.fg
  ctx.font = `600 14.5px ${palette.fontSans}`
  const titleText = t(locale, 'appTitle')
  ctx.fillText(titleText, 54, 28.5)
  const titleW = ctx.measureText(titleText).width

  // Stats pill
  ctx.font = `500 11.5px ${palette.fontSans}`
  const statsW = ctx.measureText(statsText).width + 26
  const statsX = 54 + titleW + 14
  ctx.fillStyle = palette.mutedBg
  drawRoundedRect(ctx, statsX, 16, statsW, 24, 12)
  ctx.fill()
  ctx.strokeStyle = palette.borderSubtle
  ctx.stroke()
  ctx.fillStyle = palette.done
  ctx.beginPath()
  ctx.arc(statsX + 11, 28, 3, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = palette.fg
  ctx.fillText(statsText, statsX + 19, 28.5)

  // Right timestamp stamp
  const stamp = formatClockTime(generatedAt ?? Date.now())
  ctx.fillStyle = palette.fgMuted
  ctx.font = `500 11px ${palette.fontMono}`
  ctx.textAlign = 'right'
  ctx.fillText(stamp, layout.logicalWidth - 22, 28.5)
  ctx.textAlign = 'left'

  // 3. Translate into graph world coordinate space
  ctx.save()
  ctx.translate(layout.offsetX, layout.offsetY)

  // 3a. Horizontal Bot Swimlane Bands
  for (const band of graph.bands) {
    drawRoundedRect(ctx, band.x, band.y, band.width, band.height, 16)
    ctx.fillStyle = palette.laneBg
    ctx.fill()
    ctx.strokeStyle = palette.laneBorder
    ctx.lineWidth = 1
    ctx.stroke()
  }

  // Idle divider
  if (graph.idleDividerY !== undefined && graph.idleDividerX !== undefined && graph.idleBotCount > 0) {
    ctx.fillStyle = palette.fgMuted
    ctx.font = `500 11px ${palette.fontSans}`
    const idleTxt =
      locale === 'en'
        ? `Idle Bots (${graph.idleBotCount})`
        : `空闲 Bot (${graph.idleBotCount})`
    ctx.fillText(idleTxt, graph.idleDividerX, graph.idleDividerY + 10)
  }

  // 3b. Edges & Pills
  const boxMap = new Map<string, { x: number; y: number; width: number; height: number }>()
  const nodeKindMap = new Map<string, Pick<GraphNode, 'kind'>>()
  for (const b of graph.bots) {
    boxMap.set(b.id, b)
    nodeKindMap.set(b.id, { kind: 'bot' })
  }
  for (const tNode of graph.tasks) {
    boxMap.set(tNode.id, tNode)
    nodeKindMap.set(tNode.id, { kind: 'item' })
  }
  for (const cn of graph.chainNodes) {
    boxMap.set(cn.id, cn)
    nodeKindMap.set(cn.id, { kind: cn.node.kind })
  }

  const pillsToDraw: Array<{ x: number; y: number; label: string; color: string }> = []

  const edgeStroke = (edge: UnifiedEdge): { color: string; dash: number[]; width: number } => {
    switch (edge.kind) {
      case 'owns':
        return {
          color: edge.isActiveFlow ? palette.edgeFlowActive : palette.edgeFlow,
          dash: [],
          width: edge.isExpandedBranch || edge.isActiveFlow ? 2 : 1.5
        }
      case 'follow_up':
        return { color: palette.edgeFollowup, dash: [], width: 2 }
      case 'retry':
        return { color: palette.edgeFollowup, dash: [5, 3.5], width: 2 }
      case 'sub_worker':
        return { color: palette.edgeSubworker, dash: [], width: 2 }
      case 'subagent':
        return { color: palette.edgeSubagent, dash: [], width: 2 }
      case 'cross_bot_handoff':
        return { color: palette.edgeHandoff, dash: [6, 4], width: 2.1 }
      case 'cross_bot_sync':
        return { color: palette.edgeSync, dash: [6, 4], width: 2.1 }
      case 'cross_bot_question':
        return { color: palette.edgeQuestion, dash: [4, 4], width: 2.1 }
      default:
        return {
          color: edge.isActiveFlow ? palette.edgeFlowActive : palette.edgeFlow,
          dash: [],
          width: 1.9
        }
    }
  }

  for (const edge of graph.edges) {
    const from = boxMap.get(edge.from)
    const to = boxMap.get(edge.to)
    if (!from || !to) continue
    const st = edgeStroke(edge)

    ctx.save()
    ctx.strokeStyle = st.color
    ctx.lineWidth = st.width
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.setLineDash(st.dash)
    ctx.beginPath()

    let labelX = 0
    let labelY = 0
    let arrowFromX = 0
    let arrowFromY = 0
    let arrowTipX = 0
    let arrowTipY = 0
    let drawArrow = edge.kind !== 'owns' || Boolean(edge.isActiveFlow)

    if (edge.category === 'owns') {
      const x1 = from.x + from.width
      const y1 = from.y + from.height / 2
      const x2 = to.x - 1
      const y2 = to.y + to.height / 2
      const busX = edge.busX ?? x1 + 28
      ctx.moveTo(x1, y1)
      if (Math.abs(y2 - y1) <= 2) {
        ctx.lineTo(x2, y2)
        arrowFromX = x1
        arrowFromY = y1
      } else {
        const dir = y2 > y1 ? 1 : -1
        const r = Math.min(10, Math.abs(y2 - y1) / 2, Math.abs(busX - x1) / 2)
        ctx.lineTo(busX - r, y1)
        ctx.quadraticCurveTo(busX, y1, busX, y1 + dir * r)
        ctx.lineTo(busX, y2 - dir * r)
        ctx.quadraticCurveTo(busX, y2, busX + r, y2)
        ctx.lineTo(x2, y2)
        arrowFromX = busX
        arrowFromY = y2
      }
      arrowTipX = x2
      arrowTipY = y2
      drawArrow = Boolean(edge.isActiveFlow)
    } else if (edge.category === 'cross_bot_corridor') {
      const x1 = from.x
      const y1 = edge.fromPortY ?? from.y + from.height / 2
      const x2 = to.x - 1
      const y2 = edge.toPortY ?? to.y + to.height / 2
      const cx = edge.corridorX ?? Math.max(16, x1 - 72)
      const dir = y2 >= y1 ? 1 : -1
      const r = Math.min(12, Math.abs(y2 - y1) / 2, Math.abs(x1 - cx) / 2)
      ctx.moveTo(x1, y1)
      ctx.lineTo(cx + r, y1)
      ctx.quadraticCurveTo(cx, y1, cx, y1 + dir * r)
      ctx.lineTo(cx, y2 - dir * r)
      ctx.quadraticCurveTo(cx, y2, cx + r, y2)
      ctx.lineTo(x2, y2)
      arrowFromX = cx
      arrowFromY = y2
      arrowTipX = x2
      arrowTipY = y2
      labelX = edge.labelX ?? cx
      labelY = edge.labelY ?? (y1 + y2) / 2
    } else if (
      edge.anchoredCollapsedGroupId &&
      edge.anchorOffsetY !== undefined &&
      edge.kind !== 'flow' &&
      to.y >= from.y + from.height - 2
    ) {
      const x1 = from.x
      const rawAnchorY = from.y + edge.anchorOffsetY
      const fromMidY = from.y + from.height / 2
      const y1 =
        Math.abs(rawAnchorY - fromMidY) < 16
          ? Math.min(from.y + from.height - 14, fromMidY + 18)
          : rawAnchorY
      const gutterX = from.x - 14
      const x2 = to.x - 1
      const y2 = to.y + to.height / 2
      const r1 = Math.min(8, Math.abs(y2 - y1) / 2, Math.abs(x1 - gutterX))
      const r2 = Math.min(11, Math.max(5, (x2 - gutterX) * 0.25, Math.abs(y2 - y1) * 0.25))
      ctx.moveTo(x1, y1)
      ctx.lineTo(gutterX + r1, y1)
      ctx.quadraticCurveTo(gutterX, y1, gutterX, y1 + r1)
      ctx.lineTo(gutterX, y2 - r2)
      ctx.quadraticCurveTo(gutterX, y2, gutterX + r2, y2)
      ctx.lineTo(x2, y2)
      arrowFromX = gutterX + r2
      arrowFromY = y2
      arrowTipX = x2
      arrowTipY = y2
      labelX = (from.x + L2_TRUNK_OFFSET_X + 12 + x2 - 8) / 2
      labelY = y2
    } else if ((edge.kind !== 'flow' || edge.parallelWorker) && to.y >= from.y + from.height - 2) {
      const trunkX = from.x + L2_TRUNK_OFFSET_X
      const y1 = from.y + from.height
      const x2 = to.x - 1
      const y2 = to.y + to.height / 2
      const r = Math.min(11, Math.max(5, (x2 - trunkX) * 0.25, (y2 - y1) * 0.25))
      ctx.moveTo(trunkX, y1)
      ctx.lineTo(trunkX, y2 - r)
      ctx.quadraticCurveTo(trunkX, y2, trunkX + r, y2)
      ctx.lineTo(x2, y2)
      arrowFromX = trunkX + r
      arrowFromY = y2
      arrowTipX = x2
      arrowTipY = y2
      labelX = (trunkX + r + 2 + x2 - 8) / 2
      labelY = y2
    } else {
      const x1 = from.x + from.width
      const y1 = from.y + from.height / 2
      const x2 = to.x - 1
      const y2 = to.y + to.height / 2
      ctx.moveTo(x1, y1)
      if (Math.abs(y2 - y1) <= 2) {
        ctx.lineTo(x2, y2)
      } else {
        const dx = Math.max(24, Math.abs(x2 - x1) * 0.45)
        ctx.bezierCurveTo(x1 + dx, y1, x2 - dx, y2, x2, y2)
      }
      arrowFromX = x1
      arrowFromY = y2
      arrowTipX = x2
      arrowTipY = y2
      labelX = (x1 + x2 - 6) / 2
      labelY = (y1 + y2) / 2
    }

    ctx.stroke()
    ctx.restore()

    if (drawArrow) {
      drawArrowHead(ctx, arrowTipX, arrowTipY, arrowFromX, arrowFromY, st.color)
    }

    const fromKind = nodeKindMap.get(edge.from)
    if (
      (edge.category === 'cross_bot_corridor' && edge.label) ||
      (edge.category === 'chain' && shouldShowEdgeLabel(edge, fromKind))
    ) {
      pillsToDraw.push({ x: labelX, y: labelY, label: edge.label!, color: st.color })
    }
  }

  // 3c. Column 1 Bots
  for (const bot of graph.bots) {
    ctx.save()
    if (bot.isIdle) ctx.globalAlpha = 0.68
    drawRoundedRect(ctx, bot.x, bot.y, bot.width, bot.height, 13)
    ctx.fillStyle = palette.elevated
    ctx.fill()
    const isLinkedOnly = Boolean(bot.isCollabLinked && bot.totalVisibleTasks === 0)
    ctx.strokeStyle = isLinkedOnly
      ? palette.edgeSync
      : bot.status === 'working'
        ? palette.working
        : bot.isSnoozedOnly
          ? palette.snoozedBorder
          : bot.status === 'needs_you'
            ? palette.needsYou
            : palette.border
    ctx.lineWidth = bot.status === 'working' ? 1.8 : 1.3
    if (bot.isIdle) ctx.setLineDash([4, 3])
    ctx.stroke()
    ctx.setLineDash([])

    // Avatar
    const avX = bot.x + 12
    const avY = bot.y + (bot.height - 32) / 2
    drawRoundedRect(ctx, avX, avY, 32, 32, 9)
    ctx.fillStyle = bot.isIdle
      ? palette.mutedBg
      : isLinkedOnly
        ? palette.mutedBg
        : bot.isSnoozedOnly
          ? palette.snoozedSoft
          : palette.workingSoft
    ctx.fill()
    ctx.strokeStyle = isLinkedOnly
      ? palette.edgeSync
      : bot.isSnoozedOnly
        ? palette.snoozedBorder
        : palette.border
    ctx.lineWidth = 1
    ctx.stroke()
    ctx.fillStyle = bot.isIdle
      ? palette.fgMuted
      : isLinkedOnly
        ? palette.edgeSync
        : bot.isSnoozedOnly
          ? palette.snoozedInk
          : palette.workingInk
    ctx.font = `600 11px ${palette.fontMono}`
    ctx.textAlign = 'center'
    ctx.fillText(botInitials(bot.botName), avX + 16, avY + 16.5)
    ctx.textAlign = 'left'

    // Semantic status icon + Name
    const infoX = avX + 41
    drawSemanticIconOnCanvas(
      ctx,
      isLinkedOnly
        ? 'cross_sync'
        : bot.isSnoozedOnly
          ? 'status_snoozed'
          : statusToIconId(bot.status),
      infoX,
      bot.y + 19,
      12,
      isLinkedOnly
        ? palette.edgeSync
        : bot.isSnoozedOnly
          ? palette.snoozed
          : statusStrokeColor(bot.status, palette)
    )

    ctx.fillStyle = palette.fg
    ctx.font = `500 13px ${palette.fontSans}`
    ctx.fillText(
      truncateCanvasText(ctx, bot.botName, bot.width - 82),
      infoX + 16,
      bot.y + 25.5
    )

    ctx.fillStyle = palette.fgMuted
    ctx.font = `400 11px ${palette.fontSans}`
    ctx.fillText(
      truncateCanvasText(ctx, bot.summaryText, bot.width - 66),
      infoX,
      bot.y + 46
    )
    ctx.restore()
  }

  // 3d. Column 2 Tasks
  const exportNowMs = generatedAt ?? Date.now()
  for (const task of graph.tasks) {
    ctx.save()
    const isTaskSnoozed =
      task.status === 'needs_you' &&
      Boolean(task.isSnoozed) &&
      typeof task.snoozedUntil === 'number'
    const stColor = isTaskSnoozed ? palette.snoozed : statusStrokeColor(task.status, palette)
    drawRoundedRect(ctx, task.x, task.y, task.width, task.height, 12)
    ctx.fillStyle = isTaskSnoozed
      ? palette.snoozedSoft
      : task.status === 'needs_you'
        ? palette.needsYouSoft
        : task.status === 'working'
          ? palette.workingSoft
          : palette.surface
    ctx.fill()
    ctx.strokeStyle = isTaskSnoozed
      ? task.isExpanded
        ? palette.snoozed
        : palette.snoozedBorder
      : task.status === 'needs_you'
        ? palette.needsYou
        : task.isExpanded || task.status === 'working'
          ? palette.working
          : palette.border
    ctx.lineWidth =
      !isTaskSnoozed && (task.status === 'needs_you' || task.status === 'working') ? 1.8 : 1.35
    ctx.stroke()

    // Left semantic accent stripe
    ctx.fillStyle = stColor
    drawRoundedRect(ctx, task.x + 1, task.y + 6, 3.5, task.height - 12, 2)
    ctx.fill()

    // Header row: semantic status icon, #num, status text or snooze pill
    const innerX = task.x + 13
    drawSemanticIconOnCanvas(
      ctx,
      isTaskSnoozed ? 'status_snoozed' : statusToIconId(task.status),
      innerX + 5,
      task.y + 18,
      12,
      stColor
    )

    const numTxt = task.itemNumber ? `#${task.itemNumber}` : t(locale, 'sessionBadge')
    ctx.fillStyle = palette.fg
    ctx.font = `600 11px ${palette.fontMono}`
    ctx.fillText(numTxt, innerX + 14, task.y + 18.5)
    const numW = ctx.measureText(numTxt).width

    if (isTaskSnoozed && task.snoozedUntil !== undefined) {
      const snoozeLbl = formatSnoozeBadgeLabel(task.snoozedUntil, exportNowMs, locale)
      ctx.font = `500 9.8px ${palette.fontMono}`
      const maxBadgeW = Math.max(80, task.width - (numW + 40))
      const clippedSnooze = truncateCanvasText(ctx, snoozeLbl, maxBadgeW - 12)
      const sBadgeW = ctx.measureText(clippedSnooze).width + 12
      const sBadgeX = task.x + task.width - 10 - sBadgeW
      drawRoundedRect(ctx, sBadgeX, task.y + 9.5, sBadgeW, 18, 9)
      ctx.fillStyle = palette.surface
      ctx.fill()
      ctx.strokeStyle = palette.snoozedBorder
      ctx.lineWidth = 1
      ctx.stroke()
      ctx.fillStyle = palette.snoozedInk
      ctx.fillText(clippedSnooze, sBadgeX + 6, task.y + 18.5)
    } else {
      ctx.fillStyle = stColor
      ctx.font = `500 10.8px ${palette.fontSans}`
      ctx.fillText(statusLabel(task.status, locale), innerX + 20 + numW, task.y + 18.5)

      ctx.fillStyle = palette.fgMuted
      ctx.font = `400 10.2px ${palette.fontSans}`
      ctx.textAlign = 'right'
      ctx.fillText(
        formatRelativeTime(task.updatedAt, exportNowMs, locale),
        task.x + task.width - 11,
        task.y + 18.5
      )
      ctx.textAlign = 'left'
    }

    // Title (up to 2 lines)
    ctx.fillStyle = palette.fg
    ctx.font = `500 12.2px ${palette.fontSans}`
    drawWrappedTwoLines(ctx, task.title, innerX, task.y + 39, task.width - 25, 16)

    // Footer expand chip
    const expLabel = task.isExpanded ? t(locale, 'taskExpandedBtn') : task.expandHint
    ctx.font = `500 10.4px ${palette.fontSans}`
    const pillW = Math.min(130, ctx.measureText(expLabel).width + 16)
    const pillX = task.x + task.width - 10 - pillW
    const pillY = task.y + task.height - 26
    drawRoundedRect(ctx, pillX, pillY, pillW, 19, 9.5)
    ctx.fillStyle = task.isExpanded ? palette.workingSoft : palette.mutedBg
    ctx.fill()
    ctx.strokeStyle = task.isExpanded ? palette.working : palette.border
    ctx.lineWidth = 1
    ctx.stroke()
    ctx.fillStyle = task.isExpanded ? palette.workingInk : palette.fgMuted
    ctx.textAlign = 'center'
    ctx.fillText(
      truncateCanvasText(ctx, expLabel, pillW - 10),
      pillX + pillW / 2,
      pillY + 9.8
    )
    ctx.textAlign = 'left'
    ctx.restore()
  }

  // 3e. Column 3+ Expanded Chain Nodes
  for (const cn of graph.chainNodes) {
    const node = cn.node
    ctx.save()

    if (node.isWorkerContainer && node.containerItems && node.containerItems.length > 0) {
      const isPingPong =
        node.workerCollabMode === 'pingpong_handoff' && (node.workerSessions?.length ?? 0) >= 2
      const isMultiIndexed =
        (node.workerCollabMode === 'serial_relay' ||
          node.workerCollabMode === 'parallel_workers') &&
        node.workerIndex !== undefined
      const isSingleSession = (node.workerCollabMode ?? 'single_session') === 'single_session'
      const boxColors = isMultiIndexed
        ? getWorkerPaletteColors(node.workerIndex, node.workerRole, theme)
        : null

      drawRoundedRect(ctx, node.x, node.y, node.width, node.height, 14)
      ctx.fillStyle = palette.surface
      ctx.fill()
      ctx.strokeStyle =
        node.status === 'working'
          ? palette.working
          : (boxColors?.border ?? palette.edgeSubworker)
      ctx.lineWidth = node.status === 'working' ? 1.8 : 1.4
      ctx.stroke()

      // Header bar
      ctx.save()
      drawRoundedRect(ctx, node.x, node.y, node.width, 44, 14)
      ctx.fillStyle = boxColors?.soft ?? palette.workingSoft
      ctx.fill()
      ctx.restore()

      let titleStartX = node.x + 14
      if (isMultiIndexed && node.workerIndex !== undefined && boxColors) {
        const wLabel =
          node.workerRole === 'review'
            ? `W${node.workerIndex} · ${t(locale, 'workerRoleReview')}`
            : node.workerRole === 'release'
              ? `W${node.workerIndex} · ${t(locale, 'workerRoleRelease')}`
              : `W${node.workerIndex}`
        ctx.font = `600 10.4px ${palette.fontSans}`
        const badgeW = ctx.measureText(wLabel).width + 26
        drawRoundedRect(ctx, titleStartX, node.y + 12, badgeW, 20, 6)
        ctx.fillStyle = boxColors.soft
        ctx.fill()
        ctx.strokeStyle = boxColors.border
        ctx.lineWidth = 1
        ctx.stroke()
        drawSemanticIconOnCanvas(
          ctx,
          workerRoleToIconId(node.workerRole),
          titleStartX + 5,
          node.y + 16.5,
          11,
          boxColors.accent
        )
        ctx.fillStyle = boxColors.accent
        ctx.fillText(wLabel, titleStartX + 19, node.y + 22.5)
        titleStartX += badgeW + 7
      } else {
        drawSemanticIconOnCanvas(
          ctx,
          isPingPong ? 'session_handoff' : workerRoleToIconId(node.workerRole),
          titleStartX,
          node.y + 16,
          13,
          palette.workingInk
        )
        titleStartX += 18
      }

      const headerTitle = isPingPong
        ? locale === 'en'
          ? `${t(locale, 'workerHandoffHeaderPrefix')} · ${node.workerSessions?.length ?? 2} Workers`
          : `${t(locale, 'workerHandoffHeaderPrefix')} · ${node.workerSessions?.length ?? 2} Worker`
        : isMultiIndexed
          ? node.workerGroupLabel ?? t(locale, 'workerContainerDefaultTitle')
          : node.workerGroupLabel
            ? `Worker · ${node.workerGroupLabel}`
            : t(locale, 'workerContainerDefaultTitle')
      const countText = isSingleSession
        ? formatSingleSessionCountLabel(locale, node.workerStepsCount ?? node.containerItems.length)
        : locale === 'en'
          ? `${node.workerStepsCount ?? node.containerItems.length} steps`
          : `${node.workerStepsCount ?? node.containerItems.length} 轮`

      ctx.fillStyle = palette.fg
      ctx.font = `500 12.2px ${palette.fontSans}`
      const maxTitleW = Math.max(60, node.x + node.width - titleStartX - 134)
      const shownTitle = truncateCanvasText(ctx, headerTitle, maxTitleW)
      ctx.fillText(shownTitle, titleStartX, node.y + 23)
      const shownTitleW = ctx.measureText(shownTitle).width

      // Count pill (e.g. `单会话 · 12 轮` or `6 轮`)
      ctx.font = `500 10px ${palette.fontMono}`
      const cPillW = ctx.measureText(countText).width + 12
      const cPillX = titleStartX + shownTitleW + 6
      if (cPillX + cPillW < node.x + node.width - 54) {
        drawRoundedRect(ctx, cPillX, node.y + 13, cPillW, 18, 9)
        ctx.fillStyle = palette.mutedBg
        ctx.fill()
        ctx.fillStyle = palette.workingInk
        ctx.fillText(countText, cPillX + 6, node.y + 22.5)
      }

      const durTxt = node.durationMs ? formatDuration(node.durationMs) : ''
      if (durTxt) {
        ctx.fillStyle = palette.fgMuted
        ctx.font = `500 10.6px ${palette.fontMono}`
        ctx.textAlign = 'right'
        ctx.fillText(durTxt, node.x + node.width - 13, node.y + 23)
        ctx.textAlign = 'left'
      }

      // Optional ping-pong session legend strip (height 28px)
      let iy = node.y + 54
      if (isPingPong && node.workerSessions) {
        ctx.fillStyle = palette.mutedBg
        ctx.fillRect(node.x + 1, node.y + 45, node.width - 2, 27)
        let lx = node.x + 11
        for (const sess of node.workerSessions) {
          const sc = getWorkerPaletteColors(sess.index, sess.role, theme)
          const roleText =
            sess.role === 'review' ? t(locale, 'workerRoleReview') : t(locale, 'workerRoleDev')
          const chipTxt = `W${sess.index} · ${roleText} (${sess.stepCount})`
          ctx.font = `500 10px ${palette.fontSans}`
          const cw = ctx.measureText(chipTxt).width + 14
          if (lx + cw > node.x + node.width - 10) break
          drawRoundedRect(ctx, lx, node.y + 49, cw, 19, 9.5)
          ctx.fillStyle = sc.soft
          ctx.fill()
          ctx.strokeStyle = sc.border
          ctx.lineWidth = 1
          ctx.stroke()
          ctx.fillStyle = sc.accent
          ctx.fillText(chipTxt, lx + 7, node.y + 59)
          lx += cw + 6
        }
        iy = node.y + 82
      }

      // Inner items
      for (let idx = 0; idx < node.containerItems.length; idx += 1) {
        const item = node.containerItems[idx]
        if (item.kind === 'step') {
          const s = item.node
          const hasBadges = stepHasInteractionBadges(s)
          const stepH = hasBadges ? 60 : 36
          const stepColors = isPingPong
            ? getWorkerPaletteColors(s.workerIndex, s.workerRole, theme)
            : null
          drawRoundedRect(ctx, node.x + 11, iy, node.width - 22, stepH, 8.5)
          ctx.fillStyle = s.status === 'working' ? palette.workingSoft : palette.bg
          ctx.fill()
          ctx.strokeStyle = s.status === 'working' ? palette.working : palette.borderSubtle
          ctx.lineWidth = 1
          ctx.stroke()

          // Session-switch left stripe inside ping-pong container
          if (isPingPong && s.isSessionSwitch && stepColors) {
            ctx.fillStyle = stepColors.accent
            drawRoundedRect(ctx, node.x + 11.5, iy + 3, 3, stepH - 6, 1.5)
            ctx.fill()
          }

          const row1Y = iy + 18.5
          let sx = node.x + 20
          if (isPingPong && s.workerIndex !== undefined && stepColors) {
            const wChip = `W${s.workerIndex}`
            ctx.font = `600 9.8px ${palette.fontMono}`
            const ww = ctx.measureText(wChip).width + 22
            drawRoundedRect(ctx, sx - 2, iy + 9, ww, 18, 5)
            ctx.fillStyle = stepColors.soft
            ctx.fill()
            ctx.strokeStyle = stepColors.border
            ctx.lineWidth = 1
            ctx.stroke()
            drawSemanticIconOnCanvas(
              ctx,
              workerRoleToIconId(s.workerRole),
              sx + 2,
              iy + 13,
              10,
              stepColors.accent
            )
            ctx.fillStyle = stepColors.accent
            ctx.fillText(wChip, sx + 15, row1Y)
            sx += ww + 4
          }

          ctx.fillStyle = palette.fgMuted
          ctx.font = `500 10.4px ${palette.fontMono}`
          ctx.fillText(`#${item.index}`, sx, row1Y)
          sx += 24

          const rightReserve = isPingPong && s.isNewWorker ? 128 : 78
          ctx.fillStyle = palette.fg
          ctx.font = `500 11.8px ${palette.fontSans}`
          ctx.fillText(
            truncateCanvasText(ctx, s.title, Math.max(40, node.x + node.width - sx - rightReserve)),
            sx,
            row1Y
          )

          if (isPingPong && s.isNewWorker && stepColors) {
            const newTxt =
              s.workerRole === 'review'
                ? t(locale, 'workerNewReviewBadge')
                : t(locale, 'workerNewBadge')
            ctx.font = `600 9.4px ${palette.fontSans}`
            const nw = ctx.measureText(newTxt).width + 10
            const nx = node.x + node.width - 74 - nw
            drawRoundedRect(ctx, nx, iy + 9.5, nw, 17, 8.5)
            ctx.fillStyle = stepColors.soft
            ctx.fill()
            ctx.strokeStyle = stepColors.border
            ctx.lineWidth = 1
            ctx.stroke()
            ctx.fillStyle = stepColors.accent
            ctx.fillText(newTxt, nx + 5, row1Y)
          }

          drawSemanticIconOnCanvas(
            ctx,
            statusToIconId(s.status),
            node.x + node.width - 68,
            iy + 12.5,
            11.5,
            statusStrokeColor(s.status, palette)
          )

          if (s.durationMs) {
            ctx.fillStyle = palette.fgMuted
            ctx.font = `400 10.2px ${palette.fontMono}`
            ctx.textAlign = 'right'
            ctx.fillText(formatDuration(s.durationMs), node.x + node.width - 20, row1Y)
            ctx.textAlign = 'left'
          }

          // Second sub-row: compact P0/P1 interaction badges
          if (hasBadges) {
            const badgeItems: Array<{ icon: SemanticIconId; label: string; color: string }> = []
            const midCnt = s.midRunMsgCount ?? s.midRunMessages?.length ?? 0
            if (midCnt > 0) {
              badgeItems.push({
                icon: 'event_mid_msg',
                label: locale === 'en' ? `+${midCnt} msg` : `${t(locale, 'midRunBadgePrefix')} ×${midCnt}`,
                color: theme === 'light' ? '#4338ca' : '#a5b4fc'
              })
            }
            const askCnt = s.workerAskCount ?? s.workerAsks?.length ?? 0
            if (askCnt > 0) {
              const pend = Boolean(s.workerAsks?.some((a) => a.status === 'pending'))
              badgeItems.push({
                icon: 'event_worker_ask',
                label: pend ? t(locale, 'workerAskPending') : `${t(locale, 'workerAskAnswered')} ✓`,
                color: theme === 'light' ? '#0f766e' : '#5eead4'
              })
            }
            const escCnt = s.escalationCount ?? s.escalations?.length ?? 0
            if (escCnt > 0) {
              const rec = s.escalations?.every((e) => e.recovered) ?? s.status === 'done'
              badgeItems.push({
                icon: rec ? 'event_recovered' : 'event_escalated',
                label: rec ? t(locale, 'escalationRecoveredBadge') : t(locale, 'escalationActiveBadge'),
                color: rec ? palette.needsYouInk : palette.failed
              })
            }
            if (s.isRetry) {
              badgeItems.push({ icon: 'event_retry', label: t(locale, 'retryBadge'), color: palette.edgeFollowup })
            }
            if (s.gateInfo) {
              badgeItems.push({
                icon: 'trigger_gate',
                label:
                  s.gateInfo.status === 'pending'
                    ? t(locale, 'gateBadgePending')
                    : t(locale, 'gateBadgeResolved'),
                color: s.gateInfo.status === 'pending' ? palette.needsYouInk : palette.doneInk
              })
            }
            let bx = node.x + 20
            const by = iy + 36
            ctx.font = `500 9.6px ${palette.fontSans}`
            for (const bi of badgeItems) {
              const bw = ctx.measureText(bi.label).width + 22
              if (bx + bw > node.x + node.width - 16) break
              drawRoundedRect(ctx, bx, by, bw, 17, 8.5)
              ctx.fillStyle = palette.mutedBg
              ctx.fill()
              ctx.strokeStyle = bi.color
              ctx.lineWidth = 0.85
              ctx.stroke()
              drawSemanticIconOnCanvas(ctx, bi.icon, bx + 4.5, by + 3.5, 10, bi.color)
              ctx.fillStyle = bi.color
              ctx.fillText(bi.label, bx + 17, by + 9)
              bx += bw + 5
            }
          }
          iy += stepH
        } else if (item.kind === 'collapsed_group') {
          const foldLabel = formatWorkerFoldPillLabel(
            locale,
            item.hiddenStepCount,
            item.hiddenQaCount,
            item.hiddenWorkerCount,
            {
              hiddenMidMsgCount: item.hiddenMidMsgCount,
              hiddenAskCount: item.hiddenAskCount,
              hiddenEscalationCount: item.hiddenEscalationCount
            }
          )
          drawRoundedRect(ctx, node.x + 11, iy, node.width - 22, 32, 999)
          ctx.fillStyle = palette.mutedBg
          ctx.fill()
          ctx.save()
          ctx.strokeStyle = palette.border
          ctx.lineWidth = 1.15
          ctx.setLineDash([4, 3])
          ctx.stroke()
          ctx.restore()
          ctx.fillStyle = palette.fgMuted
          ctx.font = `500 11px ${palette.fontSans}`
          ctx.textAlign = 'center'
          ctx.fillText(
            truncateCanvasText(ctx, foldLabel, node.width - 42),
            node.x + node.width / 2,
            iy + 16.5
          )
          ctx.textAlign = 'left'
          iy += 32
        } else {
          const q = item.node
          const qaStatus = q.qaStatus ?? (q.status === 'needs_you' ? 'pending' : 'answered')
          const isSnoozedInnerQa = qaStatus === 'pending' && Boolean(q.isSnoozed)
          const roundCount = q.qaRounds?.length ?? q.eventCount ?? 1
          const compact = formatQaCompactLabel(qaStatus, roundCount, locale)
          const baseLbl = isSnoozedInnerQa ? t(locale, 'snoozedStatusLabel') : compact.text
          const label = compact.countText ? `${baseLbl} ${compact.countText}` : baseLbl
          ctx.font = `500 11.4px ${palette.fontSans}`
          const pw = Math.max(76, ctx.measureText(label).width + 26)
          const px = node.x + (node.width - pw) / 2
          drawRoundedRect(ctx, px, iy, pw, 26, 13)
          ctx.fillStyle = isSnoozedInnerQa ? palette.snoozedSoft : palette.needsYouSoft
          ctx.fill()
          ctx.strokeStyle = isSnoozedInnerQa ? palette.snoozedBorder : palette.needsYou
          ctx.lineWidth = 1.3
          ctx.stroke()
          ctx.fillStyle = isSnoozedInnerQa ? palette.snoozedInk : palette.needsYouInk
          ctx.textAlign = 'center'
          ctx.fillText(label, px + pw / 2, iy + 13.5)
          ctx.textAlign = 'left'
          iy += 28
        }
        if (idx < node.containerItems.length - 1) {
          const next = node.containerItems[idx + 1]
          const gap =
            item.kind === 'qa' ||
            next.kind === 'qa' ||
            item.kind === 'collapsed_group' ||
            next.kind === 'collapsed_group'
              ? 8
              : 12
          ctx.strokeStyle = palette.border
          ctx.lineWidth = 1.2
          ctx.beginPath()
          ctx.moveTo(node.x + node.width / 2, iy + 1)
          ctx.lineTo(node.x + node.width / 2, iy + gap - 1)
          ctx.stroke()
          iy += gap
        }
      }
      ctx.restore()
      continue
    }

    if (node.kind === 'qa') {
      const qaStatus = node.qaStatus ?? (node.status === 'needs_you' ? 'pending' : 'answered')
      const isSnoozedQa = qaStatus === 'pending' && Boolean(node.isSnoozed)
      const roundCount = node.qaRounds?.length ?? node.eventCount ?? 1
      const compact = formatQaCompactLabel(qaStatus, roundCount, locale)
      const baseLbl = isSnoozedQa ? t(locale, 'snoozedStatusLabel') : compact.text
      const label = compact.countText ? `${baseLbl} ${compact.countText}` : baseLbl
      drawRoundedRect(ctx, node.x, node.y, node.width, node.height, node.height / 2)
      ctx.fillStyle = isSnoozedQa ? palette.snoozedSoft : palette.needsYouSoft
      ctx.fill()
      ctx.strokeStyle = isSnoozedQa ? palette.snoozedBorder : palette.needsYou
      ctx.lineWidth = qaStatus === 'pending' && !isSnoozedQa ? 1.8 : 1.4
      ctx.stroke()
      ctx.fillStyle = isSnoozedQa ? palette.snoozedInk : palette.needsYouInk
      ctx.font = `500 12px ${palette.fontSans}`
      ctx.textAlign = 'center'
      ctx.fillText(label, node.x + node.width / 2, node.y + node.height / 2 + 0.5)
      ctx.textAlign = 'left'
      ctx.restore()
      continue
    }

    // Standard chain node card (Worker, Subagent, Cross-Bot, PR/MR Link, Blocker)
    const isSnoozedChain =
      node.status === 'needs_you' && Boolean(node.isSnoozed) && typeof node.snoozedUntil === 'number'
    const isDashed = node.kind === 'subagent' || node.kind === 'cross_bot'
    const isIndexedSingleWorker =
      node.kind === 'worker' &&
      !node.isSubWorker &&
      (node.workerCollabMode === 'serial_relay' || node.workerCollabMode === 'parallel_workers') &&
      node.workerIndex !== undefined
    const singleWorkerColors = isIndexedSingleWorker
      ? getWorkerPaletteColors(node.workerIndex, node.workerRole, theme)
      : null
    const borderCol =
      singleWorkerColors?.border ??
      (node.kind === 'subagent'
        ? palette.edgeSubagent
        : node.kind === 'cross_bot'
          ? node.crossKind === 'handoff'
            ? palette.edgeHandoff
            : node.crossKind === 'sync_back'
              ? palette.edgeSync
              : palette.edgeQuestion
          : node.milestoneKind === 'link'
            ? palette.done
            : isSnoozedChain
              ? palette.snoozedBorder
              : node.status === 'needs_you'
                ? palette.needsYou
                : node.status === 'working'
                  ? palette.working
                  : palette.border)

    drawRoundedRect(ctx, node.x, node.y, node.width, node.height, 12)
    ctx.fillStyle =
      node.milestoneKind === 'link'
        ? palette.doneSoft
        : isSnoozedChain
          ? palette.snoozedSoft
          : node.status === 'needs_you'
            ? palette.needsYouSoft
            : node.status === 'working'
              ? palette.workingSoft
              : palette.surface
    ctx.fill()
    ctx.strokeStyle = borderCol
    ctx.lineWidth = node.isCurrent ? 1.8 : 1.35
    if (isDashed) ctx.setLineDash([5, 3.5])
    ctx.stroke()
    ctx.setLineDash([])

    // Head kind / Worker badge & semantic status icon
    if (isIndexedSingleWorker && node.workerIndex !== undefined && singleWorkerColors) {
      const wLabel =
        node.workerRole === 'review'
          ? `W${node.workerIndex} · ${t(locale, 'workerRoleReview')}`
          : node.workerRole === 'release'
            ? `W${node.workerIndex} · ${t(locale, 'workerRoleRelease')}`
            : `W${node.workerIndex}`
      ctx.font = `600 10.2px ${palette.fontSans}`
      const bw = ctx.measureText(wLabel).width + 24
      drawRoundedRect(ctx, node.x + 11, node.y + 9, bw, 18, 5.5)
      ctx.fillStyle = singleWorkerColors.soft
      ctx.fill()
      ctx.strokeStyle = singleWorkerColors.border
      ctx.lineWidth = 1
      ctx.stroke()
      drawSemanticIconOnCanvas(
        ctx,
        workerRoleToIconId(node.workerRole),
        node.x + 15.5,
        node.y + 13,
        10.5,
        singleWorkerColors.accent
      )
      ctx.fillStyle = singleWorkerColors.accent
      ctx.fillText(wLabel, node.x + 29, node.y + 18.5)
      if (node.workerGroupLabel) {
        ctx.fillStyle = palette.fgMuted
        ctx.font = `400 10px ${palette.fontMono}`
        ctx.fillText(
          truncateCanvasText(ctx, node.workerGroupLabel, Math.max(40, node.width - bw - 46)),
          node.x + 17 + bw,
          node.y + 18.5
        )
      }
    } else {
      const kindLbl = nodeKindLabel(node.kind, node.milestoneKind, node.crossKind, locale)
      drawSemanticIconOnCanvas(
        ctx,
        nodeToIconId(node),
        node.x + 11,
        node.y + 12,
        12,
        borderCol === palette.border ? palette.fgMuted : borderCol
      )
      ctx.fillStyle = palette.fgMuted
      ctx.font = `500 11.2px ${palette.fontSans}`
      ctx.fillText(kindLbl, node.x + 27, node.y + 18)
    }

    drawSemanticIconOnCanvas(
      ctx,
      isSnoozedChain ? 'status_snoozed' : statusToIconId(node.status),
      node.x + node.width - 23,
      node.y + 12,
      12,
      isSnoozedChain ? palette.snoozed : statusStrokeColor(node.status, palette)
    )

    // Title
    ctx.fillStyle = palette.fg
    ctx.font = `500 12.8px ${palette.fontSans}`
    drawWrappedTwoLines(ctx, node.title, node.x + 12, node.y + 42, node.width - 24, 17)

    // Footer chip / duration
    if (node.durationMs) {
      ctx.fillStyle = palette.fgMuted
      ctx.font = `500 10.6px ${palette.fontMono}`
      ctx.textAlign = 'right'
      ctx.fillText(formatDuration(node.durationMs), node.x + node.width - 12, node.y + node.height - 15)
      ctx.textAlign = 'left'
    } else if (isSnoozedChain && node.snoozedUntil !== undefined) {
      ctx.fillStyle = palette.snoozedInk
      ctx.font = `500 10.2px ${palette.fontMono}`
      ctx.fillText(
        formatSnoozeBadgeLabel(node.snoozedUntil, exportNowMs, locale),
        node.x + 12,
        node.y + node.height - 15
      )
    } else if (node.milestoneKind === 'link' && node.links.length > 0) {
      const lbl =
        locale === 'en'
          ? `${node.links.length} ${node.links.length === 1 ? 'link' : 'links'}`
          : `${node.links.length} 项链接`
      ctx.fillStyle = palette.doneInk
      ctx.font = `500 10.6px ${palette.fontSans}`
      ctx.fillText(lbl, node.x + 12, node.y + node.height - 15)
    }

    ctx.restore()
  }

  // 3f. Draw edge pills on top of lines/nodes so they stay crisp & readable
  for (const pill of pillsToDraw) {
    ctx.save()
    ctx.font = `500 10.8px ${palette.fontSans}`
    const pw = ctx.measureText(pill.label).width + 18
    const ph = 20
    drawRoundedRect(ctx, pill.x - pw / 2, pill.y - ph / 2, pw, ph, 10)
    ctx.fillStyle = palette.elevated
    ctx.fill()
    ctx.strokeStyle = pill.color
    ctx.lineWidth = 1.15
    ctx.stroke()
    ctx.fillStyle = palette.fg
    ctx.textAlign = 'center'
    ctx.fillText(pill.label, pill.x, pill.y + 0.5)
    ctx.restore()
  }

  ctx.restore()

  // 4. Bottom Legend Bar (Custom Semantic SVG Icons — zero generic dots!)
  const legendEntries: Array<{ icon: SemanticIconId; color: string; label: string }> = [
    { icon: 'status_working', color: palette.working, label: statusLabel('working', locale) },
    { icon: 'event_decision_seal', color: palette.needsYou, label: nodeKindLabel('qa', undefined, undefined, locale) },
    { icon: 'status_snoozed', color: palette.snoozed, label: t(locale, 'snoozedLegendLabel') },
    { icon: 'event_worker_ask', color: theme === 'light' ? '#0d9488' : '#14b8a6', label: t(locale, 'workerAskAnswered') },
    { icon: 'event_mid_msg', color: theme === 'light' ? '#4f46e5' : '#818cf8', label: t(locale, 'midRunBadgePrefix') },
    { icon: 'node_pr_merge', color: palette.done, label: nodeKindLabel('milestone', 'link', undefined, locale) },
    { icon: 'role_dev', color: palette.working, label: 'Worker' },
    { icon: 'role_review', color: palette.edgeSubagent, label: t(locale, 'workerRoleReview') },
    { icon: 'node_subworker', color: palette.edgeSubworker, label: locale === 'en' ? 'Sub-worker' : '子 Worker' },
    { icon: 'node_subagent', color: palette.edgeSubagent, label: 'Subagent' },
    { icon: 'trigger_automation', color: palette.waiting, label: t(locale, 'automationBadge') },
    { icon: 'cross_handoff', color: palette.edgeHandoff, label: crossRelationLabel('handoff', locale) },
    { icon: 'cross_sync', color: palette.edgeSync, label: crossRelationLabel('sync_back', locale) },
    { icon: 'cross_question', color: palette.edgeQuestion, label: crossRelationLabel('question', locale) }
  ]

  const legendY = layout.logicalHeight - layout.legendHeight + 12
  ctx.font = `500 11px ${palette.fontSans}`
  let totalLegendW = 24
  for (const item of legendEntries) {
    totalLegendW += 17 + ctx.measureText(item.label).width + 13
  }
  const barW = Math.min(layout.logicalWidth - 36, totalLegendW)
  const barX = 18
  drawRoundedRect(ctx, barX, legendY, barW, 28, 11)
  ctx.fillStyle = palette.surface
  ctx.fill()
  ctx.strokeStyle = palette.borderSubtle
  ctx.lineWidth = 1
  ctx.stroke()

  let lx = barX + 12
  const ly = legendY + 14
  for (const item of legendEntries) {
    const itemW = 17 + ctx.measureText(item.label).width
    if (lx + itemW > barX + barW - 10) break
    drawSemanticIconOnCanvas(ctx, item.icon, lx, ly - 6, 12, item.color)
    lx += 16
    ctx.fillStyle = palette.fgMuted
    ctx.fillText(item.label, lx, ly + 0.5)
    lx += ctx.measureText(item.label).width + 13
  }

  // Synchronous dataUrl -> ArrayBuffer so Orca's user-gesture check stays active for files.saveAs!
  const dataUrl = canvas.toDataURL('image/png')
  return decodeDataUrlToArrayBuffer(dataUrl)
}
