import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Arm } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { initialState } from '../../src/model.ts'
import type { ThinkerEvent } from '../../src/transcript.ts'
import type { Thinker, Wiring, WorkerImageFile } from '../../src/wire/context.ts'
import { Orchestrator, type OrchestratorDeps } from '../../src/wire/orchestrator.ts'

// What a message from a device brings with it: a picture handed to the model as
// one, a file named by its path, and both there for an agent the turn starts.

const ARM: Arm = { how: 'owner', device: 'phone', theirs: true }

function talking(busy = false) {
  const asked: { text: string; images: readonly WorkerImageFile[] }[] = []
  let heard: (event: ThinkerEvent) => void = () => {}
  const moved: number[] = []
  const thinker: Thinker = {
    ask: async () => '',
    askFrom: async (text, _arm, images = []) => {
      asked.push({ text, images })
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
      config: { surfaces: { voice: { speak: false, muted: true } }, orchestrator: {} },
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
    moved: () => moved.push(1),
    voice: { speakChunk: () => {}, speakMessage: () => {}, flushSpeech: () => {} },
  } as unknown as OrchestratorDeps
  const one = new Orchestrator(wire, deps)
  one.attach(thinker)
  return { one, asked, moved, say: (event: ThinkerEvent) => heard(event) }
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

  it('tells what draws it as it is written that it moved, for its line and for each piece', () => {
    const { one, moved, say } = talking()
    one.remoteSaid('hello', 'phone', { key: 'k'.repeat(16) })
    say({ type: 'delta', text: 'hi' })
    expect(moved).toHaveLength(2)
  })
})
