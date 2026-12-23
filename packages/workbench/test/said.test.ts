import { describe, expect, it } from 'vitest'
import { answerAgentTool } from '../src/agent-tools.ts'
import { SAID, type SaidAsk, saidText, saidWords } from '../src/said.ts'

// An agent's `tade_search_said`: what agents in its own project said and did, searched by the
// window, and answered a line each — never another project's, and never what a command printed.

const log = { append: async () => ({}) }

function searching() {
  const asked: SaidAsk[] = []
  const search = async (ask: SaidAsk) => {
    asked.push(ask)
    return {
      found: [
        {
          task: 'shop/refunds',
          n: 4097,
          at: '2026-12-15T10:20:00.000Z',
          kind: 'reply',
          tool: null,
          said: 'The refresh token expires hourly.',
        },
      ],
      unread: [{ task: 'shop/cart', why: 'its store is locked' }],
      searched: 2,
    }
  }
  return { asked, search }
}

const call = (input: Record<string, unknown>, task = 'shop/agent') =>
  ({ run: 'r1', task, tool: SAID, input }) as never

describe('tade_search_said, from an agent', () => {
  it('searches its own project, and says what it found and what it could not read', async () => {
    const { asked, search } = searching()
    const said = await answerAgentTool(
      { home: '/nowhere', log, said: () => search },
      call({ text: 'Refresh token' }),
    )
    expect(asked).toEqual([{ words: ['refresh', 'token'], project: 'shop', task: null, limit: 20 }])
    expect(said).toContain('shop/refunds · 2026-12-15 10:20 · it said (#4097): The refresh token')
    expect(said).toContain('Could not read shop/cart: its store is locked')
    expect(said).toContain('What commands printed is never searched.')
  })

  it('takes a name alone as an agent of its own project, and refuses another project', async () => {
    const { asked, search } = searching()
    await answerAgentTool(
      { home: '/nowhere', log, said: () => search },
      call({ text: 'token', task: 'refunds', limit: 500 }),
    )
    expect(asked[0]).toMatchObject({ project: 'shop', task: 'shop/refunds', limit: 50 })
    await expect(
      answerAgentTool(
        { home: '/nowhere', log, said: () => search },
        call({ text: 'token', task: 'blog/posts' }),
      ),
    ).rejects.toThrow("only shop's agents")
  })

  it('refuses words too short to mean anything, and a window that cannot read records', async () => {
    const { search } = searching()
    await expect(
      answerAgentTool({ home: '/nowhere', log, said: () => search }, call({ text: ' a ' })),
    ).rejects.toThrow('say what to look for')
    await expect(
      answerAgentTool({ home: '/nowhere', log }, call({ text: 'token' })),
    ).rejects.toThrow('cannot search them')
  })
})

describe('the words looked for', () => {
  it('are lower case, each once, none of a single letter, eight at most', () => {
    expect(saidWords('Token token  a REFRESH')).toEqual(['token', 'refresh'])
    expect(saidWords('a b c d e f g h i j k l m n')).toEqual([])
    expect(saidWords('one two three four five six seven eight nine')).toHaveLength(8)
  })

  it('say when nothing was found, and how many were looked in', () => {
    expect(saidText({ found: [], unread: [], searched: 1 }, ['x1'])).toContain(
      'Nothing any of 1 agent said or did has all of "x1".',
    )
  })

  it('say where they looked without a count, where nobody counted', () => {
    expect(saidText({ found: [], unread: [], searched: null }, ['x1'])).toContain(
      'Nothing any of the agents you may see said or did has all of "x1".',
    )
  })

  it('say whose record is not all read in yet, so asking again finds the rest', () => {
    const one = saidText({ found: [], unread: [], searched: 1, behind: ['shop/a'] }, ['x1'])
    expect(one).toContain('Not all of what shop/a said is read in yet')
    const two = saidText({ found: [], unread: [], searched: 3, behind: ['a/b', 'c/d'] }, ['x1'])
    expect(two).toContain('Not all of what 2 agents said is read in yet')
    expect(saidText({ found: [], unread: [], searched: 1, behind: [] }, ['x1'])).not.toContain(
      'read in yet',
    )
  })
})
