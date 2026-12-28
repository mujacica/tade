import { spawn } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { buildLockPath, buildsIn, buildsPrelude, ConfigSchema, USED_STAMP } from '@tade/core'
import { WORKER_ENV } from '@tade/harnesses-core'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { lockedBuild, waitForBuild } from '../src/build-lock.ts'
import { buildsEnv } from '../src/builds.ts'

// A project's shared build folder, through a real bash and the real lock
// program: what the agent types is what runs, with the folder added, one
// build at a time.

/** A bin folder holding a stand-in for each tool, which writes what it was given and where. */
function tools(root: string): string {
  const bin = join(root, 'bin')
  mkdirSync(bin)
  for (const name of ['xcodebuild', 'cargo']) {
    const path = join(bin, name)
    writeFileSync(
      path,
      `#!/bin/sh\necho "${name} $* target=$CARGO_TARGET_DIR" >> "${join(root, 'ran')}"\n[ -n "$HOLD" ] && sleep "$HOLD"\nexit 0\n`,
    )
    chmodSync(path, 0o755)
  }
  return bin
}

/** The command run as the harness's bash runs it: the prelude in front; what it said so far, live. */
function started(line: string, env: Record<string, string>) {
  const prelude = buildsPrelude(buildsIn(env[WORKER_ENV.builds]))
  const child = spawn('bash', ['-c', `${prelude}${line}`], { env: { ...process.env, ...env } })
  const said = { err: '' }
  child.stderr.on('data', (chunk: Buffer) => {
    said.err += chunk.toString()
  })
  const ended = new Promise<{ code: number | null; err: string }>((done) =>
    child.on('exit', (code) => done({ code, err: said.err })),
  )
  return { said, ended }
}

function bash(line: string, env: Record<string, string>) {
  return started(line, env).ended
}

function world() {
  const root = tmp('tade-builds-')
  const home = join(root, 'home')
  const shared = join(root, 'shared')
  const config = ConfigSchema.parse({
    projects: { app: { root: join(root, 'app'), builds: { shared } }, other: { root } },
  })
  const env = { ...buildsEnv(config, home, 'app/fix'), PATH: `${tools(root)}:${process.env.PATH}` }
  const ran = () =>
    existsSync(join(root, 'ran')) ? readFileSync(join(root, 'ran'), 'utf8').trim().split('\n') : []
  return { root, home, shared, config, env, ran }
}

describe('a shared build folder', () => {
  it('is handed only to a project that names one', () => {
    const { config, home } = world()
    expect(buildsEnv(config, home, 'other/x')).toEqual({})
    expect(buildsEnv(config, home, 'nowhere')).toEqual({})
  })

  it('gives xcodebuild its folder, stamps it, and lets go of the lock', async () => {
    const { env, shared, home, ran } = world()
    expect((await bash('xcodebuild -scheme App build', env)).code).toBe(0)
    const folder = join(shared, 'DerivedData')
    expect(ran()).toEqual([
      `xcodebuild -derivedDataPath ${folder} -scheme App build target=${join(shared, 'cargo')}`,
    ])
    expect(readFileSync(join(folder, USED_STAMP), 'utf8')).toBe('app/fix\n')
    expect(existsSync(buildLockPath(home, folder))).toBe(false)
  })

  it('runs a command naming its own folder, or no build, as written', async () => {
    const { env, ran } = world()
    await bash('xcodebuild -derivedDataPath /elsewhere build; xcodebuild -version', env)
    expect(ran()).toEqual([
      expect.stringMatching(/^xcodebuild -derivedDataPath \/elsewhere build /),
      expect.stringMatching(/^xcodebuild -version /),
    ])
  })

  it('points cargo at its folder by variable and stamps it', async () => {
    const { env, shared, ran } = world()
    expect((await bash('cargo build', env)).code).toBe(0)
    expect(ran()).toEqual([`cargo build target=${join(shared, 'cargo')}`])
    expect(existsSync(join(shared, 'cargo', USED_STAMP))).toBe(true)
  })

  it('is one build at a time: the second waits for the first and says whose', async () => {
    const { env, shared, home, ran } = world()
    const folder = join(shared, 'DerivedData')
    // Held by this test, as another agent's build would hold it.
    const held = await waitForBuild(buildLockPath(home, folder), 'app/other', () => {})
    const second = started('xcodebuild build', env)
    // Paced by what is counted: once it says it waits, it has not built.
    await expect.poll(() => second.said.err, { timeout: 10_000 }).toContain('waiting for')
    expect(ran()).toEqual([])
    expect(existsSync(join(folder, USED_STAMP))).toBe(false)
    await held.release()
    const done = await second.ended
    expect(done.code).toBe(0)
    expect(done.err).toContain("waiting for app/other's build")
    expect(done.err.match(/waiting for/g)).toHaveLength(1)
    expect(ran()).toHaveLength(1)
  })

  it('passes the build’s exit on', async () => {
    const { env, root } = world()
    writeFileSync(join(root, 'bin', 'xcodebuild'), '#!/bin/sh\nexit 65\n')
    expect((await bash('xcodebuild build', env)).code).toBe(65)
  })
})

describe('the lock program, in this process', () => {
  it('says once whose build it waits for, and takes the folder when that one lets go', async () => {
    const home = tmp('tade-build-lock-')
    const lock = buildLockPath(home, join(home, 'DerivedData'))
    const held = await waitForBuild(lock, 'app/other', () => {})
    const said: string[] = []
    let got = false
    const waiting = waitForBuild(lock, 'app/mine', (line) => said.push(line), 5).then((one) => {
      got = true
      return one
    })
    // Paced by what is counted: it has said it waits, and has not got the folder.
    await expect.poll(() => said.length).toBe(1)
    expect(got).toBe(false)
    expect(said[0]).toContain("waiting for app/other's build in this folder")
    await held.release()
    const mine = await waiting
    // Once, however many looks it took.
    expect(said).toHaveLength(1)
    await mine.release()
  })

  it('stamps the folder with whose build it is, runs it, and passes its exit on', async () => {
    const home = tmp('tade-build-lock-')
    const folder = join(home, 'DerivedData')
    const lock = buildLockPath(home, folder)
    const code = await lockedBuild([lock, folder, 'app/mine', '--', 'sh', '-c', 'exit 3'])
    expect(code).toBe(3)
    expect(readFileSync(join(folder, USED_STAMP), 'utf8')).toBe('app/mine\n')
    // And the lock went with it: the next build has it at once.
    const next = await waitForBuild(lock, 'app/next', () => {
      throw new Error('it should not have waited')
    })
    await next.release()
  })

  it('says a program it could not start, as a shell would, and refuses a line it cannot read', async () => {
    const home = tmp('tade-build-lock-')
    const folder = join(home, 'DerivedData')
    const lock = buildLockPath(home, folder)
    expect(await lockedBuild([lock, folder, 'app/mine', '--', join(home, 'no-such-tool')])).toBe(
      127,
    )
    expect(await lockedBuild([lock, folder, 'app/mine', 'xcodebuild'])).toBe(2)
  })
})
