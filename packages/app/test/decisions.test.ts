import { stripTerminalSequences, visibleWidth } from '@earendil-works/pi-tui'
import { type Waiting, waitingItems } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { blocked, task } from '../../web/test/fixtures.ts'
import { handedSays, waitingTasksOf } from '../src/decisions.ts'
import type { Frame } from '../src/frame.ts'
import { NO_DETAIL } from '../src/machines.ts'
import { initialState } from '../src/model.ts'
import { COLOUR } from '../src/skin.ts'
import { waitingItemsThere } from '../src/there.ts'
import { NO_POINTER } from '../src/ui.ts'
import {
  CARD_MOST,
  DECISIONS_ACTIONS,
  decisionSections,
  inboxHead,
  inboxWhose,
  renderDecision,
  renderTicked,
  waited,
  waitingAnswers,
  waitingGlyph,
} from '../src/view/decisions.ts'
import { renderMain } from '../src/view/main.ts'
import { renderSidebar } from '../src/view/sidebar.ts'

// DECISIONS in the window: the projection's own rows folded by core's
// `waitingItems`, then drawn down the side and in the main pane. What waits
// is core's to say (`core/test/waiting.test.ts`); this holds that the window
// feeds it the facts the page's Inbox is built from, and draws what it says.

const NOW = Date.parse('2026-10-08T15:00:00.000Z')
const plain = (text: string): string => stripTerminalSequences(text)
const lines = (drawn: { rows: string[] }): string => drawn.rows.map(plain).join('\n')

const asked: Waiting = {
  key: 'asked:q1',
  rev: 'person:q1',
  kind: 'asked',
  group: 'asks',
  owner: 'person',
  project: 'sentry',
  task: 'sentry/server-ui',
  since: NOW - 14 * 60_000,
  says: 'Which direction should the Server desk take?',
  options: ['A · a tile on the rail', 'B · a page of its own'],
  recommended: 0,
  asked: 'q1',
  seen: false,
}

function folded(): Waiting[] {
  const lane = task({
    id: 'sentry/form',
    mark: 'needs-you',
    inLane: {
      id: 'call-7',
      kind: 'question',
      says: 'Fold or split?',
      tool: 'AskUserQuestion',
      questions: [
        {
          ask: 'Fold or split?',
          header: null,
          many: false,
          options: [
            { label: 'Fold', detail: null },
            { label: 'Split', detail: null },
          ],
        },
      ],
      pressable: true,
      why: null,
      since: NOW - 60_000,
    },
  })
  const red = task({
    id: 'sentry/red',
    checks: { state: 'fail', failed: ['tests'], missing: [], overridden: false },
  })
  const overruled = task({
    id: 'sentry/overruled',
    checks: { state: 'fail', failed: ['tests'], missing: [], overridden: true },
  })
  return waitingItems({
    tasks: waitingTasksOf([blocked(), lane, red, overruled, task()]),
    now: NOW,
  })
}

const frameOf = (waiting: readonly Waiting[], over: Partial<Frame> = {}): Frame =>
  ({ now: NOW, waiting, ...over }) as unknown as Frame

describe('the projection’s rows, folded', () => {
  it('finds the approval, the form and the red checks, and nothing in working work', () => {
    const items = folded()
    expect(items.map((one) => [one.task, one.kind])).toEqual([
      ['sentry/blocked', 'approval'],
      ['sentry/form', 'lane'],
      ['sentry/red', 'red'],
    ])
    expect(items[0]?.says).toBe('allow Bash: pnpm vitest run ./packages/web --reporter=dot')
    expect(items[1]?.options).toEqual(['Fold', 'Split'])
  })

  it('offers a form’s own options, allow and deny for an approval, and nothing for red', () => {
    const [approval, form, red] = folded()
    expect(waitingAnswers(form!)).toEqual(['Fold', 'Split'])
    expect(waitingAnswers(approval!)).toEqual(['Allow', 'Deny'])
    expect(waitingAnswers(red!)).toEqual([])
    expect(waitingGlyph(form!)).toBe('?')
    expect(waitingGlyph(red!)).toBe('✗')
  })
})

describe('handing to Tade', () => {
  it('names each item by its key, in Tade’s words, and the tools that settle them', () => {
    const says = handedSays([asked, ...folded().slice(1, 2)])
    expect(says).toContain('The person handed you these 2 from the Inbox')
    expect(says).toContain('[asked:q1] sentry/server-ui — asked: Which direction')
    expect(says).toContain('Options: A · a tile on the rail / B · a page of its own')
    expect(says).toContain('tade_proposal_decide')
  })
})

