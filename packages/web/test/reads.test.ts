import { describe, expect, it } from 'vitest'
import type { PlaceReadAsk } from '../src/places.ts'
import {
  fitPage,
  NO_COMMIT_READS,
  NO_DOCUMENT_FILE_READS,
  NO_DOCUMENT_GALLERY_READS,
  NO_DOCUMENT_READS,
  NO_DOCUMENT_VERSION_READS,
  NO_FILE_READS,
  NO_HUNK_READS,
  NO_SETTINGS_READS,
  NO_TODO_READS,
  READ_PIECE,
  readHere,
  type WebCommitReads,
  type WebDocumentReads,
  type WebFileReads,
  type WebHunkReads,
  type WebSettingsReads,
  type WebTodoReads,
} from '../src/reads.ts'
import { noWork, type WorkOut, type WorkPageOut, type WorkWanted } from '../src/work.ts'
import type { WebWorkFinding } from '../src/work-find.ts'

// A read a Tade Server relays down to this machine: only the names in its
// table, only a query its route would take, and an answer that fits a frame
// by being shorter — never by being wrong.

const signal = new AbortController().signal
const ask = (name: PlaceReadAsk['name'], query: string, n: number | null = null): PlaceReadAsk => ({
  name,
  task: 'shop/fix-cart',
  n,
  query,
})

const note = (n: number, words: string): WorkOut => ({
  n,
  at: null,
  taken: 0,
  kind: 'note',
  about: 'unread',
  text: { words, more: 0, text: 0 },
})

const pageOf = (events: WorkOut[]): WorkPageOut => ({
  ...noWork('off'),
  why: null,
  record: 'r1',
  events,
  earlier: 0,
  next: events.at(-1)?.n ?? 0,
})

/** A work half that answers from what it is given and writes down what it was asked. */
function workOf(answers: { page?: string; piece?: string; find?: string }) {
  const asked: { kind: string; task: string; wanted: unknown }[] = []
  const work = {
    page: async (task, wanted) => {
      asked.push({ kind: 'page', task, wanted })
      return answers.page ?? ''
    },
    piece: async (task, wanted) => {
      asked.push({ kind: 'piece', task, wanted })
      return answers.piece ?? ''
    },
    find: async (task, wanted) => {
      asked.push({ kind: 'find', task, wanted })
      return answers.find ?? ''
    },
    follow: async () => {
      throw new Error('a read never follows')
    },
  } satisfies WebWorkFinding
  return { work, asked }
}

const MOST = 64 * 1024

describe('a work read', () => {
  it("is the work half's page, asked with the route's own parse of the query", async () => {
    const body = JSON.stringify(pageOf([note(1, 'one'), note(2, 'two')]))
    const { work, asked } = workOf({ page: body })
    const got = await readHere(ask('work', 'thread=t1&limit=20'), work, signal, MOST)
    expect(got).toEqual({ body, refused: null })
    expect(asked).toEqual([
      {
        kind: 'page',
        task: 'shop/fix-cart',
        wanted: { thread: 't1', record: null, before: null, after: null, limit: 20 },
      },
    ])
  })

  it('says the work half is off where this machine has none', async () => {
    const got = await readHere(ask('work', ''), undefined, signal, MOST)
    expect(JSON.parse(got.body ?? '')).toMatchObject({ events: [], why: 'off' })
  })

  it('refuses a query its route would refuse, and asks the work half nothing', async () => {
    const { work, asked } = workOf({})
    const got = await readHere(ask('work', 'before=3&after=4'), work, signal, MOST)
    expect(got).toEqual({ body: null, refused: 'that read was not one this machine answers' })
    expect(asked).toEqual([])
  })
})

