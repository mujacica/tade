import { execFileSync } from 'node:child_process'
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { until } from '@tade/drivers-core/conformance'
import type { WorkerSignal } from '@tade/harnesses-core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { type FakeAnthropic, startFakeAnthropic } from '../../../../test/fixtures/fake-anthropic.ts'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { ClaudeAdapter } from '../src/adapter.ts'
import { SpendRead, sessionIdFor } from '../src/transcript.ts'

// A conversation started again after its process left a command running in
// the background: Claude Code is told that the command stopped, and ends an
// empty turn over it before it begins on what was said (2.1.326 to 2.1.335).
// That end was taken for the end of the answer, which read "The orchestrator
// finished without saying anything" to a person whose answer was being written.

const RUN = 'tade/orchestrator-resumed/run'
const TASK = 'tade/orchestrator-resumed'

/** A `claude` that ends such an empty turn as it starts, and answers what it is told a moment later. */
function fakeClaude(): string {
  const bin = join(tmp('tade-claude-resumed-'), 'claude')
  const told = { type: 'result', subtype: 'success', is_error: false, result: '', num_turns: 0 }
  const init = { type: 'system', subtype: 'init', model: 'claude-fake', session_id: 'same' }
  writeFileSync(
    bin,
    [
      '#!/usr/bin/env node',
      "if (process.argv[2] === '--help') process.exit(0)",
      'const say = (event) => process.stdout.write(JSON.stringify(event) + "\\n")',
      `const empty = () => { say(${JSON.stringify(init)}); say(${JSON.stringify({ ...told, origin: { kind: 'task-notification' } })}) }`,
      'const alone = setTimeout(empty, 300)',
      "process.stdin.on('data', (chunk) => {",
      '  clearTimeout(alone)',
      '  empty()',
      `  setTimeout(() => { say(${JSON.stringify(init)}); say({ type: 'assistant', message: { content: [{ type: 'text', text: 'Booked.' }] } }); say(${JSON.stringify({ ...told, result: 'Booked.', num_turns: 1 })}) }, 50)`,
      '})',
      '',
    ].join('\n'),
  )
  chmodSync(bin, 0o755)
  return bin
}

const saysIn = (signals: readonly WorkerSignal[]) =>
  signals.flatMap((one) =>
    one.type === 'message'
      ? [one.text]
      : ['idle', 'turn_done'].includes(one.type)
        ? [one.type]
        : [],
  )

