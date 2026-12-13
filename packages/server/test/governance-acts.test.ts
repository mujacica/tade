import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { taskDir } from '@tade/core/home'
import { makeDeviceKey } from '@tade/protocol/keys'
import type { AddCall, From, WebActing } from '@tade/web'
import { afterEach, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { Server } from '../src/server.ts'

// A team's devices act as their person's role allows, now (design §7.1, §4.4):
// a say into a task's agent through the API is its requester's alone, and a
// device's verbs — `add` through the API, the desk or the away view, which all
// reach `ServerActs.act` — run for nobody taken off and for no viewer. Read
// from `people.yaml` at the request, so a change of role stops a device at once.

const running: Server[] = []
afterEach(async () => {
  for (const one of running.splice(0)) await one.close().catch(() => {})
})

function writeTask(home: string, task: string, owner?: string): void {
  const dir = taskDir(home, task)
  mkdirSync(dir, { recursive: true })
  writeFileSync(
    join(dir, 'task.yaml'),
    `id: ${task}\nproject: ${task.split('/')[0]}\nintent_spoken: fix it\ncreated: 2026-12-10T08:00:00.000Z\nparked: false\n${owner ? `for: ${owner}\n` : ''}`,
  )
}

const post = (url: string, token: string, body: unknown, key: string) =>
  fetch(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${token}`,
      'idempotency-key': key,
    },
    body: JSON.stringify(body),
  })

async function team() {
  const home = tmp('tade-server-governance-')
  const server = await Server.open({
    home,
    socket: false,
    journal: { batch: { events: 64, ms: 1 } },
    link: { port: 0 },
  })
  running.push(server)
  await server.team.setMode('u_1', 'team')
  const member = await server.team.accept(
    (await server.team.invite('u_1', { role: 'member' })).secret,
  )
  const other = await server.team.accept(
    (await server.team.invite('u_1', { role: 'member' })).secret,
  )
  const viewer = await server.team.accept(
    (await server.team.invite('u_1', { role: 'viewer' })).secret,
  )
  const tokens: Record<string, string> = {}
  const added: Record<string, AddCall[]> = {}
  for (const user of ['u_1', member.id, other.id, viewer.id]) {
    const device = await server.linked!.enrol(user, {
      key: makeDeviceKey().publicKey,
      label: `${user}'s script`,
      kind: 'local',
    })
    tokens[user] = server.linked!.sessionFor(device.id).token
    // Each one's own Tade, as far as an `add` asks it.
    const theirs: AddCall[] = []
    added[user] = theirs
    const acting = new Proxy({} as WebActing, {
      get: (_, verb: string) => {
        if (verb === 'unlocked') return () => true
        if (verb !== 'add') return async () => ({ did: false, rev: '', said: 'not here' })
        return async (call: AddCall, from: From) => {
          theirs.push(call)
          await server.append({
            type: 'task_created',
            task: `pay/added-${theirs.length}`,
            detail: {
              by: from.how === 'remote' ? `device ${from.device}` : 'you',
              asked: call.asked,
            },
          })
          return { did: true, rev: 'p2', said: 'is in the queue' }
        }
      },
    })
    server.holdActs(user, acting, { task: () => null, project: () => 'p1' })
    server.holdTasks(user, { projects: () => ['pay'], standing: () => null })
  }
  writeTask(home, 'pay/owners')
  writeTask(home, 'pay/members', member.id)
  return {
    server,
    url: `http://127.0.0.1:${server.port}`,
    tokens,
    added,
    member: member.id,
    other: other.id,
    viewer: viewer.id,
  }
}

it('lets only a task’s own requester steer its agent through the API, and no viewer', async () => {
  const { url, tokens, member, other, viewer } = await team()
  const say = (task: string, user: string, key: string) =>
    post(`${url}/api/v1/tasks/${task}/say`, tokens[user]!, { text: 'the backoff is 5 s' }, key)

  // Another member, and a viewer, are refused; a task with no `for` is the owner's.
  const byOther = await say('pay/members', other, 's-0000000001')
  expect(byOther.status).toBe(403)
  expect(((await byOther.json()) as { why: string }).why).toMatch(/only they steer its agent/)
  const byViewer = await say('pay/members', viewer, 's-0000000002')
  expect(byViewer.status).toBe(403)
  expect(((await byViewer.json()) as { why: string }).why).toMatch(/viewer only reads/)
  expect((await say('pay/owners', member, 's-0000000003')).status).toBe(403)

  // Its requester, and the owner on their own, are heard.
  expect((await say('pay/members', member, 's-0000000004')).status).toBe(202)
  expect((await say('pay/owners', 'u_1', 's-0000000005')).status).toBe(202)
})

it('runs no device verb for a viewer or for somebody taken off, from the moment they are', async () => {
  const { server, url, tokens, added, member, viewer } = await team()
  const work = { project: 'pay', prompt: 'make the refund test stop flaking' }
  const add = (user: string, key: string) => post(`${url}/api/v1/tasks`, tokens[user]!, work, key)

  // Over the API its own gate refuses first (`Api.create`, `Team.may`), 403 in
  // its words; the act's gate behind it (`actRefusal`, held in grants.test.ts)
  // still refuses every other verb a device sends. Both, and the verb never runs.
  const byViewer = await add(viewer, 'k-0000000001')
  expect(byViewer.status).toBe(403)
  expect(((await byViewer.json()) as { why: string }).why).toMatch(/may not start work/)
  expect(added[viewer]).toEqual([])

  // A member may, until they are taken off — then the same device runs nothing.
  expect((await add(member, 'k-0000000002')).status).toBe(201)
  expect(added[member]).toHaveLength(1)
  await server.team.disable('u_1', member)
  const after = await add(member, 'k-0000000003')
  expect(after.status).toBe(403)
  expect(((await after.json()) as { why: string }).why).toMatch(/may not start work/)
  expect(added[member]).toHaveLength(1)

  // A role taken down to viewer stops a device at its next act.
  await server.team.enable('u_1', member)
  await server.team.setRole('u_1', member, 'viewer')
  expect((await add(member, 'k-0000000004')).status).toBe(403)
  expect(added[member]).toHaveLength(1)
})
