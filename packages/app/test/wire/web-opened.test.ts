import { mkdir, symlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { type Document, taskDocumentsDir } from '@tade/core'
import { beforeEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { allowedPath, type OpenedHeld, openedFor, rootsOf } from '../../src/wire/web-opened.ts'

// A file opened from a path the person's own device was shown, on a real disk:
// a document and a file in an open project open; a way out with `..`, a link
// that leads out, Tade's home past its documents and a `.env` never do.

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')

let home: string
let tade: string
let project: string
let documents: Document[]
let troubles: string[]

beforeEach(async () => {
  home = await tmp('tade-web-opened')
  tade = join(home, '.tade')
  project = join(home, 'code', 'app')
  documents = []
  troubles = []
  await mkdir(project, { recursive: true })
  await writeFile(join(project, 'README.md'), '# App\n\nkey sk-ant-abcdefghijklmnopqrstuvwx\n')
  await writeFile(join(project, '.env'), 'TOKEN=1\n')
  await writeFile(join(project, 'shot.png'), PNG)
  await mkdir(join(home, 'elsewhere'), { recursive: true })
  await writeFile(join(home, 'elsewhere', 'private.md'), 'nope\n')
  await mkdir(join(tade, 'projects', 'app'), { recursive: true })
  await writeFile(join(tade, 'config.yaml'), 'keys: here\n')
})

const held = (): OpenedHeld => ({
  home,
  tade,
  places: () => [project],
  projects: () => ['app'],
  documents: () => documents,
  known: () => ['sk-ant-abcdefghijklmnopqrstuvwx'],
  trouble: (err) => troubles.push(err.message),
})

async function documentAt(task: string, name: string, text: string): Promise<string> {
  const path = join(taskDocumentsDir(tade, task), name)
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, text)
  documents.push({ task, path, state: 'written' } as Document)
  return path
}

describe('a file beside a document', () => {
  it('opens in the document view too, by its task and name: a page, a film, a deck', async () => {
    await documentAt('app/plan', 'plan.md', '# Plan')
    const deck = join(taskDocumentsDir(tade, 'app/plan'), 'deck', 'a.html')
    await mkdir(dirname(deck), { recursive: true })
    await writeFile(deck, '<p>hi</p>')
    const got = await openedFor(held()).piece({ path: deck, from: 0, file: '' })
    expect(got.doc).toEqual({ task: 'app/plan', name: 'deck/a.html' })
  })
})

describe('which file opens', () => {
  it('says where, as a page is shown it', () => {
    expect(rootsOf(held())).toEqual([
      { at: '~/.tade/projects', documents: true },
      { at: '~/code/app', documents: false },
    ])
  })

  it('opens a document, and says it is one so the page opens its own view', async () => {
    await documentAt('app/plan', 'plan.md', '# Plan\n\nIn ~/code/app.\n')
    const got = await openedFor(held()).piece({
      path: '~/.tade/projects/app/documents/plan/plan.md',
      from: 0,
      file: '',
    })
    expect(got).toMatchObject({
      why: null,
      kind: 'markdown',
      doc: { task: 'app/plan', name: 'plan.md' },
    })
    expect(got.words).toContain('# Plan')
  })

  it('opens a file in an open project, its keys taken out', async () => {
    const got = await openedFor(held()).piece({ path: '~/code/app/README.md', from: 0, file: '' })
    expect(got).toMatchObject({ why: null, kind: 'markdown', doc: null })
    expect(got.words).toContain('# App')
    expect(got.words).not.toContain('sk-ant-')
    const abs = await openedFor(held()).piece({
      path: join(project, 'README.md'),
      from: 0,
      file: '',
    })
    expect(abs.why).toBeNull()
  })

  it('refuses a way out with ..', async () => {
    for (const path of [
      '~/code/app/../../elsewhere/private.md',
      '~/code/app/../../.tade/config.yaml',
    ])
      expect((await openedFor(held()).piece({ path, from: 0, file: '' })).why, path).toBe('refused')
  })

  it('refuses a link that leads out, whatever it is called', async () => {
    await symlink(join(home, 'elsewhere', 'private.md'), join(project, 'notes.md'))
    await symlink(join(home, 'elsewhere'), join(project, 'docs'))
    await symlink(join(tade, 'config.yaml'), join(project, 'settings.md'))
    for (const path of [
      '~/code/app/notes.md',
      '~/code/app/docs/private.md',
      '~/code/app/settings.md',
    ])
      expect(await allowedPath(held(), path), path).toBeNull()
  })

  it('refuses .env, and a link to one', async () => {
    await symlink(join(project, '.env'), join(project, 'plain.txt'))
    expect(
      (await openedFor(held()).piece({ path: '~/code/app/.env', from: 0, file: '' })).why,
    ).toBe('refused')
    expect(await allowedPath(held(), '~/code/app/plain.txt')).toBeNull()
  })

  it('refuses Tade’s home past a project’s documents, and anywhere outside', async () => {
    for (const path of [
      '~/.tade/config.yaml',
      '~/.tade/projects/app/tasks/x/context.md',
      '~/elsewhere/private.md',
      '/etc/hosts',
      'code/app/README.md',
    ]) {
      expect(await allowedPath(held(), path), path).toBeNull()
    }
  })

  it('sends a picture by its bytes, and says it is one when read as text', async () => {
    const half = openedFor(held())
    expect((await half.piece({ path: '~/code/app/shot.png', from: 0, file: '' })).kind).toBe(
      'picture',
    )
    expect(await half.picture({ path: '~/code/app/shot.png' })).toMatchObject({ type: 'image/png' })
    expect(await half.picture({ path: '~/code/app/README.md' })).toBeNull()
    expect(troubles).toEqual([])
  })
})

describe('an HTML file as its page', () => {
  it('is answered whole with its keys taken out, and nothing else is a page', async () => {
    await writeFile(join(project, 'a.html'), '<p>sk-ant-abcdefghijklmnopqrstuvwx</p>')
    await writeFile(join(home, 'elsewhere', 'b.html'), '<p>nope</p>')
    const half = openedFor(held())
    const got = await half.page({ path: '~/code/app/a.html' })
    expect(got).toContain('<p>')
    expect(got).not.toContain('sk-ant-abcdefghijklmnopqrstuvwx')
    expect(await half.page({ path: '~/code/app/README.md' })).toBeNull()
    expect(await half.page({ path: '~/elsewhere/b.html' })).toBeNull()
  })
})
