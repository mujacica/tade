import { spawn } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { statusFaults, statusWords } from '../src/heal.ts'
import type { Said } from '../src/said.ts'
import {
  forgetClaudeStatus,
  getClaudeStatus,
  KNOWN_GOOD_MS,
  READY_STATUS_TTL_MS,
  readyClaudeCommand,
  type StatusTrouble,
  useSpawn,
} from '../vendor/pi-claude-code/claude-cli.ts'

// Claude Code's sign-in check before a turn, against a fake `claude` that is slow, crashes, or
// answers — the check that ended an agent's turn after 1 h 32 m because it did not answer in 20 s
// on a loaded machine and was read as the CLI failing.

const OK = '{"loggedIn":true,"authMethod":"claude.ai","subscriptionType":"max"}'
const OUT = '{"loggedIn":false}'

let dir: string
let calls: string

/** A fake `claude`: each call is counted, then does what `script` says (sh). */
function fake(script: string): Record<string, string> {
  const path = join(dir, 'claude')
  writeFileSync(path, `#!/bin/sh\necho x >> "${calls}"\n${script}\n`)
  chmodSync(path, 0o755)
  return { PI_CLAUDE_CODE_COMMAND: path, PATH: process.env.PATH ?? '', HOME: dir }
}

const asked = () => {
  try {
    return readFileSync(calls, 'utf8').trim().split('\n').filter(Boolean).length
  } catch {
    return 0
  }
}

/** A fake that answers with `out` once the calls before it have done `before`, in order. */
function sequence(...steps: string[]): Record<string, string> {
  const cases = steps.map((step, at) => `  ${at + 1}) ${step} ;;`).join('\n')
  return fake(
    `n=$(wc -l < "${calls}" | tr -d ' ')\ncase $n in\n${cases}\n  *) ${steps.at(-1)} ;;\nesac`,
  )
}

let troubles: StatusTrouble[]
let said: Said[]
let stop: () => void

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'tade-status-'))
  calls = join(dir, 'calls')
  forgetClaudeStatus()
  troubles = []
  said = []
  stop = statusFaults((one) => {
    said.push(one)
    if (one.type === 'harness_fault')
      troubles.push({ healed: one.healed ?? false } as StatusTrouble)
  })
})

afterEach(() => {
  stop()
  forgetClaudeStatus()
  rmSync(dir, { recursive: true, force: true })
})

// Long enough for a fake that answers to answer on a loaded machine; a slow one sleeps far past it.
const quick = { timeoutMs: 3_000, backoffMs: 10 }

describe('the status check says which it was', () => {
  it('a timeout, when it was stopped at its deadline', async () => {
    const status = await getClaudeStatus(fake('sleep 60'), undefined, 1_000)
    expect(status).toMatchObject({ diagnostic: true, timedOut: true, loggedIn: false })
    expect(status.detail).toContain('timed out')
    expect(status.detail).not.toContain('SIGKILL')
  })

  it('the CLI failing by itself, when it was killed by something else', async () => {
    const status = await getClaudeStatus(fake('kill -9 $$'), undefined, 5_000)
    expect(status.diagnostic).toBe(true)
    expect(status.timedOut).toBeUndefined()
    expect(status.detail).toContain('the CLI itself failed')
  })

  it('a real sign-out is neither', async () => {
    const status = await getClaudeStatus(fake(`echo '${OUT}'; exit 1`))
    expect(status).toMatchObject({ loggedIn: false })
    expect(status.diagnostic).toBeUndefined()
  })
})

describe('the whole answer is read', () => {
  it('when some of it arrives after the exit', async () => {
    const stdout = new PassThrough()
    const stderr = new PassThrough()
    const child = Object.assign(new EventEmitter(), {
      stdout,
      stderr,
      exitCode: null as number | null,
      signalCode: null,
    })
    useSpawn((() => {
      setImmediate(() => {
        stdout.write(OK.slice(0, 10))
        child.exitCode = 0
        child.emit('exit', 0, null)
        // A turn of the event loop later, so whoever waited for the exit alone has gone on.
        setImmediate(() => {
          stdout.once('end', () => child.emit('close', 0, null))
          stdout.end(OK.slice(10))
          stderr.end()
        })
      })
      return child
    }) as unknown as typeof spawn)
    try {
      const status = await getClaudeStatus(fake(''))
      expect(status).toMatchObject({ loggedIn: true, plan: 'max' })
      expect(status.diagnostic).toBeUndefined()
    } finally {
      useSpawn(spawn)
    }
  })

  it('without waiting for a child it left holding the output open', async () => {
    const left = join(dir, 'left')
    const env = fake(`sleep 600 &\necho $! > "${left}"\necho '${OK}'`)
    let pid: number | undefined
    try {
      const status = await getClaudeStatus(env)
      pid = Number(readFileSync(left, 'utf8'))
      expect(status).toMatchObject({ loggedIn: true })
      // Still running, so the output never closed: the wait ended by itself.
      expect(() => process.kill(pid as number, 0)).not.toThrow()
    } finally {
      if (pid) process.kill(pid, 'SIGKILL')
    }
  })
})

