import { execFileSync, spawn } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { lastingNode } from '@tade/core'
import type { WorkerSignal } from '@tade/harnesses-core'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { PiAdapter, piBinary, runSocket, sessionIdFor } from '../src/adapter.ts'
import { describeToolCall, writesOf } from '../src/tade.ts'

/** Processes whose command line carries this mark, by pid. */
function running(mark: string): number[] {
  const listed = execFileSync('ps', ['-ax', '-o', 'pid=,command='], { encoding: 'utf8' })
  return listed
    .split('\n')
    .filter((line) => line.includes(mark) && !line.includes(' ps -ax'))
    .map((line) => Number(line.trim().split(/\s+/)[0]))
    .filter((pid) => Number.isInteger(pid))
}

async function until(check: () => boolean | Promise<boolean>, timeout = 20_000): Promise<void> {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    if (await check()) return
    await new Promise((r) => setTimeout(r, 25))
  }
  throw new Error('timed out')
}

// These run the real pi binary. No model is configured, so nothing reaches an
// LLM: what is under test is that pi loads the Tade extension, the extension
// reaches the supervision socket, and the adapter speaks pi's RPC protocol.

describe('PiAdapter', () => {
  let adapter: PiAdapter | null = null

  afterEach(async () => {
    await adapter?.shutdown()
    adapter = null
  })

  it('does not outlive Tade, even when Tade is killed outright', async () => {
    const mark = `tade-orphan-pi-${process.pid}-${Date.now()}`
    const runDir = tmp('tade-pi-orphan-')
    const script = join(runDir, 'parent.ts')
    // A stand-in for Tade: it starts the one Tade draws itself, and then sits
    // there as a window does. Nothing of its own runs after a SIGKILL.
    writeFileSync(
      script,
      [
        `import { PiAdapter } from '${fileURLToPath(new URL('../src/adapter.ts', import.meta.url))}'`,
        `const adapter = new PiAdapter({ runDir: '${runDir}', supervise: false, args: ['--append-system-prompt', '${mark}'] })`,
        `await adapter.start({ run: 'orchestrator', task: 'tade/${mark}', cwd: '${runDir}', prompt: '' })`,
        `setInterval(() => {}, 1000)`,
      ].join('\n'),
    )
    const parent = spawn(process.execPath, [script], { stdio: 'ignore' })
    try {
      await until(() => running(mark).length > 0)
      process.kill(parent.pid ?? 0, 'SIGKILL')
      await until(() => running(mark).length === 0)
      expect(running(mark)).toEqual([])
    } finally {
      for (const pid of running(mark)) {
        try {
          process.kill(pid, 'SIGKILL')
        } catch {
          // already gone
        }
      }
    }
  }, 60_000)

  it('says how its sign-in goes with no browser here, and keeps a Claude subscription out of it', () => {
    const one = new PiAdapter({ runDir: tmp('tade-pi-') })
    const server = one.signIn({ browser: false })
    expect(server.launch).toEqual(one.signIn({ browser: true }).launch)
    expect(server.how).toContain('open on any device')
    expect(server.how).toContain('A Claude subscription belongs in Claude Code')
  })

  it('ships a pi binary', () => {
    expect(existsSync(piBinary())).toBe(true)
  })

  it('starts pi itself, wrapped in nothing', () => {
    adapter = new PiAdapter({ runDir: tmp('tade-pi-') })
    const launch = adapter.launchSpec({ run: 'r1', task: 'app/t', cwd: '/wt/t', prompt: '' })
    expect(launch.command).toBe(lastingNode())
  })

  it('keeps the opening instruction out of the line that comes back to a session', () => {
    adapter = new PiAdapter({ runDir: tmp('tade-pi-') })
    const launch = adapter.launchSpec({
      run: 'r1',
      task: 'app/refunds',
      cwd: '/wt/refunds',
      prompt: 'fix the double charge',
    })
    // Said once, on its own, so nothing that relaunches from what was written
    // down can say it again.
    expect(launch.opening).toEqual(['fix the double charge'])
    expect(launch.args).not.toContain('fix the double charge')
    // And that line is the one that continues the conversation: same session.
    expect(launch.args).toContain('--session-id')
    expect(launch.args).toContain(sessionIdFor('app/refunds'))

    // Nothing to say, nothing appended: reopening looks exactly like this.
    const again = adapter.launchSpec({
      run: 'r1',
      task: 'app/refunds',
      cwd: '/wt/refunds',
      prompt: '',
    })
    expect(again.opening).toBeUndefined()
    expect(again.args).toEqual(launch.args)
  })

  it('starts pi with the Tade extension attached and the run supervised', async () => {
    const runDir = tmp('tade-pi-')
    adapter = new PiAdapter({ runDir })
    const signals: WorkerSignal[] = []
    // Subscribing before start: the first signals arrive while it is running.
    adapter.onSignal('r1', (s) => signals.push(s))

    const handle = await adapter.start({
      run: 'r1',
      task: 'app/t',
      cwd: tmp('tade-work-'),
      prompt: '',
    })

    expect(handle).toMatchObject({ run: 'r1', task: 'app/t' })
    // `started` only arrives if pi loaded our extension and it dialled back.
    await until(() => signals.some((s) => s.type === 'started'))
    expect(existsSync(runSocket(runDir, 'r1'))).toBe(true)
    // get_state answered during start, so the RPC framing round-trips.
    expect(handle.sessionId === null || typeof handle.sessionId === 'string').toBe(true)
    expect((await adapter.list()).map((h) => h.run)).toEqual(['r1'])
  }, 60_000)

  it('stop() shuts the agent down and cleans up its socket', async () => {
    const runDir = tmp('tade-pi-')
    adapter = new PiAdapter({ runDir })
    const signals: WorkerSignal[] = []
    adapter.onSignal('r2', (s) => signals.push(s))
    await adapter.start({ run: 'r2', task: 'app/t', cwd: tmp('tade-work-'), prompt: '' })
    await until(() => signals.some((s) => s.type === 'started'))

    await adapter.stop('r2')
    expect(await adapter.list()).toEqual([])
    await until(() => !existsSync(runSocket(runDir, 'r2')))
  }, 60_000)

  it('rejects commands for an unknown run instead of hanging', async () => {
    adapter = new PiAdapter({ runDir: tmp('tade-pi-') })
    await expect(adapter.prompt('ghost', 'hello')).rejects.toThrow(/no such run/)
  })
})

