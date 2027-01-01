import { mkdir, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { answered, WALLS } from '../src/walls.js'

// What a page an agent wrote may be answered with while it is photographed.

let folder: string
let job: { kind: string; file: string; folder: string; assets: string; look: null }

beforeEach(async () => {
  const home = await tmp('tade-walls-')
  folder = join(home, 'task')
  const assets = join(home, 'assets')
  await mkdir(join(assets, 'next'), { recursive: true })
  await mkdir(folder)
  await writeFile(join(home, 'secret.png'), 'secret')
  await writeFile(join(assets, 'next', 'desk.css'), 'body{}')
  await writeFile(join(folder, 'plan.md'), '# Plan')
  await writeFile(join(folder, 'own.png'), 'own')
  await writeFile(join(folder, 'notes.txt'), 'words')
  await symlink(join(home, 'secret.png'), join(folder, 'link.png'))
  job = { kind: 'markdown', file: join(folder, 'plan.md'), folder, assets, look: null }
})

describe('a page being photographed', () => {
  it('reads its words, the template and its own pictures', async () => {
    expect((await answered(job, '/'))?.contentType).toContain('text/html')
    expect(JSON.parse(String((await answered(job, '/job'))?.body)).words).toBe('# Plan')
    expect(String((await answered(job, '/assets/next/desk.css'))?.body)).toBe('body{}')
    expect(String((await answered(job, '/beside/own.png'))?.body)).toBe('own')
  })

  it('reads nothing outside its folder, through a link or a path, and no other kind', async () => {
    for (const path of [
      '/beside/../secret.png',
      '/beside/link.png',
      '/beside/notes.txt',
      '/beside/gone.png',
      '/assets/../secret.png',
      '/elsewhere.png',
    ])
      expect(await answered(job, path), path).toBeNull()
  })

  it('is given nothing but itself where it is HTML, under a policy that loads nothing', async () => {
    const html = { ...job, kind: 'html' }
    expect((await answered(html, '/'))?.headers).toEqual({ 'content-security-policy': WALLS })
    expect(WALLS).toMatch(/^default-src 'none'/)
    expect(WALLS).not.toMatch(/https?:|\*|connect-src/)
    for (const path of ['/job', '/beside/own.png', '/assets/next/desk.css'])
      expect(await answered(html, path), path).toBeNull()
  })
})
