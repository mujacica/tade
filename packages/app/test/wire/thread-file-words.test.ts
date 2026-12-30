import { describe, expect, it } from 'vitest'
import { FILE_LOOK_MS, ThreadFileWords } from '../../src/wire/thread-file-words.ts'

// The window's thread reads its replies' words out of the thread's own file (`said_back` keeps
// only its number): drawn before as a bare "…", a reply cut to nothing (Kenan, 30 Dec). A frame
// never reads the file — `of` answers what the last look found, and starts one only when that is
// older than `FILE_LOOK_MS` and none is in flight.

const settled = () => new Promise<void>((resolve) => setImmediate(resolve))

function reader(lines: { n: number; text: string }[] | Error) {
  let now = 0
  let reads = 0
  let draws = 0
  const troubles: string[] = []
  const words = new ThreadFileWords({
    read: async () => {
      reads++
      if (lines instanceof Error) throw lines
      return lines
    },
    now: () => now,
    changed: () => draws++,
    trouble: (_thread, err) => troubles.push(err.message),
  })
  return {
    words,
    reads: () => reads,
    draws: () => draws,
    troubles,
    at: (ms: number) => {
      now = ms
    },
  }
}

describe('a thread’s replies, read from its file', () => {
  it('says nothing known before the first look, then every word of each line by its number', async () => {
    const answer = `${'A long answer. '.repeat(500)}His main account.`
    const one = reader([
      { n: 1, text: 'who runs this thread?' },
      { n: 2, text: answer },
    ])
    expect(one.words.of('topic:a')).toBeNull()
    await settled()
    expect(one.words.of('topic:a')?.get(2)).toBe(answer)
    expect(one.draws()).toBe(1)
  })

  it('reads the file at most once a look, however often a frame asks', async () => {
    const one = reader([{ n: 1, text: 'hi' }])
    for (let i = 0; i < 50; i++) one.words.of('topic:a')
    await settled()
    for (let i = 0; i < 50; i++) one.words.of('topic:a')
    expect(one.reads()).toBe(1)
    one.at(FILE_LOOK_MS)
    one.words.of('topic:a')
    await settled()
    expect(one.reads()).toBe(2)
    // The same words found again draw nothing new.
    expect(one.draws()).toBe(1)
  })

  it('says a file it could not read once, and keeps no words rather than none', async () => {
    const one = reader(new Error('EACCES'))
    one.words.of('topic:a')
    await settled()
    one.at(FILE_LOOK_MS)
    one.words.of('topic:a')
    await settled()
    expect(one.troubles).toEqual(['EACCES'])
    expect(one.words.of('topic:a')).toBeNull()
  })
})