describe('a work text read', () => {
  it("is one piece of one event's text, as the route parses it", async () => {
    const piece = JSON.stringify({ v: 1, words: 'hello', from: 0, more: 0, why: null })
    const { work, asked } = workOf({ piece })
    const got = await readHere(ask('work text', 'record=r1&text=2&from=5', 7), work, signal, MOST)
    expect(got).toEqual({ body: piece, refused: null })
    expect(asked[0]?.wanted).toEqual({ thread: null, record: 'r1', n: 7, text: 2, from: 5 })
  })

  it('refuses one with no record, or no event number', async () => {
    const { work } = workOf({})
    for (const one of [ask('work text', 'text=0', 7), ask('work text', 'record=r1', null)])
      expect((await readHere(one, work, signal, MOST)).refused).toBe(
        'that read was not one this machine answers',
      )
  })

  it('says the work half is off where this machine has none', async () => {
    const got = await readHere(ask('work text', 'record=r1', 7), undefined, signal, MOST)
    expect(JSON.parse(got.body ?? '')).toEqual({ v: 1, words: '', from: 0, more: 0, why: 'off' })
  })

  it('cuts a piece past what a read carries, and counts the rest in more', async () => {
    const words = 'a'.repeat(READ_PIECE + 100)
    const { work } = workOf({
      piece: JSON.stringify({ v: 1, words, from: 40, more: 9, why: null }),
    })
    const got = await readHere(ask('work text', 'record=r1&from=40', 7), work, signal, MOST)
    const piece = JSON.parse(got.body ?? '')
    expect(piece.words).toBe('a'.repeat(READ_PIECE))
    expect(piece.more).toBe(109)
    expect(piece.from).toBe(40)
  })

  it('never cuts a piece between the two halves of one character', async () => {
    // A high surrogate lands last in the cut: it goes with its low half.
    const words = `${'a'.repeat(READ_PIECE - 1)}😀${'b'.repeat(10)}`
    const { work } = workOf({ piece: JSON.stringify({ v: 1, words, more: 0, why: null }) })
    const got = await readHere(ask('work text', 'record=r1&from=3', 7), work, signal, MOST)
    const piece = JSON.parse(got.body ?? '')
    expect(piece.words).toBe('a'.repeat(READ_PIECE - 1))
    expect(piece.more).toBe(12)
    // A piece that did not say where it began starts where it was asked from.
    expect(piece.from).toBe(3)
  })

  it('hands back a piece that fits, and one that holds no words, as it came', async () => {
    for (const body of [
      JSON.stringify({ v: 1, words: 'short', from: 0, more: 0, why: null }),
      JSON.stringify({ v: 1, why: 'gone' }),
    ]) {
      const { work } = workOf({ piece: body })
      expect(await readHere(ask('work text', 'record=r1', 7), work, signal, MOST)).toEqual({
        body,
        refused: null,
      })
    }
  })
})

describe('a work find read', () => {
  it('is what the work half found, for the words the query says', async () => {
    const found = JSON.stringify({ v: 1, found: [{ n: 3 }], why: null })
    const { work, asked } = workOf({ find: found })
    const got = await readHere(ask('work find', 'q=Cart%20cart%20total'), work, signal, MOST)
    expect(got).toEqual({ body: found, refused: null })
    expect(asked[0]?.wanted).toMatchObject({ words: ['cart', 'total'] })
  })

  it('refuses one that looks for nothing', async () => {
    const got = await readHere(ask('work find', 'q=%20'), workOf({}).work, signal, MOST)
    expect(got.refused).toBe('that read was not one this machine answers')
  })

  it('says the work half is off where this machine has none', async () => {
    const got = await readHere(ask('work find', 'q=cart'), undefined, signal, MOST)
    expect(JSON.parse(got.body ?? '')).toMatchObject({ found: [], why: 'off' })
  })

  it('refuses rather than cuts what was found past a frame, and says how to narrow it', async () => {
    const found = JSON.stringify({ v: 1, found: [{ words: 'x'.repeat(500) }], why: null })
    const got = await readHere(ask('work find', 'q=x'), workOf({ find: found }).work, signal, 200)
    expect(got).toEqual({
      body: null,
      refused: 'what was found is too long to carry; search for more words',
    })
  })
})

