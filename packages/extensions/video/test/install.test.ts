import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { beforeEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { pythonIn } from '../src/machine.ts'

// What the Install press decides, with a few letters for each download and nothing run: no network,
// no npm, no Python. That the real ones install is `.github/workflows/films.yml`'s to show.

const SCRIPT = new URL('../src/run/install.mjs', import.meta.url)
// A program of its own, which no type is written for.
const { fetched, install } = await import(SCRIPT.href)

const pinned = (name: string, words: string) => ({
  name,
  size: '1 KB',
  sha256: createHash('sha256').update(words).digest('hex'),
})
const MODEL = pinned('model.onnx', 'the model')
const VOICES = pinned('voices.bin', 'the voices')

let folder: string
let asked: string[]
let ran: string[]
/** What each download answers with, by the file's name. */
let answers: Record<string, () => Response>
/** The programs this machine has. */
let here: string[]

beforeEach(() => {
  folder = join(tmp('tade-install-'), 'tools')
  asked = []
  ran = []
  answers = {
    'model.onnx': () => new Response('the model'),
    'voices.bin': () => new Response('the voices'),
  }
  here = ['uv']
})

const get = async (url: string) => {
  const name = url.split('/').at(-1) ?? ''
  asked.push(name)
  return answers[name]?.() ?? new Response(null, { status: 404 })
}
/** A download whose connection goes after its first bytes. */
const broken = () =>
  new Response(
    new ReadableStream({
      start: (to) => to.enqueue(new TextEncoder().encode('the ')),
      pull: (to) => to.error(new Error('the connection went')),
    }),
  )

/** An install whose programs leave behind what the real ones do; `fails` names one that does not. */
const installed = (fails = 'none of them'): Promise<void> => {
  const run = (command: string, args: string[]) => {
    const line = [command, ...args].join(' ')
    ran.push(line)
    if (line.includes(fails)) throw new Error(`${fails} ended with 1`)
    if (args.includes('venv')) {
      mkdirSync(dirname(pythonIn(folder)), { recursive: true })
      writeFileSync(pythonIn(folder), '')
    }
    if (line.includes('patch.py')) writeFileSync(args.at(-1) ?? '', 'the timed model')
  }
  const has = (command: string) => here.includes(command)
  return install(folder, '7', { run, has, get, model: MODEL, voices: VOICES })
}
const ready = () => existsSync(join(folder, 'ready'))

describe('a download', () => {
  const to = () => join(folder, 'voices.bin')
  beforeEach(() => mkdir(folder))

  it('is not fetched again where it is here and right', async () => {
    await writeFile(to(), 'the voices')
    await fetched(VOICES, to(), get)
    expect(asked).toEqual([])
  })

  it('is fetched again where what is here is not it', async () => {
    await writeFile(to(), 'older voices')
    await fetched(VOICES, to(), get)
    expect(asked).toEqual(['voices.bin'])
    expect(readFileSync(to(), 'utf8')).toBe('the voices')
    expect(readdirSync(folder)).toEqual(['voices.bin'])
  })

  it('is refused and not kept where its digest is another', async () => {
    // The second is one that ended early and said nothing of it.
    for (const words of ['somebody else’s', 'the voi']) {
      answers['voices.bin'] = () => new Response(words)
      await expect(fetched(VOICES, to(), get)).rejects.toThrow(/not the file it should be/)
      expect(readdirSync(folder)).toEqual([])
    }
  })

  it('leaves nothing under its name where it stops halfway, and starts over the next time', async () => {
    answers['voices.bin'] = broken
    await expect(fetched(VOICES, to(), get)).rejects.toThrow(/the connection went/)
    expect(existsSync(to())).toBe(false)
    answers['voices.bin'] = () => new Response('the voices')
    await fetched(VOICES, to(), get)
    expect(readFileSync(to(), 'utf8')).toBe('the voices')
  })

  it('says which file could not be had', async () => {
    answers = {}
    await expect(fetched(VOICES, to(), get)).rejects.toThrow(
      'voices.bin could not be downloaded: 404',
    )
    expect(readdirSync(folder)).toEqual([])
  })
})

describe('an install', () => {
  it('is ready once all of it is there, and fetches nothing twice', async () => {
    await installed()
    expect(readFileSync(join(folder, 'ready'), 'utf8')).toBe('7\n')
    expect(readFileSync(join(folder, 'kokoro-timed.onnx'), 'utf8')).toBe('the timed model')
    // The model is not kept beside the one made out of it.
    expect(existsSync(join(folder, 'model.onnx'))).toBe(false)
    expect(ran.find((line) => line.includes(' ci '))).toContain('--ignore-scripts')
    expect(ran.find((line) => line.includes('pip install'))).toContain('--require-hashes')
    asked = []
    await installed()
    expect(asked).toEqual([])
    expect(ready()).toBe(true)
  })

  it('is not ready after any part of it failed, even where it was before', async () => {
    for (const part of [' ci ', 'venv', 'pip install', 'patch.py']) {
      folder = join(tmp('tade-install-'), 'tools')
      await mkdir(folder)
      await writeFile(join(folder, 'ready'), '6\n')
      await expect(installed(part), part).rejects.toThrow(`${part} ended with 1`)
      expect(ready(), part).toBe(false)
      expect(existsSync(join(folder, 'kokoro-timed.onnx')), part).toBe(false)
    }
  })

  it('is not ready after a download failed, and carries on from there', async () => {
    answers['model.onnx'] = broken
    await expect(installed()).rejects.toThrow(/the connection went/)
    expect(ready()).toBe(false)
    answers['model.onnx'] = () => new Response('the model')
    asked = []
    await installed()
    expect(asked).toEqual(['model.onnx'])
    expect(ready()).toBe(true)
  })

  it('takes a Python 3.13 where there is no uv, and says so where there is neither', async () => {
    here = ['python3.13']
    await installed()
    expect(ran.some((line) => line.startsWith('python3.13 -m venv'))).toBe(true)
    expect(ran.some((line) => line.startsWith('uv '))).toBe(false)
    here = []
    folder = join(tmp('tade-install-'), 'tools')
    await expect(installed()).rejects.toThrow('the voice needs uv, or Python 3.13')
    expect(ready()).toBe(false)
  })

  it('is started by its name, and says what it takes', () => {
    const said = spawnSync(process.execPath, [fileURLToPath(SCRIPT)], { encoding: 'utf8' })
    expect(said.status).toBe(2)
    expect(said.stdout).toContain('install.mjs <folder> <version>')
  })
})
