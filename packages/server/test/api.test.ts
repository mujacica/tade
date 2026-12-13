import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { taskDir } from '@tade/core/home'
import { makeDeviceKey } from '@tade/protocol/keys'
import type { AddCall, From, WebActing } from '@tade/web'
import { afterEach, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { API_SURFACE, MCP_VERSIONS, NOT_RUNNING } from '../src/api.ts'
import { Server } from '../src/server.ts'

// The server's API and its MCP server (design §6.1, §14.2), against a real
// server with a real device and its session: work is put in through the away
// view's own `add`, once per Idempotency-Key; how a task stands is what the
// person's own Tade derived, `unknown` while none runs; a say is a say into the
// agent's conversation. The person's Tade here is a stand-in that records what
// it was asked, the way `acting-held.test.ts` holds one.

const running: Server[] = []
afterEach(async () => {
  for (const one of running.splice(0)) await one.close().catch(() => {})
})

function writeTask(home: string, task: string, words: string): void {
  const dir = taskDir(home, task)
  mkdirSync(dir, { recursive: true })
  writeFileSync(
    join(dir, 'task.yaml'),
    `id: ${task}\nproject: ${task.split('/')[0]}\nintent_spoken: ${words}\ntitle: Fix it\ncreated: 2026-12-10T08:00:00.000Z\nparked: false\n`,
  )
}

async function open() {
  const home = tmp('tade-server-api-')
  const server = await Server.open({
    home,
    socket: false,
    journal: { batch: { events: 64, ms: 1 } },
    link: { port: 0 },
  })
  running.push(server)
  const url = `http://127.0.0.1:${server.port}`
  const device = await server.linked!.enrol('u_1', {
    key: makeDeviceKey().publicKey,
    label: 'a script',
    kind: 'local',
  })
  const node = await server.linked!.enrol('u_1', {
    key: makeDeviceKey().publicKey,
    label: 'a node',
    kind: 'node',
  })
  const token = server.linked!.sessionFor(device.id).token
  const nodeToken = server.linked!.sessionFor(node.id).token
  return { home, server, url, device, token, nodeToken }
}

/** The person's own Tade, as far as the API asks it: `add` makes a task, as the away view's does. */
function holdTade(server: Server, home: string) {
  const added: AddCall[] = []
  const acting = new Proxy({} as WebActing, {
    get: (_, verb: string) => {
      if (verb === 'unlocked') return () => true
      if (verb !== 'add') return async () => ({ did: false, rev: '', said: 'not here' })
      return async (call: AddCall, from: From) => {
        added.push(call)
        const task = `${call.project}/fix-it`
        writeTask(home, task, call.words)
        await server.append({
          type: 'task_created',
          task,
          detail: {
            by: from.how === 'remote' ? `device ${from.device}` : 'you',
            asked: call.asked,
          },
        })
        return { did: true, rev: 'p2', said: `is in the queue, as ${task}` }
      }
    },
  })
  const letActs = server.holdActs('u_1', acting, {
    task: () => null,
    project: (project) => (project === 'pay' ? 'p1' : null),
  })
  const letTasks = server.holdTasks('u_1', {
    projects: () => ['pay'],
    standing: (task) =>
      task === 'pay/fix-it'
        ? { state: 'working', reason: 'its agent is at work', finished: false }
        : null,
  })
  return {
    added,
    letGo: () => {
      letActs()
      letTasks()
    },
  }
}

const post = (url: string, token: string | null, body: unknown, headers = {}) =>
  fetch(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: JSON.stringify(body),
  })

