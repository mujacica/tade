import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Live } from '@tade/app/live'
import { initialState } from '@tade/app/model'
import type { Wiring } from '@tade/app/wire/context'
import { Decisions } from '@tade/app/wire/decisions'
import { AGAIN_MS, Undecided } from '@tade/app/wire/undecided'
import type { EventType } from '@tade/core'
import { ToolHost } from '@tade/orchestrator'
import { Workbench } from '@tade/workbench'
import { afterEach, describe, expect, it } from 'vitest'
import { mkrepo, tmp } from '../../../test/fixtures/mkrepo.ts'

// The Inbox, what the orchestrator is told again after a compaction, and `tade_documents`
// say the same of every document. On 1 Jan 2027 they did not: the first two listed five
// decided in December, from the window's lines with each finish a gate held taken out, and
// the third, from the journal as it is, said every one had been decided about.

const closing: (() => Promise<unknown>)[] = []
async function closeAll() {
  for (const close of closing.splice(0).reverse()) await close()
}
afterEach(closeAll)

const path = (task: string) => `/h/documents/${task}.md`
const key = (task: string) => `doc:app/${task}:${path(task)}`
const handed = { keys: [key('decided'), key('reopened'), key('open')], said: 'settle these' }
const finish = (task: string) => ({ by: 'agent', summary: `wrote ${task}`, produces: path(task) })
const gone = (task: string) => ({ produces: path(task), written: true, kept: true })
const keep = (task: string) => ({ path: path(task), by: 'person', decided: 'keep as it is' })

const DECEMBER: [string, EventType, string | null, Record<string, unknown>][] = [
  ['20T20:00:00', 'task_done', 'decided', finish('decided')],
  ['20T20:10:00', 'task_done', 'reopened', finish('reopened')],
  ['20T20:20:00', 'task_done', 'open', finish('open')],
  ['20T21:02:00', 'document_triaged', 'decided', keep('decided')],
  ['20T21:27:00', 'document_triaged', 'reopened', keep('reopened')],
  ['20T23:00:00', 'run_started', 'reopened', {}],
  ['21T10:34:00', 'task_removed', 'decided', gone('decided')],
  ['21T10:35:00', 'task_removed', 'reopened', gone('reopened')],
  ['21T10:36:00', 'task_removed', 'open', gone('open')],
  // Handed over today, off the Inbox that had brought them back: a hand lapses in half an hour.
  ['', 'inbox_handed', null, handed],
]

/** What each of the three says, out of one window opened on this home. */
async function window(home: string) {
  const client = await Workbench.open({ home })
  closing.push(() => client.close())
  const live = await Live.start({
    client,
    config: client.config,
    home,
    tadeHome: home,
    pollMs: 600_000,
    gated: () => 'done-gate',
  })
  closing.push(() => live.stop())
  let now = Date.now()
  const wire = {
    opts: { home, client, config: client.config },
    state: initialState(),
    put: () => {},
    draw: () => {},
    live,
    now: () => now,
    openedAt: 0,
  } as unknown as Wiring
  const decisions = new Decisions(wire, {
    rows: () => [],
    acting: () => ({}) as never,
    revOf: () => null,
    decideProposal: async () => '',
    note: () => {},
    tell: async () => {},
    say: () => {},
    steer: async () => {},
  })
  const told: string[] = []
  const undecided = new Undecided(wire, {
    waiting: () => decisions.forOrchestrator(),
    orchestrator: () => ({
      started: true,
      tell: async (text) => {
        const words = typeof text === 'string' ? text : text()
        if (words !== null) told.push(words)
      },
      note: (text) => void told.push(text),
    }),
    busy: () => false,
  })
  const host = await ToolHost.listen({
    tade: client,
    path: join(tmp('tade-agree-'), 'tools.sock'),
    documents: () => decisions.documents(),
  })
  closing.push(() => host.close())
  const ask = (method: string, p: Record<string, unknown> = {}) =>
    host.act(method, p, { how: 'local' })
  const named = (text: string) =>
    ['decided', 'reopened', 'open'].filter((one) => text.includes(`app/${one}`))
  return {
    ask,
    says: async () => {
      // The tool first: it waits for the lists the other two are then read from.
      const tool = String(await ask('documents/list'))
      told.length = 0
      undecided.compacted()
      const compacted = named(told.join('\n'))
      told.length = 0
      undecided.beat(now)
      now += AGAIN_MS
      undecided.beat(now)
      now -= AGAIN_MS
      return {
        tool: named(tool),
        inbox: named(
          decisions
            .waiting()
            .map((one) => one.key)
            .join('\n'),
        ),
        compacted,
        again: named(told.join('\n')),
      }
    },
  }
}

describe('the documents nobody has decided about', () => {
  it('are the same in the Inbox, what is told again and tade_documents, at every start', async () => {
    const home = tmp('tade-documents-agree-')
    writeFileSync(
      join(home, 'config.yaml'),
      JSON.stringify({ projects: { app: { root: mkrepo().root } } }),
    )
    writeFileSync(
      join(home, 'events.jsonl'),
      DECEMBER.map(
        ([ts, type, task, detail], at) =>
          `${JSON.stringify({
            seq: at + 1,
            ts: ts ? `2026-12-${ts}.000Z` : new Date().toISOString(),
            type,
            urgency: 'notable',
            task: task && `app/${task}`,
            lane: null,
            run: null,
            detail,
          })}\n`,
      ).join(''),
    )
    const only = { tool: ['open'], inbox: ['open'], compacted: ['open'], again: ['open'] }
    expect(await (await window(home)).says()).toEqual(only)
    await closeAll()

    const again = await window(home)
    expect(await again.says()).toEqual(only)

    // Decided through the tool, it leaves all three at once.
    await again.ask('documents/triage', {
      task: 'app/open',
      path: path('open'),
      decided: 'nothing follows',
    })
    const none = { tool: [], inbox: [], compacted: [], again: [] }
    await expect.poll(() => again.says()).toEqual(none)
  }, 60_000)
})
