import { execFileSync } from 'node:child_process'
import { existsSync, statSync } from 'node:fs'

export interface SqliteQueryResult<T = Record<string, unknown>> {
  ok: boolean
  rows: T[]
  warning?: string
  engine?: 'node:sqlite' | 'sqlite3-cli'
}

export interface SqliteReadOptions {
  forceCliFallback?: boolean
  sqlite3Bin?: string
  timeoutMs?: number
}

interface NodeSqliteModule {
  DatabaseSync: new (
    location: string,
    options?: { readOnly?: boolean }
  ) => {
    prepare(sql: string): { all(...params: unknown[]): Record<string, unknown>[] }
    close(): void
  }
}

let cachedNodeSqlite: NodeSqliteModule | null | undefined

async function loadNodeSqlite(): Promise<NodeSqliteModule | null> {
  if (cachedNodeSqlite !== undefined) return cachedNodeSqlite
  try {
    const mod = (await import('node:sqlite')) as unknown as NodeSqliteModule
    if (mod && typeof mod.DatabaseSync === 'function') {
      cachedNodeSqlite = mod
      return mod
    }
  } catch {
    // Fall through to sqlite3 CLI fallback
  }
  cachedNodeSqlite = null
  return null
}

function queryViaCli<T>(
  dbPath: string,
  sql: string,
  options: SqliteReadOptions
): SqliteQueryResult<T> {
  const bin = options.sqlite3Bin ?? (process.platform === 'darwin' ? '/usr/bin/sqlite3' : 'sqlite3')
  try {
    const raw = execFileSync(bin, ['-readonly', '-json', dbPath, sql], {
      encoding: 'utf8',
      timeout: options.timeoutMs ?? 5000,
      maxBuffer: 16 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe']
    })
    const trimmed = raw.trim()
    if (!trimmed) {
      return { ok: true, rows: [], engine: 'sqlite3-cli' }
    }
    const parsed = JSON.parse(trimmed) as T[]
    return {
      ok: true,
      rows: Array.isArray(parsed) ? parsed : [],
      engine: 'sqlite3-cli'
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    return {
      ok: false,
      rows: [],
      warning: `sqlite3-cli failed on ${dbPath}: ${message}`,
      engine: 'sqlite3-cli'
    }
  }
}

export async function querySqliteReadOnly<T = Record<string, unknown>>(
  dbPath: string,
  sql: string,
  options: SqliteReadOptions = {}
): Promise<SqliteQueryResult<T>> {
  if (!existsSync(dbPath)) {
    return { ok: false, rows: [], warning: `database not found: ${dbPath}` }
  }

  if (!options.forceCliFallback) {
    const nodeSqlite = await loadNodeSqlite()
    if (nodeSqlite) {
      let db: ReturnType<NodeSqliteModule['DatabaseSync']['prototype']['constructor']> | null = null
      try {
        const instance = new nodeSqlite.DatabaseSync(dbPath, { readOnly: true })
        db = instance
        const rows = instance.prepare(sql).all() as T[]
        return { ok: true, rows, engine: 'node:sqlite' }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        // Only fall back to CLI if node:sqlite failed to open/load; if SQL/table missing, report cleanly
        if (
          message.includes('no such table') ||
          message.includes('no such column') ||
          message.includes('syntax error')
        ) {
          return {
            ok: false,
            rows: [],
            warning: `sqlite query error (${dbPath}): ${message}`,
            engine: 'node:sqlite'
          }
        }
        return queryViaCli<T>(dbPath, sql, options)
      } finally {
        if (db && typeof (db as { close?: () => void }).close === 'function') {
          try {
            ;(db as { close: () => void }).close()
          } catch {
            // ignore close error
          }
        }
      }
    }
  }

  return queryViaCli<T>(dbPath, sql, options)
}

export function getFilesFingerprint(paths: readonly string[]): string {
  const parts: string[] = []
  for (const p of paths) {
    for (const candidate of [p, `${p}-wal`, `${p}-shm`]) {
      try {
        if (existsSync(candidate)) {
          const st = statSync(candidate)
          parts.push(`${candidate}:${Math.round(st.mtimeMs)}:${st.size}`)
        }
      } catch {
        // ignore unreadable sidecar
      }
    }
  }
  return parts.join('|')
}
