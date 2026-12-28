import type { ConversationId } from '@tade/protocol/frames'
import { Server } from '@tade/server'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { sayFailedTurn } from '../src/server-failed-turn.ts'

// A person's orchestrator turn on the server that could not answer (2f22a7f94): said where
// they asked as a sentence, the owner warned with the raw reason, and a reason the lending
// explains (no sign-in) left to the lending. Against a real server: its journal, its
// conversations and its lending, read back as the desk and the thread would read them.

const open: Server[] = []
afterEach(async () => {
  for (const one of open.splice(0)) await one.close()
})

async function serverWith() {
  const server = await Server.open({
    home: tmp('tade-failed-turn-'),
    socket: false,
    journal: { batch: { events: 64, ms: 1 } },
  })
  open.push(server)
  return server
}

const SLACK = 'slack:C0CRL322MRC/1735200000.000100'
const at = {
  user: 'u_1',
  person: null,
  conversation: 'orchestrator:u_1' as ConversationId,
  surface: SLACK,
}
const RAW = 'no_model: Model claude-code/claude-opus-5-6 is not available'

/** Every line of a type, once the journal has as many as wanted. */
async function linesOf(server: Server, type: 'warning' | 'said_back', want: number) {
  const end = Date.now() + 10_000
  for (;;) {
    const lines = await server.journal.read({ types: [type] })
    if (lines.length >= want || Date.now() > end) return lines
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

describe('a turn that could not answer, on a server', () => {
  it('reaches the Slack surface it was asked on as a plain sentence, with no provider code', async () => {
    const server = await serverWith()
    const trouble: string[] = []
    expect(
      sayFailedTurn(server, at, `The orchestrator could not answer: ${RAW}`, (m) =>
        trouble.push(m),
      ),
    ).toBe(true)
    const [back] = await linesOf(server, 'said_back', 1)
    expect(back?.detail).toMatchObject({ surface: SLACK, author: 'system' })
    expect(back?.for).toBe('u_1')
    const words = await server.conversations.read(at.conversation)
    const text = words.at(-1)?.text ?? ''
    expect(text).toBe(
      'I could not answer that: the model it is set to run on is not one its sign-in can use. The owner of this Tade has been told.',
    )
    expect(text).not.toMatch(/no_model|claude-code|opus-5-6/)
    expect(trouble).toEqual([])
  })

  it('tells the owner the raw reason, as a warning naming the user by id', async () => {
    const server = await serverWith()
    sayFailedTurn(
      server,
      { ...at, user: 'u_2', person: 'u_2', conversation: 'orchestrator:u_2' as ConversationId },
      `The orchestrator could not answer: ${RAW}`,
      () => {},
    )
    const warnings = await linesOf(server, 'warning', 1)
    const warned = warnings.find((one) => String(one.detail.message).includes(RAW))
    expect(warned?.for).toBe(server.owner)
    expect(warned?.detail.message).toBe(`u_2’s orchestrator could not answer on ${SLACK}: ${RAW}`)
  })

  it('leaves a reason the lending says plainly, and any other line, to the caller', async () => {
    const server = await serverWith()
    const before = (await server.journal.read({ types: ['warning', 'said_back'] })).length
    // No sign-in: the lending says what to do about it and asks the node again.
    expect(
      sayFailedTurn(
        server,
        at,
        'The orchestrator could not answer: Not logged in · Please run /login',
        () => {},
      ),
    ).toBe(false)
    expect(sayFailedTurn(server, at, 'The orchestrator stopped: it exited', () => {})).toBe(false)
    expect(sayFailedTurn(server, at, 'Noted.', () => {})).toBe(false)
    expect((await server.journal.read({ types: ['warning', 'said_back'] })).length).toBe(before)
  })
})
