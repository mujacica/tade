import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { BackgroundRead, Outstanding } from '../src/outstanding.ts'

// Every line here is one Claude Code 2.1.332 wrote, in agents Tade ran on
// 12–16 Dec 2026: each start beside its own end, paths and project names
// scrubbed, long words cut short. In order:
//
//  0 Bash run_in_background            bmpdy2jeu   started
//  1 Bash moved there at its timeout   bkbjpj81y   started
//  2 Monitor, 30 minutes               bh3atg5dm   started
//  3 that Monitor's event (no status)  bh3atg5dm   still running
//  4 Agent, run_in_background          a3cfbdbd18f7f55db started
//  5 an MCP call moved there (checks_run) k9aqhktu6 started
//  6 Bash moved there at its timeout   bcebn38t1   started
//  7 Bash moved there at its timeout   blo8t4sf1   started
//  8 ScheduleWakeup                    wakeup      started
//  9 TaskStop                          bcebn38t1   ended
// 10 a notification put into a running turn (queued_command)  blo8t4sf1 ended
// 11 a notification that began a turn  bmpdy2jeu   ended
// 12 likewise                          bkbjpj81y   ended
// 13 likewise, the helper's            a3cfbdbd18f7f55db ended
// 14 likewise, the MCP call's          k9aqhktu6   ended
// 15 likewise, the Monitor's end       bh3atg5dm   ended
// 16 ScheduleWakeup told to stop       wakeup      ended

const FIXTURE = new URL(
  '../../../../test/fixtures/transcripts/claude-code/2.1/background.jsonl',
  import.meta.url,
)
const LINES = readFileSync(FIXTURE, 'utf8').trimEnd().split('\n')

function folded(lines: readonly string[]) {
  const fold = new Outstanding()
  for (const line of lines) fold.take(line)
  return fold.work()
}

const timeOf = (n: number) => Date.parse(JSON.parse(LINES[n] ?? '{}').timestamp)
const kinds = (work: { kind: string; id: string }[]) => work.map((w) => `${w.kind} ${w.id}`)

describe('what a Claude Code agent left running, out of its transcript', () => {
  it('is every kind of background work that was started and has not ended', () => {
    const work = folded(LINES.slice(0, 9))
    expect(kinds(work)).toEqual([
      'command bmpdy2jeu',
      'command bkbjpj81y',
      'watch bh3atg5dm',
      'helper a3cfbdbd18f7f55db',
      'call k9aqhktu6',
      'command bcebn38t1',
      'command blo8t4sf1',
      'wakeup wakeup',
    ])
  })

  it('says when a watch and a wakeup are over by themselves, and nothing else is', () => {
    const work = folded(LINES.slice(0, 9))
    expect(work.find((w) => w.kind === 'watch')?.until).toBe(timeOf(2) + 30 * 60_000)
    const wakeup = JSON.parse(LINES[8] ?? '{}').toolUseResult.scheduledFor
    expect(work.find((w) => w.kind === 'wakeup')?.until).toBe(wakeup)
    expect(work.filter((w) => w.until === null).map((w) => w.kind)).toEqual([
      'command',
      'command',
      'helper',
      'call',
      'command',
      'command',
    ])
  })

  it('keeps a watch whose event came in, which runs on after it', () => {
    expect(kinds(folded(LINES.slice(2, 4)))).toEqual(['watch bh3atg5dm'])
  })

  it('ends work by its notification, mid-turn or not, and by TaskStop', () => {
    expect(kinds(folded(LINES.slice(0, 14)))).toEqual([
      'watch bh3atg5dm',
      'call k9aqhktu6',
      'wakeup wakeup',
    ])
  })

  it('is nothing once every one of them has ended, the wakeup cancelled too', () => {
    expect(folded(LINES)).toEqual([])
  })

  it('passes over what it cannot read, and what only mentions a notification', () => {
    const blob = JSON.stringify({
      type: 'api-request-blob',
      message: {
        role: 'user',
        content: [
          { type: 'text', text: `<system-reminder>\n${LINES[11] ?? ''}\n</system-reminder>` },
        ],
      },
    })
    expect(folded([LINES[0] ?? '', '{"type":"user", "backgroundTaskId', blob, 'null'])).toEqual([
      { kind: 'command', id: 'bmpdy2jeu', until: null },
    ])
  })
})

describe('reading it as the transcript grows', () => {
  const file = () => join(tmp('tade-claude-outstanding-'), 'session.jsonl')

  it('reads only what was added since, and says it ended once it has', async () => {
    const path = file()
    writeFileSync(path, `${LINES[0]}\n`)
    const read = BackgroundRead.whole(path)
    expect(kinds(await read.look())).toEqual(['command bmpdy2jeu'])
    // A line still being written is read once it is whole.
    const end = LINES[11] ?? ''
    appendFileSync(path, end.slice(0, 40))
    expect(kinds(await read.look())).toEqual(['command bmpdy2jeu'])
    appendFileSync(path, `${end.slice(40)}\n`)
    expect(await read.look()).toEqual([])
  })

  it('starts from nothing for a process starting now: what was left before it died with the last', async () => {
    const path = file()
    writeFileSync(path, `${LINES[0]}\n`)
    const read = await BackgroundRead.from(path)
    expect(await read.look()).toEqual([])
    appendFileSync(path, `${LINES[1]}\n`)
    expect(kinds(await read.look())).toEqual(['command bkbjpj81y'])
  })

  it('reads a transcript written over from its start again', async () => {
    const path = file()
    writeFileSync(path, `${LINES[0]}\n${LINES[1]}\n`)
    const read = BackgroundRead.whole(path)
    expect(await read.look()).toHaveLength(2)
    writeFileSync(path, `${LINES[4]}\n`)
    expect(kinds(await read.look())).toEqual(['helper a3cfbdbd18f7f55db'])
  })

  it('is nothing where there is no transcript yet', async () => {
    expect(await BackgroundRead.whole(file()).look()).toEqual([])
    expect(await (await BackgroundRead.from(file())).look()).toEqual([])
  })
})
