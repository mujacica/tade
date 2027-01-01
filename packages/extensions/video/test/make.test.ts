import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { chmod, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createContext, runInContext } from 'node:vm'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'

// What makes a film out of what its agent wrote, with HyperFrames and ffmpeg stood in for: the
// seconds of its words, the page made as long as its voice, and a finished file judged.

const PACKAGE = fileURLToPath(new URL('..', import.meta.url))
// A program of its own, which no type is written for.
const { asLong, findingsOf, judged, onCue, progressOf, stillsAt } = await import(
  new URL('../src/run/make.mjs', import.meta.url).href
)
const WORDS = {
  open: [
    ['Press', 1, 1.3],
    ['Save,', 1.3, 1.8],
    ['now.', 2, 2.4],
  ],
}

describe('a page and its voice', () => {
  const page = readFileSync(join(PACKAGE, 'src/kit/starter.html'), 'utf8')

  it('is as long as what is said', () => {
    const long = asLong(page, 42.5)
    expect(long.match(/data-duration="42.5"/g)).toHaveLength(2)
    expect(asLong(long, 42.5)).toBe(long)
    expect(() => asLong('<div id="root">', 3)).toThrow(/as the starter has them/)
  })

  it('has a recording start on the word that says it, and again when that moves', () => {
    const clip = '<video id="a" src="a.mp4" data-cue="open: save now" data-duration="2"></video>'
    const put = onCue(clip, WORDS)
    expect(put).toContain('<video data-start="1.3" id="a"')
    expect(onCue(put, WORDS)).toBe(put)
    expect(onCue('<video data-start="4">', WORDS)).toBe('<video data-start="4">')
    expect(() => onCue(clip.replace('open:', 'gone:'), WORDS)).toThrow(/no scene is called "gone"/)
    expect(() => onCue(clip.replace('save now', 'save it'), WORDS)).toThrow(/never says "save it"/)
  })

  it('is looked at after each scene is in, in its middle and at its last word', () => {
    expect(stillsAt({ long: 5, scenes: { open: [1, 3] } })).toEqual([1.1, 2, 3, 4.9])
  })
})

describe('what is read by whoever waits', () => {
  it('is how far a render is, in words', () => {
    const at = (said: object) => progressOf(`@hf-progress ${JSON.stringify(said)}`)
    expect(at({ code: 'capture', done: 8, total: 1495, pct: 25 })).toBe('Drawing the film, 0%')
    expect(at({ code: 'capture', done: 748, total: 1495, pct: 57 })).toBe('Drawing the film, 50%')
    expect(at({ code: 'compile', pct: 5 })).toBe('Getting the film ready')
    expect(at({ code: 'assemble', pct: 90 })).toBe('Putting the film together')
    expect(progressOf('anything else')).toBeNull()
  })

  it('is what a check found that is worth putting right', () => {
    const findings = [
      {
        severity: 'error',
        time: 2,
        selector: '#a',
        message: 'It is cut off.',
        fixHint: 'Move it.',
      },
      { severity: 'info', message: 'nothing' },
    ]
    expect(findingsOf({ ok: false, layout: { findings }, _meta: {} })).toEqual([
      '- error, layout at 2.0 s, #a: It is cut off. Move it.',
    ])
  })

  it('is a finished file that a phone plays, or why it is not one', () => {
    const good = [
      '  Duration: 00:00:42.50, start: 0.000000',
      '  Stream #0:0: Video: h264 (High), yuv420p(tv, bt709), 1920x1080',
      '  Stream #0:1: Audio: aac (LC), 48000 Hz',
      '    I:         -16.1 LUFS',
      '    Peak:       -1.7 dBFS',
    ].join('\n')
    expect(judged(good, { long: 42.5, first: true })).toMatchObject({ wrong: [], look: [] })
    const bad = `${good.replace('h264', 'hevc').replace('-16.1', '-30')}\nblack_start:3 black_end:4`
    const { wrong, look } = judged(bad, { long: 50, first: false })
    expect(wrong).toHaveLength(3)
    expect(look.join()).toContain('it is black at 0:03')
    expect(look.join()).toContain('-30 LUFS')
  })
})

