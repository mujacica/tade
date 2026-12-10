import { afterEach, describe, expect, it } from 'vitest'
import { CSRF_HEADER } from '../src/request.ts'
import type { WebRestarting } from '../src/restarted.ts'
import { MACHINE } from '../src/routes.ts'
import { ask, closeAll, pair, type Running, start } from './harness.ts'

// Restarting Tade from the person's own phone (`restarted.ts`): any paired
// device's; one press
// where nothing would stop, and where lanes would, the count first and the
// restart only on a press that sends that count back.

afterEach(closeAll)

/** A window half with `stops` lanes inside it, recording each restart. */
function half(stops: number | null): WebRestarting & { restarted: string[] } {
  const restarted: string[] = []
  return {
    restarted,
    standing: () => (stops === null ? { cannot: 'no window here' } : { stops }),
    restart: (device) => {
      restarted.push(device)
    },
  }
}

function post(one: Running, device: Awaited<ReturnType<typeof pair>>, body: unknown) {
  return ask(one, '/api/restart', {
    method: 'POST',
    headers: {
      origin: one.origin,
      cookie: device.cookie,
      'content-type': 'application/json',
      [CSRF_HEADER]: device.csrf,
    },
    body: JSON.stringify(body),
  })
}

/** A paired phone: every one is the person's own. */
function theirs(one: Running) {
  return pair(one, { label: 'mine' })
}

describe('restarting Tade from the person’s own phone', () => {
  it('restarts on one press where nothing would stop, as the device’s', async () => {
    const restarting = half(0)
    const one = await start({}, { owned: { restarting } })
    const phone = await theirs(one)
    const said = await post(one, phone, { stops: 0 })
    expect(said.status, said.text).toBe(200)
    expect(JSON.parse(said.text)).toEqual({ restarting: true, stops: 0, said: null })
    expect(restarting.restarted).toEqual([phone.device])
  })

  it('answers how many lanes would stop and does nothing, then restarts on that number', async () => {
    const restarting = half(3)
    const one = await start({}, { owned: { restarting } })
    const phone = await theirs(one)
    const first = await post(one, phone, { stops: 0 })
    expect(first.status, first.text).toBe(200)
    expect(JSON.parse(first.text)).toEqual({ restarting: false, stops: 3, said: null })
    // A number nobody was shown stops nothing either.
    expect(JSON.parse((await post(one, phone, { stops: 2 })).text).restarting).toBe(false)
    expect(restarting.restarted).toEqual([])
    const second = await post(one, phone, { stops: 3 })
    expect(JSON.parse(second.text)).toEqual({ restarting: true, stops: 3, said: null })
    expect(restarting.restarted).toEqual([phone.device])
  })

  it('says why where this Tade cannot start itself again', async () => {
    const restarting = half(null)
    const one = await start({}, { owned: { restarting } })
    const phone = await theirs(one)
    const said = await post(one, phone, { stops: 0 })
    expect(JSON.parse(said.text)).toEqual({
      restarting: false,
      stops: null,
      said: 'no window here',
    })
    expect(restarting.restarted).toEqual([])
  })

  it('takes a count of lanes and nothing else', async () => {
    const restarting = half(0)
    const one = await start({}, { owned: { restarting } })
    const phone = await theirs(one)
    for (const body of [{}, { stops: -1 }, { stops: 1.5 }, { stops: '0' }, { stops: 0, now: 1 }]) {
      expect((await post(one, phone, body)).status, JSON.stringify(body)).toBe(400)
    }
    expect(restarting.restarted).toEqual([])
  })

  it('is the 404 of a path nobody wired', async () => {
    const none = await start()
    const mine = await theirs(none)
    expect((await post(none, mine, { stops: 0 })).status).toBe(404)
  })

  it('answers only on this machine’s own door, and a paired phone on any', () => {
    expect(MACHINE.find((route) => route.name === 'restart')).toMatchObject({
      method: 'POST',
      path: '/api/restart',
      here: true,
    })
  })
})
