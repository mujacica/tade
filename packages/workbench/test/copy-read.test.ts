import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  truncateSync,
  writeFileSync,
} from 'node:fs'
import { createRequire, syncBuiltinESMExports } from 'node:module'
import { join } from 'node:path'
import { chainNext, feedDir } from '@tade/core'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { countReads, type Reads } from '../../../test/fixtures/reads.ts'
import { CopyLines } from '../src/copy-lines.ts'
import { copiesReadDir, KeptRecords } from '../src/copy-read.ts'
import { FeedFile, Feeds } from '../src/feeds.ts'

// What was read of a copy of another machine's journal, kept past a restart. A
// hub's copy of a busy laptop's was 361 MB on 4 December, and every start of
// Tade read it whole twice — for the exchange's chain over it, and for the
// lines the briefing and the queue's waits ask about. A start here is a new
// reader on the same home, as a restart is.

const LAPTOP = '11111111-2222-4333-8444-555555555555'

let seq = 0
const line = (type: string, task: string | null, pad = 200) =>
  `${JSON.stringify({
    seq: ++seq,
    ts: new Date(Date.parse('2026-12-04T10:00:00Z') + seq * 1000).toISOString(),
    type,
    urgency: 'routine',
    task,
    lane: null,
    run: null,
    detail: { pad: 'p'.repeat(pad) },
  })}\n`

function copy(home: string): string {
  const dir = feedDir(home, LAPTOP)
  mkdirSync(dir, { recursive: true })
  writeFileSync(
    join(dir, 'feed.json'),
    JSON.stringify({
      machine: LAPTOP,
      name: 'laptop',
      epoch: { id: '0123456789abcdef', at: '2026-11-01T00:00:00.000Z' },
      forks: [],
    }),
  )
  const out: string[] = []
  // Mostly what turns cost, as a busy machine's is.
  for (let n = 0; n < 6_000; n++) out.push(line(n % 20 === 0 ? 'task_created' : 'usage', `t-${n}`))
  const path = join(dir, 'events.jsonl')
  writeFileSync(path, out.join(''))
  return path
}

/** A start's reader of the chain over a copy, as `Feeds.open` makes it. */
function chainOf(home: string, said: string[] = []): FeedFile {
  const kept = new KeptRecords(join(copiesReadDir(home), `${LAPTOP}.chain`), 56, 'chain', (text) =>
    said.push(text),
  )
  return new FeedFile(join(feedDir(home, LAPTOP), 'events.jsonl'), true, kept)
}

/** A start's reader of the lines of the kinds the briefing asks about. */
function linesOf(home: string, said: string[] = [], of = 'task_created'): CopyLines {
  return new CopyLines(home, (type) => type === 'task_created', {
    name: 'shared',
    of,
    warn: (text) => said.push(text),
  })
}

let reads: Reads | null = null
afterEach(() => {
  reads?.stop()
  reads = null
})

