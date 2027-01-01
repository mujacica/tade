import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, symlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { deflateRawSync } from 'node:zlib'
import { houseDraftOf, houseStyleOf, type TadeEvent, taskDir, taskDocumentsDir } from '@tade/core'
import { DIGESTS, impeccableExtension } from '@tade/extension-impeccable'
import { type ExecResult, ExtensionHost, type ExtensionWorkbench } from '@tade/extensions-core'
import { extensionConformance } from '@tade/extensions-core/conformance'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { png } from '../../done-gate/test/png.ts'
import { questionOf } from '../src/approve.ts'
import { goingNow } from '../src/check.ts'
import { designExtension } from '../src/extension.ts'
import { readChecks, recordPath } from '../src/record.ts'
import type { Measured } from '../src/rules.ts'
import { fileFacts, siteFacts } from '../src/source.ts'
import { unzipped } from '../src/zip.ts'

// A document handed over, looked at by a browser a test scripts: who is told,
// how often, and what is never drawn. And a style from its source to in use.

extensionConformance(() => designExtension)

const TASK = 'shop/plan'
const FAINT: Measured = {
  name: 'desk',
  scheme: 'light',
  width: 1280,
  pageWidth: 1400,
  paper: [255, 255, 255],
  texts: [],
  boxes: [],
  overlaps: [],
  headings: [],
}

let home: string
let seq: number
let told: string[]
let back: string[]
let asked: { id: string; question: string }[]
let ran: string[][]
let alive: boolean
/** Whether the Impeccable extension is not loaded beside it; false has it there and off. */
let alone: boolean
let drawn: () => ExecResult
let path: string
let settings: Record<string, unknown>
let over: Record<string, unknown>

beforeEach(async () => {
  home = await tmp('tade-design-')
  seq = 0
  told = []
  back = []
  asked = []
  ran = []
  alive = true
  alone = true
  settings = {}
  over = {}
  path = ''
  drawn = () => ({ code: 0, stdout: JSON.stringify([FAINT]), stderr: '' })
  const at = join(home, 'runner', 'node_modules', 'playwright')
  await mkdir(at, { recursive: true })
  await writeFile(join(at, 'index.mjs'), '')
  await mkdir(taskDir(home, TASK), { recursive: true })
})
afterEach(async () => {
  await Promise.all(goingNow())
})

const tade = () =>
  ({
    tell: async (task: string, said: string) => {
      if (alive) told.push(`${task}: ${said}`)
      return alive
    },
    sendBack: async (task: string, said: string) => {
      back.push(`${task}: ${said}`)
      return { task, again: false }
    },
    ask: async (question: { id: string; question: string }) => {
      asked.push(question)
    },
    ...over,
  }) as unknown as ExtensionWorkbench

const load = () =>
  ExtensionHost.load({
    builtin: alone ? [designExtension] : [designExtension, impeccableExtension],
    config: {
      extensions: {
        impeccable: { enabled: false },
        design: { runner: join(home, 'runner'), impeccable: join(home, 'none'), ...settings },
      },
      projects: { shop: { root: home } },
    },
    home,
    env: { PATH: path },
    exec: async (command, args) => {
      ran.push([command, ...args])
      return drawn()
    },
  })

async function say(type: string, task: string | null, detail: Record<string, unknown>) {
  const line = {
    seq: ++seq,
    ts: new Date().toISOString(),
    type,
    task,
    detail,
  } as unknown as TadeEvent
  await writeFile(join(home, 'events.jsonl'), `${JSON.stringify(line)}\n`, { flag: 'a' })
}
async function handed(name: string, type = 'document_ready') {
  const path = join(taskDocumentsDir(home, TASK), name)
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, '# Words')
  await say(type, TASK, { produces: path })
  return path
}
async function look() {
  const host = await load()
  const got = await host.look('design.handed-over', {
    project: 'shop',
    input: {},
    since: null,
    turnedOn: new Date(0).toISOString(),
    tade: tade(),
  })
  await Promise.all(goingNow())
  return got
}
async function call(tool: string, input: Record<string, unknown>) {
  const host = await load()
  return await host.call(tool, input, {
    caller: { kind: 'agent', task: TASK, project: 'shop', cwd: home },
    tade: tade(),
  })
}

