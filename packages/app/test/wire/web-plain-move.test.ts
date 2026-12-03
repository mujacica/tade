import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { machineLabel, movesUnsure, taskDir } from '@tade/core'
import type { RemoteLink } from '@tade/remotes-core'
import {
  type Asked,
  type From,
  Moved,
  type Outcome,
  type PlainPage,
  type PlainPress,
  Unsure,
  verbFor,
} from '@tade/web'
import { readTaskFile, setParked } from '@tade/workbench/tasks'
import { afterEach, describe, expect, it } from 'vitest'
import { runGit } from '../../../../test/fixtures/mkrepo.ts'
import type { Wiring } from '../../src/wire/context.ts'
import { sentMark } from '../../src/wire/hand-over.ts'
import { Moves, type MovesDeps } from '../../src/wire/moves.ts'
import type { Remotes } from '../../src/wire/remotes.ts'
import { plainWired } from '../../src/wire/web-plain.ts'
import { moveAt } from '../../src/wire/web-plain-move.ts'
import { until, windowUnderTest } from './harness.ts'
import { twoHomes } from './two-homes.ts'

// Work moved to another machine from a page, over two real Tades and the
// scripted link: all of it shown, the press that moves it, and each reason it
// stays. What is there is read off the other machine's own task files.

const DEVICE = '00112233445566aa'
const FROM: From = { how: 'remote', device: DEVICE }
const WORDS = 'Make the landing page, the way we said.'

interface Reached {
  heart: { wire: Wiring; remotes: Remotes }
}