describe('the chain over a copy, past a restart', () => {
  it('is read on from where the last start left it, and is the chain a whole read makes', async () => {
    const home = tmp('tade-copy-read-')
    const path = copy(home)
    const first = chainOf(home)
    await first.catchUp()
    appendFileSync(path, line('usage', 't-new'))
    reads = await countReads()
    const said: string[] = []
    const next = chainOf(home, said)
    await next.catchUp()
    // The stretches it checks again, each to a mark at most 16 KB past the one
    // before, and what follows the last mark, of 1.7 MB.
    expect(reads.bytes).toBeLessThan(96 * 1024)
    reads.stop()
    // A mark every few dozen lines kept, not a record a line: 6,000 lines were 312 KB.
    expect(statSync(join(copiesReadDir(home), `${LAPTOP}.chain`)).size).toBeLessThan(12 * 1024)
    const whole = new FeedFile(path, true)
    await whole.catchUp()
    expect([next.n, next.seq, next.chain]).toEqual([whole.n, whole.seq, whole.chain])
    // Each line's chain made again from the mark before it, as a whole read made it.
    for (let at = 1; at <= whole.seq; at += 97) expect(await next.hAt(at)).toBe(await whole.hAt(at))
    expect(await next.hAt(whole.seq)).toBe(whole.chain)
    expect(await next.hAt(whole.seq + 1)).toBeNull()
    // And the lines given from any of them, as a whole read gives them.
    expect(await next.linesAfter(37, 4 * 1024)).toEqual(await whole.linesAfter(37, 4 * 1024))
    expect(await next.linesAfter(whole.seq - 2, 1 << 20)).toEqual({
      lines: readFileSync(path, 'utf8').trimEnd().split('\n').slice(-2),
      more: false,
    })
    expect(said).toEqual([])
  })

  it('keeps what an exchange appends, so the start after it reads nothing of the copy again', async () => {
    const home = tmp('tade-copy-read-')
    const path = copy(home)
    const first = chainOf(home)
    await first.catchUp()
    const given = line('task_done', 't-1').trimEnd()
    const { chainNext } = await import('@tade/core')
    await first.append([{ line: given, seq: seq, h: chainNext(first.chain, given) }])
    const next = chainOf(home)
    await next.catchUp()
    expect([next.n, next.chain]).toEqual([first.n, first.chain])
    expect(statSync(path).size).toBeGreaterThan(0)
  })

  it('is read whole where the copy is another file or not what was kept, and that is said', async () => {
    const home = tmp('tade-copy-read-')
    const path = copy(home)
    await chainOf(home).catchUp()
    // The same length, other bytes: its last hundred lines changed, which the
    // stretch to its last mark is in. A line changed further back is found only
    // where it is in one of the stretches picked.
    const text = readFileSync(path, 'utf8')
    writeFileSync(path, text.replaceAll('"t-59', '"t-5X'))
    const said: string[] = []
    const again = chainOf(home, said)
    await again.catchUp()
    const whole = new FeedFile(path, true)
    await whole.catchUp()
    expect(again.chain).toBe(whole.chain)
    expect(said.join('\n')).toMatch(/is read whole/)
    // Put in place anew, as a fork sets a copy aside and begins another.
    renameSync(path, `${path}.aside`)
    writeFileSync(path, readFileSync(`${path}.aside`))
    const replaced: string[] = []
    await chainOf(home, replaced).catchUp()
    expect(replaced.join('\n')).toMatch(/put in place anew/)
    // Shorter than what was kept.
    truncateSync(path, 1000)
    const shorter: string[] = []
    const cut = chainOf(home, shorter)
    await cut.catchUp()
    expect(shorter.join('\n')).toMatch(/shorter/)
    const wholeCut = new FeedFile(path, true)
    await wholeCut.catchUp()
    expect([cut.n, cut.chain]).toEqual([wholeCut.n, wholeCut.chain])
  })

  it('reads the copy whole where what was kept was cut short, rather than trust what follows it', async () => {
    const home = tmp('tade-copy-read-')
    copy(home)
    await chainOf(home).catchUp()
    const kept = join(copiesReadDir(home), `${LAPTOP}.chain`)
    truncateSync(kept, statSync(kept).size - 7)
    const said: string[] = []
    const again = chainOf(home, said)
    await again.catchUp()
    expect(again.n).toBe(6_000)
    expect(said.join('\n')).toMatch(/not written whole/)
  })
})

describe('the chain over this machine’s own journal, past a restart', () => {
  // The laptop's own `events.jsonl` was the same 361 MB, read whole and a
  // sha256 a travelling line at every start, there being nothing kept of it.
  const me = {
    id: '99999999-2222-4333-8444-555555555555',
    name: 'here',
    epoch: { id: 'fedcba9876543210', at: '2026-11-01T00:00:00.000Z' },
  }

  function journal(home: string): string {
    const out: string[] = []
    // Mostly what turns cost, which stays here; one in twenty travels.
    for (let n = 0; n < 6_000; n++)
      out.push(line(n % 20 === 0 ? 'task_created' : 'usage', `t-${n}`))
    const path = join(home, 'events.jsonl')
    writeFileSync(path, out.join(''))
    return path
  }

  it('is read on from where the last start left it, and is the chain a whole read makes', async () => {
    const home = tmp('tade-own-read-')
    const path = journal(home)
    await Feeds.open(home, me)
    appendFileSync(path, line('task_created', 't-new'))
    reads = await countReads()
    const said: string[] = []
    const next = await Feeds.open(home, me, { warn: (text) => said.push(text) })
    expect(reads.bytes).toBeLessThan(96 * 1024)
    reads.stop()
    const whole = new FeedFile(path, false)
    await whole.catchUp()
    expect([next.own.n, next.own.seq, next.own.chain]).toEqual([whole.n, whole.seq, whole.chain])
    for (let at = 1; at <= whole.seq; at += 97)
      expect(await next.own.hAt(at)).toBe(await whole.hAt(at))
    expect(said).toEqual([])
  })

  it('put in place anew, as compaction does, is read whole without a word', async () => {
    const home = tmp('tade-own-read-')
    const path = journal(home)
    await Feeds.open(home, me)
    // Compaction writes the lines it keeps beside the journal and renames them over it.
    const kept = readFileSync(path, 'utf8')
      .split('\n')
      .filter((one, n) => n % 7 !== 3 || !one.includes('"usage"'))
      .join('\n')
    writeFileSync(`${path}.compacting`, kept)
    renameSync(`${path}.compacting`, path)
    const said: string[] = []
    const next = await Feeds.open(home, me, { warn: (text) => said.push(text) })
    const whole = new FeedFile(path, false)
    await whole.catchUp()
    expect([next.own.n, next.own.chain]).toEqual([whole.n, whole.chain])
    expect(said).toEqual([])
    // And kept anew, so the start after it reads on again.
    reads = await countReads()
    await Feeds.open(home, me)
    expect(reads.bytes).toBeLessThan(96 * 1024)
  })
})

