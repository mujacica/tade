import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import {
  carriedLeftOut,
  carriedMessage,
  conversationNumber,
  conversationsNewestFirst,
  conversationsPath,
  currentConversation,
  FIRST_CONVERSATION,
  FRESH_AT_MOST_EVERY_MS,
  FRESH_FROM_BYTES,
  type FreshStart,
  freshDue,
  handOverAsk,
  laterConversation,
  MUST_CARRY,
  nextConversation,
  readFreshStarts,
  writeFreshStart,
} from '../src/fresh.ts'
import { type Holding, keepingDue } from '../src/told.ts'

const DAY = 24 * 60 * 60_000
const NOW = Date.parse('2026-12-04T12:00:00.000Z')

const start = (over: Partial<FreshStart> = {}): FreshStart => ({
  session: 'tade/orchestrator/2',
  from: FIRST_CONVERSATION,
  began: '2026-12-04T10:00:00.000Z',
  why: 'size',
  bytes: 812 * 1024 * 1024,
  summary: MUST_CARRY.map((heading) => `## ${heading}\nNone`).join('\n'),
  ...over,
})

describe('when the orchestrator goes on in a fresh conversation', () => {
  it('is due only past the size, and no sooner than a week after the last', () => {
    expect(freshDue({ bytes: FRESH_FROM_BYTES - 1, began: null, now: NOW })).toBe(false)
    // The first conversation began before anybody wrote it down: old enough.
    expect(freshDue({ bytes: FRESH_FROM_BYTES, began: null, now: NOW })).toBe(true)
    expect(freshDue({ bytes: FRESH_FROM_BYTES * 4, began: NOW - 6 * DAY, now: NOW })).toBe(false)
    expect(
      freshDue({ bytes: FRESH_FROM_BYTES, began: NOW - FRESH_AT_MOST_EVERY_MS, now: NOW }),
    ).toBe(true)
  })

  it('is never due for a record nobody could measure', () => {
    expect(freshDue({ bytes: null, began: null, now: NOW })).toBe(false)
  })

  it('comes before anything else the window keeps, and never in a turn or under fingers', () => {
    const holding: Holding = {
      told: { tools: 'a', instructions: 'b', notes: 'c' },
      stale: ['tools'],
      known: true,
    }
    const look = {
      busy: false,
      typing: false,
      compacts: true,
      holding,
      percent: 95,
      threshold: 80,
      fresh: { bytes: FRESH_FROM_BYTES, began: null, now: NOW },
    }
    expect(keepingDue(look)).toEqual({ act: 'fresh', bytes: FRESH_FROM_BYTES })
    expect(keepingDue({ ...look, busy: true })).toBeNull()
    expect(keepingDue({ ...look, typing: true })).toBeNull()
    // Not looked at, or not due: what it held comes first, as it always did.
    expect(keepingDue({ ...look, fresh: null })?.act).toBe('compact')
    expect(keepingDue({ ...look, fresh: { bytes: 10, began: null, now: NOW } })?.act).toBe(
      'compact',
    )
  })

  it('names each conversation from the first, and knows which came later', () => {
    expect(conversationNumber(FIRST_CONVERSATION)).toBe(1)
    expect(nextConversation(FIRST_CONVERSATION)).toBe('tade/orchestrator/2')
    expect(nextConversation('tade/orchestrator/9')).toBe('tade/orchestrator/10')
    expect(laterConversation('tade/orchestrator/10', 'tade/orchestrator/9')).toBe(true)
    expect(laterConversation(FIRST_CONVERSATION, 'tade/orchestrator/2')).toBe(false)
    // A task of the project called tade is never one of its conversations.
    expect(conversationNumber('tade/orchestrator-2')).toBeNull()
    expect(laterConversation('tade/fresh', FIRST_CONVERSATION)).toBe(false)
  })

  it('reads which conversation is current out of what was written, skipping a bad line', async () => {
    const home = tmp('tade-fresh-')
    expect(currentConversation(await readFreshStarts(home))).toEqual({
      session: FIRST_CONVERSATION,
      began: null,
      start: null,
    })
    await writeFreshStart(home, start())
    appendFileSync(conversationsPath(home), '{"session":"tade/orch')
    appendFileSync(conversationsPath(home), '\n{"session":"elsewhere"}\n')
    const starts = await readFreshStarts(home)
    expect(starts).toHaveLength(1)
    const current = currentConversation(starts)
    expect(current.session).toBe('tade/orchestrator/2')
    expect(current.began).toBe(Date.parse('2026-12-04T10:00:00.000Z'))
    expect(conversationsNewestFirst(starts)).toEqual(['tade/orchestrator/2', FIRST_CONVERSATION])
  })

  it('refuses to write down a conversation that is not one', async () => {
    const home = tmp('tade-fresh-')
    await expect(writeFreshStart(home, start({ session: 'tade/other' }))).rejects.toThrow()
    mkdirSync(dirname(conversationsPath(home)), { recursive: true })
    writeFileSync(conversationsPath(home), '')
    expect(await readFreshStarts(home)).toEqual([])
  })

  it('asks for a heading for everything that may never be dropped, and refuses a summary without one', () => {
    const ask = handOverAsk(812 * 1024 * 1024)
    for (const heading of MUST_CARRY) expect(ask).toContain(`## ${heading}`)
    expect(ask).toContain('812 MB')
    expect(handOverAsk(null)).not.toContain('MB')
    expect(carriedLeftOut(start().summary ?? '')).toEqual([])
    expect(
      carriedLeftOut(
        '**Open questions to the person:**\n- which db?\n# decisions awaiting the person',
      ),
    ).toEqual(['Agents waiting on an answer'])
    expect(carriedLeftOut('All quiet.')).toEqual([...MUST_CARRY])
  })

  it('tells the fresh conversation where it came from, then the summary in its own words', () => {
    const told = carriedMessage(start({ summary: '## Open questions to the person\n- which db?' }))
    expect(told).toContain('tade/orchestrator')
    expect(told).toContain('812 MB')
    expect(told).toContain('kept on disk')
    expect(told?.endsWith('## Open questions to the person\n- which db?')).toBe(true)
    // One that followed another machine carries nothing of its own.
    expect(carriedMessage(start({ why: 'followed', summary: undefined }))).toBeNull()
  })
})
