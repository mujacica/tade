import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { png, pngSize } from '../../../../test/fixtures/png.ts'
import { fittingCopy, pictureForModel } from '../src/fit.ts'

// A copy of a picture that fits a model, beside the picture, for a harness that cannot shrink one.

describe('a fitting copy', () => {
  it('of a screenshot wider than a model takes is written beside it, 2000 px wide', async () => {
    const dir = tmp('tade-fit-')
    const shot = join(dir, 'tade-clipboard-1.png')
    // The size of the one a durable agent could not read.
    writeFileSync(shot, png(3384, 222))
    const copy = await fittingCopy(shot)
    expect(copy).toBe(join(dir, 'tade-clipboard-1.fitted.png'))
    const size = pngSize(readFileSync(copy as string))
    expect(size.width).toBe(2000)
    expect(size.height).toBe(Math.round((222 * 2000) / 3384))
    // The original stays as it was: the person's picture is never replaced.
    expect(pngSize(readFileSync(shot))).toEqual({ width: 3384, height: 222 })
  })

  it('is none for a picture that fits already, or anything that is not one', async () => {
    const dir = tmp('tade-fit-')
    const small = join(dir, 'small.png')
    writeFileSync(small, png(800, 200))
    expect(await fittingCopy(small)).toBeNull()
    expect(existsSync(join(dir, 'small.fitted.png'))).toBe(false)
    const broken = join(dir, 'broken.png')
    writeFileSync(broken, Buffer.from('89504e470d0a1a0a', 'hex'))
    expect(await fittingCopy(broken)).toBeNull()
    const notes = join(dir, 'notes.txt')
    writeFileSync(notes, 'words')
    expect(await fittingCopy(notes)).toBeNull()
  })

  it('throws where it could not look, rather than saying the picture fitted', async () => {
    const dir = tmp('tade-fit-')
    await expect(fittingCopy(join(dir, 'gone.png'))).rejects.toThrow(/ENOENT/)
    const shot = join(dir, 'shot.png')
    writeFileSync(shot, png(3000, 100))
    // Never a wait without a deadline: somebody is waiting for their message to go.
    const never = Promise.resolve({ prepare: () => new Promise<never>(() => {}) })
    await expect(fittingCopy(shot, 50, never)).rejects.toThrow('not shrunk within 0.05 s')
  })
})

describe('a picture for a model', () => {
  it('is shrunk where it is too big, as it is where it fits, and none where it is no picture', async () => {
    const big = await pictureForModel(png(3384, 222), 'shot.png')
    expect(pngSize(Buffer.from(big?.data ?? '', 'base64')).width).toBe(2000)
    expect((await pictureForModel(png(40, 30), 'shot.png'))?.mimeType).toBe('image/png')
    expect(await pictureForModel(Buffer.from('words'), 'shot.png')).toBeNull()
    expect(await pictureForModel(png(40, 30), 'notes.md')).toBeNull()
  })
})
