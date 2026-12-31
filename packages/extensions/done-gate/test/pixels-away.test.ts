import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { sharesApart } from '../src/pixels-away.ts'
import { png } from './png.ts'

// Comparing on a thread: an answer for each pair in order, or a throw that
// says why there is none — never a share nobody worked out.

describe('comparing pictures on a thread', () => {
  const dir = tmp('tade-pixels-')
  const file = (name: string, shade: number) => {
    writeFileSync(
      join(dir, name),
      png(20, 20, () => shade),
    )
    return join(dir, name)
  }
  const [dark, light] = [file('dark.png', 40), file('light.png', 200)]

  it('answers each pair in the order given, and nothing for none', async () => {
    expect(
      await sharesApart([
        [dark, light],
        [dark, dark],
      ]),
    ).toEqual([1, 0])
    expect(await sharesApart([])).toEqual([])
  })

  it('throws past its time limit, saying so', async () => {
    await expect(sharesApart([[dark, light]], 1)).rejects.toThrow(
      'comparing the pictures took longer than 0.001s',
    )
  })

  it('throws where a picture cannot be read, saying which way it failed', async () => {
    await expect(sharesApart([[dark, join(dir, 'gone.png')]])).rejects.toThrow(
      /comparing the pictures failed: ENOENT.*gone\.png/,
    )
  })
})
