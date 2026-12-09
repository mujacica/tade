import { spawn, spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import type { AddressInfo, Server } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { EventInput } from '@tade/core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { boxEnv } from '../src/env.ts'
import { EgressProxy } from '../src/proxy.ts'
import { relay } from '../src/relay.ts'
import { ROUTES, withUpstreams } from '../src/routes.ts'
import { type AnthropicFake, fakeAnthropic } from './fakes/anthropic.ts'
import { fakeOpenRouter, type OpenRouterFake } from './fakes/openrouter.ts'

// An unmodified harness binary, through the relay a box runs and the proxy,
// against the fakes — never a real key or subscription. Where a harness is not
// installed here its case says so and is skipped; Codex and pi are named in
// the task's leftovers until a machine running this suite has them.

const KEY = 'sk-ant-api03-FAKE-harness'
const OR_KEY = 'sk-or-v1-FAKE-harness'
const claude = spawnSync('claude', ['--version'], { encoding: 'utf8' })
const noClaude = claude.status === 0 ? '' : 'Claude Code is not installed here'

const dir = mkdtempSync(join(tmpdir(), 'tade-harness-'))
const lines: EventInput[] = []
let anthropic: AnthropicFake
let openrouter: OpenRouterFake
let proxy: EgressProxy
let inBox: Server
let port: number

beforeAll(async () => {
  anthropic = await fakeAnthropic({ key: KEY, reply: 'ok from the fake' })
  openrouter = await fakeOpenRouter({ key: OR_KEY, reply: 'ok from the fake router' })
  proxy = new EgressProxy({
    routes: withUpstreams(ROUTES, { anthropic: anthropic.url, openrouter: openrouter.url }),
    secret: (name) => ({ anthropic: KEY, openrouter: OR_KEY })[name],
    record: (line) => lines.push(line),
    events: () => [],
  })
  const socket = join(dir, 'box.sock')
  await proxy.open({
    socket,
    task: 'tade/harness',
    person: null,
    harness: 'claude-code',
    routes: ['anthropic', 'openrouter'],
    allow: [],
  })
  inBox = await relay(socket, 0)
  port = (inBox.address() as AddressInfo).port
})

afterAll(async () => {
  inBox?.close()
  await proxy?.closeAll()
  await anthropic?.close()
  await openrouter?.close()
  rmSync(dir, { recursive: true, force: true })
})

/** `claude -p` with a home of its own — no sign-in, no settings of the person's — and the box's environment. */
function runClaude(
  route: 'anthropic' | 'openrouter',
): Promise<{ code: number | null; out: string; err: string }> {
  const home = mkdtempSync(join(dir, 'home-'))
  const env = {
    PATH: process.env.PATH ?? '',
    HOME: home,
    CLAUDE_CONFIG_DIR: join(home, '.claude'),
    ...boxEnv({ route: { kind: route }, port }),
  }
  return new Promise((resolve) => {
    const child = spawn(
      'claude',
      [
        '-p',
        'say ok',
        '--model',
        route === 'anthropic' ? 'claude-sonnet-5-5' : 'anthropic/claude-sonnet-5.5',
        '--max-turns',
        '1',
      ],
      {
        cwd: home,
        env,
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    )
    let out = ''
    let err = ''
    child.stdout.on('data', (c: Buffer) => {
      out += c
    })
    child.stderr.on('data', (c: Buffer) => {
      err += c
    })
    const timer = setTimeout(() => child.kill('SIGKILL'), 90_000)
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve({ code, out, err })
    })
  })
}

describe('an unmodified Claude Code through the proxy', () => {
  it('reaches the Anthropic fake with the real key attached, and every call is one usage row', async (ctx) => {
    if (noClaude) ctx.skip(noClaude)
    const before = anthropic.heard.length
    const ran = await runClaude('anthropic')
    expect(ran.out, ran.err).toContain('ok from the fake')
    const heard = anthropic.heard.slice(before).filter((h) => h.path.startsWith('/v1/messages'))
    expect(heard.length).toBeGreaterThan(0)
    for (const h of heard) {
      expect(h.headers['x-api-key']).toBe(KEY)
      expect(JSON.stringify(h.headers)).not.toContain('placeholder')
    }
    const calls = heard.filter((h) => !h.path.includes('count_tokens'))
    expect(lines.filter((l) => l.type === 'usage' && l.detail?.route === 'anthropic')).toHaveLength(
      calls.length,
    )
  }, 120_000)

  it('reaches the OpenRouter fake by OpenRouter’s own instructions, with the session as a header', async (ctx) => {
    if (noClaude) ctx.skip(noClaude)
    const before = openrouter.heard.length
    const ran = await runClaude('openrouter')
    expect(ran.out, ran.err).toContain('ok from the fake router')
    const heard = openrouter.heard.slice(before)
    expect(heard.length).toBeGreaterThan(0)
    for (const h of heard) {
      expect(h.headers.authorization).toBe(`Bearer ${OR_KEY}`)
      expect(h.headers['x-session-id']).toBe('tade/harness')
    }
  }, 120_000)
})
