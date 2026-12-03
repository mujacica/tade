import { withoutCredentials } from '@tade/web'
import { describe, expect, it } from 'vitest'
import type { FarFrame, FarMessage, FarWhole } from '../../src/far.ts'
import type { ActionsView, Frame } from '../../src/frame.ts'
import type { AttachedFace } from '../../src/heart.ts'
import { type AgentPane, type AppState, initialState } from '../../src/model.ts'
import type { PanelInputs } from '../../src/panels.ts'
import { PLAIN } from '../../src/skin.ts'
import { emptyTranscript, type Transcript } from '../../src/transcript.ts'
import type { Subject } from '../../src/wire/context.ts'
import { FarFaces, ON_A_PHONE } from '../../src/wire/far-faces.ts'

// Every place of what a phone's full view is sent that can hold what a lane
// printed, a terminal shows or a conversation holds, each with a key of its
// own in it: none of them may reach the phone, and what the phone acts with
// may not be touched. The keys are made up, and shaped like nothing, so what
// takes them out is that Tade knows them.

/** A made-up key for one place, and the word each has before it, which must still arrive. */
const keyIn = (place: string) => `madeup${place}zq9x8w7v6`
const PLACES = [
  'Screen',
  'Orchestrator',
  'Terminal',
  'Find',
  'Split',
  'SplitTerminal',
  'SplitFind',
  'HeldPane',
  'HeldTerminal',
  'ThereScreen',
  'Tail',
  'CheckSaid',
  'ThereTail',
  'Detail',
  'Input',
  'Result',
  'Progress',
  'Reply',
  'News',
  'Problem',
  'Routed',
  'Suggested',
  'Notice',
  'Flash',
  'TalkResult',
  'Approval',
  'ThereApproval',
  'ChatFirst',
  'ChatRow',
] as const
type Place = (typeof PLACES)[number]
/** What was printed in one place. */
const printed = (place: Place) => `at${place} ${keyIn(place)} end`

function actions(tail: Place, said: Place): ActionsView {
  return {
    task: 'app/refunds',
    checks: [{ id: 'tests', state: 'failed', tail: [printed(tail)], summary: printed(said) }],
  } as unknown as ActionsView
}

function conversation(result: Place): Transcript {
  return {
    ...emptyTranscript(),
    // Kept by the words themselves, so a key could cross as a name.
    heard: { [printed('News')]: 3 },
    entries: [
      {
        kind: 'tool',
        id: 'call-1',
        tool: 'bash',
        detail: printed('Detail'),
        input: { command: printed('Input') },
        state: 'ok',
        result: printed(result),
        progress: printed('Progress'),
        at: 1,
      },
      { kind: 'said', text: printed('Reply'), streaming: false, by: 'orchestrator', at: 2 },
      { kind: 'tade', text: printed('News'), at: 3 },
      { kind: 'problem', text: printed('Problem'), at: 4 },
      { kind: 'routed', text: printed('Routed'), at: 5 },
      { kind: 'suggestion', text: 'ask', ask: printed('Suggested'), at: 6 },
      { kind: 'you', text: 'what is madeupYours12345', images: [], at: 7, from: 'you' },
    ],
  }
}

const pane = (summary: Place) =>
  ({
    task: 'app/refunds',
    approval: { tool: 'bash', summary: printed(summary), id: 'ask-1' },
    lanes: [],
  }) as unknown as AgentPane

function facts(): Partial<Frame> {
  return {
    screen: printed('Screen'),
    orchestrator: printed('Orchestrator'),
    terminal: {
      screen: printed('Terminal'),
      find: { lines: ['first', printed('Find')], line: 1, query: 'end' },
    },
    splitScreen: printed('Split'),
    splitTerminal: {
      screen: printed('SplitTerminal'),
      find: { lines: [printed('SplitFind')], line: 0, query: 'end' },
    },
    held: new Map([
      ['pane', { lane: 'app/refunds/agent', lines: ['a', printed('HeldPane')], at: 2, asked: 2 }],
      ['terminal', { lane: 'term/1', lines: [printed('HeldTerminal'), 'b'], at: 2, asked: 2 }],
    ]),
    remoteScreen: {
      task: 'app/x',
      lines: [printed('ThereScreen')],
      at: 1,
      above: 0,
      why: null,
    },
    actions: actions('Tail', 'CheckSaid'),
    side: {
      machine: 'vps',
      project: 'app',
      there: { panes: [pane('ThereApproval')], actions: actions('ThereTail', 'ThereTail') },
      said: null,
    } as unknown as Frame['side'],
    talk: {
      machine: 'vps',
      transcript: conversation('TalkResult'),
      missed: null,
      says: { said: '', tone: 'hint' },
    },
    // A key a person sees and edits in Settings is the setting itself.
    bindings: { open: 'ctrl+k' },
  }
}

