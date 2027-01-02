import { mkdir, symlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { Readable } from 'node:stream'
import {
  ConfigSchema,
  type Document,
  houseStylePath,
  type TadeEvent,
  taskDir,
  taskDocumentsDir,
} from '@tade/core'
import { THUMB_BYTES } from '@tade/protocol/attachments'
import {
  DOCUMENT_CAPTIONS_PIECE,
  DOCUMENT_FILE_PIECE,
  DOCUMENT_VERSIONS_PAGE,
  DocumentCaptionsSaid,
  DocumentFileSaid,
  DocumentFilesSaid,
  DocumentPieceSaid,
  DocumentSmallSaid,
  type DocumentsSaid,
  DocumentTileSaid,
  DocumentVersionsSaid,
} from '@tade/protocol/documents'
import { DOCUMENT_DOWNLOAD_PIECE } from '@tade/protocol/pages'
import { DOCUMENT_PICTURE, DOCUMENT_PIECE, DOCUMENT_TILE, type DocumentOnly } from '@tade/web'
import { keepVersion } from '@tade/workbench'
import { beforeEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { documentReads, downloadPart } from '../../src/wire/document-reads.ts'
import {
  documentName,
  documentScopes,
  documentsFor,
  documentsHeld,
  projectsOf,
  readDocumentBrief,
} from '../../src/wire/web-documents.ts'

// The documents a page reads, on a real disk: which there are, one read a piece
// at a time and never past it, and a picture only ever out of its own folder.

const TASK = 'app/plan'
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')

let home: string
let config = ConfigSchema.parse({})
let lines: TadeEvent[]
let troubles: string[]

beforeEach(async () => {
  home = await tmp('tade-web-documents')
  lines = []
  troubles = []
  config = ConfigSchema.parse({ projects: { app: { root: '/app' }, site: { root: '/site' } } })
})

const at = (n: number) => new Date(Date.parse('2026-12-01T10:00:00Z') + n * 1_000).toISOString()
function say(type: string, task: string, detail: Record<string, unknown>) {
  lines.push({
    seq: lines.length,
    ts: at(lines.length),
    type,
    task,
    detail,
  } as unknown as TadeEvent)
}
const pathOf = (name: string, task = TASK) => join(taskDocumentsDir(home, task), name)

async function wrote(name: string, text: string | Buffer, task = TASK, more = {}) {
  const path = pathOf(name, task)
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, text)
  say('document_ready', task, { produces: path, bytes: text.length, ...more })
  return path
}

const read = (events: () => TadeEvent[] | null = () => lines) =>
  documentsFor({
    home,
    events,
    known: () => ['s3cret-key-value-1234'],
    config: () => config,
    places: () => ({ work: null, tade: home, home: '/home/somebody' }),
    now: () => Date.parse('2026-12-03T10:00:00Z'),
    trouble: (task, err) => troubles.push(`${task}: ${err.message}`),
  })
const piece = (name: string, from = 0, file = '') => read().piece({ task: TASK, name, from, file })

/** A whole document, piece after piece, as a page reads it. */
async function whole(name: string) {
  const pieces: string[] = []
  let file = ''
  for (let from: number | null = 0; from !== null; ) {
    const got = await piece(name, from, file)
    expect(got.why).toBeNull()
    pieces.push(got.words)
    file = got.file
    from = got.next
  }
  return pieces
}

describe('which there are', () => {
  it('are folded again only for a line that says something of a document', async () => {
    await wrote('a.md', 'a')
    const held = documentsHeld(lines)
    say('queue_changed', TASK, { change: 'order', order: [] })
    expect(documentsHeld(lines)).toBe(held)
    await wrote('b.md', 'b')
    expect(documentsHeld(lines)).toHaveLength(2)
    // One folded by a line that says nothing of it is the same list still.
    const both = documentsHeld(lines)
    say('state_change', TASK, { state: 'resumed' })
    expect(documentsHeld(lines)).toBe(both)
    expect(documentsHeld([...lines])).toEqual(both)
  })

  it('are told undecided first, newest first, with what was asked and decided', async () => {
    const first = await wrote('a.md', 'a')
    await wrote('b.md', 'b', TASK, { asked: 'Which? s3cret-key-value-1234 in /home/somebody/x' })
    await wrote('c.md', 'c')
    say('document_triaged', TASK, {
      path: pathOf('c.md'),
      by: 'person',
      decided: 'Go',
      approved: true,
    })
    say('document_deleted', TASK, { path: first, by: 'you', explained: 'old' })
    const got = await read().list({ from: 0, of: '' })
    expect(got).toMatchObject({ all: 3, waiting: 1, why: null })
    expect(got.documents.map((one) => [one.name, one.state, one.decided?.by])).toEqual([
      ['b.md', 'written', undefined],
      ['c.md', 'written', 'you'],
      ['a.md', 'deleted', undefined],
    ])
    expect(got.documents[0]?.asked?.words).toBe('Which? … in …')
    expect((await read().list({ from: 2, of: '' })).documents).toHaveLength(1)
    expect(await read(() => null).list({ from: 0, of: '' })).toMatchObject({ why: 'early', all: 0 })
  })

  it('are called what they are in their folder, and folded once for one list of lines', async () => {
    const one = (path: string) => ({ task: TASK, path }) as Document
    expect(documentName(home, one(pathOf('deep/plan.md')))).toBe('deep/plan.md')
    expect(documentName(home, one('/somewhere/else/plan.md'))).toBe('plan.md')
    await wrote('a.md', 'a')
    const held = documentsHeld(lines)
    expect(documentsHeld(lines)).toBe(held)
    await wrote('b.md', 'b')
    expect(documentsHeld(lines)).toHaveLength(2)
  })
})

describe('its versions', () => {
  const kept = { versions: true, keep_versions: 0 }
  const hands = async (name: string, text: string | Buffer, asked: string) => {
    const path = pathOf(name)
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, text)
    const version = await keepVersion(home, TASK, path, kept)
    say('document_ready', TASK, { produces: path, bytes: text.length, asked, version })
    return version ?? ''
  }
  const of = (name: string) => ({ task: TASK, name })

  it('are listed newest first with what was asked of each, and each is read, cleaned, as it was', async () => {
    const first = await hands('a.md', '# One\ns3cret-key-value-1234\n', 'A or B?')
    await hands('a.md', '# Two\n', 'Now C?')
    const got = await read().versions(of('a.md'))
    expect(got).toMatchObject({ now: true, refresh: true, why: null })
    expect(got.versions.map((one) => [one.n, one.said?.words])).toEqual([
      [2, 'Now C?'],
      [1, 'A or B?'],
    ])
    const old = await read().piece({ ...of('a.md'), from: 0, file: '', version: first })
    expect(old.words).toContain('# One')
    expect(old.words).not.toContain('s3cret')
    expect((await piece('a.md')).words).toBe('# Two\n')
    const gone = await read().piece({ ...of('a.md'), from: 0, file: '', version: '9-1-a' })
    expect(gone).toMatchObject({ words: '', why: 'no version' })
    await writeFile(pathOf('a.md'), '# Three, not handed over\n')
    expect((await read().versions(of('a.md'))).now).toBe(false)
  })

  it('of a page, a picture and a file to save are that version’s own', async () => {
    const page = await hands('a.html', '<style>p{}</style><p>Was</p>', '')
    await hands('a.html', '<p>Is</p>', '')
    expect((await read().html({ ...of('a.html'), version: page })).html).toContain('Was')
    const words = { ...of('a.html'), from: 0, file: '', version: page, words: '1' as const }
    expect((await read().piece(words)).words).toBe('Was')
    const shot = await hands('b.png', PNG, '')
    await hands('b.png', 'no picture', '')
    const src = { ...of('b.png'), src: 'b.png' }
    expect((await read().picture({ ...src, version: shot })).type).toBe('image/png')
    expect((await read().picture(src)).why).toBe('none')
    const saved = await read().file({ ...of('b.png'), version: shot })
    expect(Buffer.concat((await saved?.read.toArray()) ?? [])).toEqual(PNG)
  })

  it('go to a tade/1 device a page at a time, and each as the words it was', async () => {
    const first = await hands(
      'a.md',
      `# One\ns3cret-key-value-1234\n${'line\n\n'.repeat(3000)}`,
      'A?',
    )
    for (let n = 2; n <= DOCUMENT_VERSIONS_PAGE + 1; n += 1) await hands('a.md', `# ${n}\n`, '')
    const reads = documentReads(() => read())
    const list = async (from: number, most = 60_000) =>
      DocumentVersionsSaid.parse(
        JSON.parse((await reads.versions?.(TASK, 'a.md', from, most)) ?? ''),
      )
    const page = await list(0)
    expect(page).toMatchObject({ all: 41, now: true, refresh: true, next: 40, why: null })
    expect(page.versions[0]).toMatchObject({ n: 41, said: null })
    const last = await list(40)
    expect(last).toMatchObject({ next: null })
    expect(last.versions).toMatchObject([{ id: first, n: 1, said: 'A?' }])
    // Fitted to a frame from its end, and the rest is where it says.
    const small = await list(0, 2_000)
    expect(small.versions.length).toBeLessThan(40)
    expect(small.next).toBe(small.versions.length)
    let words = ''
    for (let from: number | null = 0, file = ''; from !== null; ) {
      const got: DocumentPieceSaid = DocumentPieceSaid.parse(
        JSON.parse((await reads.version?.(TASK, 'a.md', first, from, file, 60_000)) ?? ''),
      )
      expect(got.why).toBeNull()
      words += got.words
      ;({ next: from, file } = got)
    }
    expect(words).toMatch(/^# One\n/)
    expect(words.match(/line/g)).toHaveLength(3000)
    expect(words).not.toContain('s3cret')
    const gone = JSON.parse((await reads.version?.(TASK, 'a.md', '9-1-a', 0, '', 60_000)) ?? '')
    expect(gone).toMatchObject({ words: '', why: 'that version is not kept any more' })
    const off = documentReads(() => undefined)
    expect(JSON.parse((await off.versions?.(TASK, 'a.md', 0, 60_000)) ?? '').why).toBeTruthy()
  })

  it('say whether an open one is read again by itself, as the setting does', async () => {
    await hands('a.md', 'a', '')
    config = ConfigSchema.parse({
      projects: { app: { root: '/app' } },
      documents: { refresh: false },
    })
    expect((await read().versions(of('a.md'))).refresh).toBe(false)
    expect(await read().versions(of('none.md'))).toMatchObject({ versions: [], why: 'none' })
  })
})

describe('one read', () => {
  it('reads a bounded, cleaned piece for the Inbox brief', async () => {
    await wrote(
      'brief.md',
      `## Recommendation\nChoose B.\n\npassword: s3cret-key-value-1234\nin ${home}/plan.md\n`,
    )
    const one = documentsHeld(lines).at(-1)!
    const text = await readDocumentBrief(home, one, ['s3cret-key-value-1234'])
    expect(text).toContain('## Recommendation')
    expect(text).not.toContain('s3cret-key-value-1234')
    expect(text).toContain('~/.tade/plan.md')
    expect(text!.length).toBeLessThanOrEqual(DOCUMENT_PIECE)
  })

  it('is all of it, however long, in pieces that each start a part of their own', async () => {
    const part = (n: number) => `## Part ${n}\n\n${'words and more words '.repeat(40)}\n\n`
    const text = Array.from({ length: 300 }, (_, n) => part(n)).join('')
    await wrote('long.md', text)
    const pieces = await whole('long.md')
    expect(pieces.length).toBeGreaterThan(3)
    expect(pieces.join('')).toBe(text)
    for (const one of pieces) {
      expect(one.length).toBeLessThanOrEqual(DOCUMENT_PIECE)
      expect(one).toMatch(/\n\n$/)
    }
  })

  it('is read where it was kept before, in its task’s own folder', async () => {
    const path = join(taskDir(home, TASK), 'old', 'plan.md')
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, 'kept before\n')
    say('document_ready', TASK, { produces: path })
    expect(await piece('plan.md')).toMatchObject({ why: null, words: 'kept before\n' })
    await wrote('deep/in/it.md', 'deep\n')
    expect(await piece('deep/in/it.md')).toMatchObject({ why: null, words: 'deep\n' })
  })

  it('keeps letters of several bytes whole, and a last line with no end', async () => {
    const text = `${'größe — 文字 🙂 '.repeat(20)}\n`.repeat(300) + 'the end'
    await wrote('wide.md', text)
    expect((await whole('wide.md')).join('')).toBe(text)
  })

  it('takes a key out wherever a piece ends, and shortens a path', async () => {
    const key = ['-----BEGIN PRIVATE KEY-----', 'AAAA1111BBBB2222CCCC', '-----END PRIVATE KEY-----']
    for (let off = 0; off < 60; off += 7) {
      const filler = `${'x'.repeat(63)}\n`.repeat(DOCUMENT_PIECE / 64 - 1)
      const text = `${filler}${'y'.repeat(off)}\n${key.join('\n')}\npassword: s3cret-key-value-1234\nin /home/somebody/app/a.ts\n`
      await wrote('keys.md', text)
      const all = (await whole('keys.md')).join('')
      expect(all).not.toContain('AAAA1111')
      expect(all).not.toContain('s3cret')
      expect(all).toContain('in ~/app/a.ts')
    }
  })

  it('reads the whole of no file, and says why where there is nothing to read', async () => {
    await wrote('line.md', 'x'.repeat(DOCUMENT_PIECE * 3))
    expect(await piece('line.md')).toMatchObject({ why: 'long line', words: '' })
    await wrote('bytes.md', Buffer.from([1, 0, 2]))
    expect(await piece('bytes.md')).toMatchObject({ why: 'not text' })
    await wrote('empty.md', '')
    expect(await piece('empty.md')).toMatchObject({ why: null, words: '', next: null })
    expect(await piece('never.md')).toMatchObject({ why: 'none', row: null })
    say('document_ready', TASK, { produces: pathOf('not.md'), missing: true })
    expect(await piece('not.md')).toMatchObject({ why: 'missing', row: { name: 'not.md' } })
    say('document_ready', TASK, { produces: pathOf('lost.md') })
    expect(await piece('lost.md')).toMatchObject({ why: 'gone' })
    expect(
      await read(() => null).piece({ task: TASK, name: 'a', from: 0, file: '' }),
    ).toMatchObject({ why: 'early' })
    expect(troubles).toEqual([])
  })

  it('starts again where the file was written again meanwhile', async () => {
    const path = await wrote('two.md', 'one\n')
    const { file } = await piece('two.md')
    await writeFile(path, 'another text\n')
    expect(await piece('two.md', 4, file)).toMatchObject({ why: 'moved', words: '' })
    expect(await piece('two.md', 9_999)).toMatchObject({ why: null, words: '', next: null })
  })

  it('never follows a link to what is not the document, and opens no folder', async () => {
    const path = pathOf('linked.md')
    await mkdir(dirname(path), { recursive: true })
    await writeFile(join(home, 'config.yaml'), 'key: 1\n')
    await symlink(join(home, 'config.yaml'), path)
    say('document_ready', TASK, { produces: path })
    expect(await piece('linked.md')).toMatchObject({ why: 'gone', words: '' })
    // A folder on the way to it that leads elsewhere, and a path that is in no folder of its task.
    await symlink(home, pathOf('away'))
    say('document_ready', TASK, { produces: pathOf('away/config.yaml') })
    expect(await piece('away/config.yaml')).toMatchObject({ why: 'gone', words: '' })
    say('document_ready', TASK, { produces: join(home, 'config.yaml') })
    expect(await piece('config.yaml')).toMatchObject({ why: 'gone', words: '' })
    await mkdir(pathOf('folder.md'), { recursive: true })
    say('document_ready', TASK, { produces: pathOf('folder.md') })
    expect(await piece('folder.md')).toMatchObject({ why: 'gone' })
  })
})

