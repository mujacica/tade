import { describe, expect, it } from 'vitest'
import {
  type FaceCapabilities,
  NOBODY_LOOKING,
  ON_ANOTHER_MACHINE,
  ON_THIS_MACHINE,
} from '../../src/faces.ts'
import { type AppOptions, wiringFor } from '../../src/wire/context.ts'

// Who may take an agent's size for the window here. Only somebody sitting at
// it: a Tade nobody sits at (`tade serve`) and a phone typing through it both
// used to leave an agent somebody else had in front at a size of nobody's.

describe('typing at an agent takes its size for the window it is typed in', () => {
  /** The lanes said to be used, after one was typed into as `face`. */
  const usedBy = async (face: FaceCapabilities) => {
    const used: string[] = []
    const client = {
      write: async () => {},
      used: async (lane: string) => {
        used.push(lane)
      },
    }
    const wire = wiringFor({ client } as unknown as AppOptions, {
      state: () => {
        throw new Error('nothing here asks for the state')
      },
      put: () => {},
      live: () => null,
      now: () => 0,
      layout: () => ({}),
      draw: () => {},
      typed: () => {},
      face: () => face,
    })
    wire.outbox.write('app/refunds/agent' as never, 'hello')
    await Promise.resolve()
    return used
  }

  it('where somebody sits at this machine’s own window', async () => {
    expect(await usedBy(ON_THIS_MACHINE)).toEqual(['app/refunds/agent'])
  })

  it('and never for a phone, nor where nobody is looking', async () => {
    expect(await usedBy(ON_ANOTHER_MACHINE)).toEqual([])
    expect(await usedBy(NOBODY_LOOKING)).toEqual([])
  })
})
