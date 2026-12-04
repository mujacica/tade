import { spawn } from 'node:child_process'
import { existsSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:net'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { HOOK_PATH } from '../src/adapter.ts'
import { missedPath } from '../src/missed.ts'

// The hook Codex runs for every event of every agent (`hook.mjs`): plain
// JavaScript that asks the run's socket itself rather than through `ask.ts`,
// so that the common case never loads Node's type stripper or a module of
// ours. Two copies of one question can drift, so every way the window can
// answer is put to both, and what the hook does is held to what `ask.ts`
// says happened: told nothing back unless it was heard, and what nobody heard
// left for the window that comes back (`missed.ts`).

const dirs: string[] = []
const servers: Server[] = []

afterEach(async () => {
  for (const server of servers.splice(0)) await new Promise((done) => server.close(done))
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
  delete process.env.TADE_RUN_SOCKET
  vi.resetModules()
})

/** A run's socket whose window answers every question with `answer`, or hangs up on `null`. */
async function socketAnswering(answer: string | null | 'absent'): Promise<string> {
  const dir = tmp('tade-codex-hook-')
  dirs.push(dir)
  const path = join(dir, 'c.sock')
  if (answer === 'absent') return path
  const server = createServer((socket) => {
    socket.setEncoding('utf8')
    socket.on('error', () => {})
    socket.on('data', () => (answer === null ? socket.end() : socket.write(answer)))
  })
  servers.push(server)
  await new Promise<void>((done) => server.listen(path, done))
  return path
}

function hook(
  event: unknown,
  env: Record<string, string>,
  opts: { script?: string; noTypeScript?: boolean } = {},
): Promise<{ stdout: string; stderr: string; code: number | null }> {
  const args = [
    ...(opts.noTypeScript ? ['--no-experimental-strip-types'] : []),
    opts.script ?? HOOK_PATH,
  ]
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, { env: { ...process.env, ...env } })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8')
    })
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8')
    })
    child.on('exit', (code) => resolve({ stdout, stderr, code }))
    child.stdin.end(JSON.stringify(event))
  })
}

const STOP = { hook_event_name: 'Stop', reason: 'end_turn', last_assistant_message: 'done' }

describe('the hook asks as ask.ts asks', () => {
  const answers: [string, string | null | 'absent'][] = [
    ['an answer to say back', '{"output":{"decision":"block"}}\n'],
    ['an answer of nothing', '{"output":null}\n'],
    ['a window with nobody to hear it', '{"unheard":true}\n'],
    ['an answer that is not JSON', 'not json\n'],
    ['a window that hangs up unanswering', null],
    ['nobody listening', 'absent'],
  ]
  for (const [what, answer] of answers) {
    it(`agrees on ${what}`, async () => {
      const socket = await socketAnswering(answer)
      process.env.TADE_RUN_SOCKET = socket
      vi.resetModules()
      const { reach } = await import('../src/ask.ts')
      const { reply, reached } = await reach({ kind: 'hook', event: STOP }, 2_000)
      rmSync(missedPath(socket), { force: true })

      const ran = await hook(STOP, { TADE_RUN_SOCKET: socket })
      expect(ran.code).toBe(0)
      const output = (reply as { output?: unknown } | null)?.output
      expect(ran.stdout).toBe(output && typeof output === 'object' ? JSON.stringify(output) : '')
      expect(existsSync(missedPath(socket))).toBe(!reached)
    })
  }
})

describe('what a hook costs', () => {
  it('loads no TypeScript while Tade is there to hear it', async () => {
    // Node refuses a `.ts` module outright with stripping off, so a hook that
    // reached for one on its common path would fail here rather than only
    // costing what it did before.
    const socket = await socketAnswering('{"output":null}\n')
    for (const event of [
      { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'ls' } },
      { hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_use_id: 't1' },
      STOP,
    ]) {
      expect(await hook(event, { TADE_RUN_SOCKET: socket }, { noTypeScript: true })).toEqual({
        stdout: '',
        stderr: '',
        code: 0,
      })
    }
  })

  it('still refuses a held call with Tade away when what it would load next cannot load', async () => {
    const socket = await socketAnswering('absent')
    const ran = await hook(
      { hook_event_name: 'PreToolUse', tool_name: 'Bash' },
      { TADE_RUN_SOCKET: socket, TADE_APPROVALS: 'policy' },
      { noTypeScript: true },
    )
    expect(ran.code).toBe(0)
    expect(JSON.parse(ran.stdout).hookSpecificOutput.permissionDecision).toBe('deny')
    expect(ran.stderr).toContain('could not keep what this hook had to say')
  })

  it('carries on with a held call Tade answered with nothing, which Codex reads as allowed', async () => {
    const socket = await socketAnswering('{"output":null}\n')
    const ran = await hook(
      { hook_event_name: 'PreToolUse', tool_name: 'Bash' },
      { TADE_RUN_SOCKET: socket, TADE_APPROVALS: 'policy' },
      { noTypeScript: true },
    )
    expect(ran).toEqual({ stdout: '', stderr: '', code: 0 })
  })

  it('is still run through hook.ts, for agents launched before it moved', async () => {
    const socket = await socketAnswering('{"output":{"continue":true}}\n')
    const ran = await hook(
      { hook_event_name: 'PostToolUse' },
      { TADE_RUN_SOCKET: socket },
      { script: join(HOOK_PATH, '..', 'hook.ts') },
    )
    expect(ran).toEqual({ stdout: '{"continue":true}', stderr: '', code: 0 })
  })
})