describe('a read of the documents agents wrote', () => {
  /** A documents half that answers what it was asked, as JSON, and writes it down. */
  function documentsOf() {
    const asked: unknown[] = []
    const documents: WebDocumentReads = {
      list: async (project, from, most, loose, gallery) => {
        asked.push({ kind: 'list', project, from, most, loose, gallery })
        return JSON.stringify({ project, from })
      },
      piece: async (task, name, from, file, most, loose) => {
        asked.push({ kind: 'piece', task, name, from, file, most, loose })
        return JSON.stringify({ task, name, from, file })
      },
      tile: async (task, name) => {
        asked.push({ kind: 'tile', task, name })
        return JSON.stringify({ tile: name })
      },
      small: async (task, name) => {
        asked.push({ kind: 'small', task, name })
        return JSON.stringify({ small: name })
      },
      file: async (task, name, from, file) => {
        asked.push({ kind: 'file', task, name, from, file })
        return JSON.stringify({ file: name })
      },
      captions: async (task, name, from) => {
        asked.push({ kind: 'captions', task, name, from })
        return JSON.stringify({ captions: name })
      },
      versions: async (task, name, from) => {
        asked.push({ kind: 'versions', task, name, from })
        return JSON.stringify({ versions: name })
      },
      version: async (task, name, version, from, file) => {
        asked.push({ kind: 'version', task, name, version, from, file })
        return JSON.stringify({ version })
      },
    }
    return { documents, asked }
  }
  const doc = (
    name: Extract<PlaceReadAsk['name'], `document${string}`>,
    task: string,
    query: string,
  ) => ({
    name,
    task,
    n: null,
    query,
  })

  it('reads one project’s list and one document’s piece by the query its route takes', async () => {
    const { documents, asked } = documentsOf()
    const list = await readHere(
      doc('documents', 'shop', 'from=40'),
      undefined,
      signal,
      MOST,
      documents,
    )
    expect(list).toEqual({ body: JSON.stringify({ project: 'shop', from: 40 }), refused: null })
    // As the socket asks it for a device that reads the files beside them (`documentsAskOf`).
    const query = 'name=notes%2Fplan.md&from=12&file=1.2.3&loose=1'
    const piece = await readHere(
      doc('document piece', 'shop/plan', query),
      undefined,
      signal,
      MOST,
      documents,
    )
    expect(piece.refused).toBeNull()
    expect(asked).toEqual([
      { kind: 'list', project: 'shop', from: 40, most: MOST, loose: false, gallery: false },
      {
        kind: 'piece',
        task: 'shop/plan',
        name: 'notes/plan.md',
        from: 12,
        file: '1.2.3',
        most: MOST,
        loose: true,
      },
    ])
  })

  it('lists the pictures where the socket asks for the gallery, and reads a preview by name', async () => {
    const { documents, asked } = documentsOf()
    const read = (one: PlaceReadAsk) => readHere(one, undefined, signal, MOST, documents)
    expect((await read(doc('documents', 'shop', 'from=0&loose=1&gallery=1'))).refused).toBeNull()
    expect(await read(doc('document tile', 'shop/plan', 'name=shots%2F1.png'))).toEqual({
      body: JSON.stringify({ tile: 'shots/1.png' }),
      refused: null,
    })
    expect(await read(doc('document small', 'shop/plan', 'name=a.png'))).toEqual({
      body: JSON.stringify({ small: 'a.png' }),
      refused: null,
    })
    expect(asked).toEqual([
      { kind: 'list', project: 'shop', from: 0, most: MOST, loose: true, gallery: true },
      { kind: 'tile', task: 'shop/plan', name: 'shots/1.png' },
      { kind: 'small', task: 'shop/plan', name: 'a.png' },
    ])
    // A half that draws no preview says so, in words.
    const words: WebDocumentReads = { list: documents.list, piece: documents.piece }
    expect(
      await readHere(
        doc('document small', 'shop/plan', 'name=a.png'),
        undefined,
        signal,
        MOST,
        words,
      ),
    ).toEqual({ body: null, refused: NO_DOCUMENT_GALLERY_READS })
  })

  it('reads a film from where it is asked, and its captions, or says it sends none', async () => {
    const { documents, asked } = documentsOf()
    const read = (one: PlaceReadAsk, half = documents) =>
      readHere(one, undefined, signal, MOST, half)
    const film = doc('document file', 'shop/plan', 'name=a.mp4&from=40960&file=1.2.3')
    const words = doc('document captions', 'shop/plan', 'name=a.mp4')
    expect((await read(film)).refused).toBeNull()
    expect((await read(words)).refused).toBeNull()
    expect(asked).toEqual([
      { kind: 'file', task: 'shop/plan', name: 'a.mp4', from: 40960, file: '1.2.3' },
      { kind: 'captions', task: 'shop/plan', name: 'a.mp4', from: 0 },
    ])
    const none: WebDocumentReads = { list: documents.list, piece: documents.piece }
    for (const one of [film, words])
      expect(await read(one, none)).toEqual({ body: null, refused: NO_DOCUMENT_FILE_READS })
  })

  it('reads the versions of one and what one was, or says it reads none', async () => {
    const { documents, asked } = documentsOf()
    const read = (one: PlaceReadAsk, half = documents) =>
      readHere(one, undefined, signal, MOST, half)
    const all = doc('document versions', 'shop/plan', 'name=plan.md&from=40')
    const one = doc('document version', 'shop/plan', 'name=plan.md&version=2-17-ab&from=3&file=1.2')
    expect((await read(all)).refused).toBeNull()
    expect((await read(one)).refused).toBeNull()
    expect(asked).toEqual([
      { kind: 'versions', task: 'shop/plan', name: 'plan.md', from: 40 },
      {
        kind: 'version',
        task: 'shop/plan',
        name: 'plan.md',
        version: '2-17-ab',
        from: 3,
        file: '1.2',
      },
    ])
    const none: WebDocumentReads = { list: documents.list, piece: documents.piece }
    for (const ask of [all, one])
      expect(await read(ask, none)).toEqual({ body: null, refused: NO_DOCUMENT_VERSION_READS })
  })

  it('lists what a document’s task handed over from where it is asked, or says it lists none', async () => {
    const { documents } = documentsOf()
    const asked: unknown[] = []
    const files = async (...args: unknown[]) => {
      asked.push(args)
      return '{}'
    }
    const one = doc('document files', 'shop/plan', 'name=plan.md&from=40')
    const read = (half: WebDocumentReads) => readHere(one, undefined, signal, MOST, half)
    expect(await read({ ...documents, files })).toEqual({ body: '{}', refused: null })
    expect(asked).toEqual([['shop/plan', 'plan.md', 40, MOST]])
    const none = await read({ list: documents.list, piece: documents.piece })
    expect(none).toEqual({ body: null, refused: 'this machine lists no files beside a document' })
  })

  it('refuses a query its route would not take, and a name that climbs out of its folder', async () => {
    const { documents, asked } = documentsOf()
    const refused = { body: null, refused: 'that read was not one this machine answers' }
    for (const one of [
      doc('documents', 'shop/plan', 'from=0'),
      doc('documents', 'shop', 'from=-1'),
      doc('documents', 'shop', 'from=0&path=/etc'),
      doc('document piece', 'shop', 'name=plan.md'),
      doc('document piece', 'shop/plan', 'name=..%2Fsecret.md'),
      doc('document piece', 'shop/plan', 'name=%2Fetc%2Fpasswd'),
      doc('document piece', 'shop/plan', 'name=a%5Cb.md'),
      doc('document piece', 'shop/plan', ''),
      doc('document piece', 'shop/plan', 'name=plan.md&path=x'),
      doc('document tile', 'shop', 'name=plan.md'),
      doc('document tile', 'shop/plan', 'name=..%2Fsecret.md'),
      doc('document tile', 'shop/plan', 'name=plan.md&from=0'),
      doc('document small', 'shop/plan', ''),
      doc('document small', 'shop/plan', 'name=a.png&file=1'),
      doc('document captions', 'shop/plan', 'name=a.mp4&file=1'),
      doc('document file', 'shop/plan', 'name=..%2Fa.mp4'),
      // A version is named by its own read alone, always, and never as a path.
      doc('document piece', 'shop/plan', 'name=plan.md&version=2-17-ab'),
      doc('document versions', 'shop/plan', 'name=plan.md&version=2-17-ab'),
      doc('document version', 'shop/plan', 'name=plan.md'),
      doc('document version', 'shop/plan', 'name=plan.md&version=..%2Fplan.md'),
      doc('document files', 'shop/plan', 'name=..%2Fa.mp4'),
      doc('document files', 'shop/plan', 'name=a.mp4&file=1'),
      doc('document file', 'shop/plan', 'name=a.mp4&from=-1'),
    ])
      expect(await readHere(one, undefined, signal, MOST, documents)).toEqual(refused)
    expect(asked).toEqual([])
  })

  it('says why where this Tade reads no documents', async () => {
    expect(await readHere(doc('documents', 'shop', ''), undefined, signal, MOST)).toEqual({
      body: null,
      refused: NO_DOCUMENT_READS,
    })
  })
})