describe('describeToolCall', () => {
  const call = (toolName: string, input: Record<string, unknown>) => ({
    toolCallId: 'c1',
    toolName,
    input,
  })

  it('quotes the exact command for bash, which is what gets read back', () => {
    expect(describeToolCall(call('bash', { command: 'git push --force origin main' }))).toBe(
      'bash: git push --force origin main',
    )
  })

  it('names the file for edits and writes', () => {
    expect(describeToolCall(call('write', { path: 'src/app.ts' }))).toBe('write src/app.ts')
  })

  it('collapses whitespace and truncates runaway input', () => {
    const summary = describeToolCall(call('bash', { command: `echo ${'x'.repeat(400)}` }))
    expect(summary.length).toBeLessThanOrEqual(126)
    expect(summary).toMatch(/…$/)
  })

  it('falls back to the arguments for unknown tools', () => {
    expect(describeToolCall(call('deploy', { env: 'prod' }))).toBe('deploy {"env":"prod"}')
  })

  it('says which files its editing tools write, and nothing for any other', () => {
    expect(writesOf(call('edit', { path: 'src/app.ts' }))).toEqual(['src/app.ts'])
    expect(writesOf(call('write', { file_path: '/repo/new.ts' }))).toEqual(['/repo/new.ts'])
    expect(writesOf(call('read', { path: 'src/app.ts' }))).toEqual([])
    expect(writesOf(call('bash', { command: 'echo > x' }))).toEqual([])
  })
})