describe('a document handed over', () => {
  it('is looked at once, and its agent alone is told', async () => {
    const path = await handed('plan.md')
    expect((await look()).found).toEqual([])
    expect(told).toHaveLength(1)
    expect(told[0]).toContain(`Tade looked at ${path}`)
    expect(told[0]).toContain('scrolls sideways')
    await look()
    expect(told).toHaveLength(1)
    expect(asked).toEqual([])
    expect(await readChecks(home)).toMatchObject([{ task: TASK, to: 'its agent', told: ['wide'] }])
    expect((await call('design_checks', {})).text).toContain('1 found, told its agent')
  })

  it('tells it of each thing once, however often it hands it over', async () => {
    await handed('plan.md')
    await look()
    await handed('plan.md', 'task_done')
    await look()
    expect(told).toHaveLength(1)
    expect((await readChecks(home)).at(-1)?.to).toMatch(/told of each before/)
    drawn = () => ({
      code: 0,
      stdout: JSON.stringify([{ ...FAINT, overlaps: [{ one: 'A', other: 'B' }] }]),
      stderr: '',
    })
    await handed('plan.md')
    await look()
    expect(told[1]).toContain('on top of each other')
    expect(told[1]).not.toContain('sideways')
  })

  it('opens an agent that had finished, and not where that is off or its task is gone', async () => {
    alive = false
    await handed('plan.md', 'task_done')
    await look()
    expect(back).toHaveLength(1)
    settings = { reopen: false }
    await handed('two.md')
    await look()
    settings = { tell: false }
    await handed('three.md')
    await look()
    expect(back).toHaveLength(1)
    expect((await readChecks(home)).map((one) => one.to)).toEqual([
      'its agent, opened again',
      'nobody: its agent has gone',
      'nobody: extensions.design.tell is off',
    ])
  })

  it('writes down why one was not looked at, and tells nobody', async () => {
    await handed('notes.txt')
    await say('document_ready', TASK, { produces: join(home, 'elsewhere.md') })
    await writeFile(join(home, 'elsewhere.md'), 'x')
    drawn = () => ({ code: 1, stdout: '', stderr: 'the page hung' })
    await handed('hangs.md')
    await handed('silent.mp4')
    await look()
    expect(told).toEqual([])
    const why = (await readChecks(home)).map((one) => one.unread.join('; '))
    expect(why[0]).toBe('it is no page or video')
    expect(why[1]).toMatch(/not in its task’s folder/)
    expect(why[2]).toMatch(/the page hung/)
    expect(why[3]).toMatch(/no captions.*ffmpeg is not installed/)
    over = { boxes: () => true }
    await handed('deck.html')
    await look()
    expect((await readChecks(home)).at(-1)?.unread[0]).toMatch(/box/)
  })

  it('leaves out the rules it is told to, and looks at nothing where it is off', async () => {
    settings = { ignore: ['wide'] }
    await handed('plan.html')
    await look()
    expect(told).toEqual([])
    const [one] = await readChecks(home)
    expect(one?.unread[0]).toMatch(/^Impeccable did not look/)
    await handed('plan.html')
    for (const off of [{ check: false }, { projects: ['other'] }]) {
      settings = off
      expect((await look()).said).toMatch(/extensions\.design/)
    }
    settings = { runner: join(home, 'gone') }
    expect((await look()).said).toMatch(/pages are not looked at/)
    expect(await readChecks(home)).toHaveLength(1)
  })

  it('reads its captions', async () => {
    const path = await handed('film.mp4')
    await writeFile(
      path.replace('.mp4', '.vtt'),
      'WEBVTT\n\n00:01.000 --> 00:01.200\nToo many words for that long a time\n',
    )
    await look()
    expect(told[0]).toContain('captions too brief')
  })

  it('has the scenes kept beside a film read by Impeccable, and says where only the film was there', async () => {
    const engine = join(home, 'engine')
    await writeFile(engine, 'the engine')
    const here = `impeccable-${process.platform}-${process.arch}`
    const pinned = DIGESTS[here]
    const pins = DIGESTS as Record<string, string | undefined>
    pins[here] = createHash('sha256').update('the engine').digest('hex')
    settings = { impeccable: engine }
    const tell = { antipattern: 'gradient-text', name: 'Gradient', file: 'one.html', line: 2 }
    drawn = () => ({ code: 0, stdout: JSON.stringify([tell]), stderr: '' })
    try {
      const bare = await handed('bare.mp4')
      await look()
      expect(ran).toEqual([])
      expect((await readChecks(home))[0]?.unread.join()).toContain('only the film was there')
      const film = await handed('film.mp4')
      const scenes = film.replace('.mp4', '.scenes')
      await mkdir(scenes)
      await writeFile(join(scenes, 'one.html'), '<h1>One</h1>')
      // A folder linked in from elsewhere is not read.
      await symlink(scenes, bare.replace('.mp4', '.scenes'))
      await handed('bare.mp4')
      await look()
      expect(ran).toHaveLength(1)
      expect(told.join()).toContain('one.html: Gradient, line 2 [impeccable:gradient-text]')
      expect((await readChecks(home)).at(-1)?.unread.join()).toContain('only the film was there')
    } finally {
      pins[here] = pinned
    }
  })

  it('goes on without Impeccable where it is turned off, and its record says so', async () => {
    alone = false
    await handed('plan.html')
    await look()
    expect((await readChecks(home))[0]).toMatchObject({
      findings: [{ rule: 'wide' }],
      unread: [expect.stringContaining('the Impeccable extension is off')],
    })
  })

  it('hears a video through ffmpeg, and says where that could not read it', async () => {
    await mkdir(join(home, 'bin'))
    await writeFile(join(home, 'bin', 'ffmpeg'), '', { mode: 0o755 })
    path = join(home, 'bin')
    const heard = [-23, -24, -22, -5].map(
      (loud, at) => `t: ${at} TARGET:-23 LUFS M: ${loud} S: -20`,
    )
    drawn = () => ({ code: 0, stdout: '', stderr: heard.join('\n') })
    const film = await handed('film.mp4')
    await look()
    expect(ran[0]).toContain(`file:${film}`)
    expect(told[0]).toContain('suddenly louder than the rest')
    drawn = () => ({ code: 1, stdout: '', stderr: 'moov atom not found' })
    await handed('torn.mp4')
    await look()
    expect((await readChecks(home)).at(-1)?.unread.join()).toContain('moov atom not found')
  })

  it('says at the next look what stopped the last', async () => {
    await mkdir(recordPath(home), { recursive: true })
    await handed('plan.md')
    await expect(look()).rejects.toThrow('EISDIR')
  })

  it('looks again at one whose record was torn', async () => {
    await mkdir(dirname(recordPath(home)), { recursive: true })
    await writeFile(recordPath(home), '{"at":\n')
    await handed('plan.md')
    await look()
    expect(told).toHaveLength(1)
  })
})

