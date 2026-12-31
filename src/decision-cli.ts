import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, posix, win32 } from 'node:path'
import type { SubmitDecisionInput, SubmitDecisionResult } from './protocol.ts'

export interface CachedAutomationRecord {
  id: string
  name: string
  rrule?: string
  nextRunAt?: number
  enabled: boolean
}

let automationsCache: { fetchedAt: number; records: Map<string, CachedAutomationRecord> } | null = null
let automationsInFlight: Promise<Map<string, CachedAutomationRecord>> | null = null
const AUTOMATIONS_CACHE_TTL_MS = 30_000

function parseTimestampMaybe(v: unknown): number | undefined {
  if (typeof v === 'number' && Number.isFinite(v)) {
    return v > 1e12 ? v : v * 1000
  }
  if (typeof v === 'string' && v.trim()) {
    const parsed = Date.parse(v.trim())
    if (Number.isFinite(parsed)) return parsed
  }
  return undefined
}

/**
 * Non-blocking, 30s-TTL cached enrichment via `execFile(orcaBin, ['automations', 'list', '--json'])`.
 * Strictly bounded by timeout and degrades silently to empty map when CLI is unavailable.
 */
export async function fetchAutomationsCached(options?: {
  cliBin?: string
  timeoutMs?: number
  forceRefresh?: boolean
  nowMs?: number
}): Promise<Map<string, CachedAutomationRecord>> {
  const now = options?.nowMs ?? Date.now()
  if (!options?.forceRefresh && automationsCache && now - automationsCache.fetchedAt < AUTOMATIONS_CACHE_TTL_MS) {
    return automationsCache.records
  }
  if (automationsInFlight) {
    return automationsInFlight
  }

  const bin = options?.cliBin ?? resolveOrcaCliPath()
  const timeout = options?.timeoutMs ?? 2_200

  automationsInFlight = new Promise<Map<string, CachedAutomationRecord>>((resolvePromise) => {
    try {
      execFile(
        bin,
        ['automations', 'list', '--json'],
        { encoding: 'utf8', timeout, maxBuffer: 2 * 1024 * 1024 },
        (err, stdout) => {
          const out = new Map<string, CachedAutomationRecord>()
          if (!err && typeof stdout === 'string' && stdout.trim()) {
            try {
              const parsed = JSON.parse(stdout) as unknown
              const arr = Array.isArray(parsed)
                ? parsed
                : Array.isArray((parsed as { result?: unknown })?.result)
                  ? ((parsed as { result: unknown[] }).result)
                  : Array.isArray((parsed as { result?: { automations?: unknown[] } })?.result?.automations)
                    ? ((parsed as { result: { automations: unknown[] } }).result.automations)
                    : Array.isArray((parsed as { automations?: unknown[] })?.automations)
                      ? ((parsed as { automations: unknown[] }).automations)
                      : []
              for (const row of arr) {
                if (!row || typeof row !== 'object') continue
                const r = row as Record<string, unknown>
                const id = typeof r.id === 'string' ? r.id.trim() : ''
                if (!id) continue
                const name = typeof r.name === 'string' && r.name.trim() ? r.name.trim() : id
                const rrule = typeof r.rrule === 'string' && r.rrule.trim() ? r.rrule.trim() : undefined
                const nextRunAt = parseTimestampMaybe(r.nextRunAt)
                const enabled = r.enabled !== false
                out.set(id, { id, name, rrule, nextRunAt, enabled })
              }
            } catch {
              // ignore malformed JSON
            }
          }
          automationsCache = { fetchedAt: Date.now(), records: out }
          automationsInFlight = null
          resolvePromise(out)
        }
      )
    } catch {
      const empty = new Map<string, CachedAutomationRecord>()
      automationsCache = { fetchedAt: Date.now(), records: empty }
      automationsInFlight = null
      resolvePromise(empty)
    }
  })

  return automationsInFlight
}

export function clearAutomationsCache(): void {
  automationsCache = null
  automationsInFlight = null
}

export const MAX_DECISION_ANSWER_LENGTH = 4000
export const MAX_DECISION_QUESTION_LENGTH = 1000
export const MAX_BOT_NAME_LENGTH = 80
export const MAX_ITEM_NUMBER = 999_999_999

