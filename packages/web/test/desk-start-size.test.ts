import { afterEach, describe, expect, it, vi } from 'vitest'
import { StillDocument, StillEvent } from '../scripts/still-dom.ts'
import { press } from '../src/assets/next/acts.js'
import { everyRow } from '../src/assets/next/folds.js'
import { pressThere } from '../src/assets/next/rail-there.js'
import { applySnapshot, emptyStore } from '../src/assets/store.js'
import { placeRows } from '../src/place-rows.ts'
import { PlaceRowSchema } from '../src/protocol.ts'
import { projector } from '../src/reading.ts'
import { deskInput } from './desk-world.ts'
import { NOW, reach } from './fixtures.ts'

const choices = [
  { id: 'small', label: 'Small', note: 'Flash', current: false, off: null },
  { id: 'medium', label: 'Medium', note: 'Sol', current: true, off: null },
  { id: 'large', label: 'Large', note: 'Opus', current: false, off: null },
]

afterEach(() => vi.unstubAllGlobals())

function desk() {
  const doc = new StillDocument()
  const make = doc.createElement.bind(doc)
  doc.createElement = (tag) => {
    const node = make(tag)
    if (tag === 'dialog') {
      const close = node.close.bind(node)
      node.close = () => {
        close()
        node.dispatchEvent(new StillEvent('close'))
      }
    }
    return node
  }
  vi.stubGlobal('document', doc)
  const store = emptyStore()
  applySnapshot(store, projector(deskInput({ reach: reach() }), NOW).snapshot())
  const row = everyRow(store)[0]
  if (!row?.task) throw new Error('the fixture must have a task')
  return { doc, row }
}

describe('starting linked work from Away', () => {
  it.each([
    { queued: false, sized: true },
    { queued: true, sized: true },
    { queued: false, sized: false },
    { queued: true, sized: false },
  ])('presses Start (queued=$queued, sizes=$sized)', async ({ queued, sized }) => {
    const { doc } = desk()
    const [row] = placeRows([
      {
        id: 'server',
        name: 'Server',
        kind: 'server',
        state: 'live',
        asOf: null,
        said: null,
        inbox: null,
        rev: 42,
        verbs: ['start', 'queue'],
        projects: [
          {
            name: 'shop',
            title: null,
            rev: null,
            can: [],
            cannot: [],
            agents: [
              {
                task: 'shop/next',
                title: null,
                mark: 'parked',
                reason: '',
                movedAt: null,
                rev: 'r1',
                queued,
                parked: queued,
                can: ['start', 'queue'],
                cannot: [],
                ...(sized
                  ? {
                      startSizes: {
                        current: 'large',
                        choices: [
                          { size: 'small', model: 'server Flash' },
                          { size: 'medium', model: 'server Sol' },
                          { size: 'large', model: 'server Opus' },
                        ],
                      },
                    }
                  : {}),
              },
            ],
          },
        ],
      },
    ])
    const { kind, ...rest } = PlaceRowSchema.parse(row)
    if (kind !== 'server') throw new Error('the fixture must be a linked server')
    const place = { ...rest, kind }
    const ask = vi.fn(async () => ({ status: 200, body: { said: 'Started', did: true } }))
    const sent = pressThere({ ask, sentence: () => '' }, place, 'shop/next', 'start')
    if (sized) {
      await vi.waitFor(() =>
        expect(doc.activeElement?.textContent).toContain('Large · server Opus'),
      )
      expect(ask).not.toHaveBeenCalled()
      const small = [...doc.body.querySelectorAll('button')].find((node) =>
        node.textContent.includes('Small · server Flash'),
      )
      expect(small).toBeDefined()
      small?.dispatchEvent(new StillEvent('click'))
    }
    await expect(sent).resolves.toBe('Started')
    expect(ask.mock.calls).toEqual([
      [
        'POST',
        queued ? '/api/act/queue' : '/api/act/start',
        {
          place: 'server',
          task: 'shop/next',
          was: 'r1',
          key: expect.any(String),
          rev: 42,
          ...(queued ? { change: 'start' } : {}),
          ...(sized ? { size: 'small' } : {}),
        },
      ],
    ])
  })
})

describe('starting an agent from the Desk', () => {
  for (const verb of ['start', 'queue'] as const) {
    it(`does not send ${verb} before the person picks a model size`, async () => {
      const { doc, row } = desk()
      const ask = vi.fn(async (method: string, _path: string, _body?: unknown) =>
        method === 'GET'
          ? {
              status: 200,
              body: {
                items: [{ id: verb === 'start' ? 'start' : 'queue-start', startSizes: choices }],
              },
            }
          : { status: 200, body: { said: 'Started', did: true } },
      )
      const answer = press(
        { ask, revOf: () => 1, sentence: () => '' },
        { ...row, task: { ...row.task, lane: 'none' } },
        verb,
        verb === 'queue' ? { change: 'start' } : {},
        'start-size-1',
      )
      await vi.waitFor(() => expect(doc.activeElement?.textContent).toContain('Medium · Sol'))
      expect(ask.mock.calls.map(([method]) => method)).toEqual(['GET'])
      const large = [...doc.body.querySelectorAll('button')].find((node) =>
        node.textContent.includes('Large · Opus'),
      )
      expect(large).toBeDefined()
      large?.dispatchEvent(new StillEvent('click'))
      await expect(answer).resolves.toMatchObject({ ok: true })
      expect(ask.mock.calls.at(-1)).toEqual([
        'POST',
        `/api/act/${verb}`,
        expect.objectContaining({ size: 'large' }),
      ])
    })
  }

  it('cancels without sending an act', async () => {
    const { doc, row } = desk()
    const ask = vi.fn(async () => ({
      status: 200,
      body: { items: [{ id: 'start', startSizes: choices }] },
    }))
    const answer = press(
      { ask, revOf: () => 1, sentence: () => '' },
      { ...row, task: { ...row.task, lane: 'none' } },
      'start',
      {},
      'start-size-2',
    )
    await vi.waitFor(() => expect(doc.activeElement?.textContent).toContain('Medium · Sol'))
    ;[...doc.body.querySelectorAll('button')]
      .find((node) => node.textContent === 'Cancel')
      ?.dispatchEvent(new StillEvent('click'))
    await expect(answer).resolves.toMatchObject({ cancelled: true })
    expect(ask).toHaveBeenCalledTimes(1)
  })
})
