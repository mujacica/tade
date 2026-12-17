import { stripTerminalSequences } from '@earendil-works/pi-tui'
import { type Waiting, waitingItems } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { blocked, task } from '../../web/test/fixtures.ts'
import { handedSays, waitingTasksOf } from '../src/decisions.ts'
import type { Frame } from '../src/frame.ts'
import { initialState } from '../src/model.ts'
import { COLOUR } from '../src/skin.ts'
import { NO_POINTER } from '../src/ui.ts'
import {
  decisionSections,
  renderDecision,
  renderTicked,
  sideToggle,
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
  it('draws no toggle where nothing waits, so an empty side is the side it was', () => {
    const state = initialState()
    expect(sideToggle(state, frameOf([]), 30, COLOUR, NO_POINTER, 3)).toBeNull()
    expect(lines(renderSidebar(state, frameOf([]), 30, 10, COLOUR, NO_POINTER))).not.toContain(
      'DECISIONS',
    )
  })

  it('draws the toggle with what waits and what is new, above the agents', () => {
    const side = lines(renderSidebar(initialState(), frameOf([asked]), 34, 10, COLOUR, NO_POINTER))
    expect(side.split('\n')[0]).toMatch(/AGENTS 0 {3}DECISIONS 1 ●1/)
    expect(side).toContain('AGENTS')
  })

  it('marks the tab you are on with a strip under it, and the other with the quiet rule', () => {
    const strip = (side: 'agents' | 'decisions') => {
      const state = { ...initialState(), side }
      const rows = renderSidebar(state, frameOf([asked]), 34, 10, COLOUR, NO_POINTER).rows
      return { labels: plain(rows[0] ?? ''), under: plain(rows[1] ?? ''), painted: rows[1] ?? '' }
    }
    const agents = strip('agents')
    const at = agents.labels.indexOf('AGENTS')
    const decisionsAt = agents.labels.indexOf('DECISIONS')
    // The heavy strip under AGENTS, exactly as wide as its label and count.
    expect(agents.under.slice(at, at + 'AGENTS 0'.length)).toBe('━'.repeat(8))
    expect(agents.under.slice(decisionsAt, decisionsAt + 9)).toBe('─'.repeat(9))
    // In the brand's amber, the same as the rail's bar.
    expect(agents.painted).toContain(COLOUR.signal('━━━━━━━━'))
    const decisions = strip('decisions')
    expect(decisions.under.slice(at, at + 8)).toBe('─'.repeat(8))
    expect(decisions.under.slice(decisionsAt, decisionsAt + 9)).toBe('━'.repeat(9))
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
  it('draws the chosen item with its answers, the one recommended, and what is next', () => {
    const next = folded()[1]!
    const card = lines(renderDecision(frameOf([asked, next]), asked, 90, 20, COLOUR, NO_POINTER))
    expect(card).toContain('Which direction should the Server desk take?')
    expect(card).toMatch(/1 {3}.*A · a tile on the rail.*recommended/)
    expect(card).toContain('Hand to Tade')
    expect(card).toContain('next  form · Fold or split?')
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
