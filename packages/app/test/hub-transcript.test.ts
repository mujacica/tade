import { describe, expect, it } from 'vitest'
import { oldestHubLine, withHub, withHubEarlier } from '../src/hub-transcript.ts'
import {
  emptyTranscript,
  type ThereLine,
  type Transcript,
  tadeDid,
  youSaid,
} from '../src/transcript.ts'

// The conversation drawn where another machine owns it: that machine's lines
// are the whole of it, and what was typed here is drawn once, from the moment
// it was typed.

const line = (id: string, at: number, kind: string, text: string, more = {}): ThereLine => ({
  id,
  at,
  kind,
  from: kind === 'asked' ? 'device here' : null,
  text,
  tool: null,
  outcome: null,
  streaming: false,
  there: null,
  read: false,
  call: null,
  ...more,
})

const words = (transcript: Transcript) =>
  transcript.entries.map((entry) => ('text' in entry ? entry.text : entry.kind))

/** What was typed here, as it is drawn until the hub has drawn it. */
function typed(transcript: Transcript, text: string, at: number, key: string): Transcript {
  const next = youSaid(transcript, text, at, ['/a/picture.png'])
  const entries = [...next.entries]
  const last = entries.at(-1)
  if (last?.kind === 'you') entries[entries.length - 1] = { ...last, key, waits: true }
  return { ...next, entries }
}

describe('the conversation of the hub that owns it', () => {
  it('is every line of the hub’s, its record’s and another machine’s too', () => {
    const drawn = withHub(
      emptyTranscript(),
      'vps',
      [
        line('a', 1, 'asked', 'read back', { read: true }),
        line('b', 2, 'reply', 'said on a third', { there: 'box' }),
        line('c', 3, 'tade', 'the hub’s own news'),
        line('d', 4, 'reply', 'now'),
      ],
      'device here',
    )
    // Its news is the hub’s, and not a turn.
    expect(words(drawn)).toEqual(['read back', 'said on a third', 'now'])
    expect(drawn.entries[0]).toMatchObject({ kind: 'you', from: 'you' })
  })

  it('puts the hub’s line in the place of what was typed, once, picture and all', () => {
    let drawn = typed(emptyTranscript(), 'look', 10, 'key-00000001')
    drawn = typed(drawn, 'look', 11, 'key-00000002')
    drawn = withHub(
      drawn,
      'vps',
      [line('x', 12, 'asked', 'look', { key: 'key-00000001' }), line('y', 13, 'reply', 'seen')],
      'device here',
    )
    expect(words(drawn)).toEqual(['look', 'look', 'seen'])
    const placed = drawn.entries.find((entry) => entry.there?.line === 'x')
    expect(placed).toMatchObject({ kind: 'you', images: ['/a/picture.png'], from: 'you' })
    expect(drawn.entries.filter((entry) => entry.kind === 'you' && entry.waits)).toHaveLength(1)
  })

  it('grows a reply in place, lets go of a line that moved, and is the same where nothing did', () => {
    let drawn = withHub(
      tadeDid(emptyTranscript(), 'Tade here', 5),
      'vps',
      [
        line('w', 10, 'asked', 'later', { key: 'key-00000001', waits: true }),
        line('r', 11, 'reply', 'ha', { streaming: true }),
      ],
      null,
    )
    expect(drawn.entries.find((entry) => entry.there?.line === 'w')).toMatchObject({ waits: true })
    const lines = [
      line('r', 11, 'reply', 'half done'),
      line('w2', 12, 'asked', 'later', { key: 'key-00000001' }),
    ]
    drawn = withHub(drawn, 'vps', lines, null)
    expect(words(drawn)).toEqual(['Tade here', 'half done', 'later'])
    expect(drawn.entries.at(-1)).not.toHaveProperty('waits')
    expect(withHub(drawn, 'vps', lines, null)).toBe(drawn)
  })

  it('keeps what fell off the front of what the hub sends, and puts an older page above it', () => {
    let drawn = withHub(emptyTranscript(), 'vps', [line('b', 20, 'reply', 'two')], null)
    drawn = withHub(drawn, 'vps', [line('c', 30, 'reply', 'three')], null)
    expect(words(drawn)).toEqual(['two', 'three'])
    expect(oldestHubLine(drawn, 'vps')).toBe('b')
    drawn = withHubEarlier(
      drawn,
      'vps',
      [line('a', 10, 'reply', 'one'), line('b', 20, 'reply', 'two')],
      null,
      true,
    )
    expect(words(drawn)).toEqual(['one', 'two', 'three'])
    expect(drawn.earlier).not.toBeNull()
    expect(withHubEarlier(drawn, 'vps', [], null, false).earlier).toBeNull()
  })
})
