import { execFile, spawn } from 'node:child_process'
import { readFileSync, realpathSync } from 'node:fs'
import { homedir, userInfo } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { ConfigSchema } from '../packages/core/src/config.ts'
import { extensionsRoot, tadeHome } from '../packages/core/src/home.ts'
import { WORKER_ENV, type WorkerSpec } from '../packages/harnesses/core/src/port.ts'
import { DurableAdapter } from '../packages/harnesses/durable/src/adapter.ts'
import { toolEnv } from '../packages/orchestrator/src/launch.ts'
import { tmp } from './fixtures/mkrepo.ts'
import {
  forgetPersonsTadeSpawns,
  HANDED_DOWN,
  homeNames,
  inPersonsTade,
  PROVIDER_KEYS,
  personsTadeSpawns,
} from './own-home.ts'

// `own-home.ts`, held to its word: no test reaches the Tade home of whoever
// runs the suite. It once did on every workbench open — `recordAuthored` ran
// `git add -A` in the real `~/.tade/extensions`, because the config's default
// named that folder whatever the home — and nothing failed, because the folder
// was empty and `recordAuthored` never throws.

const persons = join(userInfo().homedir, '.tade')

/** The guard records the attempt as well as refusing it; take it back after each check. */
async function tries(what: () => unknown): Promise<readonly string[]> {
  try {
    await what()
  } catch {
    // Refused is the point. What was tried is read from the record.
  }
  const tried = personsTadeSpawns()
  forgetPersonsTadeSpawns()
  return tried
}

describe("a test never reaches the person's own Tade home", () => {
  it('runs in a home, a Tade home and a folder of tools that are not theirs', () => {
    expect(inPersonsTade(homedir())).toBe(false)
    expect(inPersonsTade(tadeHome())).toBe(false)
    const unset = ConfigSchema.parse({}).orchestrator.extensions
    expect(inPersonsTade(extensionsRoot(tadeHome(), unset))).toBe(false)
    expect(inPersonsTade(join(tadeHome(), 'skills'))).toBe(false)
    for (const name of ['TADE_HOME', 'TADE_EXTENSIONS']) expect(process.env[name]).toBeUndefined()
  })

  it('moves every name the home is read from, on Windows too', () => {
    expect(homeNames('win32')).toEqual(['USERPROFILE', 'HOME'])
    expect(homeNames('darwin')).toEqual(['HOME'])
    expect(homeNames('linux')).toEqual(['HOME'])
    for (const name of homeNames()) expect(process.env[name]).toBe(homedir())
    expect(basename(homedir())).toMatch(/^tade-test-home-/)
    expect(homedir()).not.toBe(userInfo().homedir)
  })

  it("starts a zsh that reads no startup file of the person's", () => {
    // zsh looks in `ZDOTDIR` before the home, so moving the home alone leaves it theirs.
    expect(process.env.ZDOTDIR).toBeUndefined()
  })

  it('runs without the way back to the agent or the window that started the suite', () => {
    // Everything a launch could say, so every name it can hand down is in it.
    const spec: WorkerSpec = {
      run: 'app/refunds/agent',
      task: 'app/refunds',
      cwd: tmp('tade-handed-cwd-'),
      prompt: '',
      title: 'Refunds',
      called: 'refunds',
      extras: { tools: join(tmp('tade-handed-tools-'), 'tools.json') },
    }
    const launches = {
      durable: new DurableAdapter({ runDir: tmp('tade-durable-'), home: tmp(), env: {} }),
    }
    const handed = new Set<string>(Object.values(WORKER_ENV))
    for (const adapter of Object.values(launches))
      for (const name of Object.keys(adapter.launchSpec(spec).env ?? {})) handed.add(name)
    const tools = toolEnv({
      home: tmp(),
      socket: '/run/tade.sock',
      runDir: tmp(),
      env: {},
      extensions: { prompt: '', extras: { tools: spec.extras?.tools ?? '' } },
    })
    for (const name of Object.keys(tools)) handed.add(name)

    const tade = [...handed].filter((name) => name.startsWith('TADE_')).sort()
    expect(tade).toContain('TADE_RUN_SOCKET')
    expect(tade).toContain('TADE_SOCKET')
    expect(tade.filter((name) => !(HANDED_DOWN as readonly string[]).includes(name))).toEqual([])
    // Nor a name nothing hands down any more, which is a harness that is gone.
    expect(HANDED_DOWN.filter((name) => !tade.includes(name))).toEqual([])
    for (const name of HANDED_DOWN) expect(process.env[name], name).toBeUndefined()
  })

  it("runs without the person's model credentials, so pi never reaches past the scripted model", () => {
    // pi-ai sits beside pi-coding-agent in pnpm's store; its table is not
    // exported, so its names are read from the file — a pi that adds a
    // provider fails here with the name to add.
    const pi = realpathSync(
      fileURLToPath(
        new URL(
          '../packages/harnesses/durable/node_modules/@earendil-works/pi-coding-agent',
          import.meta.url,
        ),
      ),
    )
    const table = readFileSync(join(pi, '..', 'pi-ai', 'dist', 'env-api-keys.js'), 'utf8')
    const read = [...new Set([...table.matchAll(/"([A-Z][A-Z0-9_]+)"/g)].map((m) => m[1] ?? ''))]
    expect(read).toContain('HF_TOKEN')
    expect(read.filter((name) => !(PROVIDER_KEYS as readonly string[]).includes(name))).toEqual([])
    if (process.env.TADE_LIVE !== '1')
      for (const name of PROVIDER_KEYS) expect(process.env[name], name).toBeUndefined()
  })

  it('refuses a process started there, by its folder or by git -C', async () => {
    const extensions = join(persons, 'extensions')
    expect(await tries(() => spawn('git', ['add', '-A'], { cwd: extensions }))).toEqual([
      `git add -A in ${extensions}`,
    ])
    expect(await tries(() => spawn('git', ['-C', extensions, 'status']))).toHaveLength(1)
    expect(
      await tries(() => new Promise((done) => execFile('git', ['status'], { cwd: persons }, done))),
    ).toHaveLength(1)
  })

  it('leaves the suite its own checkout, even where that is kept under the home', () => {
    // Tade's batched full checks run the suite in a tree under its home —
    // `~/.tade/projects/tade/batch` — so the home here is one of the test's
    // own: named after the real one, the suite refused nothing there only
    // when that was where it ran, and this went red in exactly that run.
    const home = join(tmp('tade-persons-'), '.tade')
    expect(inPersonsTade(join(home, 'projects', 'tade', 'batch'), [home])).toBe(true)
    expect(inPersonsTade(join(home, '..', '.tade-elsewhere'), [home])).toBe(false)
    const checkout = fileURLToPath(new URL('..', import.meta.url))
    expect(inPersonsTade(join(checkout, 'test'), [dirname(checkout)])).toBe(false)
  })
})
