import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { posix, win32 } from 'node:path'

type Env = Record<string, string | undefined>

/** A GUI app does not inherit the login shell's PATH, so the Orca CLI's own folders are added. */
function extraPath(platform: NodeJS.Platform, env: Env): string[] {
  if (platform === 'win32') return env.LOCALAPPDATA ? [windowsCliDir(env.LOCALAPPDATA)] : []
  return [
    '/Applications/Orca.app/Contents/Resources/bin',
    '/opt/homebrew/bin',
    '/usr/local/bin',
    posix.join(env.HOME ?? '', '.local/bin')
  ]
}

/** Where the Windows installer puts the `orca` CLI (`resources\bin\orca.exe`), beside the app. */
const windowsCliDir = (localAppData: string) => win32.join(localAppData, 'Programs', 'Orca', 'resources', 'bin')

/** Windows names its PATH `Path`; any spelling counts, as Windows reads it. */
function pathOf(env: Env, platform: NodeJS.Platform): string {
  if (platform !== 'win32') return env.PATH ?? ''
  const key = Object.keys(env).find((name) => name.toUpperCase() === 'PATH')
  return key ? (env[key] ?? '') : ''
}

export function searchPath(env: Env = process.env, platform: NodeJS.Platform = process.platform): string {
  const delimiter = platform === 'win32' ? win32.delimiter : posix.delimiter
  return [...pathOf(env, platform).split(delimiter), ...extraPath(platform, env)].filter(Boolean).join(delimiter)
}

export type Resolve = {
  env?: Env
  platform?: NodeJS.Platform
  /** The running executable: in a plugin worker, Orca's own app run as Node. */
  execPath?: string
  exists?: (file: string) => boolean
}

/**
 * The file to run for `command`. On Windows a bare `orca` must never reach the process search:
 * a plugin worker is `Orca.exe` run as Node, and Windows looks in the running app's folder first,
 * so `orca` would start the GUI app itself in Node mode instead of the CLI
 * (`node:internal/modules/cjs/loader` fails). The CLI is `resources\bin\orca.exe`.
 */
export function resolveCommand(command: string, options: Resolve = {}): string {
  const env = options.env ?? process.env
  const platform = options.platform ?? process.platform
  const exists = options.exists ?? existsSync
  if (platform !== 'win32') {
    const found = searchPath(env, platform)
      .split(posix.delimiter)
      .map((dir) => posix.join(dir, command))
      .find((candidate) => exists(candidate))
    return found ?? command
  }
  const file = /\.exe$/i.test(command) ? command : `${command}.exe`
  const execPath = options.execPath ?? process.execPath
  const appDir = win32.dirname(execPath).toLowerCase()
  const candidates = [
    ...(env.LOCALAPPDATA ? [win32.join(windowsCliDir(env.LOCALAPPDATA), file)] : []),
    // the app this worker runs in ships its CLI beside it, wherever it was installed
    win32.join(win32.dirname(execPath), 'resources', 'bin', file),
    ...pathOf(env, platform)
      .split(win32.delimiter)
      .filter(Boolean)
      // the app's own folder holds Orca.exe, which matches orca.exe on a case-blind disk
      .filter((dir) => win32.resolve(dir).toLowerCase() !== appDir)
      .map((dir) => win32.join(dir, file))
  ]
  return candidates.find((candidate) => exists(candidate)) ?? command
}

/**
 * The child's environment. A plugin worker runs with ELECTRON_RUN_AS_NODE=1; on Windows the CLI
 * must not inherit it, or an Electron binary it starts runs as plain Node.
 */
export function childEnv(env: Env = process.env, platform: NodeJS.Platform = process.platform): Env {
  const PATH = searchPath(env, platform)
  if (platform !== 'win32') return { ...env, PATH }
  const out: Env = {}
  for (const [key, value] of Object.entries(env)) {
    const upper = key.toUpperCase()
    if (upper === 'PATH' || upper === 'ELECTRON_RUN_AS_NODE') continue
    out[key] = value
  }
  out.PATH = PATH
  return out
}

export class CommandError extends Error {}

/** Runs a CLI and rejects with its first stderr line, so the panel can say why. */
export function run(command: string, args: string[], input?: string, timeoutMs = 20_000): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      resolveCommand(command),
      args,
      { timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024, env: childEnv(), windowsHide: true },
      (error, stdout, stderr) => {
        if (!error) return resolve(stdout)
        const code = (error as NodeJS.ErrnoException).code
        const cause =
          code === 'ENOENT'
            ? `${command} is not installed or not on the PATH`
            : error.killed
              ? `${command} timed out after ${timeoutMs} ms`
              : (stderr
                  .trim()
                  .split('\n')
                  .find((line) => line.trim()) ?? error.message)
        reject(new CommandError(cause))
      }
    )
    if (input !== undefined) child.stdin?.end(input)
  })
}
