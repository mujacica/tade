import { describe, expect, it } from 'vitest'
import { chatLines } from '../src/away.ts'
import { emptyTranscript, withEarlier } from '../src/transcript.ts'

// What Tade told the orchestrator on its own, read back out of the record: the
// window's line is its first line, and a page is sent the whole of it to unfold.

describe('what Tade told the orchestrator', () => {
  const back = (text: string) =>
    withEarlier(
      emptyTranscript(),
      [{ kind: 'sent', text, images: [], at: 1_000 }],
      null,
      () => false,
    )

  it('is one line in the window and whole on a page', () => {
    const long = `A watch found something new.\n\n${'More about it. '.repeat(40)}end`
    const talk = back(long)
    expect(talk.entries[0]).toMatchObject({
      kind: 'tade',
      text: 'told the orchestrator: A watch found something new.',
    })
    expect(chatLines(talk)[0]?.text).toBe(`told the orchestrator: ${long}`)
  })

  it('is said once where the one line is all of it', () => {
    const talk = back('Nothing more.')
    expect(talk.entries[0]).not.toHaveProperty('whole')
    expect(chatLines(talk)[0]?.text).toBe('told the orchestrator: Nothing more.')
  })
})
