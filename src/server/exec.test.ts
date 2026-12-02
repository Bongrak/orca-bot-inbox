import { assert, test } from 'orca/testing'
import { childEnv, resolveCommand, searchPath } from './exec'

const APP = 'C:\\Users\\Alice\\AppData\\Local\\Programs\\orca'
const CLI = `${APP}\\resources\\bin\\orca.exe`
const windows = {
  LOCALAPPDATA: 'C:\\Users\\Alice\\AppData\\Local',
  Path: `${APP};C:\\Windows\\system32;${APP}\\resources\\bin`,
  ELECTRON_RUN_AS_NODE: '1',
  SystemRoot: 'C:\\Windows'
}
// a case-blind disk, as Windows has: Orca.exe in the app folder answers to orca.exe
const disk = (files: string[]) => (file: string) => files.some((known) => known.toLowerCase() === file.toLowerCase())

test("on Windows, orca runs the CLI in resources\\bin, never Orca's own app run as Node", () => {
  const execPath = `${APP}\\Orca.exe`
  const exists = disk([execPath, CLI])
  const found = resolveCommand('orca', { platform: 'win32', env: windows, execPath, exists })
  assert.equal(found.toLowerCase(), CLI.toLowerCase())
  // installed elsewhere: the CLI beside the running app, then one on the PATH, never the app's own folder
  const elsewhere = 'D:\\Apps\\Orca'
  assert.equal(
    resolveCommand('orca', {
      platform: 'win32',
      env: { Path: `${elsewhere};D:\\tools` },
      execPath: `${elsewhere}\\Orca.exe`,
      exists: disk([`${elsewhere}\\Orca.exe`, `${elsewhere}\\resources\\bin\\orca.exe`, 'D:\\tools\\orca.exe'])
    }),
    `${elsewhere}\\resources\\bin\\orca.exe`
  )
  assert.equal(
    resolveCommand('orca', {
      platform: 'win32',
      env: { Path: `${elsewhere};D:\\tools` },
      execPath: `${elsewhere}\\Orca.exe`,
      exists: disk([`${elsewhere}\\Orca.exe`, 'D:\\tools\\orca.exe'])
    }),
    'D:\\tools\\orca.exe'
  )
})

test('on Windows the CLI does not inherit ELECTRON_RUN_AS_NODE, and PATH is set once', () => {
  const env = childEnv(windows, 'win32')
  assert.equal(env.ELECTRON_RUN_AS_NODE, undefined)
  assert.deepEqual(
    Object.keys(env).filter((key) => key.toUpperCase() === 'PATH'),
    ['PATH']
  )
  assert.ok(env.PATH!.split(';').includes(`${windows.LOCALAPPDATA}\\Programs\\Orca\\resources\\bin`))
  assert.equal(env.SystemRoot, 'C:\\Windows')
})

test('on macOS and Linux nothing changes: the PATH gains the CLI folders and the first match runs', () => {
  const env = { PATH: '/usr/bin:/bin', HOME: '/Users/alice', ELECTRON_RUN_AS_NODE: '1' }
  assert.equal(
    searchPath(env, 'darwin'),
    '/usr/bin:/bin:/Applications/Orca.app/Contents/Resources/bin:/opt/homebrew/bin:/usr/local/bin:/Users/alice/.local/bin'
  )
  const cli = '/Applications/Orca.app/Contents/Resources/bin/orca'
  assert.equal(resolveCommand('orca', { platform: 'darwin', env, exists: (file) => file === cli }), cli)
  assert.equal(resolveCommand('orca', { platform: 'linux', env, exists: () => false }), 'orca')
  const child = childEnv(env, 'darwin')
  assert.equal(child.ELECTRON_RUN_AS_NODE, '1')
  assert.equal(child.PATH, searchPath(env, 'darwin'))
})
