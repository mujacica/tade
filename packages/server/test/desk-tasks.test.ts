import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { addressPath, linkTo } from '@tade/core/addresses'
import { until } from '@tade/integrations-core/conformance'
import type { ConversationId } from '@tade/protocol/frames'
import { makeDeviceKey } from '@tade/protocol/keys'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { SoftAuthenticator } from '../../web/test/authenticator.ts'
import {
  type DoneLine,
  deskOfAddress,
  HISTORY_SHOWN,
  historyAskOf,
  historyOf,
  howFinished,
  taskOfDeskPath,
  taskOnDesk,
} from '../src/desk-tasks.ts'
import { Server } from '../src/server.ts'

// A task's own page on the desk: the address a boxed commit's `Tade-Session:`
// names (design §8.3), and the task read back out of it as the desk is asked.

const running: Server[] = []
afterEach(async () => {
  for (const one of running.splice(0)) await one.close()
})

describe('a task’s page on the desk', () => {
  it('is the origin’s /desk/tasks/<project>/<task>, each part of the id encoded', () => {
    expect(taskOnDesk('https://next.tade.example', 'api/fix-refunds')).toBe(
      'https://next.tade.example/desk/tasks/api/fix-refunds',
    )
    expect(taskOnDesk('https://next.tade.example/', 'api/fix refunds/again')).toBe(
      'https://next.tade.example/desk/tasks/api/fix%20refunds/again',
    )
  })

  it('reads its task back out of the address a browser asks for', () => {
    for (const task of ['api/fix-refunds', 'api/fix refunds/again', 'tade/ä#?%'])
      expect(taskOfDeskPath(new URL(taskOnDesk('https://next.tade.example', task)).pathname)).toBe(
        task,
      )
  })

  it('reads no task out of an address that names none', () => {
    for (const path of [
      '/desk/tasks/',
      '/desk/tasks/api',
      '/desk/tasks/api/',
      '/desk/tasks/api//x',
      '/desk/tasks/../x',
      '/desk/tasks/api/a%2Fb',
      '/desk/tasks/api/%E0%A4%A',
      '/desk/tasks/api/%E0%A4',
      '/desk/desk.js',
    ])
      expect(taskOfDeskPath(path), path).toBeNull()
  })

  it('is read out of its address by the desk’s own page as the server reads it, and opens that task’s agent', () => {
    const page = readFileSync(new URL('../src/desk/desk.js', import.meta.url), 'utf8')
    const source = page.slice(
      page.indexOf('function taskOfPage('),
      page.indexOf('async function deskPage('),
    )
    const taskOfPage = new Function(`${source}; return taskOfPage`)() as (path: string) => unknown
    for (const path of [
      new URL(taskOnDesk('https://next.tade.example', 'api/fix refunds/again')).pathname,
      new URL(taskOnDesk('https://next.tade.example', 'tade/ä#?%')).pathname,
      '/desk/tasks/api',
      '/desk/tasks/api/a%2Fb',
      '/desk/tasks/api/%E0%A4',
      '/',
    ])
      expect(taskOfPage(path), path).toBe(taskOfDeskPath(path))
    expect(page).toContain("void deskPage('tade', taskOfPage(page))")
    expect(page).toContain("async function deskPage(start = 'tade', task = null, returned = null)")
    // A task named in the address opens on Agents, its agent's conversation in the pane.
    expect(page).toContain("if (task !== null) start = 'agents'")
  })

  it('is served as the desk’s page at that address, and nothing else under it is', async () => {
    const server = await Server.open({
      home: tmp('tade-server-desk-tasks-'),
      socket: false,
      journal: { batch: { events: 64, ms: 1 } },
      link: { port: 0 },
    })
    running.push(server)
    const url = `http://127.0.0.1:${server.port}`
    const page = await fetch(taskOnDesk(url, 'api/fix refunds/again'))
    expect(page.status).toBe(200)
    expect(page.headers.get('content-security-policy')).toMatch(/script-src 'self'/)
    expect(await page.text()).toContain('<script type="module" src="/desk/desk.js">')
    for (const none of ['/desk/tasks/', '/desk/tasks/api', '/desk/tasks/%E0%A4%A/x'])
      expect((await fetch(`${url}${none}`)).status, none).toBe(404)
  })
})

