import { afterEach, describe, expect, it } from 'vitest'
import {
  type DocumentIn,
  documentRev,
  documentRow,
  documentsWanted,
  noDocument,
  noDocuments,
  noPicture,
  pictureType,
  pieceEnd,
  type WebDocuments,
} from '../src/documents.ts'
import { DocumentsThere } from '../src/documents-there.ts'
import { cleanPiece } from '../src/screen.ts'
import type { WebWorkThere } from '../src/work-there.ts'
import { type Answer, ask, closeAll, pair, start } from './harness.ts'

// What a page may ask of the documents, what one answer is, and what is passed
// on of another machine's. Which file is read is the window's
// (`packages/app/test/wire/web-documents.test.ts`).

afterEach(closeAll)

const IN: DocumentIn = {
  task: 'app/plan',
  name: 'plan.md',
  at: Date.parse('2026-12-02T10:00:00Z'),
  state: 'written',
  bytes: 4_096,
  asked: 'Which of the two?',
  summary: '',
  finished: false,
  followed: [],
  decided: null,
}
const row = (over: Partial<DocumentIn> = {}) => documentRow({ ...IN, ...over }, { text: 1_000 })
const query = (said: string) => new URLSearchParams(said)

describe('what may be asked', () => {
  it('is a task and a name, and never a way out of the task’s folder', () => {
    expect(documentsWanted('piece', query('task=app/plan&name=plan.md'))).toEqual({
      task: 'app/plan',
      name: 'plan.md',
      from: 0,
      file: '',
    })
    expect(documentsWanted('piece', query('task=app/plan&name=a/b.md&from=9&file=1.2.3'))).toEqual({
      task: 'app/plan',
      name: 'a/b.md',
      from: 9,
      file: '1.2.3',
    })
    expect(documentsWanted('list', query(''))).toEqual({ from: 0 })
    expect(documentsWanted('picture', query('task=app/plan&name=p.md&src=x.png'))).toEqual({
      task: 'app/plan',
      name: 'p.md',
      src: 'x.png',
    })
    for (const said of [
      '',
      'task=app&name=plan.md',
      'task=app/plan&name=',
      'task=app/plan&name=../plan.md',
      'task=app/plan&name=/etc/passwd',
      'task=app/plan&name=a//b',
      'task=app/plan&name=./b',
      'task=app/plan&name=a%5Cb',
      'task=app/plan&name=a%00',
      'task=../x/y&name=plan.md',
      'task=app/plan&name=plan.md&from=-1',
      'task=app/plan&name=plan.md&path=/etc',
    ])
      expect(documentsWanted('piece', query(said)), said).toBeNull()
    expect(documentsWanted('list', query('from=x'))).toBeNull()
    expect(documentsWanted('picture', query('task=app/plan&name=p.md'))).toBeNull()
  })
})

describe('a document as a row says it', () => {
  it('carries what was asked and decided, and a revision that moves with both', () => {
    const decided = { by: 'you', words: 'Go on', at: IN.at + 1, approved: true }
    expect(row({ decided })).toMatchObject({
      asked: { words: 'Which of the two?', more: false },
      summary: null,
      decided: { by: 'you', words: { words: 'Go on' }, approved: true },
    })
    const revs = [
      documentRev(IN),
      documentRev({ ...IN, at: IN.at + 1 }),
      documentRev({ ...IN, decided }),
      documentRev({ ...IN, decided: { ...decided, approved: false } }),
    ]
    expect(new Set(revs).size).toBe(4)
    expect(row().rev).toBe(revs[0])
  })
})

describe('where a piece ends', () => {
  it('is a blank line outside a code block, else a line’s end', () => {
    const cut = (text: string) => {
      const end = pieceEnd(text)
      return end === null ? null : text.slice(0, end)
    }
    expect(cut('one\n\ntwo two\n\nthr')).toBe('one\n\ntwo two\n\n')
    expect(cut('one one\n\n```\na\n\n')).toBe('one one\n\n')
    expect(cut('a\n\n~~~\n```\n~~~\n\nb')).toBe('a\n\n~~~\n```\n~~~\n\n')
    expect(cut('a\n\n| one |\n| two |\n| three |\n| fo')).toBe('a\n\n| one |\n| two |\n| three |\n')
    expect(cut('no end')).toBeNull()
  })
})

