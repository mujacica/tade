import { afterEach, describe, expect, it } from 'vitest'
import { leaving, press, reconcileRemovals, removalSettled } from '../src/assets/next/acts.js'

// The act's answer and the next row list are different events. A successful
// removal stays hidden between them; a failed one returns with the answer's
// reason. These drive the same `press` the sidebar, menu and queue use.

const key = '\u001fapp/one'
const row = { key, id: 'app/one', task: { id: 'app/one', rev: 'r1' } }

afterEach(() => removalSettled(key, false))

function ctx(answer: () => Promise<unknown>, rows: () => { key: string }[]) {
  return {
    ask: answer,
    revOf: () => 1,
    sentence: () => 'the machine did not answer',
    rows,
    paint: () => {},
  }
}

describe('removing a row while updates arrive', () => {
  it('stays gone after the answer until an update no longer lists it', async () => {
    let answer: (value: unknown) => void = () => {}
    const waiting = new Promise((resolve) => {
      answer = resolve
    })
    let listed = [row]
    const going = press(
      ctx(
        () => waiting,
        () => listed,
      ),
      row,
      'remove',
    )
    expect(leaving.has(key)).toBe(true)
    answer({ status: 200, body: { did: true, rev: 'gone', said: 'removed' } })
    await expect(going).resolves.toMatchObject({ ok: true })
    // The answer arrived first: the last list still has the row.
    reconcileRemovals(listed)
    expect(leaving.has(key)).toBe(true)
    listed = []
    reconcileRemovals(listed)
    expect(leaving.has(key)).toBe(false)
  })

  it('brings a failed removal back with its reason', async () => {
    const got = await press(
      ctx(
        () =>
          Promise.resolve({
            status: 200,
            body: { did: false, rev: 'r1', said: 'could not remove app/one: git said no' },
          }),
        () => [row],
      ),
      row,
      'remove',
    )
    expect(got).toMatchObject({ ok: false, said: 'could not remove app/one: git said no' })
    expect(leaving.has(key)).toBe(false)
  })
})