const SAFE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/
const DISALLOWED_BOT_NAME_RE = /[\r\n\t\x00-\x1f:/\\;`$|&<>]/

export interface ResolveCliOptions {
  env?: NodeJS.ProcessEnv
  platform?: NodeJS.Platform
  exists?: (p: string) => boolean
  homeDir?: string
}

export function resolveOrcaCliPath(options?: ResolveCliOptions): string {
  const env = options?.env ?? process.env
  const platform = options?.platform ?? process.platform
  const exists = options?.exists ?? existsSync
  const home = options?.homeDir ?? homedir()
  const pathJoin = platform === 'win32' ? win32.join : platform === process.platform ? join : posix.join

  const explicit = env.ORCA_CLI_COMMAND?.trim()
  if (explicit && !/[\x00\r\n]/.test(explicit)) {
    return explicit
  }

  const binNames = platform === 'win32' ? ['orca.exe', 'orca.cmd', 'orca'] : ['orca']
  const rawPath = env.PATH ?? env.Path ?? ''
  if (rawPath) {
    const sep = platform === 'win32' ? ';' : ':'
    for (const dir of rawPath.split(sep)) {
      const trimmedDir = dir.trim().replace(/^"(.*)"$/, '$1')
      if (!trimmedDir) continue
      for (const name of binNames) {
        const candidate = pathJoin(trimmedDir, name)
        if (exists(candidate)) {
          return candidate
        }
      }
    }
  }

  const commonCandidates =
    platform === 'win32'
      ? [
          pathJoin(
            env.LOCALAPPDATA?.trim() || pathJoin(home, 'AppData', 'Local'),
            'Programs',
            'Orca',
            'resources',
            'bin',
            'orca.exe'
          ),
          pathJoin(
            env.ProgramFiles?.trim() || 'C:\\Program Files',
            'Orca',
            'resources',
            'bin',
            'orca.exe'
          )
        ]
      : [
          '/opt/homebrew/bin/orca',
          '/usr/local/bin/orca',
          '/Applications/Orca.app/Contents/Resources/bin/orca',
          pathJoin(home, '.local', 'bin', 'orca'),
          '/usr/bin/orca'
        ]

  for (const candidate of commonCandidates) {
    if (exists(candidate)) {
      return candidate
    }
  }

  return 'orca'
}

export type BuiltDecisionCommand =
  | {
      ok: true
      mode: 'bot_item' | 'decision_gate'
      args: string[]
      botName?: string
      itemNumber?: number
      gateId?: string
    }
  | {
      ok: false
      error: string
    }

function sanitizeOptionalBotName(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined
  const trimmed = raw.trim()
  if (
    trimmed.length === 0 ||
    trimmed.length > MAX_BOT_NAME_LENGTH ||
    trimmed.startsWith('-') ||
    DISALLOWED_BOT_NAME_RE.test(trimmed)
  ) {
    return undefined
  }
  return trimmed
}

function sanitizePositiveItemNumber(raw: unknown): number | undefined {
  if (typeof raw !== 'number') return undefined
  if (!Number.isInteger(raw) || raw <= 0 || raw > MAX_ITEM_NUMBER) return undefined
  return raw
}

export function buildDecisionCommand(input: SubmitDecisionInput): BuiltDecisionCommand {
  if (!input || typeof input !== 'object') {
    return { ok: false, error: 'Missing decision payload' }
  }

  if (typeof input.answerText !== 'string') {
    return { ok: false, error: 'Decision reply must be a non-empty string' }
  }
  if (input.answerText.includes('\x00')) {
    return { ok: false, error: 'Decision reply contains invalid control characters' }
  }
  const answerText = input.answerText.replace(/\r\n/g, '\n').trim()
  if (!answerText) {
    return { ok: false, error: 'Decision reply cannot be empty' }
  }
  if (answerText.length > MAX_DECISION_ANSWER_LENGTH) {
    return {
      ok: false,
      error: `Decision reply exceeds maximum length (${MAX_DECISION_ANSWER_LENGTH} characters)`
    }
  }

  let questionText = ''
  if (input.questionText !== undefined) {
    if (typeof input.questionText !== 'string' || input.questionText.includes('\x00')) {
      return { ok: false, error: 'Invalid question text' }
    }
    questionText = input.questionText
      .replace(/\r\n/g, '\n')
      .trim()
      .slice(0, MAX_DECISION_QUESTION_LENGTH)
  }

  let questionId: string | undefined
  if (input.questionId !== undefined && input.questionId !== '') {
    if (typeof input.questionId !== 'string') {
      return { ok: false, error: 'Invalid questionId' }
    }
    const trimmedQid = input.questionId.trim()
    if (trimmedQid && !SAFE_ID_RE.test(trimmedQid)) {
      return { ok: false, error: 'Invalid questionId format' }
    }
    questionId = trimmedQid || undefined
  }

  // Orchestration Decision Gate mode
  if (input.gateId !== undefined && String(input.gateId).trim() !== '') {
    if (typeof input.gateId !== 'string') {
      return { ok: false, error: 'Invalid gateId' }
    }
    const gateId = input.gateId.trim()
    if (!SAFE_ID_RE.test(gateId)) {
      return { ok: false, error: 'Invalid gateId format' }
    }
    const optionalBot = sanitizeOptionalBotName(input.botName)
    const optionalItem = sanitizePositiveItemNumber(input.itemNumber)
    return {
      ok: true,
      mode: 'decision_gate',
      args: ['orchestration', 'gate-resolve', '--id', gateId, '--resolution', answerText, '--json'],
      gateId,
      ...(optionalBot ? { botName: optionalBot } : {}),
      ...(optionalItem !== undefined ? { itemNumber: optionalItem } : {})
    }
  }

  // Bot Item Needs-you mode
  if (typeof input.botName !== 'string') {
    return { ok: false, error: 'Missing botName' }
  }
  const botName = sanitizeOptionalBotName(input.botName)
  if (!botName) {
    return { ok: false, error: 'Invalid botName (empty, too long, or contains disallowed characters)' }
  }

  const itemNumber = sanitizePositiveItemNumber(input.itemNumber)
  if (itemNumber === undefined) {
    return { ok: false, error: 'Invalid itemNumber (must be a positive integer)' }
  }

  const bodyLines: string[] = [
    `[Bot Task Graph] Owner submitted an inline decision for item #${itemNumber}.`
  ]
  if (questionText) {
    bodyLines.push(`Question:\n${questionText}`)
  }
  if (questionId) {
    bodyLines.push(`Question Ref: ${questionId}`)
  }
  bodyLines.push(`Owner Decision:\n${answerText}`)
  bodyLines.push(
    `Please proceed immediately according to this decision and update item #${itemNumber} status and comments.`
  )
  const formattedDecisionBody = bodyLines.join('\n\n')

  return {
    ok: true,
    mode: 'bot_item',
    args: [
      'orchestration',
      'send',
      '--to',
      `bot:${botName}`,
      '--item',
      String(itemNumber),
      '--type',
      'handoff',
      '--subject',
      `Owner decision for #${itemNumber}`,
      '--body',
      formattedDecisionBody,
      '--json'
    ],
    botName,
    itemNumber
  }
}

