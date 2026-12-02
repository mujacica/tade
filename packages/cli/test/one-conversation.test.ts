import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { ConversationPlace } from '@tade/app/wire/conversation'
import { type ConversationFormat, conversationCopyPath, derivedHex } from '@tade/harnesses-core'
import type { Orchestrator } from '@tade/orchestrator'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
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
    expect(it.gates).toEqual([one])
    // Nothing is taken in until a turn starts.
    expect(readFileSync(it.record, 'utf8')).toBe(first)

    await one?.before(true)
    expect(readFileSync(it.record, 'utf8')).toBe(first + theirs)
    expect(it.reloads()).toBe(1)
    await one?.after()
    expect(it.warned).toEqual([])
  })
})
