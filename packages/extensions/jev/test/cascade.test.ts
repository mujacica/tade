import { describe, expect, it } from 'vitest'
import { cascade } from '../src/cascade.ts'

// The cheap step first, Jev reading it, the dear one on doubt — and nothing
// Jev says ever sends work down.

function told() {
  const said: Record<string, string | number | boolean> = {}
  return { said, span: { about: (more: Readonly<typeof said>) => Object.assign(said, more) } }
}

const steps = (over: Partial<Parameters<typeof cascade<string>>[0]> = {}) => {
  const ran: string[] = []
  return {
    ran,
    steps: {
      cheap: async () => {
        ran.push('cheap')
        return 'haiku draft'
      },
      dear: async (_signal: AbortSignal, draft: string | null) => {
        ran.push(`dear from ${draft}`)
        return 'sonnet answer'
      },
      judge: async () => ({ p: 0.1, version: 'jev-1' }),
      bar: 0.7,
      signal: new AbortController().signal,
      ...over,
    },
  }
}

describe('the cheap step first', () => {
  it('keeps the cheap draft when Jev does not doubt it, and says so on the span', async () => {
    const { ran, steps: given } = steps()
    const { said, span } = told()
    expect(await cascade({ ...given, span })).toEqual({
      value: 'haiku draft',
      escalated: false,
      p: 0.1,
      why: null,
    })
    expect(ran).toEqual(['cheap'])
    expect(said).toEqual({ 'app.escalated': false, 'app.jev.p': 0.1 })
  })

  it('runs the dearer step on doubt, handed the draft to do better than', async () => {
    const { ran, steps: given } = steps({ judge: async () => ({ p: 0.82, version: 'jev-1' }) })
    const { said, span } = told()
    const done = await cascade({ ...given, span })
    expect(done).toMatchObject({ value: 'sonnet answer', escalated: true, p: 0.82 })
    expect(done.why).toContain('0.82')
    expect(ran).toEqual(['cheap', 'dear from haiku draft'])
    expect(said).toMatchObject({ 'app.escalated': true, 'app.jev.p': 0.82 })
  })

  it('with no judge, goes straight to the dearer step and says why', async () => {
    const { ran, steps: given } = steps({ judge: null })
    const done = await cascade(given)
    expect(done).toMatchObject({ value: 'sonnet answer', escalated: true, p: null })
    expect(done.why).toContain('no judge')
    expect(ran).toEqual(['dear from null'])
  })

  it('takes the dearer step when the judge fails or says nothing usable — never the cheap one', async () => {
    for (const judge of [
      async () => {
        throw new Error('TypeSafe answered 503')
      },
      async () => ({ p: Number.NaN, version: 'jev-1' }),
    ]) {
      const { ran, steps: given } = steps({ judge })
      const done = await cascade(given)
      expect(done.escalated).toBe(true)
      expect(done.value).toBe('sonnet answer')
      expect(ran).toEqual(['cheap', 'dear from haiku draft'])
    }
  })

  it('stops rather than escalating when whoever asked stopped waiting', async () => {
    const stop = new AbortController()
    const { ran, steps: given } = steps({
      signal: stop.signal,
      judge: async () => {
        stop.abort()
        throw new Error('aborted')
      },
    })
    await expect(cascade(given)).rejects.toThrow('aborted')
    expect(ran).toEqual(['cheap'])
  })
})
