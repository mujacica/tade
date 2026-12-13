import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { mkrepo, runGit, tmp } from '../../../test/fixtures/mkrepo.ts'
import {
  Assembly,
  fetchBundle,
  makeBundle,
  PIECE_BYTES,
  pieceOf,
  receive,
  tipsOf,
} from '../src/git-bundle.ts'

describe('carrying work as a bundle', () => {
  it('carries only the commits the far side lacks, in pieces, and fetches them there', async () => {
    const near = mkrepo()
    const far = join(tmp('tade-far-'), 'far')
    runGit(join(far, '..'), 'clone', '-q', near.root, far)
    near.git('checkout', '-q', '-b', 'tade/x')
    // Big enough to need more than one piece, and not compressible to less.
    const noise = Array.from({ length: PIECE_BYTES / 8 }, (_, i) =>
      ((i * 2654435761) % 4294967296).toString(36),
    ).join('\n')
    const tip = near.commit('work', { 'noise.txt': noise, 'more.txt': `${noise}\n${noise}` })

    const made = await makeBundle(
      near.root,
      ['refs/heads/tade/x'],
      await tipsOf(far),
      join(tmp(), 'out.bundle'),
    )
    expect(made.file).not.toBeNull()
    expect(made.size).toBeGreaterThan(0)
    const got = await receive(made, join(tmp(), 'in.bundle'), (offset) =>
      pieceOf(made.file as string, offset),
    )
    await fetchBundle(far, got, ['refs/heads/tade/x:refs/heads/tade/x'])
    expect(runGit(far, 'rev-parse', 'tade/x').trim()).toBe(tip)

    // Nothing new: nothing to carry.
    const again = await makeBundle(
      near.root,
      ['refs/heads/tade/x'],
      await tipsOf(far),
      join(tmp(), 'again.bundle'),
    )
    expect(again.file).toBeNull()
  })

  it('refuses a piece out of order, one past the end, and a whole that is not what its hash said', async () => {
    const dir = tmp()
    const a = new Assembly(join(dir, 'a'), 4, 'f'.repeat(64))
    await expect(a.add(1, Buffer.from('x').toString('base64'))).rejects.toThrow(
      'a piece at 1 where 0 was next',
    )
    await expect(a.add(0, Buffer.from('12345').toString('base64'))).rejects.toThrow('runs past')
    await a.add(0, Buffer.from('1234').toString('base64'))
    await expect(a.done()).rejects.toThrow('not what its sha256 said')
    expect(() => new Assembly(join(dir, 'b'), -1, 'f'.repeat(64))).toThrow('not one that is taken')
  })

  it('will not fetch from a file git cannot verify', async () => {
    const repo = mkrepo()
    const file = join(tmp(), 'bad.bundle')
    writeFileSync(file, 'not a bundle')
    await expect(fetchBundle(repo.root, file, ['refs/heads/x:refs/heads/x'])).rejects.toThrow()
  })
})
