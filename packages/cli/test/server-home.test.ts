import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ensureServerFile } from '@tade/server/home'
import { EventLog } from '@tade/workbench/events'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'

const bin = fileURLToPath(new URL('../src/bin.ts', import.meta.url))

// The questions that read `<home>/events.jsonl` themselves. In a Tade Server's
// home that file is a personal journal left there before the server took the
// home over, and nobody writes it: the server's own journal is in segments
// under `journal/`. `tade status` drew ipax's thirty-nine tasks `queued` from
// it; these would have said nothing was spent, nothing happened, an agent
// that ran did nothing, and every schedule, document and statistic as of
// whenever the personal Tade stopped writing it. Each says whose home it is and what reads it instead.

describe('a question asked of a Tade Server’s home', () => {
  it.each([
    ['logs', ['logs']],
    ['logs', ['logs', '--size']],
    ['summary', ['summary', 'app/refunds', '--json']],
    ['spend', ['spend']],
    ['spend', ['spend', '--json']],
    ['stats', ['stats', '--json']],
    ['schedules', ['schedules', '--json']],
    ['documents', ['documents', '--json']],
    ['documents read', ['documents', 'read', 'app/refunds']],
    ['documents cleanup', ['documents', 'cleanup']],
    ['brief', ['brief', '--no-pr']],
    ['skills', ['skills']],
    ['eval show', ['eval', 'show', '--json']],
    ['templates dry-run', ['templates', 'dry-run', 'mine']],
  ])('`tade %s` refuses rather than answer from the stale journal (%j)', async (command, args) => {
    const home = tmp('tade-cli-server-home-')
    const log = await EventLog.open({ path: join(home, 'events.jsonl'), indexPath: null })
    // What the stale file says, which is exactly what must not be read out.
    await log.append({
      type: 'usage',
      task: 'app/refunds',
      detail: { model: 'claude-opus-5', tokens: 1_200, usd: 0.42 },
    })
    await log.close()
    await ensureServerFile(home)
    const r = spawnSync(process.execPath, [bin, ...args], {
      env: { ...process.env, TADE_HOME: home, HOME: home, TADE_NO_GH: '1' },
      encoding: 'utf8',
      timeout: 60_000,
    })
    expect(r.status).toBe(1)
    // Nothing a script could take for an answer — no line, no empty report.
    expect(r.stdout).toBe('')
    expect(r.stderr).toContain(`${home} is a Tade Server's home`)
    expect(r.stderr).toContain(`\`tade ${command}\` reads`)
    expect(r.stderr).toContain(`tade server log --home ${home}`)
  })
})

// The commands that write open the workbench, and opened on a server's home
// with its server stopped it took the home for a personal one: an
// `events.jsonl`, `lanes.json` and `machine.json` of its own beside the
// server's journal, which nothing reads. A server running holds the home, and
// that stays the busy path the commands that hand their work to it take.
describe('a write asked of a Tade Server’s home', () => {
  it.each([
    ['documents delete', ['documents', 'delete', 'app/refunds', '--why', 'not wanted']],
    ['task park', ['task', 'park', 'app/refunds']],
  ])('`tade %s` with its server stopped writes nothing there (%j)', async (_command, args) => {
    const home = tmp('tade-cli-server-home-write-')
    await ensureServerFile(home)
    const before = readdirSync(home).sort()
    const r = spawnSync(process.execPath, [bin, ...args], {
      env: { ...process.env, TADE_HOME: home, HOME: home, TADE_NO_GH: '1' },
      encoding: 'utf8',
      timeout: 60_000,
    })
    expect(r.status).toBe(1)
    expect(r.stdout).toBe('')
    expect(r.stderr).toContain(`${home} is a Tade Server's home and its server is not running`)
    expect(r.stderr).toContain(`tade server run --home ${home}`)
    expect(readdirSync(home).sort()).toEqual(before)
    expect(existsSync(join(home, 'events.jsonl'))).toBe(false)
  })

  it('with its server holding the home, is the busy path as before', async () => {
    const home = tmp('tade-cli-server-home-held-')
    await ensureServerFile(home)
    // A live pid holds it: this test's own, standing in for the server's.
    writeFileSync(join(home, 'tade.lock'), `${process.pid}\n`)
    const r = spawnSync(
      process.execPath,
      [bin, 'documents', 'delete', 'app/refunds', '--why', 'not wanted'],
      {
        env: { ...process.env, TADE_HOME: home, HOME: home, TADE_NO_GH: '1' },
        encoding: 'utf8',
        timeout: 60_000,
      },
    )
    expect(r.status).toBe(1)
    expect(r.stderr).toContain(`Tade is already open on ${home} (pid ${process.pid})`)
    expect(existsSync(join(home, 'events.jsonl'))).toBe(false)
  })
})

// The window, the window with no screen and `tade chat` open the workbench
// themselves rather than through `withWorkbench`, and load their extensions
// first: on a stopped server's home they wrote a journal, lanes, a machine and
// an extensions folder of their own into it.
describe('a window opened on a Tade Server’s home', () => {
  it.each([['app'], ['serve'], ['chat']])(
    '`tade %s` with its server stopped writes nothing there',
    async (command) => {
      const home = tmp('tade-cli-server-home-window-')
      await ensureServerFile(home)
      const before = readdirSync(home).sort()
      const r = spawnSync(process.execPath, [bin, command], {
        env: { ...process.env, TADE_HOME: home, HOME: home, TADE_NO_GH: '1' },
        encoding: 'utf8',
        input: '',
        timeout: 60_000,
      })
      expect(r.status).toBe(1)
      expect(r.stderr).toContain(`${home} is a Tade Server's home and its server is not running`)
      expect(r.stderr).toContain(`tade server run --home ${home}`)
      expect(readdirSync(home).sort()).toEqual(before)
    },
  )
})