export type ExecFileRunner = (
  file: string,
  args: readonly string[],
  options: { encoding: 'utf8'; timeout: number; maxBuffer: number; windowsHide: boolean }
) => Promise<{ stdout: string; stderr: string }>

function defaultExecFileRunner(
  file: string,
  args: readonly string[],
  options: { encoding: 'utf8'; timeout: number; maxBuffer: number; windowsHide: boolean }
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolvePromise, rejectPromise) => {
    execFile(file, [...args], options, (err, stdout, stderr) => {
      if (err) {
        const enriched = err as Error & { stdout?: string; stderr?: string; code?: string | number }
        enriched.stdout = typeof stdout === 'string' ? stdout : String(stdout ?? '')
        enriched.stderr = typeof stderr === 'string' ? stderr : String(stderr ?? '')
        rejectPromise(enriched)
        return
      }
      resolvePromise({
        stdout: typeof stdout === 'string' ? stdout : String(stdout ?? ''),
        stderr: typeof stderr === 'string' ? stderr : String(stderr ?? '')
      })
    })
  })
}

function tryParseJsonObj(raw: string | undefined): Record<string, unknown> | null {
  if (!raw) return null
  const trimmed = raw.trim()
  if (!trimmed) return null
  try {
    const parsed = JSON.parse(trimmed) as unknown
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null
  } catch {
    return null
  }
}

