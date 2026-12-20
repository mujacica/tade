import { PREVIEW_MAX, resultPreview } from '@tade/core/pure'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { StillDocument } from '../scripts/still-dom.ts'
import { applySnapshot, chatOf, emptyStore } from '../src/assets/store.js'
import type { ChatIn } from '../src/input.ts'
import { projector } from '../src/reading.ts'
import { input, NOW, reach, talk } from './fixtures.ts'

// The conversation with Tade as a page is sent it: each call with the one line
// the window's strip draws under it, said by `@tade/core`'s own preview, so the
// page reads what the window reads. How the page draws it is
// `desk-talk-page.test.ts`; how it lays out in a browser, `scripts/browser-desk-talk.ts`.

const was = {
  document: Reflect.get(globalThis, 'document'),
  raf: Reflect.get(globalThis, 'requestAnimationFrame'),
}
let doc: StillDocument

beforeEach(() => {
  doc = new StillDocument()
  Object.defineProperty(globalThis, 'document', { value: doc, configurable: true, writable: true })
  // A frame is drawn at once: what follows the newest line waits on one.
  Reflect.set(globalThis, 'requestAnimationFrame', (run: (at: number) => void) => {
    run(0)
    return 0
  })
})

afterEach(() => {
  Object.defineProperty(globalThis, 'document', {
    value: was.document,
    configurable: true,
    writable: true,
  })
  Reflect.set(globalThis, 'requestAnimationFrame', was.raf)
})

/** One line of the conversation, as the window hands it over. */
function line(n: number, over: Partial<ChatIn>): ChatIn {
  const at = Date.parse('2026-10-08T14:00:00.000Z') + n * 1000
  return {
    id: `${new Date(at).toISOString()}#0`,
    at,
    kind: 'tade',
    from: '',
    text: '',
    tool: '',
    outcome: '',
    call: null,
    streaming: false,
    ...over,
  }
}

/** A store holding these lines, as a paired device reads them. */
function storeOf(lines: ChatIn[], over: Parameters<typeof talk>[0] = {}) {
  const store = emptyStore()
  const made = projector(input({ talk: talk({ lines, ...over }), reach: reach() }), NOW)
  expect(applySnapshot(store, made.snapshot())).toBeNull()
  return store
}

describe('what a call answered, in its one line', () => {
  const answered = (tool: string, outcome: ChatIn['outcome'], result: string | null) =>
    chatOf(storeOf([line(1, { kind: 'tool', tool, outcome, call: { input: {}, result } })]))[0]
      ?.call?.preview

  it('is the window’s own preview: a record by what identifies it, a table by its count', () => {
    const made = JSON.stringify({ id: 'tade/one', status: 'working' }, null, 2)
    expect(answered('tade_task_create', 'ok', made)).toBe(resultPreview(made, 'tade_task_create'))
    expect(answered('tade_task_create', 'ok', made)).toBe('tade/one · working')
    const rows = '[{"project":"web","n":12},{"project":"api","n":3}]'
    expect(answered('mcp_unsampled_query_run', 'ok', rows)).toBe('2 rows · project, n')
  })

  it('is a failure’s one sentence, and nothing while it runs or where it answered nothing', () => {
    const envelope = 'answered 400: {"error":{"message":"the query timed out"}}'
    expect(answered('Bash', 'failed', envelope)).toBe('the query timed out')
    expect(answered('Bash', 'running', null)).toBeNull()
    expect(answered('Bash', 'ok', '')).toBeNull()
  })

  it('is cut where the window cuts it, after it was cleaned', () => {
    const long = `${'word '.repeat(60)}end`
    const said = answered('Bash', 'ok', long) ?? ''
    expect(said.length).toBe(PREVIEW_MAX)
    expect(said.endsWith('…')).toBe(true)
    // A path is taken out before anything is cut, as every line a page is sent.
    expect(answered('Bash', 'ok', 'wrote /Users/someone/secret/plan.md')).not.toContain('/Users')
  })
})
