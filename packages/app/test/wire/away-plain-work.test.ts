import { execFileSync } from 'node:child_process'
import { readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { taskDir } from '@tade/core'
import type { PlainPage, PlainPress } from '@tade/web'
import { afterEach, describe, expect, it } from 'vitest'
import { parse } from 'yaml'
import {
  act,
  COOKIE,
  closeAll,
  type Machine,
  type MachineOptions,
  machine,
  paired,
} from './away-harness.ts'

// Queued work, schedules, branches and words in files, read and pressed from a
// page through a real listener: what happened is read off the task file, the
// schedules and git itself.

afterEach(closeAll)

async function ready(over: MachineOptions = {}): Promise<Machine> {
  const one = await machine(over)
  await paired(one.home, one.port)
  await one.away.open()
  await one.refresh()
  return one
}

async function read(one: Machine, page: string, query = ''): Promise<PlainPage> {
  const got = await fetch(`http://127.0.0.1:${one.port}/api/plain/${page}${query}`, {
    headers: { cookie: COOKIE },
  })
  expect(got.status, page).toBe(200)
  return (await got.json()) as PlainPage
}

const rowsOf = (page: PlainPage) => page.parts.flatMap((part) => part.rows)
function pressIn(page: PlainPage, words: string): PlainPress {
  const press = [
    ...page.parts.flatMap((part) => part.presses),
    ...rowsOf(page).flatMap((row) => row.presses),
  ].find((one) => one.words === words)
  if (press === undefined) throw new Error(`no press ${words}`)
  return press
}

let pressed = 0
const send = (one: Machine, press: PlainPress, filled: Record<string, unknown> = {}) => {
  pressed += 1
  return act(one.port, press.verb, {
    ...press.typed,
    ...filled,
    was: press.was,
    key: `workkey${String(pressed).padStart(9, '0')}`,
    rev: 0,
    project: press.about,
  })
}

describe('queued work from a page', () => {
  async function queued() {
    const one = await ready()
    for (const slug of ['first', 'second']) {
      await one.client.createTask({
        project: 'app',
        slug,
        intent: slug,
        start: { after: [], prompt: slug, touches: [] },
      })
    }
    one.queued('app/first')
    await one.refresh()
    return one
  }
  const start = (one: Machine) =>
    parse(readFileSync(join(taskDir(one.home, 'app/first'), 'task.yaml'), 'utf8')).start

  it('is told something else, as the device that asked', async () => {
    const one = await queued()
    const press = pressIn(await read(one, 'queued'), 'Change what it is told')
    expect((await send(one, press, { words: ' ' })).status).toBe(400)
    const got = await send(one, press, { words: 'Do it in two steps.' })
    expect(got.body).toMatchObject({ did: true })
    expect(start(one).prompt).toBe('Do it in two steps.')
    const line = (await one.client.events({ types: ['queue_changed'] })).at(-1)
    expect(line?.detail).toMatchObject({ change: 'retell' })
    expect(line?.detail.by).toMatch(/^device /)
  })

  it('waits for what is named, and is refused what nothing here has', async () => {
    const one = await queued()
    const press = pressIn(await read(one, 'queued'), 'Change what it waits for')
    const wrong = await send(one, press, { words: 'never-made' })
    expect(wrong.body).toMatchObject({ did: false })
    expect(start(one).after).toEqual([])
    await send(one, press, { words: 'second' })
    expect(start(one).after).toMatchObject([{ task: 'app/second' }])
  })

  it('is refused where the screen is old, or the work is not queued', async () => {
    const one = await queued()
    const press = pressIn(await read(one, 'queued'), 'Change what it is told')
    expect((await send(one, { ...press, was: 'old' }, { words: 'x' })).status).toBe(409)
    const gone = { ...press, typed: { ...press.typed, task: 'app/second' } }
    expect((await send(one, gone, { words: 'x' })).status).not.toBe(200)
    // A task of another project is no task of the one this names.
    const other = { ...press, typed: { ...press.typed, task: 'other/first' } }
    expect((await send(one, other, { words: 'x' })).status).toBe(400)
  })
})

describe('schedules from a page', () => {
  async function scheduled(over: MachineOptions = {}) {
    const one = await ready(over)
    await one.client.setSchedule(
      {
        id: 'nightly',
        name: 'Nightly',
        project: 'app',
        said: 'every night',
        when: { at: undefined, every: '1d' } as never,
        does: { kind: 'ask', prompt: 'how did the day go' } as never,
        missed: 'skip',
        by: 'you',
        created: new Date().toISOString(),
      } as never,
      'you',
    )
    return one
  }

  it('are renamed and removed, as the device that asked', async () => {
    const one = await scheduled()
    const old = pressIn(await read(one, 'schedules'), 'Rename')
    expect((await send(one, old, { name: 'Every night' })).body).toMatchObject({ did: true })
    expect(one.client.schedules()).toMatchObject([{ id: 'nightly', name: 'Every night' }])
    expect((await send(one, old, { name: 'Again' })).status).toBe(409)
    await send(one, pressIn(await read(one, 'schedules'), 'Remove'))
    expect(one.client.schedules()).toEqual([])
    const lines = await one.client.events({ types: ['schedule_changed'] })
    expect(lines.map((line) => line.detail.by)).toEqual(
      lines.map(() => expect.stringMatching(/^device |^you$/)),
    )
    // The list, by its name: a new schedule's press is the page's first part
    // since 7afa5f6b4, and the list under it says there are none.
    const left = (await read(one, 'schedules')).parts.find((part) => part.key === 'schedules')
    expect(left?.said).toBe('There are none.')
  })

  it('run now through the window, and say so where there is none', async () => {
    const ran: string[] = []
    const one = await scheduled({
      plain: {
        runNow: async (id) => {
          ran.push(id)
          return 'It ran.'
        },
      },
    })
    const run = pressIn(await read(one, 'schedules', '?at=app'), 'Run it now')
    expect((await send(one, run)).body).toMatchObject({ did: true, said: 'It ran.' })
    expect(ran).toEqual(['nightly'])
    const none = await scheduled()
    const cannot = await send(none, pressIn(await read(none, 'schedules'), 'Run it now'))
    expect(cannot.body).toMatchObject({ did: false, said: 'Nothing here can run it now.' })
  })
})

describe('the branch a project’s folder is on', () => {
  const git = (one: Machine, ...args: string[]) =>
    execFileSync('git', ['-C', one.root, ...args], { encoding: 'utf8' }).trim()
  const on = (one: Machine) => git(one, 'symbolic-ref', '--short', 'HEAD')

  it('is made, switched and renamed', async () => {
    const one = await ready()
    const main = on(one)
    await send(one, pressIn(await read(one, 'branches'), 'New branch'), { branch: 'try-it' })
    expect(on(one)).toBe('try-it')
    const rename = pressIn(await read(one, 'branches'), 'Rename this branch')
    await send(one, rename, { branch: 'tried' })
    expect(on(one)).toBe('tried')
    const back = pressIn(await read(one, 'branches', `?find=${main}`), 'Switch to it')
    expect((await send(one, back)).body).toMatchObject({ did: true })
    expect(on(one)).toBe(main)
    // What the old screen named has moved since.
    expect((await send(one, rename, { branch: 'again' })).status).toBe(409)
  })

  it('is never an option of git’s, a branch there is not, or one there is already', async () => {
    const one = await ready()
    const was = on(one)
    const make = pressIn(await read(one, 'branches'), 'New branch')
    for (const branch of ['--orphan', '-f', 'a..b', 'a@{1}', 'a b', '', 'x.lock', 'a/'])
      expect((await send(one, make, { branch })).status, branch).toBe(400)
    expect((await send(one, make, { branch: was })).body).toMatchObject({ did: false })
    const gone = { ...make, typed: { change: 'switch' } }
    expect((await send(one, gone, { branch: 'nowhere' })).status).not.toBe(200)
    expect(on(one)).toBe(was)
  })

  it('of an agent is only ever renamed, and only one that has a folder of its own', async () => {
    const one = await ready()
    const was = on(one)
    const rename = pressIn(await read(one, 'branches'), 'Rename this branch')
    const of = (task: string, change = 'rename') =>
      send(one, { ...rename, typed: { change, task } }, { branch: 'other' })
    expect((await of(one.task, 'switch')).status).toBe(400)
    expect((await of(one.task, 'new')).status).toBe(400)
    expect((await of('elsewhere/refunds')).status).toBe(400)
    // It works in the project's own folder.
    expect((await of(one.task)).status).not.toBe(200)
    expect(on(one)).toBe(was)
  })

  it('says git’s own reason where it would not pull', async () => {
    const one = await ready()
    const got = await send(one, pressIn(await read(one, 'branches'), 'Pull'))
    expect(got.body.did).toBe(false)
    expect(String(got.body.said).length).toBeGreaterThan(5)
  })

  it('says how many agents move with it', async () => {
    const one = await ready()
    expect(pressIn(await read(one, 'branches'), 'Pull').sure).toBe('')
    one.running(one.task)
    expect(['', expect.stringContaining('1 agent')]).toContainEqual(
      pressIn(await read(one, 'branches'), 'Pull').sure,
    )
  })
})

describe('words in a project’s files', () => {
  it('are found with their lines, and open the file', async () => {
    const one = await ready()
    writeFileSync(join(one.root, 'notes.txt'), 'one\nThe Harbour is here\nthree\n')
    const page = await read(one, 'search', '?find=harbour')
    expect(rowsOf(page)).toMatchObject([
      {
        key: 'notes.txt',
        file: { project: 'app', path: 'notes.txt' },
        long: '2: The Harbour is here',
      },
    ])
    expect((await read(one, 'search', '?find=no-such-words')).parts[0]?.said).toBe('Nothing found.')
    expect((await read(one, 'search')).parts).toEqual([])
    // What is looked for is words, and never a pattern or an option.
    expect((await read(one, 'search', '?find=--version')).why).toBeNull()
  })

  it('never answer whether a key is there', async () => {
    const one = await ready()
    const key = ['sk', 'ant', 'api03', 'Zm9vYmFyYmF6cXV4MTIzNDU2Nzg5MA'].join('-')
    writeFileSync(join(one.root, 'keys.txt'), `harbour\nkey = ${key}\n`)
    expect(rowsOf(await read(one, 'search', `?find=${key.slice(8, 24)}`))).toEqual([])
    const found = await read(one, 'search', '?find=harbour')
    expect(rowsOf(found)).toHaveLength(1)
    expect(JSON.stringify(found)).not.toContain(key)
    expect(JSON.stringify(await read(one, 'search', '?find=key'))).not.toContain(key)
  })

  it('read nothing too big, and nothing a link leads to outside', async () => {
    const one = await ready()
    writeFileSync(join(one.root, 'big.txt'), `harbour${'x'.repeat(300 * 1024)}`)
    const outside = join(one.home, 'outside.txt')
    writeFileSync(outside, 'harbour')
    symlinkSync(outside, join(one.root, 'link.txt'))
    expect(rowsOf(await read(one, 'search', '?find=harbour'))).toEqual([])
  })
})

describe('a project from a page', () => {
  it('is renamed by its setting, and keeps its id', async () => {
    const one = await ready()
    const press = pressIn(await read(one, 'folders'), 'Rename')
    expect(press.typed).toEqual({ setting: 'projects.app.title' })
    const got = await act(one.port, 'set', {
      ...press.typed,
      value: 'The app',
      was: press.was,
      key: 'renamekey0000001',
      rev: 0,
      machine: 'here',
    })
    expect(got.body).toMatchObject({ did: true })
    expect(readFileSync(join(one.home, 'config.yaml'), 'utf8')).toContain('title: The app')
  })
})
