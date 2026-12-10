import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { ConfigSchema, machineLabel, taskDir } from '@tade/core'
import { type FarEnd, startFarEnd } from '@tade/remotes-core/far'
import { makeScriptedLink, type ScriptedRemote } from '@tade/remotes-scripted'
import type { Workbench } from '@tade/workbench'
import { readTaskFile, taskContextPath } from '@tade/workbench/tasks'
import { afterEach, describe, expect, it } from 'vitest'
import { runGit, tmp } from '../../../../test/fixtures/mkrepo.ts'
import type { App } from '../../src/app.ts'
import { type FakeTerminal, type Repo, screenOf, until, windowUnderTest } from './harness.ts'

// Queued work started on another machine instead,
// through the whole window: "Start on vps" on its card where vps holds the
// same repository as a project, the work handed there over the owner channel
// with the person's words and its context, and gone from this queue. The far end is a real away view (`far.ts`) answering where its work
// is with a real clone of this repository, over the scripted link.

const REPOSITORY = 'git@github.com:acme/app.git'
const TOMORROW = new Date(Date.now() + 24 * 3_600_000).toISOString()

describe('queued work, started on another machine instead', () => {
  let terminal: FakeTerminal
  let client: Workbench
  let home: string
  let repo: Repo
  const fars: FarEnd[] = []
  const wired = windowUnderTest((one) => {
    terminal = one.terminal
    client = one.client
    home = one.home
    repo = one.repo
  })

  afterEach(async () => {
    await Promise.all(fars.map((far) => far.close()))
    await Promise.all(fars.map((far) => rm(far.home, { recursive: true, force: true })))
    fars.length = 0
  })

  const rows = () => screenOf(terminal.written)
  const shown = (text: string) => rows().some((row) => row.includes(text))

  /** The window linked to `vps`, whose project `tade` is a clone of this checkout. */
  async function linked(over: { client?: Workbench } = {}): Promise<{ far: FarEnd; window: App }> {
    repo.git('remote', 'add', 'origin', REPOSITORY)
    const there = join(tmp('tade-there-'), 'repo')
    runGit(repo.root, 'clone', '-q', repo.root, there)
    const far = await startFarEnd({ projects: ['tade'] })
    fars.push(far)
    far.show(['tade'])
    far.repositories = [
      {
        project: 'tade',
        root: there,
        repository: 'github.com/acme/app',
        base: 'main',
        branches: [],
      },
    ]
    const session = await far.pair('mac')
    const vps = {
      ssh: 'vps',
      tade: 'tade',
      device: session.device,
      session: session.cookie,
      csrf: session.csrf,
      host: session.host,
    }
    terminal.rows = 50
    terminal.columns = 160
    const table = new Map<string, ScriptedRemote>([['vps', far]])
    const window = await wired.start({
      ...over,
      config: ConfigSchema.parse({ projects: { app: { root: repo.root } }, remotes: { vps } }),
      remoteLinks: { ssh: (options) => makeScriptedLink({ ...options, remotes: table }) },
      thinker: { ask: async () => 'ok', tell: async () => {} },
    })
    await until('vps along the top', () => (rows()[0] ?? '').includes('vps'), 20_000)
    return { far, window }
  }

  /** Queued work here, not before tomorrow, so nothing starts it meanwhile. */
  async function queued(
    slug: string,
    after: { task: string; why: string; approved?: boolean }[] = [],
    by = 'you',
  ) {
    await client.createTask({
      project: 'app',
      slug,
      intent: `make the ${slug} page, the way we said`,
      context: 'It should load in under a second.',
      links: [{ title: 'the issue', url: 'https://github.com/acme/app/issues/7' }],
      by,
      start: { after, prompt: `Build the ${slug} page.`, touches: [], at: TOMORROW },
    })
  }

  it('sends everything the task says about itself, and its attached files', async () => {
    const { far } = await linked()
    await client.createTask({
      project: 'app',
      slug: 'audit',
      intent: 'audit the landing page',
      effort: 'landing',
      produces: 'AUDIT.md',
      done: 'idle',
      links: [{ title: 'the issue', url: 'https://github.com/acme/app/issues/7' }],
      by: 'you',
      start: { after: [], prompt: 'Audit it.', touches: ['src/landing/**'], at: TOMORROW },
    })
    const attached = join(taskDir(home, 'app/audit'), 'attachments')
    mkdirSync(attached, { recursive: true })
    writeFileSync(join(attached, 'shot.png'), 'a picture')
    // Its context, written to since: its links are still its links.
    appendFileSync(taskContextPath(home, 'app/audit'), '\nAnd mind the fold.\n')
    await until('the queued work in the side', () => shown('audit'), 20_000)
    const row = wired.find('audit')
    wired.click(row.col, row.row)
    await until('Start on vps on its card', () => shown('Start on vps'), 30_000)
    const button = wired.find('Start on vps')
    wired.click(button.col + 1, button.row)
    await until('vps was handed it', () => far.taken.length === 1, 20_000)
    expect(far.taken[0]?.take).toMatchObject({
      name: 'audit',
      produces: 'AUDIT.md',
      effort: 'landing',
      done: 'idle',
      touches: ['src/landing/**'],
      links: [{ title: 'the issue', url: 'https://github.com/acme/app/issues/7' }],
      files: [{ name: 'shot.png', data: Buffer.from('a picture').toString('base64') }],
      // "Start on vps" is the person asking for it to start there — not before its time.
      start: true,
    })
  })

  it('offers Start on vps on its card, and a press hands it there and takes it off this queue', async () => {
    const { far } = await linked()
    await queued('landing')
    await until('the queued work in the side', () => shown('landing'), 20_000)
    const row = wired.find('landing')
    wired.click(row.col, row.row)
    await until('Start on vps on its card', () => shown('Start on vps'), 30_000)
    const button = wired.find('Start on vps')
    wired.click(button.col + 1, button.row)
    await until('vps was handed it', () => far.taken.length === 1, 20_000)
    const [handed] = far.taken
    expect(handed?.take).toMatchObject({
      project: 'tade',
      name: 'landing',
      was: 'app/landing',
      intent: 'make the landing page, the way we said',
      prompt: 'Build the landing page.',
      context: 'It should load in under a second.',
      links: [{ title: 'the issue', url: 'https://github.com/acme/app/issues/7' }],
      at: TOMORROW,
      check: false,
    })
    expect(handed?.take.begins).toBeUndefined()
    await until(
      'gone from this queue',
      async () => (await readTaskFile(home, 'app/landing')) === null,
    )
    const moved = await client.events({ types: ['task_moved'] })
    expect(moved.map((one) => [one.task, one.detail])).toEqual([
      ['app/landing', { to: 'vps', as: 'tade/landing', how: 'queued', by: 'you' }],
    ])
    await until('said where it went', () => shown('went to vps as tade/landing'), 10_000)
  }, 90_000)

  /** Its card's "Start on vps", pressed once vps has said which of its projects is this repository. */
  async function startOnVps(slug: string): Promise<void> {
    await until(`${slug} in the side`, () => shown(slug), 20_000)
    const row = wired.find(slug)
    wired.click(row.col, row.row)
    // Its own card, and not the one open before it, whose button is in the same place.
    await until(`${slug}'s card`, () => shown(`app › ${slug}`), 20_000)
    await until('Start on vps on its card', () => shown('Start on vps'), 30_000)
    const button = wired.find('Start on vps')
    wired.click(button.col + 1, button.row)
  }

  it("keeps here a race's or a replay's entrant and operate work, and says why", async () => {
    const { far } = await linked()
    const made = (slug: string, own: { race?: string; replay?: string; kind?: 'operate' }) =>
      client.createTask({
        project: 'app',
        slug,
        intent: `the ${slug} work`,
        by: 'you',
        start: { after: [], prompt: `Do the ${slug} work.`, touches: [], at: TOMORROW },
        ...own,
      })
    await made('sprint', { race: 'fastest' })
    await made('again', { replay: 'yesterday' })
    await made('nightly', { kind: 'operate' })
    const refusals = {
      sprint: 'is one entrant in a measurement made on this machine, so it stays here',
      again: 'is one entrant in a measurement made on this machine, so it stays here',
      nightly: 'is operate work, which Tade does with its own verbs where it was asked',
    }
    for (const [slug, why] of Object.entries(refusals)) {
      await startOnVps(slug)
      await until(`app/${slug} refused`, () => shown(`app/${slug} ${why}`))
      expect((await readTaskFile(home, `app/${slug}`))?.parked, slug).toBe(false)
    }
    // Nothing was asked of that machine, not even whether it would take one.
    expect(far.taken).toEqual([])
    expect(await client.events({ types: ['task_moved'] })).toEqual([])
  }, 90_000)

  it('places a plan’s later work on the hub where nothing ties it here, and says where and why', async () => {
    const { far, window } = await linked()
    await until('vps has said which project is this repository', async () => {
      const answer = await window.queueTools().plan({
        project: 'app',
        said: 'the nightly page and the menu',
        agents: [
          {
            name: `probe-${Date.now()}`,
            said: 'probe',
            prompt: 'probe',
            after: [],
            touches: [],
            at: TOMORROW,
          },
        ],
      })
      return answer.includes('went to vps')
    })
    far.taken.length = 0
    const answer = await window.queueTools().plan({
      project: 'app',
      said: 'the nightly page, and the menu here',
      agents: [
        {
          name: 'nightly',
          said: 'the nightly page',
          prompt: 'Build it.',
          after: [],
          touches: [],
          at: TOMORROW,
        },
        {
          name: 'menu',
          said: 'the menu',
          prompt: 'Build it.',
          after: [],
          touches: [],
          at: TOMORROW,
          machine: 'here',
        },
      ],
    })
    expect(far.taken.map((one) => one.take.name)).toEqual(['nightly'])
    expect(far.taken[0]?.take.placed).toBe(
      `placed on vps from ${machineLabel()}: it waits for later and nothing ties it to ${machineLabel()}, and vps is the hub (it is the one machine this one links to), so closing the lid strands nothing`,
    )
    expect(answer).toContain('app/nightly went to vps as tade/nightly')
    expect(await readTaskFile(home, 'app/nightly')).toBeNull()
    expect((await readTaskFile(home, 'app/menu'))?.parked).toBe(false)
  }, 90_000)

  it('keeps here what was asked for from outside, from its card', async () => {
    const { far } = await linked()
    // What its own file says, and what only the journal says: either is enough.
    await queued('request', [], 'intake:linear')
    await queued('ticket')
    const item = { item: 'linear:1', source: 'linear', external_id: '1' }
    await client.log.append({ type: 'intake_received', detail: item })
    await client.log.append({
      type: 'intake_accepted',
      task: 'app/ticket',
      detail: { ...item, mode: 'start', tasks: ['app/ticket'] },
    })
    const stays = 'was asked for from outside this machine, so it stays here'
    for (const slug of ['request', 'ticket']) {
      await startOnVps(slug)
      await until(`why app/${slug} stays`, () => shown(`app/${slug} ${stays}`), 20_000)
      expect((await readTaskFile(home, `app/${slug}`))?.parked, slug).toBe(false)
    }
    // Nothing was asked of that machine, not even whether it would take it.
    expect(far.taken).toEqual([])
    expect(await client.events({ types: ['task_moved'] })).toEqual([])
  }, 90_000)

  it("offers Hand to vps on a running agent's own menu, and a press tells it to commit and push", async () => {
    await client.createTask({
      project: 'app',
      slug: 'billing',
      intent: 'charge once per order',
      workspace: 'worktree',
    })
    // The agent, as far as this needs one: running, and told things.
    const told: string[] = []
    const running = new Proxy(client, {
      get: (target, key, receiver) => {
        if (key === 'runs') {
          return () => [{ run: 'run-1', task: 'app/billing', harness: 'pi' }, ...target.runs()]
        }
        if (key === 'steerAgent') {
          return async (_task: string, message: string) => {
            told.push(message)
          }
        }
        return Reflect.get(target, key, receiver)
      },
    })
    const { far } = await linked({ client: running })
    await until('the agent in the side', () => shown('billing'), 20_000)
    // Its own menu, opened again until vps has said which of its projects is this repository.
    await until('Hand to vps on its own menu', async () => {
      if (shown('Hand to vps')) return true
      terminal.press('\x1b')
      const row = wired.find(' billing')
      terminal.press(`\x1b[<2;${row.col + 2};${row.row + 1}M`)
      terminal.press(`\x1b[<2;${row.col + 2};${row.row + 1}m`)
      await new Promise((done) => setTimeout(done, 250))
      return shown('Hand to vps')
    })
    expect(shown('Remove agent')).toBe(true)
    const item = wired.find('Hand to vps')
    wired.click(item.col + 1, item.row)
    await until('its agent told to push', () => told.length === 1)
    expect(told[0]).toContain('git push origin HEAD:refs/heads/tade/billing')
    // Asked there first, making nothing; and written down here.
    expect(far.taken.map((one) => [one.take.name, one.take.check])).toEqual([['billing', true]])
    await until(
      'the hand-over written down',
      async () => (await client.events({ types: ['task_handing'] })).length === 1,
    )
    const [asked] = await client.events({ types: ['task_handing'] })
    expect(asked).toMatchObject({
      task: 'app/billing',
      detail: { to: 'vps', there: 'tade', branch: 'tade/billing', by: 'you' },
    })
  }, 90_000)

  it('picks it up here again as it was when the other machine will not take it', async () => {
    const { far } = await linked()
    far.taking = () => ({ took: false, said: 'app/landing was used before here' })
    await queued('landing')
    await startOnVps('landing')
    await until('vps refused it', () =>
      shown('vps did not take app/landing: app/landing was used before here'),
    )
    const file = await readTaskFile(home, 'app/landing')
    expect(file?.parked).toBe(false)
    expect(await client.events({ types: ['task_moved'] })).toEqual([])
  }, 90_000)
})
