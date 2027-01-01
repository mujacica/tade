import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, writeFileSync } from 'node:fs'
import { mkdir, readdir, readFile, symlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { TADE_STYLE, taskDocumentsDir } from '@tade/core'
import { type ExecResult, ExtensionHost, type ExtensionWorkbench } from '@tade/extensions-core'
import { extensionConformance } from '@tade/extensions-core/conformance'
import { beforeEach, describe, expect, it } from 'vitest'
import { mkrepo, tmp } from '../../../../test/fixtures/mkrepo.ts'
import { detect, tellsOf } from '../src/detect.ts'
import { DIGESTS, ENGINE, enginePath, engineProblem, installLine } from '../src/engine.ts'
import { impeccableExtension, TOLD } from '../src/extension.ts'
import { defused } from '../src/stage.ts'

// The engine is a script here: what it is handed is read where it would read
// it, and what it prints is the test's. The real one is never needed.

const ENGINE_HERE = 'the engine'
// Its digest stands in for the pinned one's, so what is checked is what would be.
Object.assign(DIGESTS, {
  [`impeccable-${process.platform}-${process.arch}`]: createHash('sha256')
    .update(ENGINE_HERE)
    .digest('hex'),
})
const engineAt = join(tmp('tade-imp-engine-'), 'impeccable')
writeFileSync(engineAt, ENGINE_HERE)

let home: string
let root: string
let ran: { args: string[]; stage: string; env: Record<string, string | undefined> }[]
/** What the engine was handed, by path. */
let handed: Map<string, string>
let prints: (stage: string) => ExecResult
const found = (...all: object[]): ExecResult => ({
  code: 0,
  stdout: JSON.stringify(all),
  stderr: '',
})

const exec = async (
  command: string,
  args: readonly string[],
  options: { cwd?: string; env?: Readonly<Record<string, string | undefined>> } = {},
): Promise<ExecResult> => {
  if (command === 'git') {
    return promisify(execFile)('git', [...args], { cwd: options.cwd }).then(
      (one) => ({ code: 0, ...one }),
      (err: { code: number; stderr: string }) => ({
        code: err.code,
        stdout: '',
        stderr: err.stderr,
      }),
    )
  }
  const stage = options.cwd ?? ''
  ran.push({ args: [...args], stage, env: { ...options.env } })
  for (const file of await readdir(stage, { recursive: true, withFileTypes: true }))
    if (file.isFile()) {
      const at = join(file.parentPath, file.name)
      handed.set(at.slice(stage.length + 1), await readFile(at, 'utf8'))
    }
  return prints(stage)
}

const write = async (at: string, words: string) => {
  await mkdir(dirname(at), { recursive: true })
  await writeFile(at, words)
}
const ctx = (more: object = {}) => ({ home, settings: {}, exec, ...more })
const look = (files: string[], more = {}, over = {}) => detect(ctx(over), root, files, more)

beforeEach(async () => {
  home = await tmp('tade-imp-home-')
  root = await tmp('tade-imp-root-')
  ran = []
  handed = new Map()
  prints = () => found()
  await write(join(home, 'done-gate', 'bin', 'impeccable'), ENGINE_HERE)
})

extensionConformance(() => impeccableExtension, {
  settings: { engine: engineAt },
})

describe('the engine, pinned and quiet', () => {
  it('is refused where it is missing or not the pinned one, with the line that installs it', async () => {
    const at = (path: string) => ({ home, settings: { impeccable: path } })
    const missing = await engineProblem(at(join(home, 'none')), 'darwin', 'arm64')
    expect(missing).toContain(`engine ${ENGINE}`)
    expect(missing).toContain(DIGESTS['impeccable-darwin-arm64'])
    await writeFile(join(home, 'other'), 'not the engine')
    expect(await engineProblem(at(join(home, 'other')), 'darwin', 'arm64')).toMatch(
      /is not Impeccable engine/,
    )
    expect(await engineProblem(ctx(), 'plan9', 'mips')).toMatch(/no engine/)
  })

  it('takes its name only once it is checked, and quotes a home with a space', () => {
    const line = installLine('/a b/impeccable', 'impeccable-darwin-arm64')
    expect(line).toContain("-o '/a b/impeccable.new'")
    expect(line.indexOf('shasum')).toBeLessThan(line.indexOf('mv '))
  })

  it('is where it was before this was an extension, and where the done-gate was told', () => {
    expect(enginePath(ctx())).toBe(join(home, 'done-gate', 'bin', 'impeccable'))
    const all: Record<string, object> = { 'done-gate': { impeccable: '/old' } }
    const beside = (name: string) => ({ on: true, settings: { ...all[name] } })
    expect(enginePath(ctx({ beside }))).toBe('/old')
    all.impeccable = { engine: '/new' }
    expect(enginePath(ctx({ beside }))).toBe('/new')
  })

  it('runs with every quiet switch set and a home of its own', async () => {
    await write(join(root, 'a.html'), '<h1>hi</h1>')
    await look(['a.html'])
    expect(ran[0]?.env).toMatchObject({
      IMPECCABLE_NO_TELEMETRY: '1',
      IMPECCABLE_NO_SIGN_IN_OFFER: '1',
      IMPECCABLE_NO_TASTE: '1',
      IMPECCABLE_NO_BROWSER: '1',
      HOME: join(home, 'done-gate', 'impeccable-home'),
    })
    expect(existsSync(ran[0]?.stage ?? '')).toBe(false)
  })
})

describe('a look', () => {
  it('reads nothing where no file is there, and says why where it cannot look', async () => {
    expect(await look(['gone.html'])).toEqual({ ran: true, files: 0, tells: [] })
    await write(join(root, 'a.html'), '<h1>hi</h1>')
    expect(await look(['a.html'], {}, { settings: { impeccable: '/none' } })).toMatchObject({
      ran: false,
      files: 1,
    })
    const off = { beside: () => ({ on: false, settings: {} }) }
    expect(await look(['a.html'], {}, off)).toMatchObject({
      ran: false,
      why: expect.stringContaining('extensions.impeccable.enabled'),
    })
    prints = () => ({ code: 2, stdout: '', stderr: 'it broke' })
    expect(await look(['a.html'])).toMatchObject({
      ran: false,
      why: expect.stringContaining('it broke'),
    })
  })

  it('reads what the detector prints, and nothing else as findings', () => {
    const one = { antipattern: 'gradient-text', name: 'Gradient', file: '/r/a.css', line: 3 }
    expect(tellsOf(JSON.stringify([one, { name: 'no rule' }, null]), '/r')).toEqual([
      { rule: 'gradient-text', name: 'Gradient', file: 'a.css', line: 3, snippet: '' },
    ])
    expect(tellsOf('', '/r')).toEqual([])
    expect(tellsOf('{"a":1}', '/r')).toBeNull()
    expect(tellsOf('Error: no', '/r')).toBeNull()
  })

  it('reads any number of files, and names what it did not', async () => {
    const many = Array.from({ length: 61 }, (_, at) => `p${at}.html`)
    for (const one of [...many, 'App.swift', 'pic.html'])
      await write(join(root, one), one === 'pic.html' ? '\0' : '<p>hi</p>')
    const got = await look([...many, 'App.swift', 'pic.html', '../x.html'])
    expect(ran).toHaveLength(2)
    expect(got).toMatchObject({ ran: true, files: 61 })
    expect(got.ran && got.left?.map((one) => one.file)).toEqual(['App.swift', 'pic.html'])
  })

  it('hands over nothing from outside the folder, whatever a page links to', async () => {
    const secret = join(await tmp('tade-imp-away-'), 'secret.css')
    await write(secret, 'secret')
    await write(join(root, 'sub', 'in.css'), 'mine')
    await symlink(secret, join(root, 'sub', 'out.css'))
    await symlink(secret, join(root, 'sub', 'away.html'))
    await write(
      join(root, 'sub', 'a.html'),
      `<link rel=stylesheet href="in.css"><link rel=stylesheet href=out.css><LINK\nrel=stylesheet href="../..${secret}">`,
    )
    const got = await look(['sub/a.html', 'sub/away.html'])
    expect([...handed.keys()].sort()).toEqual(['sub/a.html', 'sub/in.css'])
    expect([...handed.values()].join()).not.toContain('secret</')
    expect(handed.get('sub/a.html')).toContain('<LIN_\nrel')
    expect(got.ran && got.left).toEqual([
      { file: 'sub/away.html', why: 'it is outside the folder' },
    ])
  })
})

describe('a stylesheet link', () => {
  const stands = (tag: string) => defused(tag, 'a/b.html').words === tag
  it('stands where it plainly stays inside or is the web’s', () => {
    for (const href of ['x.css', '/x.css', '../x.css?v=2', 'https://fonts.test/css2?family=A&b=c'])
      expect(stands(`<link rel="stylesheet" href="${href}">`), href).toBe(true)
  })
  it('is cut in every other case, and moves no line', () => {
    for (const href of [
      '../../x.css',
      '&#46;&#46;/&#46;./x.css',
      '%2e%2e/%2e%2e/x.css',
      'file:///etc/x.css',
      '//host/x.css',
      '..\\..\\x.css',
      'https://a/../../../x.css',
    ])
      expect(stands(`<link rel="stylesheet" href="${href}">`), href).toBe(false)
    for (const tag of [
      '<link href="a.css" data-href="/etc/x">',
      '<link title=">" href="/etc/x">',
      '<link',
    ])
      expect(stands(tag), tag).toBe(false)
    expect(defused('<link\nhref="../../x"\n>', 'a.html').words).toBe('<lin_\nhref="../../x"\n>')
  })
})

describe('the project’s own look', () => {
  const tell = (rule: string, snippet = '', line = 0) => ({
    ...{ antipattern: rule, name: rule, file: 'a.html', line, snippet },
  })
  beforeEach(() => write(join(root, 'a.html'), '<h1>hi</h1>'))

  it('hands on what it ignores, and nothing else its config says', async () => {
    const detector = { ignoreRules: ['gradient-text'], extensions: ['.x'] }
    await write(
      join(root, '.impeccable', 'config.json'),
      JSON.stringify({ hook: { enabled: true }, detector }),
    )
    await write(join(root, '.impeccable', 'config.local.json'), 'not json')
    const got = await look(['a.html'])
    expect(JSON.parse(handed.get('.impeccable/config.json') ?? '')).toEqual({
      detector: { ignoreRules: ['gradient-text'] },
    })
    expect(got.ran && got.left?.[0]?.why).toContain('not JSON')
  })

  it('hands on its colours, and reports neither them nor its fonts', async () => {
    await write(
      join(root, 'DESIGN.md'),
      '---\ncolors:\n  accent: "#7c3aed"\ntypography:\n  body:\n    fontFamily: "Geist, sans-serif"\n---\nWords\n',
    )
    prints = () =>
      found(
        tell('overused-font', 'Primary font: inter'),
        tell('overused-font', 'Primary font: geist'),
        tell('overused-font', 'Primary font: roboto'),
        tell('cream-palette', 'cream/beige page background rgb(250, 245, 235)'),
        tell('design-system-color', 'rgb(1, 2, 3)'),
        tell('gradient-text', '', 3),
      )
    const { light } = TADE_STYLE.colours
    const house = {
      ...TADE_STYLE,
      colours: { light: { ...light, paper: '#faf5eb' } },
      type: { body: 'Inter' },
    }
    const got = await look(['a.html'], { house })
    expect(handed.get('DESIGN.md')).toContain('#7c3aed')
    expect(handed.get('DESIGN.md')).toContain('#faf5eb')
    expect(got.ran && got.tells.map((one) => one.snippet || one.rule)).toEqual([
      'Primary font: roboto',
      'gradient-text',
    ])
  })

  it('says where its DESIGN.md does not read', async () => {
    await write(join(root, 'DESIGN.md'), '---\na: [\n---\n')
    const got = await look(['a.html'])
    expect(got.ran && got.left?.[0]?.file).toBe('DESIGN.md')
  })
})

describe('an agent', () => {
  const TASK = 'app/page'
  let wrote: string[]
  let box: object | null
  const load = async (settings = {}) =>
    ExtensionHost.load({
      builtin: [impeccableExtension],
      config: { extensions: { impeccable: settings }, projects: { app: { root } } },
      home,
      env: {},
      exec,
    })
  const call = async (input: Record<string, unknown>, cwd = root) =>
    (
      await (
        await load()
      ).call('impeccable_check', input, {
        caller: { kind: 'agent', task: TASK, project: 'app', cwd },
        tade: {
          wrote: () => new Map([[TASK, wrote.map((path) => ({ path, at: 1 }))]]),
          inBox: async () => box,
        } as unknown as ExtensionWorkbench,
      })
    ).text
  beforeEach(() => {
    wrote = []
    box = null
  })

  it('has the files it names looked at, where it works and in its task’s documents', async () => {
    await write(join(root, 'a.html'), 'x')
    const deck = join(taskDocumentsDir(home, TASK), 'deck.html')
    await write(deck, 'x')
    prints = () =>
      found(
        { antipattern: 'side-tab', name: 'Side tab', file: 'a.html', line: 4, snippet: 'b' },
        { antipattern: 'side-tab', name: 'Side tab', file: 'a.html', line: 0, snippet: 'b' },
      )
    const said = await call({ files: ['a.html', deck] })
    expect(said).toContain('read 2 files')
    expect(said).toContain('a.html:4 Side tab [side-tab]')
    expect(said).not.toContain('- a.html Side tab')
  })

  it('is refused every path outside them, a link out and an address', async () => {
    const away = await tmp('tade-imp-away-')
    await write(join(away, 'x.html'), 'secret')
    await write(join(taskDocumentsDir(home, 'app/other'), 'x.html'), 'secret')
    await symlink(join(away, 'x.html'), join(root, 'link.html'))
    const said = await call({
      files: [
        join(away, 'x.html'),
        join(taskDocumentsDir(home, 'app/other'), 'x.html'),
        'link.html',
        'https://example.test/x.html',
        'file:///etc/hosts',
        'gone.html',
      ],
    })
    expect(ran).toEqual([])
    expect(said.match(/outside where you work/g)).toHaveLength(3)
    expect(said.match(/it is an address/g)).toHaveLength(2)
    expect(said).toContain('gone.html, it is not there')
  })

  it('has what it changed looked at where it names nothing, and never another agent’s', async () => {
    const repo = mkrepo()
    root = repo.root
    expect(await call({})).toContain('changed no UI file')
    repo.commit('a page\n\nTade-Task: app/page', { 'src/mine.html': 'x' })
    repo.commit('another\n\nTade-Task: app/pages', { 'src/theirs.html': 'x' })
    repo.write({ 'src/loose.html': 'x', 'src/written.css': 'x', 'src/code.ts': 'x' })
    wrote = ['src/written.css', 'src/code.ts', join(home, 'else.html')]
    await call({})
    expect(ran[0]?.args.slice(2).sort()).toEqual(['./src/mine.html', './src/written.css'])
  })

  it('is told once, when it first changes a UI, and never on other work', async () => {
    const host = await load()
    expect(host.agentPrompt({ name: 'app', root })).toBe('')
    const says = (paths: string[], before: string[] = [], boxed = false) =>
      host.wroteSays({ project: 'app', task: TASK, cwd: root, boxed, paths, before })
    expect(says(['src/code.ts'])).toBeNull()
    expect(says(['src/a.html'], ['src/code.ts'])).toBe(TOLD)
    expect(says([join(taskDocumentsDir(home, TASK), 'deck.html')])).toBe(TOLD)
    expect(says(['src/b.css'], ['src/a.html'])).toBeNull()
    expect(says(['/elsewhere/a.html'])).toBeNull()
    expect(says(['a.html'], [], true)).toBeNull()
    await host.reconfigure({ impeccable: { enabled: false } })
    expect(says(['src/a.html'])).toBeNull()
  })

  it('is refused from a box, and told why where the engine could not look', async () => {
    await write(join(root, 'a.html'), 'x')
    prints = () => ({ code: 3, stdout: 'nonsense', stderr: '' })
    await expect(call({ files: ['a.html'] })).rejects.toThrow('did not look')
    box = {}
    await expect(call({ files: ['a.html'] })).rejects.toThrow('box')
  })
})

it('offers to install the engine where it is missing, and is ready where it is there', async () => {
  const load = (engine?: string) =>
    ExtensionHost.load({
      builtin: [impeccableExtension],
      config: { extensions: { impeccable: engine ? { engine } : {} }, projects: {} },
      home,
      env: {},
    })
  expect((await load()).list()[0]?.state).toBe('ready')
  const [missing] = (await load(join(home, 'none'))).list()
  expect(missing).toMatchObject({ state: 'needs setup', problem: expect.stringContaining(ENGINE) })
  await writeFile(join(home, 'older'), 'an older engine')
  const [older] = (await load(join(home, 'older'))).list()
  expect(older?.problem).toContain('is not its engine')
})
