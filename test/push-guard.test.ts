import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { carrying, mainVerdict, outgoing, pushedOf, verdict } from '../scripts/push-guard.ts'
import { gitEnv, runGit, tmp } from './fixtures/mkrepo.ts'

// A push carrying this machine's host name is refused before it leaves
// (`.githooks/pre-push`, `scripts/push-guard.ts`). The host here is a
// placeholder the shape of a real one, as in `hostname.test.ts`: the real one
// is never written in this repository.

const HOST = 'SERIAL7Q2X.laptop.example'
const ROOT = fileURLToPath(new URL('..', import.meta.url))
const ZERO = '0'.repeat(40)

afterEach(() => {
  vi.unstubAllEnvs()
})

/** A repository with one clean commit, pushed to a bare remote called origin. */
function pushedRepo(): { dir: string; remote: string; base: string } {
  const remote = tmp('tade-guard-remote-')
  runGit(remote, 'init', '--bare', '-q', '-b', 'main')
  const dir = tmp('tade-guard-')
  runGit(dir, 'init', '-q', '-b', 'main')
  runGit(dir, 'remote', 'add', 'origin', remote)
  writeFileSync(join(dir, 'a.txt'), 'one\n')
  runGit(dir, 'add', 'a.txt')
  runGit(dir, 'commit', '-q', '-m', 'A first commit')
  runGit(dir, 'push', '-q', 'origin', 'main')
  return { dir, remote, base: runGit(dir, 'rev-parse', 'HEAD').trim() }
}

function commit(dir: string, file: string, text: string, message: string): string {
  writeFileSync(join(dir, file), text)
  runGit(dir, 'add', file)
  runGit(dir, 'commit', '-q', '-m', message)
  return runGit(dir, 'rev-parse', 'HEAD').trim()
}

/** An empty commit in a repository already held to this one's hooks. */
function commitUnhooked(dir: string, message: string): string {
  runGit(dir, 'commit', '-q', '--no-verify', '--allow-empty', '-m', message)
  return runGit(dir, 'rev-parse', 'HEAD').trim()
}

const line = (local: string, remote: string) =>
  `refs/heads/main ${local} refs/heads/main ${remote}\n`