describe('a character cut between two pieces of what pi writes', () => {
  let adapter: PiAdapter | null = null
  afterEach(async () => {
    await adapter?.shutdown()
    adapter = null
  })

  /** A pi that runs `body` as a Node program, with `cut(stream, text)` writing `text` in two pieces through its é. */
  const fakePi = (body: string[]): string => {
    const bin = join(tmp('tade-pi-bytes-'), 'pi.js')
    writeFileSync(
      bin,
      [
        'const cut = (stream, text, then = () => {}) => {',
        '  const bytes = Buffer.from(text)',
        '  const at = bytes.indexOf(0xa9)',
        '  stream.write(bytes.subarray(0, at))',
        '  setTimeout(() => { stream.write(bytes.subarray(at)); then() }, 20)',
        '}',
        ...body,
      ].join('\n'),
    )
    return bin
  }

  it('is one character in what it answered', async () => {
    const bin = fakePi([
      "process.stdin.on('data', (chunk) => {",
      '  const asked = JSON.parse(String(chunk).split("\\n")[0])',
      "  const answer = { type: 'response', id: asked.id, command: asked.type, success: true, data: { sessionId: 'café-1' } }",
      "  cut(process.stdout, JSON.stringify(answer) + '\\n')",
      '})',
    ])
    adapter = new PiAdapter({ runDir: tmp('tade-pi-'), supervise: false, bin })
    const handle = await adapter.start({
      run: 'r1',
      task: 'app/t',
      cwd: tmp('tade-work-'),
      prompt: '',
    })
    expect(handle.sessionId).toBe('café-1')
  })

  // A window that closes while the orchestrator is still starting stops it
  // under its start. `stop` lets go of the child, so its exit may never be
  // heard — here it outlives the SIGTERM, as a pi busy loading can — and the
  // `get_state` the start waits on has to be answered by the stop itself.
  it('settles a start that is stopped before pi answered, whether or not pi has exited', async () => {
    const dir = tmp('tade-pi-deaf-')
    const pidFile = join(dir, 'pid')
    const bin = fakePi([
      `require('node:fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid))`,
      "process.on('SIGTERM', () => {})",
      "process.stdin.on('data', () => {})",
      'setInterval(() => {}, 1_000)',
    ])
    adapter = new PiAdapter({ runDir: tmp('tade-pi-'), supervise: false, bin })
    const starting = adapter.start({ run: 'r1', task: 'app/t', cwd: dir, prompt: '' })
    try {
      await until(() => existsSync(pidFile))
      await adapter.stop('r1')
      // Inside this worker the RPC's own 15 s deadline would answer it at last;
      // in a closing Tade nothing is left to keep the process open until then.
      // So the stop has to have answered it, long before that deadline.
      const deadline = new Promise<'still waiting'>((done) => {
        setTimeout(() => done('still waiting'), 5_000).unref()
      })
      expect(await Promise.race([starting.then(() => 'settled' as const), deadline])).toBe(
        'settled',
      )
      await expect(starting).resolves.toMatchObject({ run: 'r1', sessionId: null })
    } finally {
      if (existsSync(pidFile)) {
        try {
          process.kill(Number(readFileSync(pidFile, 'utf8')), 'SIGKILL')
        } catch {
          // already gone
        }
      }
    }
  })

  it('is one character in why it ended', async () => {
    const bin = fakePi([
      "cut(process.stderr, 'Error: no café\\n', () => setTimeout(() => process.exit(2), 100))",
      'setInterval(() => {}, 1_000)',
    ])
    adapter = new PiAdapter({ runDir: tmp('tade-pi-'), supervise: false, bin })
    const signals: WorkerSignal[] = []
    adapter.onSignal('r1', (signal) => signals.push(signal))
    await adapter.start({ run: 'r1', task: 'app/t', cwd: tmp('tade-work-'), prompt: '' })
    await until(() => signals.some((signal) => signal.type === 'failed'))
    expect(signals.find((signal) => signal.type === 'failed')).toMatchObject({ error: 'no café' })
  })
})

describe('a compaction pi did by itself', () => {
  let adapter: PiAdapter | null = null
  afterEach(async () => {
    await adapter?.shutdown()
    adapter = null
  })

  it('is said as compacted once it left a summary, and not when it was aborted or failed', async () => {
    const bin = join(tmp('tade-pi-compacts-'), 'pi.js')
    const said = (event: Record<string, unknown>) =>
      `process.stdout.write(${JSON.stringify(`${JSON.stringify(event)}\n`)})`
    writeFileSync(
      bin,
      [
        "process.stdin.on('data', (chunk) => {",
        '  const asked = JSON.parse(String(chunk).split("\\n")[0])',
        "  process.stdout.write(JSON.stringify({ type: 'response', id: asked.id, command: asked.type, success: true, data: { sessionId: 's-1' } }) + '\\n')",
        '  if (globalThis.once) return',
        '  globalThis.once = true',
        '  setTimeout(() => {',
        `    ${said({ type: 'compaction_end', reason: 'threshold', result: undefined, aborted: true, willRetry: false })}`,
        `    ${said({ type: 'compaction_end', reason: 'overflow', result: undefined, aborted: false, willRetry: false, errorMessage: 'Not enough messages' })}`,
        `    ${said({ type: 'compaction_end', reason: 'threshold', result: { summary: 'what happened', usage: null }, aborted: false, willRetry: false })}`,
        `    ${said({ type: 'agent_settled' })}`,
        '  }, 20)',
        '})',
        'setInterval(() => {}, 1_000)',
      ].join('\n'),
    )
    adapter = new PiAdapter({ runDir: tmp('tade-pi-'), supervise: false, bin })
    const signals: WorkerSignal[] = []
    adapter.onSignal('r1', (signal) => signals.push(signal))
    await adapter.start({ run: 'r1', task: 'app/t', cwd: tmp('tade-work-'), prompt: '' })
    await until(() => signals.some((signal) => signal.type === 'idle'))
    expect(signals.filter((signal) => signal.type === 'compacted')).toHaveLength(1)
  })
})
