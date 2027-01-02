import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { taskDocumentsDir } from '@tade/core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { askedDocument, documentAsked } from '../src/asked-document.ts'

// Which document a question is about, where its words only say where it is.

const TASK = 'app/mock'
let home = ''
let folder = ''

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'tade-asked-'))
  folder = taskDocumentsDir(home, TASK)
  await mkdir(folder, { recursive: true })
  await writeFile(join(folder, 'mock.html'), '<title>Three directions</title>')
})
afterEach(() => rm(home, { recursive: true, force: true }))

describe('the document a question is about', () => {
  const path = () => join(folder, 'mock.html')

  it('is found by where its words say it is, with a full stop after it', async () => {
    const found = await askedDocument(home, TASK, `It is ready: ${path()}. Which one?`)
    expect(found).toMatchObject({ task: TASK, path: path() })
  })

  it('is found with the home folder written short, and for a question of no task', async () => {
    const words = 'See ~/.tade/projects/app/documents/mock/mock.html. Which one?'
    expect((await askedDocument(home, TASK, words))?.path).toBe(path())
    expect((await askedDocument(home, null, words))?.task).toBe(TASK)
  })

  it('is none where the words name nothing that is there, or somewhere else', async () => {
    for (const words of [
      'Which one?',
      `Read ${join(folder, 'gone.html')}?`,
      `Read ${folder}/../../other/documents/mock/mock.html/../../../secret?`,
      'Read /etc/hosts?',
    ])
      expect(await askedDocument(home, TASK, words)).toBeNull()
  })

  it('is never what a link in its place leads to', async () => {
    await writeFile(join(home, 'secret.md'), 'no')
    await symlink(join(home, 'secret.md'), join(folder, 'link.md'))
    expect(await askedDocument(home, TASK, `Read ${join(folder, 'link.md')}?`)).toBeNull()
  })
  it('is none, and never a throw, where the words of no task climb out of the projects', async () => {
    for (const words of [
      'Read /projects/../documents/../x?',
      'Read /projects/app/documents/../x?',
      'Read /projects/../documents/mock/mock.html?',
      `Read ${folder}/../mock/mock.html?`,
    ])
      expect(await askedDocument(home, null, words), words).toBeNull()
  })

  it('says a look that failed, and lets the question go out without it', async () => {
    const lines: { type: string; detail?: Record<string, unknown> }[] = []
    const log = { append: async (line: (typeof lines)[number]) => lines.push(line) }
    // No disk takes a path with a NUL in it: a failure that is not "nothing there".
    const words = `Read ${join(folder, 'mo\0ck.html')}?`
    await expect(askedDocument(home, TASK, words)).rejects.toThrow()
    expect(await documentAsked(log, home, TASK, words)).toBeNull()
    expect(lines).toMatchObject([
      { type: 'warning', detail: { message: expect.stringContaining('Could not look') } },
    ])
  })
})
