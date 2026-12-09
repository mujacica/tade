import { existsSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { HANGUP_LOOK_MS, HangUps, type Looking } from '../src/hangup.ts'

// What the tmux driver's hang-up look costs (`hangup.ts`), which runs on its
// poll — forty times a second — and is on a timer like everything else the
// window keeps going, so it is held to a number (CLAUDE.md, "Tade stays
// light"): per terminal attached to a live lane, at most two reads of `/proc`
// once a second, and nothing at all on the polls between.
//
// **Counted where it can be**: the look is handed a reader that counts, and a
// clock that moves a poll at a time, so what is held is how many reads it made
// and when — never what the machine managed in a sleep. **And timed against
// the real `/proc` once**, best of several, with a ceiling loose enough to be
// true on a loaded runner and tight enough to catch a look that grew a spawn.

const POLL_MS = 25

/** A `/proc/<pid>/stat` line: state, then parent, group and session. */
const stat = (pid: number, session: number, state = 'S') =>
  `${pid} (tmux: client) ${state} 1 ${session} ${session} 0 -1`

/** Terminals at `pid`s 1000…, each in a session led by `pid + 50000`, which is there. */
function terminals(count: number, window = '@1'): Looking[] {
  return Array.from({ length: count }, (_, n) => ({ id: String(1000 + n), window }))
}

function counted(gone: ReadonlySet<number> = new Set()) {
  const asked: string[] = []
  const read = async (path: string) => {
    asked.push(path)
    const pid = Number(path.split('/')[2])
    if (pid >= 50_000) {
      if (gone.has(pid)) throw Object.assign(new Error('gone'), { code: 'ENOENT' })
      return stat(pid, pid)
    }
    return stat(pid, pid + 50_000)
  }
  return { asked, read }
}

describe('the hang-up look', () => {
  it('reads twice per terminal once a second, and nothing on the polls between', async () => {
    const { asked, read } = counted()
    let now = 0
    const signalled: number[] = []
    const looks = new HangUps({ read, now: () => now, signal: (pid) => signalled.push(pid) })
    const viewers = terminals(50)
    const live = new Set(['@1'])
    const seconds = 10
    const perPoll: number[] = []
    for (let polls = 0; polls < (seconds * 1000) / POLL_MS; polls++) {
      const before = asked.length
      expect(await looks.without(viewers, live)).toHaveLength(50)
      perPoll.push(asked.length - before)
      now += POLL_MS
    }
    // A look every HANGUP_LOOK_MS: ten in ten seconds, each two reads a terminal.
    expect(perPoll.filter((n) => n > 0)).toHaveLength((seconds * 1000) / HANGUP_LOOK_MS)
    expect(asked).toHaveLength(seconds * 2 * viewers.length)
    expect(Math.max(...perPoll)).toBe(2 * viewers.length)
    expect(signalled).toEqual([])
  })

  it('reads nothing of a terminal on no live lane, or of one already hung up', async () => {
    // The first terminal's session has lost its leader; the rest are on a window no lane is.
    const { asked, read } = counted(new Set([1000 + 50_000]))
    let now = 0
    const signalled: number[] = []
    const looks = new HangUps({ read, now: () => now, signal: (pid) => signalled.push(pid) })
    const viewers = [
      ...terminals(1),
      ...terminals(20, '@9').map((one, n) => ({ ...one, id: String(2000 + n) })),
    ]
    const kept = await looks.without(viewers, new Set(['@1']))
    expect(signalled).toEqual([1000])
    expect(kept.map((one) => one.id)).not.toContain('1000')
    expect(asked).toHaveLength(2)
    // A second later it is still listed, still out, and never read again.
    now += HANGUP_LOOK_MS
    expect(await looks.without(viewers, new Set(['@1']))).toHaveLength(20)
    expect(asked).toHaveLength(2)
    expect(signalled).toEqual([1000])
  })

  it.skipIf(!existsSync('/proc/self/stat'))(
    'costs less than starting a program would, per terminal, against the real /proc',
    async () => {
      // This process, two hundred times over: a real stat and a real leader.
      const viewers = Array.from({ length: 200 }, () => ({ id: String(process.pid), window: '@1' }))
      const live = new Set(['@1'])
      let best = Number.POSITIVE_INFINITY
      for (let round = 0; round < 20; round++) {
        const looks = new HangUps({ signal: () => {} })
        const started = performance.now()
        await looks.without(viewers, live)
        best = Math.min(best, performance.now() - started)
      }
      // Measured at 0.23 ms a terminal, best of twenty, on a machine at load
      // 14: two reads through libuv's pool. A tmux started for each, which is
      // what this must never grow into, is five to fifty.
      expect(best / viewers.length).toBeLessThan(5)
    },
  )
})
