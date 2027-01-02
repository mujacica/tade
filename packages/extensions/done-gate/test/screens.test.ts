import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ExtensionContext } from '@tade/extensions-core'
import { describe, expect, it } from 'vitest'
import { mkrepo } from '../../../../test/fixtures/mkrepo.ts'
import { promptOf } from '../src/checker.ts'
import {
  type Loaded,
  loadsIn,
  lookOf,
  MOST,
  picked,
  screensSaid,
  TADE_SCREENS,
} from '../src/screens.ts'
import { chosen, shoot } from '../src/shots.ts'

// Which shots the checker is handed. The one real run handed it all 40 of the
// harness's light shots; it judged the selected Inbox tile and never opened
// the machine screen, where the complaint was. These hold the choice: the
// screens a changed file draws first, at most eight, and a sentence saying why.

const LOOKS = [
  'you',
  'machine',
  'machine-agent',
  'project',
  'filtered',
  'inbox-quiet',
  'queue-open',
  'projects',
  'one-project',
  'one-project-end',
  'one-paused',
  'one-quiet',
  'approve',
  'long-command',
  'question',
  'working',
  'find',
  'filter',
  'very-long',
  'very-long-end',
  'gone',
  'settings',
]
const NEXT = 'packages/web/src/assets/next'
/** The harness's 22 screens at phone and desk, light and dark, as it names them. */
const FILES = ['phone', 'desk'].flatMap((size) =>
  LOOKS.flatMap((look) => [`${look}-${size}-light.png`, `${look}-${size}-dark.png`]),
)
/** What each light shot loaded: the frame everywhere, the machine screen only on two. */
const LOADS: Loaded[] = ['phone', 'desk'].flatMap((size) =>
  LOOKS.map((look) => ({
    file: `${look}-${size}-light.png`,
    look,
    loads: [
      `${NEXT}/index.html`,
      `${NEXT}/frame.css`,
      `${NEXT}/boot.js`,
      ...(look.startsWith('machine') ? [`${NEXT}/machine-screen.js`] : []),
      ...(look === 'settings' ? [`${NEXT}/settings-home.js`] : []),
    ],
  })),
)

