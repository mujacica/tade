import type { Arm } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { initialState } from '../../src/model.ts'
import { emptyTranscript, fromThinker, type Transcript } from '../../src/transcript.ts'
import type { Wiring } from '../../src/wire/context.ts'
import { Orchestrator, type OrchestratorDeps } from '../../src/wire/orchestrator.ts'
import { talkingThrough } from '../../src/wire/web-asking.ts'
import { type Halving, halvesFor } from '../../src/wire/web-halves.ts'

// A bare yes typed on the away view. Both of its pages, today's and /next, send
// a line to the one route this is behind, so what holds here holds on each.

const PHONE = 'd_phone'

function away(over: { waiting?: number; words?: string; owner?: boolean } = {}) {
  let state = { ...initialState(), transcript: emptyTranscript() as Transcript }
  if (over.words !== undefined) {
    state.transcript = fromThinker(state.transcript, { type: 'message', text: over.words }, 50)
  }
  const kept: string[] = []
  const decided: string[] = []
  const wire = {
    opts: {
      config: { surfaces: { voice: { speak: false, muted: true } }, orchestrator: {} },
      client: {
        pendingApprovals: () =>
          over.waiting === undefined
            ? []
            : [{ summary: 'rm -rf dist', tier: 'hard', at: over.waiting }],
        decideApproval: () => decided.push('decided'),
      },
    },
    get state() {
      return state
    },
    put: (next: typeof state) => {
      state = next
    },
    now: () => 100,
    draw: () => {},
  } as unknown as Wiring
  const orchestrator = new Orchestrator(wire, {
    anchored: (next: unknown) => next,
    remember: (said: string) => kept.push(said),
  } as unknown as OrchestratorDeps)
  const handed: { said: string; arm: Arm }[] = []
  const talk = talkingThrough(() => orchestrator)
  const { asking } = halvesFor(
    { talking: true } as never,
    {
      home: '/nowhere',
      lifecycle: {},
      talking: () => true,
      devices: () => [{ id: PHONE, revoked: null, owner: over.owner ?? false }],
      conversation: () => ({ busy: false, whose: '' }),
      talk: {
        ...talk,
        askRemote: async (said: string, arm: Arm) => {
          handed.push({ said, arm })
        },
      },
      now: () => 100,
    } as unknown as Halving,
  )
  const type = (said: string, more: object = {}) =>
    asking?.ask(
      { was: '', key: 'k', rev: 0, said, ...more } as never,
      { how: 'remote', device: PHONE } as never,
      true,
    )
  return { type, handed, kept, decided, entries: () => state.transcript.entries }
}

describe('a yes typed on the away view', () => {
  it('reaches the orchestrator as the person’s own when no command waits', async () => {
    const one = away({ words: 'Should I queue both?' })
    expect(await one.type('Yes')).toMatchObject({ did: true, said: 'Tade is answering' })
    expect(one.handed.map((each) => each.said)).toEqual(['Yes'])
    expect(one.kept).toEqual(['Yes'])
  })

  it('is for neither while a command waits and the orchestrator has spoken since', async () => {
    const one = away({ words: 'The build is green.', waiting: 40 })
    for (const said of ['yes', 'no']) {
      const answer = await one.type(said)
      expect(answer?.said).toContain('so nothing was done: allow or deny the command on its card')
      // The card shows the command; the sentence never does.
      expect(answer?.said).not.toContain('rm -rf')
    }
    expect(one.handed).toEqual([])
    expect(one.decided).toEqual([])
    // Shown in the conversation, under the key it was sent with, and kept as theirs.
    expect(one.kept).toEqual(['yes', 'no'])
    const [, line, , reply] = one.entries()
    expect(line).toMatchObject({ kind: 'you', text: 'yes', key: 'k' })
    expect(line).not.toHaveProperty('waits')
    expect(reply).toMatchObject({ kind: 'said', by: 'tade' })
  })

  it('stays held back when it is said again, for a question asked before the command', async () => {
    const one = away({ words: 'Should I queue both?', waiting: 70 })
    for (let n = 0; n < 2; n += 1) {
      expect((await one.type('yes'))?.said).toContain('nothing was done')
    }
    expect(one.handed).toEqual([])
  })

  it('goes on to the orchestrator in more words, or with nothing said since', async () => {
    const spoke = away({ words: 'Should I queue both?', waiting: 40 })
    await spoke.type('yes, do that')
    expect(spoke.handed.map((each) => each.said)).toEqual(['yes, do that'])
    const quiet = away({ words: 'The build is green.', waiting: 70 })
    await quiet.type('yes')
    expect(quiet.handed.map((each) => each.said)).toEqual(['yes'])
    expect([...spoke.decided, ...quiet.decided]).toEqual([])
  })

  it('is not asked of another machine’s model, whose words are nobody’s yes', async () => {
    const one = away({ words: 'The build is green.', waiting: 40, owner: true })
    await one.type('yes')
    expect(one.handed.map((each) => each.said)).toEqual(['yes'])
    expect(one.kept).toEqual([])
    // Typed on that machine's tab for this one, it is the person's again.
    const typed = away({ words: 'The build is green.', waiting: 40, owner: true })
    expect((await typed.type('yes', { typed: true }))?.said).toContain('nothing was done')
    expect(typed.handed).toEqual([])
  })
})