describe('a picture one shows', () => {
  const picture = (src: string, name = 'plan.md') => read().picture({ task: TASK, name, src })

  it('is a picture in its task’s own folder', async () => {
    await wrote('plan.md', '![a](shots/a%20b.png)')
    await mkdir(pathOf('shots'))
    await writeFile(pathOf('shots/a b.png'), PNG)
    const got = { type: 'image/png', data: PNG.toString('base64'), why: null }
    expect(await picture('shots/a%20b.png')).toEqual(got)
    expect(await picture('./shots/../shots/a%20b.png?x=1#y')).toEqual(got)
  })

  it('is never anything else', async () => {
    await wrote('plan.md', 'x')
    await wrote('other.md', 'x', 'app/other')
    await writeFile(pathOf('b.png', 'app/other'), PNG)
    await writeFile(join(home, 'secret.png'), PNG)
    await symlink(join(home, 'secret.png'), pathOf('link.png'))
    await symlink(home, pathOf('out'))
    await writeFile(pathOf('not.png'), '<svg onload="x"/>')
    await writeFile(pathOf('big.png'), Buffer.concat([PNG, Buffer.alloc(DOCUMENT_PICTURE)]))
    await mkdir(pathOf('dir.png'))
    const whys: Record<string, string> = {}
    for (const src of [
      '../plan-other/b.png',
      `../../../../secret.png`,
      join(home, 'secret.png'),
      'link.png',
      'out/secret.png',
      'https://example.com/a.png',
      'file:///etc/a.png',
      'data:image/png;base64,AAAA',
      'a%00.png',
      'a%5Cb.png',
      '%E0%A4%A',
      '.',
      'not.png',
    ])
      whys[src] = (await picture(src)).why ?? 'sent'
    expect(new Set(Object.values(whys)), JSON.stringify(whys)).toEqual(new Set(['none']))
    expect(await picture('big.png')).toMatchObject({ why: 'too big', data: '' })
    expect(await picture('dir.png')).toMatchObject({ why: 'gone' })
    expect(await picture('lost.png')).toMatchObject({ why: 'gone' })
    expect(await picture('a.png', 'never.md')).toMatchObject({ why: 'none' })
    expect(troubles).toEqual([])
  })
})

