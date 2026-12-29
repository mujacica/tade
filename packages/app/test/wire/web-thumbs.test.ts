import { THUMB_BYTES, THUMB_EDGE } from '@tade/protocol/attachments'
import { ATTACHED, attachedPicture } from '@tade/protocol/conformance'
import { describe, expect, it } from 'vitest'
import { thumbOf } from '../../src/wire/web-thumbs.ts'

// A picture made small for the row under its message (`?thumb=1`, the `attachment` read's
// `size=thumb`): by the processor Tade holds, never waited on past its deadline, and where it
// could not be made small, sent as it is only if it is no bigger than a small one may be.

const png = (width: number, height: number) => ({
  type: 'image/png',
  bytes: Buffer.from(attachedPicture(width, height)),
})

/** A processor that never answers, or that cannot read anything. */
type Processor = Parameters<typeof thumbOf>[3]
const never = (async () => ({ prepare: () => new Promise(() => {}) })) as Processor
const broken = (async () => ({
  prepare: () => Promise.reject(new Error('not a picture')),
})) as Processor

/** What a thumb said went wrong, as the away view writes it down. */
const troubles: unknown[] = []
const heard = (err: unknown) => troubles.push(err)

describe('a picture made small', () => {
  it('is no more than THUMB_EDGE on its long side and THUMB_BYTES in all, and says its size', async () => {
    const made = await thumbOf(png(ATTACHED.width, ATTACHED.height), heard)
    expect(made).not.toBeNull()
    expect(made?.bytes.length).toBeLessThanOrEqual(THUMB_BYTES)
    expect(made?.width).toBe(THUMB_EDGE)
    expect(made?.height).toBe((THUMB_EDGE * ATTACHED.height) / ATTACHED.width)
    expect(made?.type).toMatch(/^image\/(png|jpeg)$/)
  })

  it('is the picture itself where it could not be made small in time and is small already', async () => {
    const tiny = png(40, 20)
    expect(await thumbOf(tiny, heard, 50, never)).toEqual({ ...tiny, width: null, height: null })
  })

  it('is nothing where it could not be made small and is too big to send as it is', async () => {
    // Noise-free bands pack small, so a picture this big is past THUMB_BYTES only by its size.
    const big = { type: 'image/png', bytes: Buffer.alloc(THUMB_BYTES + 1, 7) }
    expect(await thumbOf(big, heard, 50, broken)).toBeNull()
    // Drawn as its name, and why is said rather than dropped.
    expect(troubles.map(String)).toContain('Error: not a picture')
  })
})
