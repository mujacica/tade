import { describe, expect, it } from 'vitest'
import { type SaidServer, SEARCH_OFF, saidOnServer } from '../src/server-said.ts'

// A person's Tade on a server searches what agents said through the server's one index, inside
// what that person may see: it asks the server as that person, about tasks alone.

describe('what agents said, searched on a server', () => {
  it('asks the server as its person, about tasks alone, and answers as the tools do', async () => {
    const asked: unknown[] = []
    const server: SaidServer = {
      findSaid: async (user, ask) => {
        asked.push({ user, ...ask })
        return [
          {
            task: 'web/login',
            conversation: 'agent:web/login',
            n: 41,
            at: Date.UTC(2026, 11, 15, 10),
            kind: 'reply',
            passage: 'the refresh token expires',
          },
          { task: null, conversation: 'thread:web/x', n: 2, at: 0, kind: 'sent', passage: 'x' },
        ]
      },
    }
    const reading = saidOnServer(server, 'u_2')
    const answer = await reading.search({ words: ['token'], project: 'web', limit: 20 })
    expect(asked).toEqual([
      { user: 'u_2', words: ['token'], tasksOnly: true, project: 'web', task: null, limit: 20 },
    ])
    expect(answer).toEqual({
      found: [
        {
          task: 'web/login',
          n: 41,
          at: '2026-12-15T10:00:00.000Z',
          kind: 'reply',
          tool: null,
          said: 'the refresh token expires',
        },
        { task: 'web/x', n: 2, at: null, kind: 'sent', tool: null, said: 'x' },
      ],
      unread: [],
      searched: null,
    })
    expect(await reading.around('web/login', 41)).toEqual({ events: [], at: null })
  })

  it('says so where the server cannot search', async () => {
    const reading = saidOnServer({ findSaid: async () => null }, 'u_1')
    await expect(reading.search({ words: ['x1'], project: null, limit: 5 })).rejects.toThrow(
      SEARCH_OFF,
    )
  })
})
