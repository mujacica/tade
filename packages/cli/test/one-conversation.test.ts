import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { ConversationPlace } from '@tade/app/wire/conversation'
import { ConfigSchema } from '@tade/core'
import { type ConversationFormat, conversationCopyPath, derivedHex } from '@tade/harnesses-core'
import { Orchestrator } from '@tade/orchestrator'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { FakeAdapter } from '../../workbench/test/workers-harness.ts'
import { shareConversation } from '../src/one-conversation.ts'

// The orchestrator's conversation made one on every machine as it starts: over
// a record and another machine's copy that are really on disk. The exchange and
// the gate are `@tade/harnesses-core`'s, tested there.

const TOY: ConversationFormat = {
  read(line) {
    const entry = JSON.parse(line) as Record<string, string | null>
    return {
      kind: 'entry',
      id: String(entry.id),
      parent: entry.parent ?? null,
      at: String(entry.at),
      message: true,
      opens: entry.role === 'user',
      side: false,
      text: line,
    }
  },
  localised: (text) => text,
  copied: (text, to) => JSON.stringify({ ...JSON.parse(text), id: to.id, parent: to.parent }),
  marker: ({ id, parent, text, at }) => JSON.stringify({ role: 'user', id, parent, at, text }),
  pointer: () => null,
  header: () => null,
  idFor: (seed) => derivedHex(seed).slice(0, 12),
}

const HERE = '00000000-0000-4000-8000-000000000001'
const LAPTOP = '00000000-0000-4000-8000-000000000002'

const said = (id: string, parent: string | null, text: string) =>
  `${JSON.stringify({ role: 'user', id, parent, at: `2026-12-01T10:00:0${id.length}.000Z`, text })}\n`

function here(replicates: boolean) {
  const home = tmp('tade-one-conversation-')
  const record = join(home, 'record.jsonl')
  const used: unknown[] = []
  const gates: unknown[] = []
  const warned: string[] = []
  let reloads = 0
  const place: ConversationPlace = {
    home,
    me: () => ({ id: HERE, name: 'hub' }),
    hub: () => null,
    say: () => {},
    warn: (text) => warned.push(text),
    took: () => {},
    clock: (at) => new Date(at).toISOString(),
    now: () => Date.parse('2026-12-01T12:00:00.000Z'),
    use: (one) => used.push(one),
  }
  const started = {
    harness: 'toy',
    replica: replicates
      ? {
          format: TOY,
          recordFor: async () => record,
          take: async (_task: string, _cwd: string, lines: readonly string[]) =>
            writeFileSync(record, lines.map((line) => `${line}\n`).join(''), { flag: 'a' }),
        }
      : null,
    useTurns: (gate: unknown) => gates.push(gate),
    reload: async () => {
      reloads++
    },
  } as unknown as Orchestrator
  return { home, record, place, started, used, gates, warned, reloads: () => reloads }
}

describe('the orchestrator’s conversation as it starts', () => {
  it('is this machine’s alone where its harness cannot share one', async () => {
    const it = here(false)
    expect(await shareConversation(it.started, it.place, it.home)).toBeNull()
    expect(it.used).toEqual([null])
    expect(it.gates).toEqual([])
  })

  it('has what another machine’s kept copy holds before its first turn', async () => {
    const it = here(true)
    const first = said('a', null, 'What about the pears?')
    const theirs = said('bb', 'a', 'And the plums, from the laptop?')
    writeFileSync(it.record, first)
    const copy = conversationCopyPath(it.home, LAPTOP)
    mkdirSync(dirname(copy), { recursive: true })
    writeFileSync(copy, first + theirs)
    writeFileSync(join(it.home, 'machines', LAPTOP, 'conversation.name'), 'laptop\n')

    const one = await shareConversation(it.started, it.place, it.home)
    // The gate around its turns is the one the window was given.
    expect(it.used).toEqual([one])
    expect(it.gates).toHaveLength(2)
    expect(it.gates.at(-1)).toBe(one)
    // Nothing is taken in until a turn starts.
    expect(readFileSync(it.record, 'utf8')).toBe(first)

    await one?.before(true)
    expect(readFileSync(it.record, 'utf8')).toBe(first + theirs)
    expect(it.reloads()).toBe(1)
    await one?.after()
    expect(it.warned).toEqual([])
  })
})