describe('the lines a reader keeps, past a restart', () => {
  it('are read back from their places and the copy read on from the last of them, the same lines a whole read finds', async () => {
    const home = tmp('tade-copy-read-')
    const path = copy(home)
    await linesOf(home).all()
    appendFileSync(path, line('task_created', 't-new') + line('usage', 't-new'))
    reads = await countReads()
    const said: string[] = []
    const [next] = await linesOf(home, said).all()
    // 300 lines kept, each read back, and what came after the last: not the 1.7 MB copy.
    expect(reads.bytes).toBeLessThan(160 * 1024)
    reads.stop()
    const [whole] = await new CopyLines(home, (type) => type === 'task_created').all()
    expect(next?.events).toEqual(whole?.events)
    expect(next?.events).toHaveLength(301)
    expect(next?.lastAt).toBe(whole?.lastAt)
    expect(said).toEqual([])
  })

  it('kept for other kinds of lines, or of a copy put in place anew, are not taken up', async () => {
    const home = tmp('tade-copy-read-')
    const path = copy(home)
    await linesOf(home).all()
    const other: string[] = []
    const [read] = await linesOf(home, other, 'task_created task_done').all()
    expect(read?.events).toHaveLength(300)
    expect(other.join('\n')).toMatch(/kept for other lines/)
    renameSync(path, `${path}.aside`)
    writeFileSync(path, readFileSync(`${path}.aside`))
    const anew: string[] = []
    const [again] = await linesOf(home, anew, 'task_created task_done').all()
    expect(again?.events).toHaveLength(300)
    expect(anew.join('\n')).toMatch(/put in place anew/)
  })

  it('that are no longer lines of its kinds where they were kept begin it again from the start', async () => {
    const home = tmp('tade-copy-read-')
    const path = copy(home)
    await linesOf(home).all()
    // The same length: the first kept line's kind changed under it.
    const text = readFileSync(path, 'utf8')
    writeFileSync(path, text.replace('"type":"task_created"', '"type":"task_removed"'))
    const said: string[] = []
    const [read] = await linesOf(home, said).all()
    expect(read?.events).toHaveLength(299)
    expect(said.join('\n')).toMatch(/does not agree/)
  })

  it('could not be kept: said once, and the copy is still read', async () => {
    const home = tmp('tade-copy-read-')
    copy(home)
    // A file where the folder they are kept in would be.
    writeFileSync(copiesReadDir(home), '')
    const said: string[] = []
    const reader = linesOf(home, said)
    expect((await reader.all())[0]?.events).toHaveLength(300)
    expect(said).toHaveLength(1)
    expect(said[0]).toMatch(/could not be kept/)
    expect(existsSync(join(copiesReadDir(home), `${LAPTOP}.shared.lines`))).toBe(false)
  })
})

describe('lines appended to a copy while somebody reads it', () => {
  // `Feeds.give` reads a copy outside the queue an exchange appends to it in,
  // so a relay asking for one while lines are taken into it started a read
  // while they were being written: the read took them, and the append then
  // counted them again — the count and every place after them doubled.
  it('are counted once, where a read is asked for after they are written and before they are counted', async () => {
    const home = tmp('tade-copy-read-')
    const path = copy(home)
    const file = chainOf(home)
    await file.catchUp()
    let h = file.chain
    const lines = [line('task_done', 't-1'), line('task_done', 't-2')].map((text) => {
      const one = text.trimEnd()
      h = chainNext(h, one)
      return { line: one, seq: (JSON.parse(one) as { seq: number }).seq, h }
    })
    const promises = createRequire(import.meta.url)('node:fs/promises') as Record<
      string,
      (...args: unknown[]) => Promise<unknown>
    >
    const real = { appendFile: promises.appendFile, stat: promises.stat }
    let looks = 0
    let racing: Promise<void> | null = null
    promises.stat = (...args) => {
      if (args[0] === path) looks++
      return (real.stat as (...a: unknown[]) => Promise<unknown>)(...args)
    }
    promises.appendFile = async (...args) => {
      await (real.appendFile as (...a: unknown[]) => Promise<unknown>)(...args)
      // A read that began looks at the file first; one that waits its turn has
      // not, and waiting for it here would be waiting for this very append.
      const before = looks
      racing = file.catchUp()
      if (looks > before) await racing
    }
    syncBuiltinESMExports()
    try {
      await file.append(lines)
    } finally {
      Object.assign(promises, real)
      syncBuiltinESMExports()
    }
    expect(racing).not.toBeNull()
    await racing
    const whole = new FeedFile(path, true)
    await whole.catchUp()
    expect([file.n, file.seq, file.chain]).toEqual([whole.n, whole.seq, whole.chain])
    expect(await file.linesAfter(whole.seq - 2, 1 << 20)).toEqual(
      await whole.linesAfter(whole.seq - 2, 1 << 20),
    )
    // And what was kept of it is what a whole read makes, for the next start.
    const next = chainOf(home)
    await next.catchUp()
    expect([next.n, next.chain]).toEqual([whole.n, whole.chain])
  })
})
