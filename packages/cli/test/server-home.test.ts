import { spawnSync } from 'node:child_process'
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