// A real orchestrator, its words going out while the records are still read:
// the moment after it is attached and before anything else has been awaited.
describe('what is said while the conversation is still being read', () => {
  const running: Orchestrator[] = []
  afterEach(async () => {
    for (const one of running.splice(0)) await one.stop()
  })

  const WAITING =
    'Waiting: this machine is still reading the conversation after its start, and this goes once it is read.'

  async function reading(opts: { waitedAtMost?: number; hub?: ConversationPlace['hub'] } = {}) {
    const world = here(true)
    const said: string[] = []
    const place: ConversationPlace = {
      ...world.place,
      say: (text) => said.push(text),
      ...(opts.hub ? { hub: opts.hub } : {}),
    }
    const adapter = new FakeAdapter()
    adapter.capabilities.mcp = true
    adapter.capabilities.conversation = { replicate: true }
    adapter.hasConversation = async () => true
    let open: () => void = () => {}
    let fail: (why: Error) => void = () => {}
    const record = new Promise<string>((done, failed) => {
      open = () => done(world.record)
      fail = failed
    })
    const replica = world.started.replica
    Object.assign(adapter, {
      conversation: { ...replica, recordFor: () => record, reload: async () => {} },
    })
    const runDir = tmp('tade-reading-run-')
    const orchestrator = await Orchestrator.start({
      home: world.home,
      socket: '/nowhere.sock',
      runDir,
      cwd: runDir,
      config: ConfigSchema.parse({}),
      adapter,
    })
    running.push(orchestrator)
    const sharing = shareConversation(orchestrator, place, world.home, opts.waitedAtMost)
    sharing.catch(() => {})
    return { ...world, said, adapter, orchestrator, sharing, open, fail }
  }

  it('is held, says why, and is sent once the records are read and the other machine was asked', async () => {
    const asked: number[] = []
    let sent: () => number = () => 0
    const it = await reading({
      hub: () => ({
        name: 'vps',
        up: true,
        downSince: null,
        send: async () => {
          asked.push(sent())
          throw new Error('vps said no')
        },
      }),
    })
    sent = () => it.adapter.prompted.length
    const words = it.orchestrator.ask('and the plums?')
    await vi.waitFor(() => expect(it.said).toEqual([WAITING]))
    await it.orchestrator.askFrom('from the phone', { how: 'owner', device: 'phone', theirs: true })
    expect(it.adapter.prompted).toEqual([])
    expect(asked).toEqual([])
    it.open()
    await it.sharing
    await words
    // Asked with nothing sent yet, and the words are there once, whole.
    expect(asked[0]).toBe(0)
    expect(it.adapter.prompted.map((one) => one.message)).toEqual([
      expect.stringContaining('and the plums?'),
    ])
    expect(it.said.filter((line) => line === WAITING)).toHaveLength(1)
  })

  it('answers alone once the records are read where the link is down', async () => {
    const it = await reading({
      hub: () => ({
        name: 'vps',
        up: false,
        downSince: 0,
        send: async () => {
          throw new Error('asked over a link that is down')
        },
      }),
    })
    const words = it.orchestrator.ask('and the plums?')
    await vi.waitFor(() => expect(it.said).toEqual([WAITING]))
    it.open()
    await words
    expect(it.adapter.prompted).toHaveLength(1)
    expect(it.said.at(-1)).toContain('vps not linked since')
  })

  it('is sent, and is this machine’s alone, where the records could not be read', async () => {
    const it = await reading()
    const words = it.orchestrator.ask('and the plums?')
    await vi.waitFor(() => expect(it.said).toEqual([WAITING]))
    it.fail(new Error('the disk is gone'))
    await expect(it.sharing).rejects.toThrow('the disk is gone')
    await words
    expect(it.adapter.prompted).toHaveLength(1)
  })

  it('is sent alone past the time a turn waits for the records, and says so', async () => {
    const it = await reading({ waitedAtMost: 20 })
    await it.orchestrator.ask('and the plums?')
    expect(it.adapter.prompted).toHaveLength(1)
    expect(it.said[0]).toBe(WAITING)
    expect(it.said[1]).toContain('this turn runs here, apart from the other machines')
    it.open()
    await it.sharing
  })
})