describe('files beside the documents, that nobody handed over', () => {
  const beside = async (name: string, text: string, task = TASK) => {
    const path = pathOf(name, task)
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, text)
    return path
  }
  const names = async (of = '') =>
    (await read().list({ from: 0, of })).documents.map((one) => [one.name, one.loose === true])

  it('are listed after the documents, never a hidden file or what a link leads to', async () => {
    await wrote('a.md', 'a')
    await beside('mockup.html', '<p>hi</p>')
    await beside('parts/fix.patch', '+a')
    await beside('shot.png', 'x')
    await beside('.DS_Store', 'x')
    const outside = join(home, 'outside.txt')
    await writeFile(outside, 'secret')
    await symlink(outside, pathOf('link.txt'))
    const got = await names()
    expect(got[0]).toEqual(['a.md', false])
    expect(
      got
        .slice(1)
        .map(([name]) => name)
        .sort(),
    ).toEqual(['mockup.html', 'parts/fix.patch', 'shot.png'])
    expect(got.slice(1).every(([, loose]) => loose)).toBe(true)
    // Read like any other, and only what the list would name.
    expect((await piece('parts/fix.patch')).words).toBe('+a')
    expect((await piece('link.txt')).why).toBe('none')
    expect((await piece('.DS_Store')).why).toBe('none')
    expect(troubles).toEqual([])
  })

  it('are listed by date or by kind, and a folder of pictures once', async () => {
    await wrote('a.md', 'a')
    await beside('t.csv', 'a,b')
    for (const n of [1, 2, 3, 4]) await beside(`shots/${n}.png`, 'x')
    await beside('one.png', 'x')
    const list = async (only: DocumentOnly) =>
      (await read().list({ from: 0, of: '', by: 'date', only })).documents
    const all = await list('all')
    expect(all).toHaveLength(4)
    expect(all.at(-1)?.name).toBe('a.md')
    expect((await list('tables')).map((one) => one.name)).toEqual(['t.csv'])
    expect((await list('text')).map((one) => one.name)).toEqual(['a.md'])
    const sets = (await list('pictures')).map((one) => one.set ?? null)
    expect(sets).toContainEqual({ name: 'shots', pictures: 4 })
    expect(sets).toHaveLength(2)
    const tile = await read().tile({ task: TASK, name: 'shots/1.png' })
    expect(tile.pictures.sort()).toEqual([1, 2, 3, 4].map((n) => `shots/${n}.png`))
  })

  it('go to a tade/1 device without the pictures, which it could only read as words', async () => {
    await wrote('a.md', 'a')
    await beside('mock.html', '<p>hi</p>')
    await beside('one.png', 'x')
    const reads = documentReads(() => read())
    const list = async (loose: boolean) =>
      (
        JSON.parse(await reads.list('app', 0, 60_000, loose)) as { documents: { name: string }[] }
      ).documents.map((one) => one.name)
    expect(await list(true)).toEqual(['a.md', 'mock.html'])
    expect(await list(false)).toEqual(['a.md'])
  })

  it('go to a tade/1 device that draws the gallery with the pictures, a folder of them once', async () => {
    await wrote('a.md', 'a')
    await beside('one.png', 'x')
    for (const n of [1, 2, 3, 4]) await beside(`shots/${n}.png`, 'x')
    const reads = documentReads(() => read())
    const list = async (loose: boolean, gallery: boolean) =>
      (
        JSON.parse(await reads.list('app', 0, 60_000, loose, gallery)) as DocumentsSaid
      ).documents.map((one) => [one.name, one.set ?? null])
    const drawn = await list(true, true)
    expect(drawn).toContainEqual(['one.png', null])
    expect(drawn.filter(([, set]) => set !== null)).toEqual([
      [expect.stringMatching(/^shots\//), { name: 'shots', pictures: 4 }],
    ])
    // A device that reads words alone, however it asks, is listed neither.
    expect(await list(true, false)).toEqual([['a.md', null]])
    expect(await list(false, true)).toEqual([['a.md', null]])
  })

  it('are nobody’s where the project is not open here', async () => {
    await beside('x.md', 'x', 'closed/one')
    expect(await names()).toEqual([])
    expect((await read().piece({ task: 'closed/one', name: 'x.md', from: 0, file: '' })).why).toBe(
      'none',
    )
  })
})

describe('what was handed over with one', () => {
  const beside = async (name: string, text: string | Buffer, task = TASK) => {
    await mkdir(dirname(pathOf(name, task)), { recursive: true })
    await writeFile(pathOf(name, task), text)
  }
  const files = (name: string, task = TASK) => read().files({ task, name })
  /** An mp4's own boxes, as far as how long it is: 68 seconds at a thousand a second. */
  const film = () => {
    const box = (type: string, of: Buffer) => {
      const head = Buffer.alloc(8)
      head.writeUInt32BE(of.length + 8)
      head.write(type, 4, 'latin1')
      return Buffer.concat([head, of])
    }
    const header = Buffer.alloc(32)
    header.writeUInt32BE(1_000, 12)
    header.writeUInt32BE(68_000, 16)
    return Buffer.concat([box('ftyp', Buffer.alloc(8)), box('moov', box('mvhd', header))])
  }

  it('lists it first, then a film with its picture and length, a deck, and the sources apart', async () => {
    await wrote('plan.md', '# The plan')
    await beside('tour.mp4', film())
    await beside('tour.jpg', PNG)
    await beside('tour.captions.vtt', 'WEBVTT')
    await beside('deck.html', '<title>The deck</title>')
    await beside('notes.docx', 'x')
    for (const n of [1, 2, 3, 4]) await beside(`shots/${n}.png`, 'x')
    await beside('source.zip', 'x')
    await beside('parts/make.ts', 'x')
    await beside('.env', 'x')
    await wrote('other.md', 'x', 'app/other')
    const got = await files('plan.md')
    expect(got.why).toBeNull()
    expect(got.files.map((one) => one.set?.name ?? one.name)).toEqual([
      'plan.md',
      'tour.mp4',
      'deck.html',
      'shots',
      'notes.docx',
    ])
    expect(got.files[1]).toMatchObject({ poster: 'tour.jpg', seconds: 68 })
    expect(got.files[2]).toMatchObject({ title: { words: 'The deck' } })
    expect(got.sources.map((one) => one.name)).toEqual(['parts/make.ts', 'source.zip'])
    expect(JSON.stringify(got)).not.toContain(home)
    // The very list as a device reads it, a page at a time, its poster one picture made small.
    const reads = documentReads(() => read())
    const page = async (from: number) =>
      DocumentFilesSaid.parse(
        JSON.parse((await reads.files?.(TASK, 'plan.md', from, 64_000)) ?? ''),
      )
    const said = await page(0)
    expect(said).toMatchObject({ all: 7, sources: 2, next: null, why: null })
    expect(said.files.map((one) => [one.name, one.source])).toEqual([
      ...got.files.map((one) => [one.name, undefined]),
      ['parts/make.ts', true],
      ['source.zip', true],
    ])
    expect(said.files[1]).toMatchObject({ poster: 'tour.jpg', seconds: 68, loose: true })
    expect(said.files[3]?.set).toEqual({ name: 'shots', pictures: 4 })
    expect((await page(5)).files.map((one) => one.name)).toEqual(['parts/make.ts', 'source.zip'])
    const short = DocumentFilesSaid.parse(
      JSON.parse((await reads.files?.(TASK, 'plan.md', 0, 1_500)) ?? ''),
    )
    expect(short.next).toBe(short.files.length)
    const poster = DocumentSmallSaid.parse(
      JSON.parse((await reads.small?.(TASK, 'tour.jpg')) ?? ''),
    )
    expect(poster.why).toBeNull()
    const gone = DocumentFilesSaid.parse(
      JSON.parse((await reads.files?.(TASK, '../other/other.md', 0, 64_000)) ?? ''),
    )
    expect(gone).toMatchObject({ files: [], all: 0, why: expect.any(String) })
    // A source asked about is what is asked about, and no source of it.
    expect((await files('source.zip')).files[0]?.name).toBe('source.zip')
    expect(troubles).toEqual([])
  })

  it('lists every one, however many', async () => {
    await wrote('plan.md', 'x')
    await Promise.all(Array.from({ length: 620 }, (_, n) => beside(`n${n}.md`, 'x')))
    expect((await files('plan.md')).files).toHaveLength(621)
  })

  it('gives a film without the scenes it was made from', async () => {
    await wrote('plan.md', '# The plan')
    await beside('tour.mp4', film())
    await beside('tour.scenes/index.html', '<title>A scene</title>')
    await beside('tour.scenes/captures/page.mp4', film())
    const got = await files('plan.md')
    expect([...got.files, ...got.sources].map((one) => one.name)).toEqual(['plan.md', 'tour.mp4'])
  })

  it('reaches nothing outside the task’s own folder, nor through a link in it', async () => {
    await wrote('plan.md', 'x')
    const outside = join(home, 'outside')
    await mkdir(outside)
    await writeFile(join(outside, 'secret.md'), 'x')
    await symlink(join(outside, 'secret.md'), pathOf('link.md'))
    await symlink(outside, pathOf('more'))
    expect((await files('plan.md')).files.map((one) => one.name)).toEqual(['plan.md'])
    for (const name of ['link.md', 'more/secret.md', '../../../outside/secret.md'])
      expect(await files(name), name).toEqual({ files: [], sources: [], why: 'none' })
    // The folder itself a link: not the task's, so nothing in it is.
    await mkdir(dirname(pathOf('', 'app/linked')), { recursive: true })
    await symlink(outside, taskDocumentsDir(home, 'app/linked'))
    expect((await files('secret.md', 'app/linked')).why).toBe('none')
    const asked = { task: 'app/linked', name: 'secret.md', from: 0, file: '' }
    expect((await read().piece(asked)).words).toBe('')
    expect((await files('x.md', 'closed/one')).why).toBe('none')
  })
})

describe('a small preview, and the file itself', () => {
  const tile = (name: string) => read().tile({ task: TASK, name })

  it('is a document’s first words, cleaned, and a page’s without its tags', async () => {
    await wrote('a.md', `# Plan s3cret-key-value-1234\n${'word '.repeat(9_000)}`)
    await wrote('a.html', '<style>p{}</style><h1>Plan</h1><script>x()</script><p>One &amp; two</p>')
    const words = (await tile('a.md')).words
    expect(words).toMatch(/^# Plan /)
    expect(words).not.toContain('s3cret')
    expect(words.length).toBeLessThanOrEqual(DOCUMENT_TILE)
    expect((await tile('a.html')).words.trim()).toBe('Plan\nOne & two')
    // Behind more styling than a few pieces of it, and no key cut at the preview's end.
    await wrote(
      'styled.html',
      `<head><style>${'p{color:red}'.repeat(9_000)}</style></head><body><h1>Far down</h1><p>${'w '.repeat(DOCUMENT_TILE / 2 - 10)}s3cret-key-value-1234</p>`,
    )
    const far = (await tile('styled.html')).words
    expect(far).toMatch(/^Far down\n/)
    expect(far).not.toContain('s3cr')
    expect(await tile('none.md')).toMatchObject({ words: '', why: 'none' })
  })

  it('is the file’s own bytes, and never what a link leads to', async () => {
    await wrote('a.pdf', PNG)
    await wrote('empty.csv', '')
    const file = (name: string) => read().file({ task: TASK, name })
    const got = await file('a.pdf')
    expect(got).toMatchObject({ name: 'a.pdf', bytes: PNG.length })
    expect(Buffer.concat((await got?.read.toArray()) ?? [])).toEqual(PNG)
    expect(await (await file('empty.csv'))?.read.toArray()).toEqual([])
    const outside = join(home, 'outside.txt')
    await writeFile(outside, 'secret')
    await symlink(outside, pathOf('link.txt'))
    expect(await file('link.txt')).toBeNull()
    expect(await file('none.md')).toBeNull()
  })
})

describe('what one is called', () => {
  const titles = async (q = '') =>
    Object.fromEntries(
      (await read().list({ from: 0, of: '', q })).documents.map((one) => [
        one.name,
        one.title?.words ?? null,
      ]),
    )

  it('is the title it was handed over with, else its file’s own, else nothing', async () => {
    await wrote('told.md', '# In the file', TASK, { documentTitle: 'As handed over' })
    await wrote('a.md', '---\nkind: plan\n---\n\n# The *plan* s3cret-key-value-1234\nx')
    await wrote('b.md', 'Words first\n# a comment')
    await wrote(
      'a.html',
      '<title>\n A page &amp; more &#8212; &quot;it&quot;</title><h1>Other</h1>',
    )
    await wrote('b.html', `<style>${'p{}'.repeat(9_000)}</style><h1>Its <i>heading</i></h1>`)
    await wrote('x.csv', '# no title,b')
    expect(await titles()).toEqual({
      'told.md': 'As handed over',
      'a.md': 'The plan …',
      'b.md': null,
      'a.html': 'A page & more — "it"',
      'b.html': 'Its heading',
      'x.csv': null,
    })
  })

  it('is read again where the file was written again', async () => {
    const one = read()
    const title = async () => (await one.list({ from: 0, of: '' })).documents[0]?.title?.words
    await wrote('a.md', '# One')
    expect(await title()).toBe('One')
    await wrote('a.md', '# Another')
    expect(await title()).toBe('Another')
  })

  it('is what a search reads, with its name, its task and what was said of it', async () => {
    await wrote('a.md', '# Ways to pay', TASK, { asked: 'Which of the three?' })
    await wrote('b.md', 'nothing s3cret-key-value-1234', 'site/checkout')
    const found = async (q: string) => Object.keys(await titles(q))
    expect(await found('PAY ways')).toEqual(['a.md'])
    expect(await found('three')).toEqual(['a.md'])
    expect(await found('checkout')).toEqual(['b.md'])
    expect(await found('pay checkout')).toEqual([])
    expect(await found('  ')).toHaveLength(2)
  })
})

describe('a film', () => {
  const asked = (name: string) => ({ task: TASK, name })

  it('is read in parts, and never what a link leads to or another kind of file', async () => {
    await wrote('a.mp4', '0123456789')
    await wrote('a.md', 'a')
    const film = await read().ranged(asked('a.mp4'))
    expect(film?.bytes).toBe(10)
    expect(Buffer.concat((await film?.read(2, 4).toArray()) ?? []).toString()).toBe('234')
    const again = await read().ranged(asked('a.mp4'))
    expect(again?.file).toBe(film?.file)
    await again?.close()
    await symlink(pathOf('a.mp4'), pathOf('link.mp4'))
    for (const name of ['a.md', 'link.mp4', 'none.mp4'])
      expect(await read().ranged(asked(name)), name).toBeNull()
    expect(troubles).toEqual([])
  })

  it('has the captions beside it, cleaned, and none where there are none', async () => {
    await wrote('a.mp4', 'x')
    await wrote('b.mp4', 'x')
    await wrote('a.srt', '1\n00:00:01,000 --> 00:00:02,000\nkey s3cret-key-value-1234\n')
    expect(await read().captions(asked('a.mp4'))).toBe(
      'WEBVTT\n\n1\n00:00:01.000 --> 00:00:02.000\nkey …\n',
    )
    expect(await read().captions(asked('b.mp4'))).toBeNull()
    expect(await read().captions(asked('a.srt'))).toBeNull()
    expect(troubles).toEqual([])
  })
})

describe('a document downloaded over tade/1', () => {
  const part = (name: string, from = 0, file: string | null = null, task = TASK) =>
    downloadPart(read(), { task, name, from, file })

  it('is its own bytes in parts that join, whatever kind it is, and not cleaned', async () => {
    const page = `<script>hi()</script> s3cret-key-value-1234\n${'é'.repeat(DOCUMENT_DOWNLOAD_PIECE)}`
    await wrote('a.html', page)
    const whole = Buffer.from(page)
    const parts: Buffer[] = []
    let file: string | null = null
    for (let from = 0; from < whole.length; from += DOCUMENT_DOWNLOAD_PIECE) {
      const got = await part('a.html', from, file)
      expect(got).toMatchObject({ from, bytes: whole.length, why: null })
      parts.push(Buffer.from(got?.data ?? '', 'base64'))
      file = got?.file ?? null
    }
    expect(parts).toHaveLength(3)
    expect(Buffer.concat(parts).equals(whole)).toBe(true)
    // Past its end there is nothing, and it is the same writing still.
    expect(await part('a.html', whole.length, file)).toMatchObject({ data: '', file, why: null })
    await wrote('b.zip', PNG)
    expect((await part('b.zip'))?.data).toBe(PNG.toString('base64'))
    // The read older devices have is still a film's or a PDF's alone.
    const older = DocumentFileSaid.parse(
      JSON.parse((await documentReads(() => read()).file?.(TASK, 'a.html', 0, '')) ?? ''),
    )
    expect(older).toMatchObject({ data: '', why: 'there is no such document' })
    expect(troubles).toEqual([])
  })

  it('is refused for another task’s, one nobody wrote, a link out of the folder and a climb', async () => {
    await wrote('theirs.md', 'theirs', 'site/checkout')
    await wrote('a.md', 'a')
    const outside = join(home, 'outside.md')
    await writeFile(outside, 'outside words')
    await symlink(outside, pathOf('link.md'))
    say('document_ready', TASK, { produces: pathOf('link.md'), bytes: 13 })
    for (const name of ['theirs.md', 'gone.md', 'link.md'])
      expect(await part(name), name).toEqual({
        from: 0,
        bytes: 0,
        data: '',
        file: '',
        why: 'there is no such document',
      })
    for (const name of ['../a.md', '/etc/passwd', 'x/../../a.md'])
      expect((await part(name))?.data ?? '', name).toBe('')
    expect((await part('theirs.md', 0, null, 'site/checkout'))?.bytes).toBe(6)
  })

  it('never joins a part of another writing onto the last', async () => {
    await wrote('a.md', 'one')
    const first = await part('a.md')
    await wrote('a.md', 'another, longer')
    const next = await part('a.md', 1, first?.file ?? null)
    expect(next?.data).toBe('')
    expect(next?.why).toBeTruthy()
  })
})

describe('a small preview over tade/1', () => {
  const beside = async (name: string, bytes: string | Buffer) => {
    const path = pathOf(name, TASK)
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, bytes)
  }

  it('is the words the page’s tile draws, and the pictures of a folder by name', async () => {
    await wrote('a.md', `# Plan s3cret-key-value-1234\n${'word '.repeat(9_000)}`)
    for (const n of [1, 2, 3, 4, 5]) await beside(`shots/${n}.png`, 'x')
    const reads = documentReads(() => read())
    const words = DocumentTileSaid.parse(JSON.parse((await reads.tile?.(TASK, 'a.md')) ?? ''))
    expect(words.words).toMatch(/^# Plan /)
    expect(words.words).not.toContain('s3cret')
    expect(words.why).toBeNull()
    const set = DocumentTileSaid.parse(JSON.parse((await reads.tile?.(TASK, 'shots/1.png')) ?? ''))
    expect(set.pictures).toHaveLength(4)
    expect(set.pictures.every((one) => one.startsWith('shots/'))).toBe(true)
    const none = DocumentTileSaid.parse(JSON.parse((await reads.tile?.(TASK, 'gone.md')) ?? ''))
    expect(none).toEqual({ words: '', pictures: [], why: 'there is no such document' })
  })

  it('is a picture made small in one frame, or why not', async () => {
    await beside('shot.png', PNG)
    await wrote('a.md', 'a')
    const made: number[] = []
    const reads = documentReads(
      () => read(),
      async (picture) => {
        made.push(picture.bytes.length)
        return { ...picture, width: 4, height: 2 }
      },
    )
    const small = DocumentSmallSaid.parse(JSON.parse((await reads.small?.(TASK, 'shot.png')) ?? ''))
    expect(small).toMatchObject({ type: 'image/png', bytes: PNG.length, width: 4, height: 2 })
    expect(Buffer.from(small.data, 'base64')).toEqual(PNG)
    expect(made).toEqual([PNG.length])
    const text = DocumentSmallSaid.parse(JSON.parse((await reads.small?.(TASK, 'a.md')) ?? ''))
    expect(text).toMatchObject({ type: null, data: '' })
    expect(text.why).toBeTruthy()
    // One that could not be made small enough for a frame is its name on the tile.
    const big = documentReads(
      () => read(),
      async (picture) => ({ ...picture, bytes: Buffer.alloc(THUMB_BYTES + 1) }),
    )
    const over = DocumentSmallSaid.parse(JSON.parse((await big.small?.(TASK, 'shot.png')) ?? ''))
    expect(over).toMatchObject({ type: null, why: 'the picture is too big to send' })
  })
})

describe('a film and a PDF, sent to a device', () => {
  const reads = () => documentReads(() => read())
  const part = async (name: string, from = 0, file = '') =>
    DocumentFileSaid.parse(JSON.parse((await reads().file?.(TASK, name, from, file)) ?? ''))

  it('go a part at a time, from wherever they are asked', async () => {
    const whole = Buffer.from(Array.from({ length: DOCUMENT_FILE_PIECE + 5 }, (_, n) => n % 251))
    await wrote('a.mp4', whole)
    await wrote('a.pdf', '%PDF-1.7')
    await wrote('a.md', 'a')
    const first = await part('a.mp4')
    expect(first).toMatchObject({ type: 'video/mp4', from: 0, bytes: whole.length, why: null })
    const last = await part('a.mp4', DOCUMENT_FILE_PIECE, first.file)
    const both = [first, last].map((one) => Buffer.from(one.data, 'base64'))
    expect(Buffer.concat(both).equals(whole)).toBe(true)
    expect(await part('a.mp4', whole.length, first.file)).toMatchObject({ data: '', why: null })
    expect(await part('a.mp4', 1, 'another')).toMatchObject({
      data: '',
      why: 'it was written again',
    })
    const pdf = await part('a.pdf')
    expect([pdf.type, Buffer.from(pdf.data, 'base64').toString()]).toEqual([
      'application/pdf',
      '%PDF-1.7',
    ])
    // What has words is read cleaned, as a piece, and never as its own bytes.
    for (const name of ['a.md', 'gone.mp4'])
      expect(await part(name), name).toMatchObject({
        type: null,
        data: '',
        why: expect.any(String),
      })
  })

  it('say one that could not be read, and write down why', async () => {
    await wrote('a.mp4', 'film')
    const broken = documentReads(() => ({
      ...read(),
      ranged: async (wanted) => {
        const film = await read().ranged(wanted)
        if (film === null) return null
        await film.close()
        const gone = () => new Readable().destroy(new Error('the disk went'))
        return { ...film, read: gone }
      },
    }))
    const got = DocumentFileSaid.parse(
      JSON.parse((await broken.file?.(TASK, 'a.mp4', 0, '')) ?? ''),
    )
    expect(got).toMatchObject({ type: null, data: '', why: 'it could not be read' })
    expect(troubles).toEqual([`${TASK}: the disk went`])
  })

  it('go with the captions beside the film, in parts, and with none where there are none', async () => {
    await wrote('a.mp4', 'x')
    await wrote('b.mp4', 'x')
    const line = '00:01.000 --> 00:02.000\nHello there.\n\n'
    await writeFile(pathOf('a.vtt'), `WEBVTT\n\n${line.repeat(400)}`)
    const said = async (name: string, from = 0) =>
      DocumentCaptionsSaid.parse(JSON.parse((await reads().captions?.(TASK, name, from)) ?? ''))
    let words = ''
    for (let from: number | null = 0; from !== null; ) {
      const got = await said('a.mp4', from)
      words += got.words
      from = got.next
    }
    expect(words).toBe(await read().captions({ task: TASK, name: 'a.mp4' }))
    expect(words.length).toBeGreaterThan(DOCUMENT_CAPTIONS_PIECE)
    expect(await said('b.mp4')).toEqual({ words: '', from: 0, next: null, why: null })
  })
})

describe('whose they are', () => {
  it('is one project’s, a group’s or an orchestrator’s, and nothing of a scope that is gone', async () => {
    await wrote('a.md', 'a')
    await wrote('b.md', 'b', 'site/home')
    const ones = async (of: string) =>
      (await read().list({ from: 0, of })).documents.map((one) => one.name)
    expect(await ones('')).toHaveLength(2)
    expect(await ones('p:site')).toEqual(['b.md'])
    expect(await ones('gone')).toEqual([])
    const scopes = [{ id: 'web', name: 'Web', projects: ['site'] }]
    expect(projectsOf(scopes, 'web')).toEqual(['site'])
    expect(documentScopes(config)).toEqual([])
  })
})

describe('an .html one, as the page it is', () => {
  const page = (name: string) => read().html({ task: TASK, name })

  it('is whole and cleaned, and no other kind of file is a page', async () => {
    await wrote('plan.html', '<h1>Plan</h1><p>s3cret-key-value-1234</p>')
    await wrote('plan.md', '# Plan')
    const got = await page('plan.html')
    expect(got.why).toBeNull()
    expect(got.html).toContain('<h1>Plan</h1>')
    expect(got.html).not.toContain('s3cret')
    expect(await page('plan.md')).toEqual({ html: '', why: 'none' })
    expect(await page('gone.html')).toEqual({ html: '', why: 'none' })
  })

  it('runs its scripts unless they are off, or anything like a key is in it', async () => {
    await wrote('plan.html', '<script>go()</script>')
    await wrote('known.html', '<script>const k="s3cret-key-value-1234"</script>')
    await wrote('shaped.html', `<script>const k="ghp_${'a1B2'.repeat(9)}"</script>`)
    expect((await page('plan.html')).scripts).toBe('on')
    expect((await page('known.html')).scripts).toBe('keys')
    expect((await page('shaped.html')).scripts).toBe('keys')
    config = ConfigSchema.parse({
      projects: { app: { root: '/app' } },
      documents: { scripts: false },
    })
    for (const name of ['plan.html', 'known.html'])
      expect((await page(name)).scripts, name).toBe('off')
  })

  it('is not drawn past what a page may be', async () => {
    await wrote('big.html', 'x'.repeat(2_000_001))
    expect((await page('big.html')).why).toBe('too long')
  })
})

describe('its project’s house style', () => {
  const style = async (text: string, project = 'app') => {
    const path = houseStylePath(home, project)
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, text)
  }
  const ACME = `name: Acme
colours:
  light: { paper: '#ffffff', ink: '#111111', accent: '#15803d' }
`

  it('goes with the first words of a page, and with no others', async () => {
    await wrote('a.md', `# A\n\n${'words\n\n'.repeat(40_000)}`)
    expect((await piece('a.md')).house).toBeUndefined()
    await style(ACME, 'site')
    expect((await piece('a.md')).house).toBeUndefined()
    await style(ACME)
    const first = await piece('a.md')
    expect(first.house).toMatchObject({ name: 'Acme', light: { link: '#15803d' }, dark: null })
    expect(Buffer.byteLength(first.words)).toBeLessThan(DOCUMENT_PIECE)
    expect((await piece('a.md', first.next ?? 0, first.file)).house).toBeUndefined()
  })

  it('is Tade’s and said where its own does not read', async () => {
    await wrote('a.md', '# A')
    await style('name: Acme')
    const got = await piece('a.md')
    expect(got).toMatchObject({ words: '# A', why: null })
    expect(got.house).toBeUndefined()
    expect(troubles.join()).toContain('app’s house style'.replace('’', "'"))
  })
})
