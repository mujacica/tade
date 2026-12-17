import { execFileSync, spawn } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { open, writeFile } from 'node:fs/promises'
import { connect, createServer, type Socket } from 'node:net'
import { dirname, join } from 'node:path'
import { lastingNode } from '@tade/core'
import { type HarnessAccount, WorkerRefusedError, type WorkerSignal } from '@tade/harnesses-core'
import { TOOL_WAIT_MS } from '@tade/harnesses-core/agent-tools'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import {
  ClaudeAdapter,
  HOOK_PATH,
  MCP_PATH,
  runSocket,
  STATUSLINE_PATH,
  writesOf,
} from '../src/adapter.ts'
import { BACKGROUNDED } from '../src/background.ts'
import { answeredPath, missedPath } from '../src/missed.ts'
import { sessionIdFor } from '../src/transcript.ts'

// The adapter without Claude Code: its hooks, status line and tool server are
// run as the processes Claude Code would run, against the adapter's socket,
// and what it types is kept instead of reaching a terminal.

async function until(check: () => boolean, timeout = 5_000): Promise<void> {
  const deadline = Date.now() + timeout
  while (!check()) {
    if (Date.now() > deadline) throw new Error('timed out')
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

/** Run a script the way Claude Code runs a hook: JSON in, JSON (or nothing) out. */
function run(
  script: string,
  input: string,
  env: Record<string, string>,
  node: string[] = [],
): Promise<{ stdout: string; code: number | null }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [...node, script], { env: { ...process.env, ...env } })
    let stdout = ''
    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8')
    })
    child.on('exit', (code) => resolve({ stdout, code }))
    child.stdin.end(input)
  })
}

/**
 * Ask the window over a run's socket from here, as a hook does: `sent` once
 * the question is on its way and the loop has turned for the window to read
 * it, `reply` once it is answered.
 */
function askAt(socket: string, request: unknown): { sent: Promise<void>; reply: Promise<unknown> } {
  const asking = connect(socket)
  const sent = new Promise<void>((resolve) => {
    asking.on('connect', () =>
      asking.write(`${JSON.stringify(request)}\n`, () => setImmediate(resolve)),
    )
  })
  const reply = new Promise<unknown>((resolve, reject) => {
    let buffer = ''
    asking.on('data', (chunk: Buffer) => {
      buffer += chunk.toString('utf8')
      const end = buffer.indexOf('\n')
      if (end < 0) return
      resolve(JSON.parse(buffer.slice(0, end)))
      asking.destroy()
    })
    asking.on('error', reject)
  })
  return { sent, reply }
}