describe('an address for everything, on the desk', () => {
  const at = (path: string, m: string | null = null) => deskOfAddress(path, m)

  it('leads a task, a document and a finding about a task to that task’s page', () => {
    expect(at(addressPath({ kind: 'task', task: 'api/fix' }))).toBe('/desk/tasks/api/fix')
    expect(at(addressPath({ kind: 'document', task: 'api/plan', name: 'a/b.md' }))).toBe(
      '/desk/tasks/api/plan',
    )
    expect(at(addressPath({ kind: 'finding', key: 'api/fix:test_missing@abc' }))).toBe(
      '/desk/tasks/api/fix',
    )
    expect(at(addressPath({ kind: 'finding', key: 'api:main:q@abc' }))).toBe('/?v=project&name=api')
    expect(at(addressPath({ kind: 'inbox', key: 'held:api/fix' }))).toBe('/')
  })

  it('opens a laptop’s own work on that laptop’s tile, its agent there', () => {
    const link = new URL(
      linkTo('https://next.tade.example', { kind: 'task', task: 'api/fix' }, 'dev_1'),
    )
    expect(at(link.pathname, link.searchParams.get('m'))).toBe('/?a=api/fix&m=dev_1')
    expect(at(addressPath({ kind: 'inbox', key: 'red:api/fix' }), 'dev_1')).toBe('/?m=dev_1')
    // A machine the rail could not name is no machine.
    expect(at(addressPath({ kind: 'inbox', key: 'red:api/fix' }), '../x')).toBe('/')
  })

  it('is no address at all for a path that names nothing', () => {
    for (const path of ['/t/api', '/x/api/fix', '/desk/tasks/api/fix', '/t/%E0%A4%A/x'])
      expect(at(path), path).toBeNull()
  })

  it('is led to by the server, before anybody signs in', async () => {
    const server = await Server.open({
      home: tmp('tade-server-desk-address-'),
      socket: false,
      journal: { batch: { events: 64, ms: 1 } },
      link: { port: 0 },
    })
    running.push(server)
    const url = `http://127.0.0.1:${server.port}`
    const led = await fetch(linkTo(url, { kind: 'task', task: 'api/fix' }), { redirect: 'manual' })
    expect(led.status).toBe(302)
    expect(led.headers.get('location')).toBe('/desk/tasks/api/fix')
  })
})

const done = (task: string | null, ts: string, detail: Record<string, unknown>): DoneLine => ({
  task,
  ts,
  detail,
})

