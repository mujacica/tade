import { stripTerminalSequences, visibleWidth } from '@earendil-works/pi-tui'
import { type Answered, decisionBrief, type Waiting, waitingItems } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { blocked, task } from '../../web/test/fixtures.ts'
import { handedLine, handedSays, waitingTasksOf } from '../src/decisions.ts'
import type { Frame } from '../src/frame.ts'
import { NO_DETAIL } from '../src/machines.ts'
import { initialState } from '../src/model.ts'
import { COLOUR } from '../src/skin.ts'
import { waitingItemsThere } from '../src/there.ts'
import { NO_POINTER } from '../src/ui.ts'
import {
  answeredSections,
  answeredWho,
  BOX_SAYS,
  CARD_MOST,
  DECISIONS_ACTIONS,
  decisionColumns,
  decisionSections,
  inboxHead,
  inboxWhose,
  ownedWords,
  renderDecision,
  renderTicked,
  waited,
  waitingAnswers,
  waitingGlyph,
  waitingTitle,
  waitingUnder,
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
  const red = task({
    id: 'sentry/red',
    checks: { state: 'fail', failed: ['tests'], missing: [], overridden: false },
  })
  const overruled = task({
    id: 'sentry/overruled',
    checks: { state: 'fail', failed: ['tests'], missing: [], overridden: true },
  })
  return waitingItems({
    tasks: waitingTasksOf([blocked(), red, overruled, task()]),
    now: NOW,
  })
}

const frameOf = (waiting: readonly Waiting[], over: Partial<Frame> = {}): Frame =>
  ({ now: NOW, waiting, ...over }) as unknown as Frame

describe('the projection’s rows, folded', () => {
  it('finds the approval and the red checks, and nothing in working work', () => {
    const items = folded()
    expect(items.map((one) => [one.task, one.kind])).toEqual([
      ['sentry/blocked', 'approval'],
      ['sentry/red', 'red'],
    ])
    expect(items[0]?.says).toBe('allow Bash: pnpm vitest run ./packages/web --reporter=dot')
  })

  it('offers allow and deny for an approval, and nothing for red', () => {
    const [approval, red] = folded()
    expect(waitingAnswers(approval!)).toEqual(['Allow', 'Deny'])
    expect(waitingAnswers(red!)).toEqual([])
    expect(waitingGlyph(approval!)).toBe('!')
    expect(waitingGlyph(red!)).toBe('✗')
  })
})

