import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ConfigSchema, type TadeEvent, taskDir } from '@tade/core'
import { type Take, TakeSchema } from '@tade/web'
import { Workbench } from '@tade/workbench'
import { readTaskFile, taskContextPath } from '@tade/workbench/tasks'
import { afterEach, describe, expect, it } from 'vitest'
import { parse } from 'yaml'
import { mkrepo, runGit, tmp } from '../../../../test/fixtures/mkrepo.ts'
import { type AppState, initialState } from '../../src/model.ts'
import type { Wiring } from '../../src/wire/context.ts'
import { takingFrom } from '../../src/wire/web-take.ts'

// This machine's half of work another machine of the person's hands it
// (`web-take.ts`): made queued work through the workbench's one write path,
// with a real repository, a real `origin`, and a second checkout of it standing
// in for the other machine — which pushes the branch this one fetches with its
// own credentials and begins a worktree on.

const opened: Workbench[] = []
afterEach(async () => {
  for (const client of opened.splice(0)) await client.close().catch(() => {})
})

/** A machine with one project, `tade`, checked out from a bare origin; and the other machine's clone. */
async function machines() {
  const vps = mkrepo({ remote: true })
  const home = tmp('tade-take-')
  const config = { projects: { tade: { root: vps.root } } }
  writeFileSync(join(home, 'config.yaml'), `projects:\n  tade:\n    root: ${vps.root}\n`)
  const client = await Workbench.open({ home })
  opened.push(client)
  let refreshed = 0
  let state: AppState = initialState()
  const wire = {
    get state() {
      return state
    },
    put: (next: AppState) => {
      state = next
    },
    draw: () => {},
    now: () => Date.now(),
    live: {
      refresh: async () => {
        refreshed++
      },
      // The machine that hands work over is linked, so it has been heard.
      readFleet: async () => ({
        self: 'vps',
        machines: [{ name: 'mac', heardAt: Date.now(), lines: [] }],
      }),
    },
    opts: { home, config: ConfigSchema.parse(config), client },
  } as unknown as Wiring
  const mac = join(tmp('tade-mac-'), 'tade')
  runGit(join(mac, '..'), 'clone', '-q', vps.remote ?? '', mac)
  return { vps, home, client, wire, mac, refreshed: () => refreshed }
}

/** The other machine's agent, committing on its branch and pushing it. */
function pushed(mac: string, branch: string): string {
  runGit(mac, 'checkout', '-q', '-b', branch)
  writeFileSync(join(mac, 'fix.txt'), 'half of the fix\n')
  runGit(mac, 'add', 'fix.txt')
  runGit(
    mac,
    '-c',
    'user.name=Mac',
    '-c',
    'user.email=mac@example.invalid',
    'commit',
    '-q',
    '-m',
    'half of the fix',
  )
  runGit(mac, 'push', '-q', 'origin', branch)
  return runGit(mac, 'rev-parse', 'HEAD').trim()
}

const TAKE = {
  from: 'mac',
  was: 'tade/fix-it',
  project: 'tade',
  name: 'fix-it',
  intent: 'fix the flaky test, and say why it was flaky',
  prompt: 'Fix the flaky test.',
  context: '## What we know\n\nIt fails under load.\n',
}

function take(over: Partial<Take> & Record<string, unknown> = {}): Take {
  return TakeSchema.parse({ ...TAKE, ...over })
}

async function lines(client: Workbench, type: string): Promise<TadeEvent[]> {
  return (await client.log.read({})).filter((one) => one.type === type)
}

