import { chmodSync, mkdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  blobOf,
  type From,
  Moved,
  NotThere,
  type SaveCall,
  SOURCE_MOST,
  treeWanted,
} from '@tade/web'
import { beforeEach, describe, expect, it } from 'vitest'
import { mkrepo, type Repo } from '../../../../test/fixtures/mkrepo.ts'
import { saveActing } from '../../src/wire/web-save.ts'
import { type TreesHeld, treesFor } from '../../src/wire/web-trees.ts'
import { configOf, held as nothingHeld } from './trees-held.ts'

// A file edited in the page, out of a real repository: all of it read with its
// blob's id, and written back only where it is still that blob — in the
// project's checkout or a task's own tree, never past either, never through a
// link, and never into git's own folder.

const KEY = 's3cret-key-value-1234'
const FROM: From = { how: 'remote', device: '00112233445566aa' }
let repo: Repo
let held: TreesHeld
let worktrees: Map<string, string>
let hurried: string[]

beforeEach(() => {
  repo = mkrepo()
  worktrees = new Map()
  hurried = []
  held = nothingHeld(repo.home, {
    config: () => configOf(repo.root),
    live: () => ({
      worktreeOf: (task) => worktrees.get(task) ?? null,
      baseOf: () => null,
      overrideLines: [],
    }),
    known: () => [KEY],
    places: () => ({ work: null, tade: repo.home, home: '/home/somebody' }),
  })
})

async function source(path: string, task = '') {
  const wanted = treeWanted('source', new URLSearchParams({ project: 'app', task, path }))
  if (wanted === null) throw new Error('that was not an ask')
  return treesFor(held).read('source', wanted)
}

const saving = () => saveActing({ held, hurry: (task) => void hurried.push(task) })
const call = (over: Partial<SaveCall>): SaveCall => ({
  project: 'app',
  task: '',
  path: 'a.ts',
  text: '',
  was: '',
  ...over,
})
const onDisk = (path: string, root = repo.root) => readFileSync(join(root, path), 'utf8')

describe('a file opened to be edited', () => {
  it('is all of it, with the id git gives its blob, whether git tracks it or not', async () => {
    repo.commit('start', { 'a.ts': 'one\ntwo\n' })
    repo.write({ 'fresh.ts': 'new\n' })
    const got = await source('a.ts')
    expect(got).toMatchObject({ path: 'a.ts', text: 'one\ntwo\n', crlf: false, why: null })
    expect(got.blob).toBe(repo.git('hash-object', 'a.ts').trim())
    expect((await source('fresh.ts')).blob).toBe(repo.git('hash-object', 'fresh.ts').trim())
  })

  it('is nothing where it holds a key, names this machine, is too big, or is not there', async () => {
    repo.write({
      'key.env': `TOKEN=${KEY}\n`,
      'home.ts': `const at = '${repo.home}/x'\n`,
      'big.txt': 'x'.repeat(SOURCE_MOST + 1),
      'pic.png': '\u0000PNG',
    })
    mkdirSync(join(repo.root, 'folder'))
    symlinkSync('/etc/hosts', join(repo.root, 'out'))
    expect((await source('key.env')).why).toBe('kept here')
    expect((await source('key.env')).text).toBe('')
    expect((await source('home.ts')).why).toBe('kept here')
    expect((await source('big.txt')).why).toBe('too big')
    expect((await source('pic.png')).why).toBe('binary')
    expect((await source('folder')).why).toBe('gone')
    for (const path of ['out', 'nowhere.ts']) expect((await source(path)).why, path).toBe('none')
  })
})