function extractCliErrorMessage(err: unknown, orcaBin: string): string {
  const e = err as Error & { stdout?: string; stderr?: string; code?: string | number }
  if (e?.code === 'ENOENT') {
    return `Orca CLI not found (${orcaBin}). Set ORCA_CLI_COMMAND or install orca on PATH.`
  }
  const stdoutJson = tryParseJsonObj(e?.stdout)
  if (stdoutJson) {
    const errObj = stdoutJson.error as Record<string, unknown> | string | undefined
    if (typeof errObj === 'string' && errObj.trim()) return errObj.trim()
    if (errObj && typeof errObj === 'object' && typeof errObj.message === 'string') {
      return errObj.message.trim()
    }
    if (typeof stdoutJson.message === 'string' && stdoutJson.message.trim()) {
      return stdoutJson.message.trim()
    }
  }
  const stderrJson = tryParseJsonObj(e?.stderr)
  if (stderrJson) {
    const errObj = stderrJson.error as Record<string, unknown> | string | undefined
    if (typeof errObj === 'string' && errObj.trim()) return errObj.trim()
    if (errObj && typeof errObj === 'object' && typeof errObj.message === 'string') {
      return errObj.message.trim()
    }
  }
  const stderrText = e?.stderr?.trim()
  if (stderrText) return stderrText.slice(0, 320)
  const msg = e instanceof Error ? e.message : String(err)
  return msg.slice(0, 320) || 'Orca CLI execution failed'
}

export async function executeDecisionCommand(
  input: SubmitDecisionInput,
  options?: {
    orcaBin?: string
    execFileFn?: ExecFileRunner
    timeoutMs?: number
    resolveCliOptions?: ResolveCliOptions
  }
): Promise<SubmitDecisionResult> {
  const built = buildDecisionCommand(input)
  if (!built.ok) {
    return { ok: false, error: built.error }
  }

  const orcaBin = options?.orcaBin ?? resolveOrcaCliPath(options?.resolveCliOptions)
  const runExecFile = options?.execFileFn ?? defaultExecFileRunner
  const timeoutMs = options?.timeoutMs ?? 15_000

  try {
    const { stdout } = await runExecFile(orcaBin, built.args, {
      encoding: 'utf8',
      timeout: timeoutMs,
      maxBuffer: 2 * 1024 * 1024,
      windowsHide: true
    })

    const parsed = tryParseJsonObj(stdout)
    if (parsed && parsed.ok === false) {
      const errField = parsed.error as Record<string, unknown> | string | undefined
      const errMsg =
        typeof errField === 'string'
          ? errField
          : errField && typeof errField === 'object' && typeof errField.message === 'string'
            ? errField.message
            : typeof parsed.message === 'string'
              ? parsed.message
              : 'Orca CLI reported failure'
      return {
        ok: false,
        mode: built.mode,
        ...(built.botName ? { botName: built.botName } : {}),
        ...(built.itemNumber !== undefined ? { itemNumber: built.itemNumber } : {}),
        ...(built.gateId ? { gateId: built.gateId } : {}),
        error: errMsg
      }
    }

    const resObj =
      parsed && typeof parsed.result === 'object' && parsed.result !== null
        ? (parsed.result as Record<string, unknown>)
        : parsed
    const msgObj =
      resObj && typeof resObj.message === 'object' && resObj.message !== null
        ? (resObj.message as Record<string, unknown>)
        : undefined
    const rawMsgId = msgObj?.id ?? resObj?.messageId ?? resObj?.id
    const messageId = typeof rawMsgId === 'string' && rawMsgId.trim() ? rawMsgId.trim() : undefined

    return {
      ok: true,
      mode: built.mode,
      ...(built.botName ? { botName: built.botName } : {}),
      ...(built.itemNumber !== undefined ? { itemNumber: built.itemNumber } : {}),
      ...(built.gateId ? { gateId: built.gateId } : {}),
      ...(messageId ? { messageId } : {})
    }
  } catch (err) {
    return {
      ok: false,
      mode: built.mode,
      ...(built.botName ? { botName: built.botName } : {}),
      ...(built.itemNumber !== undefined ? { itemNumber: built.itemNumber } : {}),
      ...(built.gateId ? { gateId: built.gateId } : {}),
      error: extractCliErrorMessage(err, orcaBin)
    }
  }
}