describe.skipIf(process.platform === 'win32')('a step, run', () => {
  /** An mp4 as far as where its index is. */
  const BOXES = `const box = (name, size) => { const b = Buffer.alloc(size); b.writeUInt32BE(size); b.write(name, 4, 'latin1'); return b }
const film = (names) => Buffer.concat(names.map((one) => box(one, 24)))`

  async function world(order: string) {
    const home = tmp('tade-make-')
    const folder = join(home, 'leap.scenes')
    const cli = join(home, 'tools', 'node_modules', 'hyperframes', 'dist')
    await mkdir(folder)
    await mkdir(cli, { recursive: true })
    await writeFile(
      join(folder, 'index.html'),
      readFileSync(join(PACKAGE, 'src/kit/starter.html'), 'utf8'),
    )
    await writeFile(join(folder, 'captions.vtt'), 'WEBVTT\n')
    await writeFile(
      join(folder, 'voice.json'),
      JSON.stringify({ key: 'k', long: 3, scenes: { open: [1, 2.4] }, words: WORDS }),
    )
    await writeFile(
      join(cli, 'cli.js'),
      `const { mkdirSync, writeFileSync } = require('node:fs')
const args = process.argv.slice(2)
const to = args[args.indexOf('-o') + 1]
if (process.env.HYPERFRAMES_NO_TELEMETRY !== '1') process.exit(9)
if (args[0] === 'snapshot') mkdirSync(to, { recursive: true })
if (args[0] === 'check') { console.log(JSON.stringify({ ok: false, lint: { findings: [{ severity: 'warning', message: 'Faint words.' }] } })); process.exitCode = 1 }
if (args[0] === 'render') { console.log('@hf-progress {"code":"capture","done":1,"total":2,"pct":50}'); writeFileSync(to, 'raw') }
`,
    )
    const ffmpeg = join(home, 'ffmpeg')
    await writeFile(
      ffmpeg,
      `#!${process.execPath}
${BOXES}
const to = process.argv.at(-1)
if (to === '-') console.error('Duration: 00:00:03.00\\nVideo: h264 yuv420p\\nAudio: aac\\nI: -16.0 LUFS\\nPeak: -2.0 dBFS')
else require('node:fs').writeFileSync(to, film(${JSON.stringify(order.split(' '))}))
`,
    )
    await chmod(ffmpeg, 0o755)
    const job = join(home, 'job.json')
    const stem = join(home, 'leap')
    const film = { title: 'Leap years', poster: null }
    const where = { folder, stem, work: join(home, 'made'), tools: join(home, 'tools') }
    await writeFile(
      job,
      JSON.stringify({ ...where, film, ffmpeg, python: 'python3', browser: null }),
    )
    const run = (step: string) =>
      spawnSync(process.execPath, [join(PACKAGE, 'src/run/make.mjs'), step, job], {
        encoding: 'utf8',
      })
    return { home, folder, run }
  }

  it('looks, and says what was found and where the stills are', async () => {
    const { home, folder, run } = await world('ftyp moov mdat')
    const ran = run('look')
    expect(ran.stderr).toBe('')
    expect(ran.stdout).toContain(`Stills at 1.1,1.7,2.4,2.9 s: ${join(home, 'made', 'stills')}`)
    expect(ran.stdout).toContain('- warning, lint: Faint words.')
    expect(readFileSync(join(folder, 'index.html'), 'utf8')).toContain('data-duration="3"')
  })

  it('renders a film with its poster and captions beside it, and says how far it is', async () => {
    const { home, run } = await world('ftyp moov mdat')
    const ran = run('render')
    expect(ran.stderr).toBe('')
    expect(ran.stdout).toContain('Drawing the film, 50%')
    expect(ran.stdout).toContain(`The film is made: ${join(home, 'leap.mp4')}`)
    for (const end of ['.mp4', '.jpg', '.vtt'])
      expect(existsSync(join(home, `leap${end}`))).toBe(true)
    expect(readdirSync(join(home, 'made')).sort()).toEqual(['poster.jpg', 'sheet.jpg'])
  })

  it('gives nobody a film that would not play while it downloads', async () => {
    const { home, run } = await world('ftyp mdat moov')
    const ran = run('render')
    expect(ran.status).toBe(1)
    expect(ran.stderr).toContain('its index is at the end')
    expect(existsSync(join(home, 'leap.mp4'))).toBe(false)
  })
})

