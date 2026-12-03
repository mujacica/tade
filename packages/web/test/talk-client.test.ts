import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { StillDocument } from '../scripts/still-dom.ts'
import { toolNamed } from '../src/assets/glyphs.js'
import { applySnapshot, chatOf, emptyStore } from '../src/assets/store.js'
import { callDoing, doingBlock, doingOf } from '../src/assets/talk.js'
import type { ChatIn } from '../src/input.ts'
import { projector } from '../src/reading.ts'
import { input, NOW, reach, talk } from './fixtures.ts'

// The conversation with Tade drawn as the window's strip draws it — on the
// conversation's own screen and in the dock at the foot of every other, with
// one renderer — and the field that sends to it.
//
// **What a line is, is said by its mark and its colour, and never by colour
// alone**: `●` Tade's news, `◆` the orchestrator's answer, `✓` a call that
// worked, `✗` one that failed or something gone wrong, each in the tone the
// window paints it. So every case here asks the glyph, the tone class and the
// word a screen reader hears, in both places a line is drawn.
//
// In the stand-in document (`scripts/still-dom.ts`): the layout — whether the
// Send press is as tall as the field, whether the newest line is in view — is
// the browser harness's (`scripts/browser-desk.ts`).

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

/** The four a person asked to tell apart: news, a call that worked, one that failed, an answer. */
const FOUR: ChatIn[] = [
  line(0, { kind: 'tade', text: 'started tade/one: there was room for it' }),
  line(1, {
    kind: 'tool',
    tool: 'tade_plan',
    outcome: 'ok',
    call: { input: { project: 'tade', prompt: 'the agent on one' }, result: 'planned' },
  }),
  line(2, {
    kind: 'tool',
    tool: 'Bash',
    outcome: 'failed',
    call: { input: { command: 'git log --oneline' }, result: 'fatal: not a git repository' },
  }),
  line(3, { kind: 'reply', text: 'Successful tool calls now **show** what they returned.' }),
]

/** A store holding these lines, as a paired device reads them. */
function storeOf(lines: ChatIn[], over: Parameters<typeof talk>[0] = {}) {
  const store = emptyStore()
  const made = projector(input({ talk: talk({ lines, ...over }), reach: reach() }), NOW)
  expect(applySnapshot(store, made.snapshot())).toBeNull()
  return store
}

describe('the field, while Tade answers', () => {
  it('names the call in flight in words, with the whole of what it was handed', () => {
    expect(callDoing('Read', '~/.tade/…/NAMES.md')).toBe('Reading ~/.tade/…/NAMES.md')
    expect(callDoing('tade_task_create', 'tade · away-orchestrator')).toBe('Creating a task')
    expect(callDoing('Bash', '"git log --oneline -20" · "Show history"')).toBe(
      'Running git log --oneline -20 · Show history',
    )
    expect(callDoing('tade_steer', 'tade/one · "and the dock"')).toBe(
      'Steering tade/one · and the dock',
    )
    // Never cut: a brief of a hundred words is a hundred words on the line.
    const long = Array.from({ length: 100 }, (_, n) => `word${n}`).join(' ')
    expect(callDoing('Bash', `"${long}"`)).toBe(`Running ${long}`)
    expect(callDoing('tade_deps_check', null)).toBe('Using deps check')
    expect(doingOf([line(1, { kind: 'reply', text: 'so', streaming: true })])).toBe(
      'Writing its answer…',
    )
    expect(doingOf([])).toBe('Thinking…')
    expect(doingOf([], { whose: 'you' })).toBe('Thinking… for you, at the machine')
    expect(toolNamed('tade_proposal_decide')).toBe('proposal decide')
  })
})

describe('a command of many lines, while Tade runs it', () => {
  const running = (input: unknown) =>
    line(5, {
      kind: 'tool',
      tool: 'Bash',
      outcome: 'running',
      call: { input, result: null as unknown as string },
    })

  it('takes a brief too long for a row into the box, and leaves a short one on the line', () => {
    const long = `echo ${'x'.repeat(400)}`
    const lines = chatOf(storeOf([...FOUR, running({ command: long })]))
    expect(doingBlock(lines)).toBe(`command: ${long}`)
    expect(doingOf(lines)).toBe('Running…')
    const short = chatOf(storeOf([...FOUR, running({ command: 'git status' })]))
    expect(doingBlock(short)).toBe('')
    expect(doingOf(short)).toBe('Running git status…')
    // Nothing running, nothing in a box.
    expect(doingBlock(chatOf(storeOf(FOUR)))).toBe('')
  })
})
