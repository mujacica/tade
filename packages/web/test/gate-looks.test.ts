import { readFileSync } from 'node:fs'
import type { GateLook } from '@tade/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { StillDocument, type StillElement, StillEvent } from '../scripts/still-dom.ts'
import { lookIn, lookPlace, lookRow, looksOf, withLooks } from '../src/assets/next/gate-look.js'
import { saysIn } from '../src/assets/next/make.js'
import { gateDoing } from '../src/assets/next/pane.js'
import { agentDoing } from '../src/assets/next/words.js'
import { type GateLooksOut, gateLooksOut, type WebGateLooks } from '../src/gate-looks.ts'
import { ask, closeAll, pair, start } from './harness.ts'

// What a gate is doing on an agent's finished work: what a page is told of it,
// where it stands in the conversation, and the message it is drawn as.

const look = (over: Partial<GateLook> = {}): GateLook => ({
  gate: 'done-gate',
  run: 'r1',
  at: 5_000,
  since: 5_000,
  step: 'pictures',
  count: 6,
  asked: 'Put the plans in order',
  shots: ['desk.png'],
  ...over,
})
const red = look({
  ended: {
    at: 9_000,
    how: 'found',
    says: '1 looks wrong',
    decides: 'person',
    points: [
      { point: 'fits a phone', grade: 'looks wrong', evidence: 'clipped', shot: 'desk.png' },
    ],
  },
})
const lost = look({ lost: true })

describe('what a page is told of a look', () => {
  it('says the step while it goes on, its result after, and that it was stopped where it was', () => {
    const [going, over, gone] = gateLooksOut([look(), red, lost], null, []).looks
    expect(going).toMatchObject({
      state: 'going',
      head: 'Done-gate is checking this work',
      step: 'taking pictures, 6 so far',
      holds: 'This task counts as finished once it answers.',
      ended: null,
    })
    expect(over).toMatchObject({ state: 'found', step: '', holds: '', ended: 9_000 })
    expect(over?.head).toContain('1 looks wrong · you decide')
    expect(gone).toMatchObject({ state: 'none', step: '', holds: '' })
    expect(gone?.head).toContain('was stopped when Tade closed')
  })

  it('says one whole only where it is asked for, and never a path', () => {
    expect(gateLooksOut([red], null, []).open).toBeNull()
    const said = gateLooksOut([red], 5_000, [])
    expect(said.open).toMatchObject({
      asked: 'Put the plans in order',
      shots: ['desk.png'],
      points: [{ grade: 'looks wrong', shot: 'desk.png' }],
    })
    expect(JSON.stringify(said)).not.toContain('r1')
    expect(gateLooksOut([red], 7, [])).toEqual({ looks: [], open: null })
  })
})

describe('the looks over the listener', () => {
  afterEach(closeAll)
  const AT = '/api/agent/shop/refunds/looks'

  it('are read with a session, one whole by its `at`, and a picture by its name alone', async () => {
    const pictures: unknown[] = []
    const gateLooks: WebGateLooks = {
      read: async (_task, at) => gateLooksOut([red], at, []),
      picture: async (...asked) => {
        pictures.push(asked)
        return { type: 'image/png', bytes: Buffer.from('png') }
      },
    }
    const one = await start({}, { owned: { gateLooks } })
    const { cookie } = await pair(one)
    const read = (path: string) => ask(one, path, { headers: { cookie } })
    const all = JSON.parse((await read(AT)).text) as GateLooksOut
    expect([all.looks.length, all.open]).toEqual([1, null])
    expect(JSON.parse((await read(`${AT}?at=5000`)).text).open.shots).toEqual(['desk.png'])
    expect((await read(`${AT}?path=/etc`)).text).toContain('malformed')
    const picture = await read(`${AT}/5000/picture?file=desk.png`)
    expect([picture.status, picture.text]).toEqual([200, 'png'])
    expect(pictures).toEqual([['shop/refunds', 5_000, 'desk.png']])
    for (const file of ['..%2f..%2fetc%2fa.png', 'a.html', ''])
      expect((await read(`${AT}/5000/picture?file=${file}`)).status, file).toBe(404)
    expect(pictures).toHaveLength(1)
    expect((await ask(one, AT)).status).toBe(401)
  })

  it('are none where this Tade keeps none', async () => {
    const one = await start()
    const { cookie } = await pair(one)
    const got = await ask(one, AT, { headers: { cookie } })
    expect(JSON.parse(got.text)).toEqual({ looks: [], open: null })
  })
})

