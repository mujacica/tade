import { spawn } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { ProgramLook } from '@tade/workbench/programs'
import { expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { line, saidAbout } from '../src/commands/update.ts'

const bin = fileURLToPath(new URL('../src/bin.ts', import.meta.url))

// `tade update` says what is installed and what would move it forward. It
// never installs anything, and without `--check` it asks nobody anything —
// which is what makes it safe to run in a test.

const run = (args: string[], home: string, env: NodeJS.ProcessEnv = {}) =>
  new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve) => {
    const child = spawn(process.execPath, [bin, ...args], {
      env: { ...process.env, TADE_HOME: home, HOME: home, ...env },
    })
    let stdout = ''
    let stderr = ''
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk
    })
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk
    })
    child.on('exit', (code) => resolve({ code, stdout, stderr }))
  })

it('says what is here, and that nobody has been asked what is current', async () => {
  const home = tmp('tade-cli-update-')
  const result = await run(['update', '--json'], home)
  expect(result.code).toBe(0)
  const look = JSON.parse(result.stdout) as {
    asked: boolean
    tade: { version: string; from: string; update: unknown }
    programs: { need: { command: string }; latest: string | null; behind: boolean }[]
  }
  // Nothing was asked, so nothing is current and nothing is behind.
  expect(look.asked).toBe(false)
  expect(look.programs.every((one) => one.latest === null)).toBe(true)
  expect(look.programs.every((one) => one.behind === false)).toBe(true)
  // And the list is the one the ports declared, not one written here.
  const commands = look.programs.map((one) => one.need.command)
  expect(commands).toContain('git')
  expect(commands).toContain('node')
  expect(look.tade.version).toMatch(/^\d/)
}, 60_000)

it('says what it would run, and runs none of it', async () => {
  const home = tmp('tade-cli-update-said-')
  const result = await run(['update'], home)
  expect(result.code).toBe(0)
  expect(result.stdout).toContain('tade')
  expect(result.stdout).toContain('run with --check')
  // Whatever it offers for git, it is a command written out, never one run.
  expect(result.stdout).not.toContain('installing')
}, 60_000)

it('says a program older than its declared floor is too old, read off its declaration', async () => {
  // Debian 12's caddy, first on PATH: the floor is the public listener's own
  // declaration, and nothing in the CLI knows what Caddy needs to be.
  const home = tmp('tade-cli-update-old-')
  const fake = tmp('tade-cli-update-bin-')
  writeFileSync(join(fake, 'caddy'), '#!/bin/sh\necho "v2.6.2 h1:abc="\n', { mode: 0o755 })
  const result = await run(['update'], home, { PATH: `${fake}:${process.env.PATH ?? ''}` })
  expect(result.code).toBe(0)
  expect(result.stdout).toMatch(/^caddy\s+2\.6\.2\s+too old, needs 2\.7/m)
}, 60_000)

it('says a caution before the command it is about', () => {
  const said = saidAbout({
    at: 0,
    asked: true,
    tade: {
      version: '0.1.0',
      from: 'install',
      where: '/x',
      branch: null,
      commit: null,
      install: null,
      newer: null,
      cannotTell: null,
      update: { cannot: 'no' },
    },
    programs: [
      {
        need: {
          command: 'claude',
          title: 'Claude Code',
          versionArgs: ['--version'],
          optional: false,
          needed: [],
          inUse: true,
        },
        install: { manager: 'npm', name: 'claude', where: '/x/claude', said: 'npm' },
        version: '2.1.326',
        latest: '2.2.0',
        cannotTell: null,
        update: { command: 'npm install --global claude@latest' },
        behind: true,
        caution: 'Claude Code 2.2.0 may run bare.',
      },
    ],
  }).map((one) => one.trim())
  const at = said.indexOf('Claude Code 2.2.0 may run bare.')
  expect(at).toBeGreaterThan(0)
  expect(said.indexOf('npm install --global claude@latest')).toBeGreaterThan(at)
})

it('says a Node built without TypeScript is built without it, never current', () => {
  // Ubuntu's nodejs 22.22.1+dfsg: above every floor and the newest of its
  // kind. The Node running this test is not one, so the look is made here.
  const node: ProgramLook = {
    need: {
      command: 'node',
      title: 'Node',
      versionArgs: ['--version'],
      optional: false,
      needed: [{ what: 'Tade', why: 'Tade runs on it', inUse: true }],
      inUse: true,
      install: { instead: 'nodejs.org, or a version manager: mise, nvm, volta' },
    },
    install: {
      manager: 'system',
      name: 'nodejs',
      where: '/usr/bin/node',
      said: 'the system’s own',
    },
    version: '22.22.1',
    latest: '22.22.1',
    cannotTell: null,
    update: { cannot: 'it came with the system, so the system updates it' },
    behind: false,
    tooOld: false,
    lacks: 'TypeScript',
  }
  expect(line(node, true)).toMatch(/^node\s+22\.22\.1\s+built without TypeScript/)
  expect(line(node, false)).toContain('built without TypeScript')
  const { lacks: _, ...able } = node
  expect(line(able, true)).toMatch(/\scurrent\s/)
})
