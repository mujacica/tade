import { readdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { promptWithImages, withoutPictures } from '../src/pictures.ts'

const picture = (bytes: string) => ({
  data: Buffer.from(bytes).toString('base64'),
  mimeType: 'image/png',
})

const pathsIn = (said: string) => [...said.matchAll(/\[picture: (.+)\]/g)].map((m) => m[1] ?? '')

afterEach(() => {
  vi.restoreAllMocks()
})

describe('a picture a harness is pointed at', () => {
  it('is said after the message as a file, and nothing is written where there is none', () => {
    const dir = tmp('tade-pictures-')
    expect(promptWithImages('just words', [], dir)).toBe('just words')
    expect(readdirSync(dir)).toEqual([])

    const said = promptWithImages('look', [picture('one'), picture('two')], dir)
    expect(said).toMatch(/^look\n\n\[picture: .+\.png\]\n\[picture: .+\.png\]$/)
    expect(pathsIn(said).map((path) => readFileSync(path, 'utf8'))).toEqual(['one', 'two'])
  })

  it('is taken off its message again, its words and each path in order, for the history a surface draws', () => {
    const dir = tmp('tade-pictures-')
    const said = promptWithImages('How it looks today', [picture('one'), picture('two')], dir)
    const back = withoutPictures(said)
    expect(back.text).toBe('How it looks today')
    expect(back.images).toEqual(pathsIn(said))
    expect(withoutPictures('just words')).toEqual({ text: 'just words', images: [] })
    // A line that only looks like one, in the middle of what was said, is the person's own words.
    expect(withoutPictures('[picture: /x.png]\nthen words').images).toEqual([])
  })

  it('is a file of its own when two are written in the same millisecond', () => {
    const dir = tmp('tade-pictures-')
    vi.spyOn(Date, 'now').mockReturnValue(1_791_000_000_000)
    const [first] = pathsIn(promptWithImages('this one', [picture('first')], dir))
    const [second] = pathsIn(promptWithImages('and this', [picture('second')], dir))

    expect(second).not.toBe(first)
    expect(readFileSync(first ?? '', 'utf8')).toBe('first')
    expect(readFileSync(second ?? '', 'utf8')).toBe('second')
  })

  it('is written in its folder whatever type it says it is', () => {
    const dir = tmp('tade-pictures-')
    const said = promptWithImages(
      'look',
      [
        { data: Buffer.from('jpeg').toString('base64'), mimeType: 'image/jpeg' },
        { data: Buffer.from('odd').toString('base64'), mimeType: 'image/../../../escaped' },
      ],
      dir,
    )
    const [jpeg, odd] = pathsIn(said)
    expect(jpeg).toMatch(/\.jpg$/)
    expect(odd).toMatch(/\.png$/)
    expect(readdirSync(join(dir, 'attachments')).sort()).toEqual(
      [basename(jpeg ?? ''), basename(odd ?? '')].sort(),
    )
    expect(readFileSync(odd ?? '', 'utf8')).toBe('odd')
  })

  it('takes one older than a week away as the next is written, whatever it is called', () => {
    const dir = tmp('tade-pictures-')
    const [kept] = pathsIn(promptWithImages('first', [picture('kept')], dir))
    const old = join(dir, 'attachments', '1700000000000-1.png')
    writeFileSync(old, 'old')
    const overAWeek = (Date.now() - 8 * 24 * 60 * 60 * 1000) / 1000
    utimesSync(old, overAWeek, overAWeek)

    promptWithImages('next', [picture('next')], dir)
    expect(readdirSync(join(dir, 'attachments'))).not.toContain('1700000000000-1.png')
    expect(readFileSync(kept ?? '', 'utf8')).toBe('kept')
  })
})