const LIGHT = { paper: '#ffffff', ink: '#111111', accent: '#15803d' }
describe('a house style', () => {
  it('is asked about once it is right, and in use on a yes to that very draft', async () => {
    await writeFile(join(home, 'logo.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>')
    const draft = { name: 'Acme', light: LIGHT, logo: 'logo.svg', tone: 'Short.' }
    expect((await call('design_draft', draft)).text).toContain('nobody is asked yet')
    expect(asked).toEqual([])
    await call('design_draft', { ...draft, ready: true })
    const mark = (await houseDraftOf(home, 'shop'))?.mark ?? ''
    expect(asked.map((one) => one.id)).toEqual([questionOf('shop', mark)])
    expect(asked[0]?.question).toContain('phone.png')
    // An agent's word for it is not theirs.
    await say('question_answered', null, {
      id: questionOf('shop', mark),
      answer: 'Use it',
      by: 'agent',
    })
    await look()
    expect((await houseStyleOf(home, 'shop')).own).toBe(false)
    await say('question_answered', null, {
      id: questionOf('shop', mark),
      answer: 'Use it',
      picked: 0,
      by: 'you',
    })
    await look()
    expect(await houseStyleOf(home, 'shop')).toMatchObject({ own: true, style: { name: 'Acme' } })
    const said = (await call('design_style', {})).text
    expect(said).toContain('tone: Short.')
    expect(said).not.toContain('base64')
  })

  it('is dropped on a no, in words too', async () => {
    await call('design_draft', { name: 'Acme', light: LIGHT, ready: true })
    await say('question_answered', null, { id: asked[0]?.id, answer: 'No, not yet', by: 'you' })
    await look()
    expect(await houseDraftOf(home, 'shop')).toBeNull()
    expect((await houseStyleOf(home, 'shop')).own).toBe(false)
  })

  it('is refused where it does not read, or its logo is too big or no picture', async () => {
    const draft = (more: object) => call('design_draft', { name: 'Acme', light: LIGHT, ...more })
    await expect(draft({ light: { ...LIGHT, ink: '#dddddd' } })).rejects.toThrow('words need 4.5:1')
    await writeFile(join(home, 'big.png'), Buffer.alloc(20_000))
    await expect(draft({ logo: 'big.png' })).rejects.toThrow('20 KB')
    await expect(draft({ logo: 'big.txt' })).rejects.toThrow('a logo is')
    over = { inBox: async () => ({}) }
    await expect(draft({ logo: 'big.png' })).rejects.toThrow('box')
    await expect(call('design_source', { from: 'https://acme.test' })).rejects.toThrow('box')
    expect(existsSync(join(home, 'projects', 'shop', 'house-style.draft.yaml'))).toBe(false)
  })
})

/** A zip of a few files, as PowerPoint packs one. */
function zip(files: Record<string, string>): Buffer {
  const parts: Buffer[] = []
  const table: Buffer[] = []
  let at = 0
  for (const [name, text] of Object.entries(files)) {
    const data = deflateRawSync(Buffer.from(text))
    const local = Buffer.alloc(30)
    local.write('PK\x03\x04', 'latin1')
    local.writeUInt16LE(8, 8)
    local.writeUInt16LE(name.length, 26)
    const entry = Buffer.alloc(46)
    entry.write('PK\x01\x02', 'latin1')
    entry.writeUInt16LE(8, 10)
    entry.writeUInt32LE(data.length, 20)
    entry.writeUInt32LE(text.length, 24)
    entry.writeUInt16LE(name.length, 28)
    entry.writeUInt32LE(at, 42)
    table.push(entry, Buffer.from(name))
    parts.push(local, Buffer.from(name), data)
    at += 30 + name.length + data.length
  }
  const end = Buffer.alloc(22)
  end.write('PK\x05\x06', 'latin1')
  end.writeUInt16LE(Object.keys(files).length, 10)
  end.writeUInt32LE(at, 16)
  return Buffer.concat([...parts, ...table, end])
}

describe('what a style is drafted from', () => {
  const THEME = `<a:clrScheme><a:dk1><a:sysClr val="windowText" lastClr="101112"/></a:dk1>
    <a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:accent1><a:srgbClr val="D6249F"/></a:accent1></a:clrScheme>
    <a:majorFont><a:latin typeface="Poppins"/></a:majorFont><a:minorFont><a:latin typeface="Inter"/></a:minorFont>`

  it('is a deck’s theme, by what PowerPoint calls each', async () => {
    const path = join(home, 'deck.pptx')
    await writeFile(path, zip({ 'ppt/theme/theme1.xml': THEME, 'ppt/media/image1.png': 'x' }))
    const facts = await fileFacts(path)
    expect(facts.colours).toEqual([
      { colour: '#101112', use: 'text' },
      { colour: '#ffffff', use: 'background' },
      { colour: '#d6249f', use: 'accent 1' },
    ])
    expect(facts.fonts).toEqual(['Poppins', 'Inter'])
    expect(facts.notes.join()).toContain('image1.png')
    await writeFile(path, 'not a zip')
    await expect(fileFacts(path)).rejects.toThrow('no PowerPoint theme')
    const torn = zip({ a: 'words words words' })
    torn.fill(0xff, 31, 40)
    expect(unzipped(torn)?.[0]?.read()).toBeNull()
  })

  it('is a logo’s colours, by how much of it they are', async () => {
    const path = join(home, 'logo.png')
    await writeFile(
      path,
      png(20, 20, (_, y) => (y < 5 ? 200 : 20)),
    )
    const facts = await fileFacts(path)
    expect(facts.colours.map((one) => one.use)).toEqual(['75% of it', '25% of it'])
    await writeFile(join(home, 'logo.svg'), '<svg><path fill="#F0A"/><path fill="#ff00aa"/></svg>')
    expect((await fileFacts(join(home, 'logo.svg'))).colours).toEqual([
      { colour: '#ff00aa', use: 'written 2 times' },
    ])
    await writeFile(path, 'no png')
    await expect(fileFacts(path)).rejects.toThrow('look at it yourself')
    await expect(fileFacts(join(home, 'events.txt'))).rejects.toThrow()
    await writeFile(join(home, 'a.doc'), '')
    await expect(fileFacts(join(home, 'a.doc'))).rejects.toThrow('not read here')
  })

  it('is a site’s own stylesheets, and says which did not answer', async () => {
    const pages: Record<string, string> = {
      'https://acme.test/': `<link rel="stylesheet" href="/a.css"><link href='/gone.css' rel=stylesheet>
        <link rel="icon" href="/i.png"><meta name="theme-color" content="#123456"><img class="logo" src="/l.svg">
        <style>p{color:rgb(1, 2, 3)}</style>`,
      'https://acme.test/a.css':
        'a{color:#ABCDEF;font-family:"Poppins",sans-serif}b{color:#abcdef}',
    }
    const ask = (async (url: URL) => {
      const text = pages[url.href]
      return new Response(text ?? '', { status: text === undefined ? 404 : 200 })
    }) as unknown as typeof fetch
    const facts = await siteFacts(ask, 'https://acme.test/')
    expect(facts.colours.map((one) => one.colour)).toEqual(['#abcdef', '#010203'])
    expect(facts.fonts).toEqual(['Poppins'])
    expect(facts.notes).toEqual([
      'an icon: https://acme.test/i.png',
      'its theme colour: #123456',
      'a logo: https://acme.test/l.svg',
      'a stylesheet was not read: https://acme.test/gone.css answered 404',
    ])
  })
})

it('hands the browser a job that names the file and the project’s own look', async () => {
  const path = await handed('plan.md')
  await look()
  const job = JSON.parse(ran[0]?.at(-1) ?? '{}')
  expect(job).toMatchObject({ kind: 'markdown', file: path, look: null })
  expect(job.sizes.map((one: { width: number }) => one.width)).toEqual([390, 1280, 1280])
  expect(await readFile(join(job.assets, 'next', 'doc-page.js'), 'utf8')).toContain('docPage')
})
