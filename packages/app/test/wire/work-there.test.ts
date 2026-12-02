import { LinkError, type RemoteLink } from '@tade/remotes-core'
import { describe, expect, it } from 'vitest'
import { workThereFor } from '../../src/wire/work-there.ts'

// An agent's work on another machine, read over the link this window holds.

const signal = new AbortController().signal

function half(answer: unknown, live = true) {
  const asked: unknown[] = []
  const link = {
    request: async (...args: unknown[]) => {
      asked.push(args)
      if (answer instanceof Error) throw answer
      return answer
    },
  } as unknown as RemoteLink
  const there = workThereFor({ reach: (name) => (name === 'cellar' ? { link, live } : null) })
  return { asked, read: (machine: string, stop = signal) => there.read(machine, '/api/x', stop) }
}

describe('reading an agent’s work on another machine', () => {
  it('is one read over the link held there, with a deadline and nothing sent', async () => {
    const one = half({ status: 200, body: { v: 1 } })
    expect(await one.read('cellar')).toEqual({ status: 200, body: { v: 1 } })
    expect(one.asked).toEqual([['cellar', '/api/x', undefined, { within: 15_000 }]])
  })

  it('asks nothing of a machine it holds no link to, or whose link is down', async () => {
    const one = half({ status: 200, body: {} })
    expect(await one.read('attic')).toBe('not linked')
    const down = half({ status: 200, body: {} }, false)
    expect(await down.read('cellar')).toBe('down')
    expect(await one.read('cellar', AbortSignal.abort())).toBe('down')
    expect([...one.asked, ...down.asked]).toEqual([])
  })

  it('says a link that failed under it, and hides nothing else', async () => {
    expect(await half(new LinkError('failed', 'it hung')).read('cellar')).toBe('down')
    await expect(half(new Error('a bug')).read('cellar')).rejects.toThrow('a bug')
  })
})
