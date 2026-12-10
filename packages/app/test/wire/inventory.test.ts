import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ConfigSchema, type EventFilter, type InventoryItem, type TadeEvent } from '@tade/core'
import { Memory } from '@tade/workbench/memory'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { type AppState, initialState } from '../../src/model.ts'
import type { Wiring } from '../../src/wire/context.ts'
import { Inventories } from '../../src/wire/inventory.ts'

// What this machine has, as the window holds it (`inventory.ts`): looked at,
// written to the journal an item at a time as set or missing and never again
// for the same, a sign-in running out on another machine written and said
// once, what a machine that links here told it kept in this home, and the
// orchestrator's move refused until the person's own words ask for it.

const NOW = Date.parse('2026-11-22T12:00:00.000Z')
const _DAY = 86_400_000
/** This machine's id, and two others' (`machine.json`). */
const HERE_ID = '00000000-0000-4000-8000-000000000001'
const _IPAX_ID = '00000000-0000-4000-8000-000000000002'

/** The window as the subject reaches it: a home, a journal, a clock, and what it says. */
function wired(said: string[] = []) {
  const home = tmp('tade-inventory-home-')
  mkdirSync(home, { recursive: true })
  writeFileSync(join(home, 'config.yaml'), '')
  const journal: TadeEvent[] = []
  let state: AppState = initialState()
  const wire = {
    now: () => NOW,
    draw: () => {},
    put: (next: AppState) => {
      state = next
    },
    get state() {
      return state
    },
    live: null,
    opts: {
      home,
      config: ConfigSchema.parse({}),
      extensions: undefined,
      client: {
        machine: { id: HERE_ID, epoch: { id: 'epoch-1', at: new Date(NOW).toISOString() } },
        // The home's notes, which the phone's Machines page lists what waits on a press from.
        memory: Memory.open(home),
        accounts: async () => [],
        events: async (filter: EventFilter) => [
          ...journal.filter(
            (one) => filter.types === undefined || filter.types.includes(one.type as never),
          ),
          ...(filter.types?.includes('said' as never)
            ? said.map((text, seq) => line(seq, 'said', { text }))
            : []),
        ],
        log: {
          append: async (input: { type: string; detail: Record<string, unknown> }) => {
            journal.push(line(journal.length, input.type, input.detail))
          },
        },
      },
    },
  } as unknown as Wiring
  return { wire, journal, home, notices: () => state.transcript }
}

function line(seq: number, type: string, detail: Record<string, unknown>): TadeEvent {
  return {
    seq,
    ts: new Date(NOW).toISOString(),
    type,
    urgency: 'routine',
    task: null,
    lane: null,
    run: null,
    detail,
  } as TadeEvent
}

function _item(fields: Partial<InventoryItem> & Pick<InventoryItem, 'id'>): InventoryItem {
  return {
    kind: 'sign-in',
    label: fields.id,
    state: 'set',
    digest: null,
    until: null,
    where: [],
    said: null,
    variables: [],
    service: null,
    ...fields,
  }
}

describe('what this machine has, as the window holds it', () => {
  it('looks, writes each item set or missing once, and writes nothing again for a look that found the same', async () => {
    const { wire, journal } = wired()
    const inventories = new Inventories(wire, { news: () => {} })
    const first = await inventories.look()
    expect(first?.items.length).toBeGreaterThan(0)
    const lines = journal.filter((one) => one.type === 'inventory_changed')
    expect(lines.length).toBeGreaterThan(0)
    for (const one of lines) expect(Object.keys(one.detail).sort()).toEqual(['item', 'now'])
    await inventories.look()
    expect(journal.filter((one) => one.type === 'inventory_changed')).toHaveLength(lines.length)
    expect(inventories.latest()?.id).toBe(HERE_ID)
  })

  it('refuses the orchestrator a move until the person’s own words ask for one, and says what it would do first', async () => {
    const { wire } = wired(['how are the agents doing'])
    const tools = new Inventories(wire, { news: () => {} }).tools()
    const plan = JSON.parse(await tools.move({ said: '', move: false })) as { diff: string[] }
    expect(Array.isArray(plan.diff)).toBe(true)
    await expect(tools.move({ said: '', move: true })).rejects.toThrow('pass what they said')
    await expect(tools.move({ said: 'move my keys', move: true })).rejects.toThrow(
      'Nothing they have said asks for their keys to be moved',
    )
    const read = JSON.parse(await tools.read()) as { machines: { machine: string }[] }
    expect(read.machines).toHaveLength(1)
  })
})