describe('a read of the machine’s to-do list', () => {
  const todo = (task: string, query: string, n: number | null = null): PlaceReadAsk => ({
    name: 'todos',
    task,
    n,
    query,
  })
  const asked: {
    from: number
    most: number
    parts: boolean | undefined
    work?: boolean | undefined
    kept?: boolean | undefined
  }[] = []
  const half: WebTodoReads = {
    list: async (from, most, parts, work, kept) => {
      asked.push({ from, most, parts, ...(work ? { work } : {}), ...(kept ? { kept } : {}) })
      return JSON.stringify({ todos: [], all: 0, from, next: null, why: null })
    },
  }
  const read = (one: PlaceReadAsk, reads?: WebTodoReads) =>
    readHere(
      one,
      undefined,
      signal,
      MOST,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      reads,
    )

  it('is the to-do half’s page, for `here` and the `from` its query names', async () => {
    expect(await read(todo('here', 'from=40'), half)).toEqual({
      body: JSON.stringify({ todos: [], all: 0, from: 40, next: null, why: null }),
      refused: null,
    })
    expect(asked).toEqual([{ from: 40, most: MOST, parts: false }])
  })

  it('asks for each row’s part only where the query says parts=1', async () => {
    asked.length = 0
    await read(todo('here', 'from=0&parts=1'), half)
    expect(asked).toEqual([{ from: 0, most: MOST, parts: true }])
  })

  it('asks for what came of each only where the query says work=1', async () => {
    asked.length = 0
    await read(todo('here', 'from=0&parts=1&work=1'), half)
    expect(asked).toEqual([{ from: 0, most: MOST, parts: true, work: true }])
  })

  it('asks for what a removal kept only where the query says kept=1', async () => {
    asked.length = 0
    await read(todo('here', 'from=0&work=1&kept=1'), half)
    expect(asked).toEqual([{ from: 0, most: MOST, parts: false, work: true, kept: true }])
  })

  it('refuses another task, a bad or repeated cursor, an event and another query', async () => {
    asked.length = 0
    for (const one of [
      todo('shop', 'from=0'),
      todo('here', 'from=-1'),
      todo('here', 'from=0&from=1'),
      todo('here', 'from=0&project=shop'),
      todo('here', 'from=0&parts=2'),
      todo('here', 'from=0&parts=1&parts=1'),
      todo('here', 'from=0&work=0'),
      todo('here', 'from=0&work=1&work=1'),
      todo('here', 'from=0&work=1&kept=0'),
      todo('here', 'from=0', 2),
    ]) {
      expect(await read(one, half)).toEqual({
        body: null,
        refused: 'that read was not one this machine answers',
      })
    }
    expect(asked).toEqual([])
  })

  it('says why where this Tade reads no to-do list', async () => {
    expect(await read(todo('here', 'from=0'))).toEqual({
      body: null,
      refused: NO_TODO_READS,
    })
  })
})