describe('the side', () => {
  it('draws no tabs at its head: which list it is, is the rail’s to say', () => {
    const side = lines(renderSidebar(initialState(), frameOf([asked]), 34, 10, COLOUR, NO_POINTER))
    expect(side).not.toContain('DECISIONS')
    expect(side.split('\n')[0]).toMatch(/AGENTS/)
  })

  it('heads the Inbox with what waits, what is new, and whose it is', () => {
    const state = { ...initialState(), side: 'decisions' as const, decision: 'asked:q1' }
    const rows = renderSidebar(state, frameOf([asked]), 40, 12, COLOUR, NO_POINTER).rows.map(plain)
    // It lists this machine's: what waits on a linked one is on that one's tile.
    expect(rows[0]).toMatch(/^ INBOX {2}1 ●1 +this machine /)
    expect(inboxWhose({ machines: { here: 'this Mac', remotes: [] } })).toBe('this Mac')
    expect(inboxWhose({}, true)).toBe('this machine')
    expect(rows[1]?.startsWith('─'.repeat(36))).toBe(true)
    expect(inboxHead(frameOf([]), 30, COLOUR, NO_POINTER)[0]?.text).not.toContain('●')
  })

  it('says each item’s agent, how long, and on a row of its own the project it is of', () => {
    const state = { ...initialState(), side: 'decisions' as const, decision: 'asked:q1' }
    const rows = renderSidebar(state, frameOf([asked]), 34, 12, COLOUR, NO_POINTER).rows
    const at = rows.findIndex((row) => plain(row).includes('server-ui'))
    expect(plain(rows[at] ?? '')).toMatch(/server-ui +14m/)
    expect(plain(rows[at + 1] ?? '')).toMatch(/^ ▌ +sentry +▕?$/)
    // The project in the colour where-you-are is said in.
    expect(rows[at + 1]).toContain(COLOUR.where('sentry'))
  })

  it('lists each group with its items in DECISIONS, and what was answered folded under', () => {
    const state = { ...initialState(), side: 'decisions' as const, decision: 'asked:q1' }
    const answered = [
      {
        key: 'proposal:sentry/x',
        kind: 'proposal' as const,
        task: 'sentry/x',
        says: 'x',
        answer: 'leave: done already',
        by: 'orchestrator' as const,
        device: null,
        at: NOW - 3_600_000,
      },
    ]
    const sections = decisionSections(
      state,
      frameOf([asked, ...folded()], { answered }),
      34,
      COLOUR,
      NO_POINTER,
    )
    expect(sections.map((one) => [one.label, one.count])).toEqual([
      ['NEEDS YOU', 3],
      ['RED CHECKS', 1],
      ['ANSWERED', 1],
    ])
    const side = lines(
      renderSidebar(state, frameOf([asked, ...folded()], { answered }), 34, 24, COLOUR, NO_POINTER),
    )
    expect(side).toContain('server-ui')
    expect(side).toContain('14m')
  })
})