describe('where a look stands in the conversation', () => {
  const at = (ms: number) => new Date(ms).toISOString()
  const event = (n: number, kind: string, ms: number, over: object = {}) => ({
    n,
    kind,
    at: at(ms),
    ...over,
  })
  const first = [
    event(0, 'sent', 1_000),
    event(1, 'turn', 1_001, { state: 'started' }),
    event(2, 'reply', 4_000),
    event(3, 'turn', 6_000, { state: 'done' }),
  ]
  const next = [
    event(4, 'sent', 20_000),
    event(5, 'turn', 20_001, { state: 'started' }),
    event(6, 'reply', 21_000),
  ]
  const all = { start: true, more: false }

  it('is after the turn it began in, at the end until another turn begins, and then before that one', () => {
    expect(lookPlace(first, 5_000, all)).toBe(Infinity)
    expect(lookPlace([...first, ...next], 5_000, all)).toBe(4)
    // Begun between the turns is the same place.
    expect(lookPlace([...first, ...next], 9_000, all)).toBe(4)
    expect(lookPlace([...first, ...next], 30_000, all)).toBe(Infinity)
    // A steer inside the turn it began in opens no turn.
    const steered = [
      ...first.slice(0, 3),
      event(3, 'sent', 5_500),
      event(4, 'turn', 6_000, { state: 'done' }),
    ]
    expect(lookPlace(steered, 5_000, all)).toBe(Infinity)
  })

  it('is not drawn among events it is not from', () => {
    expect(lookPlace(next, 5_000, { start: false, more: false })).toBeNull()
    expect(lookPlace(first, 9_000, { start: true, more: true })).toBeNull()
  })

  it('puts it between the items, and hands back the same ones where there is none', () => {
    const items = [
      { key: 'e0', kind: 'you', n: 0 },
      { key: 'e4', kind: 'you', n: 4 },
    ]
    const events = [...first, ...next]
    expect(withLooks(items, events, [], all)).toBe(items)
    const placed = withLooks(items, events, [{ at: 5_000 }], all)
    expect(placed.map((one: { key: string }) => one.key)).toEqual(['e0', 'look5000', 'e4'])
  })
})

