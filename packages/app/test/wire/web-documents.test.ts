import { mkdir, symlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { type Document, type TadeEvent, taskDir, taskDocumentsDir } from '@tade/core'
import { DOCUMENT_PICTURE, DOCUMENT_PIECE } from '@tade/web'
import { beforeEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import {
  documentName,
  documentsFor,
  documentsHeld,
  readDocumentBrief,
} from '../../src/wire/web-documents.ts'

// The documents a page reads, on a real disk: which there are, one read a piece
// at a time and never past it, and a picture only ever out of its own folder.

const TASK = 'app/plan'
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')

let home: string
let lines: TadeEvent[]
let troubles: string[]

beforeEach(async () => {
  home = await tmp('tade-web-documents')
  lines = []
  troubles = []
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
    const got = await read().list({ from: 0 })
    expect(got).toMatchObject({ all: 3, waiting: 1, why: null })
    expect(got.documents.map((one) => [one.name, one.state, one.decided?.by])).toEqual([
      ['b.md', 'written', undefined],
      ['c.md', 'written', 'you'],
      ['a.md', 'deleted', undefined],
    ])
    expect(got.documents[0]?.asked?.words).toBe('Which? … in …')
    expect((await read().list({ from: 2 })).documents).toHaveLength(1)
    expect(await read(() => null).list({ from: 0 })).toMatchObject({ why: 'early', all: 0 })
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
