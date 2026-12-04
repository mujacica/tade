import { spawnSync } from 'node:child_process'
import { accessSync, constants, writeFileSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from './fixtures/mkrepo.ts'
import { guardScript } from './own-tmux.ts'

// The tmux every test reaches goes through `own-tmux.ts`, which keeps it to
// the run's temp root. What it refuses is only ever asked `has-session`, so a
// guard that let one through by mistake still could not end anybody's server.

const uid = process.getuid?.() ?? 0
const onPath = (path: string | undefined) =>
  (path ?? '')
    .split(delimiter)
    .map((dir) => join(dir, 'tmux'))
    .filter((file) => {
      try {
        accessSync(file, constants.X_OK)
        return true
      } catch {
        return false
      }
    })

const run = (process.env.TMPDIR ?? '').replace(/\/+$/, '')
const found = onPath(process.env.PATH)
const real = found.find((file) => !file.startsWith(run)) ?? null
const servers: string[] = []

afterEach(() => {
  if (real === null) return
  for (const socket of servers.splice(0)) spawnSync(real, ['-S', socket, 'kill-server'])
})

describe.skipIf(real === null)('a tmux in a test', () => {
  /** The guard over a root of its own, and how to run it with `env`. */
  function guarded() {
    const root = tmp('tade-guard-')
    const file = join(tmp('tade-guard-bin-'), 'tmux')
    writeFileSync(file, guardScript({ roots: [root], real: real as string, uid }), { mode: 0o755 })
    const tmux = (env: NodeJS.ProcessEnv, ...args: string[]) => {
      const ran = spawnSync(file, args, {
        env: { PATH: process.env.PATH, ...env },
        encoding: 'utf8',
      })
      return { status: ran.status, err: ran.stderr }
    }
    return { root, tmux }
  }

  it('is the guard, first on the run’s PATH', () => {
    expect(found[0]?.startsWith(run)).toBe(true)
  })

  it('never reaches a server outside the run: no TMUX_TMPDIR, one that has gone, or a path', () => {
    const { root, tmux } = guarded()
    const asked = ['has-session', '-t', 'tade-guard-nobody']
    for (const [env, args] of [
      [{}, ['-L', 'tade', ...asked]],
      [{ TMUX_TMPDIR: join(root, 'gone') }, ['-L', 'tade', ...asked]],
      [{ TMUX_TMPDIR: root }, ['-S', `/tmp/tmux-${uid}/tade`, ...asked]],
      [{ TMUX_TMPDIR: root }, ['-S', `${root}/../tmux-${uid}/tade`, ...asked]],
      [{ TMUX_TMPDIR: root, TMUX: `/tmp/tmux-${uid}/tade,1,0` }, asked],
    ] as const) {
      const ran = tmux(env, ...args)
      expect(ran.status, JSON.stringify({ env, args })).toBe(1)
      expect(ran.err).toContain('tmux refused by the test suite')
    }
  })

  it('reaches one under the run’s root, by its label, its path or the TMUX it was started in', () => {
    const { root, tmux } = guarded()
    const socket = join(root, `tmux-${uid}`, 'mine')
    servers.push(socket)
    const env = { TMUX_TMPDIR: root }
    expect(tmux(env, '-L', 'mine', 'new-session', '-d', '-s', 'a', 'sleep 60').status).toBe(0)
    expect(tmux(env, '-Lmine', 'has-session', '-t', 'a').status).toBe(0)
    expect(tmux({}, '-S', socket, 'has-session', '-t', 'a').status).toBe(0)
    expect(tmux({ TMUX: `${socket},1,0` }, 'has-session', '-t', 'a').status).toBe(0)
    // And says its version wherever it is asked, which reaches no server.
    expect(tmux({}, '-V').status).toBe(0)
  })
})