describe('a read of one task’s commits', () => {
  const commits = (task: string, query = ''): PlaceReadAsk => ({
    name: 'commits',
    task,
    n: null,
    query,
  })
  const asked: string[] = []
  const half: WebCommitReads = {
    newest: async (task) => {
      asked.push(task)
      return JSON.stringify({ commits: [], more: false, why: null })
    },
  }

  it('is the commits half’s newest, for the task it names', async () => {
    const read = await readHere(commits('shop/fix-cart'), undefined, signal, MOST, undefined, half)
    expect(read).toEqual({ body: '{"commits":[],"more":false,"why":null}', refused: null })
    expect(asked).toEqual(['shop/fix-cart'])
  })

  it('refuses a query, and a task that is not one, and asks the half nothing', async () => {
    asked.length = 0
    for (const one of [commits('shop/fix-cart', 'from=10'), commits('Shop'), commits('../x/y')]) {
      const read = await readHere(one, undefined, signal, MOST, undefined, half)
      expect(read.body).toBeNull()
    }
    expect(asked).toEqual([])
  })

  it('reads a project’s own checkout’s newest by its name alone, as GIT lists them (`sides`)', async () => {
    asked.length = 0
    await readHere(commits('shop'), undefined, signal, MOST, undefined, half)
    expect(asked).toEqual(['shop'])
  })

  it('says why where this Tade reads no commits', async () => {
    expect(await readHere(commits('shop/fix-cart'), undefined, signal, MOST)).toEqual({
      body: null,
      refused: NO_COMMIT_READS,
    })
  })
})