describe('a turn never dies of a slow status check', () => {
  it('retries a check that timed out, and goes on when one answers', async () => {
    const env = sequence('sleep 60', `echo '${OK}'`)
    await expect(readyClaudeCommand(env, undefined, quick)).resolves.toBe(
      env.PI_CLAUDE_CODE_COMMAND,
    )
    expect(asked()).toBe(2)
    expect(troubles).toEqual([{ healed: true }])
    const words = said.filter((one) => one.type === 'problem')
    expect(words).toHaveLength(1)
    expect(JSON.stringify(words)).toContain('did not answer in time')
  })

  it('goes ahead without it when every attempt fails, and says so unhealed', async () => {
    const env = fake('sleep 60')
    await expect(readyClaudeCommand(env, undefined, { ...quick, attempts: 2 })).resolves.toBe(
      env.PI_CLAUDE_CODE_COMMAND,
    )
    expect(asked()).toBe(2)
    expect(troubles).toEqual([{ healed: false }])
    expect(said.find((one) => one.type === 'harness_fault')).toEqual({
      type: 'harness_fault',
      kind: 'status_check',
      healed: false,
    })
  })

  it('reuses a good answer rather than asking every turn', async () => {
    const env = fake(`echo '${OK}'`)
    for (let turn = 0; turn < 5; turn++) await readyClaudeCommand(env, undefined, quick)
    expect(asked()).toBe(1)
    expect(troubles).toEqual([])
  })

  it('stands on a stale good answer while the check behind it does not answer', async () => {
    let now = 1_000_000
    const clock = { ...quick, now: () => now }
    const env = sequence(`echo '${OK}'`, 'sleep 60')
    await readyClaudeCommand(env, undefined, clock)
    now += READY_STATUS_TTL_MS + 1
    // Answered at once, from what stands; the check goes on beside the turn.
    await expect(readyClaudeCommand(env, undefined, clock)).resolves.toBe(
      env.PI_CLAUDE_CODE_COMMAND,
    )
    // It resolved before the check behind it could have given up, which is a deadline away.
    expect(troubles).toEqual([])
    await until(() => troubles.length === 1)
    expect(troubles).toEqual([{ healed: true }])
  })

  it('still sees a sign-out, from the check behind a standing answer', async () => {
    let now = 1_000_000
    const clock = { ...quick, now: () => now }
    const env = sequence(`echo '${OK}'`, `echo '${OUT}'`)
    await readyClaudeCommand(env, undefined, clock)
    now += READY_STATUS_TTL_MS + 1
    await readyClaudeCommand(env, undefined, clock)
    await until(() => asked() === 2)
    // Once the check behind it has said signed out, nothing stands: the next turn is refused.
    await until(async () => {
      try {
        await readyClaudeCommand(env, undefined, { ...clock, attempts: 1 })
        return false
      } catch (err) {
        return /not logged in/i.test(String(err))
      }
    })
  })

  it('asks again with nothing standing once a good answer is too old', async () => {
    let now = 1_000_000
    const clock = { ...quick, now: () => now }
    const env = fake(`echo '${OK}'`)
    await readyClaudeCommand(env, undefined, clock)
    now += KNOWN_GOOD_MS + 1
    await readyClaudeCommand(env, undefined, clock)
    expect(asked()).toBe(2)
  })

  it('fails a turn on a real sign-out, without retrying it', async () => {
    const env = fake(`echo '${OUT}'`)
    await expect(readyClaudeCommand(env, undefined, quick)).rejects.toThrow(/not logged in/i)
    expect(asked()).toBe(1)
    expect(troubles).toEqual([])
  })
})

describe('what is said', () => {
  it('says each kind of trouble once, and declares every one', async () => {
    const env = fake('sleep 60')
    await readyClaudeCommand(env, undefined, { ...quick, attempts: 1 })
    await readyClaudeCommand(env, undefined, { ...quick, attempts: 1 })
    expect(said.filter((one) => one.type === 'harness_fault')).toHaveLength(2)
    expect(said.filter((one) => one.type === 'problem')).toHaveLength(1)
  })

  it('in words that tell a timeout from a failure', () => {
    const base = { healed: true, attempts: 2, detail: '' }
    expect(statusWords({ ...base, timedOut: true })).toContain('did not answer in time')
    expect(statusWords({ ...base, timedOut: false })).toContain('failed by itself')
    expect(statusWords({ ...base, healed: false, timedOut: true })).toContain('2 times running')
  })
})

async function until(ok: () => boolean | Promise<boolean>, ms = 15_000): Promise<void> {
  const deadline = Date.now() + ms
  while (!(await ok())) {
    if (Date.now() > deadline) throw new Error('never happened')
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}