describe('handing to Tade', () => {
  it('names each item by its key, in Tade’s words, and the tools that settle them', () => {
    const says = handedSays([asked, ...folded().slice(0, 1)])
    expect(says).toContain('The person handed you these 2 from the Inbox')
    expect(says).toContain('[asked:q1] sentry/server-ui — asked: Which direction')
    expect(says).toContain('Options: A · a tile on the rail / B · a page of its own')
    expect(says).toContain('tade_proposal_decide')
  })

  it('makes a complete request as the person’s own line when Hand sends at once', () => {
    const said = handedLine([asked])
    expect(said).toContain('Please settle this Inbox item now:')
    expect(said).toContain('[asked:q1]')
    expect(said).toContain('Use the appropriate Tade tool')
    expect(said).not.toContain('Which direction')
    expect(said).not.toContain('The person handed you')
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

  it('says what each item asks, cut to the row, how long, and under it its project and agent', () => {
    const state = { ...initialState(), side: 'decisions' as const, decision: 'asked:q1' }
    const rows = renderSidebar(state, frameOf([asked]), 34, 12, COLOUR, NO_POINTER).rows
    const at = rows.findIndex((row) => plain(row).includes('Which direction'))
    expect(plain(rows[at] ?? '')).toMatch(/\? Which direction shou… 14m/)
    expect(plain(rows[at + 1] ?? '')).toMatch(/^ ▌ +sentry › server-ui +▕?$/)
    // The project in the colour where-you-are is said in.
    expect(rows[at + 1]).toContain(COLOUR.where('sentry › server-ui'))
  })

  it('titles a question Tade put by what it asks, never "Tade" twice', () => {
    const tade: Waiting = { ...asked, key: 'asked:q9', task: null, project: '' }
    expect(waitingTitle(tade)).toBe('Which direction should the Server desk take?')
    expect(waitingUnder(tade)).toBe('')
    const state = { ...initialState(), side: 'decisions' as const, decision: 'asked:q9' }
    const side = lines(renderSidebar(state, frameOf([tade]), 40, 12, COLOUR, NO_POINTER))
    expect(side).toContain('? Which direction should the… 14m')
    expect(side).not.toMatch(/Tade\s+Tade/)
    // One that asks nothing goes by its name, its project under it once.
    const red = folded()[1]!
    expect(waitingTitle(red)).toBe('red')
    expect(waitingUnder(red)).toBe('sentry')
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
        mine: false,
        said: null,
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
      ['NEEDS YOU', 2],
      ['RED CHECKS', 1],
      ['TADE DECIDED', 1],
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
    const drawn = renderDecision(frameOf([asked, next]), asked, 120, 24, COLOUR, NO_POINTER, 40)
    const rows = drawn.rows
    for (const row of rows) expect(visibleWidth(row)).toBe(120)
    const text = rows.map(plain)
    // UP NEXT takes the 40 it wants at the right, and the card the rest.
    const edge = 120 - 40 - 1
    expect(text.every((row) => row.slice(edge, edge + 1) === '│')).toBe(true)
    // The line between them is a divider to drag.
    expect(drawn.hits.some((hit) => hit.from === edge && hit.target.kind === 'divider')).toBe(true)
    const beside = text.map((row) => row.slice(edge))
    expect(beside.some((row) => row.includes('UP NEXT  1'))).toBe(true)
    expect(beside.some((row) => row.includes(next.task?.split('/')[1] ?? '—'))).toBe(true)
  })

  it('shares the pane: UP NEXT as wide as it wants, the card never under its least, nor drawn past CARD_MOST', () => {
    expect(decisionColumns(200, 43)).toEqual({ card: 156, drawn: CARD_MOST, next: 43 })
    // Dragged narrower than it can be read at, or wider than leaves the card its room.
    expect(decisionColumns(200, 5).next).toBe(30)
    expect(decisionColumns(120, 100)).toEqual({ card: 50, drawn: 50, next: 69 })
    // No room for both: it goes under the card.
    expect(decisionColumns(80, 43)).toEqual({ card: 80, drawn: 74, next: 0 })
  })

  it('puts what comes after it under the card where there is no room beside it', () => {
    const next = folded()[0]!
    const text = lines(renderDecision(frameOf([asked, next]), asked, 80, 40, COLOUR, NO_POINTER))
    expect(text).not.toContain('│')
    expect(text.indexOf('UP NEXT')).toBeGreaterThan(text.indexOf('Hand to Tade'))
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
    // Handing it to Tade is a door of its own, a button beside Later: never an answer.
    expect(text[doors]).toMatch(/Open agent {4}Hand to Tade {4}Later/)
    const hand = drawn.hits.find(
      (hit) => hit.target.kind === 'action' && hit.target.name === DECISIONS_ACTIONS.hand,
    )
    expect(hand?.row).toBe(doors)
    expect(text.some((row) => row.includes('hand it to Tade —'))).toBe(false)
    // The recommended one is the primary block; each answer presses its own pick.
    expect(drawn.rows[first]).toContain(COLOUR.button('A · a tile on the rail', 'primary'))
    const picks = drawn.hits.filter(
      (hit) => hit.target.kind === 'action' && hit.target.name.startsWith(DECISIONS_ACTIONS.pick),
    )
    // Its two options, and nothing modal after them: their own words are the box's.
    expect(new Set(picks.map((hit) => (hit.target as { name: string }).name)).size).toBe(2)
  })

  it('shows every word of a long option, wrapped in its button, never cut to "…"', () => {
    const long =
      'Only a 1–2 day spike on a WebSocket ingest transport (removes the $0.30/M Worker request, but only for our own collector or SDK)'
    const item: Waiting = { ...asked, options: ['Both, quiet first', long], recommended: 0 }
    const text = renderDecision(frameOf([item]), item, 74, 40, COLOUR, NO_POINTER).rows.map(plain)
    const card = text.join(' ').replace(/\s+/g, ' ')
    expect(card).toContain('our own collector or SDK)')
    expect(text.filter((row) => row.includes('…'))).toEqual([
      expect.stringContaining(BOX_SAYS.answer),
    ])
    const first = text.findIndex((row) => row.includes('2   Only a 1–2 day spike'))
    expect(first).toBeGreaterThan(0)
    // Its rest goes on under it, in the same button's column.
    expect(text[first + 1]).toMatch(/^ {7}\$0.30/)
  })

  it('shows Tade’s document brief and the keyed Accept and Reject responses', () => {
    const doc: Waiting = {
      ...asked,
      key: 'doc:unsampled/cheaper:/h/plan.md',
      kind: 'document',
      group: 'decide',
      task: 'unsampled/cheaper',
      project: 'unsampled',
      says: 'Read and decide',
      options: [],
      recommended: null,
      asked: null,
      brief: decisionBrief({
        documentSummary:
          'The cache is stale.\nRecommend B: rebuild nightly.\nDecide between A and B.',
      }),
    }
    expect(waitingAnswers(doc)).toEqual(['Accept', 'Reject'])
    const drawn = renderDecision(frameOf([doc]), doc, 90, 34, COLOUR, NO_POINTER)
    const text = drawn.rows.map(plain).join('\n')
    expect(text).toContain('Executive summary')
    expect(text).toContain('The cache is stale.')
    expect(text).toContain('Recommend B: rebuild nightly.')
    expect(text).toContain('Decide between A and B.')
    // The document first, then what to press, then what Tade read in it.
    expect(text.indexOf('plan.md')).toBeLessThan(text.indexOf('Accept'))
    expect(text.indexOf('Reject')).toBeLessThan(text.indexOf('Executive summary'))
    expect(text).toContain('Accept')
    expect(text).toContain('Reject')
    expect(text).toContain('¶ plan.md  Open ›')
    const picks = drawn.hits.filter(
      (hit) => hit.target.kind === 'action' && hit.target.name.startsWith(DECISIONS_ACTIONS.pick),
    )
    expect(new Set(picks.map((hit) => (hit.target as { name: string }).name)).size).toBe(2)
  })

  it('lists what was handed over with what a question is about, each opened by a press', () => {
    const path = '/h/.tade/projects/unsampled/documents/cheaper/options.md'
    const item: Waiting = { ...asked, aboutDocument: { task: 'unsampled/cheaper', path } }
    const frame = {
      ...frameOf([item]),
      inboxFiles: {
        key: item.key,
        files: [{ path: '/h/tour.mp4', name: 'tour.mp4', said: 'film' }],
        sources: ['source.zip'],
        said: '',
      },
    }
    const drawn = renderDecision(frame, item, 90, 30, COLOUR, NO_POINTER)
    const text = drawn.rows.map(plain)
    expect(text.some((row) => row.includes('¶ options.md  Open ›'))).toBe(true)
    const at = text.findIndex((row) => row.includes('¶ tour.mp4')) - 1
    expect(at).toBeGreaterThan(text.findIndex((row) => row.includes('B · a page of its own')))
    expect(text[at + 1]).toContain('¶ tour.mp4  film')
    expect(text[at + 2]).toContain('made from source.zip')
    expect(
      drawn.hits.find((hit) => hit.row === at + 1 && hit.target.kind === 'action')?.target,
    ).toEqual({
      kind: 'action',
      name: `${DECISIONS_ACTIONS.file}/h/tour.mp4`,
    })
  })

  it('links a document a question is about, to read it in the window', () => {
    const doc: Waiting = {
      ...asked,
      key: 'doc:unsampled/cheaper:/h/.tade/projects/unsampled/documents/cheaper/options.md',
      kind: 'document',
      task: 'unsampled/cheaper',
      project: 'unsampled',
    }
    const drawn = renderDecision(frameOf([doc]), doc, 90, 30, COLOUR, NO_POINTER)
    const text = drawn.rows.map(plain)
    const at = text.findIndex((row) => row.includes('¶ options.md  Open ›'))
    // Over the question: in view before a word is read, and never where it is.
    expect(at).toBeGreaterThanOrEqual(0)
    expect(at).toBeLessThan(text.findIndex((row) => row.includes('Which direction')))
    expect(text.join('\n')).not.toContain('/documents/')
    const link = drawn.hits.find((hit) => hit.row === at && hit.target.kind === 'file')
    expect(link?.target).toEqual({
      kind: 'file',
      path: '/h/.tade/projects/unsampled/documents/cheaper/options.md',
    })
    const doors = text.findIndex((row) => /Open agent {4}Hand to Tade/.test(row))
    expect(doors).toBeGreaterThanOrEqual(0)
    const targets = drawn.hits.filter((hit) => hit.row === doors).map((hit) => hit.target)
    expect(targets).toContainEqual({
      kind: 'action',
      name: `${DECISIONS_ACTIONS.agent}${doc.key}`,
    })
    expect(targets).not.toContainEqual({
      kind: 'action',
      name: `${DECISIONS_ACTIONS.open}${doc.key}`,
    })
  })

  it('names an HTML page by its title and who made it, to open rather than read', () => {
    const path = '/h/.tade/projects/unsampled/documents/cheaper/mock.html'
    const doc: Waiting = {
      ...asked,
      key: `doc:unsampled/cheaper:${path}`,
      kind: 'document',
      task: 'unsampled/cheaper',
      project: 'unsampled',
      pageTitle: 'Three ways to draw it',
    }
    const drawn = renderDecision(frameOf([doc]), doc, 90, 30, COLOUR, NO_POINTER)
    const text = drawn.rows.map(plain)
    const at = text.findIndex((row) => row.includes('¶ Three ways to draw it  Open ›'))
    expect(at).toBeGreaterThanOrEqual(0)
    expect(text[at + 1]).toContain('page · mock.html · by cheaper')
    expect(text.join('\n')).not.toMatch(/read it|summary/i)
    expect(drawn.hits.find((hit) => hit.row === at && hit.target.kind === 'file')?.target).toEqual({
      kind: 'file',
      path,
      page: true,
    })
  })

  it('leads with the question alone, and folds the rest under the answers until m', () => {
    const rest = `The mock is ready: project-side-mock.html. ${'It shows each agent with its buttons. '.repeat(8)}The end.`
    const item: Waiting = { ...asked, says: `${rest} Which one?`, asks: 'Which one?', more: rest }
    const frame = frameOf([item])
    const text = renderDecision(frame, item, 90, 40, COLOUR, NO_POINTER).rows.map(plain)
    const at = (said: string) => text.findIndex((row) => row.includes(said))
    expect(at('Which one?')).toBeLessThan(at('A · a tile on the rail'))
    expect(at('The mock is ready')).toBeGreaterThan(at('B · a page of its own'))
    expect(at('m More')).toBeGreaterThan(at('The mock is ready'))
    expect(at('The end.')).toBe(-1)
    const open = { ...frame, inboxMore: item.key }
    const all = renderDecision(open, item, 90, 40, COLOUR, NO_POINTER).rows.map(plain).join('\n')
    expect(all).toContain('The end.')
    expect(all).toContain('m Less')
    expect(waitingTitle(item)).toBe('Which one?')
  })

  it('draws a box for their own words under the answers, one row while nothing is typed', () => {
    const drawn = renderDecision(frameOf([asked]), asked, 90, 24, COLOUR, NO_POINTER)
    const text = drawn.rows.map(plain)
    const says = text.findIndex((row) => row.includes(BOX_SAYS.answer))
    expect(says).toBeGreaterThan(text.findIndex((row) => row.includes('B · a page of its own')))
    expect(says).toBeLessThan(text.findIndex((row) => row.includes('Open agent')))
    // A rule above and below it, and pressing it is the box's own target.
    expect(text[says - 1]).toMatch(/^ {3}─{10,}/)
    expect(text[says + 1]).toMatch(/^ {3}─{10,}/)
    const box = drawn.hits.filter(
      (hit) => hit.target.kind === 'action' && hit.target.name === DECISIONS_ACTIONS.box,
    )
    expect(new Set(box.map((hit) => hit.row))).toEqual(new Set([says - 1, says, says + 1]))
    expect(box.every((hit) => hit.typed === true)).toBe(true)
  })

  it('grows the box to the rows its editor drew, and says how to send while it has the keys', () => {
    const inboxBox = {
      key: asked.key,
      lines: [' first line of an answer', ' a second, after shift+enter'],
      rules: ['─'.repeat(10), '─'.repeat(10)] as const,
      caret: '',
      focused: true,
    }
    const drawn = renderDecision(
      { ...frameOf([asked]), inboxBox },
      asked,
      90,
      30,
      COLOUR,
      NO_POINTER,
    )
    for (const row of drawn.rows) expect(visibleWidth(row)).toBe(90)
    const text = drawn.rows.map(plain)
    const first = text.findIndex((row) => row.includes('first line of an answer'))
    expect(text[first + 1]).toContain('a second, after shift+enter')
    // Told to its agent, the answer may be read now, as the lane's own box says: the longest
    // form that fits the card, and here that is the shorter one.
    expect(text[first + 2]).toContain('enter sends · ctrl+enter now')
    expect(text.join('\n')).not.toContain(BOX_SAYS.answer)
    const wide = renderDecision(
      { ...frameOf([asked]), inboxBox },
      asked,
      200,
      30,
      COLOUR,
      NO_POINTER,
    ).rows.map(plain)
    expect(wide.join('\n')).toContain(
      'enter sends · ctrl+enter or ctrl+s now · shift+enter new line',
    )
    // With no agent to tell, there is no now to offer.
    const orchestrators = { ...asked, task: null }
    const theirs = renderDecision(
      { ...frameOf([orchestrators]), inboxBox },
      orchestrators,
      90,
      30,
      COLOUR,
      NO_POINTER,
    ).rows.map(plain)
    expect(theirs.join('\n')).toContain('enter sends · shift+enter new line')
    expect(theirs.join('\n')).not.toContain('ctrl+enter')
  })

  it('offers a box that hands anything but a question or a document to Tade', () => {
    const approval = folded().find((one) => waitingAnswers(one)[0] === 'Allow')!
    const text = lines(renderDecision(frameOf([approval]), approval, 90, 24, COLOUR, NO_POINTER))
    expect(text).toContain(BOX_SAYS.hand)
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
    expect(card).not.toContain('Hand to Tade')
    expect(card).not.toContain(BOX_SAYS.hand)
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
    expect(drawn).toContain('2 ticked')
    expect(drawn).toContain('Allow 1')
    expect(drawn).toContain('Hand all 2 to Tade')
  })
})

describe('the card’s thread and its undo', () => {
  const second: Waiting = {
    ...asked,
    key: 'asked:q2',
    rev: 'person:q2',
    says: 'Which colour for the rail?',
    options: ['amber', 'blue'],
    recommended: 1,
    asked: 'q2',
  }

  it('lists the same agent’s other questions under the answers, and the Y that takes their recommendations', () => {
    const text = lines(
      renderDecision(frameOf([asked, second]), asked, 90, 40, COLOUR, NO_POINTER),
    ).split('\n')
    const also = text.findIndex((row) => row.includes('Also from this agent · 1'))
    expect(also).toBeGreaterThan(text.findIndex((row) => row.includes('B · a page of its own')))
    expect(text[also + 1]).toMatch(/\? Which colour for the rail\?.*★ blue/)
    expect(text.some((row) => row.includes("Y Take Tade's 2 recommendations"))).toBe(true)
    expect(text.some((row) => row.includes('Y all 2'))).toBe(true)
    // One alone has no thread to draw.
    const alone = lines(renderDecision(frameOf([asked]), asked, 90, 40, COLOUR, NO_POINTER)).split(
      '\n',
    )
    expect(alone.some((row) => row.includes('Also from this agent'))).toBe(false)
  })

  it('says over the card an answer that is still being sent, and u to take it back', () => {
    const held = { said: 'A · a tile on the rail', sending: true, until: NOW + 5_000 }
    const text = lines(
      renderDecision(frameOf([second], { inboxHeld: held }), second, 90, 30, COLOUR, NO_POINTER),
    ).split('\n')
    expect(text.some((row) => /◌ A · a tile.*sending · u undo/.test(row))).toBe(true)
    const sent = lines(
      renderDecision(
        frameOf([second], {
          inboxHeld: { ...held, said: 'told sentry/server-ui', sending: false },
        }),
        second,
        90,
        30,
        COLOUR,
        NO_POINTER,
      ),
    ).split('\n')
    expect(sent.some((row) => /✓ told .*u hand it to Tade to undo/.test(row))).toBe(true)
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

describe('answered, as a history you can trust', () => {
  const one = (over: Partial<Answered>): Answered => ({
    key: 'asked:q',
    kind: 'asked',
    task: 'sentry/server-ui',
    says: 'Which?',
    answer: 'A',
    by: 'person',
    device: null,
    at: NOW - 60_000,
    mine: true,
    said: null,
    ...over,
  })
  const DAY = 24 * 3_600_000

  it('puts yours first, by day, and Tade’s own decisions in one counted section of their own', () => {
    const answered = [
      one({ key: 'a', answer: 'today’s' }),
      one({ key: 'b', answer: 'yesterday’s', at: NOW - DAY }),
      one({ key: 'c', answer: 'earlier', at: NOW - 3 * DAY }),
      ...Array.from({ length: 41 }, (_, at) =>
        one({ key: `p${at}`, kind: 'proposal', by: 'orchestrator', mine: false, answer: 'leave' }),
      ),
    ]
    const sections = answeredSections(answered, 60, COLOUR, NO_POINTER, NOW)
    expect(sections.map((s) => [s.label, s.count, s.note])).toEqual([
      ['ANSWERED', 3, 'today 1'],
      ['TADE DECIDED', 41, undefined],
    ])
    const rows = sections[0]!
      .rows(() => {
        throw new Error('no row')
      })
      .map((row) => plain(row.text))
    expect(
      rows.filter((row) => /^ {2}(Today|Yesterday|This week)/.test(row)).map((r) => r.trim()),
    ).toEqual(['Today 1', 'Yesterday 1', 'This week 1'])
    // Every one of Tade's is there to open, never cut to a newest few.
    const tade = sections[1]!.rows(() => {
      throw new Error('no row')
    })
    expect(tade.filter((row) => plain(row.text).includes('✓'))).toHaveLength(41)
  })

  it('says a decision Tade carried out on your words was yours, through Tade', () => {
    expect(answeredWho(one({ by: 'orchestrator', said: 'go with B' }))).toBe('you, through Tade')
    expect(answeredWho(one({ by: 'orchestrator', mine: false }))).toBe('Tade')
    expect(answeredWho(one({ device: 'abc' }))).toBe('a device')
  })
})

describe('handed to Tade, and back', () => {
  it('says on the row and the card who holds it', () => {
    const handed: Waiting = {
      ...asked,
      owner: 'orchestrator',
      group: 'tade',
      handed: { at: NOW - 3 * 60_000, said: 'only A, and ask me again in a week' },
    }
    expect(ownedWords(handed, NOW)).toBe('you handed it 3m ago')
    const card = lines(renderDecision(frameOf([handed]), handed, 100, 24, COLOUR, NO_POINTER))
    expect(card).toContain('with Tade: you handed it')
    expect(card).toContain('“only A, and ask me again in a week”')
    const back: Waiting = { ...asked, back: true }
    expect(ownedWords(back, NOW)).toBe('↺ back from Tade')
    expect(lines(renderDecision(frameOf([back]), back, 100, 24, COLOUR, NO_POINTER))).toContain(
      'back from Tade, unsettled · asks you',
    )
    const side = lines(
      renderSidebar(
        { ...initialState(), side: 'decisions' as const },
        frameOf([back]),
        40,
        12,
        COLOUR,
        NO_POINTER,
      ),
    )
    expect(side).toContain('↺ back from Tade')
  })
})