describe('a read of one file’s diff as hunks', () => {
  const hunks = (task: string, query: string): PlaceReadAsk => ({
    name: 'hunks',
    task,
    n: null,
    query,
  })
  const asked: [string, string, string | null][] = []
  const half: WebHunkReads = {
    of: async (task, path, was) => {
      asked.push([task, path, was])
      return '{"hunks":[]}'
    },
  }
  const read = (one: PlaceReadAsk, reads?: WebHunkReads) =>
    readHere(one, undefined, signal, MOST, undefined, undefined, reads)

  it('is the hunks half’s, for the task and the file it names, and what it was called', async () => {
    expect(await read(hunks('shop/fix-cart', 'path=src%2Fa.ts'), half)).toEqual({
      body: '{"hunks":[]}',
      refused: null,
    })
    await read(hunks('shop/fix-cart', 'path=src%2Fb.ts&was=src%2Fa.ts'), half)
    expect(asked).toEqual([
      ['shop/fix-cart', 'src/a.ts', null],
      ['shop/fix-cart', 'src/b.ts', 'src/a.ts'],
    ])
  })

  it('refuses anything else of the query, a second path, no path, and a task that is not one', async () => {
    asked.length = 0
    for (const one of [
      hunks('shop/fix-cart', 'path=a.ts&from=10'),
      hunks('shop/fix-cart', 'path=a.ts&path=b.ts'),
      hunks('shop/fix-cart', ''),
      hunks('shop/fix-cart', 'path=a.ts&was='),
      hunks('Shop', 'path=a.ts'),
      hunks('shop/', 'path=a.ts'),
    ]) {
      expect((await read(one, half)).body).toBeNull()
    }
    expect(asked).toEqual([])
  })

  it('reads a project’s own checkout by its name alone, as CHANGES opens a file there (`sides`)', async () => {
    asked.length = 0
    await read(hunks('shop', 'path=src%2Fa.ts'), half)
    expect(asked).toEqual([['shop', 'src/a.ts', null]])
  })

  it('says why where this Tade reads no file’s diff', async () => {
    expect(await read(hunks('shop/fix-cart', 'path=a.ts'))).toEqual({
      body: null,
      refused: NO_HUNK_READS,
    })
  })
})

describe('a read of the few settings a device draws', () => {
  const settings = (task: string, query = '', n: number | null = null): PlaceReadAsk => ({
    name: 'settings',
    task,
    n,
    query,
  })
  let asked = 0
  const half: WebSettingsReads = {
    said: async () => {
      asked++
      return '{"settings":[],"why":null}'
    },
  }
  const read = (one: PlaceReadAsk, reads?: WebSettingsReads) =>
    readHere(one, undefined, signal, MOST, undefined, undefined, undefined, reads)

  it('is the settings half’s, for the machine and nothing in the query', async () => {
    expect(await read(settings('here'), half)).toEqual({
      body: '{"settings":[],"why":null}',
      refused: null,
    })
    expect(asked).toBe(1)
  })

  it('refuses a path asked for by name, a task, and an event number, never asking the half', async () => {
    asked = 0
    for (const one of [
      settings('here', 'path=surfaces.web.apns_key'),
      settings('shop/fix-cart'),
      settings('here', '', 3),
    ]) {
      expect((await read(one, half)).body).toBeNull()
    }
    expect(asked).toBe(0)
  })

  it('says why where this Tade says no settings', async () => {
    expect(await read(settings('here'))).toEqual({ body: null, refused: NO_SETTINGS_READS })
  })
})

it('refuses a name that is not in the table', async () => {
  const strange = { ...ask('work', ''), name: 'files' } as unknown as PlaceReadAsk
  expect(await readHere(strange, workOf({}).work, signal, MOST)).toEqual({
    body: null,
    refused: 'that read was not one this machine answers',
  })
})