describe('the pre-push guard', () => {
  it('reads what git hands the hook, and passes over a deletion', () => {
    const one = 'a'.repeat(40)
    expect(
      pushedOf(`${line(one, ZERO)}(delete) ${ZERO} refs/heads/gone ${'b'.repeat(40)}\n`),
    ).toEqual([{ ref: 'refs/heads/main', local: one, remote: ZERO }])
    expect(pushedOf('')).toEqual([])
  })

  it('refuses the host name in a message, a trailer and a diff, in each of its forms', () => {
    const { dir, base } = pushedRepo()
    const clean = commit(dir, 'b.txt', 'two\n', 'A clean commit')
    const inMessage = commit(dir, 'c.txt', 'three\n', 'Seen on SERIAL7Q2X.laptop.example')
    const inTrailer = commit(
      dir,
      'd.txt',
      'four\n',
      'Renamed\n\nTade-Task: tade/serial7q2x-laptop-example',
    )
    const inDiff = commit(dir, 'e.txt', "label: 'SERIAL7Q2X'\n", 'A fixture')
    const head = runGit(dir, 'rev-parse', 'HEAD').trim()

    const commits = outgoing(dir, 'origin', { ref: 'refs/heads/main', local: head, remote: base })
    expect(commits).toHaveLength(4)
    expect(commits).not.toContain(base)
    expect(carrying(dir, commits, HOST).sort()).toEqual([inMessage, inTrailer, inDiff].sort())
    expect(carrying(dir, [clean], HOST)).toEqual([])

    const said = verdict(dir, 'origin', line(head, base), HOST)
    expect(said).toContain('3 commit(s)')
    expect(said).toContain(inDiff.slice(0, 12))
    expect(said?.toLowerCase()).not.toContain('serial7q2x')
  })

  it('lets a clean push go, and reads only what the remote does not have yet', () => {
    const { dir, base } = pushedRepo()
    const clean = commit(dir, 'b.txt', 'two\n', 'A clean commit')
    expect(verdict(dir, 'origin', line(clean, base), HOST)).toBeNull()

    // Already on the remote, so not this push's to publish.
    commit(dir, 'c.txt', 'three\n', 'Seen on SERIAL7Q2X')
    runGit(dir, 'push', '-q', '--no-verify', 'origin', 'main')
    const old = runGit(dir, 'rev-parse', 'HEAD').trim()
    const next = commit(dir, 'd.txt', 'four\n', 'Another clean one')
    expect(verdict(dir, 'origin', line(next, old), HOST)).toBeNull()

    // A new branch is read against everything fetched from the remote.
    runGit(dir, 'fetch', '-q', 'origin')
    expect(outgoing(dir, 'origin', { ref: 'refs/heads/side', local: next, remote: ZERO })).toEqual([
      next,
    ])
  })

  it('does not count a host name too short to be one', () => {
    const { dir, base } = pushedRepo()
    const head = commit(dir, 'b.txt', 'main work\n', 'Some main work')
    expect(verdict(dir, 'origin', line(head, base), 'main')).toBeNull()
  })

  it('refuses a push to main that is not local main, from any worktree, and lets the rest go', () => {
    const { dir, remote, base } = pushedRepo()
    const side = join(tmp('tade-guard-side-'), 'side')
    runGit(dir, 'worktree', 'add', '-q', '--detach', side)
    const ahead = commit(side, 'b.txt', 'two\n', 'Made in a detached worktree')
    runGit(dir, 'config', 'core.hooksPath', join(ROOT, '.githooks'))
    const push = (cwd: string, ref: string, ci = '') =>
      spawnSync('git', ['push', 'origin', ref], { cwd, env: gitEnv({ CI: ci }), encoding: 'utf8' })
    const there = (ref: string) => runGit(remote, 'rev-parse', ref).trim()

    for (const ref of ['HEAD:main', `${ahead}:main`, `${ahead}:refs/heads/main`, ':main']) {
      const refused = push(side, ref)
      expect(refused.status, ref).not.toBe(0)
      expect(refused.stderr).toContain('only local main is pushed to main')
      expect(refused.stderr).toContain('Then push main: git push origin main')
    }
    expect(push(dir, `${ahead}:main`).status).not.toBe(0)
    expect(there('main')).toBe(base)

    // Another branch and a tag are nobody's main.
    expect(push(side, 'HEAD:refs/heads/side').status).toBe(0)
    runGit(side, 'tag', 'v1')
    expect(push(side, 'v1').status).toBe(0)
    expect(there('side')).toBe(ahead)

    // On local main first, and then it goes, from the worktree as well.
    runGit(dir, 'merge', '-q', '--ff-only', ahead)
    expect(push(side, 'HEAD:main').status).toBe(0)
    expect(there('main')).toBe(ahead)

    // CI pushes what it is told to, and a clone with no local main has nothing to put it on.
    const next = commitUnhooked(side, 'Another')
    expect(push(side, 'HEAD:main', 'true').status).toBe(0)
    expect(there('main')).toBe(next)
    const last = commitUnhooked(side, 'And another')
    runGit(dir, 'switch', '-q', '--detach')
    runGit(dir, 'branch', '-q', '-D', 'main')
    expect(push(side, 'HEAD:main').status).toBe(0)
    expect(there('main')).toBe(last)
  })

  it('reads all it is handed, more than a pipe holds, whatever it answers', () => {
    const { dir } = pushedRepo()
    const one = (ref: string) => `${ref} ${'1'.repeat(40)} ${ref} ${ZERO}\n`
    const many = one('refs/heads/side').repeat(20_000)
    vi.stubEnv('CI', 'true')
    expect(mainVerdict(dir, 'origin', many)).toBeNull()
    vi.stubEnv('CI', '')
    expect(mainVerdict(dir, 'origin', one('refs/heads/main') + many)).toContain('refused')
    runGit(dir, 'switch', '-q', '--detach')
    runGit(dir, 'branch', '-q', '-D', 'main')
    expect(mainVerdict(dir, 'origin', many)).toBeNull()
  })

  it('stops a real git push through the committed hook, with the name read from hostname', () => {
    const { dir, remote, base } = pushedRepo()
    const bin = tmp('tade-guard-bin-')
    writeFileSync(join(bin, 'hostname'), `#!/bin/sh\necho ${HOST}\n`)
    chmodSync(join(bin, 'hostname'), 0o755)
    commit(dir, 'b.txt', 'two\n', 'Seen on serial7q2x-laptop-example')
    // Only now, so the commits above are not held to this repository's pre-commit.
    runGit(dir, 'config', 'core.hooksPath', join(ROOT, '.githooks'))
    const env = gitEnv({ PATH: `${bin}:${process.env.PATH ?? ''}` })

    const refused = spawnSync('git', ['push', 'origin', 'main'], {
      cwd: dir,
      env,
      encoding: 'utf8',
    })
    expect(refused.status).not.toBe(0)
    expect(refused.stderr).toContain('pre-push: refused')
    const there = execFileSync('git', ['rev-parse', 'main'], {
      cwd: remote,
      encoding: 'utf8',
    }).trim()
    expect(there).toBe(base)

    runGit(dir, 'commit', '-q', '--amend', '--no-verify', '-m', 'Seen on this laptop')
    const passed = spawnSync('git', ['push', 'origin', 'main'], { cwd: dir, env, encoding: 'utf8' })
    expect(passed.stderr).not.toContain('refused')
    expect(passed.status).toBe(0)
  })
})
