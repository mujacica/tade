import { describe, expect, it } from 'vitest'
import { READ_ANSWER_MOST } from '../src/client.ts'
import { placeViewOf } from '../src/conformance.ts'
import { ClientFrame, MAX_FRAME, ServerFrame } from '../src/frames.ts'
import {
  fitPlaceView,
  PlaceView,
  READ_MOST,
  READS,
  ReadAsk,
  VIEW_LINES,
  VIEW_TURNS,
  VIEW_WIDTH,
  VIEW_WORDS,
  type ViewTurn,
} from '../src/place.ts'

// A look at one agent of a laptop, cut to a frame (`fitPlaceView`): what does
// not fit is cut from the oldest turns and the top of the screen and counted,
// never dropped in silence, and what comes out is always one the schema reads.

const size = (one: PlaceView) => new TextEncoder().encode(JSON.stringify(one)).length

const turn = (id: number, text: string): ViewTurn => ({
  id: String(id),
  at: null,
  kind: 'reply',
  text,
  tool: null,
  brief: null,
  outcome: null,
  more: false,
})

function big(turns: number, words: number, lines: number): PlaceView {
  const view = placeViewOf('shop/a')
  return {
    ...view,
    screen: view.screen && {
      ...view.screen,
      lines: Array.from({ length: lines }, (_, i) => `row ${i} ${'z'.repeat(VIEW_WIDTH + 10)}`),
    },
    conversation: view.conversation && {
      ...view.conversation,
      turns: Array.from({ length: turns }, (_, i) => turn(i, 'w'.repeat(words))),
    },
  }
}

describe('a look, fitted to a frame', () => {
  it('leaves one that fits as it was', () => {
    const view = placeViewOf('shop/a')
    expect(fitPlaceView(view, 64 * 1024)).toEqual(view)
  })

  it('holds it to the caps, and counts every turn and row it cut', () => {
    const fitted = fitPlaceView(big(VIEW_TURNS + 3, VIEW_WORDS + 50, VIEW_LINES + 6), 10_000_000)
    expect(() => PlaceView.parse(fitted)).not.toThrow()
    expect(fitted.conversation?.turns).toHaveLength(VIEW_TURNS)
    expect(fitted.conversation?.more).toBe(3)
    expect(fitted.conversation?.turns?.[0]?.id).toBe('3')
    expect(fitted.conversation?.turns?.[0]?.text).toHaveLength(VIEW_WORDS)
    expect(fitted.conversation?.turns?.[0]?.more).toBe(true)
    expect(fitted.screen?.lines).toHaveLength(VIEW_LINES)
    expect(fitted.screen?.above).toBe(6)
    expect(fitted.screen?.cut).toBe(VIEW_LINES)
    expect(fitted.screen?.lines[0]).toMatch(/^row 6 /)
  })

  it('fits a frame by the oldest turns first, then the top of the screen, saying how many', () => {
    const most = 20_000
    const view = big(VIEW_TURNS, VIEW_WORDS, VIEW_LINES)
    const fitted = fitPlaceView(view, most)
    expect(size(fitted)).toBeLessThanOrEqual(most)
    expect(() => PlaceView.parse(fitted)).not.toThrow()
    const kept = fitted.conversation?.turns ?? []
    // The newest turn is kept, and every turn not sent is counted.
    expect(kept.at(-1)?.id).toBe(String(VIEW_TURNS - 1))
    expect((fitted.conversation?.more ?? 0) + kept.length).toBe(VIEW_TURNS)
    // Too small for any turn: the screen gives up its top rows, counted too.
    const tiny = fitPlaceView(view, 4_000)
    expect(size(tiny)).toBeLessThanOrEqual(4_000)
    expect(tiny.conversation?.turns).toEqual([])
    expect(tiny.conversation?.more).toBe(VIEW_TURNS)
    expect((tiny.screen?.above ?? 0) + (tiny.screen?.lines.length ?? 0)).toBe(VIEW_LINES)
  })

  it('sends no turns where the asker said it holds them, and nothing of a task not there', () => {
    const view = placeViewOf('shop/a')
    const held = {
      ...view,
      conversation: view.conversation && { ...view.conversation, turns: null },
    }
    expect(fitPlaceView(held, 1_000).conversation?.turns).toBeNull()
    const gone: PlaceView = {
      task: 'shop/z',
      here: false,
      screen: null,
      why: 'not here',
      conversation: null,
      unread: null,
    }
    expect(fitPlaceView(gone, 1_000)).toEqual(gone)
  })
})

describe('a read of a place, by name', () => {
  it('is one of a closed table, and its answer fits a frame with the frame around it', () => {
    expect(READ_ANSWER_MOST).toBe(READ_MOST)
    expect(READ_MOST + 1024).toBeLessThanOrEqual(MAX_FRAME)
    const ask = { name: 'work', task: 'shop/a', n: null, query: 'limit=100' }
    expect(ReadAsk.parse(ask)).toEqual(ask)
    expect(() => ReadAsk.parse({ ...ask, name: 'pair' })).toThrow()
    expect(() => ReadAsk.parse({ ...ask, path: '/api/devices' })).toThrow()
    expect(READS).toEqual([
      'work',
      'work text',
      'work find',
      'documents',
      'document piece',
      'document tile',
      'document small',
      'document file',
      'document captions',
      'document versions',
      'document version',
      'document files',
      'todos',
      'commits',
      'hunks',
      'settings',
      'places',
      'threads',
      'thread',
      // A picture said with a message, by its id, never a path (`attachments.ts`).
      'attachment',
      // What was said in the threads, and the ones last active in (`threadModels`).
      'thread search',
      'recent threads',
      'channel',
      'mentions',
      'unread threads',
      'catch up',
      // Settings' card pages, each the JSON its away route answers a look with (`cards`).
      'accounts',
      'projects',
      // A file in a checkout from its top, by its path inside it (`sides`).
      'file',
      // One group's own Settings page, its rows pressed through `set` (`groupPages`).
      'group',
      // One agent's menu as its window builds it, each press a verb (`menus`).
      'menu',
      // What a project's work has come to: reviews, checks, a log, findings, a commit (`trees`).
      'tree',
      // What the agents used over a window, grouped, as the Spend panel folds it (`usage`).
      'usage',
      // The machine's terminals as cleaned rows, and one's lines further back (`shells`).
      'shells',
      'shell lines',
      // The rest of what a device reads of the machine (`pages.ts`), each behind its own capability.
      'plain',
      'notes',
      'skills',
      'answer',
      'chat find',
      'chat page',
      'said find',
      'lists',
      'devices',
      'shares',
      'roots',
      'comments',
      // One background job opened, by its id (`jobOpen`).
      'job',
      // A document's links, its own bytes, and where a copied link goes.
      'document share',
      'document download',
      'link address',
      // A gate's looks at a task's work, and one of a look's pictures.
      'gate looks',
      'gate picture',
    ])
    const body = 'x'.repeat(READ_MOST)
    const answer = { t: 'readed', id: 'd1', body, refused: null }
    expect(JSON.stringify(ServerFrame.parse(answer)).length).toBeLessThanOrEqual(MAX_FRAME)
    expect(ClientFrame.parse(answer)).toEqual(answer)
    expect(() => ClientFrame.parse({ ...answer, body: `${body}x` })).toThrow()
  })
})
