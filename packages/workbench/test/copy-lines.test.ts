import {
  appendFileSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  truncateSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { gunzipSync, gzipSync } from 'node:zlib'
import { feedDir, fleetOfFeeds, queuedElsewhereSays } from '@tade/core'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { countEveryRead, countReads, type Reads } from '../../../test/fixtures/reads.ts'
import { CopyLines, copyLines, linesSettled } from '../src/copy-lines.ts'
import { copiesReadDir } from '../src/copy-read.ts'
import { FleetWaits } from '../src/fleet-waits.ts'

// The copies of other machines' journals, read once and then kept up. A hub's
// copy of a busy laptop's is hundreds of megabytes and grows every few seconds:
// on ipax it was read whole four times a minute, 1.5 GB a minute, half of the
// thread that answers everything.

const LAPTOP = '11111111-2222-4333-8444-555555555555'

let seq = 0
const line = (type: string, task: string | null, detail: Record<string, unknown> = {}) =>
  `${JSON.stringify({
    seq: ++seq,
    ts: new Date(Date.parse('2026-12-02T10:00:00Z') + seq * 1000).toISOString(),
    type,
    urgency: 'routine',
    task,
    lane: null,
    run: null,
    detail,
  })}\n`

function meta(home: string, name = 'laptop', epoch = '0123456789abcdef') {
  const dir = feedDir(home, LAPTOP)
  mkdirSync(dir, { recursive: true })
  writeFileSync(
    join(dir, 'feed.json'),
    JSON.stringify({
      machine: LAPTOP,
      name,
      epoch: { id: epoch, at: '2026-11-01T00:00:00.000Z' },
      forks: [],
    }),
  )
  return join(dir, 'events.jsonl')
}

/** A copy of several megabytes, as a busy machine's is: mostly what its turns cost. */
function big(home: string): string {
  const path = meta(home)
  const out: string[] = []
  for (let n = 0; n < 12_000; n++) {
    out.push(
      n % 20 === 0
        ? line('task_created', `api/task-${n}`, { prompt: 'p'.repeat(200) })
        : line('usage', `api/task-${n}`, { model: 'm'.repeat(200), usd: 0.1 }),
    )
  }
  writeFileSync(path, out.join(''))
  return path
}

let reads: Reads | null = null
afterEach(() => {
  reads?.stop()
  reads = null
})

describe('the copies of other machines’ journals, kept up', () => {
  it('reads only what a copy grew by: an hour of exchanges reads less than the copy is long', async () => {
    const home = tmp('tade-copies-')
    const path = big(home)
    const waits = new FleetWaits(home)
    const first = await waits.read('hub')
    expect(first.machines[0]?.lines).toHaveLength(600)
    reads = await countReads()
    for (let n = 0; n < 240; n++) {
      appendFileSync(path, line('usage', 'api/task-1', { usd: 0.1 }))
      await waits.read('hub')
      await copyLines(home).all()
    }
    // A line of 150 bytes and two looks at the 256 before it, each time.
    expect(reads.bytes).toBeLessThan(240 * 1024)
    expect((await waits.read('hub')).machines[0]?.lines).toHaveLength(600)
  })

  it('gives the same list until a line it keeps comes, and when the newest of any kind was written', async () => {
    const home = tmp('tade-copies-')
    const path = meta(home)
    writeFileSync(path, line('task_created', 'api/one'))
    const one = new CopyLines(home, (type) => type === 'task_created')
    const [was] = await one.all()
    appendFileSync(path, line('usage', 'api/one'))
    const [again] = await one.all()
    expect(again?.events).toBe(was?.events)
    expect(again?.lastAt).toBeGreaterThan(was?.lastAt ?? 0)
    appendFileSync(path, `${line('task_created', 'api/two')}{"seq":`)
    expect((await one.all())[0]?.events.map((event) => event.task)).toEqual(['api/one', 'api/two'])
    expect((await one.all())[0]?.events[1]?.machine).toBe('laptop')
  })

  it('begins again where the copy was rewritten, is of another life or is called something else', async () => {
    const home = tmp('tade-copies-')
    const path = meta(home)
    writeFileSync(path, line('task_created', 'api/one'))
    const one = new CopyLines(home, () => true)
    const tasks = async () => (await one.all())[0]?.events.map((event) => event.task)
    expect(await tasks()).toEqual(['api/one'])
    writeFileSync(path, `${line('task_created', 'api/two')}${line('task_created', 'api/three')}`)
    expect(await tasks()).toEqual(['api/two', 'api/three'])
    meta(home, 'desk')
    expect((await one.all())[0]?.events.every((event) => event.machine === 'desk')).toBe(true)
    writeFileSync(path, line('task_created', 'api/four'))
    meta(home, 'desk', 'fedcba9876543210')
    expect(await tasks()).toEqual(['api/four'])
    rmSync(path)
    expect(await one.all()).toEqual([])
  })

  it('is one reader for a home, and passes over a line that is none', async () => {
    const home = tmp('tade-copies-')
    const path = meta(home)
    writeFileSync(path, `not a line\n${line('task_done', 'api/one')}{"seq":1,"type":"task_done"\n`)
    expect(copyLines(home)).toBe(copyLines(home))
    const [a, b] = await Promise.all([copyLines(home).all(), copyLines(home).all()])
    expect(a[0]?.events).toHaveLength(1)
    expect(b[0]?.events).toBe(a[0]?.events)
  })

  it('leaves a briefing every line of tasks still there, and what the rules ask of one removed', async () => {
    const home = tmp('tade-copies-')
    writeFileSync(
      meta(home),
      [
        line('task_created', 'api/gone'),
        line('state_change', 'api/gone'),
        line('task_removed', 'api/gone'),
        line('run_started', 'api/gone'),
        line('task_created', 'api/again'),
        line('task_removed', 'api/again'),
        line('task_created', 'api/again'),
        line('task_created', 'api/here'),
        line('state_change', null),
        // Queued there on its own work, which was removed: it waits on nothing.
        line('task_created', 'api/waits', { after: ['api/gone'] }),
      ].join(''),
    )
    const [one] = await copyLines(home).all()
    const lines = linesSettled(one?.events ?? [])
    expect(lines.map((event) => [event.task, event.type])).toEqual([
      ['api/gone', 'task_created'],
      ['api/gone', 'task_removed'],
      ['api/again', 'task_created'],
      ['api/again', 'task_removed'],
      ['api/again', 'task_created'],
      ['api/here', 'task_created'],
      [null, 'state_change'],
      ['api/waits', 'task_created'],
    ])
    const says = (events: readonly (typeof lines)[number][]) =>
      queuedElsewhereSays(
        fleetOfFeeds('', [{ name: 'laptop', events }]),
        Date.parse('2026-12-02T11:00:00Z'),
        () => 'now',
      )
    expect(says(lines)).toEqual(says(one?.events ?? []))
    expect(says(lines)).toContain('- laptop:api/waits: waiting for room')
  })
})

describe('the lines a reader keeps of a copy, at the next start', () => {
  /** A copy keeping one line in ten, a few hundred bytes apart, as the live laptop's on 4 December. */
  function tenth(home: string): string {
    const path = meta(home)
    const out: string[] = []
    for (let n = 0; n < 6_000; n++) {
      out.push(
        line(n % 10 === 0 ? 'task_created' : 'usage', `api/t-${n}`, { pad: 'p'.repeat(200) }),
      )
    }
    writeFileSync(path, out.join(''))
    return path
  }

  const reader = (home: string, said: string[] = []) =>
    new CopyLines(home, (type) => type === 'task_created', {
      name: 'shared',
      of: 'task_created',
      warn: (text) => said.push(text),
    })
  const kept = (home: string) => join(copiesReadDir(home), `${LAPTOP}.shared.kept.gz`)
  const keptText = (home: string) => gunzipSync(readFileSync(kept(home))).toString('utf8')

  it('are read from what was kept, and of the copy only a few of them and its end', async () => {
    const home = tmp('tade-copies-')
    const path = tenth(home)
    const [whole] = await reader(home).all()
    const every = countEveryRead()
    const said: string[] = []
    const [next] = await reader(home, said).all()
    const byPath = every.byPath()
    every.stop()
    // When each was read back from its place, lines 2.6 kB apart were read with
    // what lay between them: the whole 1.8 MB copy. Now four of them, and the
    // nine lines after the last, which it does not keep and reads on from.
    expect(statSync(path).size).toBeGreaterThan(1.5 * 1024 * 1024)
    expect(byPath.get(path) ?? 0).toBeLessThan(8 * 1024)
    expect(byPath.get(kept(home))).toBe(statSync(kept(home)).size)
    expect(next?.events).toEqual(whole?.events)
    expect(next?.events).toHaveLength(600)
    expect(next?.lastAt).toBe(whole?.lastAt)
    expect(said).toEqual([])
  })

  it('kept on as the copy grows, so the start after that takes them up too', async () => {
    const home = tmp('tade-copies-')
    const path = tenth(home)
    const one = reader(home)
    await one.all()
    appendFileSync(path, line('usage', 'api/new') + line('task_created', 'api/new'))
    await one.all()
    const said: string[] = []
    const [next] = await reader(home, said).all()
    expect(next?.events).toHaveLength(601)
    expect(next?.events.at(-1)?.task).toBe('api/new')
    expect(keptText(home).trimEnd().split('\n')).toHaveLength(601)
    expect(said).toEqual([])
  })

  it('cut short, or not there where their places are, are said or not and the copy read whole', async () => {
    const home = tmp('tade-copies-')
    tenth(home)
    await reader(home).all()
    truncateSync(kept(home), statSync(kept(home)).size - 10)
    const short: string[] = []
    expect((await reader(home, short).all())[0]?.events).toHaveLength(600)
    expect(short.join('\n')).toMatch(/not all there/)
    // Kept whole again by that reading, then gone, as an older Tade kept only places.
    rmSync(kept(home))
    const older: string[] = []
    expect((await reader(home, older).all())[0]?.events).toHaveLength(600)
    expect(older).toEqual([])
  })

  it('with more kept than their places say, a start that ended between the two, are taken up to there', async () => {
    const home = tmp('tade-copies-')
    tenth(home)
    await reader(home).all()
    const text = keptText(home)
    appendFileSync(kept(home), gzipSync(line('task_created', 'api/half')))
    const said: string[] = []
    const [next] = await reader(home, said).all()
    expect(next?.events).toHaveLength(600)
    expect(keptText(home)).toBe(text)
    expect(said).toEqual([])
  })

  it('take a fraction of their lines on disk, and are compressed whole again once appending one at a time has doubled them', async () => {
    const home = tmp('tade-copies-')
    const path = tenth(home)
    const one = reader(home)
    await one.all()
    // Six hundred lines 220 bytes long, kept plain, were 130 kB a second time.
    expect(statSync(kept(home)).size).toBeLessThan(keptText(home).length / 10)
    // The same two kilobytes in every line, which a member of one line cannot
    // compress and the whole of them can: a kilobyte a line appended.
    let x = 1
    const same = Array.from({ length: 2_000 }, () => {
      x = (x * 48_271) % 2_147_483_647
      return (x % 36).toString(36)
    }).join('')
    let most = 0
    for (let n = 0; n < 200; n++) {
      appendFileSync(path, line('task_created', `api/more-${n}`, { same }))
      await one.all()
      most = Math.max(most, statSync(kept(home)).size)
    }
    expect(most).toBeLessThan(2 * 64 * 1024 + 4 * 1024)
    expect(statSync(kept(home)).size).toBeLessThan(200 * 1024 * 0.3)
    const said: string[] = []
    const [next] = await reader(home, said).all()
    expect(next?.events).toHaveLength(800)
    expect(next?.events.at(-1)?.task).toBe('api/more-199')
    expect(said).toEqual([])
  })

  it('kept plain by an older Tade, are read whole from the copy and that file taken away', async () => {
    const home = tmp('tade-copies-')
    tenth(home)
    await reader(home).all()
    const plain = kept(home).replace(/\.gz$/, '')
    writeFileSync(plain, keptText(home))
    rmSync(kept(home))
    const said: string[] = []
    expect((await reader(home, said).all())[0]?.events).toHaveLength(600)
    expect(said).toEqual([])
    expect(() => statSync(plain)).toThrow()
    expect(keptText(home).trimEnd().split('\n')).toHaveLength(600)
  })

  it('that are not what the copy has at the last of them begin it again from the start', async () => {
    const home = tmp('tade-copies-')
    const path = tenth(home)
    await reader(home).all()
    // The same length: the last kept line's task changed under it.
    const text = readFileSync(path, 'utf8')
    writeFileSync(path, text.replace('"task":"api/t-5990"', '"task":"api/t-5999"'))
    const said: string[] = []
    const [read] = await reader(home, said).all()
    expect(read?.events.at(-1)?.task).toBe('api/t-5999')
    expect(said.join('\n')).toMatch(/does not agree/)
  })
})