describe('a conversation started again while a background command was running', () => {
  let adapter: ClaudeAdapter | null = null
  let model: FakeAnthropic | null = null
  afterEach(async () => {
    await adapter?.shutdown()
    await model?.close()
  })

  async function started(): Promise<{ one: ClaudeAdapter; signals: WorkerSignal[] }> {
    const one = new ClaudeAdapter({
      bin: fakeClaude(),
      runDir: tmp('tcc-resumed-'),
      configDir: tmp('tade-claude-resumed-account-'),
    })
    adapter = one
    const signals: WorkerSignal[] = []
    one.onSignal(RUN, (signal) => signals.push(signal))
    await one.start({ run: RUN, task: TASK, cwd: tmp('tade-claude-resumed-work-'), prompt: '' })
    return { one, signals }
  }

  it('ends the turn only where what was said has been answered', async () => {
    const { one, signals } = await started()
    await one.prompt(RUN, 'forward it to whatsapp')
    await until(() => signals.some((one) => one.type === 'idle'), { timeout: 10_000 })
    expect(saysIn(signals)).toEqual(['Booked.', 'turn_done', 'idle'])
  })

  it('ends nobody’s turn where nothing was said, and answers what is said after', async () => {
    const { one, signals } = await started()
    await until(() => signals.some((one) => one.type === 'turn_started'), { timeout: 10_000 })
    expect(saysIn(signals)).toEqual([])
    await one.prompt(RUN, 'forward it to whatsapp')
    await until(() => signals.some((one) => one.type === 'idle'), { timeout: 10_000 })
    expect(saysIn(signals)).toEqual(['Booked.', 'turn_done', 'idle'])
  })

  // 750 MB of it was read through at every change of machines, for a sum nobody asked for.
  it('is started again without its record being counted', async () => {
    const account = tmp('tade-claude-uncounted-account-')
    mkdirSync(join(account, 'projects', 'here'), { recursive: true })
    const said = { type: 'user', uuid: 'a', message: { role: 'user', content: 'hi' } }
    const record = join(account, 'projects', 'here', `${sessionIdFor(TASK)}.jsonl`)
    writeFileSync(record, `${JSON.stringify(said)}\n`)
    const looked = vi.spyOn(SpendRead.prototype, 'look')
    const one = new ClaudeAdapter({
      bin: fakeClaude(),
      runDir: tmp('tcc-resumed-'),
      configDir: account,
    })
    adapter = one
    const signals: WorkerSignal[] = []
    one.onSignal(RUN, (signal) => signals.push(signal))
    const cwd = tmp('tade-claude-uncounted-work-')
    await one.start({ run: RUN, task: TASK, cwd, prompt: '' })
    await one.conversation.reload(RUN)
    await one.prompt(RUN, 'forward it to whatsapp')
    await until(() => signals.some((one) => one.type === 'idle'), { timeout: 10_000 })
    expect(saysIn(signals)).toEqual(['Booked.', 'turn_done', 'idle'])
    expect(looked).not.toHaveBeenCalled()
    looked.mockRestore()
  })

  // Nobody is kept from reading a file as root.
  it.skipIf(process.getuid?.() === 0)(
    'says in words that the end of its record cannot be read, writes nothing to it, and starts',
    async () => {
      const account = tmp('tade-claude-unread-account-')
      mkdirSync(join(account, 'projects', 'here'), { recursive: true })
      const record = join(account, 'projects', 'here', `${sessionIdFor(TASK)}.jsonl`)
      const taken = 'what happened on another machine'
      const lines = [
        { type: 'user', uuid: 'a', message: { role: 'user', content: 'hi' } },
        { type: 'last-prompt', lastPrompt: taken, leafUuid: 'a' },
        { type: 'last-prompt', lastPrompt: 'hi', leafUuid: 'b' },
      ]
      const text = lines.map((line) => `${JSON.stringify(line)}\n`).join('')
      writeFileSync(record, text)
      // Written to it could be: only the reading fails.
      chmodSync(record, 0o200)
      const warned: string[] = []
      const one = new ClaudeAdapter({
        bin: fakeClaude(),
        runDir: tmp('tcc-resumed-'),
        configDir: account,
        onWarning: (message) => warned.push(message),
      })
      adapter = one
      const signals: WorkerSignal[] = []
      one.onSignal(RUN, (signal) => signals.push(signal))
      await one.start({ run: RUN, task: TASK, cwd: tmp('tade-claude-unread-work-'), prompt: '' })
      await one.prompt(RUN, 'forward it to whatsapp')
      await until(() => signals.some((one) => one.type === 'idle'), { timeout: 10_000 })
      chmodSync(record, 0o600)
      expect(warned.filter((said) => said.includes('it may go on from before'))).toEqual([
        expect.stringMatching(/^the end of the conversation could not be read, .*EACCES/),
      ])
      expect(readFileSync(record, 'utf8')).toBe(text)
      expect(saysIn(signals)).toEqual(['Booked.', 'turn_done', 'idle'])
    },
  )

  it.runIf(installed())(
    'is answered by the claude here before its turn ends',
    async () => {
      model = await startFakeAnthropic({
        tool: { name: 'Bash', input: { command: 'sleep 60', run_in_background: true } },
        finalText: 'Booked.',
      })
      const account = tmp('tade-claude-resumed-real-')
      writeFileSync(`${account}/settings.json`, JSON.stringify({ apiKeyHelper: 'echo sk-fake' }))
      writeFileSync(`${account}/.claude.json`, JSON.stringify({ hasCompletedOnboarding: true }))
      const cwd = await realpath(tmp('tade-claude-resumed-real-work-'))
      const one = new ClaudeAdapter({ runDir: tmp('tcc-resumed-'), configDir: account })
      adapter = one
      const signals: WorkerSignal[] = []
      one.onSignal(RUN, (signal) => signals.push(signal))
      const env = { ANTHROPIC_BASE_URL: model.url, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' }
      await one.start({ run: RUN, task: TASK, cwd, prompt: '', env })
      await one.prompt(RUN, 'wait for the checks')
      await until(() => signals.some((one) => one.type === 'idle'), { timeout: 60_000 })
      await one.conversation.reload(RUN)
      signals.length = 0
      await one.prompt(RUN, 'forward it to whatsapp')
      await until(() => signals.some((one) => one.type === 'idle'), { timeout: 60_000 })
      expect(saysIn(signals)).toEqual(['Booked.', 'turn_done', 'idle'])
      expect(JSON.stringify(model.requests.at(-1)?.messages)).toContain('before the previous')
    },
    150_000,
  )
})

function installed(): boolean {
  try {
    execFileSync('claude', ['--version'], { stdio: 'pipe', timeout: 10_000 })
    return true
  } catch {
    return false
  }
}
