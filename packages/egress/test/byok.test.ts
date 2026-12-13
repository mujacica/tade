import { mkdtempSync, rmSync } from 'node:fs'
import http from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { keyFor, wantingFor } from '../src/credentials.ts'
import { EgressProxy } from '../src/proxy.ts'
import { ROUTES, withUpstreams } from '../src/routes.ts'
import { fakeAnthropic } from './fakes/anthropic.ts'

// A person's own key (BYOK, design §7.1, §7.3): kept as `<credential>:<id>`,
// attached for work that person asked for, the team's key for everybody
// else's, and the owner's work on the team's alone. Fakes only.

const TEAM = 'sk-ant-api03-FAKE-team'
const BEAS = 'sk-ant-api03-FAKE-bea'
const dir = mkdtempSync(join(tmpdir(), 'tade-byok-'))
let fake: Awaited<ReturnType<typeof fakeAnthropic>>

beforeAll(async () => {
  fake = await fakeAnthropic({ key: BEAS })
})
afterAll(async () => {
  await fake.close()
  rmSync(dir, { recursive: true, force: true })
})

it('reads a person’s own key before the team’s, and the owner the team’s alone', () => {
  const held: Record<string, string> = { anthropic: TEAM, 'anthropic:u_2': BEAS }
  const secret = (name: string) => held[name]
  expect(keyFor('anthropic', 'u_2', secret)).toBe(BEAS)
  expect(keyFor('anthropic', 'u_3', secret)).toBe(TEAM)
  expect(keyFor('anthropic', null, secret)).toBe(TEAM)
  // Somebody's own key is nobody else's, and never the owner's.
  const onlyBeas = (name: string) => ({ 'anthropic:u_2': BEAS })[name]
  expect(keyFor('anthropic', 'u_3', onlyBeas)).toBeUndefined()
  expect(keyFor('anthropic', null, onlyBeas)).toBeUndefined()
})

it('wants nothing for a person whose own key is held, and a key for anybody else', () => {
  const secret = (name: string) => ({ 'anthropic:u_2': BEAS })[name]
  expect(wantingFor({ kind: 'anthropic' }, 'u_2', secret)).toBeNull()
  expect(wantingFor({ kind: 'anthropic' }, 'u_3', secret)?.says).toBe(
    'the anthropic route has no key on this node',
  )
  expect(wantingFor({ kind: 'anthropic' }, null, secret)).not.toBeNull()
})

function post(socket: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        socketPath: socket,
        method: 'POST',
        path: '/anthropic/v1/messages',
        headers: {
          'content-type': 'application/json',
          'x-api-key': 'tade-egress-placeholder',
          'anthropic-version': '2023-06-01',
        },
      },
      (res) => {
        res.resume()
        res.on('end', () => resolve(res.statusCode ?? 0))
      },
    )
    req.on('error', reject)
    req.end(
      JSON.stringify({
        model: 'claude-sonnet-5-5',
        max_tokens: 8,
        messages: [{ role: 'user', content: 'say ok' }],
      }),
    )
  })
}

it('attaches a member’s own key to their box’s calls, and the team’s to another’s', async () => {
  const held: Record<string, string> = { anthropic: TEAM, 'anthropic:u_2': BEAS }
  const proxy = new EgressProxy({
    routes: withUpstreams(ROUTES, { anthropic: fake.url }),
    secret: (name) => held[name],
    record: () => {},
    events: () => [],
  })
  const box = (person: string, n: number) => ({
    socket: join(dir, `box-${n}.sock`),
    task: `tade/byok-${n}`,
    person,
    harness: 'claude-code',
    routes: ['anthropic'],
    allow: [],
  })
  const beas = box('u_2', 1)
  const others = box('u_3', 2)
  await proxy.open(beas)
  await proxy.open(others)
  try {
    expect(await post(beas.socket)).toBe(200)
    expect(fake.heard.at(-1)?.headers['x-api-key']).toBe(BEAS)
    // The fake lets in Bea's key alone: the team's, attached for u_3, is refused upstream.
    expect(await post(others.socket)).toBe(401)
    expect(fake.heard.at(-1)?.headers['x-api-key']).toBe(TEAM)
  } finally {
    await proxy.closeAll()
  }
})
