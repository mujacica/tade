import { describe, expect, it } from 'vitest'
import { PLAIN } from '../src/skin.ts'
import {
  type AskedLine,
  emptyTranscript,
  fromThinker,
  lastWords,
  threadAsked,
  withEarlier,
} from '../src/transcript.ts'
import { transcriptLines } from '../src/transcript-view.ts'

// A question asked in a thread, as the conversation of the orchestrator it went to draws it: where
// and by whom over the words, once, pressed to open the thread — and the same read back.

const AT = Date.UTC(2026, 11, 31, 9)
const THREAD = { key: 'topic:t1', channel: '#releases', title: 'The cut', fresh: false }
const LINE: AskedLine = { at: AT, text: '@tade is it time?', from: 'you', in: THREAD }
const rows = (transcript: Parameters<typeof transcriptLines>[0], width = 70) =>
  transcriptLines(transcript, width, PLAIN, { hover: null, pressed: null }, AT)
const words = (transcript: Parameters<typeof transcriptLines>[0]) =>
  rows(transcript).map((line) => line.text.trimEnd())

describe('a question asked in a thread, drawn', () => {
  it('says its channel, its thread and who asked over the words, and opens the thread', () => {
    const drawn = rows(threadAsked(emptyTranscript(), { ...LINE, text: 'is it time?' }, AT))
    expect(drawn.map((line) => line.text.trimEnd())).toEqual([
      '❯ #releases · thread “The cut” · you asked',
      '  is it time?',
    ])
    expect(drawn[0]?.hits[0]?.target).toEqual({ kind: 'action', name: 'threads-open:topic:t1' })
  })

  it('says a new thread as one, names a device, and leaves out what is not known', () => {
    const drawn = (from: string, over: Partial<typeof THREAD> | object) =>
      words(threadAsked(emptyTranscript(), { text: 'hm', from, in: { ...THREAD, ...over } }, AT))[0]
    expect(drawn('device phone1', { fresh: true })).toBe(
      '❯ #releases · new thread · asked from device phone1',
    )
    expect(drawn('', { channel: null, title: null })).toBe('❯ thread')
  })

  it('answers no question the orchestrator put in its own conversation', () => {
    const asks = fromThinker(emptyTranscript(), { type: 'message', text: 'Shall I merge it?' }, AT)
    const now = fromThinker(
      threadAsked(asks, LINE, AT + 1),
      { type: 'message', text: 'It is.' },
      AT + 2,
    )
    expect(lastWords(now, AT + 3)?.asked).toBe(true)
  })
})

describe('a question asked in a thread, read back', () => {
  const sent = (text: string) => [{ kind: 'sent' as const, text, images: [], at: AT + 5 }]
  const above = 'Said in the thread "The cut" (topic:t1), in #releases; your answer is filed there.'
  const back = (text: string, asked: readonly AskedLine[]) =>
    withEarlier(emptyTranscript(), sent(text), null, () => false, asked).entries

  it('is the same entry, from what the journal has and not from the words over it', () => {
    expect(back(`${above}\n\nWhat they said:\nis it time?`, [LINE])).toEqual([
      {
        kind: 'you',
        text: 'is it time?',
        images: [],
        at: AT + 5,
        from: 'you',
        thread: THREAD,
        read: true,
      },
    ])
  })

  it('reads as it always did where the journal has no such line', () => {
    const plain = { kind: 'you', text: 'is it time?', from: 'you' }
    const text = `${above}\n\nWhat they said:\nis it time?`
    for (const asked of [[], [{ ...LINE, text: 'other words' }], [{ ...LINE, at: AT + 9 }]]) {
      const [entry] = back(text, asked)
      expect(entry).toMatchObject(plain)
      expect(entry).not.toHaveProperty('thread')
    }
  })

  it('never takes words typed to the orchestrator itself for a thread’s', () => {
    const [entry] = back('Here now.\n\nWhat they said:\nis it time?', [LINE])
    expect(entry).not.toHaveProperty('thread')
  })
})
