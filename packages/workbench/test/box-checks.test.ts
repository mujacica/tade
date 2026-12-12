import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Shell } from '@tade/checks-core'
import { ConfigSchema, runProgram } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { mkrepo, runGit, tmp } from '../../../test/fixtures/mkrepo.ts'
import { runProjectChecks } from '../src/checks.ts'

// A boxed agent's checks run in its box, whose checkout is a plain clone with
// no `node_modules` (`@tade/node`'s `checkout.ts`): so the box's tree is
// readied first with the setup a worktree of the project is (`prepare.ts`).
// The box here is a clone in a folder and its shell a real `sh` in it, with a
// pnpm of the test's own on its PATH — never the machine's, and never npm.

/** A pnpm that installs nothing but says it ran, and leaves what an install leaves. */
function fakePnpm(): string {
  const bin = tmp('tade-bin-')
  writeFileSync(join(bin, 'pnpm'), '#!/bin/sh\necho "$@" >> pnpm-ran\nmkdir -p node_modules/.bin\n')
  chmodSync(join(bin, 'pnpm'), 0o755)
  return bin
}

function shellIn(box: string, bin: string): Shell & { lines: string[] } {
  const lines: string[] = []
  return {
    host: 'a box on this machine',
    root: box,
    lines,
    async run(line, options) {
      lines.push(line)
      const ran = await runProgram('sh', ['-c', line], {
        cwd: options.cwd ? join(box, options.cwd) : box,
        timeoutMs: options.ms,
        env: { ...process.env, PATH: `${bin}:${process.env.PATH ?? ''}`, ...options.env },
      })
      return { code: ran.code, timedOut: ran.timedOut, output: ran.stdout + ran.stderr, cut: 0 }
    },
  }
}

function project(files: Record<string, string>) {
  const repo = mkrepo()
  const commit = repo.commit('a project', files)
  const box = join(tmp('tade-box-'), 'checkout')
  runGit(repo.root, 'clone', '-q', '--no-hardlinks', repo.root, box)
  return { repo, commit, box }
}

const run = (
  repo: { root: string; home: string },
  commit: string,
  shell: Shell,
  over: Record<string, unknown> = {},
) =>
  runProjectChecks({
    config: ConfigSchema.parse({
      projects: { demo: { root: repo.root, test_command: 'test -d node_modules', ...over } },
    }),
    project: 'demo',
    worktree: repo.root,
    task: 'demo/fix',
    commit,
    by: 'demo/fix',
    home: tmp('tade-home-'),
    tadeHome: repo.home,
    shell,
  })

describe('a boxed agent’s checks', () => {
  it('ready the box’s bare clone with the project’s own install first, and once', async () => {
    const { repo, commit, box } = project({
      'package.json': '{"name":"demo","private":true}\n',
      'pnpm-lock.yaml': "lockfileVersion: '9.0'\n",
    })
    expect(existsSync(join(box, 'node_modules'))).toBe(false)
    const shell = shellIn(box, fakePnpm())
    const runs = await run(repo, commit, shell)
    expect(runs.map((one) => [one.check, one.state])).toEqual([['tests', 'passed']])
    expect(shell.lines[0]).toContain('pnpm install --frozen-lockfile')
    // Again, with nothing it installs from changed: the checks, and no install.
    await run(repo, commit, shell)
    expect(readFileSync(join(box, 'pnpm-ran'), 'utf8')).toBe('install --frozen-lockfile\n')
  })

  it('ready it with what Tade’s config says over what is read, and with nothing where it says nothing', async () => {
    const { repo, commit, box } = project({ 'package.json': '{"name":"demo"}\n' })
    const told = shellIn(box, fakePnpm())
    const runs = await run(repo, commit, told, { prepare: { command: 'mkdir node_modules' } })
    expect(runs[0]?.state).toBe('passed')
    const bare = project({ 'README.md': 'no setup\n' })
    const none = shellIn(bare.box, fakePnpm())
    const failed = await run(bare.repo, bare.commit, none, { prepare: { command: '' } })
    expect(none.lines).toEqual(['test -d node_modules'])
    expect(failed[0]?.state).toBe('failed')
  })
})
