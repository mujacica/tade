import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { carriedFolder, writeCarried } from '../src/supervised.ts'

// What a box's agent is carried of the host's, written by its node where the
// box sees it read-only: each piece in a folder of its own, kept by its name,
// every file read-only.

it('writes each piece by its name in a place of its own, every file read-only', async () => {
  const root = join(tmp('tade-carried-'), 'skills')
  const paths = await writeCarried(root, [
    {
      name: 'greet',
      kind: 'folder',
      files: [
        { path: 'SKILL.md', text: 'Say hello.\n' },
        { path: 'img/dot.bin', base64: Buffer.from([0, 1, 2]).toString('base64') },
      ],
    },
    // Two may share a name: each is its own.
    { name: 'greet', kind: 'folder', files: [] },
    { name: 'ext.ts', kind: 'file', files: [{ path: 'ext.ts', text: 'export {}\n' }] },
  ])
  expect(paths).toEqual([
    join(root, '0', 'greet'),
    join(root, '1', 'greet'),
    join(root, '2', 'ext.ts'),
  ])
  expect(readFileSync(join(paths[0]!, 'SKILL.md'), 'utf8')).toBe('Say hello.\n')
  expect([...readFileSync(join(paths[0]!, 'img', 'dot.bin'))]).toEqual([0, 1, 2])
  expect(statSync(paths[1]!).isDirectory()).toBe(true)
  expect(readFileSync(paths[2]!, 'utf8')).toBe('export {}\n')
  // Whatever the node's umask: a box is shown them as they are.
  expect(statSync(join(paths[0]!, 'SKILL.md')).mode & 0o777).toBe(0o444)
  expect(statSync(paths[2]!).mode & 0o777).toBe(0o444)
  expect(statSync(join(paths[0]!, 'img')).mode & 0o777).toBe(0o755)
  expect(statSync(paths[1]!).mode & 0o777).toBe(0o755)
})

it('refuses a file that was carried as one and is not', async () => {
  const root = tmp('tade-carried-')
  await expect(
    writeCarried(root, [{ name: 'ext.ts', kind: 'file', files: [{ path: 'other.ts', text: '' }] }]),
  ).rejects.toThrow(/carried as a file, and is not one/)
})

it('is a short folder of the node’s, one per box', () => {
  expect(carriedFolder('/n', 'a-box')).toMatch(/^\/n\/k\/[0-9a-f]{10}$/)
  expect(carriedFolder('/n', 'a-box')).not.toBe(carriedFolder('/n', 'b-box'))
})