describe('the kit a page is written with', () => {
  /** The kit in a page with no elements, with what it asked of GSAP. */
  function kit() {
    const asked: [string, unknown, unknown][] = []
    const note = (kind: string) => (q: unknown, _from: unknown, to: unknown, at: unknown) =>
      asked.push([kind, q, kind === 'fromTo' ? { to, at } : { to: _from, at: to }])
    const tl = { set: note('set'), to: note('to'), fromTo: note('fromTo') }
    const window: Record<string, unknown> = {
      WORDS: { ...WORDS, next: [['Done.', 4, 4.5]] },
      PHRASES: [],
      LONG: 6,
      CAPTIONS: true,
      gsap: { timeline: () => tl },
    }
    const page = createContext({ window, document: {} })
    runInContext(readFileSync(join(PACKAGE, 'src/kit/kit.js'), 'utf8'), page)
    // biome-ignore lint/suspicious/noExplicitAny: the page's own functions, by their names.
    return { asked, window, page: window as Record<string, any> }
  }

  it('finds the second a phrase is said, whatever its marks, and says where it is not', () => {
    const { page } = kit()
    expect(page.cue('open', 'save now')).toBe(1.3)
    expect(page.ends('open', 'Press save')).toBe(1.8)
    expect([page.first('open'), page.last('open')]).toEqual([1, 2.4])
    expect(() => page.cue('open', 'save it')).toThrow('scene open never says "save it"')
  })

  it('has each scene over the last half a second before its first word', () => {
    const { asked, page } = kit()
    page.scenes({ open: 'cut', next: 'left' })
    expect(asked).toContainEqual(['set', '#open', { to: { visibility: 'visible' }, at: 0 }])
    expect(asked).toContainEqual(['set', '#next', { to: { visibility: 'visible' }, at: 3.5 }])
    expect(asked).toContainEqual(['set', '#open', { to: { visibility: 'hidden' }, at: 4 }])
    expect(() => page.scenes({ open: 'fade', next: 'fade' })).toThrow(/comes in by cut/)
  })

  it('has a camera show each box whole, at its second', () => {
    const { asked, page } = kit()
    page.camera('#app', [
      { at: 0, box: [0, 0, 1920, 890] },
      { at: 3, box: [960, 0, 480, 445] },
    ])
    expect(asked[0]).toEqual(['set', '#app', { to: { scale: 1, x: 0, y: 0 }, at: 0 }])
    expect(asked[1]?.[2]).toMatchObject({ to: { scale: 2, x: 480 - 1920, y: 0 }, at: 2.1 })
  })

  it('asks for a caption colour in every scene, and hands its timeline over', () => {
    const { window, page } = kit()
    expect(() => page.captions({ open: null })).toThrow('no colour for scene next')
    page.finish()
    expect(window.__timelines).toHaveProperty('root')
  })
})

describe.skipIf(spawnSync('python3', ['--version']).status !== 0)(
  'the seconds of its words',
  () => {
    const python = (code: string) => {
      const from = JSON.stringify(join(PACKAGE, 'src/run'))
      const ran = spawnSync(
        'python3',
        ['-B', '-c', `import json, sys; sys.path.insert(0, ${from}); from say import *\n${code}`],
        { encoding: 'utf8' },
      )
      if (ran.status !== 0) throw new Error(ran.stderr)
      return JSON.parse(ran.stdout)
    }

    it('are each word’s own sounds, and are found where two run together', () => {
      const said = `[('a', 0.1, 0.2), ('t', 0.2, 0.3), (' ', 0.3, 0.3), ('w', 0.4, 0.5), ('.', 0.5, 0.6)]`
      expect(python(`print(json.dumps(timed(['At', 'we.'], ['at', 'w'], ${said})))`)).toEqual([
        ['At', 0.1, 0.3],
        ['we.', 0.4, 0.5],
      ])
      const run = `[('a', 0.1, 0.2), ('t', 0.2, 0.3), ('w', 0.3, 0.5)]`
      expect(python(`print(json.dumps(timed(['At', 'we'], ['at', 'w'], ${run})))`)).toEqual([
        ['At', 0.1, 0.3],
        ['we', 0.3, 0.5],
      ])
    })

    it('are captions of a length to read, that say where the picture has them already', () => {
      const words = `[[w, n, n + 1] for n, w in enumerate('It is not a leap year. Why is that so, if it divides by four?'.split())]`
      const lines: [string, number, number][][] = python(`print(json.dumps(phrases_of(${words})))`)
      const text = lines.map((line) => line.map(([word]) => word).join(' '))
      expect(text[0]).toBe('It is not a leap year.')
      for (const one of text) expect(one.length).toBeLessThan(62)
      const vtt = (drawn: string) =>
        python(`print(json.dumps(captions([['open', [['Hi.', 1, 1.5]]]], 3, ${drawn})))`)
      expect(vtt('True')).toBe(
        'WEBVTT\n\nNOTE in the picture\n\n00:00:01.000 --> 00:00:02.100\nHi.\n',
      )
      expect(vtt('False')).not.toContain('NOTE')
    })
  },
)