const inputs = (): PanelInputs => ({
  chatRows: [{ key: 'c', kind: 'closed', name: 'x', cwd: '~', at: 1, first: printed('ChatRow') }],
  // The file a person is editing: cleaned, saving it would write the `…` over the key.
  text: [`KEY ${keyIn('Screen')}`],
})

/** What a phone is sent of that window, and a way to make it look again. */
function phone(known: () => readonly string[], drawn: string[] = []) {
  const sent: FarMessage[] = []
  let cleaned = 0
  let state: AppState = {
    ...initialState(),
    panes: [pane('Approval')],
    panel: { kind: 'chats', index: 0, scroll: 0, following: true, busy: false, error: null },
    transcript: conversation('Result'),
    notice: printed('Notice'),
    flash: { text: printed('Flash'), at: 1 },
  }
  const held = facts()
  const subject: Subject = {
    facts: () => held,
    panel: () => ({
      chats: {
        looking: false,
        rows: [
          { key: 'c', kind: 'closed', name: 'x', cwd: '~', at: 1, first: printed('ChatFirst') },
        ],
        problems: [],
      },
    }),
    inputs,
  }
  const face: AttachedFace = {
    capabilities: ON_A_PHONE,
    get state() {
      return state
    },
    put: (next) => {
      state = next
    },
    as: (fn) => fn(),
    detach: () => {},
  }
  const far = new FarFaces({
    attach: () => face,
    subjects: () => [subject],
    skin: PLAIN,
    targets: () => {
      throw new Error('nothing is done here')
    },
    send: (_device, message) => sent.push(message),
    front: () => null,
    watch: () => {},
    screen: () => null,
    known,
    scrub: (text, asDrawn) => {
      cleaned += 1
      if (asDrawn) drawn.push(text)
      return withoutCredentials(text, known())
    },
    keys: () => ({ bindings: {} }),
    now: () => 0,
  })
  far.look('phone', { columns: 80, rows: 24, rev: null })
  return { far, sent, cleaned: () => cleaned }
}

const all = () => PLACES.map(keyIn)

describe('what a phone’s full view is sent, cleaned of keys', () => {
  const whole = phone(all).sent[0] as FarWhole
  const text = JSON.stringify(whole)

  it.each(PLACES)('no key out of %s', (place) => {
    // The file being edited holds one on purpose: it is looked at apart.
    const shown = JSON.stringify({
      ...whole,
      frame: { ...whole.frame, inputs: { chatRows: whole.frame.inputs?.chatRows } },
    })
    expect(shown).not.toContain(keyIn(place))
    // Cleaned rather than lost — but a call's input, which nothing draws.
    if (place !== 'Input') expect(text).toContain(`at${place} … end`)
  })

  it('leaves what the phone acts with, and what a person wrote, as they were', () => {
    const frame = whole.frame as FarFrame
    const held = new Map(frame.held as [string, { lane: string; lines: string[] }][])
    expect(held.get('pane')?.lane).toBe('app/refunds/agent')
    expect(held.get('pane')?.lines, 'a line for each line').toEqual(['a', 'atHeldPane … end'])
    expect(whole.heart.panes[0]?.approval?.id).toBe('ask-1')
    expect(frame.inputs?.text).toEqual([`KEY ${keyIn('Screen')}`])
    expect(text).toContain('what is madeupYours12345')
  })

  it('cleans a terminal’s rows as rows it wrapped, and no words or command as that', () => {
    const drawn: string[] = []
    phone(all, drawn)
    const asked = drawn.join(' ')
    expect(PLACES.filter((place) => asked.includes(keyIn(place)))).toEqual([
      'Screen',
      'Orchestrator',
      'Terminal',
      'Find',
      'Split',
      'SplitTerminal',
      'SplitFind',
      'HeldPane',
      'HeldTerminal',
      'ThereScreen',
    ])
  })

  it('cleans what moved, and nothing again that did not', () => {
    const one = phone(all)
    const first = one.cleaned()
    for (let n = 0; n < 5; n += 1) one.far.make()
    expect(one.cleaned(), 'cleanings for five more frames of the same').toBe(first)
    expect(one.sent, 'and nothing is sent for them').toHaveLength(1)
  })

  it('cleans everything again for a key Tade has just been given', () => {
    let known: readonly string[] = []
    const one = phone(() => known)
    expect(JSON.stringify(one.sent)).toContain(keyIn('HeldPane'))
    known = all()
    one.far.make()
    expect(one.sent).toHaveLength(2)
    expect(JSON.stringify(one.sent[1])).not.toContain(keyIn('HeldPane'))
    expect(JSON.stringify(one.sent[1])).toContain('atHeldPane … end')
  })

  it('keeps a line for each line where a key runs over several', () => {
    const key = 'firstlineofone\nsecondlineofone'
    expect(withoutCredentials(`a\n${key}\nb`, [key])).toBe('a\n…\n…\nb')
  })
})