describe('ClaudeAdapter', () => {
  let adapter: ClaudeAdapter | null = null
  afterEach(async () => {
    await adapter?.shutdown()
    adapter = null
  })

  const setUp = async (
    approvals: 'bypass' | 'policy' = 'bypass',
    /** A sign-in beside Claude Code's own: how the money it reports is decided. */
    account_?: HarnessAccount,
    /** What the work is called where nobody named it (`WorkerSpec.called`). */
    called?: string,
    /**
     * How long queued words wait to hear that they began a turn. Short, since
     * most tests send no hook after them; long where a test is about the wait.
     */
    turnBeginsMs = 100,
  ) => {
    const typed: string[] = []
    /** Which key fails, having been sent or not: the paste, or the Enter after it. */
    const breaking: { on: string | null } = { on: null }
    /** What happens while a key is being sent, before anything after it is. */
    const during: { key: ((text: string) => Promise<unknown>) | null } = { key: null }
    const account = tmp('tade-claude-account-')
    const runDir = tmp('tcc-')
    adapter = new ClaudeAdapter({
      runDir,
      configDir: account,
      home: tmp('tade-claude-home-'),
      approvals,
      ...(account_ ? { account: account_ } : {}),
      type: async (_run, text) => {
        typed.push(text)
        await during.key?.(text)
        if (breaking.on === text || (breaking.on === 'paste' && text !== '\r')) {
          throw new Error('the lane is gone')
        }
      },
      retryMs: 30,
      turnBeginsMs,
      // Most tests answer before any Notification says it is drawn.
      drawnMs: 50,
    })
    const cwd = tmp('tade-claude-cwd-')
    const spec = {
      run: 'app/refunds/agent',
      task: 'app/refunds',
      cwd,
      prompt: '',
      ...(called ? { called } : {}),
    }
    const signals: WorkerSignal[] = []
    adapter.onSignal(spec.run, (signal) => signals.push(signal))
    await adapter.supervise(spec)
    const env = {
      TADE_RUN_SOCKET: runSocket(runDir, spec.run),
      TADE_APPROVALS: approvals,
      TADE_RUN_ID: spec.run,
    }
    const hook = (event: Record<string, unknown>) =>
      run(HOOK_PATH, JSON.stringify(event), env).then(({ stdout }) =>
        stdout ? JSON.parse(stdout) : null,
      )
    const kinds = () => signals.map((signal) => signal.type)
    return { adapter, account, typed, breaking, during, signals, kinds, hook, env, spec, runDir }
  }

  describe('the line that starts it', () => {
    it('starts or comes back to the task’s own session, and says the first thing once', () => {
      const one = new ClaudeAdapter({
        runDir: tmp('tcc-'),
        configDir: '/accounts/work',
        home: '/Users/someone',
      })
      const launch = one.launchSpec({
        run: 'app/refunds/agent',
        task: 'app/refunds',
        cwd: '/wt/refunds',
        prompt: 'fix the double charge',
        model: { provider: 'anthropic', id: 'anthropic/claude-sonnet-5' },
        thinking: 'off',
        title: 'Refunds',
      })
      expect(launch.command).toBe('/bin/sh')
      const [, script, , id, look, name, bin, ...rest] = launch.args
      expect(script).toContain('--resume')
      expect(script).toContain('unset ANTHROPIC_API_KEY')
      expect([id, look, name, bin]).toEqual([
        sessionIdFor('app/refunds'),
        '/accounts/work',
        'Refunds',
        'claude',
      ])
      // Several values follow it, so it comes first: never just before the prompt.
      expect(rest[0]).toBe('--mcp-config')
      expect(rest).toContain('bypassPermissions')
      expect(rest.join(' ')).toContain('--model claude-sonnet-5')
      // No "off": the least it has.
      expect(rest.join(' ')).toContain('--effort low')
      expect(launch.opening).toEqual(['fix the double charge'])
      expect(launch.env.CLAUDE_CONFIG_DIR).toBe('/accounts/work')
    })

    it('calls a session nobody named by its work, not by the first thing it is told', () => {
      const one = new ClaudeAdapter({ runDir: tmp('tcc-'), configDir: '/accounts/work' })
      const launch = one.launchSpec({
        run: 'tade/agents-are-titled/agent',
        task: 'tade/agents-are-titled',
        cwd: '/wt/t',
        prompt: 'Read your context file first, then fix it.',
        called: 'Agents are titled',
      })
      expect(launch.args[5]).toBe('Agents are titled')
      // A name a person gave wins over the work's.
      const named = one.launchSpec({
        run: 'tade/agents-are-titled/agent',
        task: 'tade/agents-are-titled',
        cwd: '/wt/t',
        prompt: '',
        title: 'Window titles',
        called: 'Agents are titled',
      })
      expect(named.args[5]).toBe('Window titles')
    })

    it('hands it hooks, a status line and Tade’s tools for this run alone', () => {
      const one = new ClaudeAdapter({ runDir: tmp('tcc-'), configDir: tmp('tade-claude-a-') })
      const launch = one.launchSpec({
        run: 'app/t/agent',
        task: 'app/t',
        cwd: '/wt/t',
        prompt: '',
        extras: { instructions: 'You run in Tade.', tools: '/tools.json' },
      })
      const given = (flag: string) => launch.args[launch.args.indexOf(flag) + 1] ?? ''
      const settings = JSON.parse(readFileSync(given('--settings'), 'utf8'))
      expect(Object.keys(settings.hooks)).toEqual(
        expect.arrayContaining([
          'SessionStart',
          'PreToolUse',
          'Stop',
          'StopFailure',
          'Notification',
        ]),
      )
      expect(settings.skipDangerousModePermissionPrompt).toBe(true)
      expect(settings.statusLine.command).toMatch(/^exec .*statusline\.mjs'?$/)
      const mcp = JSON.parse(readFileSync(given('--mcp-config'), 'utf8'))
      // Every hook and the tool server name the Node that outlives an upgrade
      // (`lastingNode`), never the versioned file a `brew upgrade` deletes.
      const node = lastingNode()
      for (const hook of Object.values(settings.hooks) as { hooks: { command: string }[] }[][]) {
        expect(hook[0]?.hooks[0]?.command.split(' ')[1]?.replace(/'/g, '')).toBe(node)
      }
      expect(mcp.mcpServers.tade.command).toBe(node)
      expect(mcp.mcpServers.tade.args).toEqual([MCP_PATH])
      expect(mcp.mcpServers.tade.env.TADE_EXTENSION_TOOLS).toBe('/tools.json')
      // Its tool server given time to come up on a loaded machine: missed, it
      // is gone for the session (`MCP_WAITS`).
      expect(launch.env.MCP_TIMEOUT).toBe('180000')
      expect(launch.env.MCP_TOOL_TIMEOUT).toBe(String(TOOL_WAIT_MS))
      // Tade's own server above, and none of claude.ai's connectors beside it.
      expect(launch.env.ENABLE_CLAUDEAI_MCP_SERVERS).toBe('false')
      expect(readFileSync(given('--append-system-prompt-file'), 'utf8')).toBe(
        `You run in Tade.\n\n${BACKGROUNDED}`,
      )
    })

    it('tells a lane how a long call of Tade’s comes back, with or without anything else to say', () => {
      // Claude Code backgrounds a call still running after two minutes, which
      // `checks_run` nearly always is. Five agents reopened on a newer Claude
      // Code reached for TaskOutput, which it had retired, because nothing
      // they were told said how the answer comes now.
      const one = new ClaudeAdapter({ runDir: tmp('tcc-'), configDir: tmp('tade-claude-a-') })
      const launch = one.launchSpec({ run: 'app/t/agent', task: 'app/t', cwd: '/wt/t', prompt: '' })
      const told = readFileSync(
        launch.args[launch.args.indexOf('--append-system-prompt-file') + 1] ?? '',
        'utf8',
      )
      expect(told).toBe(BACKGROUNDED)
      expect(told).toContain('task notification')
    })
  })

  describe('what its hooks say', () => {
    it('marks the folder it works in as trusted before it starts', async () => {
      const { account, spec } = await setUp()
      const state = JSON.parse(readFileSync(join(account, '.claude.json'), 'utf8'))
      expect(state.projects[spec.cwd]).toEqual({ hasTrustDialogAccepted: true })
    })

    it('marks its first run done in an account folder a sign-in made, keeping what the sign-in wrote', async () => {
      // A carried account signed in on a server first: `claude auth login`
      // wrote its state with no onboarding, and the agent stopped on the theme.
      const account = tmp('tade-claude-account-')
      writeFileSync(
        join(account, '.claude.json'),
        JSON.stringify({ oauthAccount: { emailAddress: 'someone@example.com' } }),
      )
      adapter = new ClaudeAdapter({
        runDir: tmp('tcc-'),
        configDir: account,
        home: tmp('tade-claude-home-'),
        approvals: 'bypass',
        type: async () => {},
      })
      const cwd = tmp('tade-claude-cwd-')
      await adapter.supervise({ run: 'app/signed/agent', task: 'app/signed', cwd, prompt: '' })
      const state = JSON.parse(readFileSync(join(account, '.claude.json'), 'utf8'))
      expect(state.hasCompletedOnboarding).toBe(true)
      expect(state.oauthAccount).toEqual({ emailAddress: 'someone@example.com' })
    })

    it('says a turn, from the prompt to the end of it, and names the work from what was asked', async () => {
      const { hook, kinds, signals } = await setUp()
      await hook({ hook_event_name: 'SessionStart', session_id: 's', model: 'claude-opus-5' })
      await hook({
        hook_event_name: 'UserPromptSubmit',
        prompt: 'Please fix the refund webhook retries',
      })
      await hook({
        hook_event_name: 'PreToolUse',
        tool_name: 'Bash',
        tool_use_id: 't1',
        tool_input: { command: 'pnpm test' },
      })
      await hook({ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_use_id: 't1' })
      await hook({ hook_event_name: 'Stop', last_assistant_message: 'Fixed it.' })
      expect(kinds()).toEqual([
        'started',
        'turn_started',
        'titled',
        // Nothing of Tade's was typed or opened it, so these are the person's.
        'typed_in_lane',
        'tool_call',
        'tool_result',
        'message',
        'turn_done',
        'idle',
      ])
      expect(signals.find((s) => s.type === 'titled')).toMatchObject({
        title: 'fix the refund webhook retries',
        named: false,
      })
      expect(signals.find((s) => s.type === 'started')).toMatchObject({ model: 'claude-opus-5' })
    })

    it('does not name work that has a name after the first thing it is told', async () => {
      const { hook, kinds } = await setUp('bypass', undefined, 'Refunds')
      await hook({
        hook_event_name: 'UserPromptSubmit',
        prompt: 'Read your context file first, then fix the refund retries',
      })
      expect(kinds()).toEqual(['turn_started', 'typed_in_lane'])
    })

    it('says what the person typed in its lane, and never what Tade typed there', async () => {
      const { adapter, hook, signals, spec } = await setUp()
      await hook({ hook_event_name: 'SessionStart', session_id: 's' })
      await adapter?.steer(spec.run, '/zatvoreni never looks up the refund')
      // Claude Code hears the pasted words submitted, kept words and all.
      await hook({
        hook_event_name: 'UserPromptSubmit',
        prompt: '`/zatvoreni` never looks up the refund',
      })
      await hook({ hook_event_name: 'Stop', last_assistant_message: 'Which refund?' })
      await hook({ hook_event_name: 'UserPromptSubmit', prompt: 'the one from Tuesday' })
      // Its own commands and the turns it begins itself are nobody's answer.
      await hook({ hook_event_name: 'UserPromptSubmit', prompt: '/compact' })
      await hook({ hook_event_name: 'UserPromptSubmit', prompt: '<task-notification>x' })
      expect(signals.filter((s) => s.type === 'typed_in_lane')).toMatchObject([
        { words: 'the one from Tuesday' },
      ])
    })

    it('does not name the work after a turn it started itself', async () => {
      const { hook, kinds } = await setUp()
      await hook({
        hook_event_name: 'UserPromptSubmit',
        prompt: '<task-notification>done</task-notification>',
      })
      expect(kinds()).toEqual(['turn_started'])
    })

    it('says why a turn failed, as Claude Code said it', async () => {
      const { hook, signals } = await setUp()
      await hook({
        hook_event_name: 'StopFailure',
        error: 'authentication_failed',
        last_assistant_message: '401 API key is invalid.',
      })
      expect(signals.find((s) => s.type === 'turn_done')).toMatchObject({
        status: 'error',
        reason: 'authentication_failed: 401 API key is invalid.',
        // Its account refused, declared: what a box's supervision writes as a refused token.
        signedOut: true,
      })
    })

    it('says a turn that failed for anything else was not its account refused', async () => {
      const { hook, signals } = await setUp()
      await hook({ hook_event_name: 'StopFailure', error: 'overloaded' })
      const done = signals.find((s) => s.type === 'turn_done')
      expect(done).toMatchObject({ status: 'error', reason: 'overloaded' })
      expect(done).not.toHaveProperty('signedOut')
    })

    it('reports Tade’s own tools by their own names', async () => {
      const { hook, signals } = await setUp()
      await hook({
        hook_event_name: 'PreToolUse',
        tool_name: 'mcp__tade__checks_run',
        tool_use_id: 't2',
        tool_input: {},
      })
      expect(signals.find((s) => s.type === 'tool_call')).toMatchObject({ tool: 'checks_run' })
    })

    it('says what a question put up in its lane asks, and nothing for any other call', async () => {
      const { hook, signals } = await setUp()
      await hook({
        hook_event_name: 'PreToolUse',
        tool_name: 'AskUserQuestion',
        tool_use_id: 'q1',
        tool_input: {
          questions: [
            { question: 'Where should I read the key from?', options: [{ label: '.dev.vars' }] },
            { question: 'And the cap?', options: [] },
          ],
        },
      })
      await hook({
        hook_event_name: 'PreToolUse',
        tool_name: 'Bash',
        tool_use_id: 't1',
        tool_input: { command: 'ls' },
      })
      const calls = signals.filter((s) => s.type === 'tool_call')
      expect(calls[0]).toMatchObject({ asks: 'Where should I read the key from? (+1 more)' })
      expect(calls[1]).not.toHaveProperty('asks')
    })

    describe('what it puts up in its lane, answered from elsewhere', () => {
      const colour = {
        question: 'Which colour?',
        header: 'Colour',
        multiSelect: false,
        options: [
          { label: 'Red', description: 'warm' },
          { label: 'Blue', description: 'cool' },
          { label: 'Green', description: 'leafy' },
        ],
      }
      const toppings = {
        question: 'Which toppings?',
        multiSelect: true,
        options: [{ label: 'Cheese' }, { label: 'Ham' }, { label: 'Olives' }],
      }
      const form = (id: string, ...questions: object[]) => ({
        hook_event_name: 'PreToolUse',
        tool_name: 'AskUserQuestion',
        tool_use_id: id,
        tool_input: { questions },
      })

      it('says a form whole, and answers one question by the digit a person presses', async () => {
        const { adapter, hook, signals, spec, typed } = await setUp()
        await hook(form('q1', colour))
        expect(signals.find((s) => s.type === 'tool_call')).toMatchObject({
          asks: 'Which colour?',
          form: {
            id: 'q1',
            kind: 'question',
            says: 'Which colour?',
            pressable: true,
            questions: [
              {
                ask: 'Which colour?',
                header: 'Colour',
                many: false,
                options: [
                  { label: 'Red', detail: 'warm' },
                  { label: 'Blue', detail: 'cool' },
                  { label: 'Green', detail: 'leafy' },
                ],
              },
            ],
          },
        })
        // Another call's id, or an answer it does not take, is refused untyped.
        await expect(adapter?.answerInLane(spec.run, 'q0', [[1]])).rejects.toThrow(
          'something else up',
        )
        await expect(adapter?.answerInLane(spec.run, 'q1', [[0, 1]])).rejects.toThrow(
          'only one may be picked',
        )
        await expect(adapter?.answerInLane(spec.run, 'q1', [[3]])).rejects.toThrow('no option 4')
        expect(typed).toEqual([])
        // Claude Code says a form wants permission too, a few seconds after it
        // draws it: that is the form, and never a yes/no of its own.
        await hook({
          hook_event_name: 'Notification',
          notification_type: 'permission_prompt',
          message: 'Claude needs your permission',
        })
        expect(signals.some((s) => s.type === 'permission_prompt')).toBe(false)
        await adapter?.answerInLane(spec.run, 'q1', [[1]])
        expect(typed).toEqual(['2'])
        // Answered once: a second press meets nothing up, and types nothing.
        await expect(adapter?.answerInLane(spec.run, 'q1', [[1]])).rejects.toThrow('nothing is up')
        expect(typed).toEqual(['2'])
      })

      it('ticks several, moves on with →, and submits a form of more than one on its review', async () => {
        const { adapter, hook, spec, typed } = await setUp()
        await hook(form('q2', colour, toppings))
        await adapter?.answerInLane(spec.run, 'q2', [[2], [0, 2]])
        expect(typed).toEqual(['3', '1', '3', '\x1b[C', '1'])
      })

      it('is over once its answer comes, whoever gave it', async () => {
        const { adapter, hook, spec } = await setUp()
        await hook(form('q3', colour))
        await hook({
          hook_event_name: 'PostToolUse',
          tool_name: 'AskUserQuestion',
          tool_use_id: 'q3',
        })
        await expect(adapter?.answerInLane(spec.run, 'q3', [[0]])).rejects.toThrow('nothing is up')
      })

      it('says why a plan, or a question answered in words, is not pressed', async () => {
        const { adapter, hook, signals, spec, typed } = await setUp()
        await hook({
          hook_event_name: 'PreToolUse',
          tool_name: 'ExitPlanMode',
          tool_use_id: 'p1',
          tool_input: { plan: 'First this.' },
        })
        const plan = signals.findLast((s) => s.type === 'tool_call')
        expect(plan).toMatchObject({ form: { kind: 'plan', pressable: false } })
        expect(plan?.type === 'tool_call' && plan.form?.why).toContain('how it asks permission')
        await expect(adapter?.answerInLane(spec.run, 'p1', [])).rejects.toThrow('own screen')
        await hook(form('q4', { question: 'Why?', options: [] }))
        expect(signals.findLast((s) => s.type === 'tool_call')).toMatchObject({
          form: { pressable: false, why: '"Why?" is answered in words, with a message' },
        })
        expect(typed).toEqual([])
      })

      it('says its own yes/no whole under policy, once, and allows it with 1', async () => {
        const { adapter, hook, signals, spec, typed } = await setUp('policy')
        const said = await hook({
          hook_event_name: 'PermissionRequest',
          tool_name: 'Bash',
          tool_input: { command: `echo ok > ran; FILES=(\${(f)"$(cat list)"})` },
          permission_suggestions: [],
        })
        // Left up for a person, as `policy` always left it.
        expect(said).toBeNull()
        await hook({
          hook_event_name: 'Notification',
          notification_type: 'permission_prompt',
          message: 'Claude needs your permission',
        })
        const prompts = signals.filter((s) => s.type === 'permission_prompt')
        expect(prompts).toHaveLength(1)
        const [prompt] = prompts
        expect(prompt).toMatchObject({
          tool: 'Bash',
          up: {
            kind: 'permission',
            tool: 'Bash',
            says: expect.stringContaining('echo ok > ran'),
            pressable: true,
            questions: [
              { ask: 'Do you want to proceed?', options: [{ label: 'Yes' }, { label: 'No' }] },
            ],
          },
        })
        const id = prompt?.type === 'permission_prompt' ? (prompt.up?.id ?? '') : ''
        await adapter?.answerInLane(spec.run, id, [[0]])
        expect(typed).toEqual(['1'])
        // Its tool's result says how it went, as it did for a key pressed there.
        await hook({ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_use_id: 't1' })
        expect(signals.findLast((s) => s.type === 'permission_prompt')).toMatchObject({
          answered: { allowed: true, by: 'lane' },
        })
      })

      it('refuses one it only heard of with Escape, and says the turn it ended', async () => {
        const { adapter, hook, kinds, signals, spec, typed } = await setUp('policy')
        await hook({ hook_event_name: 'UserPromptSubmit', prompt: 'do it' })
        await hook({
          hook_event_name: 'Notification',
          notification_type: 'permission_prompt',
          message: 'Claude needs your permission to use Bash',
        })
        const prompt = signals.findLast((s) => s.type === 'permission_prompt')
        expect(prompt).toMatchObject({
          tool: null,
          up: { kind: 'permission', says: 'Claude needs your permission to use Bash' },
        })
        const id = prompt?.type === 'permission_prompt' ? (prompt.up?.id ?? '') : ''
        await adapter?.answerInLane(spec.run, id, [[1]])
        expect(typed).toEqual(['\x1b'])
        // No hook runs for a refusal: it is said here, and so is the turn's end.
        expect(signals.findLast((s) => s.type === 'permission_prompt')).toMatchObject({
          answered: { allowed: false, by: 'lane' },
        })
        expect(kinds().slice(-2)).toEqual(['turn_done', 'idle'])
        expect(signals.findLast((s) => s.type === 'turn_done')).toMatchObject({ status: 'aborted' })
        // Each yes/no is an id of its own, so an answer to this one answers no other.
        await hook({
          hook_event_name: 'Notification',
          notification_type: 'permission_prompt',
          message: 'Claude needs your permission to use Bash',
        })
        const next = signals.findLast((s) => s.type === 'permission_prompt')
        expect(next?.type === 'permission_prompt' && next.up?.id).not.toBe(id)
      })
    })

    it('holds nothing when approvals are off', async () => {
      const { hook, kinds } = await setUp('bypass')
      const said = await hook({
        hook_event_name: 'PreToolUse',
        tool_name: 'Bash',
        tool_use_id: 't1',
        tool_input: { command: 'rm -rf /' },
      })
      expect(said).toBeNull()
      expect(kinds()).toEqual(['tool_call'])
    })

    it('holds a tool call for Tade’s answer under policy, and says it back exactly', async () => {
      const { adapter, hook, signals, spec } = await setUp('policy')
      const answered = hook({
        hook_event_name: 'PreToolUse',
        tool_name: 'Bash',
        tool_use_id: 't9',
        tool_input: { command: 'git push --force origin main' },
      })
      await until(() => signals.some((s) => s.type === 'permission_request'))
      expect(signals.find((s) => s.type === 'permission_request')).toMatchObject({
        requestId: 't9',
        summary: 'Bash: git push --force origin main',
      })
      await adapter.decide(spec.run, 't9', { allow: false, reason: 'not on main' })
      expect(await answered).toEqual({
        hookSpecificOutput: {
          hookEventName: 'PreToolUse',
          permissionDecision: 'deny',
          permissionDecisionReason: 'not on main',
        },
      })
    })

    it('refuses under policy when Tade cannot be asked, and carries on otherwise', async () => {
      const event = JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash' })
      const nobody = { TADE_RUN_SOCKET: join(tmp('tcc-'), 'gone.sock') }
      const held = await run(HOOK_PATH, event, { ...nobody, TADE_APPROVALS: 'policy' })
      expect(JSON.parse(held.stdout).hookSpecificOutput.permissionDecision).toBe('deny')
      const free = await run(HOOK_PATH, event, { ...nobody, TADE_APPROVALS: 'bypass' })
      expect(free).toEqual({ stdout: '', code: 0 })
    })

    it('counts what a turn spent from the transcript, and only what is new', async () => {
      const { hook, signals } = await setUp()
      const transcript = join(tmp('tcc-'), 'session.jsonl')
      const reply = (id: string, output: number) =>
        JSON.stringify({
          type: 'assistant',
          message: { id, model: 'm', usage: { input_tokens: 5, output_tokens: output } },
        })
      writeFileSync(transcript, `${reply('a', 10)}\n`)
      await hook({ hook_event_name: 'SessionStart', transcript_path: transcript })
      await hook({ hook_event_name: 'Stop' })
      writeFileSync(transcript, `${reply('a', 10)}\n${reply('b', 20)}\n`)
      await hook({ hook_event_name: 'Stop' })
      const usage = signals.filter((s) => s.type === 'usage')
      expect(usage.map((s) => (s.type === 'usage' ? s.tokens : 0))).toEqual([15, 25])
    })

    it('counts a turn written after its Stop hook ran, once its status line has drawn it', async () => {
      const { hook, env, signals } = await setUp()
      const transcript = join(tmp('tcc-'), 'session.jsonl')
      writeFileSync(transcript, '')
      await hook({ hook_event_name: 'SessionStart', transcript_path: transcript })
      // Stop runs before the reply is in the transcript: nothing to count yet.
      await hook({ hook_event_name: 'Stop' })
      writeFileSync(
        transcript,
        `${JSON.stringify({ type: 'assistant', message: { id: 'z', model: 'm', usage: { input_tokens: 3, output_tokens: 4 } } })}\n`,
      )
      await run(STATUSLINE_PATH, '{}', env)
      await until(() => signals.some((s) => s.type === 'usage' && s.tokens === 7), 5_000)
    })

    it('says a turn someone cut short in its lane, which no hook reports', async () => {
      const { hook, signals } = await setUp()
      const transcript = join(tmp('tcc-'), 'session.jsonl')
      writeFileSync(
        transcript,
        `${JSON.stringify({ type: 'user', message: { content: '[Request interrupted by user]' } })}\n`,
      )
      await hook({ hook_event_name: 'SessionStart', transcript_path: transcript })
      await hook({ hook_event_name: 'UserPromptSubmit', prompt: 'go' })
      await hook({ hook_event_name: 'Notification', notification_type: 'idle_prompt' })
      expect(signals.find((s) => s.type === 'turn_done')).toMatchObject({ status: 'aborted' })
    })

    it('says what it left running as its turn ends, before the end, and once it is over', async () => {
      // Real lines (`outstanding.test.ts`): a background command started, and
      // the notification that it finished, which begins a turn of its own.
      const kept = readFileSync(
        new URL(
          '../../../../test/fixtures/transcripts/claude-code/2.1/background.jsonl',
          import.meta.url,
        ),
        'utf8',
      ).split('\n')
      const { hook, kinds, signals } = await setUp()
      const transcript = join(tmp('tcc-'), 'session.jsonl')
      // What a process before this one left running died with it.
      writeFileSync(transcript, `${kept[1]}\n`)
      await hook({ hook_event_name: 'SessionStart', transcript_path: transcript })
      await hook({ hook_event_name: 'UserPromptSubmit', prompt: 'run the tests' })
      writeFileSync(transcript, `${kept[1]}\n${kept[0]}\n`)
      await hook({ hook_event_name: 'Stop' })
      const said = () => signals.filter((s) => s.type === 'background')
      expect(said().map((s) => (s.type === 'background' ? s.work : null))).toEqual([
        [{ kind: 'command', id: 'bmpdy2jeu', until: null }],
      ])
      expect(kinds().slice(-3)).toEqual(['background', 'turn_done', 'idle'])
      // A turn that ends with the same still running says nothing again.
      await hook({ hook_event_name: 'UserPromptSubmit', prompt: 'and?' })
      await hook({ hook_event_name: 'Stop' })
      expect(said()).toHaveLength(1)
      writeFileSync(transcript, `${kept[1]}\n${kept[0]}\n${kept[11]}\n`)
      const notified = JSON.parse(kept[11] ?? '{}').message.content
      await hook({ hook_event_name: 'UserPromptSubmit', prompt: notified })
      await hook({ hook_event_name: 'Stop' })
      expect(said().at(-1)).toMatchObject({ type: 'background', work: [] })
    })

    it('says once that its transcript could not say what it left running, rather than nothing', async () => {
      const { hook, signals } = await setUp()
      // A folder where the transcript should be: it opens, and every read of it fails.
      const transcript = tmp('tcc-')
      await hook({ hook_event_name: 'SessionStart', transcript_path: transcript })
      await hook({ hook_event_name: 'UserPromptSubmit', prompt: 'go' })
      await hook({ hook_event_name: 'Stop' })
      await hook({ hook_event_name: 'UserPromptSubmit', prompt: 'again' })
      await hook({ hook_event_name: 'Stop' })
      const problems = signals.filter(
        (s) => s.type === 'problem' && s.text.startsWith('could not read what it left running'),
      )
      expect(problems).toHaveLength(1)
      expect(signals.some((s) => s.type === 'background')).toBe(false)
      expect(signals.filter((s) => s.type === 'turn_done')).toHaveLength(2)
    })
  })

  describe('its own permission prompt', () => {
    // Claude Code, bypassing its permissions, still asks about a few things —
    // a write into `.git` or `.claude`, a command it rates dangerous — and
    // nobody may be looking at the lane. Tade answers by rule, at once.
    const prompt = (tool_name: string, tool_input: Record<string, unknown>) => ({
      hook_event_name: 'PermissionRequest',
      tool_name,
      tool_input,
      permission_suggestions: [],
    })
    // Every agent gets the rule, whatever its task: said outright, since the
    // environment these run in may be anybody's.
    const AGENT = { TADE_TASK_ID: 'vrolta/money-formatted-and-buttons-iconed' }
    const ready = async (approvals: 'bypass' | 'policy' = 'bypass') => {
      const up = await setUp(approvals)
      const hook = (event: Record<string, unknown>) =>
        run(HOOK_PATH, JSON.stringify(event), { ...up.env, ...AGENT }).then(({ stdout }) =>
          stdout ? JSON.parse(stdout) : null,
        )
      return { ...up, hook }
    }

    it('is registered, and the lane is told where it works', async () => {
      const one = new ClaudeAdapter({ runDir: tmp('tcc-'), configDir: tmp('tade-claude-a-') })
      const launch = one.launchSpec({ run: 'app/t/agent', task: 'app/t', cwd: '/wt/t', prompt: '' })
      const settings = JSON.parse(
        readFileSync(launch.args[launch.args.indexOf('--settings') + 1] ?? '', 'utf8'),
      )
      expect(settings.hooks.PermissionRequest[0].hooks[0].command).toContain('hook.mjs')
      expect(launch.env?.TADE_CLAUDE_WORKSPACE).toBe('/wt/t')
    })

    it('allows what stays in its workspace, and says so', async () => {
      const { hook, signals, spec } = await ready()
      const said = await hook(prompt('Write', { file_path: join(spec.cwd, '.git/hooks/pre-push') }))
      expect(said).toEqual({
        hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow' } },
      })
      expect(signals.find((s) => s.type === 'permission_prompt')).toMatchObject({
        tool: 'Write',
        summary: `Write ${join(spec.cwd, '.git/hooks/pre-push')}`,
        answered: { allowed: true, rule: 'in-workspace', by: 'rule' },
      })
    })

    it('refuses a force push with a sentence the agent reads, and says so', async () => {
      const { hook, signals } = await ready()
      const said = await hook(prompt('Bash', { command: 'git push --force origin main' }))
      expect(said.hookSpecificOutput.decision.behavior).toBe('deny')
      expect(said.hookSpecificOutput.decision.message).toContain(
        'refused it, because it force-pushes',
      )
      expect(said.hookSpecificOutput.decision.interrupt).toBeUndefined()
      expect(signals.find((s) => s.type === 'permission_prompt')).toMatchObject({
        summary: 'Bash: git push --force origin main',
        answered: { allowed: false, rule: 'force-push' },
      })
    })

    it('allows a hook of its repository from a worktree, whose git folder is elsewhere', async () => {
      const { hook, spec } = await ready()
      const common = tmp('tade-claude-git-')
      mkdirSync(join(common, 'worktrees', 'refunds'), { recursive: true })
      writeFileSync(join(common, 'worktrees', 'refunds', 'commondir'), '../..\n')
      writeFileSync(join(spec.cwd, '.git'), `gitdir: ${join(common, 'worktrees', 'refunds')}\n`)
      const said = await hook(prompt('Edit', { file_path: join(common, 'hooks', 'pre-commit') }))
      expect(said.hookSpecificOutput.decision.behavior).toBe('allow')
      // Not in $TMPDIR, which is the agent's own too (`scratchPlaces`).
      const elsewhere = await hook(prompt('Edit', { file_path: '/srv/elsewhere/a' }))
      expect(elsewhere.hookSpecificOutput.decision.behavior).toBe('deny')
    })

    it('answers by the same rule itself when Tade cannot be asked', async () => {
      const cwd = tmp('tade-claude-cwd-')
      const nobody = {
        TADE_RUN_SOCKET: join(tmp('tcc-'), 'gone.sock'),
        TADE_APPROVALS: 'bypass',
        TADE_CLAUDE_WORKSPACE: cwd,
        ...AGENT,
      }
      const ask = async (event: Record<string, unknown>) =>
        JSON.parse((await run(HOOK_PATH, JSON.stringify(event), nobody)).stdout)
      expect(
        (await ask(prompt('Bash', { command: 'rm -rf build' }))).hookSpecificOutput.decision,
      ).toEqual({ behavior: 'allow' })
      expect(
        (await ask(prompt('Bash', { command: 'sudo rm -rf build' }))).hookSpecificOutput.decision
          .behavior,
      ).toBe('deny')
    })

    it('leaves it to the person under policy, and says the prompt is up until it is answered', async () => {
      const { hook, signals } = await ready('policy')
      expect(await hook(prompt('Bash', { command: 'rm -rf build' }))).toBeNull()
      // Nor does a hook with Tade gone answer it: policy is never widened.
      const nobody = {
        TADE_RUN_SOCKET: join(tmp('tcc-'), 'gone.sock'),
        TADE_APPROVALS: 'policy',
        ...AGENT,
      }
      const alone = await run(HOOK_PATH, JSON.stringify(prompt('Bash', { command: 'ls' })), nobody)
      expect(alone.stdout).toBe('')
      await hook({
        hook_event_name: 'Notification',
        notification_type: 'permission_prompt',
        message: 'Claude needs your permission to use Bash',
      })
      // Its PermissionRequest put it up, naming the call; the Notification only
      // says it is drawn now, and is not a second yes/no.
      expect(signals.filter((s) => s.type === 'permission_prompt')).toEqual([
        expect.objectContaining({ summary: 'Bash: rm -rf build' }),
      ])
      expect(signals.find((s) => s.type === 'permission_prompt')).not.toHaveProperty('answered')
      // Answered in the lane, the tool's result says how.
      await hook({ hook_event_name: 'PostToolUse', tool_use_id: 't1' })
      expect(signals.filter((s) => s.type === 'permission_prompt').at(-1)).toMatchObject({
        answered: { allowed: true, by: 'lane' },
      })
    })

    it('answers only a prompt for a person, never Claude Code’s earlier look', async () => {
      // The look that only lets a hook refuse a call bypass may then run
      // unasked carries no suggestions: refusing it refused work that had
      // always run, so it is left exactly as it was — not even sent to Tade.
      const { hook, signals } = await ready()
      const look = {
        hook_event_name: 'PermissionRequest',
        tool_name: 'Bash',
        tool_input: { command: 'sudo ls' },
      }
      expect(await hook(look)).toBeNull()
      expect(signals.filter((s) => s.type === 'permission_prompt')).toEqual([])
      const nobody = {
        TADE_RUN_SOCKET: join(tmp('tcc-'), 'gone.sock'),
        TADE_APPROVALS: 'bypass',
        ...AGENT,
      }
      expect((await run(HOOK_PATH, JSON.stringify(look), nobody)).stdout).toBe('')
    })

    it('never denies from PreToolUse under bypass', async () => {
      const { hook } = await ready()
      expect(
        await hook({
          hook_event_name: 'PreToolUse',
          tool_name: 'Bash',
          tool_use_id: 't1',
          tool_input: { command: `python3 - <<'EOF'\nopen('../bank/money.ts')\nEOF` },
        }),
      ).toBeNull()
    })

    it('allows tonight’s three heredocs, from the window and with Tade away', async () => {
      // Each was refused live, for a path or a regex in text a program reads
      // or for the agent's own scratchpad; each must run under bypass.
      const { hook, signals, spec } = await ready()
      const heredocs = [
        `python3 /private/tmp/claude-501/-Users-sam-shop/0e1088a5/scratchpad/fix.py <<'EOF'\nsrc/money.ts\nEOF`,
        `python3 - <<'EOF'\ns = open('src/pay.ts').read().replace("from '../bank/money.ts'", "from '../../bank/money.ts'")\nEOF`,
        `python3 - <<'EOF'\nimport re\ns = re.sub(r'/\\B', '', open('src/a.ts').read())\nEOF`,
      ]
      const nobody = {
        TADE_RUN_SOCKET: join(tmp('tcc-'), 'gone.sock'),
        TADE_APPROVALS: 'bypass',
        TADE_CLAUDE_WORKSPACE: spec.cwd,
        ...AGENT,
      }
      for (const command of heredocs) {
        const asked = await hook(prompt('Bash', { command }))
        expect(asked?.hookSpecificOutput.decision, command).toEqual({ behavior: 'allow' })
        const alone = await run(HOOK_PATH, JSON.stringify(prompt('Bash', { command })), nobody)
        expect(JSON.parse(alone.stdout).hookSpecificOutput.decision, command).toEqual({
          behavior: 'allow',
        })
      }
      expect(
        signals.flatMap((s) => (s.type === 'permission_prompt' ? [s.answered?.allowed] : [])),
      ).toEqual([true, true, true])
    })
  })

  describe('a window that closes and opens again', () => {
    // Under tmux the agent goes on while Tade is closed, and every hook it runs
    // then finds nobody listening. The window that comes back is another
    // adapter on the same folders, taking the run back as the workbench does.
    const backAs = (was: Awaited<ReturnType<typeof setUp>>) => {
      const warnings: string[] = []
      const typed: string[] = []
      const back = new ClaudeAdapter({
        runDir: was.runDir,
        configDir: was.account,
        home: tmp('tade-claude-home-'),
        type: async (_run, text) => {
          typed.push(text)
        },
        onWarning: (message) => warnings.push(message),
        retryMs: 30,
      })
      adapter = back
      const signals: WorkerSignal[] = []
      back.onSignal(was.spec.run, (signal) => signals.push(signal))
      return { back, signals, warnings, typed, kinds: () => signals.map((signal) => signal.type) }
    }
    const comeBack = async (
      was: Awaited<ReturnType<typeof setUp>>,
      how: { alreadyRunning?: boolean } = { alreadyRunning: true },
    ) => {
      const window = backAs(was)
      await window.back.supervise({ ...was.spec, ...how })
      return window
    }
    /** The task's conversation as Claude Code wrote it down, by the time the window came back. */
    const transcribed = (was: Awaited<ReturnType<typeof setUp>>, entries: object[]) => {
      const dir = join(was.account, 'projects', '-work-checkout')
      mkdirSync(dir, { recursive: true })
      const text = entries.map((entry) => `${JSON.stringify(entry)}\n`).join('')
      writeFileSync(join(dir, `${sessionIdFor(was.spec.task)}.jsonl`), text)
    }
    const asked = {
      type: 'user',
      timestamp: '2026-10-17T09:00:00.000Z',
      message: { role: 'user', content: 'commit and push' },
    }
    const calling = {
      type: 'assistant',
      timestamp: '2026-10-17T09:00:05.000Z',
      message: {
        role: 'assistant',
        stop_reason: 'tool_use',
        content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'git push' } }],
      },
    }
    const answered = {
      type: 'user',
      timestamp: '2026-10-17T09:00:09.000Z',
      message: {
        role: 'user',
        content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }],
      },
    }
    const replied = {
      type: 'assistant',
      timestamp: '2026-10-17T09:00:12.000Z',
      message: {
        role: 'assistant',
        stop_reason: 'end_turn',
        content: [{ type: 'text', text: 'Pushed.' }],
      },
    }

    it('says a turn that failed for its account while Tade was away as its account refused', async () => {
      const was = await setUp()
      await was.hook({ hook_event_name: 'SessionStart', session_id: 's' })
      await was.hook({ hook_event_name: 'UserPromptSubmit', prompt: 'carry on' })
      await was.adapter.detach()
      await was.hook({
        hook_event_name: 'StopFailure',
        error: 'authentication_failed',
        last_assistant_message: 'OAuth token has expired.',
      })
      const { back, signals, kinds } = await comeBack(was)
      await until(() => kinds().includes('idle'))
      expect(signals[0]).toMatchObject({
        type: 'turn_done',
        status: 'error',
        reason: 'authentication_failed: OAuth token has expired.',
        signedOut: true,
      })
      await back.detach()
    })

    it('says a turn that ended while Tade was away once it is back, when it ended, and once', async () => {
      const was = await setUp()
      await was.hook({ hook_event_name: 'SessionStart', session_id: 's' })
      await was.hook({ hook_event_name: 'UserPromptSubmit', prompt: 'commit and push' })
      await was.adapter.detach()
      // Nobody listening: each hook carries on as ever. Two turns end, and one
      // is said — a turn ended since, not how many.
      expect(
        await was.hook({ hook_event_name: 'Stop', last_assistant_message: 'Done.' }),
      ).toBeNull()
      await was.hook({ hook_event_name: 'UserPromptSubmit', prompt: '<task-notification>' })
      const before = Date.now()
      await was.hook({ hook_event_name: 'Stop', last_assistant_message: 'Pushed.' })
      const after = Date.now()
      expect(was.kinds()).not.toContain('turn_done')

      const { back, signals, kinds } = await comeBack(was)
      await until(() => kinds().includes('idle'))
      expect(kinds()).toEqual(['turn_done', 'idle'])
      expect(signals[0]).toMatchObject({ status: 'ok', run: was.spec.run })
      // Stamped when it ended, not when it was said.
      expect(signals[0]?.at).toBeGreaterThanOrEqual(before)
      expect(signals[0]?.at).toBeLessThanOrEqual(after)

      // Said once: taken, so the next window back has nothing to add.
      expect(existsSync(missedPath(runSocket(was.runDir, was.spec.run)))).toBe(false)
      await back.detach()
      const again = await comeBack(was)
      await was.hook({ hook_event_name: 'UserPromptSubmit', prompt: '<task-notification>' })
      // Idle as it was taken back, with no turn left to say and none under way.
      expect(again.kinds()).toEqual(['idle', 'turn_started'])
    })

    it('says a turn begun since as under way, and its end when Tade is there to hear it', async () => {
      const was = await setUp()
      await was.hook({ hook_event_name: 'SessionStart', session_id: 's' })
      await was.adapter.detach()
      await was.hook({
        hook_event_name: 'StopFailure',
        error: 'rate_limit',
        last_assistant_message: 'Slow down.',
      })
      await was.hook({ hook_event_name: 'UserPromptSubmit', prompt: '<task-notification>' })

      const { signals, kinds } = await comeBack(was)
      await until(() => kinds().includes('turn_started'))
      expect(kinds()).toEqual(['turn_done', 'turn_started'])
      expect(signals[0]).toMatchObject({ status: 'error', reason: 'rate_limit: Slow down.' })
      expect(signals[0]?.at).toBeLessThanOrEqual(signals[1]?.at as number)
      await was.hook({ hook_event_name: 'Stop' })
      expect(kinds()).toEqual(['turn_done', 'turn_started', 'turn_done', 'idle'])
    })

    it('says a permission prompt its hook answered while Tade was away, once it is back, when it was answered, and once', async () => {
      const was = await setUp()
      await was.hook({ hook_event_name: 'SessionStart', session_id: 's' })
      await was.adapter.detach()
      const before = Date.now()
      const said = await was.hook({
        hook_event_name: 'PermissionRequest',
        tool_name: 'Bash',
        tool_input: { command: 'sudo rm -rf /opt/shared' },
        permission_suggestions: [],
      })
      const after = Date.now()
      expect(said?.hookSpecificOutput.decision.behavior).toBe('deny')
      expect(was.kinds()).not.toContain('permission_prompt')

      const { back, signals, kinds } = await comeBack(was)
      await until(() => kinds().includes('idle'))
      expect(kinds()).toEqual(['permission_prompt', 'idle'])
      expect(signals[0]).toMatchObject({
        tool: 'Bash',
        input: { command: 'sudo rm -rf /opt/shared' },
        summary: expect.stringContaining('sudo rm -rf /opt/shared'),
        answered: { allowed: false, by: 'rule' },
      })
      expect(signals[0]?.at).toBeGreaterThanOrEqual(before)
      expect(signals[0]?.at).toBeLessThanOrEqual(after)
      expect(existsSync(answeredPath(runSocket(was.runDir, was.spec.run)))).toBe(false)
      await back.detach()
      const again = await comeBack(was)
      await until(() => again.kinds().length > 0)
      expect(again.kinds()).toEqual(['idle'])
    })

    it('says it could not read what was left, rather than that no turn ended', async () => {
      const was = await setUp()
      await was.adapter.detach()
      writeFileSync(missedPath(runSocket(was.runDir, was.spec.run)), '{"at":')
      const { kinds, warnings } = await comeBack(was)
      expect(warnings).toEqual([expect.stringContaining('is not a turn that ended')])
      await until(() => kinds().length > 0)
      expect(kinds()).toEqual(['idle'])
    })

    it('says nothing of it to a launch, which is a new process, and forgets it', async () => {
      const was = await setUp()
      await was.adapter.detach()
      await was.hook({ hook_event_name: 'Stop' })
      const kept = missedPath(runSocket(was.runDir, was.spec.run))
      expect(existsSync(kept)).toBe(true)

      const launched = await comeBack(was, {})
      expect(existsSync(kept)).toBe(false)
      await was.hook({ hook_event_name: 'SessionStart', session_id: 's' })
      expect(launched.kinds()).toEqual(['started'])
    })

    it('says a prompt answered while Tade was away to a launch too, since it was answered', async () => {
      const was = await setUp()
      await was.adapter.detach()
      await was.hook({
        hook_event_name: 'PermissionRequest',
        tool_name: 'Bash',
        tool_input: { command: 'sudo rm -rf /opt/shared' },
        permission_suggestions: [],
      })
      const launched = await comeBack(was, {})
      await until(() => launched.kinds().length > 0)
      expect(launched.signals).toEqual([
        expect.objectContaining({ type: 'permission_prompt', answered: expect.anything() }),
      ])
    })

    it('says a run taken back between turns is idle, so what is said to it is typed rather than held', async () => {
      const was = await setUp()
      await was.hook({ hook_event_name: 'SessionStart', session_id: 's' })
      await was.hook({ hook_event_name: 'UserPromptSubmit', prompt: 'commit and push' })
      await was.hook({ hook_event_name: 'Stop', last_assistant_message: 'Pushed.' })
      await was.adapter.detach()
      // It missed nothing: its turn ended with Tade there, and none began since.
      // A name it was given after is its own command, not a turn.
      transcribed(was, [
        asked,
        calling,
        answered,
        replied,
        { type: 'system', subtype: 'turn_duration', durationMs: 12_000 },
        {
          type: 'user',
          isMeta: true,
          message: {
            role: 'user',
            content: '<local-command-caveat>Caveat: …</local-command-caveat>',
          },
        },
        {
          type: 'user',
          message: { role: 'user', content: '<command-name>/rename</command-name>' },
        },
        {
          type: 'user',
          message: {
            role: 'user',
            content: '<local-command-stdout>Renamed</local-command-stdout>',
          },
        },
        { type: 'last-prompt', lastPrompt: 'commit and push' },
      ])

      const { back, kinds, typed } = await comeBack(was)
      await until(() => kinds().includes('idle'))
      expect(kinds()).toEqual(['idle'])
      await back.queue(was.spec.run, 'then open a PR')
      expect(typed.join('')).toContain('then open a PR')
    })

    it('says a run taken back in the middle of a turn is in one, since it began, and hears it end', async () => {
      const was = await setUp()
      await was.hook({ hook_event_name: 'SessionStart', session_id: 's' })
      await was.hook({ hook_event_name: 'UserPromptSubmit', prompt: 'commit and push' })
      await was.adapter.detach()
      transcribed(was, [asked, calling, answered])

      const { back, signals, kinds, typed } = await comeBack(was)
      await until(() => kinds().includes('turn_started'))
      expect(kinds()).toEqual(['turn_started'])
      expect(signals[0]?.at).toBe(Date.parse(asked.timestamp))
      // Held for the end of the turn it is in, as anything queued is.
      await back.queue(was.spec.run, 'then open a PR')
      expect(typed).toEqual([])
      await was.hook({ hook_event_name: 'Stop', last_assistant_message: 'Pushed.' })
      await until(() => typed.join('').includes('then open a PR'))
      expect(kinds()).toEqual(['turn_started', 'message', 'turn_done', 'idle'])
    })

    it('answers a hook that reaches it while it takes the run back once it has the run, rather than losing it', async () => {
      const was = await setUp()
      await was.hook({ hook_event_name: 'SessionStart', session_id: 's' })
      await was.adapter.detach()
      await was.hook({ hook_event_name: 'Stop', last_assistant_message: 'Done.' })
      await was.hook({ hook_event_name: 'UserPromptSubmit', prompt: '<task-notification>' })
      // What was left is read once the window is listening, and before it has
      // the run: left as a pipe nobody has written to yet, it holds the window
      // there for as long as the test likes.
      const socket = runSocket(was.runDir, was.spec.run)
      const left = readFileSync(missedPath(socket), 'utf8')
      rmSync(missedPath(socket))
      execFileSync('mkfifo', [missedPath(socket)])
      const { back, kinds } = backAs(was)
      const taken = back.supervise({ ...was.spec, alreadyRunning: true })
      await until(() => existsSync(`${missedPath(socket)}.taking`))

      // The turn begun while Tade was away ends now, in between.
      const stop = askAt(socket, {
        kind: 'hook',
        event: { hook_event_name: 'Stop', last_assistant_message: 'Pushed.' },
      })
      await stop.sent
      await writeFile(`${missedPath(socket)}.taking`, left)
      await taken
      expect(await stop.reply).toEqual({ output: null })
      await until(() => kinds().includes('idle'))
      expect(kinds()).toEqual(['turn_done', 'turn_started', 'message', 'turn_done', 'idle'])
    })

    const which = { question: 'Which?', options: [{ label: 'A' }, { label: 'B' }] }
    const asking = (questions: unknown) => ({
      type: 'assistant',
      message: {
        id: 'm1',
        stop_reason: 'tool_use',
        content: [{ type: 'tool_use', id: 'ask-1', name: 'AskUserQuestion', input: { questions } }],
      },
    })
    const over = {
      type: 'user',
      message: { content: [{ type: 'tool_result', tool_use_id: 'ask-1', content: 'A' }] },
    }
    const pasted = (words: string) => [`\x1b[200~${words}\x1b[201~`, '\r']

    it.each([
      ['that one message answers: it is typed', [asked, asking([which])], []],
      ['of several: it is put away first', [asked, asking([which, which])], ['\x1b']],
      ['answered before: nothing is put away', [asked, asking([which, which]), over], []],
      ['never: nothing is put away', [asked, replied], []],
    ])('reads a form asked while nobody heard, %s', async (_, entries, before) => {
      const was = await setUp()
      await was.adapter.detach()
      transcribed(was, entries)
      const { back, kinds, typed } = await comeBack(was)
      await until(() => kinds().length > 0)
      await back.steer(was.spec.run, 'A')
      expect(typed).toEqual([...before, ...pasted('A')])
    })

    it('says a form asked while nobody heard as up, whole, so it reads as asking and can be answered by its keys', async () => {
      // The Inbox drew such an agent as working, with nothing to press, until
      // a hook happened to say something: a window restarts far more often
      // than an agent answers its own question.
      const was = await setUp()
      await was.adapter.detach()
      const colour = {
        question: 'Which colour?',
        header: 'Colour',
        options: [{ label: 'Red', description: 'warm' }, { label: 'Blue' }],
      }
      const at = '2026-12-16T09:00:05.000Z'
      transcribed(was, [asked, { ...asking([colour]), timestamp: at }])
      const { back, signals, typed } = await comeBack(was)
      await until(() => signals.some((one) => one.type === 'tool_call'))
      const call = signals.find((one) => one.type === 'tool_call')
      expect(call).toMatchObject({
        callId: 'ask-1',
        tool: 'AskUserQuestion',
        asks: 'Which colour?',
        at: Date.parse(at),
        form: {
          id: 'ask-1',
          kind: 'question',
          pressable: true,
          questions: [
            {
              ask: 'Which colour?',
              header: 'Colour',
              options: [
                { label: 'Red', detail: 'warm' },
                { label: 'Blue', detail: null },
              ],
            },
          ],
        },
      })
      // Asked a while ago, so it is drawn: pressed at once.
      await back.answerInLane(was.spec.run, 'ask-1', [[1]])
      expect(typed).toEqual(['2'])
      await expect(back.answerInLane(was.spec.run, 'ask-1', [[1]])).rejects.toThrow('nothing is up')
    })

    it('types nothing where it cannot tell whether a form is up, and says why, until a hook tells it', async () => {
      const was = await setUp()
      await was.adapter.detach()
      const dir = join(was.account, 'projects', '-work-checkout')
      mkdirSync(join(dir, `${sessionIdFor(was.spec.task)}.jsonl`), { recursive: true })
      const { back, kinds, typed } = await comeBack(was)
      await until(() => kinds().includes('idle'))
      const { run } = was.spec
      for (const way of [
        () => back.steer(run, 'A'),
        () => back.queue(run, 'A'),
        () => back.prompt(run, 'A'),
        () => back.name(run, 'Refunds'),
      ]) {
        await expect(way()).rejects.toThrow(WorkerRefusedError)
        await expect(way()).rejects.toThrow(
          /cannot tell whether .* its transcript could not be read/,
        )
      }
      expect(typed).toEqual([])
      expect(await back.whyNotTyped(was.spec.task)).toContain('cannot tell')
      await was.hook({ hook_event_name: 'UserPromptSubmit', prompt: 'A' })
      await back.steer(run, 'B')
      expect(typed).toEqual(pasted('B'))
    })

    it('types what answers nothing into no form, and puts one away for one answer only', async () => {
      const was = await setUp()
      await was.adapter.detach()
      const { back, kinds, typed } = await comeBack(was)
      await until(() => kinds().includes('idle'))
      // Asked as the window opened: what it said by then was nothing.
      transcribed(was, [asked, asking([which, which])])
      await expect(back.name(was.spec.run, 'Refunds')).rejects.toThrow(/has a question up/)
      await expect(back.queue(was.spec.run, 'later')).rejects.toThrow(/has a question up/)
      expect(await back.whyNotTyped(was.spec.task)).toContain('has a question up')
      await Promise.all([back.steer(was.spec.run, 'A'), back.steer(was.spec.run, 'and B')])
      expect(typed).toEqual(['\x1b', ...pasted('A'), ...pasted('and B')])
    })

    it('needs no transcript for a form it heard', async () => {
      const was = await setUp()
      await was.adapter.detach()
      const { back, kinds, typed } = await comeBack(was)
      await until(() => kinds().includes('idle'))
      transcribed(was, [asked, replied])
      await was.hook({
        hook_event_name: 'PreToolUse',
        tool_name: 'AskUserQuestion',
        tool_use_id: 'ask-1',
        tool_input: { questions: [which, which] },
      })
      await back.steer(was.spec.run, 'A')
      expect(typed).toEqual(['\x1b', ...pasted('A')])
    })

    it('types a steer beginning with "/" as words, and one of its declared commands as itself', async () => {
      // "/zatvoreni …" named a route, and Claude Code ran it as a command nobody
      // meant; "/compact" is one a person steers on purpose.
      const was = await setUp()
      await was.adapter.detach()
      transcribed(was, [asked, replied])
      const { back, kinds, typed } = await comeBack(was)
      await until(() => kinds().length > 0)
      await back.steer(was.spec.run, '/zatvoreni never looks up numbers')
      await back.steer(was.spec.run, '/compact')
      expect(typed).toEqual([
        ...pasted('`/zatvoreni` never looks up numbers'),
        ...pasted('/compact'),
      ])
    })

    it('keeps what a form refused as it came back, in order, until the form is answered', async () => {
      const was = await setUp()
      await was.hook({ hook_event_name: 'UserPromptSubmit', prompt: 'go' })
      await was.adapter.detach()
      const { back, kinds, typed, signals } = await comeBack(was)
      await back.queue(was.spec.run, 'first')
      await back.queue(was.spec.run, 'second')
      await until(() => kinds().includes('idle'))
      // Asked as the window opened: what it said by then was nothing.
      transcribed(was, [asked, asking([which])])
      await until(() => kinds().includes('unsent'))
      await back.queue(was.spec.run, 'third')
      expect(typed).toEqual([])
      expect(signals.find((one) => one.type === 'unsent')).toMatchObject({
        stands: 'waiting',
        words: 'first\n\nsecond',
        why: expect.stringContaining('has a question up'),
      })
      // Answered in its lane: a turn is under way, so nothing is said in it.
      await was.hook({
        hook_event_name: 'PostToolUse',
        tool_name: 'AskUserQuestion',
        tool_use_id: 'ask-1',
      })
      expect(typed).toEqual([])
      await was.hook({ hook_event_name: 'Stop' })
      await until(() => typed.length >= 2)
      expect(typed).toEqual(pasted('first\n\nsecond\n\nthird'))
      await was.hook({ hook_event_name: 'UserPromptSubmit', prompt: 'first' })
      await was.hook({ hook_event_name: 'Stop' })
      await back.queue(was.spec.run, 'fourth')
      await until(() => typed.length >= 4)
      expect(typed.slice(2)).toEqual(pasted('fourth'))
    })

    /**
     * A look at whether a form is up, held part way: `sessions` is read in the
     * middle of it, and a pipe there waits until it is written to. Answers once
     * the look is held, with what lets it go on.
     */
    const lookHeld = async (was: Awaited<ReturnType<typeof setUp>>) => {
      mkdirSync(join(was.account, 'sessions'), { recursive: true })
      const pipe = join(was.account, 'sessions', `${process.pid}.json`)
      execFileSync('mkfifo', [pipe])
      const writing = await open(pipe, 'w')
      return async () => {
        rmSync(pipe)
        await writing.close()
      }
    }

    it('types nothing that waits into a turn that began as it looked for a form', async () => {
      const was = await setUp()
      await was.adapter.detach()
      const { back, kinds, typed } = await comeBack(was)
      await until(() => kinds().includes('idle'))
      const held = lookHeld(was)
      const said = back.queue(was.spec.run, 'later')
      const named = back.name(was.spec.run, 'Refunds')
      const goOn = await held
      await was.hook({ hook_event_name: 'UserPromptSubmit', prompt: 'mine first' })
      await goOn()
      await Promise.all([said, named])
      expect(typed).toEqual([])
      await was.hook({ hook_event_name: 'Stop' })
      await until(() => typed.length >= 4)
      expect(typed).toEqual([...pasted('/rename Refunds'), ...pasted('later')])
      expect(kinds()).not.toContain('unsent')
    })

    it('types nothing that waits into the turn a form answered in its lane goes on in', async () => {
      const was = await setUp()
      await was.hook({ hook_event_name: 'UserPromptSubmit', prompt: 'go' })
      await was.adapter.detach()
      const { back, kinds, typed } = await comeBack(was)
      await back.queue(was.spec.run, 'later')
      await until(() => kinds().includes('idle'))
      transcribed(was, [asked, asking([which])])
      await until(() => kinds().includes('unsent'))
      const goOn = await lookHeld(was)
      await was.hook({
        hook_event_name: 'PostToolUse',
        tool_name: 'AskUserQuestion',
        tool_use_id: 'ask-1',
      })
      await goOn()
      // Typed after whatever the look let through.
      await back.steer(was.spec.run, 'now')
      expect(typed).toEqual(pasted('now'))
      await was.hook({ hook_event_name: 'Stop' })
      await until(() => typed.length >= 4)
      expect(typed.slice(2)).toEqual(pasted('later'))
    })

    it('types nothing that waits into a turn only its transcript tells of', async () => {
      const was = await setUp()
      await was.adapter.detach()
      const { back, kinds, typed } = await comeBack(was)
      await until(() => kinds().includes('idle'))
      transcribed(was, [asked, asking([which])])
      await expect(back.queue(was.spec.run, 'no')).rejects.toThrow(/has a question up/)
      // Answered in its lane, and the hook that says so is still on its way.
      transcribed(was, [asked, asking([which]), over])
      await back.queue(was.spec.run, 'later')
      expect(typed).toEqual([])
      expect(kinds()).toEqual(['idle', 'turn_started'])
      await was.hook({ hook_event_name: 'Stop' })
      await until(() => typed.length >= 2)
      expect(typed).toEqual(pasted('later'))
    })

    it('keeps what it cannot tell may be typed, and says it once the transcript can be read', async () => {
      const was = await setUp()
      await was.hook({ hook_event_name: 'UserPromptSubmit', prompt: 'go' })
      await was.adapter.detach()
      const at = join(
        was.account,
        'projects',
        '-work-checkout',
        `${sessionIdFor(was.spec.task)}.jsonl`,
      )
      mkdirSync(at, { recursive: true })
      const { back, kinds, typed, signals } = await comeBack(was)
      await back.queue(was.spec.run, 'later')
      await until(() => kinds().includes('unsent'))
      expect(signals.find((one) => one.type === 'unsent')).toMatchObject({
        stands: 'waiting',
        why: expect.stringContaining('cannot tell'),
      })
      rmSync(at, { recursive: true })
      transcribed(was, [asked, replied])
      await until(() => typed.length >= 2)
      expect(typed).toEqual(pasted('later'))
      // Told once, however often it was tried.
      expect(kinds().filter((kind) => kind === 'unsent')).toHaveLength(1)
    })

    it('leaves nothing where Tade heard it', async () => {
      const was = await setUp()
      await was.hook({ hook_event_name: 'Stop' })
      expect(was.kinds()).toContain('turn_done')
      expect(existsSync(missedPath(runSocket(was.runDir, was.spec.run)))).toBe(false)
    })
  })

  describe('what its status line says', () => {
    const STATUS = (cost: number) =>
      JSON.stringify({
        model: { id: 'claude-opus-5' },
        cost: { total_cost_usd: cost },
        context_window: {
          used_percentage: 20,
          current_usage: { input_tokens: 10, cache_read_input_tokens: 90 },
        },
        rate_limits: { five_hour: { used_percentage: 34, resets_at: 1_800_000_000 } },
      })

    it('is its context and its plan’s limits, and on a plan no money at all', async () => {
      const { adapter, env, signals } = await setUp()
      const drawn = await run(STATUSLINE_PATH, STATUS(0.25), env)
      expect(drawn.stdout).toContain('20% of context')
      await run(STATUSLINE_PATH, STATUS(0.4), env)
      expect(signals.find((s) => s.type === 'context')).toMatchObject({ percent: 20, tokens: 100 })
      // A plan charges a flat fee, so the figure Claude Code keeps is its own
      // guess at what an API would have charged and nobody is charged it.
      // What is used up is the plan's windows, which it does report. It says
      // nothing at all rather than a usage of zeros: a line in the journal
      // that says nothing is still a line in the journal.
      expect(adapter.capabilities.spend.usd).toBe('none')
      expect(signals.filter((s) => s.type === 'usage')).toEqual([])
      expect(adapter.limits()?.windows[0]).toEqual({
        minutes: 300,
        used: 34,
        resetsAt: 1_800_000_000_000,
      })
    })

    it('is its cost as it grows, where an API key is what pays', async () => {
      // Against a key the same estimate is a bill somebody gets, and is worth
      // saying — marked as the estimate it is, and never as a priced figure.
      const { adapter, env, signals } = await setUp('bypass', {
        name: 'billed',
        dir: tmp('tade-claude-billed-'),
        kind: 'api-key',
        key: 'echo sk-test',
      })
      expect(adapter.capabilities.spend.usd).toBe('estimate')
      await run(STATUSLINE_PATH, STATUS(0.25), env)
      await run(STATUSLINE_PATH, STATUS(0.4), env)
      const usd = signals.flatMap((s) => (s.type === 'usage' ? [s.usd] : []))
      expect(usd[0]).toBeCloseTo(0.25)
      expect(usd[1]).toBeCloseTo(0.15)
    })

    it('draws its owner’s own status line when they had one', async () => {
      const { env } = await setUp()
      const drawn = await run(STATUSLINE_PATH, '{}', {
        ...env,
        TADE_CLAUDE_STATUSLINE: 'echo mine',
      })
      expect(drawn.stdout.trim()).toBe('mine')
    })

    it('loads no TypeScript to do it, since it runs on every redraw', async () => {
      // With stripping off, a `.ts` module anywhere on the way fails to load.
      const { env, signals } = await setUp()
      const drawn = await run(STATUSLINE_PATH, STATUS(0.25), env, ['--no-experimental-strip-types'])
      expect(drawn.code).toBe(0)
      expect(drawn.stdout).toContain('20% of context')
      await until(() => signals.some((s) => s.type === 'context'), 5_000)
    })

    it('still draws for an agent handed `statusline.ts` before it was plain JavaScript', async () => {
      const { env } = await setUp()
      const drawn = await run(join(HOOK_PATH, '..', 'statusline.ts'), STATUS(0.25), env)
      expect(drawn.stdout).toContain('20% of context')
    })
  })

  describe('saying things to it', () => {
    const asksNow = (call: string) => ({
      hook_event_name: 'PreToolUse',
      tool_name: 'AskUserQuestion',
      tool_use_id: call,
      tool_input: { questions: [{ question: 'Which?' }, { question: 'And?' }] },
    })

    it('presses no Enter into a form put up as its words were typed', async () => {
      const { adapter, during, hook, spec, typed } = await setUp()
      await hook({ hook_event_name: 'SessionStart' })
      await hook({ hook_event_name: 'UserPromptSubmit', prompt: 'go' })
      during.key = () => hook(asksNow('ask-1'))
      await expect(adapter.steer(spec.run, 'also the webhook')).rejects.toThrow(
        /typed and not sent/,
      )
      expect(typed).toEqual(['\x1b[200~also the webhook\x1b[201~'])
    })

    it('types nothing where one form was put away and another came up', async () => {
      const { adapter, during, hook, spec, typed } = await setUp()
      await hook({ hook_event_name: 'SessionStart' })
      await hook({ hook_event_name: 'UserPromptSubmit', prompt: 'go' })
      await hook(asksNow('ask-1'))
      during.key = () => hook(asksNow('ask-2'))
      await expect(adapter.steer(spec.run, 'both')).rejects.toThrow(/nothing was typed/)
      expect(typed).toEqual(['\x1b'])
    })

    it('says what was queued behind words being typed after them', async () => {
      const { adapter, hook, spec, typed } = await setUp()
      await hook({ hook_event_name: 'SessionStart' })
      await Promise.all([adapter.queue(spec.run, 'one'), adapter.queue(spec.run, 'two')])
      await until(() => typed.length >= 4)
      expect(typed.filter((keys) => keys !== '\r')).toEqual([
        '\x1b[200~one\x1b[201~',
        '\x1b[200~two\x1b[201~',
      ])
    })

    it('types what was queued behind words only once a hook says they began a turn', async () => {
      const { adapter, hook, spec, typed, during } = await setUp(
        'bypass',
        undefined,
        undefined,
        60_000,
      )
      await hook({ hook_event_name: 'SessionStart' })
      // Queued as the first words' Enter is pressed: before any hook can say
      // what it began, while the agent still reads as idle.
      let second: Promise<void> | null = null
      during.key = async (text) => {
        if (text === '\r' && second === null) second = adapter.queue(spec.run, 'two')
      }
      const first = adapter.queue(spec.run, 'one')
      await until(() => second !== null)
      await second
      during.key = null
      await hook({ hook_event_name: 'UserPromptSubmit', prompt: 'one' })
      await first
      expect(typed).toEqual(['\x1b[200~one\x1b[201~', '\r'])
      await hook({ hook_event_name: 'Stop' })
      await until(() => typed.length === 4)
      expect(typed[2]).toBe('\x1b[200~two\x1b[201~')
    })

    it('goes on without the hook where queued words begin no turn, and says so', async () => {
      const { adapter, hook, spec, typed, signals } = await setUp(
        'bypass',
        undefined,
        undefined,
        50,
      )
      await hook({ hook_event_name: 'SessionStart' })
      await Promise.all([adapter.queue(spec.run, '/compact'), adapter.queue(spec.run, 'two')])
      await until(() => typed.length >= 4)
      expect(typed.filter((keys) => keys !== '\r')).toEqual([
        '\x1b[200~/compact\x1b[201~',
        '\x1b[200~two\x1b[201~',
      ])
      const problems = signals.flatMap((one) => (one.type === 'problem' ? [one.text] : []))
      expect(problems[0]).toContain('no hook said they began a turn within 0.05 s')
    })

    it('types what was queued behind a steer to an idle agent only once its turn is heard to begin', async () => {
      const { adapter, hook, spec, typed } = await setUp('bypass', undefined, undefined, 60_000)
      await hook({ hook_event_name: 'SessionStart' })
      // The steer itself is not kept waiting for the hook, and neither is a
      // second steer: only what is no answer waits.
      await adapter.steer(spec.run, 'one')
      await adapter.steer(spec.run, 'also')
      const second = adapter.queue(spec.run, 'two')
      await hook({ hook_event_name: 'UserPromptSubmit', prompt: 'one' })
      await second
      expect(typed.filter((keys) => keys !== '\r')).toEqual([
        '\x1b[200~one\x1b[201~',
        '\x1b[200~also\x1b[201~',
      ])
      await hook({ hook_event_name: 'Stop' })
      await until(() => typed.length === 6)
      expect(typed[4]).toBe('\x1b[200~two\x1b[201~')
    })

    it('goes on without the hook where a steer begins no turn, and says so', async () => {
      const { adapter, hook, spec, typed, signals } = await setUp(
        'bypass',
        undefined,
        undefined,
        50,
      )
      await hook({ hook_event_name: 'SessionStart' })
      await adapter.steer(spec.run, '/compact')
      await adapter.queue(spec.run, 'two')
      expect(typed.filter((keys) => keys !== '\r')).toEqual([
        '\x1b[200~/compact\x1b[201~',
        '\x1b[200~two\x1b[201~',
      ])
      const problems = signals.flatMap((one) => (one.type === 'problem' ? [one.text] : []))
      expect(problems[0]).toContain('words steered into it were sent, and no hook said')
    })

    it('types into the running turn, pasted so several lines arrive as one', async () => {
      const { adapter, hook, spec, typed } = await setUp()
      await hook({ hook_event_name: 'SessionStart' })
      await hook({ hook_event_name: 'UserPromptSubmit', prompt: 'go' })
      await adapter.steer(spec.run, 'also check\nthe webhook')
      expect(typed).toEqual(['\x1b[200~also check\nthe webhook\x1b[201~', '\r'])
    })

    it('holds what is queued, and a new name, until the turn ends', async () => {
      const { adapter, hook, spec, typed } = await setUp()
      await hook({ hook_event_name: 'SessionStart' })
      await hook({ hook_event_name: 'UserPromptSubmit', prompt: 'go' })
      await adapter.queue(spec.run, 'then open a PR')
      await adapter.name(spec.run, 'Refund retries')
      expect(typed).toEqual([])
      await hook({ hook_event_name: 'Stop' })
      await until(() => typed.length === 4)
      expect(typed[0]).toContain('/rename Refund retries')
      expect(typed[2]).toContain('then open a PR')
    })

    const working = async () => {
      const at = await setUp()
      await at.hook({ hook_event_name: 'SessionStart' })
      await at.hook({ hook_event_name: 'UserPromptSubmit', prompt: 'go' })
      return at
    }
    const unsent = (signals: WorkerSignal[]) =>
      signals.flatMap((one) => (one.type === 'unsent' ? [[one.stands, one.words]] : []))
    const form = {
      hook_event_name: 'PreToolUse',
      tool_name: 'AskUserQuestion',
      tool_use_id: 'ask-1',
      tool_input: { questions: [{ question: 'Which?', options: [{ label: 'A' }] }] },
    }

    /**
     * A turn ends, and a form is up before what waited is said: 300 ms later. So
     * both are asked as a hook asks them, with no process to start in between,
     * which alone takes longer than that on a busy machine.
     */
    const formAfterTurn = async ({ runDir, spec }: Awaited<ReturnType<typeof working>>) => {
      const socket = runSocket(runDir, spec.run)
      await askAt(socket, { kind: 'hook', event: { hook_event_name: 'Stop' } }).reply
      await askAt(socket, { kind: 'hook', event: form }).reply
    }

    it.each([['paste'], ['\r']])(
      'never says again what may have been typed: %j failed',
      async (on) => {
        const { adapter, breaking, hook, spec, typed, signals } = await working()
        await adapter.queue(spec.run, 'then open a PR')
        breaking.on = on
        await hook({ hook_event_name: 'Stop' })
        await until(() => unsent(signals).length > 0)
        expect(unsent(signals)).toEqual([['unsure', 'then open a PR']])
        breaking.on = null
        // The next turn's end types what came after it, and not it.
        await adapter.queue(spec.run, 'and then stop')
        await until(
          () => typed.at(-1) === '\r' && typed.some((one) => one.includes('and then stop')),
        )
        expect(typed.filter((one) => one.includes('open a PR'))).toHaveLength(1)
        expect(adapter.takeUnsent(spec.run)).toEqual([])
      },
    )

    it('keeps a new name and what is queued while a form is up, and says each once', async () => {
      const at = await working()
      const { adapter, hook, spec, typed, signals } = at
      await adapter.queue(spec.run, 'first')
      await adapter.name(spec.run, 'Refund retries')
      await formAfterTurn(at)
      await until(() => unsent(signals).length > 0)
      await adapter.queue(spec.run, 'second')
      expect(typed).toEqual([])
      await hook({
        hook_event_name: 'PostToolUse',
        tool_name: 'AskUserQuestion',
        tool_use_id: 'ask-1',
      })
      await until(() => typed.length >= 4)
      expect(typed).toEqual([
        '\x1b[200~/rename Refund retries\x1b[201~',
        '\r',
        '\x1b[200~first\n\nsecond\x1b[201~',
        '\r',
      ])
      expect(unsent(signals)[0]).toEqual(['waiting', 'first'])
    })

    it('gives up what waits when it is let go of, in order, and types none of it after', async () => {
      const at = await working()
      const { adapter, hook, spec, typed, signals } = at
      await adapter.queue(spec.run, 'first')
      await formAfterTurn(at)
      await until(() => unsent(signals).length > 0)
      await adapter.queue(spec.run, 'second')
      const given = adapter.takeUnsent(spec.run)
      expect(given.map((one) => one.typed)).not.toContain(true)
      expect(given.map((one) => one.words).join('\n\n')).toBe('first\n\nsecond')
      await hook({
        hook_event_name: 'PostToolUse',
        tool_name: 'AskUserQuestion',
        tool_use_id: 'ask-1',
      })
      // What is queued from here is what is typed, and only that.
      await adapter.queue(spec.run, 'third')
      await until(() => typed.length >= 2)
      expect(typed).toEqual(['\x1b[200~third\x1b[201~', '\r'])
      expect(adapter.takeUnsent('nobody')).toEqual([])
    })

    it('stops a turn with Escape, and says so itself', async () => {
      const { adapter, hook, spec, typed, signals } = await setUp()
      await hook({ hook_event_name: 'SessionStart' })
      await hook({ hook_event_name: 'UserPromptSubmit', prompt: 'go' })
      await adapter.abort(spec.run)
      expect(typed).toEqual(['\x1b'])
      expect(signals.find((s) => s.type === 'turn_done')).toMatchObject({ status: 'aborted' })
    })

    const asks = (questions: unknown) => ({
      hook_event_name: 'PreToolUse',
      tool_name: 'AskUserQuestion',
      tool_use_id: 'ask-1',
      tool_input: { questions },
    })
    const one = { question: 'Which?', options: [{ label: 'A' }, { label: 'B' }] }

    it.each([
      ['one question with one answer is answered by the message', [one], []],
      ['several are put away first', [one, one], ['\x1b']],
      [
        'one that takes several answers is put away first',
        [{ ...one, multiSelect: true }],
        ['\x1b'],
      ],
      ['a shape it does not know is put away first', undefined, ['\x1b']],
    ])('%s', async (_, questions, before) => {
      const { adapter, hook, spec, typed } = await setUp()
      await hook({ hook_event_name: 'SessionStart' })
      await hook({ hook_event_name: 'UserPromptSubmit', prompt: 'go' })
      await hook(asks(questions))
      await adapter.steer(spec.run, 'A')
      expect(typed).toEqual([...before, '\x1b[200~A\x1b[201~', '\r'])
    })

    it('puts nothing away once the question is over, however it ended', async () => {
      const { adapter, hook, spec, typed } = await setUp()
      await hook({ hook_event_name: 'SessionStart' })
      for (const over of [
        { hook_event_name: 'PostToolUse', tool_name: 'AskUserQuestion', tool_use_id: 'ask-1' },
        { hook_event_name: 'Stop' },
        { hook_event_name: 'UserPromptSubmit', prompt: 'go' },
      ]) {
        await hook(asks([one, one]))
        await hook(over)
        typed.length = 0
        await adapter.steer(spec.run, 'on you go')
        expect(typed, over.hook_event_name).toEqual(['\x1b[200~on you go\x1b[201~', '\r'])
      }
      // A helper's own call ending says nothing of the question.
      await hook(asks([one, one]))
      await hook({ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_use_id: 'other' })
      typed.length = 0
      await adapter.steer(spec.run, 'A, B')
      expect(typed[0]).toBe('\x1b')
    })

    it('says a form it puts away is over, since Claude Code runs no hook for it', async () => {
      const { adapter, hook, spec, signals } = await setUp()
      await hook({ hook_event_name: 'SessionStart' })
      await hook({ hook_event_name: 'UserPromptSubmit', prompt: 'go' })
      await hook(asks([one, one]))
      await adapter.steer(spec.run, 'A, B')
      expect(signals.find((s) => s.type === 'tool_result')).toMatchObject({
        callId: 'ask-1',
        ok: false,
      })
      // Not up any more, so nothing can be pressed on it from elsewhere.
      await expect(adapter.answerInLane(spec.run, 'ask-1', [[0], [0]])).rejects.toThrow(
        /nothing is up/,
      )
    })

    it('puts a plan away before saying what to change in it', async () => {
      const { adapter, hook, spec, typed } = await setUp()
      await hook({ hook_event_name: 'SessionStart' })
      await hook({ ...asks([]), tool_name: 'ExitPlanMode' })
      await adapter.steer(spec.run, 'smaller')
      expect(typed[0]).toBe('\x1b')
    })

    it('types one thing at a time, however many things are said at once', async () => {
      const { adapter, hook, spec, typed } = await setUp()
      await hook({ hook_event_name: 'SessionStart' })
      await hook({ hook_event_name: 'UserPromptSubmit', prompt: 'go' })
      await Promise.all([adapter.steer(spec.run, 'one'), adapter.steer(spec.run, 'two')])
      expect(typed).toEqual(['\x1b[200~one\x1b[201~', '\r', '\x1b[200~two\x1b[201~', '\r'])
    })

    it('never types a model: that would change every new session’s', async () => {
      const { adapter, spec, typed } = await setUp()
      await expect(adapter.setModel(spec.run, { id: 'opus' })).rejects.toThrow(
        /starts the agent again/,
      )
      expect(typed).toEqual([])
    })

    it('points it at a picture it cannot be handed', async () => {
      const { adapter, hook, spec, typed } = await setUp()
      await hook({ hook_event_name: 'SessionStart' })
      await adapter.prompt(spec.run, 'what is wrong here?', [
        { data: Buffer.from('png').toString('base64'), mimeType: 'image/png' },
      ])
      const said = typed[0] ?? ''
      const path = /\[picture: (.+\.png)\]/.exec(said)?.[1] ?? ''
      expect(readFileSync(path, 'utf8')).toBe('png')
      // Kept a week, and gone with the next picture once it is older.
      const old = join(dirname(path), 'old.png')
      writeFileSync(old, 'png')
      const overAWeek = (Date.now() - 8 * 24 * 60 * 60 * 1000) / 1000
      utimesSync(old, overAWeek, overAWeek)
      await adapter.prompt(spec.run, 'and now?', [
        { data: Buffer.from('png').toString('base64'), mimeType: 'image/png' },
      ])
      expect(existsSync(old)).toBe(false)
      expect(readFileSync(path, 'utf8')).toBe('png')
    })
  })

  describe('Tade’s tools', () => {
    it('lends them over MCP, runs them in Tade, and lets it say it is done', async () => {
      const { adapter, env, signals, spec } = await setUp()
      const tools = join(tmp('tcc-'), 'tools.json')
      writeFileSync(
        tools,
        JSON.stringify([
          { name: 'checks_run', description: 'Run the checks.', parameters: { type: 'object' } },
        ]),
      )
      adapter.onSignal(spec.run, (signal) => {
        if (signal.type === 'extension_call') {
          // Tade's own tool comes back the way an extension's does, refused here.
          const own = signal.tool === 'tade_document_ready'
          void adapter.answer(spec.run, signal.callId, {
            ok: !own,
            text: own ? 'write the document there first' : 'all green',
          })
        }
      })
      const lines = [
        { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } },
        { jsonrpc: '2.0', id: 2, method: 'tools/list' },
        {
          jsonrpc: '2.0',
          id: 3,
          method: 'tools/call',
          params: { name: 'checks_run', arguments: {} },
        },
        {
          jsonrpc: '2.0',
          id: 4,
          method: 'tools/call',
          params: { name: 'tade_done', arguments: { summary: 'fixed it' } },
        },
        {
          jsonrpc: '2.0',
          id: 5,
          method: 'tools/call',
          params: { name: 'tade_document_ready', arguments: { ask: 'A or B?' } },
        },
      ]
      const server = spawn(process.execPath, [MCP_PATH], {
        env: { ...process.env, ...env, TADE_EXTENSION_TOOLS: tools },
      })
      const answers: Array<{ id: number; result: Record<string, unknown> }> = []
      let buffer = ''
      server.stdout.on('data', (chunk: Buffer) => {
        buffer += chunk.toString('utf8')
        for (let end = buffer.indexOf('\n'); end >= 0; end = buffer.indexOf('\n')) {
          answers.push(JSON.parse(buffer.slice(0, end)))
          buffer = buffer.slice(end + 1)
        }
      })
      for (const line of lines) server.stdin.write(`${JSON.stringify(line)}\n`)
      await until(() => answers.length === 5)
      server.kill()
      const by = (id: number) => answers.find((answer) => answer.id === id)?.result
      expect(((by(2)?.tools ?? []) as Array<{ name: string }>).map((tool) => tool.name)).toEqual([
        'checks_run',
        'tade_document_ready',
        'tade_leftovers',
        'tade_done',
      ])
      expect(by(3)).toEqual({ content: [{ type: 'text', text: 'all green' }], isError: false })
      expect(
        signals.find((s) => s.type === 'extension_call' && s.tool === 'tade_document_ready'),
      ).toMatchObject({ input: { ask: 'A or B?' } })
      expect(by(5)).toEqual({
        content: [{ type: 'text', text: 'write the document there first' }],
        isError: true,
      })
      expect(signals.find((s) => s.type === 'done')).toMatchObject({ summary: 'fixed it' })
    })

    it('tells Tade when Claude Code gives a call up, and answers nobody for it', async () => {
      const { adapter, env, signals, spec } = await setUp()
      const server = spawn(process.execPath, [MCP_PATH], { env: { ...process.env, ...env } })
      const answers: Array<{ id: number; result: Record<string, unknown> }> = []
      let buffer = ''
      server.stdout.on('data', (chunk: Buffer) => {
        buffer += chunk.toString('utf8')
        for (let end = buffer.indexOf('\n'); end >= 0; end = buffer.indexOf('\n')) {
          answers.push(JSON.parse(buffer.slice(0, end)))
          buffer = buffer.slice(end + 1)
        }
      })
      const write = (line: unknown) => server.stdin.write(`${JSON.stringify(line)}\n`)
      const run = (id: number) =>
        write({
          jsonrpc: '2.0',
          id,
          method: 'tools/call',
          params: {
            name: 'checks_run',
            arguments: {},
            _meta: { 'claudecode/toolUseId': `t${id}` },
          },
        })
      run(1)
      await until(() => signals.some((s) => s.type === 'extension_call'))
      write({
        jsonrpc: '2.0',
        method: 'notifications/cancelled',
        params: { requestId: 1, reason: 'sent no response or progress for 1800s; aborting' },
      })
      await until(() => signals.some((s) => s.type === 'extension_cancelled'))
      expect(signals.find((s) => s.type === 'extension_cancelled')).toMatchObject({ callId: 't1' })
      // What Tade answers once the tool has stopped reaches nobody, and the
      // next call is answered as ever.
      await adapter.answer(spec.run, 't1', { ok: false, text: 'stopped' })
      run(2)
      await until(() => signals.filter((s) => s.type === 'extension_call').length === 2)
      await adapter.answer(spec.run, 't2', { ok: true, text: 'all green' })
      await until(() => answers.length === 1)
      // A cancel for a call already answered stops nothing.
      write({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 2 } })
      write({ jsonrpc: '2.0', id: 3, method: 'ping' })
      await until(() => answers.length === 2)
      server.kill()
      expect(answers[0]).toMatchObject({ id: 2, result: { isError: false } })
      expect(signals.filter((s) => s.type === 'extension_cancelled')).toHaveLength(1)
    })

    it('says Tade is closed only when nothing is listening, and not when it took the call and hung up', async () => {
      const dir = tmp('tade-hangs-up-')
      const listener = createServer((socket) => {
        socket.once('data', () => socket.destroy())
      })
      const path = join(dir, 's')
      await new Promise<void>((resolve) => listener.listen(path, resolve))
      const said = async (socket: string): Promise<string> => {
        const server = spawn(process.execPath, [MCP_PATH], {
          env: { ...process.env, TADE_RUN_SOCKET: socket },
        })
        let out = ''
        server.stdout.on('data', (chunk: Buffer) => {
          out += chunk.toString('utf8')
        })
        server.stdin.write(
          `${JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: { name: 'checks_run', arguments: {} },
          })}\n`,
        )
        await until(() => out.includes('\n'), 30_000)
        server.kill()
        return out
      }
      expect(await said(path)).toContain('Tade took checks_run and no answer came back')
      await new Promise((resolve) => listener.close(resolve))
      expect(await said(join(dir, 'nobody'))).toContain(
        'Tade is not open, so checks_run cannot run right now',
      )
    }, 60_000)

    it('waits out a busy window on tade_done, and says Tade is closed only when nothing is listening', async () => {
      const dir = tmp('tade-busy-')
      const listen = async (name: string, onLine: (socket: Socket, line: string) => void) => {
        const listener = createServer((socket) => {
          socket.once('data', (chunk) => onLine(socket, chunk.toString('utf8')))
        })
        const path = join(dir, name)
        await new Promise<void>((resolve) => listener.listen(path, resolve))
        return { path, close: () => new Promise((resolve) => listener.close(resolve)) }
      }
      const busy = await listen('busy', (socket) => {
        setTimeout(() => socket.end('{"ok":true}\n'), 5_500)
      })
      const hangsUp = await listen('hangs-up', (socket, line) => {
        if (line.includes('"kind":"call"')) socket.end('{"ok":true,"text":"Left it."}\n')
        else socket.destroy()
      })
      const said = async (socket: string, more: Record<string, unknown> = {}): Promise<string> => {
        const server = spawn(process.execPath, [MCP_PATH], {
          env: { ...process.env, TADE_RUN_SOCKET: socket },
        })
        let out = ''
        server.stdout.on('data', (chunk: Buffer) => {
          out += chunk.toString('utf8')
        })
        server.stdin.write(
          `${JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: { name: 'tade_done', arguments: { summary: 'fixed it', ...more } },
          })}\n`,
        )
        await until(() => out.includes('\n'), 30_000)
        server.kill()
        return out
      }
      expect(await said(busy.path)).toContain('Tade has it: this task is finished.')
      const left = [{ title: 'a', where: 'src/a.ts:1', why: 'not mine', sure: 'certain' }]
      const unheard = await said(hangsUp.path, { leftovers: left })
      expect(unheard).toContain('Tade took tade_done and no answer came back')
      expect(unheard).toContain('Left it.')
      expect(unheard).not.toContain('Tade is not open')
      await Promise.all([busy.close(), hangsUp.close()])
      expect(await said(join(dir, 'nobody'))).toContain(
        'Tade is not open, so it cannot be told yet',
      )
    }, 60_000)

    it('reports what it left before it says it is done, and is not done when Tade refuses it', async () => {
      const { adapter, env, signals, spec } = await setUp()
      let refuse = false
      adapter.onSignal(spec.run, (signal) => {
        if (signal.type === 'extension_call') {
          void adapter.answer(spec.run, signal.callId, {
            ok: !refuse,
            text: refuse ? 'item 1 has no where' : 'What you left is put to the orchestrator.',
          })
        }
      })
      const left = [
        { title: 'a', where: 'src/a.ts:1', why: 'not mine', sure: 'certain' },
        { title: 'b', where: 'pnpm test', why: 'not mine', sure: 'unsure' },
      ]
      const server = spawn(process.execPath, [MCP_PATH], { env: { ...process.env, ...env } })
      const answers: Array<{ id: number; result: Record<string, unknown> }> = []
      let buffer = ''
      server.stdout.on('data', (chunk: Buffer) => {
        buffer += chunk.toString('utf8')
        for (let end = buffer.indexOf('\n'); end >= 0; end = buffer.indexOf('\n')) {
          answers.push(JSON.parse(buffer.slice(0, end)))
          buffer = buffer.slice(end + 1)
        }
      })
      const done = (id: number) =>
        server.stdin.write(
          `${JSON.stringify({
            jsonrpc: '2.0',
            id,
            method: 'tools/call',
            params: {
              name: 'tade_done',
              arguments: { summary: 'socket decides', leftovers: left },
            },
          })}\n`,
        )
      done(1)
      await until(() => answers.length === 1)
      expect(answers[0]?.result).toEqual({
        content: [
          {
            type: 'text',
            text: 'Tade has it: this task is finished. What you left is put to the orchestrator.',
          },
        ],
        isError: false,
      })
      const call = signals.findIndex((s) => s.type === 'extension_call')
      expect(signals[call]).toMatchObject({
        tool: 'tade_leftovers',
        input: { items: left, finishing: true },
      })
      expect(signals.findIndex((s) => s.type === 'done')).toBeGreaterThan(call)
      refuse = true
      done(2)
      await until(() => answers.length === 2)
      server.kill()
      expect(answers[1]?.result).toEqual({
        content: [
          {
            type: 'text',
            text: 'Nothing is finished yet: what you left was not taken. item 1 has no where',
          },
        ],
        isError: true,
      })
      expect(signals.filter((s) => s.type === 'done')).toHaveLength(1)
    })
  })

  describe('its models', () => {
    const one = () => new ClaudeAdapter({ runDir: tmp('tcc-'), configDir: tmp('tade-claude-a-') })

    it('are the names Claude Code keeps for the newest of each line', async () => {
      expect((await one().models()).map((model) => model.id)).toEqual([
        'anthropic/opus',
        'anthropic/sonnet',
        'anthropic/fable',
        'anthropic/haiku',
      ])
    })

    it('are found the way people say them, and a full name is taken as said', async () => {
      const adapter = one()
      expect(await adapter.resolveModel('opus 5')).toEqual({
        ok: true,
        provider: 'anthropic',
        id: 'opus',
      })
      expect(await adapter.resolveModel('the Sonnet model')).toMatchObject({ id: 'sonnet' })
      expect(await adapter.resolveModel('claude-opus-5[1m]')).toMatchObject({
        id: 'claude-opus-5[1m]',
      })
      const other = await adapter.resolveModel('gpt 5')
      expect(other.ok).toBe(false)
    })
  })

  describe('its accounts', () => {
    it('makes a second one ready: its own folder, your settings linked in, first run done', async () => {
      const home = tmp('tade-claude-home-')
      mkdirSync(join(home, '.claude', 'skills'), { recursive: true })
      writeFileSync(join(home, '.claude', 'settings.json'), '{"theme":"dark"}')
      const dir = join(tmp('tade-accounts-'), 'work')
      const work = new ClaudeAdapter({
        runDir: tmp('tcc-'),
        home,
        account: { name: 'work', dir, kind: 'subscription' },
      })
      await work.prepareAccount(true)
      expect(readFileSync(join(dir, 'settings.json'), 'utf8')).toBe('{"theme":"dark"}')
      expect(lstatSync(join(dir, 'skills')).isSymbolicLink()).toBe(true)
      expect(JSON.parse(readFileSync(join(dir, '.claude.json'), 'utf8'))).toEqual({
        hasCompletedOnboarding: true,
      })
      // Never its sign-in: that is what makes it a second account.
      expect(existsSync(join(dir, '.credentials.json'))).toBe(false)
      expect(statSync(dir).mode & 0o777).toBe(0o700)
    })

    it('signs in with Claude Code’s own sign-in, pointed at its folder', () => {
      const dir = '/accounts/work'
      const work = new ClaudeAdapter({
        runDir: tmp('tcc-'),
        account: { name: 'work', dir, kind: 'subscription' },
      })
      expect(work.signIn()?.launch).toEqual({
        command: 'claude',
        args: ['auth', 'login', '--claudeai'],
        env: { CLAUDE_CONFIG_DIR: dir },
      })
    })

    it('pays with a key read when it is needed, never written into the launch', async () => {
      const keyed = new ClaudeAdapter({
        runDir: tmp('tcc-'),
        account: { name: 'ci', dir: tmp('tade-acct-'), kind: 'api-key', key: "print-key 'ci'" },
      })
      expect(keyed.signIn()).toBeNull()
      expect(await keyed.account()).toMatchObject({ signedIn: true, method: 'api-key' })
      const launch = keyed.launchSpec({ run: 'a/t/agent', task: 'a/t', cwd: '/wt', prompt: '' })
      const settings = JSON.parse(
        readFileSync(launch.args[launch.args.indexOf('--settings') + 1] ?? '', 'utf8'),
      )
      expect(settings.apiKeyHelper).toBe("print-key 'ci'")
      expect(JSON.stringify(launch)).not.toContain('sk-')
    })

    it('carries a conversation to another account, so the agent goes on there', async () => {
      const a = tmp('tade-acct-')
      const b = tmp('tade-acct-')
      const from = new ClaudeAdapter({ runDir: tmp('tcc-'), configDir: a })
      const to = new ClaudeAdapter({ runDir: tmp('tcc-'), configDir: b })
      const id = sessionIdFor('app/refunds')
      mkdirSync(join(a, 'projects', '-wt-refunds', id, 'subagents'), { recursive: true })
      writeFileSync(join(a, 'projects', '-wt-refunds', `${id}.jsonl`), '{"said":"hi"}\n')
      writeFileSync(join(a, 'projects', '-wt-refunds', id, 'subagents', 's.jsonl'), '{}\n')
      expect(await from.carryConversation('app/refunds', '/wt/refunds', to)).toBe(true)
      expect(await to.hasConversation('app/refunds', '/wt/refunds')).toBe(true)
      expect(existsSync(join(b, 'projects', '-wt-refunds', id, 'subagents', 's.jsonl'))).toBe(true)
      expect(await from.carryConversation('app/none', '/wt/none', to)).toBe(false)
    })
  })

  it('has a conversation once Claude Code has written its transcript', async () => {
    const { adapter, account, spec } = await setUp()
    expect(await adapter.hasConversation(spec.task, spec.cwd)).toBe(false)
    mkdirSync(join(account, 'projects', 'x'), { recursive: true })
    writeFileSync(join(account, 'projects', 'x', `${sessionIdFor(spec.task)}.jsonl`), '')
    expect(await adapter.hasConversation(spec.task, spec.cwd)).toBe(true)
  })

  it('looks for a conversation where the environment it was given says Claude Code keeps them', async () => {
    // The `claude` it starts inherits CLAUDE_CONFIG_DIR, so a transcript in
    // the real home is one that process has never heard of: taking it up
    // again there is "No conversation found with session ID".
    const home = tmp('tade-claude-home-')
    const named = tmp('tade-claude-env-')
    const id = sessionIdFor('app/t')
    mkdirSync(join(home, '.claude', 'projects', 'x'), { recursive: true })
    writeFileSync(join(home, '.claude', 'projects', 'x', `${id}.jsonl`), '')
    const one = new ClaudeAdapter({ runDir: tmp('tcc-'), home, env: { CLAUDE_CONFIG_DIR: named } })
    expect(await one.hasConversation('app/t', '/wt/t')).toBe(false)
    mkdirSync(join(named, 'projects', 'x'), { recursive: true })
    writeFileSync(join(named, 'projects', 'x', `${id}.jsonl`), '')
    expect(await one.hasConversation('app/t', '/wt/t')).toBe(true)
  })
})

