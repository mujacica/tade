import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  ConfigSchema,
  carriedMessage,
  currentConversation,
  FIRST_CONVERSATION,
  FRESH_FIRST_ASK,
  type FreshStart,
  type Note,
  readFreshStarts,
} from '@tade/core'
import { ORCHESTRATOR_RUN, Orchestrator } from '@tade/orchestrator'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { FakeAdapter } from '../../workbench/test/workers-harness.ts'
import { Fresh, followFresh, type GoingFresh, goFresh } from '../src/going-fresh.ts'

// The orchestrator going on in a fresh conversation, end to end against a
// scripted harness: the one ending is asked for what carries over, it is
// written down, and the one started after talks in the next conversation and
// is told that summary, every note and the briefing, as a message — or a
// machine behind follows another's, carrying nothing of its own.

const SUMMARY = [
  '## Open questions to the person',
  '- tade/payments: staging or production db?',
  '## Decisions awaiting the person',
  '- merge tade/auth?',
  '## Agents waiting on an answer',
  '- tade/payments, on the db question',
].join('\n')

const note: Note = {
  text: 'ship on fridays',
  scope: null,
  by: 'you',
  at: '2026-12-01T10:00:00.000Z',
}

/** A harness that answers every prompt with `answer`, keeps a record of `bytes`, and has a conversation for each task it was prompted in. */
function harness(record: string, answer: () => string): FakeAdapter {
  const adapter = new FakeAdapter()
  adapter.capabilities.mcp = true
  adapter.capabilities.conversation = { replicate: true }
  const begun = new Set<string>()
  Object.assign(adapter, { hasConversation: async (task: string) => begun.has(task) })
  Object.assign(adapter, {
    conversation: {
      format: {},
      recordFor: async () => record,
      take: async () => {},
      reload: async () => {},
    },
  })
  const prompt = adapter.prompt.bind(adapter)
  adapter.prompt = async (run, message, images, opts) => {
    await prompt(run, message, images, opts)
    begun.add(adapter.starts.at(-1)?.task ?? '')
    setImmediate(() => {
      adapter.emit(ORCHESTRATOR_RUN, { type: 'message', text: answer() })
      adapter.emit(ORCHESTRATOR_RUN, { type: 'idle' })
    })
  }
  return adapter
}