describe('the message and the row', () => {
  let doc: StillDocument
  beforeEach(() => {
    doc = new StillDocument()
    vi.stubGlobal('document', doc)
  })
  afterEach(() => vi.unstubAllGlobals())
  const PATH = '/api/agent/shop/refunds/looks'

  it('moves through its steps and becomes one line in its place, opened onto its points', async () => {
    let stands: GateLook[] = [look()]
    const asked: string[] = []
    const looks = looksOf({
      ask: async (_method: string, path: string) => {
        asked.push(path)
        const which = new URL(path, 'http://x').searchParams.get('at')
        return {
          status: 200,
          body: gateLooksOut(stands, which === null ? null : Number(which), []),
        }
      },
      path: PATH,
      place: 'here',
      pictures: true,
      changed: () => {},
    })
    await looks.look(true, 100_000)
    const node = lookRow() as StillElement
    const draw = (now: number) => lookIn(node, { look: looks.all()[0] }, { now, looks })
    const words = (at: string) => node.querySelector(at)?.textContent
    const hidden = (at: string) => node.querySelector(at)?.hidden
    draw(65_000)
    expect(words('.look-step')).toBe('taking pictures, 6 so far · 1m 0s')
    expect(hidden('.look-body')).toBe(true)
    // Nothing of it whole is read before somebody opens it.
    expect(asked).toEqual([PATH])

    // The gate says a new step without the count of the one before (`steps.ts`).
    stands = [look({ step: 'verdict', count: undefined })]
    await looks.look(true, 103_000)
    draw(68_000)
    expect(words('.look-step')).toBe('writing its verdict · 1m 3s')

    stands = [red]
    await looks.look(false, 106_000)
    node.querySelector('.look-press')?.dispatchEvent(new StillEvent('click'))
    await vi.waitFor(() => expect(looks.opened(5_000)).not.toBeNull())
    draw(70_000)
    expect(words('.look-head')).toContain('found something: 1 looks wrong · you decide')
    expect([hidden('.look-step'), hidden('.look-holds')]).toEqual([true, true])
    expect(asked.at(-1)).toBe(`${PATH}?at=5000`)
    expect(words('.look-asked')).toBe('Put the plans in order')
    expect(words('.look-points')).toContain('looks wrong fits a phone')
    expect(node.querySelector('.look-see')?.getAttribute('href')).toBe(
      `${PATH}/5000/picture?file=desk.png`,
    )
  })

  it('keeps what it drew where the machine cannot be read, and asks an agent elsewhere there', async () => {
    let body: object = gateLooksOut([red], null, [])
    const looks = looksOf({
      ask: async () => ({ status: 200, body }),
      path: PATH,
      place: 'laptop',
      pictures: true,
      changed: () => {},
    })
    await looks.look(false, 100_000)
    body = { looks: [], open: null, why: 'unread' }
    await looks.look(false, 200_000)
    expect(looks.all()).toHaveLength(1)
    expect(looks.picture(5_000, 'desk.png')).toBe(`${PATH}/5000/picture?file=desk.png&m=laptop`)
  })

  it('says in the head that it is being checked, never that its agent works', () => {
    const row = (gate?: string[], group = 'work') => ({ group, task: gate ? { gate } : {} })
    expect(gateDoing(row(['done-gate · taking pictures', 'taking pictures']))).toEqual({
      what: 'Checking',
    })
    expect(gateDoing(row(['done-gate · stopped', 'stopped']))).toEqual({ what: 'Stopped' })
    expect(gateDoing(row(['done-gate · you decide', 'you decide'], 'need'))).toBeNull()
    expect(gateDoing(row())).toBeNull()
  })

  it('says a gate’s words on the row, its name apart so it goes whole, and nothing of one where none holds it', () => {
    const gate = ['done-gate · taking pictures', 'taking pictures']
    const task = { approval: null, reason: 'checking · done-gate: it checks', gate }
    expect(agentDoing(task, null, 'work')).toBe(gate[0])
    const { gate: _gate, ...none } = task
    expect(agentDoing(none, null, 'work')).not.toBe(gate[0])
    const node = doc.createElement('span')
    saysIn(node, gate[0] ?? '', gate)
    expect(Array.from(node.children).map((one) => one.textContent)).toEqual([
      'done-gate · ',
      'taking pictures',
    ])
    saysIn(node, 'Working', undefined)
    expect([node.textContent, node.classList.contains('ag-gate')]).toEqual(['Working', false])
  })
})

describe('the look’s stylesheet', () => {
  const css = readFileSync(new URL('../src/assets/next/agent-head.css', import.meta.url), 'utf8')

  it('puts each mark on its first line and keeps the step’s comma close', () => {
    const marks =
      /\.look-press > \.mk,\s*\.look-points li > \.mk\s*\{([^}]*)\}/.exec(css)?.[1] ?? ''
    expect(marks).toContain('align-self: start')
    expect(marks).toContain('line-height: inherit')
    const step = /\.look-step\s*\{([^}]*)\}/.exec(css)?.[1] ?? ''
    expect(step).toContain('font-variant-numeric: normal')
    expect(step).not.toContain('tabular-nums')
  })
})