describe('the history of finished work', () => {
  // Newest first, as the journal is read.
  const lines = [
    done('pay/fix-refunds', '2026-12-12T10:00:00.000Z', {
      by: 'agent',
      summary: '\n  Refunds round to the cent now.\nAnd a test.',
    }),
    done('web/Login-Page', '2026-12-11T09:00:00.000Z', { by: 'rule', rule: 'merged' }),
    // An older word about a task already seen: the newest one stands.
    done('pay/fix-refunds', '2026-12-10T08:00:00.000Z', { by: 'you', summary: 'older' }),
    done('pay/ledger', '2026-12-09T08:00:00.000Z', { by: 'device 0123456789abcdef' }),
    done(null, '2026-12-08T08:00:00.000Z', { by: 'you' }),
    done('no-project', '2026-12-08T08:00:00.000Z', { by: 'you' }),
  ]

  it('lists each finished task once, newest first, with when, how and its first line said', () => {
    const history = historyOf(lines, { only: [], find: '' })
    expect(history.finished).toEqual([
      {
        task: 'pay/fix-refunds',
        project: 'pay',
        name: 'fix-refunds',
        at: '2026-12-12T10:00:00.000Z',
        by: 'agent',
        rule: null,
        how: 'its agent said so',
        summary: 'Refunds round to the cent now.',
      },
      {
        task: 'web/Login-Page',
        project: 'web',
        name: 'Login-Page',
        at: '2026-12-11T09:00:00.000Z',
        by: 'rule',
        rule: 'merged',
        how: 'its rule was met (merged)',
        summary: '',
      },
      {
        task: 'pay/ledger',
        project: 'pay',
        name: 'ledger',
        at: '2026-12-09T08:00:00.000Z',
        by: 'device 0123456789abcdef',
        rule: null,
        how: 'you marked it, from a device',
        summary: '',
      },
    ])
    expect(history).toMatchObject({ projects: ['pay', 'web'], outside: 0, more: 0, partial: false })
  })

  it('is newest first whatever order the lines came in', () => {
    const history = historyOf([...lines].reverse(), { only: [], find: '' })
    expect(history.finished.map((one) => one.task)).toEqual([
      'pay/fix-refunds',
      'web/Login-Page',
      'pay/ledger',
    ])
    // The newest word about fix-refunds stands, though the older was met first.
    expect(history.finished[0]?.summary).toBe('Refunds round to the cent now.')
  })

  it('keeps to the projects asked for and finds a task by words in its name, counting what it left out', () => {
    expect(historyOf(lines, { only: ['web'], find: '' })).toMatchObject({
      finished: [{ task: 'web/Login-Page' }],
      projects: ['pay', 'web'],
      outside: 2,
    })
    expect(historyOf(lines, { only: [], find: ' login ' }).finished.map((one) => one.task)).toEqual(
      ['web/Login-Page'],
    )
    // The words are looked for in the name, never the project.
    expect(historyOf(lines, { only: [], find: 'pay' }).finished).toEqual([])
    expect(
      historyOf(lines, { only: ['pay'], find: 'LEDGER' }).finished.map((one) => one.task),
    ).toEqual(['pay/ledger'])
  })

  it('carries at most its limit and counts the rest, and says when the read was cut short', () => {
    expect(historyOf(lines, { only: [], find: '', limit: 1 })).toMatchObject({
      finished: [{ task: 'pay/fix-refunds' }],
      more: 2,
    })
    expect(historyOf(lines, { only: [], find: '' }, lines.length).partial).toBe(true)
  })

  it('says how a task finished from its line, and says so where the line does not', () => {
    expect(howFinished('you', null)).toBe('you marked it')
    expect(howFinished('orchestrator', null)).toBe('the orchestrator marked it')
    expect(howFinished('rule', null)).toBe('its rule was met')
    expect(howFinished(null, null)).toBe('not said')
    expect(howFinished('somebody', null)).toBe('not said')
  })

  it('reads what it is asked out of its address, bounded', () => {
    expect(historyAskOf(new URLSearchParams('p=pay,,web,pay&q=fix&n=20'))).toEqual({
      only: ['pay', 'web'],
      find: 'fix',
      limit: 20,
    })
    expect(historyAskOf(new URLSearchParams('n=99999999')).limit).toBe(HISTORY_SHOWN)
    expect(historyAskOf(new URLSearchParams('n=-3')).limit).toBe(HISTORY_SHOWN)
    expect(historyAskOf(new URLSearchParams(`q=${'x'.repeat(500)}`)).find).toHaveLength(200)
  })

  it('is served to a signed-in desk out of the server’s journal, and to nobody else', async () => {
    const home = tmp('tade-server-desk-history-')
    const server = await Server.open({
      home,
      socket: false,
      journal: { batch: { events: 64, ms: 1 } },
      link: { port: 0 },
    })
    running.push(server)
    const url = `http://127.0.0.1:${server.port}`
    // biome-ignore lint/suspicious/noExplicitAny: a JSON answer, read field by field
    const post = async (path: string, body: unknown): Promise<any> =>
      (
        await fetch(new URL(path, url), {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        })
      ).json()
    // The owner's passkey is a software one, and the browser a key made here: nothing real signs in.
    const passkey = new SoftAuthenticator(-7)
    // biome-ignore lint/suspicious/noExplicitAny: the options a challenge came with
    const ceremony = (options: any) => ({
      challenge: options.challenge as string,
      origin: url,
      rpId: (options.rp?.id ?? options.rpId) as string,
    })
    const setup = /#k=(.+)$/.exec(readFileSync(join(home, 'setup-url'), 'utf8').trim())![1]
    const create = await post('/v1/owner/passkey/options', { setup })
    await post('/v1/owner/passkey', {
      setup,
      ceremony: create.ceremony,
      credential: passkey.make(ceremony(create.options)),
    })
    const asked = await post('/v1/desk/passkey/options', {})
    passkey.counter++
    const signed = await post('/v1/desk/passkey', {
      ceremony: asked.ceremony,
      assertion: passkey.prove({ ...ceremony(asked.options), counter: passkey.counter }),
      key: makeDeviceKey().publicKey,
      label: 'a browser',
    })
    const token = signed.token as string
    expect(token).toBeTruthy()

    await server.journal.append({
      type: 'task_done',
      task: 'pay/fix-refunds',
      detail: { by: 'agent', summary: 'Refunds round to the cent.' },
    })
    await server.journal.append({
      type: 'task_done',
      task: 'web/login-page',
      detail: { by: 'rule', rule: 'merged', summary: '' },
    })
    // Not finished: never in the history.
    await server.journal.append({ type: 'task_created', task: 'pay/ledger', detail: {} })

    const history = async (search = '', as: string | null = token) => {
      const got = await fetch(`${url}/v1/history${search}`, {
        headers: as ? { authorization: `Bearer ${as}` } : {},
      })
      // biome-ignore lint/suspicious/noExplicitAny: a JSON answer, read field by field
      return { status: got.status, json: (await got.json()) as any }
    }
    // Written in a batch, so read once it is there rather than straight after.
    const all = await until('both finished tasks in the history', async () => {
      const got = await history()
      return got.json.finished?.length === 2 ? got : null
    })
    expect(all.json.finished.map((one: { task: string }) => one.task)).toEqual([
      'web/login-page',
      'pay/fix-refunds',
    ])
    expect(all.json.finished[1]).toMatchObject({
      name: 'fix-refunds',
      project: 'pay',
      how: 'its agent said so',
      summary: 'Refunds round to the cent.',
    })
    expect(all.json.projects).toEqual(['pay', 'web'])

    const pay = await history('?p=pay')
    expect(pay.json).toMatchObject({ finished: [{ task: 'pay/fix-refunds' }], outside: 1 })
    const found = await history('?q=LOGIN')
    expect(found.json.finished.map((one: { task: string }) => one.task)).toEqual(['web/login-page'])

    expect((await history('', null)).status).toBe(401)
    expect((await history('', 'x'.repeat(40))).status).toBe(401)

    // Past conversations, found by their words as the signed-in person may see them.
    await server.conversations.say('agent:pay/fix-refunds' as ConversationId, 'round the refund', {
      user: 'u_1',
      surface: 'desk',
      key: 'said-refund',
    })
    const said = async (search: string, as: string | null = token) => {
      const got = await fetch(`${url}/v1/said${search}`, {
        headers: as ? { authorization: `Bearer ${as}` } : {},
      })
      // biome-ignore lint/suspicious/noExplicitAny: a JSON answer, read field by field
      return { status: got.status, json: (await got.json()) as any }
    }
    const refund = await until('the line said, found', async () => {
      const got = await said('?q=REFUND')
      return got.json.found?.length === 1 ? got : null
    })
    expect(refund.json).toMatchObject({
      found: [{ conversation: 'agent:pay/fix-refunds', task: 'pay/fix-refunds', kind: 'sent' }],
      why: null,
    })
    expect(refund.json.found[0].said).toBe('round the refund')
    expect((await said('?q=')).json).toEqual({ found: [], why: null })
    expect((await said('?q=refund', null)).status).toBe(401)
  })
})
