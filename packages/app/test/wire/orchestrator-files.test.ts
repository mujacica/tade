import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { Arm } from '@tade/core'
import { describe, expect, it, vi } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { attachable, handedToModel } from '../../src/images.ts'
import { initialState } from '../../src/model.ts'
import type { ThinkerEvent } from '../../src/transcript.ts'
import type { Thinker, Wiring, WorkerImageFile } from '../../src/wire/context.ts'
import { Orchestrator, type OrchestratorDeps } from '../../src/wire/orchestrator.ts'

// What a message from a device brings with it: a picture handed to the model as
// one, a file named by its path, and both there for an agent the turn starts.

const ARM: Arm = { how: 'owner', device: 'phone', theirs: true }

function talking(busy = false) {
  const asked: { text: string; images: readonly WorkerImageFile[]; message?: string }[] = []
  const local: string[] = []
  let heard: (event: ThinkerEvent) => void = () => {}
  const moved: number[] = []
  const waiting: (() => void)[] = []
  const thinker: Thinker = {
    ask: async (text) => {
      local.push(text)
      return ''
    },
    askFrom: async (text, _arm, images = [], began = () => {}, as = {}) => {
      const message = as.message?.()
      asked.push({ text, images, ...(message === undefined ? {} : { message }) })
      if (busy) waiting.push(began)
      else began()
    },
    busy: () => busy,
    onEvent: (listener) => {
      heard = listener
      return () => {}
    },
  }
  let state = initialState()
  const wire = {
    opts: {
      config: { surfaces: { web: {} }, orchestrator: {} },
      client: { recallAll: () => [] },
    },
    get state() {
      return state
    },
    put: (next: typeof state) => {
      state = next
    },
    now: () => 1_000 + moved.length,
    draw: () => {},
  } as unknown as Wiring
  const deps = {
    anchored: (next: typeof state) => next,
    remember: () => {},
    moved: () => moved.push(1),
    voice: { speakChunk: () => {}, speakMessage: () => {}, flushSpeech: () => {} },
  } as unknown as OrchestratorDeps
  const one = new Orchestrator(wire, deps)
  one.attach(thinker)
  return {
    one,
    asked,
    local,
    moved,
    set: (next: typeof state) => {
      state = next
    },
    state: () => state,
    say: (event: ThinkerEvent) => heard(event),
    /** The turn before the one that waited is over, and the waiting one begins. */
    begin: () => {
      for (const began of waiting.splice(0)) began()
    },
    entries: () => state.transcript.entries,
  }
}

function files() {
  const dir = tmp('tade-files-')
  const picture = join(dir, 'shot.png')
  const notes = join(dir, 'notes.txt')
  writeFileSync(picture, 'png')
  writeFileSync(notes, 'words')
  return { picture, notes }
}

describe('a message from a device', () => {
  it('hands its picture to the model, and names a file by its path below the words', async () => {
    const { one, asked } = talking()
    const { picture, notes } = files()
    await one.askRemote('what are these?', ARM, [picture, notes])
    expect(asked[0]?.text).toBe(`what are these?\n\n[file: ${notes}]`)
    expect(asked[0]?.images.map((each) => [each.path, each.mimeType])).toEqual([
      [picture, 'image/png'],
    ])
    await one.askRemote('and this', ARM)
    expect(asked[1]).toEqual({ text: 'and this', images: [] })
  })

  it('has its files there for an agent that turn starts, and for none after it', async () => {
    const { one, say } = talking()
    const { picture } = files()
    await one.askRemote('start one on this', ARM, [picture])
    expect(one.attached()).toEqual([picture])
    say({ type: 'delta', text: 'ok' })
    expect(one.attached()).toEqual([picture])
    say({ type: 'idle' })
    expect(one.attached()).toEqual([])
  })

  it('leaves the turn in flight its own files where it waits behind one', async () => {
    const { one } = talking(true)
    const { picture } = files()
    await one.askRemote('after that', ARM, [picture])
    expect(one.attached()).toEqual([])
  })

  it('has its files there once the turn it waited for is over and its own begins', async () => {
    const { one, say, begin } = talking(true)
    const { picture } = files()
    await one.askRemote('after that', ARM, [picture])
    say({ type: 'idle' })
    begin()
    expect(one.attached()).toEqual([picture])
    say({ type: 'idle' })
    expect(one.attached()).toEqual([])
  })

  it('keeps its key and its pictures when its line moves down to where its turn begins', async () => {
    const { one, say, begin, entries } = talking(true)
    const { picture } = files()
    const key = 'k'.repeat(16)
    one.remoteSaid('after that', 'phone', { key, images: [picture] })
    expect(entries().at(-1)).toMatchObject({ waits: true, key, images: [picture] })
    await one.askRemote('after that', ARM, [picture])
    say({ type: 'delta', text: 'the answer before it' })
    say({ type: 'idle' })
    begin()
    expect(entries().filter((entry) => entry.kind === 'you')).toHaveLength(1)
    expect(entries().at(-1)).toMatchObject({ kind: 'you', key, images: [picture] })
    expect(entries().at(-1)).not.toHaveProperty('waits')
  })

  it('sends a hand-over as the person’s line without clearing the composer', async () => {
    const { one, local, entries, set, state } = talking()
    set({
      ...initialState(),
      dictation: 'half a thought',
      orchestratorDraft: 'half a thought',
      attached: ['/tmp/unsent.png'],
    })
    one.hand('Please settle this Inbox item now.')
    await vi.waitFor(() => expect(local).toHaveLength(1))
    expect(local[0]).toContain('Please settle this Inbox item now.')
    expect(
      entries().some(
        (one) => one.kind === 'you' && one.text === 'Please settle this Inbox item now.',
      ),
    ).toBe(true)
    expect(one.attached()).toEqual([])
    expect(state().dictation).toBe('half a thought')
    expect(state().orchestratorDraft).toBe('half a thought')
    expect(state().attached).toEqual(['/tmp/unsent.png'])
  })

  it('keeps hand-over material under Tade’s heading, not the person’s', async () => {
    const { one, asked } = talking()
    await one.askRemote(
      'Please settle this Inbox item now.',
      ARM,
      [],
      undefined,
      '1. [asked:q1] outside words',
    )
    const message = asked[0]?.message ?? ''
    expect(message).toContain('Since you last heard from Tade:')
    expect(message).toContain('1. [asked:q1] outside words')
    expect(message).toContain('What they said:\nPlease settle this Inbox item now.')
    expect(message.split('What they said:\n').at(-1)).not.toContain('outside words')
  })

  it('tells what draws it as it is written that it moved, for its line and for each piece', () => {
    const { one, moved, say } = talking()
    one.remoteSaid('hello', 'phone', { key: 'k'.repeat(16) })
    say({ type: 'delta', text: 'hi' })
    expect(moved).toHaveLength(2)
  })
})

describe('a question asked in a thread with files', () => {
  it('hands the model its picture and names any other file by its path', () => {
    const { picture, notes } = files()
    const handed = handedToModel('what is this?', [picture, notes])
    expect(handed.images.map((one) => one.path)).toEqual([picture])
    expect(handed.words).toBe(`what is this?\n\n[file: ${notes}]`)
    expect(handedToModel('', [notes]).words).toBe(`[file: ${notes}]`)
    expect(handedToModel('words', []).words).toBe('words')
  })

  it('takes any file that is there to attach, and no folder and nothing gone', () => {
    const { notes } = files()
    expect(attachable(notes)).toBe(true)
    expect(attachable(dirname(notes))).toBe(false)
    expect(attachable(`${notes}.gone`)).toBe(false)
  })
})
