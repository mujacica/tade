import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { EventInput } from '@tade/core/event-input'
import type { TadeEvent } from '@tade/core/events'
import { ThreadWords } from '@tade/workbench/thread-words'
import { afterEach, describe, expect, it } from 'vitest'
import { saidInThread } from '../src/server-tade.ts'

// A device's words in a thread by its key, on a Tade Server: said through its
// person's own Tade (`ThreadTalk.typed`), as a laptop's Away says them, and
// answered with the `said` line that Tade writes — or why not, in words.

const homes: string[] = []
afterEach(() => {
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true })
})

describe('a device’s words in a thread, said through its person’s Tade on the server', () => {
  it('answers with the said line its Tade writes, and why not where it refused', async () => {
    const home = mkdtempSync(join(tmpdir(), 'tade-thread-said-'))
    homes.push(home)
    const lines: TadeEvent[] = []
    const listeners = new Set<(event: TadeEvent) => void>()
    const append = async (input: EventInput): Promise<TadeEvent> => {
      const event = {
        seq: lines.length + 1,
        ts: new Date().toISOString(),
        urgency: 'routine',
        lane: null,
        run: null,
        ...input,
      } as TadeEvent
      lines.push(event)
      for (const listener of listeners) listener(event)
      return event
    }
    const words = new ThreadWords(home, append)
    const heart = {
      threadTalk: {
        typed: async (thread: string, text: string, from?: { device: string; key: string }) => {
          if (thread === 'topic:gone') throw new Error('topic:gone is not a thread here')
          await words.say(thread, text, { key: from?.key ?? 'x', surface: 'device' })
          return { to: 'tade' }
        },
      },
    }
    const server = {
      journal: {
        subscribe: (fn: (event: TadeEvent) => void) => {
          listeners.add(fn)
          return () => listeners.delete(fn)
        },
      },
    } as never
    expect(
      await saidInThread(server, heart, {
        thread: 'topic:k7f2',
        text: 'hello',
        key: 'k4',
        device: 'd_1',
      }),
    ).toEqual({ seq: 1, again: false })
    expect(lines[0]?.detail).toMatchObject({ thread: 'topic:k7f2', key: 'k4', text: 'hello' })
    expect(
      await saidInThread(server, heart, {
        thread: 'topic:gone',
        text: 'x',
        key: 'k5',
        device: 'd_1',
      }),
    ).toBe('topic:gone is not a thread here')
    // Nobody left listening once it is answered.
    expect(listeners.size).toBe(0)
  })
})
