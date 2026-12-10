import { spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'

// `tade server migrate --finishes`, by the real binary, as the switch script
// runs it: without it, the plan names the queued work that would wait for ever
// on the switch's own task; with it, the plan says the import finishes that
// task. What the import then does is held in the server's own migrate test.

const bin = fileURLToPath(new URL('../src/bin.ts', import.meta.url))

function oldHome(): string {
  const from = join(tmp('tade-old-home-'), '.tade')
  const write = (path: string, text: string) => {
    mkdirSync(join(from, path, '..'), { recursive: true })
    writeFileSync(join(from, path), text)
  }
  write(
    'events.jsonl',
    `${JSON.stringify({ seq: 1, ts: '2026-12-10T03:00:00.000Z', type: 'queue_started', urgency: 'routine', task: 'tade/switch', lane: null, run: null, detail: {} })}\n`,
  )
  write('config.yaml', 'agents:\n  instructions: Test only your own tests.\n')
  write(
    'projects/tade/tasks/switch/task.yaml',
    'id: tade/switch\nproject: tade\nstart:\n  prompt: switch\n',
  )
  write(
    'projects/tade/tasks/p3/task.yaml',
    'id: tade/p3\nproject: tade\nstart:\n  after:\n    - task: tade/switch\n      why: the server first\n  prompt: phase three\n',
  )
  return from
}

function migrate(args: string[]) {
  return spawnSync(process.execPath, [bin, 'server', 'migrate', ...args], {
    encoding: 'utf8',
    env: { ...process.env, TADE_HOME: tmp('tade-local-') },
    timeout: 30_000,
  })
}

it('names the switch’s own task to finish, and says what waits on it otherwise', () => {
  const from = oldHome()
  const home = join(tmp('tade-server-'), 'server')

  const unnamed = migrate(['--from', from, '--home', home, '--dry-run'])
  expect(unnamed.status, unnamed.stderr).toBe(0)
  expect(unnamed.stdout).toMatch(
    /tade\/p3 waits on tade\/switch, which is carried parked.*--finishes tade\/switch/,
  )

  const named = migrate(['--from', from, '--home', home, '--finishes', 'tade/switch', '--dry-run'])
  expect(named.status, named.stderr).toBe(0)
  expect(named.stdout).toContain('tade/switch: finished by this import')
  expect(named.stdout).not.toMatch(/waits on tade\/switch/)

  const wrong = migrate(['--from', from, '--home', home, '--finishes', 'tade/nope', '--dry-run'])
  expect(wrong.status).not.toBe(0)
  expect(wrong.stdout).toContain('tade/nope is not a task in')
})
