import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { changeLooks, type GateLook, lookShotFile } from '@tade/core'
import { GateLooksSaid, GatePictureSaid } from '@tade/protocol/gate-looks'
import { framed } from '@tade/protocol/pages'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { gateLooksHalf } from '../../src/wire/gate-looks.ts'
import { pageReads } from '../../src/wire/page-reads.ts'

// The window's half of a gate's looks: out of the file the gate writes, and its
// pictures from that look's own folder alone, as a page and a device read them.

const TASK = 'shop/plans-page'
const PNG = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(200_000, 1)])
const signal = new AbortController().signal
const look = (over: Partial<GateLook> = {}): GateLook => ({
  gate: 'done-gate',
  run: 'r1',
  at: 5_000,
  since: 5_000,
  step: 'reading',
  asked: 'Put the plans in order',
  shots: ['desk.png', 'link.png'],
  ...over,
})

async function world(one: GateLook = look()) {
  const home = tmp('tade-gate-looks-')
  await changeLooks(home, TASK, () => [one])
  const at = lookShotFile(home, TASK, 'r1', 'desk.png') ?? ''
  mkdirSync(dirname(at), { recursive: true })
  writeFileSync(at, PNG)
  const secret = join(home, 'secret.png')
  writeFileSync(secret, PNG)
  symlinkSync(secret, join(dirname(at), 'link.png'))
  // There, and not one of the look's.
  writeFileSync(join(dirname(at), 'other.png'), PNG)
  const half = gateLooksHalf({
    home,
    here: (task) => task === TASK,
    known: () => [],
    trouble: (_task, err) => {
      throw err
    },
  })
  const reads = pageReads({
    gateLooks: half,
    small: async () => ({ type: 'image/webp', bytes: Buffer.from('small'), width: 8, height: 4 }),
  })
  const read = (name: string, query: string, task = TASK) =>
    reads.read({ name, task, n: null, query } as never, '', 56 * 1024, signal)
  return { half, read }
}

describe('a gate’s looks, read', () => {
  it('say the step under way, and nothing of a task it does not show', async () => {
    const { half } = await world()
    const said = await half.read(TASK, null)
    expect(said.looks[0]).toMatchObject({ state: 'going', step: 'reading pictures' })
    expect(await half.read('other/task', null)).toEqual({ looks: [], open: null })
  })

  it('hand over a picture its look names, and none through a link, by another name or of another look', async () => {
    const { half } = await world()
    expect((await half.picture(TASK, 5_000, 'desk.png'))?.type).toBe('image/png')
    for (const file of ['link.png', 'other.png', '../r1/shots/desk.png'])
      expect(await half.picture(TASK, 5_000, file), file).toBeNull()
    expect(await half.picture(TASK, 6_000, 'desk.png')).toBeNull()
  })

  it('reach a device in its shapes: a light list, one whole, and a picture a piece at a time', async () => {
    const { read } = await world()
    const list = GateLooksSaid.parse(JSON.parse((await read('gate looks', '')) as string))
    expect([list.looks.length, list.open]).toEqual([1, null])
    const one = GateLooksSaid.parse(JSON.parse((await read('gate looks', 'at=5000')) as string))
    expect(one.open).toMatchObject({ asked: 'Put the plans in order', cut: false })
    const piece = async (query: string) =>
      GatePictureSaid.parse(JSON.parse((await read('gate picture', query)) as string))
    expect(await piece('at=5000&file=desk.png')).toMatchObject({ size: 'thumb', width: 8 })
    const got: Buffer[] = []
    for (let from = 0; from < PNG.length; ) {
      const part = await piece(`at=5000&file=desk.png&size=whole&from=${from}`)
      expect(part.bytes).toBe(PNG.length)
      const bytes = Buffer.from(part.data, 'base64')
      expect(bytes.length).toBeGreaterThan(0)
      got.push(bytes)
      from += bytes.length
    }
    expect(Buffer.concat(got).equals(PNG)).toBe(true)
    expect(await piece('at=5000&file=none.png')).toMatchObject({ data: '', why: 'gone' })
    for (const query of ['', 'at=5000', 'at=5000&file=../a.png', 'at=5000&file=a.png&from=9'])
      expect(await read('gate picture', query), query).toBeNull()
  })

  it('fit a frame whatever a look says, and say so', async () => {
    const points = Array.from({ length: 12 }, (_, n) => ({
      point: `point ${n}`,
      grade: 'done',
      evidence: '\u0001'.repeat(600),
      shot: '',
    }))
    const long = look({
      asked: '"\n'.repeat(2_000),
      ended: { at: 9_000, how: 'nothing', says: '12 done', points },
    })
    const { read } = await world(long)
    const body = JSON.parse((await read('gate looks', 'at=5000')) as string)
    expect(framed(body)).toBeLessThanOrEqual(56 * 1024)
    expect(GateLooksSaid.parse(body).open?.points).toHaveLength(12)
  })

  it('say why where this Tade holds no gate', async () => {
    const reads = pageReads({})
    const ask = { name: 'gate looks', task: TASK, n: null, query: '' } as never
    expect(await reads.read(ask, '', 56 * 1024, signal)).toEqual({
      refused: 'this machine does not show its checks of finished work to a device',
    })
  })
})
