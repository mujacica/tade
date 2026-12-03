import { parseConfig, type TadeEvent } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { eventNews } from '../../src/inbox.ts'
import { initialState } from '../../src/model.ts'
import type { Wiring } from '../../src/wire/context.ts'
import { tellNow } from '../../src/wire/handed.ts'

// Words for an agent that could not be typed: the person sees them in the
// transcript with why, and the orchestrator hears that it happened.

const event = (stands: string): TadeEvent => ({
  seq: 1,
  ts: '2026-12-03T12:00:00.000Z',
  type: 'message_unsent',
  urgency: 'notable',
  task: 'shop/refunds',
  lane: null,
  run: null,
  detail: { stands, why: 'a form is up', said: 'use ghp_0123456789abcdefghijABCDEFGHIJ012345' },
})

const parsed = parseConfig('')
if (!parsed.ok) throw new Error('an empty config is refused')
const { config } = parsed

describe('words an agent was not given, in the window', () => {
  it.each(['waiting', 'unsure', 'lost'])('shows them to the person: %s', (stands) => {
    const held = {
      state: initialState(),
      live: null,
      opts: { config },
      now: () => 1,
      put(state: Wiring['state']) {
        held.state = state
      },
    }
    const orchestrator = { started: true, tell: async () => {}, note: () => {} }
    expect(tellNow(held as unknown as Wiring, orchestrator, event(stands))).toBe(false)
    const said = JSON.stringify(held.state.transcript)
    expect(said).toContain('A message for shop/refunds’s agent')
    expect(said).toContain('The message: use ')
    // A key in them is taken out, as it is from a yes/no.
    expect(said).not.toContain('ghp_0123456789')
    const news = eventNews(event(stands)) ?? ''
    expect(news).toContain('a form is up')
    expect(news).not.toContain('The message:')
  })
})