describe('the main pane', () => {
  it('says where it came from first: the project, the agent, and where it is in the list', () => {
    const next = folded()[0]!
    const card = renderDecision(frameOf([asked, next]), asked, 120, 24, COLOUR, NO_POINTER)
    const rows = card.rows.map(plain)
    expect(rows[1]).toMatch(/^ {2}sentry › server-ui +1 of 2 /)
    expect(rows[2]).toMatch(/\? asks you · waiting 14m/)
  })

  it('reads at a width a line can be read at, with what comes after it beside it', () => {
    const next = folded()[0]!
    const rows = renderDecision(frameOf([asked, next]), asked, 120, 24, COLOUR, NO_POINTER).rows
    for (const row of rows) expect(visibleWidth(row)).toBe(120)
    const text = rows.map(plain)
    // The card stops at CARD_MOST, and UP NEXT starts after its edge.
    expect(text.every((row) => row.slice(CARD_MOST, CARD_MOST + 1) === '│')).toBe(true)
    const beside = text.map((row) => row.slice(CARD_MOST))
    expect(beside.some((row) => row.includes('UP NEXT  1'))).toBe(true)
    expect(beside.some((row) => row.includes(next.task?.split('/')[1] ?? '—'))).toBe(true)
  })

  it('puts what comes after it under the card where there is no room beside it', () => {
    const next = folded()[0]!
    const text = lines(renderDecision(frameOf([asked, next]), asked, 80, 40, COLOUR, NO_POINTER))
    expect(text).not.toContain('│')
    expect(text.indexOf('UP NEXT')).toBeGreaterThan(text.indexOf('hand it to Tade'))
  })

  it('numbers its answers as buttons apart, the doors a group of their own, and Tade’s out of both', () => {
    const drawn = renderDecision(frameOf([asked]), asked, 90, 24, COLOUR, NO_POINTER)
    const text = drawn.rows.map(plain)
    const first = text.findIndex((row) => row.includes('A · a tile on the rail'))
    const second = text.findIndex((row) => row.includes('B · a page of its own'))
    expect(text[first]).toMatch(/1 {3}A · a tile on the rail {4}★ recommended/)
    // A row apart: a button each, never two run together.
    expect(second - first).toBe(2)
    const doors = text.findIndex((row) => row.includes('Open agent'))
    expect(doors).toBeGreaterThan(second)
    expect(text[doors]).toMatch(/Open agent {4}Later/)
    // Hand to Tade is not one of the answers or the doors.
    expect(text[doors]).not.toContain('Tade')
    expect(text.findIndex((row) => row.includes('hand it to Tade'))).toBeGreaterThan(doors)
    // The recommended one is the primary block; each answer presses its own pick.
    expect(drawn.rows[first]).toContain(COLOUR.button('A · a tile on the rail', 'primary'))
    const picks = drawn.hits.filter(
      (hit) => hit.target.kind === 'action' && hit.target.name.startsWith(DECISIONS_ACTIONS.pick),
    )
    expect(new Set(picks.map((hit) => (hit.target as { name: string }).name)).size).toBe(2)
  })

  it('lays short answers side by side, three columns apart', () => {
    const approval = folded().find((one) => waitingAnswers(one)[0] === 'Allow')!
    const text = lines(renderDecision(frameOf([approval]), approval, 90, 24, COLOUR, NO_POINTER))
    expect(text).toMatch(/1 {3}Allow {5}2 {3}Deny/)
  })

  it('says which machine an item on a linked one is on, and leaves it to be answered there', () => {
    const vps = waitingItemsThere({
      here: 'this Mac',
      remotes: [
        {
          name: 'vps',
          link: 'live',
          rev: 3,
          said: null,
          asOf: NOW,
          heard: true,
          talk: null,
          detail: NO_DETAIL,
          projects: [
            {
              name: 'tade',
              title: null,
              more: 0,
              rev: 'p1',
              can: [],
              cannot: [],
              agents: [
                {
                  id: 'tade/asking',
                  name: 'asking',
                  title: null,
                  mark: 'needs-you',
                  counts: 'needs-you',
                  queued: false,
                  reason: 'which branch?',
                  movedAt: NOW - 60_000,
                  rev: 'r1',
                  parked: false,
                  can: [],
                  cannot: [],
                },
              ],
            },
          ],
        },
      ],
    })
    const item = vps[0]!
    const state = { ...initialState(), side: 'decisions' as const, decision: item.key }
    const side = lines(renderSidebar(state, frameOf([asked, item]), 40, 14, COLOUR, NO_POINTER))
    expect(side).toContain('asking')
    expect(side).toContain('vps · tade')
    const card = lines(renderDecision(frameOf([asked, item]), item, 90, 24, COLOUR, NO_POINTER))
    expect(card).toContain('vps · tade › asking')
    expect(card).toContain('on vps: open its agent to answer it there')
    expect(card).not.toContain('hand it to Tade')
  })

  it('draws the chosen item in place of the agent while DECISIONS is open', () => {
    const state = { ...initialState(), side: 'decisions' as const, decision: 'asked:q1' }
    expect(lines(renderMain(state, frameOf([asked]), 90, 20, COLOUR, NO_POINTER))).toContain(
      'asks you',
    )
  })

  it('offers one press for every ticked approval, and the hand to Tade for all', () => {
    const items = folded()
    const state = {
      ...initialState(),
      side: 'decisions' as const,
      ticked: items.map((one) => one.key),
    }
    const drawn = lines(renderTicked(state, frameOf(items), 90, 20, COLOUR, NO_POINTER))
    expect(drawn).toContain('3 ticked')
    expect(drawn).toContain('Allow 1')
    expect(drawn).toContain('Hand all 3 to Tade')
  })
})

describe('how long', () => {
  it('says the fewest characters', () => {
    expect(waited(NOW - 30_000, NOW)).toBe('now')
    expect(waited(NOW - 14 * 60_000, NOW)).toBe('14m')
    expect(waited(NOW - 5 * 3_600_000, NOW)).toBe('5h')
    expect(waited(NOW - 72 * 3_600_000, NOW)).toBe('3d')
    expect(waited(null, NOW)).toBe('')
  })
})