describe('work handed to this machine, as its window makes it', () => {
  it('keeps everything the task says about itself: its document, its effort, its files', async () => {
    const one = await machines()
    const answer = await takingFrom(one.wire)(
      take({
        produces: 'PI-DURABLE.md',
        effort: 'pi-durable',
        touches: ['packages/harnesses/pi/**'],
        title: 'Could pi be simpler',
        done: 'idle',
        links: [{ title: 'the issue', url: 'https://github.com/acme/app/issues/7' }],
        files: [
          { name: 'shot.png', data: Buffer.from('a picture').toString('base64') },
          { name: '../../config.yaml', data: Buffer.from('not here').toString('base64') },
        ],
      }),
      'ab12cd34ab12cd34',
    )
    expect(answer).toMatchObject({ took: true, task: 'tade/fix-it' })
    const file = await readTaskFile(one.home, 'tade/fix-it')
    expect(file).toMatchObject({
      produces: 'PI-DURABLE.md',
      effort: 'pi-durable',
      title: 'Could pi be simpler',
      done: 'idle',
      links: [{ title: 'the issue', url: 'https://github.com/acme/app/issues/7' }],
      start: { touches: ['packages/harnesses/pi/**'] },
    })
    const made = await lines(one.client, 'task_created')
    expect(made[0]?.detail).toMatchObject({ produces: 'PI-DURABLE.md' })
    // Its files are in its own folder here, under their own names and nowhere else.
    const attached = join(taskDir(one.home, 'tade/fix-it'), 'attachments')
    expect(readFileSync(join(attached, 'shot.png'), 'utf8')).toBe('a picture')
    expect(readFileSync(join(attached, 'config.yaml'), 'utf8')).toBe('not here')
    expect(readFileSync(join(one.home, 'config.yaml'), 'utf8')).toContain('projects:')
    expect(readFileSync(taskContextPath(one.home, 'tade/fix-it'), 'utf8')).toContain(
      `Attachments are in ${attached}/: shot.png, config.yaml.`,
    )
  })

  it('says it does not start where the queue here is paused, and starts it where the person asked for that', async () => {
    const one = await machines()
    await one.client.changeQueued({ change: 'pause', project: 'tade', by: 'you' })
    const waits = await takingFrom(one.wire)(take(), 'ab12cd34ab12cd34')
    expect(waits).toMatchObject({ took: true, waits: 'paused' })
    if (waits.took) {
      expect(waits.said).toContain("tade's queue is paused here")
      expect(waits.said).not.toContain('as soon as there is room')
    }
    const starts = await takingFrom(one.wire)(
      take({ name: 'fix-that', was: 'tade/fix-that', start: true }),
      'ab12cd34ab12cd34',
    )
    expect(starts).toMatchObject({ took: true, waits: null })
    if (starts.took) expect(starts.said).toContain('past its paused queue, as they asked')
    const changed = await lines(one.client, 'queue_changed')
    expect(changed.at(-1)).toMatchObject({
      task: 'tade/fix-that',
      detail: { change: 'start', by: 'you', past: true },
    })
  })

  it('says what it waits for, rather than that it starts as soon as there is room', async () => {
    const one = await machines()
    const first = await takingFrom(one.wire)(take(), 'ab12cd34ab12cd34')
    expect(first.took && first.said).toContain('as soon as there is room')
    const after = [{ task: 'tade/fix-it', why: 'it builds on it' }]
    const next = await takingFrom(one.wire)(
      take({ name: 'fix-more', was: 'tade/fix-more', after }),
      'ab12cd34ab12cd34',
    )
    expect(next.took && next.said).toBe(
      'tade/fix-more is queued and starts here after tade/fix-it.',
    )
    // Asked to start: never ahead of what it waits on, paused or not, and both are said.
    await one.client.changeQueued({ change: 'pause', project: 'tade', by: 'you' })
    const third = await takingFrom(one.wire)(
      take({
        name: 'fix-most',
        was: 'tade/fix-most',
        start: true,
        after: [...after, { task: 'mac:app/refunds', why: '' }],
      }),
      'ab12cd34ab12cd34',
    )
    expect(third).toMatchObject({ took: true, waits: 'paused' })
    if (third.took) {
      expect(third.said).toContain("tade's queue is paused here")
      expect(third.said).toContain('after tade/fix-it and app/refunds on mac')
    }
  })

  it('says it waits for room where as many agents run here as may', async () => {
    const one = await machines()
    const full = {
      ...one.wire,
      opts: {
        ...one.wire.opts,
        config: ConfigSchema.parse({
          projects: { tade: { root: one.vps.root, max_parallel: 1 } },
        }),
        client: new Proxy(one.client, {
          get: (client, name) => {
            if (name === 'runs') return () => [{ task: 'tade/busy' }]
            const found = Reflect.get(client, name, client)
            return typeof found === 'function' ? found.bind(client) : found
          },
        }),
      },
      live: one.wire.live,
      state: one.wire.state,
      now: () => Date.now(),
    } as unknown as Wiring
    const answer = await takingFrom(full)(take(), 'ab12cd34ab12cd34')
    expect(answer).toMatchObject({ took: true, waits: 'full' })
    if (answer.took) expect(answer.said).toContain('1 of 1 agents')
  })

  it('makes queued work in the project, the person’s, with its words and context kept', async () => {
    const one = await machines()
    const answer = await takingFrom(one.wire)(take(), 'ab12cd34ab12cd34')
    expect(answer).toMatchObject({ took: true, task: 'tade/fix-it', pushes: null })
    const file = await readTaskFile(one.home, 'tade/fix-it')
    expect(file?.intent_spoken).toBe(TAKE.intent)
    expect(file?.by).toBe('you')
    expect(file?.start).toMatchObject({ after: [], prompt: TAKE.prompt })
    expect(file?.start?.from).toBeUndefined()
    expect(readFileSync(taskContextPath(one.home, 'tade/fix-it'), 'utf8')).toBe(TAKE.context)
    const taken = await lines(one.client, 'task_taken')
    expect(taken.map((line) => [line.task, line.detail])).toEqual([
      ['tade/fix-it', { from: 'mac', was: 'tade/fix-it', device: 'ab12cd34ab12cd34' }],
    ])
    // Started by the queue's own rule on the next look, which this asked for.
    expect(one.refreshed()).toBe(1)
  })

  it('keeps what it waits on, as this machine reads it, and why it was placed here', async () => {
    const one = await machines()
    const placed = 'placed on vps from mac: it waits for later and nothing ties it to mac'
    const answer = await takingFrom(one.wire)(
      take({ after: [{ task: 'mac:tade/schema', why: 'it needs the new table' }], placed }),
      'ab12cd34ab12cd34',
    )
    expect(answer).toMatchObject({ took: true, task: 'tade/fix-it' })
    const file = await readTaskFile(one.home, 'tade/fix-it')
    // Released here only by mac's own task_done, in the copy of mac's journal kept here.
    expect(file?.start?.after).toEqual([{ task: 'mac:tade/schema', why: 'it needs the new table' }])
    const [taken] = await lines(one.client, 'task_taken')
    expect(taken?.detail).toMatchObject({ placed, after: ['mac:tade/schema'] })
  })

  it('answers one asked after while it is still being made with how that came out, and makes one', async () => {
    const one = await machines()
    let go = (): void => {}
    const held = new Promise<void>((done) => {
      go = done
    })
    const create = one.client.createTask.bind(one.client)
    let making = 0
    one.client.createTask = async (req) => {
      making++
      await held
      return create(req)
    }
    const taking = takingFrom(one.wire)
    const id = 'ab12cd34-0000-4000-8000-000000000000'
    const first = taking(take({ handOver: id }), 'ab12cd34ab12cd34')
    // Asked whether it is there, and sent again, before the first has been made.
    const asked = taking(take({ handOver: id, check: true }), 'ab12cd34ab12cd34')
    const again = taking(take({ handOver: id }), 'ab12cd34ab12cd34')
    let early = false
    void asked.then(() => {
      early = true
    })
    for (let i = 0; i < 200 && making === 0; i++) await new Promise((done) => setTimeout(done, 5))
    expect(making).toBe(1)
    expect(early).toBe(false)
    go()
    expect(await first).toMatchObject({ took: true, task: 'tade/fix-it' })
    for (const answer of [await asked, await again]) {
      expect(answer).toMatchObject({ took: true, task: 'tade/fix-it', already: true })
    }
    expect(making).toBe(1)
    expect(await lines(one.client, 'task_taken')).toHaveLength(1)
  })

  it('refuses a wait on a machine it has heard nothing of, and makes nothing', async () => {
    const one = await machines()
    for (const check of [true, false]) {
      const answer = await takingFrom(one.wire)(
        take({ check, after: [{ task: 'laptop:tade/schema', why: 'asked' }] }),
        'ab12cd34ab12cd34',
      )
      expect(answer.took).toBe(false)
      expect(answer.took ? '' : answer.said).toContain('laptop:tade/schema')
      expect(answer.took ? '' : answer.said).toContain('it could wait here for ever')
    }
    expect(await readTaskFile(one.home, 'tade/fix-it')).toBeNull()
    expect(await lines(one.client, 'task_taken')).toEqual([])
  })

  it('fetches a pushed branch with its own credentials and begins a worktree on it', async () => {
    const one = await machines()
    const head = pushed(one.mac, 'tade/fix-it')
    const answer = await takingFrom(one.wire)(
      take({ begins: { branch: 'tade/fix-it', head } }),
      'ab12cd34ab12cd34',
    )
    expect(answer).toMatchObject({ took: true, task: 'tade/fix-it', pushes: true })
    if (!answer.took) return
    expect(answer.said).toContain(head.slice(0, 12))
    const file = await readTaskFile(one.home, 'tade/fix-it')
    expect(file?.start?.from).toBe(head)
    // A worktree of its own, whatever the project says: in a shared checkout
    // `start.from` would mean nothing.
    const [created] = await lines(one.client, 'task_created')
    expect(created?.detail).toMatchObject({ workspace: 'worktree', branch: 'tade/fix-it' })
    // Fetched into git's own place for it, and nothing in the checkout moved.
    expect(one.vps.git('rev-parse', 'refs/remotes/origin/tade/fix-it').trim()).toBe(head)
    expect(one.vps.git('status', '--porcelain').trim()).toBe('')
    expect(existsSync(join(one.vps.root, 'fix.txt'))).toBe(false)
    const [taken] = await lines(one.client, 'task_taken')
    expect(taken?.detail).toMatchObject({ branch: 'tade/fix-it', head })
  })

  it('takes nothing that begins on a commit origin does not have', async () => {
    const one = await machines()
    pushed(one.mac, 'tade/fix-it')
    const answer = await takingFrom(one.wire)(
      take({ begins: { branch: 'tade/fix-it', head: 'c'.repeat(40) } }),
      'ab12cd34ab12cd34',
    )
    expect(answer).toMatchObject({ took: false })
    if (answer.took) return
    expect(answer.said).toContain('never reached origin')
    expect(await readTaskFile(one.home, 'tade/fix-it')).toBeNull()
    expect(await lines(one.client, 'task_taken')).toEqual([])
  })

  it('says what its own credentials could not fetch, and makes nothing', async () => {
    const one = await machines()
    one.vps.git('remote', 'set-url', 'origin', join(one.home, 'nowhere.git'))
    const answer = await takingFrom(one.wire)(
      take({ begins: { branch: 'tade/fix-it', head: 'c'.repeat(40) } }),
      'ab12cd34ab12cd34',
    )
    expect(answer).toMatchObject({ took: false })
    if (answer.took) return
    expect(answer.said).toContain('with its own credentials')
    expect(await readTaskFile(one.home, 'tade/fix-it')).toBeNull()
  })

  it('renames a take whose name was made here while the two could not see each other, and says so', async () => {
    const one = await machines()
    await one.client.createTask({ project: 'tade', slug: 'fix-it', intent: 'an older one' })
    const used = await takingFrom(one.wire)(take(), 'ab12cd34ab12cd34')
    expect(used).toMatchObject({ took: true, task: 'tade/fix-it-2' })
    if (used.took) {
      expect(used.said).toContain('tade/fix-it was used before')
      expect(used.said).toContain('so it is tade/fix-it-2 here')
    }
    const taken = await lines(one.client, 'task_taken')
    expect(taken.map((line) => [line.task, line.detail.asked])).toEqual([
      ['tade/fix-it-2', 'tade/fix-it'],
    ])
    // The same work arriving again is refused, not renamed twice.
    const again = await takingFrom(one.wire)(take({ name: 'fix-it-2' }), 'ab12cd34ab12cd34')
    expect(again).toMatchObject({ took: false })
  })

  it('renames a take whose name another of the person’s machines made, out of the copy of its journal', async () => {
    const one = await machines()
    const id = '33333333-3333-4333-8333-333333333333'
    const dir = join(one.home, 'machines', id)
    mkdirSync(dir, { recursive: true })
    writeFileSync(
      join(dir, 'feed.json'),
      JSON.stringify({
        machine: id,
        name: 'laptop',
        epoch: { id: '0123456789abcdef', at: '2026-11-22T10:00:00.000Z' },
        forks: [],
      }),
    )
    writeFileSync(
      join(dir, 'events.jsonl'),
      `${JSON.stringify({ seq: 1, ts: '2026-11-22T10:00:00.000Z', type: 'task_created', urgency: 'notable', task: 'tade/fix-it', lane: null, run: null, detail: {} })}\n`,
    )
    const used = await takingFrom(one.wire)(take(), 'ab12cd34ab12cd34')
    expect(used).toMatchObject({ took: true, task: 'tade/fix-it-2' })
    if (used.took) expect(used.said).toContain('was used on laptop already')
    // And a task made here by hand under that name is refused at once.
    await expect(
      one.client.createTask({ project: 'tade', slug: 'fix-it', intent: 'again' }),
    ).rejects.toThrow('used on laptop already')
    // The machine a take comes from: its own name is the same task travelling.
    const fromLaptop = await takingFrom(one.wire)(
      take({ name: 'fix-it', from: 'laptop', was: 'tade/fix-it' }),
      'd',
    )
    expect(fromLaptop).toMatchObject({ took: true, task: 'tade/fix-it' })
  })

  it('refuses a project it does not have', async () => {
    const one = await machines()
    const none = await takingFrom(one.wire)(take({ project: 'shop' }), 'ab12cd34ab12cd34')
    expect(none).toEqual({ took: false, said: 'There is no project called shop here.' })
    expect(await lines(one.client, 'task_taken')).toEqual([])
  })

  it('answers a hand-over asked again with the same id as taken already, and any other as the name used', async () => {
    const one = await machines()
    const id = '6f1c2a7e-0b3d-4e59-9a61-2c8d7f4b1e03'
    expect(await takingFrom(one.wire)(take({ handOver: id }), 'd')).toMatchObject({ took: true })
    // The machine handing it closed before it heard that, and asks again.
    const again = await takingFrom(one.wire)(take({ handOver: id }), 'd')
    expect(again).toEqual({
      took: true,
      task: 'tade/fix-it',
      said: 'tade/fix-it was taken here already.',
      pushes: null,
      already: true,
    })
    const other = await takingFrom(one.wire)(take({ handOver: `${id.slice(0, -1)}4` }), 'd')
    expect(other).toMatchObject({ took: false })
    if (!other.took) expect(other.said).toContain('never used twice')
    expect(await takingFrom(one.wire)(take(), 'd')).toMatchObject({ took: false })
    // Made once, with the id it was made for written beside it.
    const taken = await lines(one.client, 'task_taken')
    expect(taken.map((line) => line.detail.handOver)).toEqual([id])
  })

  it('answers a check without making, fetching or writing anything', async () => {
    const one = await machines()
    const before = (await one.client.log.read({})).length
    const answer = await takingFrom(one.wire)(
      take({ check: true, begins: { branch: 'tade/fix-it', head: 'c'.repeat(40) } }),
      'ab12cd34ab12cd34',
    )
    expect(answer).toEqual({
      took: true,
      task: 'tade/fix-it',
      said: 'tade/fix-it can be taken here.',
      pushes: null,
      waits: null,
    })
    expect(await readTaskFile(one.home, 'tade/fix-it')).toBeNull()
    expect((await one.client.log.read({})).length).toBe(before)
    expect(() => one.vps.git('rev-parse', '--verify', 'refs/remotes/origin/tade/fix-it')).toThrow()
    expect(one.refreshed()).toBe(0)
  })

  it('answers a check with whether it would wait here, as making it would', async () => {
    const one = await machines()
    await one.client.changeQueued({ change: 'pause', project: 'tade', by: 'you' })
    const check = (over: Partial<Take> = {}) =>
      takingFrom(one.wire)(take({ check: true, ...over }), 'ab12cd34ab12cd34')
    expect(await check()).toMatchObject({ took: true, waits: 'paused' })
    expect(await check({ start: true })).toMatchObject({ took: true, waits: null })
    expect(await readTaskFile(one.home, 'tade/fix-it')).toBeNull()
  })

  it('keeps the task file a task file another Tade reads', async () => {
    const one = await machines()
    await takingFrom(one.wire)(take({ done: 'idle', at: '2026-10-18T06:00:00.000Z' }), 'd')
    const raw = parse(
      readFileSync(join(one.home, 'projects', 'tade', 'tasks', 'fix-it', 'task.yaml'), 'utf8'),
    )
    expect(raw.done).toBe('idle')
    expect(raw.start.at).toBe('2026-10-18T06:00:00.000Z')
  })
})