describe('the orchestrator going on in a fresh conversation', () => {
  const running: Orchestrator[] = []
  afterEach(async () => {
    for (const one of running.splice(0)) await one.stop()
  })

  /** A home, a record, and an orchestrator started as `orchestrating.ts` starts it: on what the home says. */
  const world = (answer: () => string = () => SUMMARY) => {
    const home = tmp('tade-going-fresh-')
    const record = join(home, 'record.jsonl')
    writeFileSync(record, 'x'.repeat(300_000))
    const adapter = harness(record, answer)
    const said: FreshStart[] = []
    let current: Orchestrator | null = null
    const startHere = async () => {
      const now = currentConversation(await readFreshStarts(home))
      current = await Orchestrator.start({
        home,
        socket: '/nowhere.sock',
        runDir: home,
        cwd: home,
        config: ConfigSchema.parse({}),
        adapter,
        session: now.session,
        carried: now.start ? carriedMessage(now.start) : null,
        notes: [note],
      })
      running.push(current)
    }
    const going: GoingFresh = {
      home,
      current: () => current,
      restart: async () => {
        await current?.stop()
        await startHere()
      },
      said: (start) => said.push(start),
      handOverMs: 5_000,
    }
    return { home, adapter, said, going, startHere, current: () => current }
  }

  it('writes down what the one ending carried, and starts the next on it, told it as a message', async () => {
    const it = world()
    await it.startHere()
    const done = await goFresh(it.going)
    expect(done).toContain('kept and still readable')
    expect(done).toContain(FIRST_CONVERSATION)
    // The one ending was asked, as Tade, for a heading for each of what may never be dropped.
    const asked = it.adapter.prompted[0]?.message ?? ''
    expect(asked).toContain('This is Tade, not the person')
    expect(asked).toContain('## Agents waiting on an answer')
    // Written down, and said.
    const [start] = await readFreshStarts(it.home)
    expect(start).toMatchObject({
      session: 'tade/orchestrator/2',
      from: FIRST_CONVERSATION,
      why: 'size',
      bytes: 300_000,
      summary: SUMMARY,
    })
    expect(it.said.map((one) => one.session)).toEqual(['tade/orchestrator/2'])
    // The next talks in the next conversation, and its first turn carries the
    // summary, then the notes, above Tade's own one-line ask — never in its
    // instructions.
    expect(it.current()?.session).toBe('tade/orchestrator/2')
    expect(it.adapter.starts.at(-1)?.task).toBe('tade/orchestrator/2')
    expect(it.adapter.starts.at(-1)?.extras?.instructions).not.toContain('staging or production')
    const first = it.adapter.prompted.at(-1)?.message ?? ''
    expect(first.indexOf('staging or production')).toBeGreaterThanOrEqual(0)
    expect(first.indexOf('staging or production')).toBeLessThan(first.indexOf('ship on fridays'))
    expect(first.indexOf('ship on fridays')).toBeLessThan(first.indexOf(FRESH_FIRST_ASK))
  })

  it('goes on as it was where the summary leaves out what may never be dropped', async () => {
    const it = world(() => '## Open questions to the person\nNone')
    await it.startHere()
    const before = it.current()
    await expect(goFresh(it.going)).rejects.toThrow(
      'no heading for "Decisions awaiting the person", "Agents waiting on an answer"',
    )
    expect(await readFreshStarts(it.home)).toEqual([])
    expect(it.said).toEqual([])
    expect(it.current()).toBe(before)
    expect(it.current()?.session).toBe(FIRST_CONVERSATION)
  })

  it('tells a start that never got as far as saying it what was carried, at the next', async () => {
    const it = world()
    await it.startHere()
    // Stopped after it was written down and before the next said anything.
    it.going.restart = async () => {
      await it.current()?.stop()
    }
    await goFresh(it.going)
    await it.startHere()
    await it.current()?.ask('hello')
    expect(it.adapter.prompted.at(-1)?.message).toContain('staging or production')
  })

  it('sends what is typed while the summary is written to the one started after, not the one stopped', async () => {
    const it = world()
    await it.startHere()
    const before = it.current()
    if (!before) throw new Error('not started')
    // Stopped as a harness stops: the process ends, and says so.
    it.going.restart = async () => {
      await before.stop()
      it.adapter.emit(ORCHESTRATOR_RUN, { type: 'exited', code: 0 })
      await it.startHere()
    }
    const freshly = new Fresh(it.going)
    const going = freshly.go()
    // Typed once the one ending has been asked for its summary.
    while (it.adapter.prompted.length === 0) await new Promise((r) => setImmediate(r))
    const answer = freshly.askFor(before, 'are the payments done?', 5_000)
    await going
    expect(await answer).toBe(SUMMARY)
    const after = it.current()
    expect(after?.session).toBe('tade/orchestrator/2')
    expect(after).not.toBe(before)
    // Said after the one ending was asked for what carries over, and after
    // the next was told it — never in between, where only the one stopped
    // would have heard it.
    const said = it.adapter.prompted.map((one) => one.message)
    expect(said.findIndex((one) => one.includes('are the payments done?'))).toBe(said.length - 1)
    expect(said.findIndex((one) => one.includes(FRESH_FIRST_ASK))).toBe(said.length - 2)
  })

  it("carries Tade's own tells and a paired device's words said while the summary is written to the one started after", async () => {
    const it = world()
    await it.startHere()
    const before = it.current()
    if (!before) throw new Error('not started')
    it.going.restart = async () => {
      await before.stop()
      it.adapter.emit(ORCHESTRATOR_RUN, { type: 'exited', code: 0 })
      await it.startHere()
    }
    const unsent: unknown[] = []
    it.going.unsent = (err) => unsent.push(err)
    const freshly = new Fresh(it.going)
    const going = freshly.go()
    while (it.adapter.prompted.length === 0) await new Promise((r) => setImmediate(r))
    const told = freshly.tell(before, 'an agent finished tade/payments')
    // Taken at once, as a phone gives up on a request held open.
    await freshly.askFrom(before, 'is the deploy green?', { how: 'owner', device: 'phone' })
    await going
    await told
    while (!it.adapter.prompted.some((one) => one.message.includes('is the deploy green?'))) {
      await new Promise((r) => setImmediate(r))
    }
    expect(unsent).toEqual([])
    expect(it.current()?.session).toBe('tade/orchestrator/2')
    // Neither reached the one ending: only its summary was asked of it, and
    // the next said what was carried before either.
    const said = it.adapter.prompted.map((one) => one.message)
    const first = said.findIndex((one) => one.includes(FRESH_FIRST_ASK))
    expect(first).toBe(1)
    expect(
      said.findIndex((one) => one.includes('an agent finished tade/payments')),
    ).toBeGreaterThan(first)
    expect(said.findIndex((one) => one.includes('is the deploy green?'))).toBeGreaterThan(first)
  })

  it('sends what is typed while it starts again for a model or account to the one started after', async () => {
    const it = world()
    await it.startHere()
    const before = it.current()
    if (!before) throw new Error('not started')
    // Stopped as a harness stops, then nothing running until the next is up —
    // where the window still holds the one stopped.
    let up: () => void = () => {}
    const upNow = new Promise<void>((resolve) => {
      up = resolve
    })
    it.going.restart = async () => {
      await before.stop()
      it.adapter.emit(ORCHESTRATOR_RUN, { type: 'exited', code: 0 })
      await upNow
      await it.startHere()
    }
    const freshly = new Fresh(it.going)
    const restarting = freshly.restart()
    while (!before.stopped) await new Promise((r) => setImmediate(r))
    const answer = freshly.askFor(before, 'are the payments done?', 5_000)
    up()
    await restarting
    expect(await answer).toBe(SUMMARY)
    const after = it.current()
    expect(after).not.toBe(before)
    expect(it.adapter.prompted.at(-1)?.message).toContain('are the payments done?')
  })

  it('follows another machine that went on first, between turns, carrying nothing of its own', async () => {
    const it = world()
    await it.startHere()
    const laptop = { id: '00000000-0000-4000-8000-000000000009', name: 'laptop' }
    // Already there or further on: nothing to follow.
    expect(await followFresh(it.going, FIRST_CONVERSATION, laptop)).toBe(false)
    expect(await followFresh(it.going, 'tade/orchestrator/3', laptop)).toBe(true)
    const [start] = await readFreshStarts(it.home)
    expect(start).toMatchObject({
      session: 'tade/orchestrator/3',
      from: FIRST_CONVERSATION,
      why: 'followed',
      machine: 'laptop',
    })
    expect(start?.summary).toBeUndefined()
    expect(it.current()?.session).toBe('tade/orchestrator/3')
    // Nothing was asked of the one it left: the summary is the other machine's.
    expect(it.adapter.prompted).toEqual([])
  })
})