it('puts work in a queue once per key, and says how it stands and what was said to its agent', async () => {
  const { home, server, url, device, token, nodeToken } = await open()
  const tasks = `${url}/api/v1/tasks`
  const work = { project: 'pay', prompt: 'make the refund webhook test stop flaking' }

  // Nobody, a node and a session that is not one are each refused.
  expect((await post(tasks, null, work)).status).toBe(401)
  const fromNode = await post(tasks, nodeToken, work, { 'idempotency-key': 'k-0000000001' })
  expect(fromNode.status).toBe(401)
  expect(((await fromNode.json()) as { why: string }).why).toMatch(/node is not a person/)
  expect((await post(tasks, 'not-a-session', work)).status).toBe(401)

  // With no Tade of the person's running, nothing can be queued, and a task's state is unknown.
  const early = await post(tasks, token, work, { 'idempotency-key': 'k-0000000001' })
  expect(early.status).toBe(503)
  expect(await early.json()).toEqual({ why: NOT_RUNNING })

  const tade = holdTade(server, home)
  expect((await post(tasks, token, work)).status).toBe(400) // no key
  expect((await post(tasks, token, work, { 'idempotency-key': 'short' })).status).toBe(400)
  const nowhere = await post(
    tasks,
    token,
    { ...work, project: 'ledger' },
    { 'idempotency-key': 'k-0000000002' },
  )
  expect(nowhere.status).toBe(404)

  const made = await post(tasks, token, work, { 'idempotency-key': 'k-0000000003' })
  expect(made.status).toBe(201)
  expect(await made.json()).toMatchObject({ task: 'pay/fix-it', again: false })
  expect(tade.added).toEqual([
    { project: 'pay', was: 'p1', words: work.prompt, asked: 'k-0000000003' },
  ])
  // The same request again is answered from its receipt, and makes nothing twice.
  const again = await post(tasks, token, work, { 'idempotency-key': 'k-0000000003' })
  expect(again.status).toBe(200)
  expect(await again.json()).toMatchObject({ task: 'pay/fix-it', again: true })
  expect(tade.added).toHaveLength(1)
  // The key bound to other words is refused, never carried out for them.
  const other = await post(
    tasks,
    token,
    { ...work, prompt: 'something else' },
    { 'idempotency-key': 'k-0000000003' },
  )
  expect(other.status).toBe(409)
  expect(tade.added).toHaveLength(1)

  const status = await fetch(`${tasks}/pay/fix-it`, {
    headers: { authorization: `Bearer ${token}` },
  })
  expect(await status.json()).toMatchObject({
    task: 'pay/fix-it',
    project: 'pay',
    title: 'Fix it',
    asked: work.prompt,
    state: 'working',
    finished: false,
    review: null,
  })
  expect(
    (await fetch(`${tasks}/pay/nothing`, { headers: { authorization: `Bearer ${token}` } })).status,
  ).toBe(404)

  // A say is a say into the agent's conversation, as this device's person, once per key.
  const heard: Array<{ text: string; conversation: unknown; device: unknown; surface: unknown }> =
    []
  server.conversations.onSaid((event, text) =>
    heard.push({
      text,
      conversation: event.detail.conversation,
      device: event.detail.device,
      surface: event.detail.surface,
    }),
  )
  const say = (key: string) =>
    post(
      `${tasks}/pay/fix-it/say`,
      token,
      { text: 'the backoff is 5 s' },
      { 'idempotency-key': key },
    )
  const said = await say('s-0000000001')
  expect(said.status).toBe(202)
  expect(await said.json()).toMatchObject({ task: 'pay/fix-it', again: false })
  expect(await (await say('s-0000000001')).json()).toMatchObject({ again: true })
  expect(heard).toEqual([
    {
      text: 'the backoff is 5 s',
      conversation: 'agent:pay/fix-it',
      device: device.id,
      surface: API_SURFACE,
    },
  ])
  const nobody = await post(
    `${tasks}/pay/nothing/say`,
    token,
    { text: 'hello' },
    { 'idempotency-key': 's-0000000002' },
  )
  expect(nobody.status).toBe(404)

  // Its Tade closed: unknown is the answer, never a state it last had.
  tade.letGo()
  const after = await fetch(`${tasks}/pay/fix-it`, {
    headers: { authorization: `Bearer ${token}` },
  })
  expect(await after.json()).toMatchObject({
    state: 'unknown',
    finished: null,
    reason: NOT_RUNNING,
  })
})

