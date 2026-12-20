import { describe, expect, it } from 'vitest'
import { offerReload } from '../src/assets/next/reload-offer.js'

function world(before: Record<string, unknown> = {}) {
  let standing = {
    busy: false,
    going: false,
    failed: false,
    cannot: false,
    said: null as string | null,
    ...before,
  }
  let backs = 0
  let presses = 0
  const restarting = {
    standing: () => standing,
    back: () => {
      backs += 1
      standing = { ...standing, failed: false, said: null }
      return false
    },
    press: async () => {
      presses += 1
      standing = { ...standing, said: '3 terminals are open in this window.' }
    },
  }
  return { restarting, backs: () => backs, presses: () => presses }
}

describe('the Reload bar’s own confirmation', () => {
  it('asks for the warning and puts it in one confirmation before the confirmed press', async () => {
    const { restarting, backs, presses } = world()
    const confirmed: { words: string; does: () => void; opts: { sure: string; what: string } }[] =
      []
    await offerReload(
      restarting,
      { announce: () => {} },
      () => {},
      (words, does, opts) => confirmed.push({ words, does, opts }),
    )
    expect(backs()).toBe(1)
    expect(presses()).toBe(1)
    expect(confirmed).toHaveLength(1)
    const first = confirmed.at(0)
    if (first === undefined) throw new Error('the confirmation was not offered')
    expect(first.words).toBe('Reload')
    expect(first.opts).toEqual({
      sure: 'Reload? Press again',
      what: '3 terminals are open in this window.',
    })
    first.does()
    expect(presses()).toBe(2)
  })

  it('does not turn a lost answer into a fresh reload', async () => {
    const { restarting, backs, presses } = world({ failed: true, said: 'no answer' })
    const said: string[] = []
    let painted = 0
    let confirmations = 0
    await offerReload(
      restarting,
      { announce: (words) => said.push(words) },
      () => {
        painted += 1
      },
      () => {
        confirmations += 1
      },
    )
    expect(backs()).toBe(0)
    expect(presses()).toBe(0)
    expect(confirmations).toBe(0)
    expect(said).toEqual(['no answer'])
    expect(painted).toBe(1)
  })
})
