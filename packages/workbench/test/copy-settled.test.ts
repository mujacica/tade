import { appendFileSync, mkdirSync, statSync, truncateSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { type FleetEvent, feedDir, settledLine, settledTasks } from '@tade/core'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { countReads, type Reads } from '../../../test/fixtures/reads.ts'
import { CopyLines } from '../src/copy-lines.ts'
import { copiesReadDir } from '../src/copy-read.ts'

// The lines of tasks removed on another machine, settled past a restart: the
// live laptop's copy kept 35.4 MB of lines, 34.4 MB of them of 15,523 tasks
// removed, and every start read them back. A start here is a new reader on
// the same home, as a restart is.

const LAPTOP = '11111111-2222-4333-8444-555555555555'
const KINDS = new Set(['task_created', 'task_done', 'task_removed', 'state_change'])

let seq = 0
const line = (type: string, task: string | null, detail: Record<string, unknown> = {}) =>
  `${JSON.stringify({
    seq: ++seq,
    ts: new Date(Date.parse('2026-12-04T10:00:00Z') + seq * 1000).toISOString(),
    type,
    urgency: 'routine',
    task,
    lane: null,
    run: null,
    detail,
  })}\n`

/** What a task was asked, as different from the next as what people say is. */
function words(n: number): string {
  return Array.from({ length: 24 }, (_, i) => ((n * 7919 + i * 104729) % 65521).toString(36)).join(
    ' ',
  )
}

/** A task's life: asked at length, parked and let go, finished, and removed where it is not alive. */
function life(n: number, alive: boolean): string[] {
  const task = `app/t-${n}`
  return [
    line('task_created', task, { intent_spoken: words(n), after: [] }),
    line('usage', task, { pad: 'u'.repeat(300) }),
    line('state_change', task, { state: 'parked', by: 'you' }),
    line('state_change', task, { state: 'resumed', by: 'you' }),
    line('task_done', task, { summary: 'did the thing' }),
    ...(alive ? [] : [line('task_removed', task, { worktree: `/w/${n}` })]),
  ]
}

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
  for (let n = 0; n < 600; n++) out.push(...life(n, n % 50 === 7))
  const path = join(dir, 'events.jsonl')
  writeFileSync(path, out.join(''))
  return path
}

function reader(home: string, said: string[] = [], settles = true): CopyLines {
  return new CopyLines(home, (type) => KINDS.has(type), {
    name: 'shared',
    of: [...KINDS].sort().join(' '),
    warn: (text) => said.push(text),
    settles,
  })
}

async function linesOf(one: CopyLines): Promise<FleetEvent[]> {
  const [held] = await one.all()
  return [...(held?.events ?? [])]
}

/** What a start keeps of every line read: the lines of tasks removed, settled. */
function settledOf(all: readonly FleetEvent[]): FleetEvent[] {
  const gone = settledTasks(all)
  return all.flatMap((one) => {
    const kept = one.task !== null && gone.has(one.task) ? settledLine(one) : one
    return kept === null ? [] : [kept]
  })
}

const kept = (home: string, what: string) =>
  statSync(join(copiesReadDir(home), `${LAPTOP}.shared.${what}`)).size

let reads: Reads | null = null
afterEach(() => {
  reads?.stop()
  reads = null
})

describe('the lines of tasks removed on another machine, past a restart', () => {
  it('are settled, so a start reads a fraction of what was kept, and nothing of a task still there is lost', async () => {
    const home = tmp('tade-copy-settled-')
    const path = copy(home)
    const all = await linesOf(reader(home))
    reads = await countReads()
    const said: string[] = []
    const next = await linesOf(reader(home, said))
    const read = reads.bytes
    reads.stop()
    expect(next).toEqual(settledOf(all))
    expect(said).toEqual([])
    // Kept as they are, 600 tasks' lines were what a start read back: here, a
    // dozen tasks' and what the rest settled to.
    const plain = tmp('tade-copy-settled-')
    copy(plain)
    await linesOf(reader(plain, [], false))
    expect(kept(home, 'kept.gz') + kept(home, 'settled.gz')).toBeLessThan(
      kept(plain, 'kept.gz') / 3,
    )
    expect(read).toBeLessThan(kept(plain, 'kept.gz') / 2)
    // Every line read once, none twice, whatever was read next.
    appendFileSync(path, [...life(900, true), ...life(901, false)].join(''))
    const later = await linesOf(reader(home))
    expect(new Set(later.map((one) => one.seq)).size).toBe(later.length)
    expect(later.at(-1)?.task).toBe('app/t-901')
  })

  it('reads on from past the last line settled where the copy ends in lines of tasks removed', async () => {
    const home = tmp('tade-copy-settled-')
    const path = copy(home)
    appendFileSync(path, [...life(700, false), line('usage', 'app/t-700')].join(''))
    const all = await linesOf(reader(home))
    const next = await linesOf(reader(home))
    expect(next).toEqual(settledOf(all))
    // A task removed and made again since is the task there now: what was
    // settled of it before stays settled, and every line after is kept.
    appendFileSync(path, line('task_created', 'app/t-1', { after: [] }))
    const again = await linesOf(reader(home))
    expect(again.slice(0, -1)).toEqual(next)
    expect(again.at(-1)).toMatchObject({ type: 'task_created', task: 'app/t-1' })
    expect(again.filter((one) => one.task === 'app/t-1').map((one) => one.type)).toEqual([
      'task_created',
      'task_done',
      'task_removed',
      'task_created',
    ])
  })

  it('is read whole where what was settled is not all there, and that is said', async () => {
    const home = tmp('tade-copy-settled-')
    copy(home)
    const all = await linesOf(reader(home))
    const settled = join(copiesReadDir(home), `${LAPTOP}.shared.settled.gz`)
    truncateSync(settled, Math.floor(statSync(settled).size / 2))
    const said: string[] = []
    expect(await linesOf(reader(home, said))).toEqual(all)
    expect(said).toEqual([
      expect.stringMatching(
        /^the copy of laptop's journal is read whole: what was settled of its lines is not all there: ./,
      ),
    ])
    // And kept anew, so the start after it takes it up again.
    const after: string[] = []
    expect(await linesOf(reader(home, after))).toEqual(settledOf(all))
    expect(after).toEqual([])
  })
})
