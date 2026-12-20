import { RELOADING_AWAY, reloadWarning } from '@tade/core'
import type { From, WebRestarting } from '@tade/web'
import { describe, expect, it } from 'vitest'
import { plainActing } from '../../src/wire/web-plain-acts.ts'

const FROM = { how: 'remote' as const, device: '00112233445566aa' }

function door(stops: number | null) {
  const restarted: { device: string; verb: string | undefined }[] = []
  const half: WebRestarting = {
    standing: () => (stops === null ? { cannot: 'no window here' } : { stops }),
    restart: (device, verb) => {
      restarted.push({ device, verb })
    },
  }
  return { half, restarted }
}

function acting(half: WebRestarting) {
  return plainActing({
    known: () => [],
    face: () => ({ reload: half }),
  } as unknown as Parameters<typeof plainActing>[0])
}

describe('the owner reload verb', () => {
  it('asks for the warning first, then runs the window reload on the confirmed count', async () => {
    const { half, restarted } = door(2)
    const subject = acting(half)
    const first = await subject.reload({ was: '0', stops: 0, confirm: false }, FROM)
    expect(first).toEqual({ did: false, rev: '2', said: reloadWarning(2) })
    expect(restarted).toEqual([])

    const confirmed = await subject.reload({ was: '2', stops: 2, confirm: true }, FROM)
    expect(confirmed).toEqual({ did: true, rev: '2', said: RELOADING_AWAY })
    expect(restarted).toEqual([{ device: FROM.device, verb: 'reload' }])
  })

  it('does not stop terminals on a count the device was not shown', async () => {
    const { half, restarted } = door(3)
    const subject = acting(half)
    const answer = await subject.reload({ was: '0', stops: 0, confirm: true }, FROM)
    expect(answer).toEqual({ did: false, rev: '3', said: reloadWarning(3) })
    expect(restarted).toEqual([])
  })

  it('says when nothing can start Tade again', async () => {
    const { half, restarted } = door(null)
    const answer = await acting(half).reload({ was: '0', stops: 0, confirm: true }, FROM)
    expect(answer).toEqual({ did: false, rev: 'cannot', said: 'no window here' })
    expect(restarted).toEqual([])
  })

  it('is not a second door for a local caller', async () => {
    const { half, restarted } = door(0)
    const local: From = { how: 'local' }
    await expect(acting(half).reload({ was: '0', stops: 0, confirm: true }, local)).rejects.toThrow(
      'owner’s paired device',
    )
    expect(restarted).toEqual([])
  })
})