describe('picking the shots', () => {
  it('hands over the screens the project’s map names first, phone then desk', () => {
    const got = picked(FILES, {
      changed: [`${NEXT}/rail.css`],
      screens: { [`${NEXT}/rail.css`]: ['machine', 'project'] },
    })
    expect(got.shots.slice(0, 4).map((one) => one.file)).toEqual([
      'machine-phone-light.png',
      'machine-desk-light.png',
      'project-phone-light.png',
      'project-desk-light.png',
    ])
    expect(got.said).toContain(`${NEXT}/rail.css is drawn on machine, project (the project's map)`)
  })

  it('matches a file against what each screen loaded where no map places it', () => {
    const got = picked(FILES, { changed: [`${NEXT}/machine-screen.js`], screens: {}, loads: LOADS })
    expect(got.shots.slice(0, 4).map((one) => one.file)).toEqual([
      'machine-phone-light.png',
      'machine-desk-light.png',
      'machine-agent-phone-light.png',
      'machine-agent-desk-light.png',
    ])
    expect(got.said).toContain(`${NEXT}/machine-screen.js is loaded by machine, machine-agent`)
  })

  it('does not guess a screen for a file every screen draws, and says so', () => {
    const got = picked(FILES, { changed: [`${NEXT}/frame.css`], screens: {}, loads: LOADS })
    expect(got.shots).toHaveLength(MOST)
    // The harness's own order, the first four screens, each phone then desk.
    expect(got.shots.map((one) => one.file)).toEqual([
      'you-phone-light.png',
      'you-desk-light.png',
      'machine-phone-light.png',
      'machine-desk-light.png',
      'machine-agent-phone-light.png',
      'machine-agent-desk-light.png',
      'project-phone-light.png',
      'project-desk-light.png',
    ])
    expect(got.said).toContain(`${NEXT}/frame.css is drawn on every screen`)
    expect(got.said).toContain('first screens in the harness’s order')
    expect(got.said).toContain(`${MOST} of 44 shots handed over`)
    // Tade's own map says the same of it: `*`, never a screen picked for it.
    expect(picked(FILES, { changed: [`${NEXT}/frame.css`], screens: TADE_SCREENS }).said).toContain(
      'is drawn on every screen',
    )
  })

  it('places the server desk’s linking pages on the linking screens, by Tade’s own map', () => {
    const linking = ['slack-card', 'page-slack', 'you-accounts', 'join'].flatMap((look) =>
      ['phone', 'desk'].map((size) => `linking-${look}-${size}-light.png`),
    )
    const got = picked([...FILES, ...linking], {
      changed: ['packages/server/src/desk/link-account.js'],
      screens: TADE_SCREENS,
      loads: LOADS,
    })
    // The pages it draws first — the link page, then the card that opens it — then the rest.
    expect(got.shots.slice(0, 4).map((one) => one.file)).toEqual([
      'linking-page-slack-phone-light.png',
      'linking-page-slack-desk-light.png',
      'linking-slack-card-phone-light.png',
      'linking-slack-card-desk-light.png',
    ])
    expect(got.said).toContain('packages/server/src/desk/link-account.js is drawn on')
    const people = picked([...FILES, ...linking], {
      changed: ['packages/server/src/desk/people-view.js'],
      screens: TADE_SCREENS,
      loads: LOADS,
    })
    expect(new Set(people.shots.slice(0, 4).map((one) => lookOf(one.file)))).toEqual(
      new Set(['linking-you-accounts', 'linking-join']),
    )
  })

  it('hands over the folded project TO-DO count first for the files that draw it', () => {
    const files = ['phone', 'desk'].map((size) => `project-todos-${size}-light.png`)
    for (const one of ['agents.js', 'todo-read.js', 'todos.js']) {
      const got = picked([...FILES, ...files], {
        changed: [`${NEXT}/${one}`],
        screens: TADE_SCREENS,
        loads: LOADS,
      })
      expect(
        got.shots.slice(0, 2).map((shot) => shot.file),
        one,
      ).toEqual(files)
      expect(got.said).toContain(`${NEXT}/${one} is drawn on project-todos (the project's map)`)
    }
  })

  it('hands over the project’s side for what its closed sections say, and its menu for its own', () => {
    const files = ['project-side', 'project-side-menu'].map((look) => `${look}-phone-light.png`)
    const first = (one: string) =>
      picked([...FILES, ...files], {
        changed: [`${NEXT}/${one}`],
        screens: TADE_SCREENS,
        loads: LOADS,
      }).shots[0]?.file
    expect(first('side-said.js')).toBe(files[0])
    expect(first('side-folds.js')).toBe(files[0])
    expect(first('side-menu.js')).toBe(files[1])
  })

  it('hands over a gate’s own looks first, ahead of every screen that only loads another changed file', () => {
    const gates = ['gate-going', 'gate-clear', 'gate-red', 'gate-list-narrow']
    const files = gates.flatMap((look) =>
      ['phone', 'desk'].map((size) => `${look}-${size}-light.png`),
    )
    const loads = [
      ...LOADS.map((one) =>
        one.look === 'you' ? { ...one, loads: [...one.loads, `${NEXT}/agents.js`] } : one,
      ),
      ...files.map((file) => ({ file, look: lookOf(file), loads: [`${NEXT}/agents.js`] })),
    ]
    for (const one of ['gate-look.js', 'agent-head.css', 'agent-row.js', 'side.css']) {
      const got = picked([...FILES, ...files], {
        changed: [`${NEXT}/agents.js`, `${NEXT}/${one}`],
        screens: TADE_SCREENS,
        loads,
      })
      expect(
        got.shots.map((shot) => shot.file),
        one,
      ).toEqual(files)
    }
  })

  it('falls back to every screen in order, capped, where nothing places a file', () => {
    const got = picked(FILES, { changed: ['src/elsewhere.css'], screens: {}, loads: null })
    expect(got.shots).toHaveLength(MOST)
    expect(got.shots.every((one) => one.file.endsWith('-light.png'))).toBe(true)
    expect(got.said).toContain('no screen is known to draw src/elsewhere.css')
    expect(got.said).toContain('order of their names')
  })

  it('never hands over more than the cap, the placed screens first among them', () => {
    const got = picked(FILES, {
      changed: [`${NEXT}/settings-home.js`, `${NEXT}/machine-screen.js`],
      screens: TADE_SCREENS,
      loads: LOADS,
    })
    expect(got.shots).toHaveLength(MOST)
    expect(got.shots.slice(0, 6).map((one) => lookOf(one.file))).toEqual([
      'settings',
      'settings',
      'machine',
      'machine',
      'machine-agent',
      'machine-agent',
    ])
    expect(chosen(FILES)).toHaveLength(MOST)
  })

  it('reads the project’s map out of the settings, and the harness’s list, refusing a bad one', () => {
    expect(
      screensSaid(
        { screens: { 'shop:src/cart/**': ['cart', 'checkout'], 'web:a.css': 'home' } },
        'shop',
      ),
    ).toEqual({ 'src/cart/**': ['cart', 'checkout'] })
    expect(screensSaid({ screens: { 'shop:x.css': 'a+b' } }, 'shop')).toEqual({
      'x.css': ['a', 'b'],
    })
    expect(screensSaid({}, 'shop')).toBeNull()
    expect(loadsIn(JSON.stringify(LOADS.slice(0, 1)))).toEqual(LOADS.slice(0, 1))
    expect(loadsIn('{"file":1}')).toBeNull()
    expect(loadsIn('not json')).toBeNull()
  })

  it('says why those shots, in the checker’s prompt', () => {
    const prompt = promptOf({
      task: 'tade/x',
      ask: 'fix it',
      folder: '/f',
      shots: [{ file: 'machine-desk-light.png', size: 'desk' }],
      noShots: null,
      picked: 'machine-screen.js is loaded by machine',
      preview: null,
      tells: [],
      noTells: null,
      uiFiles: [],
    })
    expect(prompt).toContain('Why these shots: machine-screen.js is loaded by machine')
  })
})

describe('shooting', () => {
  it('reads what the harness wrote beside the shots, and hands over the changed file’s screens', async () => {
    const repo = mkrepo()
    const runner = join(repo.home, 'runner')
    mkdirSync(join(runner, 'node_modules', 'playwright'), { recursive: true })
    writeFileSync(join(runner, 'node_modules', 'playwright', 'index.mjs'), '')
    const out = join(repo.home, 'shots')
    mkdirSync(out, { recursive: true })
    for (const file of FILES) writeFileSync(join(out, file), '')
    writeFileSync(join(out, 'loads.json'), JSON.stringify(LOADS))
    const ctx = {
      home: repo.home,
      settings: { runner, shoot: { shop: 'true' } },
      exec: async () => ({ code: 0, stdout: '', stderr: '' }),
    } as unknown as Pick<ExtensionContext, 'home' | 'settings' | 'exec'>
    const got = await shoot(ctx, {
      project: 'shop',
      root: repo.root,
      out,
      changed: [`${NEXT}/machine-screen.js`],
    })
    expect(got.shots).toHaveLength(MOST)
    expect(got.shots[0]).toEqual({ file: 'machine-phone-light.png', size: 'phone' })
    expect(got.picked).toContain('is loaded by machine, machine-agent')
  })
})
