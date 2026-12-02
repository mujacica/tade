import { appendFileSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { join } from 'node:path'
import { objectIn, textOf, workIn } from '@tade/harnesses-core'
import { WorkKept, type WorkPageOut, type WorkPieceOut } from '@tade/web'
import type { WorkSource } from '@tade/workbench'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { runWorkJob } from '../../src/wire/work.ts'
import type { WorkDoor } from '../../src/wire/work-door.ts'
import { COOKIE, closeAll, machine, paired } from './away-harness.ts'

// An agent's own words and work, read from away: a real listener, a real device
// list and the window's own halves, over a record that grows. What the thread
// does runs here (`work-door.test.ts` is the thread).

afterEach(closeAll)

const say = (text: string) => `${JSON.stringify({ text })}\n`

function recordOf(...lines: string[]) {
  const file = join(tmp('tade-away-work-'), 'record.jsonl')
  writeFileSync(file, lines.join(''))
  const kept = new WorkKept()
  const work: WorkDoor = {
    ask: (job, signal) =>
      runWorkJob(
        job,
        {
          adapter: () => ({
            work: (_task, _cwd, ask) =>
              workIn(file, ask, {
                read: (line) => {
                  const text = textOf(objectIn(line)?.text)
                  return text === null
                    ? null
                    : [{ kind: 'reply', at: 0, message: null, text, part: null }]
                },
              }),
            workThreads: async () => [],
          }),
          wait: (ms) => new Promise((done) => setTimeout(done, Math.min(ms, 20))),
          now: () => Date.now(),
          text: null,
          kept,
        },
        () => signal.aborted,
      ),
  }
  return { file, work }
}

const source = (task: string): WorkSource => ({
  harness: 'pi',
  task,
  cwd: '/work/shop',
  options: { runDir: 'r', socketDir: 's', approvals: 'bypass' },
  everyMs: 250,
  can: {} as WorkSource['can'],
})

/** Asked as a page asks; what has come so far is read as it comes. */
function ask(port: number, path: string, cookie: string | null = COOKIE) {
  const got = { text: '' }
  let end = () => {}
  const done = new Promise<number>((settle, failed) => {
    const headers = {
      host: `127.0.0.1:${port}`,
      'sec-fetch-site': 'same-origin',
      ...(cookie === null ? {} : { cookie }),
    }
    const req = request({ host: '127.0.0.1', port, path, headers }, (res) => {
      res.on('data', (chunk: Buffer) => {
        got.text += chunk.toString('utf8')
      })
      res.on('close', () => settle(res.statusCode ?? 0))
    })
    req.on('error', failed)
    end = () => void req.destroy()
    req.end()
  })
  return { got, done, end: () => end() }
}

async function json(port: number, path: string) {
  const asked = ask(port, path)
  expect(await asked.done).toBe(200)
  return JSON.parse(asked.got.text) as unknown
}

async function until(is: () => boolean): Promise<void> {
  const late = Date.now() + 10_000
  while (!is()) {
    if (Date.now() > late) throw new Error(`never: ${is}`)
    await new Promise((done) => setTimeout(done, 10))
  }
}

async function opened(over: Parameters<typeof machine>[0] = {}) {
  const one = await machine({ agentWork: async (task) => source(task), ...over })
  await paired(one.home, one.port)
  await one.away.open()
  return { ...one, at: `/api/agent/${one.task}/work` }
}

describe('an agent’s own words and work, from away', () => {
  it('is a page, then everything after it as it is written, with nothing lost or doubled', async () => {
    const { file, work } = recordOf(say('a'), say('b in /work/shop/src/a.ts'))
    const one = await opened({ work })
    const page = (await json(one.port, one.at)) as WorkPageOut
    expect(page.events.map((event) => event.kind)).toEqual(['reply', 'reply'])
    expect(page).toMatchObject({ harness: 'pi', why: null, earlier: null })

    const from = `${one.at}/stream?record=${page.record}&after=${page.next}`
    const first = ask(one.port, from)
    appendFileSync(file, say('c'))
    await until(() => first.got.text.includes('"words":"c"'))
    first.end()
    await first.done.catch(() => 0)
    // Written while nobody looked, and carried on from the last id that arrived.
    appendFileSync(file, say('d'))
    const id = /id: (\S+):(\d+)\n(?![\s\S]*id: )/.exec(first.got.text)
    const again = ask(one.port, `${one.at}/stream?record=${id?.[1]}&after=${id?.[2]}`)
    await until(() => again.got.text.includes('"words":"d"'))
    expect(again.got.text).not.toContain('"words":"c"')
    expect(first.got.text).not.toContain('"words":"b')
    again.end()
    await again.done.catch(() => 0)
  })

  it('hands over the rest of a long text', async () => {
    const long = 'a line of words\n'.repeat(5_000)
    const { work } = recordOf(say(long))
    const one = await opened({ work })
    const page = (await json(one.port, one.at)) as WorkPageOut
    const n = page.events[0]?.n
    const path = `${one.at}/at/${n}?record=${page.record}&text=0&from=0`
    const piece = (await json(one.port, path)) as WorkPieceOut
    expect(long.startsWith(piece.words)).toBe(true)
    expect(piece.words.length + piece.more).toBe(long.length)
  })

  it('says why there is none, and is nobody’s who is not paired', async () => {
    const off = await opened()
    expect(await json(off.port, off.at)).toMatchObject({ why: 'off', events: [] })
    const { work } = recordOf(say('a'))
    const none = await opened({ work, agentWork: async () => null })
    expect(await json(none.port, none.at)).toMatchObject({ why: 'none', events: [] })
    expect(await ask(none.port, none.at, null).done).toBe(401)
  })
})