describe('the conversation Tade draws itself, when the window closes', () => {
  /** A `claude` that says nothing, never ends by itself, and writes down where it is. */
  const stubborn = (): string => {
    const bin = join(tmp('tade-claude-fake-'), 'claude')
    // Asked what it takes before it is started (`optionsOf`), it says nothing.
    // Its pid is moved into place whole: `echo $$ > pid` is a file that exists
    // before the number is in it, and an empty one read as pid 0 — which
    // `kill(0, 0)` finds alive for ever, because it is this test's own group.
    writeFileSync(
      bin,
      '#!/bin/sh\n[ "$1" = "--help" ] && exit 0\necho $$ > "$0.pid-"\nmv "$0.pid-" "$0.pid"\nexec sleep 600\n',
    )
    chmodSync(bin, 0o755)
    return bin
  }
  const alive = (pid: number): boolean => {
    try {
      process.kill(pid, 0)
      return true
    } catch {
      return false
    }
  }

  // Let go of rather than ended, its pipes held Tade open after its window had
  // closed, and its reaper waits for Tade to have gone: each waited on the
  // other until a second ctrl+c.
  for (const how of ['detach', 'shutdown'] as const) {
    it(`is ended on ${how}, because nobody could find it again`, async () => {
      const bin = stubborn()
      const one = new ClaudeAdapter({
        runDir: tmp('tcc-'),
        configDir: tmp('tade-claude-account-'),
        home: tmp('tade-claude-home-'),
        bin,
        type: async () => {},
      })
      await one.start({
        run: 'tade/orchestrator/agent',
        task: 'tade/orchestrator',
        cwd: tmp('tade-claude-cwd-'),
        prompt: '',
      })
      await until(() => existsSync(`${bin}.pid`))
      const pid = Number(readFileSync(`${bin}.pid`, 'utf8'))
      expect(alive(pid)).toBe(true)
      await one[how]()
      expect(await one.list()).toEqual([])
      await until(() => !alive(pid))
    })
  }
})

describe('writesOf', () => {
  it('says which file each of its editing tools writes, and nothing for any other', () => {
    expect(writesOf('Edit', { file_path: '/repo/src/a.ts', old_string: 'a' })).toEqual([
      '/repo/src/a.ts',
    ])
    expect(writesOf('Write', { file_path: '/repo/b.ts' })).toEqual(['/repo/b.ts'])
    expect(writesOf('NotebookEdit', { notebook_path: '/repo/n.ipynb' })).toEqual(['/repo/n.ipynb'])
    expect(writesOf('Read', { file_path: '/repo/src/a.ts' })).toEqual([])
    expect(writesOf('Edit', {})).toEqual([])
  })
})
