import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { rename } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { laptopRepliesFile } from '@tade/core'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { compactLaptopReplies, LAPTOP_REPLIES_KEEP } from '../src/laptop-replies.ts'

// Fault injection is only at rename: every byte, parse, compaction decision
// and cleanup below is the real file work. The second rename is where a crash
// or a disk error must leave a safe superset, never a pointer into a hole.

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>()
  return { ...actual, rename: vi.fn(actual.rename) }
})

const mockedRename = vi.mocked(rename)

beforeEach(async () => {
  const actual = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
  mockedRename.mockReset()
  mockedRename.mockImplementation(actual.rename)
})

const KEEP = LAPTOP_REPLIES_KEEP
const CONVERSATION = 'orchestrator:u_1'

function journalPath(home: string): string {
  return join(home, 'events.jsonl')
}

function writeJournal(home: string, count: number): void {
  const lines = Array.from({ length: count }, (_, at) =>
    JSON.stringify({
      seq: at + 1,
      ts: new Date(at).toISOString(),
      type: 'said_back',
      urgency: 'routine',
      task: null,
      lane: null,
      run: null,
      detail: { conversation: CONVERSATION, surface: 'local', author: CONVERSATION, n: at + 1 },
    }),
  )
  writeFileSync(journalPath(home), `${lines.join('\n')}\n`)
}

function writeReplies(home: string, count: number): void {
  const path = laptopRepliesFile(home)
  mkdirSync(dirname(path), { recursive: true })
  const lines = Array.from({ length: count }, (_, at) =>
    JSON.stringify({
      n: at + 1,
      at: new Date(at).toISOString(),
      author: CONVERSATION,
      surface: 'local',
      text: `reply ${at}`,
    }),
  )
  writeFileSync(path, `${lines.join('\n')}\n`)
}

function pointers(home: string): number[] {
  return readFileSync(journalPath(home), 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as { detail: { n: number } })
    .map((one) => one.detail.n)
}

function replyLines(home: string): string[] {
  const text = readFileSync(laptopRepliesFile(home), 'utf8').trim()
  return text === '' ? [] : text.split('\n')
}

describe('compacting a laptop’s reply copy', () => {
  it('does nothing without a journal or a reply copy', async () => {
    const home = tmp('tade-laptop-replies-missing-')
    expect(await compactLaptopReplies(journalPath(home))).toBeNull()
    writeJournal(home, 2)
    const before = readFileSync(journalPath(home), 'utf8')
    expect(await compactLaptopReplies(journalPath(home))).toBeNull()
    expect(readFileSync(journalPath(home), 'utf8')).toBe(before)
    expect(mockedRename).not.toHaveBeenCalled()
  })

  it('drops torn lines too, so the file itself has a strict bound', async () => {
    const home = tmp('tade-laptop-replies-torn-')
    writeJournal(home, KEEP + 1)
    writeReplies(home, KEEP + 1)
    appendFileSync(laptopRepliesFile(home), '{"n":258,"text":"torn words"')

    const done = await compactLaptopReplies(journalPath(home))
    expect(done?.dropped).toBe(1)
    expect(done?.laptopReplies).toBe(2)
    expect(replyLines(home)).toHaveLength(KEEP)
    expect(readFileSync(laptopRepliesFile(home), 'utf8')).not.toContain('torn words')
    expect(pointers(home)).toEqual(Array.from({ length: KEEP }, (_, at) => at + 2))
  })

  it('warns when the second rename fails, and the next pass takes the extra words out', async () => {
    const home = tmp('tade-laptop-replies-rename-')
    writeJournal(home, KEEP + 1)
    writeReplies(home, KEEP + 1)
    const actual = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
    mockedRename
      .mockImplementationOnce(actual.rename)
      .mockRejectedValueOnce(new Error('the reply rename failed'))

    const done = await compactLaptopReplies(journalPath(home))
    expect(done?.warning).toContain('old words remain')
    expect(mockedRename.mock.calls.map((call) => call[0])).toEqual([
      `${journalPath(home)}.compacting`,
      `${laptopRepliesFile(home)}.compacting`,
    ])
    // The journal went first: its pointers are bounded, while the old reply
    // file is a safe superset. No pointer names words that are not there.
    expect(pointers(home)).toHaveLength(KEEP)
    expect(replyLines(home)).toHaveLength(KEEP + 1)
    expect(existsSync(`${laptopRepliesFile(home)}.compacting`)).toBe(false)

    const recovered = await compactLaptopReplies(journalPath(home))
    expect(recovered?.warning).toBeUndefined()
    expect(replyLines(home)).toHaveLength(KEEP)
    expect(pointers(home)).toHaveLength(KEEP)
  })

  it('preserves both errors when compaction and its cleanup fail before a rename', async () => {
    const home = tmp('tade-laptop-replies-cleanup-')
    writeJournal(home, KEEP + 1)
    writeReplies(home, KEEP + 1)
    const journalBefore = readFileSync(journalPath(home), 'utf8')
    const repliesBefore = readFileSync(laptopRepliesFile(home), 'utf8')
    // A directory where the reply temp wants to be fails the write before
    // either rename; removing that directory without recursive also fails.
    mkdirSync(`${laptopRepliesFile(home)}.compacting`)

    const error = await compactLaptopReplies(journalPath(home)).catch((cause: unknown) => cause)
    expect(error).toBeInstanceOf(AggregateError)
    expect((error as AggregateError).errors).toHaveLength(2)
    expect(mockedRename).not.toHaveBeenCalled()
    expect(readFileSync(journalPath(home), 'utf8')).toBe(journalBefore)
    expect(readFileSync(laptopRepliesFile(home), 'utf8')).toBe(repliesBefore)
    expect(existsSync(`${journalPath(home)}.compacting`)).toBe(false)
    rmSync(`${laptopRepliesFile(home)}.compacting`, { recursive: true, force: true })
  })
})