describe('a piece, cleaned', () => {
  it('loses a key that runs over its edge, and keeps its lines', () => {
    const pem = [
      '-----BEGIN PRIVATE KEY-----',
      'AAAA1111BBBB2222CCCC',
      'xx==',
      '-----END PRIVATE KEY-----',
    ]
    const whole = cleanPiece(
      { before: `${pem[0]}\n`, piece: `${pem[1]}\n`, after: `${pem[2]}\n${pem[3]}\nend\n` },
      [],
    )
    expect(whole).toEqual({ text: '…\n', taken: 1 })
    const split = cleanPiece(
      { before: 'password:\n', piece: 'hunter2hunter2\nrest\tof it\n', after: '' },
      [],
    )
    expect(split.text).toBe('…\nrest  of it\n')
    const known = 'first-half-line\nsecond-half-line'
    const over = cleanPiece(
      { before: '', piece: 'a\nfirst-half-line\n', after: 'second-half-line\n' },
      [known],
    )
    expect(over.text).toBe('a\n…\n')
    expect(cleanPiece({ before: 'x\n', piece: 'a\u001b[1mb‮\r\n', after: '' }, []).text).toBe(
      'a[1mb\n',
    )
  })
})

describe('what a picture is', () => {
  it('is said by its own first bytes, never by its name', () => {
    expect(pictureType(Buffer.from('89504e470d0a1a0a00', 'hex'))).toBe('image/png')
    expect(pictureType(Buffer.from('ffd8ffe0', 'hex'))).toBe('image/jpeg')
    expect(pictureType(Buffer.from('GIF89a'))).toBe('image/gif')
    expect(pictureType(Buffer.from('RIFF....WEBPVP8 '))).toBe('image/webp')
    for (const other of ['<svg xmlns="x"/>', '<html>', '', 'RIFF'])
      expect(pictureType(Buffer.from(other)), other).toBeNull()
  })
})

/** A window that answers these, and what it was asked. */
function windowOf(asked: unknown[]): WebDocuments {
  return {
    list: async (wanted) => {
      asked.push(wanted)
      return { ...noDocuments(null), documents: [row()], all: 1, waiting: 1 }
    },
    piece: async (wanted) => {
      asked.push(wanted)
      return { ...noDocument(null, row()), words: '# Plan' }
    },
    picture: async (wanted) => {
      asked.push(wanted)
      return { type: 'image/png', data: 'AAAA', why: null }
    },
  }
}

const read = (answer: Answer) => JSON.parse(answer.text)

describe('the routes', () => {
  it('answer a paired device, and nobody else', async () => {
    const asked: unknown[] = []
    const one = await start({}, { documents: windowOf(asked) })
    const paths = [
      '/api/documents?from=0',
      '/api/document/read?task=app/plan&name=plan.md',
      '/api/document/picture?task=app/plan&name=plan.md&src=a.png',
    ]
    for (const path of paths) expect((await ask(one, path)).status, path).toBe(401)
    expect(asked).toEqual([])
    const phone = await pair(one)
    const headers = { cookie: phone.cookie }
    const said = []
    for (const path of paths) said.push(read(await ask(one, path, { headers })))
    expect(said).toMatchObject([
      { documents: [{ name: 'plan.md' }], waiting: 1 },
      { words: '# Plan', row: { task: 'app/plan' } },
      { type: 'image/png', data: 'AAAA' },
    ])
    expect(asked).toHaveLength(3)
    for (const path of [
      '/api/documents?from=x',
      '/api/document/read?name=a',
      '/api/document/picture',
    ]) {
      expect((await ask(one, path, { headers })).status, path).toBe(400)
    }
    expect(asked).toHaveLength(3)
  })

  it('say it where this window reads no documents', async () => {
    const one = await start()
    const phone = await pair(one)
    const headers = { cookie: phone.cookie }
    for (const path of [
      '/api/documents',
      '/api/document/read?task=app/plan&name=plan.md',
      '/api/document/picture?task=app/plan&name=plan.md&src=a.png',
    ])
      expect(read(await ask(one, path, { headers })), path).toMatchObject({ why: 'off' })
  })

  it('pass another machine’s on', async () => {
    const there: WebWorkThere = {
      read: async (machine, path) => ({
        status: 200,
        body: { ...noDocuments(null), documents: [], said: `${machine} ${path}` },
      }),
    }
    const one = await start({}, { workThere: there })
    const phone = await pair(one)
    const headers = { cookie: phone.cookie }
    expect(
      read(await ask(one, '/api/there/documents/cellar/list?from=2', { headers })),
    ).toMatchObject({ said: 'cellar /api/documents?from=2' })
    expect((await ask(one, '/api/there/documents/cellar/other', { headers })).status).toBe(404)
    expect((await ask(one, '/api/there/documents/cellar/piece', { headers })).status).toBe(400)
  })
})