describe('work moved to another machine from a page', () => {
  const mac = windowUnderTest()
  const vps = windowUnderTest()
  const closing: (() => Promise<unknown>)[] = []
  afterEach(async () => {
    for (const close of closing.splice(0).reverse()) await close()
  })

  /** The window's queue, as its last look saw it. */
  let seen: () => readonly { task: string }[] = () => []

  async function linked() {
    const pair = await twoHomes(mac, vps, closing, { heard: false })
    // Neither queue starts anything for real.
    await vps.client.changeQueued({ change: 'pause', project: 'app', by: 'you' })
    await mac.client.changeQueued({ change: 'pause', project: 'app', by: 'you' })
    const { wire, remotes } = (pair.mac as unknown as Reached).heart
    seen = () => wire.live?.queued ?? []
    const moves = () => remotes.moved()
    await until('which project there is this one', () => {
      return (moves()?.thereFor('app') ?? []).some((one) => one.live)
    })
    const keys: string[] = []
    const { plain, acting } = plainWired(wire, {
      settings: { reachable: () => [], write: async () => '' },
      known: () => keys,
      factory: () => ({ intake: [], sources: [], runs: [] }),
      face: () => ({ moves }),
      agent: () => Promise.reject(new Error('not here')),
      openAt: () => Promise.reject(new Error('not here')),
      projectRev: () => null,
      closes: () => false,
    })
    const page = (task = 'app/landing', to = 'vps'): Promise<PlainPage> =>
      plain.read('move', { at: `to/${to}/${task}`, find: '', from: 0 })
    const pressOn = async (task = 'app/landing'): Promise<PlainPress> => {
      const press = (await page(task)).parts[0]?.presses[0]
      if (press === undefined) throw new Error(`no press on ${task}`)
      return press
    }
    /** As a device sends it: its body read by the verb, and run. */
    const send = (press: PlainPress, over: Record<string, unknown> = {}): Promise<Outcome> => {
      const body = {
        ...press.typed,
        project: press.about,
        was: press.was,
        key: 'abcdefgh12345678',
        rev: 0,
        ...over,
      }
      const read = verbFor('move')?.read(body)
      if (read?.ok !== true) throw new Error('the body did not read')
      return (read.asked as Asked).run(acting as never, FROM)
    }
    const link = remotes.reachFor('vps')?.link as RemoteLink
    return { pair, wire, remotes, plain, page, pressOn, send, link, keys }
  }

  const queued = async (
    slug = 'landing',
    over: { after?: { task: string; why: string }[]; prompt?: string } = {},
  ) => {
    await mac.client.createTask({
      project: 'app',
      slug,
      intent: WORDS,
      context: 'It should load in under a second.',
      links: [{ title: 'the issue', url: 'https://github.com/acme/app/issues/7' }],
      by: 'you',
      start: { after: over.after ?? [], prompt: over.prompt ?? 'Build it.', touches: [] },
    })
    await until(`${slug} in the queue`, () => seen().some((one) => one.task === `app/${slug}`))
  }
  const said = (page: PlainPage): string => page.parts[0]?.said ?? ''
  const words = (page: PlainPage): string =>
    (page.parts[0]?.blocks ?? []).map((one) => `${one.name}: ${one.words}`).join('\n')
  const taken = (pair: Awaited<ReturnType<typeof linked>>['pair']) =>
    pair.events('vps', 'task_taken')

  it('lists what could go, and shows all of one move before its one press', async () => {
    const { plain, page } = await linked()
    await queued()
    const attached = join(taskDir(mac.home, 'app/landing'), 'attachments')
    mkdirSync(attached, { recursive: true })
    writeFileSync(join(attached, 'shot.png'), 'a picture')
    const list = await plain.read('move', { at: '', find: '', from: 0 })
    expect(list.parts[1]?.rows[0]?.presses).toMatchObject([
      { words: 'Move to vps', to: { page: 'move', at: 'to/vps/app/landing' } },
    ])
    const shown = words(await page())
    for (const one of [
      'Task: app/landing',
      WORDS,
      'is told: Build it.',
      'It should load in under a second.',
      'https://github.com/acme/app/issues/7',
      'shot.png, 9 bytes',
      'Goes to: vps, as app/landing',
      'The queue on vps is paused, so it waits there.',
    ]) {
      expect(shown, one).toContain(one)
    }
    const press = (await page()).parts[0]?.presses[0]
    expect(press).toMatchObject({ verb: 'move', about: 'app', proof: 'always', off: '' })
    // Looking changed nothing on either machine.
    expect(await readTaskFile(vps.home, 'app/landing')).toBeNull()
    expect((await readTaskFile(mac.home, 'app/landing'))?.parked).toBe(false)
  }, 90_000)

  it('moves it once, as the device that pressed, with every word that was shown', async () => {
    const { pair, pressOn, send } = await linked()
    await queued()
    const press = await pressOn()
    const done = await send(press)
    expect(done).toMatchObject({ did: true })
    const there = await readTaskFile(vps.home, 'app/landing')
    expect(there).toMatchObject({ intent_spoken: WORDS, start: { prompt: 'Build it.' } })
    expect(await readTaskFile(mac.home, 'app/landing')).toBeNull()
    const [moved] = await pair.events('mac', 'task_moved')
    expect(moved?.detail).toMatchObject({ to: 'vps', as: 'app/landing', by: `device ${DEVICE}` })
    // Never past the paused queue there: a device did not ask for that.
    expect(await pair.events('vps', 'queue_changed')).toHaveLength(1)
    await expect(send(press, { key: 'zzzzzzzz12345678' })).rejects.toThrow('no task called')
    expect(await taken(pair)).toHaveLength(1)
  }, 90_000)

  it('moves it once where two presses arrive at the same moment', async () => {
    const { pair, pressOn, send } = await linked()
    await queued()
    const press = await pressOn()
    const both = await Promise.allSettled([send(press), send(press, { key: 'zzzzzzzz12345678' })])
    const went = both.filter((one) => one.status === 'fulfilled' && one.value.did)
    expect(went).toHaveLength(1)
    expect(await taken(pair)).toHaveLength(1)
    expect(await pair.events('mac', 'task_moved')).toHaveLength(1)
    expect(await readTaskFile(mac.home, 'app/landing')).toBeNull()
  }, 90_000)

  it('says where it went even where that cannot be written down here', async () => {
    const { pair, pressOn, send, wire } = await linked()
    await queued()
    const press = await pressOn()
    const log = wire.opts.client.log
    const append = log.append.bind(log)
    log.append = async (event) => {
      if (event.type === 'task_moved') throw new Error('the disk is full')
      return append(event)
    }
    const got = await send(press)
    log.append = append
    expect(got.said).toContain('app/landing went to vps')
    expect(got.said).toContain('the disk is full')
    expect(await taken(pair)).toHaveLength(1)
    // Kept aside here, so this queue cannot start it as well.
    expect((await readTaskFile(mac.home, 'app/landing'))?.parked).toBe(true)
  }, 90_000)

  it('is refused where anything shown has changed since, and sends nothing', async () => {
    const { pair, pressOn, send } = await linked()
    await queued()
    const press = await pressOn()
    await mac.client.changeQueued({
      task: 'app/landing',
      change: 'retell',
      prompt: 'Build something else.',
      by: 'you',
    })
    await expect(send(press)).rejects.toBeInstanceOf(Moved)
    // What that machine would do with it is part of what was shown.
    const again = await pressOn()
    await vps.client.changeQueued({ change: 'resume', project: 'app', by: 'you' })
    await expect(send(again)).rejects.toBeInstanceOf(Moved)
    expect(await taken(pair)).toEqual([])
    expect((await readTaskFile(mac.home, 'app/landing'))?.parked).toBe(false)
  }, 90_000)

  it('compares once more inside the move, against what is really sent', async () => {
    const { pair, pressOn, send, remotes } = await linked()
    await queued()
    const press = await pressOn()
    const moves = remotes.moved()
    const planned = moves?.planned.bind(moves)
    // Changed after the press was checked, before anything is set aside.
    if (moves && planned) {
      moves.planned = async (...args) => {
        const plan = await planned(...args)
        await mac.client.changeQueued({
          task: 'app/landing',
          change: 'retell',
          prompt: 'Build something else.',
          by: 'you',
        })
        return plan
      }
    }
    await expect(send(press)).rejects.toBeInstanceOf(Moved)
    expect(await taken(pair)).toEqual([])
    expect((await readTaskFile(mac.home, 'app/landing'))?.parked).toBe(false)
  }, 90_000)

  it('keeps here what is parked, waits, is waited for, or came from outside', async () => {
    const { page, send, pair } = await linked()
    await queued('parked')
    await queued('first')
    await queued('second', { after: [{ task: 'app/first', why: 'asked' }] })
    await queued('outside')
    await mac.client.parkTask('app/parked', true, { by: 'you', was: false })
    const item = { item: 'linear:1', source: 'linear', external_id: '1' }
    await mac.client.log.append({ type: 'intake_received', detail: item })
    await mac.client.log.append({
      type: 'intake_accepted',
      task: 'app/outside',
      detail: { ...item, mode: 'start', tasks: ['app/outside'] },
    })
    await mac.beats(1)
    for (const [task, why] of [
      ['app/parked', 'It is parked.'],
      ['app/second', 'It waits for app/first'],
      ['app/first', 'Other work here waits for it'],
      ['app/outside', 'asked for from outside this machine'],
    ] as const) {
      const shown = await page(task)
      expect(said(shown), task).toContain(why)
      // Nothing to press, and no body makes one.
      expect(shown.parts[0]?.presses, task).toEqual([])
      const press = { about: 'app', was: 'w1', typed: { task, to: 'vps' } } as never
      await expect(send(press), task).rejects.toThrow(why)
    }
    expect(await taken(pair)).toEqual([])
    expect(await pair.events('mac', 'task_moved')).toEqual([])
  }, 90_000)

  it('keeps here what work on the other machine waits for', async () => {
    const { page, pair } = await linked()
    await queued()
    await pair.hand()
    await vps.client.createTask({
      project: 'app',
      slug: 'after',
      intent: 'after it',
      start: {
        after: [{ task: `${machineLabel()}:app/landing`, why: 'asked' }],
        prompt: 'after it',
        touches: [],
      },
    })
    await pair.hand()
    await until('its wait is known here', async () => {
      return said(await page()).includes('app/after on vps waits for it')
    })
  }, 90_000)

  it('is refused whole where one word cannot be shown', async () => {
    const { page, send, keys } = await linked()
    const key = ['ghp', 'aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789'].join('_')
    keys.push(key)
    await queued('landing', { prompt: `Use ${key}.` })
    const shown = await page()
    expect(said(shown)).toContain('Not all of it can be shown here')
    expect(words(shown)).not.toContain(key)
    expect(shown.parts[0]?.presses[0]).toMatchObject({ was: '' })
    expect(shown.parts[0]?.presses[0]?.off).not.toBe('')
    const press = { about: 'app', was: 'w1', typed: { task: 'app/landing', to: 'vps' } } as never
    await expect(send(press)).rejects.toThrow('Not all of it')
  }, 90_000)

  it('is refused while the link is down, for a machine nobody linked, and back from the hub', async () => {
    const { pair, page, pressOn, send, remotes } = await linked()
    await queued()
    expect(said(await page('app/landing', 'elsewhere'))).toContain('No machine here is called')
    const press = await pressOn()
    const reach = remotes.reachFor.bind(remotes)
    const moves = remotes.moved() as unknown as { deps: { reach: typeof reach } }
    const was = moves.deps.reach
    moves.deps.reach = (name) => {
      const got = was(name)
      return got === null ? null : { ...got, live: false }
    }
    expect(said(await page())).toContain('vps is not linked now')
    await expect(send(press)).rejects.toThrow('vps is not linked now')
    moves.deps.reach = was
    expect(await taken(pair)).toEqual([])
    // The machine that is linked to links to nobody, so it can move nothing back.
    const there = (pair.vps as unknown as Reached).heart.remotes.moved()
    expect(there?.thereFor('app')).toEqual([])
    await expect(there?.planned('app/landing', 'mac', `device ${DEVICE}`)).rejects.toThrow(
      'none is linked',
    )
  }, 90_000)

  it('says it is not known where no answer came, and finds out before offering it again', async () => {
    const { pair, page, pressOn, send, link } = await linked()
    await queued()
    const press = await pressOn()
    const call = link.call.bind(link)
    // Taken there, and the answer lost, both times it is asked.
    link.call = async (remote, path, body) => {
      const got = await call(remote, path, body)
      if (path === '/api/take' && (body as { check?: boolean }).check !== true) {
        throw new Error('the connection was cut')
      }
      return got
    }
    await expect(send(press)).rejects.toBeInstanceOf(Unsure)
    expect(await taken(pair)).toHaveLength(1)
    // It stays set aside here, and the journal says nobody knows.
    expect((await readTaskFile(mac.home, 'app/landing'))?.parked).toBe(true)
    expect((await pair.events('mac', 'task_handing')).at(-1)?.detail).toMatchObject({
      to: 'vps',
      unsure: expect.stringMatching(/./),
    })
    // Asked by its id, the other machine says it has it.
    const shown = await page()
    expect(said(shown)).toContain('vps has it already, as app/landing')
    expect(shown.parts[0]?.presses).toEqual([])
    // And where it cannot be asked, it is not offered, and never to a third machine.
    link.call = async () => {
      throw new Error('the connection was cut')
    }
    expect(said(await page())).not.toContain('has it already')
    expect((await page()).parts[0]?.presses).toEqual([])
    expect(said(await page('app/landing', 'other'))).toContain('It was sent to vps')
  }, 90_000)

  describe('sent again from the Desk, after no answer came', () => {
    /** Sent once with the request never arriving. */
    async function lost() {
      const one = await linked()
      await queued()
      const press = await one.pressOn()
      const call = one.link.call.bind(one.link)
      one.link.call = async (remote, path, body) => {
        if (path === '/api/take' && (body as { check?: boolean }).check !== true) {
          throw new Error('the connection was cut')
        }
        return call(remote, path, body)
      }
      await expect(one.send(press)).rejects.toBeInstanceOf(Unsure)
      expect(await taken(one.pair)).toEqual([])
      expect((await readTaskFile(mac.home, 'app/landing'))?.parked).toBe(true)
      return { ...one, call }
    }

    it('is shown whole again and sent by the same id, without being picked up first', async () => {
      const { pair, page, pressOn, send, link, call } = await lost()
      const before = (await pair.events('mac', 'task_handing')).at(-1)?.detail.unsure
      link.call = call
      const shown = words(await page())
      expect(shown).toContain(WORDS)
      expect(shown).toContain('It is set aside here already')
      const press = await pressOn()
      expect(press.off ?? '').toBe('')
      const got = await send(press, { key: 'zzzzzzzz12345678' })
      expect(got).toMatchObject({ did: true })
      expect(await taken(pair)).toHaveLength(1)
      const [there] = await pair.events('vps', 'task_taken')
      expect(there?.detail.handOver).toBe(before)
      expect(await readTaskFile(mac.home, 'app/landing')).toBeNull()
    }, 90_000)

    it('is moved once where the first had arrived after all, between the page and the press', async () => {
      const { pair, pressOn, send, link, call } = await lost()
      let late: unknown = null
      link.call = async (remote, path, body) => {
        if (path === '/api/take') late = body
        return call(remote, path, body)
      }
      const press = await pressOn()
      // The same request, landing late.
      const id = (await pair.events('mac', 'task_handing')).at(-1)?.detail.unsure
      const remote = (pair.mac as unknown as Reached).heart.remotes.reachFor('vps')?.remote
      if (remote === undefined) throw new Error('no link')
      await call(remote, '/api/take', { ...(late as object), check: false, handOver: id })
      expect(await taken(pair)).toHaveLength(1)
      await expect(send(press)).rejects.toThrow('vps has it already')
      expect(await taken(pair)).toHaveLength(1)
    }, 90_000)

    it('stays where somebody parked it since, or where it cannot be asked', async () => {
      const { pair, page, link, call } = await lost()
      link.call = async () => {
        throw new Error('the connection was cut')
      }
      expect((await page()).parts[0]?.presses).toEqual([])
      link.call = call
      await mac.client.parkTask('app/landing', true, { by: 'you' })
      const shown = await page()
      expect(said(shown)).toContain('It is parked')
      expect(shown.parts[0]?.presses).toEqual([])
      expect(await taken(pair)).toEqual([])
    }, 90_000)
  })

  describe('sent again from the window, after no answer came', () => {
    /** Sent once with the answer lost: having arrived there, or never having left. */
    async function lost(arrives: boolean) {
      const one = await linked()
      await queued()
      const call = one.link.call.bind(one.link)
      one.link.call = async (remote, path, body) => {
        if (path !== '/api/take') return call(remote, path, body)
        if (arrives) await call(remote, path, body)
        throw new Error('the connection was cut')
      }
      const moves = one.remotes.moved()
      if (moves === null) throw new Error('nothing moves')
      const go = (to = 'vps') => moves.startThere('app/landing', to, 'you')
      await expect(go()).rejects.toThrow('the connection was cut')
      expect((await readTaskFile(mac.home, 'app/landing'))?.parked).toBe(true)
      return { ...one, call, moves, go }
    }
    const startsAgain = (moves: { facts(): { startsAgain?: unknown } }) => moves.facts().startsAgain

    it('finishes the move where that machine has it, and makes no second one', async () => {
      const { pair, link, call, moves, go } = await lost(true)
      expect(startsAgain(moves)).toEqual({ 'app/landing': 'vps' })
      // Still no answer: nothing is known, so nothing changes.
      await expect(go()).rejects.toThrow('the connection was cut')
      expect((await readTaskFile(mac.home, 'app/landing'))?.parked).toBe(true)
      link.call = call
      expect(await go()).toContain('app/landing had gone to vps already, as app/landing')
      expect(await taken(pair)).toHaveLength(1)
      expect(await readTaskFile(mac.home, 'app/landing')).toBeNull()
      expect((await pair.events('mac', 'task_moved')).map((one) => one.detail)).toEqual([
        { to: 'vps', as: 'app/landing', how: 'queued', by: 'you' },
      ])
      expect(startsAgain(moves)).toEqual({})
    }, 90_000)

    it('is offered again by the next window, out of the journal', async () => {
      const { wire, moves, link, call, pair } = await lost(true)
      const next = new Moves(wire, (moves as unknown as { deps: MovesDeps }).deps)
      expect(startsAgain(next)).toEqual({})
      next.beat()
      await until('it was read', () => Object.keys(startsAgain(next) ?? {}).length > 0)
      expect(startsAgain(next)).toEqual({ 'app/landing': 'vps' })
      link.call = call
      expect(await next.startThere('app/landing', 'vps', 'you')).toContain(
        'had gone to vps already',
      )
      expect(await taken(pair)).toHaveLength(1)
    }, 90_000)

    it('sends it again where it never arrived, though it is set aside here', async () => {
      const { pair, link, call, go } = await lost(false)
      expect(await taken(pair)).toEqual([])
      link.call = call
      expect(await go()).toContain('app/landing went to vps as app/landing')
      expect(await taken(pair)).toHaveLength(1)
      expect(await readTaskFile(mac.home, 'app/landing')).toBeNull()
    }, 90_000)

    it('keeps it set aside where that machine then says no, and it is known again', async () => {
      const { pair, link, call, moves, go } = await lost(false)
      link.call = async (remote, path, body) =>
        path === '/api/take' && (body as { check?: boolean }).check !== true
          ? { status: 200, body: { took: false, said: 'its disk is full' } }
          : call(remote, path, body)
      await expect(go()).rejects.toThrow('its disk is full. It is still parked here')
      expect((await readTaskFile(mac.home, 'app/landing'))?.parked).toBe(true)
      expect(movesUnsure(await pair.events('mac', 'task_handing')).size).toBe(0)
      expect(startsAgain(moves)).toEqual({})
      // Parked is a person's to lift now, as any other parked work is.
      link.call = call
      await expect(go()).rejects.toThrow('is parked here')
      expect(await taken(pair)).toEqual([])
    }, 90_000)

    it('is not sent past a park somebody made since', async () => {
      const { pair, link, call, go } = await lost(false)
      link.call = call
      await mac.client.parkTask('app/landing', false, { by: 'you', was: true })
      await mac.client.parkTask('app/landing', true, { by: 'you', was: false })
      await expect(go()).rejects.toThrow('is parked here')
      expect(await taken(pair)).toEqual([])
    }, 90_000)

    it('finishes it where it was picked up here since, and leaves one that has started', async () => {
      const { link, call, go } = await lost(true)
      link.call = call
      // In its own file, past every door that asks first (`startsHere`).
      await setParked(mac.home, 'app/landing', false)
      const runs = mac.client.runs.bind(mac.client)
      const client = mac.client as unknown as Record<string, unknown>
      // Started in the moment that machine was being asked.
      link.call = async (remote, path, body) => {
        const got = await call(remote, path, body)
        client.runs = () => [{ run: 'run-1', task: 'app/landing', harness: 'pi' }]
        return got
      }
      await expect(go()).rejects.toThrow('has started here since: stop one of them')
      expect(await readTaskFile(mac.home, 'app/landing')).not.toBeNull()
      client.runs = runs
      link.call = call
      expect(await go()).toContain('had gone to vps already')
      expect(await readTaskFile(mac.home, 'app/landing')).toBeNull()
    }, 90_000)

    it('is settled even where it came from outside, and never sent again', async () => {
      const { pair, link, call, go } = await lost(false)
      const item = { item: 'linear:1', source: 'linear', external_id: '1' }
      await mac.client.log.append({ type: 'intake_received', detail: item })
      await mac.client.log.append({
        type: 'intake_accepted',
        task: 'app/landing',
        detail: { ...item, mode: 'start', tasks: ['app/landing'] },
      })
      link.call = call
      await expect(go()).rejects.toThrow('asked for from outside this machine')
      expect(await taken(pair)).toEqual([])
    }, 90_000)

    it('goes to no other machine meanwhile, and the orchestrator’s move is the same one', async () => {
      const { pair, link, call, moves, go } = await lost(true)
      link.call = call
      const named = moves as unknown as { machineNamed(name: string): string }
      named.machineNamed = (name) => name
      await expect(go('other')).rejects.toThrow('Start on vps again asks it first')
      const asked = 'start the landing page on the vps'
      await mac.client.log.append({ type: 'said', task: null, detail: { text: asked } })
      const said = await moves.tools().move({ task: 'app/landing', machine: 'vps', asked })
      expect(said).toContain('had gone to vps already')
      expect(await taken(pair)).toHaveLength(1)
    }, 90_000)
  })

  it('puts it back as it was where the other machine says no', async () => {
    const { pressOn, send, link, pair } = await linked()
    await queued()
    const press = await pressOn()
    const call = link.call.bind(link)
    link.call = async (remote, path, body) =>
      path === '/api/take' && (body as { check?: boolean }).check !== true
        ? { status: 200, body: { took: false, said: 'its disk is full' } }
        : call(remote, path, body)
    const got = await send(press)
    expect(got).toMatchObject({ did: false })
    expect(got.said).toContain('its disk is full')
    expect((await readTaskFile(mac.home, 'app/landing'))?.parked).toBe(false)
    expect(await pair.events('mac', 'task_moved')).toEqual([])
  }, 90_000)

  it('is refused where the other Tade is too old to say whether it would start', async () => {
    const { page, link } = await linked()
    await queued()
    const call = link.call.bind(link)
    link.call = async (remote, path, body) => {
      const got = await call(remote, path, body)
      const { waits: _, ...older } = got.body as Record<string, unknown>
      return { ...got, body: older }
    }
    expect(said(await page())).toContain('older than this one')
    link.call = async (remote, path, body) =>
      path === '/api/take'
        ? { status: 400, body: { error: 'malformed' } }
        : call(remote, path, body)
    expect(said(await page())).toContain('cannot read all of this work')
  }, 90_000)

  describe('a running task', () => {
    /** An agent as far as this needs one: running, and told things. */
    async function running() {
      const told: string[] = []
      const made = await mac.client.createTask({
        project: 'app',
        slug: 'landing',
        intent: WORDS,
        workspace: 'worktree',
        context: 'It should load in under a second.',
      })
      let turn = 'idle'
      const client = mac.client as unknown as Record<string, unknown>
      client.runs = () => [{ run: 'run-1', task: 'app/landing', harness: 'pi' }]
      client.turnOf = () => turn
      client.steerAgent = async (_task: string, message: string) => {
        told.push(message)
      }
      client.stopAgent = async () => {
        client.runs = () => []
      }
      return {
        told,
        worktree: made.worktree,
        push() {
          writeFileSync(join(made.worktree, 'fix.txt'), 'fixed\n')
          runGit(made.worktree, 'add', 'fix.txt')
          runGit(made.worktree, 'commit', '-q', '-m', 'fix\n\nTade-Task: app/landing')
          runGit(made.worktree, 'push', '-q', 'origin', 'HEAD:refs/heads/tade/landing')
        },
        setTurn(to: string) {
          turn = to
        },
      }
    }

    it('shows what both agents are told, and hands it over by the window’s own rule', async () => {
      const { pair, page, pressOn, send } = await linked()
      const agent = await running()
      const shown = words(await page())
      for (const one of [
        WORDS,
        'git push origin HEAD:refs/heads/tade/landing',
        'Its conversation did not come with it',
        'It should load in under a second.',
        'the agent here is stopped',
      ]) {
        expect(shown, one).toContain(one)
      }
      const press = await pressOn()
      expect(press.words).toBe('Hand over to vps')
      expect(agent.told).toEqual([])
      const got = await send(press)
      expect(got).toMatchObject({ did: true })
      expect(got.said).toContain('Told app/landing to commit and push')
      expect(agent.told).toHaveLength(1)
      const [handing] = await pair.events('mac', 'task_handing')
      expect(handing?.detail).toMatchObject({ to: 'vps', by: `device ${DEVICE}` })
      // Being moved already: not offered, and not done twice.
      expect(said(await page())).toContain('already being moved')
      await expect(send(press, { key: 'zzzzzzzz12345678' })).rejects.toThrow('already being moved')
      agent.push()
      await until('it is there', async () => (await taken(pair)).length === 1, 40_000)
      expect((await readTaskFile(vps.home, 'app/landing'))?.intent_spoken).toBe(WORDS)
    }, 120_000)

    it('is not handed over where what would go was changed after the press', async () => {
      const { pair, pressOn, send } = await linked()
      const agent = await running()
      await send(await pressOn())
      writeFileSync(join(taskDir(mac.home, 'app/landing'), 'context.md'), 'Something else.\n')
      agent.push()
      await until(
        'it was let go',
        async () => {
          return (await pair.events('mac', 'task_handing')).some((one) =>
            String(one.detail.ended).includes('not what was shown'),
          )
        },
        40_000,
      )
      expect(await taken(pair)).toEqual([])
    }, 120_000)

    it('tells its agent nothing where the other machine does not answer', async () => {
      const { page, pressOn, send, link } = await linked()
      const agent = await running()
      const press = await pressOn()
      const call = link.call.bind(link)
      let asked = 0
      // The page's own question is answered; the window's is not.
      link.call = async (remote, path, body) => {
        if (path === '/api/take') asked += 1
        if (asked > 1) throw new Error('the connection was cut')
        return call(remote, path, body)
      }
      const got = await send(press)
      expect(got).toMatchObject({ did: false, said: 'vps did not answer, so nothing was moved.' })
      expect(agent.told).toEqual([])
      expect((await page()).parts[0]?.presses).toEqual([])
    }, 90_000)

    it('asks again by the same id where its answer was lost, and never makes it twice', async () => {
      const { pair, pressOn, send, link } = await linked()
      const agent = await running()
      await send(await pressOn())
      const call = link.call.bind(link)
      let lost = 0
      link.call = async (remote, path, body) => {
        const got = await call(remote, path, body)
        if (path === '/api/take' && lost === 0) {
          lost += 1
          throw new Error('the connection was cut')
        }
        return got
      }
      agent.push()
      await until(
        'it is known to be there',
        async () => {
          return (await pair.events('mac', 'task_moved')).length === 1
        },
        60_000,
      )
      expect(lost).toBe(1)
      expect(await taken(pair)).toHaveLength(1)
    }, 120_000)
  })
})