describe('a page cut to a frame', () => {
  const wanted = (after: number | null): WorkWanted => ({
    thread: null,
    record: 'r1',
    before: null,
    after,
    limit: 100,
  })
  const events = Array.from({ length: 8 }, (_, i) => note(i + 10, 'w'.repeat(200)))
  const body = JSON.stringify(pageOf(events))
  const most = Math.floor(body.length / 2)

  it('read back, keeps the newest and moves earlier up to the first kept', () => {
    const page = JSON.parse(fitPage(body, wanted(null), most)) as WorkPageOut
    expect(page.events.length).toBeLessThan(8)
    expect(page.events.at(-1)?.n).toBe(17)
    expect(page.earlier).toBe(page.events[0]?.n)
    expect(JSON.stringify(page).length).toBeLessThanOrEqual(most)
  })

  it('read on, keeps the oldest and moves next down to the last kept, with more', () => {
    const page = JSON.parse(fitPage(body, wanted(9), most)) as WorkPageOut
    expect(page.events[0]?.n).toBe(10)
    expect(page.next).toBe(page.events.at(-1)?.n)
    expect(page.more).toBe(true)
  })

  it('drops one event alone past a frame rather than send it, keeping where it was', () => {
    const one = JSON.stringify(pageOf([note(4, 'w'.repeat(2000))]))
    const page = JSON.parse(fitPage(one, wanted(null), 500)) as WorkPageOut
    expect(page.events).toEqual([])
    expect(page.earlier).toBe(0)
  })
})

describe('a read of one file from its top', () => {
  const file = (task: string, query: string, n: number | null = null): PlaceReadAsk => ({
    name: 'file',
    task,
    n,
    query,
  })
  const asked: [string, string][] = []
  const half: WebFileReads = {
    top: async (task, path) => {
      asked.push([task, path])
      return '{"lines":[]}'
    },
  }
  const read = (one: PlaceReadAsk, reads?: WebFileReads) =>
    readHere(
      one,
      undefined,
      signal,
      MOST,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      reads,
    )

  it('is the file half’s, for a task’s tree or a project’s own checkout, and the file it names', async () => {
    expect(await read(file('shop/fix-cart', 'path=src%2Fa.ts'), half)).toEqual({
      body: '{"lines":[]}',
      refused: null,
    })
    await read(file('shop', 'path=README.md'), half)
    expect(asked).toEqual([
      ['shop/fix-cart', 'src/a.ts'],
      ['shop', 'README.md'],
    ])
  })

  it('refuses anything else of the query, a second path, no path, an event and a name that is not one', async () => {
    asked.length = 0
    for (const one of [
      file('shop', 'path=a.ts&from=10'),
      file('shop', 'path=a.ts&path=b.ts'),
      file('shop', ''),
      file('shop', 'path=a.ts', 3),
      file('Shop', 'path=a.ts'),
    ]) {
      expect((await read(one, half)).body).toBeNull()
    }
    expect(asked).toEqual([])
  })

  it('says why where this Tade opens no file', async () => {
    expect(await read(file('shop', 'path=a.ts'))).toEqual({ body: null, refused: NO_FILE_READS })
  })
})

describe('a file of a thread that is no picture', () => {
  const id = 'e'.repeat(24)
  const half = {
    said: async () => null,
    file: async () => ({ bytes: Buffer.from('it failed') }),
    sent: async () => null,
    small: async () => null,
    base64: (bytes: Uint8Array) => Buffer.from(bytes).toString('base64'),
    trouble: () => {},
  }
  const read = async (query: string, given: object = half) => {
    const asked = { name: 'attachment' as const, task: 'here', n: null, query }
    const signal = new AbortController().signal
    const none = [undefined, undefined, undefined, undefined, undefined, undefined] as const
    const got = await readHere(asked, undefined, signal, MOST, ...none, given as never)
    return JSON.parse(got.body ?? '{}')
  }

  it('is read whole as bytes to be saved, never small, and gone where nothing hands it back', async () => {
    expect(await read(`id=${id}&size=whole`)).toMatchObject({
      type: 'application/octet-stream',
      bytes: 9,
      data: Buffer.from('it failed').toString('base64'),
      why: null,
    })
    expect(await read(`id=${id}&size=thumb`)).toMatchObject({ type: null, why: 'gone' })
    const { file: _, ...older } = half
    expect(await read(`id=${id}&size=whole`, older)).toMatchObject({ type: null, why: 'gone' })
  })
})
