import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { ConfigSchema, type TadeEvent } from '@tade/core'
import { placesFrom, threadArea, threadsFrom } from '@tade/core/pure'
import { threadFile } from '@tade/workbench/thread-words'
import { describe, expect, it } from 'vitest'
import type { ThreadsFacts } from '../../src/frame.ts'
import { type AppState, initialState } from '../../src/model.ts'
import { parseThreadId, threadId } from '../../src/search.ts'
import { THREADS_ACTIONS } from '../../src/view/threads.ts'
import type { Wiring } from '../../src/wire/context.ts'
import { Search, type SearchDeps } from '../../src/wire/search.ts'

// The wiring half of thread search: opening search reads each thread's own
// `thread.jsonl` from the home, a file that cannot be read is said and its
// thread still found by the fold, and choosing a thread result opens it. The
// ranking and the filters are `test/search.test.ts`'s.

const JOURNAL = new URL('../../../../test/fixtures/journal/threads.jsonl', import.meta.url)
const PROJECTS = ['tade', 'tade-mobile', 'vrolta', 'unsampled']
const NOW = Date.parse('2026-12-27T10:00:00.000Z')

function facts(): ThreadsFacts {
  const events = readFileSync(JOURNAL, 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line) as TadeEvent)
  const places = placesFrom(events)
  const fold = threadsFrom(events, { places, projects: PROJECTS, now: NOW })
  return { fold, area: threadArea(fold, places), links: new Map() }
}

function searchIn(home: string, shown: ThreadsFacts = facts()) {
  let state: AppState = initialState()
  const ran: string[] = []
  const wire = {
    opts: {
      home,
      config: ConfigSchema.parse({}),
      client: { log: { read: async () => [] } },
    },
    get state() {
      return state
    },
    put: (next: AppState) => {
      state = next
    },
    live: null,
    now: () => NOW,
    draw: () => {},
  } as unknown as Wiring
  const search = new Search(wire, {
    threads: () => shown,
    plans: () => [],
    settings: () => [],
    machines: () => ({ here: 'here', remotes: [] }),
    run: async (action: string) => {
      ran.push(action)
    },
  } as unknown as SearchDeps)
  return {
    search,
    ran,
    get state() {
      return state
    },
  }
}

/** Until the slow halves search starts on opening have answered. */
async function settled(search: Search): Promise<void> {
  for (let turn = 0; turn < 200; turn++) {
    await new Promise((resolve) => setTimeout(resolve, 5))
    if (!search.searching) return
  }
  throw new Error('search never finished reading')
}

const threadRows = (search: Search) => search.entries().filter((one) => one.kind === 'thread')

describe('thread search, wired', () => {
  it('reads each thread’s file when search opens, and finds words only the file holds', async () => {
    const home = mkdtempSync(join(tmpdir(), 'tade-search-threads-'))
    const file = threadFile(home, 'topic:t1')
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(
      file,
      `${JSON.stringify({ n: 3, at: '2026-12-27T09:31:00.000Z', author: 'orchestrator', surface: 'local', text: 'The tag waits on CI.' })}\n`,
    )
    const window = searchIn(home)

    window.search.open('tag waits')
    await settled(window.search)

    const [found] = threadRows(window.search)
    expect(parseThreadId(found?.id ?? '')).toBe('topic:t1')
    expect(found?.preview).toBe('orchestrator: The tag waits on CI.')
    expect(window.state.notice).toBeNull()
  })

  it('says a thread file it could not read, and still finds that thread by the fold', async () => {
    const home = mkdtempSync(join(tmpdir(), 'tade-search-threads-'))
    // A folder where the file should be: read, it fails as a disk can.
    mkdirSync(threadFile(home, 'task:tade/apns-push-sender'), { recursive: true })
    const window = searchIn(home)

    window.search.open('sandbox')
    await settled(window.search)

    expect(window.state.notice).toContain(
      'Search could not read the words of task:tade/apns-push-sender',
    )
    expect(threadRows(window.search).map((one) => parseThreadId(one.id))).toContain(
      'task:tade/apns-push-sender',
    )
  })

  it('finds any thread by its name from Find, archived ones too, said archived', async () => {
    const shown = facts()
    const one = shown.fold.threads.find((thread) => thread.title.split(' ').length > 1)
    if (!one) throw new Error('the fixture has no thread with a name of two words')
    const window = searchIn(mkdtempSync(join(tmpdir(), 'tade-search-threads-')), shown)
    window.search.open(one.title.split(' ').slice(0, 2).join(' '))
    await settled(window.search)
    expect(threadRows(window.search).map((row) => parseThreadId(row.id))).toContain(one.key)
    // Archived by hand, it is still found — said so — because archiving is never deleting.
    one.archived = true
    window.search.open(`${one.title} `)
    await settled(window.search)
    const found = threadRows(window.search).find((row) => parseThreadId(row.id) === one.key)
    expect(found?.note).toContain('archived')
  })

  it('lists only threads for the Threads place’s /, every one of them with nothing else typed', async () => {
    const window = searchIn(mkdtempSync(join(tmpdir(), 'tade-search-threads-')))
    window.search.open('is:thread ')
    await settled(window.search)
    const kinds = new Set(window.search.entries().map((one) => one.kind))
    expect([...kinds]).toEqual(['thread'])
    // Narrowed to threads, the long list: every one of the fixture's, not Find's first eight.
    expect(threadRows(window.search).length).toBe(facts().fold.threads.length)
  })

  it('opens the thread a result is about, and closes search', async () => {
    const window = searchIn(mkdtempSync(join(tmpdir(), 'tade-search-threads-')))
    window.search.open('tag')
    await settled(window.search)

    await window.search.from(threadId('topic:t1'))

    expect(window.ran).toEqual([`${THREADS_ACTIONS.thread}topic:t1`])
    expect(window.state.panel).toBeNull()
  })
})