describe('where a move is read', () => {
  it('is a machine and a task, and nothing else', () => {
    expect(moveAt('to/vps/app/landing')).toEqual({ machine: 'vps', task: 'app/landing' })
    for (const at of [
      '',
      'app',
      'to/vps',
      'to/vps/app',
      'to//app/x',
      'to/vps/app/x/y',
      'to/../a/b/c',
    ]) {
      expect(moveAt(at), at).toBeNull()
    }
  })
})

describe('a move nobody answered', () => {
  const line = (type: string, task: string, detail: Record<string, unknown>) =>
    ({ type, task, detail, at: '2026-12-03T09:00:00.000Z' }) as never

  it('is remembered by its machine and id until a later line says more', () => {
    const asked = line('task_handing', 'app/a', { to: 'vps', ended: 'no answer', unsure: 'id-1' })
    expect(movesUnsure([asked]).get('app/a')).toMatchObject({ machine: 'vps', id: 'id-1' })
    expect(movesUnsure([asked, line('task_moved', 'app/a', { to: 'vps' })])).toEqual(new Map())
    expect(movesUnsure([asked, line('task_handing', 'app/a', { to: 'vps' })])).toEqual(new Map())
    expect(movesUnsure([line('task_handing', 'app/b', { to: 'vps', ended: 'no' })]).size).toBe(0)
  })
})

describe('what a hand-over sends, as one word', () => {
  const take = {
    name: 'landing',
    context: 'It was at `aaaaaaaaaaaa` and was stopped here.',
    handOver: 'id-1',
    begins: { branch: 'tade/landing', head: 'a'.repeat(40) },
  } as never as Parameters<typeof sentMark>[0]

  it('moves with every word and file, and not with the commit its agent pushes', () => {
    const pushed = {
      ...take,
      handOver: 'id-2',
      context: 'It was at `bbbbbbbbbbbb` and was stopped here.',
      begins: { branch: 'tade/landing', head: 'b'.repeat(40) },
    }
    expect(sentMark(pushed)).toBe(sentMark(take))
    for (const over of [
      { name: 'other' },
      { context: 'Something else.' },
      { begins: { branch: 'tade/other', head: 'a'.repeat(40) } },
      { prompt: 'and more' },
    ]) {
      expect(sentMark({ ...take, ...over } as typeof take)).not.toBe(sentMark(take))
    }
  })
})