it('is an MCP server whose tools are the API’s routes, for a session, from no other site', async () => {
  const { home, server, url, token } = await open()
  const mcp = `${url}/mcp`
  const rpc = (body: unknown, headers = {}) => post(mcp, token, body, headers)
  // biome-ignore lint/suspicious/noExplicitAny: a JSON-RPC answer, read field by field
  const json = async (res: Response): Promise<any> => res.json()

  expect((await fetch(mcp)).status).toBe(405)
  expect((await post(mcp, null, { jsonrpc: '2.0', id: 1, method: 'ping' })).status).toBe(401)
  const elsewhere = await rpc(
    { jsonrpc: '2.0', id: 1, method: 'ping' },
    { origin: 'https://evil.example' },
  )
  expect(elsewhere.status).toBe(403)

  const init = await json(
    await rpc({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't' } },
    }),
  )
  expect(init).toMatchObject({
    id: 1,
    result: { protocolVersion: '2025-06-18', capabilities: { tools: {} } },
  })
  // A revision it does not answer is answered with its newest.
  const older = await json(
    await rpc({ jsonrpc: '2.0', id: 2, method: 'initialize', params: { protocolVersion: '1999' } }),
  )
  expect(older.result.protocolVersion).toBe(MCP_VERSIONS[0])
  // A notification is taken, and nothing is said back.
  expect((await rpc({ jsonrpc: '2.0', method: 'notifications/initialized' })).status).toBe(202)

  holdTade(server, home)
  const listed = await json(await rpc({ jsonrpc: '2.0', id: 3, method: 'tools/list' }))
  const tools: Array<{
    name: string
    inputSchema: { properties: { project?: { enum?: string[] } } }
  }> = listed.result.tools
  expect(tools.map((one) => one.name)).toEqual([
    'task_create',
    'task_status',
    'knowledge_ask',
    'task_say',
  ])
  expect(tools[0]?.inputSchema.properties.project?.enum).toEqual(['pay'])

  const made = await json(
    await rpc({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: {
        name: 'task_create',
        arguments: { project: 'pay', prompt: 'fix the flake', key: 'm-0000000001' },
      },
    }),
  )
  expect(made.result).toMatchObject({ isError: false, structuredContent: { task: 'pay/fix-it' } })
  expect(JSON.parse(made.result.content[0].text)).toMatchObject({ task: 'pay/fix-it' })

  const standing = await json(
    await rpc({
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: { name: 'task_status', arguments: { task: 'pay/fix-it' } },
    }),
  )
  expect(standing.result.structuredContent).toMatchObject({ state: 'working' })

  const missing = await json(
    await rpc({
      jsonrpc: '2.0',
      id: 6,
      method: 'tools/call',
      params: { name: 'task_status', arguments: { task: 'pay/gone' } },
    }),
  )
  expect(missing.result.isError).toBe(true)

  const noTool = await json(
    await rpc({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'rm_rf' } }),
  )
  expect(noTool.error.code).toBe(-32602)
  const noMethod = await json(await rpc({ jsonrpc: '2.0', id: 8, method: 'resources/list' }))
  expect(noMethod.error.code).toBe(-32601)
})

