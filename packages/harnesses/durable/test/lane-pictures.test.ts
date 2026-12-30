import { EventEmitter } from 'node:events'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { withoutPictures } from '@tade/harnesses-core'
import { describe, expect, it, vi } from 'vitest'
import { emptyScreen, frame, paintFor } from '../src/draw.ts'
import { picturesFolder, picturesPasted, withAttached } from '../src/lane-pictures.ts'
import { LaneTerminal } from '../src/terminal.ts'

// A picture at a durable agent's own box (`lane-pictures.ts`): dropped on the lane (its path,
// pasted) or on the clipboard at ctrl+v, attached over the box, and sent with the next words as
// the picture `promptWithImages` names — never the path as words, which is what a lane did since
// agents ran on Pi Durable.

/** One PNG pixel. */
const PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
)

function place() {
  const root = mkdtempSync(join(tmpdir(), 'tade-lane-pictures-'))
  const shot = join(root, 'Screen Shot 1.png')
  writeFileSync(shot, PIXEL)
  const folder = join(root, 'run', 'attachments')
  return { root, shot, folder }
}

function lane(pictures?: string) {
  const stdin = Object.assign(new EventEmitter(), { isTTY: true, setRawMode: () => stdin })
  const out = Object.assign(new EventEmitter(), {
    isTTY: true,
    columns: 100,
    rows: 24,
    write: () => true,
  })
  const terminal = new LaneTerminal(emptyScreen('/w'), out as never)
  const sent: string[] = []
  terminal.listen(
    {
      send: (text) => sent.push(text),
      now: (text) => sent.push(`now:${text}`),
      hurry: () => {},
      stop: () => {},
      ...(pictures ? { pictures } : {}),
    },
    stdin as never,
  )
  const press = (data: string) => stdin.emit('data', Buffer.from(data))
  const paste = (text: string) => press(`\x1b[200~${text}\x1b[201~`)
  const box = () => {
    terminal.draw()
    return frame(terminal.screen, 100, 24, paintFor(false), 0).live.join('\n')
  }
  return { terminal, sent, press, paste, box }
}

describe('a picture dropped on an agent’s lane', () => {
  it('is attached over the box, not typed, and goes with the next words as a picture', async () => {
    const { shot, folder } = place()
    const { terminal, sent, press, paste, box } = lane(folder)
    // A terminal types a dropped file's path with `\ ` before each space.
    paste(shot.replaceAll(' ', '\\ '))
    await vi.waitFor(() => expect(box()).toContain('▣ Screen Shot 1.png'))
    expect(terminal.screen.typed.rows.join('')).toBe('')
    press('what is wrong in this screenshot?')
    press('\r')
    await vi.waitFor(() => expect(sent).toHaveLength(1))
    const { text, images } = withoutPictures(sent[0] ?? '')
    expect(text).toBe('what is wrong in this screenshot?')
    // Copied into the run's own folder, where Tade keeps the pictures it sends.
    expect(images).toHaveLength(1)
    expect(images[0]?.startsWith(folder)).toBe(true)
    expect(readFileSync(images[0] ?? '')).toEqual(PIXEL)
    // Gone with the words: the next message carries none.
    expect(box()).not.toContain('▣')
    press('and now?')
    press('\r')
    await vi.waitFor(() => expect(sent).toHaveLength(2))
    expect(sent[1]).toBe('and now?')
    terminal.close()
  })

  it('is taken off with ctrl+c, as what is typed is', async () => {
    const { shot, folder } = place()
    const { terminal, sent, press, paste, box } = lane(folder)
    paste(`'${shot}'`)
    await vi.waitFor(() => expect(box()).toContain('▣'))
    press('\x03')
    await vi.waitFor(() => expect(box()).not.toContain('▣'))
    press('only words')
    press('\r')
    await vi.waitFor(() => expect(sent).toEqual(['only words']))
    terminal.close()
  })

  it('goes with words sent now (ctrl+s) too', async () => {
    const { shot, folder } = place()
    const { terminal, sent, press, paste } = lane(folder)
    paste(shot.replaceAll(' ', '\\ '))
    press('look now')
    press('\x13')
    await vi.waitFor(() => expect(sent).toHaveLength(1))
    expect(sent[0]?.startsWith('now:look now\n\n[picture: ')).toBe(true)
    terminal.close()
  })

  it('is words where the lane keeps no pictures, and words that are not a picture are words', async () => {
    const { shot, folder } = place()
    const bare = lane()
    bare.paste(shot.replaceAll(' ', '\\ '))
    await vi.waitFor(() => expect(bare.terminal.screen.typed.rows.join('')).toContain('Shot'))
    bare.terminal.close()
    const kept = lane(folder)
    kept.paste('/no/such/picture.png')
    await vi.waitFor(() =>
      expect(kept.terminal.screen.typed.rows.join('')).toContain('/no/such/picture.png'),
    )
    kept.terminal.close()
  })
})

describe('what a paste of pictures is', () => {
  it('reads paths as a terminal types them, every one an existing picture, or none', () => {
    const there = new Set(['/a b/shot.png', '/x/y.JPG'])
    const exists = (path: string) => there.has(path)
    expect(picturesPasted('/a\\ b/shot.png /x/y.JPG', exists)).toEqual([
      '/a b/shot.png',
      '/x/y.JPG',
    ])
    expect(picturesPasted('"/a b/shot.png"', exists)).toEqual(['/a b/shot.png'])
    expect(picturesPasted('look at /x/y.JPG', exists)).toBeNull()
    expect(picturesPasted('/x/notes.txt', () => true)).toBeNull()
    expect(picturesPasted('', exists)).toBeNull()
  })

  it('keeps them beside the run’s launch file, as the pictures Tade sends it', () => {
    expect(picturesFolder('/r/durable/abc123.launch.json')).toBe('/r/durable/abc123/attachments')
    expect(picturesFolder('/r/elsewhere.json')).toBeUndefined()
  })

  it('says one gone before it went, rather than dropping it', () => {
    const { shot, root } = place()
    const folder = join(root, 'kept')
    mkdirSync(folder)
    const words = withAttached('see these', [shot, join(root, 'gone.png')], folder)
    expect(words).toContain('Also attached, but gone before it went: gone.png')
    expect(withoutPictures(words).images).toHaveLength(1)
    expect(readdirSync(folder)).toHaveLength(1)
  })
})
