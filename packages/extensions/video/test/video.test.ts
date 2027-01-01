import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { chmod, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { TADE_STYLE, taskDocumentsDir } from '@tade/core'
import { type ExecResult, ExtensionHost, type ExtensionWorkbench } from '@tade/extensions-core'
import { extensionConformance } from '@tade/extensions-core/conformance'
import { beforeEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { videoExtension } from '../src/extension.ts'
import { filmFrom, filmPaths, KINDS, voiceKey } from '../src/film.ts'
import { browserOf, machineProblem, missing, TOOLS, toolsDir } from '../src/machine.ts'
import { houseCss } from '../src/prepare.ts'

// The tools an agent makes a film with, on a machine a test puts together: no browser is opened, no
// voice speaks and nothing is rendered. What those programs do is `make.test.ts`'s and the eye's.

const TASK = 'shop/film'
const PACKAGE = fileURLToPath(new URL('..', import.meta.url))
let home: string
let cwd: string
let env: Record<string, string>
let settings: Record<string, unknown>
let ran: string[][]
let answer: ExecResult
let jobs: { task: string; what: string; command: string; cwd: string; minutes?: number }[]
let running: boolean
let boxed: boolean

const program = async (path: string) => {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, '#!/bin/sh\n')
  await chmod(path, 0o755)
}
const ctx = () => ({ home, env, settings })

/** Everything a film is made with, as its installs leave it. */
async function machine(at = home) {
  const exe = process.platform === 'win32' ? '.exe' : ''
  await program(join(at, 'bin', `ffmpeg${exe}`))
  const modules = join(at, 'runner', 'node_modules')
  await program(join(modules, 'playwright', 'index.mjs'))
  await program(join(modules, 'playwright-core', 'browsers.json'))
  await writeFile(
    join(modules, 'playwright-core', 'browsers.json'),
    JSON.stringify({ browsers: [{ name: 'chromium-headless-shell', revision: '7' }] }),
  )
  await program(join(at, 'browsers', 'chromium_headless_shell-7', 'here', `headless_shell${exe}`))
  await program(join(toolsDir({ home: at }), 'node_modules', 'gsap', 'dist', 'gsap.min.js'))
  await writeFile(join(toolsDir({ home: at }), 'ready'), `${TOOLS}\n`)
}

// It is ready only where its tools are, so the suite is given a machine that has them.
const READY = tmp('tade-video-ready-')
await machine(READY)
extensionConformance(() => videoExtension, {
  project: READY,
  settings: { runner: join(READY, 'runner') },
  env: { PATH: join(READY, 'bin'), PLAYWRIGHT_BROWSERS_PATH: join(READY, 'browsers') },
})

beforeEach(async () => {
  home = tmp('tade-video-')
  cwd = join(home, 'work')
  await mkdir(cwd)
  env = { PATH: join(home, 'bin'), PLAYWRIGHT_BROWSERS_PATH: join(home, 'browsers') }
  settings = { runner: join(home, 'runner') }
  ran = []
  answer = { code: 0, stdout: 'The check found nothing.\n', stderr: '' }
  jobs = []
  running = true
  boxed = false
})

async function call(tool: string, input: Record<string, unknown> = {}, task = TASK) {
  const host = await ExtensionHost.load({
    builtin: [videoExtension],
    config: { extensions: { video: settings }, projects: { shop: { root: cwd } } },
    home,
    env,
    exec: async (command, args) => {
      ran.push([command, ...args])
      return answer
    },
  })
  const tade = {
    inBox: async () => boxed,
    startJob: async (of: string, job: Omit<(typeof jobs)[number], 'task'>) => {
      jobs.push({ task: of, ...job })
      return { id: 'j-000001' }
    },
    stopJob: async () => running,
  } as unknown as ExtensionWorkbench
  return host.call(tool, input, { caller: { kind: 'agent', task, project: 'shop', cwd }, tade })
}
const folder = () => join(taskDocumentsDir(home, TASK), 'leap.scenes')
const start = () => call('video_start', { film: 'leap', title: 'Leap years', kind: 'explainer' })
/** As its voice leaves it. */
async function spoken() {
  const at = filmPaths(folder())
  const film = filmFrom(await readFile(at.script, 'utf8'))
  await writeFile(at.words, '')
  await writeFile(at.voice, JSON.stringify({ key: voiceKey(film) }))
}

describe('what a film is made with', () => {
  it('is asked for one thing at a time, each with the press that installs it', async () => {
    expect(missing(ctx()).map((one) => one.what)).toEqual([
      'FFmpeg',
      'the pinned Playwright and its browser',
      'HyperFrames and the Kokoro voice',
    ])
    expect(machineProblem(ctx())).toMatch(/not on this machine yet: FFmpeg, the pinned Playwright/)
    await machine()
    expect(missing(ctx())).toEqual([])
    expect(machineProblem(ctx())).toBeNull()
    expect(browserOf(ctx())).toContain('chromium_headless_shell-7')
    // An older set of tools is one to install again.
    await writeFile(join(toolsDir({ home }), 'ready'), '0\n')
    expect(machineProblem(ctx())).toContain('Press Install the film tools on the Video page')
    const command = videoExtension.install?.(ctx() as never)?.command
    expect(command).toContain('install.mjs')
    expect(command).toContain(toolsDir({ home }))
    await rm(join(home, 'browsers'), { recursive: true })
    expect(missing(ctx())[0]?.install?.title).toBe('Install Playwright')
  })

  it('is pinned, every one to its digest', () => {
    const lock = JSON.parse(readFileSync(join(PACKAGE, 'src/install/tools-lock.json'), 'utf8'))
    const entries = Object.entries(lock.packages as Record<string, { integrity?: string }>)
    expect(entries.length).toBeGreaterThan(20)
    for (const [name, one] of entries) if (name !== '') expect(one.integrity, name).toMatch(/^sha/)
    const voice = readFileSync(join(PACKAGE, 'src/install/voice.txt'), 'utf8')
    for (const one of voice.split(/\n(?=[a-z])/i).filter((row) => /^[\w.-]+==/.test(row)))
      expect(one).toContain('--hash=sha256:')
  })
})

describe('a film started', () => {
  it('is two files to write in the task’s documents, in the house style, never written over', async () => {
    await machine()
    const said = (await start()).text
    expect(said).toContain(join(folder(), 'film.json'))
    expect(said).toContain('patterns/explainer.md')
    expect(said).not.toContain('cannot be spoken or drawn here yet')
    expect(readdirSync(join(folder(), 'kit'))).toEqual(
      expect.arrayContaining([
        'house.css',
        'kit.css',
        'kit.js',
        'ibm-plex-mono-latin-400-normal.woff2',
      ]),
    )
    const own = '<p>mine</p>'
    await writeFile(join(folder(), 'index.html'), own)
    expect((await start()).text).toContain('nothing was written over')
    expect(await readFile(join(folder(), 'index.html'), 'utf8')).toBe(own)
  })

  it('has every file its stylesheet and its page name', async () => {
    await machine()
    await start()
    const kit = join(folder(), 'kit')
    const css = await readFile(join(kit, 'kit.css'), 'utf8')
    for (const [, name = ''] of css.matchAll(/url\(([^)]+)\)/g))
      expect(existsSync(join(kit, name)), name).toBe(true)
    const page = await readFile(join(folder(), 'index.html'), 'utf8')
    for (const [, name = ''] of page.matchAll(/(?:src|href)="(kit\/[^"]+)"/g))
      expect(existsSync(join(folder(), name)), name).toBe(true)
  })

  it('takes the project’s colours and type, and no stylesheet out of a font’s name', () => {
    const css = houseCss({
      ...TADE_STYLE,
      type: { ...TADE_STYLE.type, headings: 'Inter"; } body { display: none' },
    })
    expect(css).toContain(`--accent: ${TADE_STYLE.colours.light.accent};`)
    expect(css).toContain(`--night-paper: ${TADE_STYLE.colours.dark?.paper};`)
    expect(css).toContain('--headings: "Inter  body  display none", "Schibsted", sans-serif;')
  })

  it('is kept where its agent works and nowhere else', async () => {
    await machine()
    const at = (film: string) => call('video_start', { film, title: 'x', kind: 'explainer' })
    await expect(at(join(home, 'elsewhere', 'leap'))).rejects.toThrow(/task’s documents/)
    await expect(at('../other/leap')).rejects.toThrow(/task’s documents/)
    await expect(at('.hidden')).rejects.toThrow(/plain name/)
    await mkdir(join(home, 'outside'))
    await symlink(join(home, 'outside'), join(cwd, 'out'))
    await expect(at(join(cwd, 'out', 'leap'))).rejects.toThrow(/task’s documents/)
    expect(readdirSync(join(home, 'outside'))).toEqual([])
    await at(join(cwd, 'leap.mp4'))
    expect(existsSync(join(cwd, 'leap.scenes', 'film.json'))).toBe(true)
    boxed = true
    await expect(at('leap')).rejects.toThrow(/in a box/)
  })
})