describe('a file saved', () => {
  it('is written whole where it is still what was read, keeping its mode, and says its new blob', async () => {
    repo.commit('start', { 'run.sh': '#!/bin/sh\necho one\n' })
    chmodSync(join(repo.root, 'run.sh'), 0o755)
    const read = await source('run.sh')
    const text = '#!/bin/sh\necho two\n'
    const got = await saving().save(call({ path: 'run.sh', text, was: read.blob }), FROM)
    expect(got).toEqual({ did: true, rev: blobOf(Buffer.from(text)), said: 'Saved run.sh' })
    expect(onDisk('run.sh')).toBe(text)
    expect(statSync(join(repo.root, 'run.sh')).mode & 0o777).toBe(0o755)
    expect((await source('run.sh')).blob).toBe(got.rev)
    // Nothing of its own was left beside it.
    expect(repo.git('status', '--porcelain', '--untracked-files=all').trim()).toBe('M run.sh')
    // The same words again are already so.
    const again = await saving().save(call({ path: 'run.sh', text, was: got.rev }), FROM)
    expect(again).toMatchObject({ did: false, rev: got.rev })
  })

  it('is refused where the file moved since it was read, and left as the other wrote it', async () => {
    repo.commit('start', { 'a.ts': 'one\n' })
    const read = await source('a.ts')
    writeFileSync(join(repo.root, 'a.ts'), 'its agent wrote this\n')
    const refused = saving().save(call({ text: 'mine\n', was: read.blob }), FROM)
    await expect(refused).rejects.toBeInstanceOf(Moved)
    await expect(refused).rejects.toMatchObject({
      rev: blobOf(Buffer.from('its agent wrote this\n')),
    })
    expect(onDisk('a.ts')).toBe('its agent wrote this\n')
  })

  it('writes its lines back as they ended, and the mark at its start with them', async () => {
    writeFileSync(join(repo.root, 'win.bat'), '\uFEFFecho one\r\nexit\r\n')
    const read = await source('win.bat')
    expect(read).toMatchObject({ text: '\uFEFFecho one\nexit\n', crlf: true })
    await saving().save(
      call({ path: 'win.bat', text: '\uFEFFecho two\nexit\n', was: read.blob }),
      FROM,
    )
    expect(onDisk('win.bat')).toBe('\uFEFFecho two\r\nexit\r\n')
  })

  it('is in a task’s own tree where it names one, and tells the window to look again', async () => {
    const tree = join(repo.home, 'tree')
    repo.git('worktree', 'add', '-q', '-b', 'tade/one', tree)
    worktrees.set('app/one', tree)
    writeFileSync(join(tree, 'mine.ts'), 'old\n')
    const read = await source('mine.ts', 'app/one')
    await saving().save(
      call({ task: 'app/one', path: 'mine.ts', text: 'new\n', was: read.blob }),
      FROM,
    )
    expect(onDisk('mine.ts', tree)).toBe('new\n')
    expect(hurried).toEqual(['app/one'])
    await expect(
      saving().save(call({ task: 'app/gone', path: 'mine.ts', text: 'x', was: read.blob }), FROM),
    ).rejects.toBeInstanceOf(NotThere)
  })

  it('never writes through a link, out of its tree, into git’s own folder, or a file that is not there', async () => {
    const outside = join(repo.home, 'outside.txt')
    writeFileSync(outside, 'theirs\n')
    symlinkSync(outside, join(repo.root, 'link.txt'))
    symlinkSync(repo.home, join(repo.root, 'away'))
    const was = blobOf(Buffer.from('theirs\n'))
    for (const path of ['link.txt', 'away/outside.txt', '.git/config', 'nowhere.ts']) {
      await expect(
        saving().save(call({ path, text: 'mine\n', was }), FROM),
        path,
      ).rejects.toBeInstanceOf(NotThere)
    }
    expect(readFileSync(outside, 'utf8')).toBe('theirs\n')
  })

  it('saves one file once at a time', async () => {
    repo.commit('start', { 'a.ts': 'one\n' })
    const read = await source('a.ts')
    const one = saving()
    const both = await Promise.allSettled([
      one.save(call({ text: 'first\n', was: read.blob }), FROM),
      one.save(call({ text: 'second\n', was: read.blob }), FROM),
    ])
    expect(both.map((each) => each.status)).toEqual(['fulfilled', 'rejected'])
    expect(onDisk('a.ts')).toBe('first\n')
  })
})