describe('another machine’s documents', () => {
  const gone = () => new AbortController().signal
  const PIECE = 'task=app/plan&name=a b.md'
  async function there(kind: 'list' | 'piece' | 'picture', body: unknown, status = 200, says = '') {
    const asked: string[] = []
    const link: WebWorkThere = {
      read: async (machine, path) => {
        asked.push(`${machine} ${path}`)
        return typeof body === 'string' ? (body as 'down') : { status, body }
      },
    }
    const got = await new DocumentsThere().read(
      kind,
      'cellar',
      query(says || { list: '', piece: PIECE, picture: `${PIECE}&src=c.png` }[kind]),
      link,
      gone(),
    )
    return { asked, got: got === null ? null : JSON.parse(got) }
  }
  const piece = { ...noDocument(null, row()), words: 'hello' }

  it('is asked for by that machine’s own routes', async () => {
    expect((await there('piece', piece)).asked).toEqual([
      'cellar /api/document/read?task=app%2Fplan&name=a+b.md&file=&from=0',
    ])
    expect((await there('picture', noPicture('none'))).asked).toEqual([
      'cellar /api/document/picture?task=app%2Fplan&name=a+b.md&src=c.png',
    ])
  })

  it('asks nothing for an ask that is not one', async () => {
    expect(await there('piece', piece, 200, 'task=app/plan&name=../x')).toEqual({
      asked: [],
      got: null,
    })
    const none = await new DocumentsThere().read('list', '../x', query(''), undefined, gone())
    expect(none).toBeNull()
  })

  it('says why where there is nothing', async () => {
    const why = async (body: unknown, status?: number) =>
      (await there('piece', body, status)).got.why
    expect(await why('not linked')).toBe('this machine cannot ask that one')
    expect(await why('down')).toBe('that machine is not answering')
    expect(await why({}, 404)).toBe('the Tade on that machine does not send this yet')
    expect(await why({}, 500)).toBe('unread')
    expect(await why({ ...piece, words: 'x'.repeat(5_000_000) })).toBe('unread')
    const unlinked = await new DocumentsThere().read('list', 'cellar', query(''), undefined, gone())
    expect(JSON.parse(unlinked ?? '').why).toBe('this machine cannot ask that one')
    const busy = new DocumentsThere()
    const never: WebWorkThere = { read: () => new Promise(() => {}) }
    for (let n = 0; n < 8; n += 1) void busy.read('list', 'cellar', query(''), never, gone())
    expect(
      JSON.parse((await busy.read('list', 'cellar', query(''), never, gone())) ?? '').why,
    ).toBe('busy')
  })

  it('passes on nothing that is not the answer asked for', async () => {
    const list = {
      ...noDocuments(null),
      documents: [row({ decided: { by: 'you', words: '', at: 1, approved: false } })],
    }
    expect((await there('list', list)).got).toEqual(list)
    expect((await there('piece', piece)).got).toEqual(piece)
    const bad: ['list' | 'piece' | 'picture', unknown][] = [
      ['list', null],
      ['list', { ...list, why: 3 }],
      ['list', { ...list, documents: [{ ...row(), name: 1 }] }],
      ['list', { ...list, documents: [{ ...row(), decided: { by: 1 } }] }],
      ['list', { ...list, all: 'many' }],
      ['piece', { ...piece, words: 1 }],
      ['piece', { ...piece, next: -1 }],
      ['piece', { ...piece, row: { ...row(), asked: 'x' } }],
      ['picture', { type: 'image/svg+xml', data: 'AAAA', why: null }],
      ['picture', { type: 'image/png', data: '"onerror=x', why: null }],
    ]
    for (const [kind, body] of bad)
      expect((await there(kind, body)).got.why, JSON.stringify(body)).toBe('unread')
  })
})