it('on a team, reads each person their own tasks alone, and lets nobody who may not start make work', async () => {
  const { home, server, url, token } = await open()
  await server.team.setMode('u_1', 'team')
  const bea = await server.team.accept((await server.team.invite('u_1', { role: 'member' })).secret)
  const cal = await server.team.accept((await server.team.invite('u_1', { role: 'viewer' })).secret)
  const sessionOf = async (user: string) => {
    const one = await server.linked!.enrol(user, {
      key: makeDeviceKey().publicKey,
      label: `${user}'s script`,
      kind: 'local',
    })
    return server.linked!.sessionFor(one.id).token
  }
  const beaToken = await sessionOf(bea.id)
  const calToken = await sessionOf(cal.id)
  const tasks = `${url}/api/v1/tasks`
  const read = (task: string, as: string) =>
    fetch(`${tasks}/${task}`, { headers: { authorization: `Bearer ${as}` } })

  // The owner's task (no `for`), and Bea's (`for: u_2`).
  writeTask(home, 'pay/owners', 'the owner asked this')
  writeTask(home, 'pay/beas', 'Bea asked this')
  const beas = join(taskDir(home, 'pay/beas'), 'task.yaml')
  writeFileSync(beas, `${readFileSync(beas, 'utf8')}for: ${bea.id}\n`)

  // Each reads their own, and another's is answered as one that is not there — the same words.
  expect((await read('pay/owners', token)).status).toBe(200)
  expect((await read('pay/beas', beaToken)).status).toBe(200)
  const notHers = await read('pay/owners', beaToken)
  expect(notHers.status).toBe(404)
  const notThere = await read('pay/nothing', beaToken)
  expect(((await notHers.json()) as { why: string }).why.replace('owners', '')).toBe(
    ((await notThere.json()) as { why: string }).why.replace('nothing', ''),
  )
  expect((await read('pay/beas', token)).status).toBe(404)
  expect((await read('pay/beas', calToken)).status).toBe(404)

  // A viewer starts nothing: refused before any Tade is asked.
  const work = { project: 'pay', prompt: 'make the refund webhook test stop flaking' }
  const fromViewer = await post(tasks, calToken, work, { 'idempotency-key': 'v-0000000001' })
  expect(fromViewer.status).toBe(403)
  expect(((await fromViewer.json()) as { why: string }).why).toMatch(/may not start work/)

  // Somebody taken off reads nothing and makes nothing, though their device's session still holds.
  await server.team.disable('u_1', bea.id)
  expect((await read('pay/beas', beaToken)).status).toBe(403)
  const fromOff = await post(tasks, beaToken, work, { 'idempotency-key': 'v-0000000002' })
  expect(fromOff.status).toBe(403)
})

it('answers knowledge_ask through the person’s own Tade, on the API and as an MCP tool, and refuses in words what it cannot', async () => {
  const { server, url, token } = await open()
  const ask = `${url}/api/v1/knowledge/ask`
  const question = {
    question: 'how does payments talk to ledger?',
    repos: ['acme/payments', 'acme/ledger'],
  }
  // biome-ignore lint/suspicious/noExplicitAny: a JSON answer, read field by field
  const json = async (res: Response): Promise<any> => res.json()

  // Nobody's Tade running: nothing to answer with.
  const early = await post(ask, token, question)
  expect(early.status).toBe(503)
  expect(await json(early)).toEqual({ why: NOT_RUNNING })

  // A Tade with no knowledge layer: said, not an empty answer.
  const without = server.holdTasks('u_1', { projects: () => ['pay'], standing: () => null })
  const off = await post(ask, token, question)
  expect(off.status).toBe(503)
  expect((await json(off)).why).toMatch(/no knowledge layer/)
  without()

  const asked: unknown[] = []
  server.holdTasks('u_1', {
    projects: () => ['pay'],
    standing: () => null,
    ask: async (q) => {
      asked.push(q)
      return {
        text: 'payments POSTs /v2/entries (acme/payments@abc1234:src/ledger.ts#41)',
        data: { id: 'a_1', kind: 'answered', usd: 0.005, whole: true },
      }
    },
  })
  expect((await post(ask, token, { question: '' })).status).toBe(400)
  expect((await post(ask, token, { ...question, repos: ['../etc'] })).status).toBe(400)
  const answered = await post(ask, token, { ...question, project: 'pay' })
  expect(answered.status).toBe(200)
  expect(await json(answered)).toEqual({
    answer: 'payments POSTs /v2/entries (acme/payments@abc1234:src/ledger.ts#41)',
    id: 'a_1',
    kind: 'answered',
    usd: 0.005,
    whole: true,
  })
  expect(asked).toEqual([{ ...question, project: 'pay' }])

  const viaMcp = await json(
    await post(`${url}/mcp`, token, {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'knowledge_ask', arguments: { question: 'where are refunds settled?' } },
    }),
  )
  expect(viaMcp.result).toMatchObject({ isError: false, structuredContent: { id: 'a_1' } })
  expect(asked[1]).toEqual({ question: 'where are refunds settled?', repos: [] })

  // Its Tade could not ask: the reason, as an error, never an empty answer.
  server.holdTasks('u_1', {
    projects: () => ['pay'],
    standing: () => null,
    ask: async () => {
      throw new Error('no model is lent for drafts here')
    },
  })
  const failed = await post(ask, token, question)
  expect(failed.status).toBe(500)
  expect((await json(failed)).why).toBe('no model is lent for drafts here')
})
