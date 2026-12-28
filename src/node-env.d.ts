// Minimal ambient types for Node built-in modules used by the trusted-worker and tests,
// so `tsc -p .` type-checks cleanly with zero node_modules.
declare module 'node:fs' {
  export interface Stats {
    mtimeMs: number
    size: number
    isDirectory(): boolean
    isFile(): boolean
  }
  export interface Dirent {
    name: string
    isDirectory(): boolean
    isFile(): boolean
  }
  export function existsSync(path: string): boolean
  export function readFileSync(path: string, encoding: 'utf8'): string
  export function writeFileSync(path: string, data: string, encoding?: 'utf8'): void
  export function mkdirSync(path: string, options?: { recursive?: boolean }): string | undefined
  export function readdirSync(path: string, options: { withFileTypes: true }): Dirent[]
  export function readdirSync(path: string): string[]
  export function statSync(path: string): Stats
  export function mkdtempSync(prefix: string): string
  export function rmSync(path: string, options?: { recursive?: boolean; force?: boolean }): void
}

declare module 'node:path' {
  export function join(...paths: string[]): string
  export function resolve(...paths: string[]): string
  export function dirname(p: string): string
  export function basename(p: string): string
  export function relative(from: string, to: string): string
  export const sep: string
}

declare module 'node:os' {
  export function homedir(): string
  export function tmpdir(): string
}

declare module 'node:url' {
  export function fileURLToPath(url: string | URL): string
}

declare module 'node:child_process' {
  export interface ExecFileOptions {
    encoding?: 'utf8'
    timeout?: number
    maxBuffer?: number
  }
  export function execFileSync(
    file: string,
    args?: readonly string[],
    options?: ExecFileOptions
  ): string
}

declare module 'node:sqlite' {
  export interface DatabaseSyncOptions {
    readOnly?: boolean
    open?: boolean
    enableForeignKeyConstraints?: boolean
  }
  export interface StatementSync {
    all(...params: unknown[]): Record<string, unknown>[]
    get(...params: unknown[]): Record<string, unknown> | undefined
    run(...params: unknown[]): { changes: number | bigint; lastInsertRowid: number | bigint }
  }
  export class DatabaseSync {
    constructor(location: string, options?: DatabaseSyncOptions)
    prepare(sql: string): StatementSync
    exec(sql: string): void
    close(): void
  }
}

declare const process: {
  env: Record<string, string | undefined>
  platform: string
  cwd(): string
}