describe('the steps of a film', () => {
  it('names what is missing before it starts any', async () => {
    await expect(call('video_voice', { film: 'leap' })).rejects.toThrow(/not on this machine yet/)
    await machine()
    await start()
    await expect(call('video_voice', { film: 'other' })).rejects.toThrow(/video_start/)
    expect(jobs).toEqual([])
  })

  it('leaves the voice and the render running, each once what comes before it is done', async () => {
    await machine()
    await start()
    const film = { film: 'leap' }
    await expect(call('video_render', film)).rejects.toThrow(/run video_voice first/)
    await expect(call('video_look', film)).rejects.toThrow(/run video_voice first/)
    expect((await call('video_voice', film)).text).toContain('End your turn')
    expect(jobs[0]).toMatchObject({ task: TASK, what: 'Speaking the film leap', cwd: folder() })
    expect(jobs[0]?.command).toMatch(/make\.mjs'? voice /)
    expect(jobs[0]).not.toHaveProperty('minutes')
    await spoken()
    await expect(call('video_render', film)).rejects.toThrow(/run video_look/)
    // Some of it looked at is not all of it.
    await call('video_look', { ...film, at: [1, 2.5] })
    await expect(call('video_render', film)).rejects.toThrow(/run video_look/)
    expect((await call('video_look', film)).text).toBe('The check found nothing.')
    settings = { ...settings, render_minutes: 20 }
    await call('video_render', film)
    expect(jobs[1]).toMatchObject({ what: 'Rendering the film leap', minutes: 20 })
    const told = JSON.parse(
      await readFile(join(home, 'video', 'work', 'shop', 'film', 'leap', 'look.json'), 'utf8'),
    )
    expect(told).toMatchObject({ folder: folder(), stem: folder().replace('.scenes', '') })
    // What the steps run is in Tade's home, which a job may read.
    expect(existsSync(join(home, 'video', 'run', 'say.py'))).toBe(true)
  })

  it('does not count a look that failed', async () => {
    await machine()
    await start()
    await spoken()
    answer = { code: 1, stdout: '', stderr: 'the stills could not be taken' }
    await expect(call('video_look', { film: 'leap' })).rejects.toThrow(/stills could not be taken/)
    await expect(call('video_render', { film: 'leap' })).rejects.toThrow(/run video_look/)
  })

  it('stops what is running, and says where nothing is', async () => {
    await machine()
    expect((await call('video_stop')).text).toBe('Stopped.')
    running = false
    expect((await call('video_stop')).text).toBe('Nothing of yours is running.')
  })
})

describe('a recording', () => {
  const steps = [{ do: 'click', at: 'button', still: 'done' }]
  const record = (over: Record<string, unknown> = {}) =>
    call('video_record', { film: 'leap', name: 'app', url: 'page.html', steps, ...over })

  it('opens an address or a page where its agent works, and says the second of each step', async () => {
    await machine()
    await writeFile(join(cwd, 'page.html'), '<p>')
    const step = { do: 'click', at: 'button', from: 0.5, acted: 1.1, to: 2, box: [2, 4, 6, 8] }
    answer.stdout = JSON.stringify({ size: [2560, 1440], seconds: 2, steps: [step] })
    const said = (await record()).text
    expect(said).toContain('1. click button: 0.5 to 2 s, done at 1.1, box 2, 4, 6, 8')
    expect(said).toContain('captures/app-done.png')
    const job = () => JSON.parse(ran.at(-1)?.at(-1) ?? '{}')
    expect(job()).toMatchObject({ width: 1280, height: 720, scale: 2, scheme: 'light' })
    expect(job().url).toMatch(/^file:.*page\.html$/)
    await record({ url: 'http://localhost:3000/x', width: 390, height: 844 })
    expect(job()).toMatchObject({ url: 'http://localhost:3000/x', scale: 3 })
  })

  it('opens nothing else, under no other name', async () => {
    await machine()
    await writeFile(join(home, 'private.html'), '<p>')
    await symlink(join(home, 'private.html'), join(cwd, 'link.html'))
    for (const url of ['../private.html', 'link.html'])
      await expect(record({ url }), url).rejects.toThrow(/outside where you work/)
    await expect(record({ url: 'file:///etc/hosts' })).rejects.toThrow(/http address/)
    await expect(record({ url: 'gone.html' })).rejects.toThrow(/not there/)
    await expect(record({ name: '../up' })).rejects.toThrow(/small letters/)
    await expect(record({ steps: [{ do: 'wait', still: 'a/b' }] })).rejects.toThrow(/small letters/)
    await writeFile(join(cwd, 'page.html'), '<p>')
    await expect(record({ clock: 'noon' })).rejects.toThrow(/not a time/)
    expect(ran).toEqual([])
    answer = { code: 1, stdout: '', stderr: 'step 1, click button: it is not seen' }
    await expect(record()).rejects.toThrow(/not recorded: step 1/)
  })
})

describe('what ships with it', () => {
  it('has a pattern for every kind, and keeps the notice of what its skill came from', () => {
    const skill = join(PACKAGE, 'skills', 'make-a-film')
    const words = readFileSync(join(skill, 'SKILL.md'), 'utf8')
    expect(words).toContain('Licensed under the Apache License, Version 2.0')
    expect(words).toContain('Changed for Tade')
    expect(words).toMatch(/getsentry\/junior@2d8b7019/)
    for (const kind of KINDS) {
      expect(words).toContain(`patterns/${kind}.md`)
      expect(existsSync(join(skill, 'patterns', `${kind}.md`)), kind).toBe(true)
    }
  })

  it('has samples that are films, of two kinds', () => {
    const samples = join(PACKAGE, 'samples')
    const films = readdirSync(samples).map((name) =>
      filmFrom(readFileSync(join(samples, name, 'film.json'), 'utf8')),
    )
    expect(films.map((one) => one.kind).sort()).toEqual(['explainer', 'walkthrough'])
  })
})
