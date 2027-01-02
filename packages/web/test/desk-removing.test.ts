import { afterEach, describe, expect, it, vi } from 'vitest'
import { leaving, press, reconcileRemovals, removalSettled } from '../src/assets/next/acts.js'
import { removeChosen } from '../src/assets/next/agent-lifecycle.js'
import { asker } from '../src/assets/next/ask.js'

// The act's answer and the next row list are different events. A successful
// removal stays hidden between them; a failed one returns with the answer's
// reason. These drive the same `press` the sidebar, menu and queue use.

const key = '\u001fapp/one'
const row = { key, id: 'app/one', task: { id: 'app/one', rev: 'r1' } }

afterEach(() => removalSettled(key, false))

function ctx(
  answer: (method: string, path: string, body: Record<string, unknown>) => Promise<unknown>,
  rows: () => { key: string }[],
  said: string[] = [],
) {
  return {
    ask: answer,
    revOf: () => 1,
    sentence: () => 'the machine did not answer',
    rows,
    paint: () => {},
    announce: (words: string) => said.push(words),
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

  it('lets the removal request outlive a reload', async () => {
    const was = globalThis.fetch
    const options: RequestInit[] = []
    globalThis.fetch = ((_path: unknown, init?: RequestInit) => {
      if (init !== undefined) options.push(init)
      return Promise.resolve(new Response(JSON.stringify({ did: true }), { status: 200 }))
    }) as typeof fetch
    try {
      const ask = asker({ session: null })
      await ask('POST', '/api/act/remove', { task: 'app/one' })
      await ask('POST', '/api/act/rename', { task: 'app/one' })
    } finally {
      globalThis.fetch = was
    }
    expect(options[0]).toMatchObject({ keepalive: true })
    expect(options[1]?.keepalive).toBeUndefined()
  })
})

describe('closing every chosen finished agent', () => {
  afterEach(() => {
    for (const name of ['one', 'two', 'three']) removalSettled(`\u001fapp/${name}`, false)
  })

  function chosen(name: string, rev = 'r1') {
    const row = {
      key: `\u001fapp/${name}`,
      id: `app/${name}`,
      name,
      task: { id: `app/${name}`, rev, mark: 'done', lane: 'stopped' },
    }
    return { name, row }
  }

  it('hides every row and sends every act before waiting for any answer', async () => {
    const picked = [chosen('one'), chosen('two')]
    const listed = picked.map((one) => one.row)
    const said: string[] = []
    const sent: string[] = []
    const answers = new Map<string, (value: unknown) => void>()
    const forgot: string[] = []
    const going = removeChosen(
      ctx(
        (_method, _path, body) => {
          const task = String(body.task)
          sent.push(task)
          return new Promise((resolve) => answers.set(task, resolve))
        },
        () => listed,
        said,
      ),
      picked,
      (key: string) => forgot.push(key),
    )

    expect(sent).toEqual(['app/one', 'app/two'])
    expect(leaving.has(picked[0]!.row.key)).toBe(true)
    expect(leaving.has(picked[1]!.row.key)).toBe(true)
    expect(said).toEqual(['Removing 1…', 'Removing 2…'])

    answers.get('app/one')?.({
      status: 200,
      body: { did: true, rev: 'gone', said: 'Removed.' },
    })
    await vi.waitFor(() => expect(forgot).toEqual([picked[0]!.row.key]))
    expect(said.at(-1)).toBe('Removing 1…')
    // The answer is not the row list: even the successful one stays off until
    // an update omits it, so a stale list cannot bring either row back.
    expect(leaving.has(picked[0]!.row.key)).toBe(true)

    answers.get('app/two')?.({
      status: 200,
      body: { did: true, rev: 'gone', said: 'Removed.' },
    })
    await going
    expect(said.at(-1)).toBe('Closed 2.')
    expect(forgot).toEqual(picked.map((one) => one.row.key))
    reconcileRemovals([])
    expect(leaving.has(picked[0]!.row.key)).toBe(false)
    expect(leaving.has(picked[1]!.row.key)).toBe(false)
  })

  it('returns each refusal with its reason and keeps the kept-work note', async () => {
    const picked = [chosen('one'), chosen('two'), chosen('three')]
    const listed = picked.map((one) => one.row)
    const said: string[] = []
    const forgot: string[] = []
    await removeChosen(
      ctx(
        (_method, _path, body) => {
          if (body.task === 'app/one')
            return Promise.resolve({
              status: 200,
              body: {
                did: true,
                rev: 'gone',
                said: 'Removed; bring it back from the to-do list',
              },
            })
          if (body.task === 'app/two')
            return Promise.resolve({
              status: 200,
              body: { did: false, rev: 'r1', said: 'git said no' },
            })
          return Promise.reject(new Error('network down'))
        },
        () => listed,
        said,
      ),
      picked,
      (key: string) => forgot.push(key),
    )

    expect(said.at(-1)).toBe(
      'Closed 1 of 3 — two: git said no; three: network down 1 had work main lacks, kept: bring it back from the to-do list',
    )
    expect(forgot).toEqual([picked[0]!.row.key])
    expect(leaving.has(picked[0]!.row.key)).toBe(true)
    expect(leaving.has(picked[1]!.row.key)).toBe(false)
    expect(leaving.has(picked[2]!.row.key)).toBe(false)
  })

  it('refuses a row whose revision moved before its act was sent', async () => {
    const picked = chosen('one', 'r1')
    const fresh = chosen('one', 'r2').row
    const said: string[] = []
    let asked = false
    await removeChosen(
      ctx(
        () => {
          asked = true
          return Promise.resolve({ status: 200, body: { did: true, said: 'Removed.' } })
        },
        () => [fresh],
        said,
      ),
      [picked],
      () => {},
    )

    expect(asked).toBe(false)
    expect(leaving.has(picked.row.key)).toBe(false)
    expect(said.at(-1)).toBe('Closed 0 of 1 — one: it has moved on')
  })
})
