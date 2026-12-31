import { describe, expect, it } from 'vitest'
import { pixelsOf, SLIGHT, shareApart } from '../src/pixels.ts'
import { png } from './png.ts'

// Reading a PNG as a browser writes one, and how much of a screen changed.

const shade = (x: number, y: number) => (x * 7 + y * 13) % 200

describe('a picture’s pixels', () => {
  it('are read through every filter a PNG has', () => {
    const got = pixelsOf(png(9, 12, shade))
    expect(got).toMatchObject({ width: 9, height: 12, channels: 3 })
    for (const [x, y] of [
      [0, 0],
      [4, 1],
      [8, 7],
      [3, 8],
      [5, 9],
      [8, 11],
    ] as const)
      expect(got?.data[(y * 9 + x) * 3]).toBe(shade(x, y))
  })

  it('are null for what is not one, is cut short, or says a size it has not', () => {
    const whole = png(9, 12, shade)
    expect(pixelsOf(Buffer.from('not a picture'))).toBeNull()
    expect(pixelsOf(whole.subarray(0, whole.length - 30))).toBeNull()
    // Its own bytes spoilt, and more in it than it says.
    const spoilt = Buffer.from(whole)
    spoilt.fill(255, 45, 55)
    expect(pixelsOf(spoilt)).toBeNull()
    const larger = Buffer.from(whole)
    larger.writeUInt32BE(3, 20)
    expect(pixelsOf(larger)).toBeNull()
    const lying = Buffer.from(whole)
    lying.writeUInt32BE(4_000_000, 16)
    expect(pixelsOf(lying)).toBeNull()
  })
})

describe('how much of a screen changed', () => {
  const screen = png(100, 100, () => 40)

  it('is nought for the same picture, and for an edge drawn a shade off', () => {
    expect(shareApart(screen, screen)).toBe(0)
    expect(
      shareApart(
        screen,
        png(100, 100, (x) => (x === 5 ? 50 : 40)),
      ),
    ).toBe(0)
  })

  it('is slight for a digit of a clock, and more for a changed part', () => {
    const digit = shareApart(
      screen,
      png(100, 100, (x, y) => (x < 4 && y < 4 ? 200 : 40)),
    )
    expect(digit).toBeCloseTo(0.0016)
    expect(digit).toBeLessThan(SLIGHT)
    expect(
      shareApart(
        screen,
        png(100, 100, (_x, y) => (y < 10 ? 200 : 40)),
      ),
    ).toBeCloseTo(0.1)
  })

  it('is all of it at another size, or where neither can be read', () => {
    expect(
      shareApart(
        screen,
        png(100, 101, () => 40),
      ),
    ).toBe(1)
    expect(shareApart(Buffer.from('a'), Buffer.from('b'))).toBe(1)
  })
})
