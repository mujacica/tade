import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { WorkerSignal } from '@tade/harnesses-core'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { ClaudeAdapter } from '../src/adapter.ts'
import { askedBare, isBare, lastThatAnswered, notBare } from '../src/bare.ts'
import { optionsOf } from '../src/installed.ts'
import { sessionIdFor } from '../src/transcript.ts'

// A Claude Code whose `-p` runs bare, made up: none has come out. What it says
// is what 2.1.326 really says when `--bare` is passed to it by hand.

/** Its own tools, as 2.1.326 lists them: bare, and any other way. */
const BARE_TOOLS = ['Bash', 'Edit', 'Read']
const TOOLS = ['Task', 'Bash', 'Edit', 'Read', 'Skill', 'TaskStop', 'WebSearch', 'Write']

/** What 2.1.326 says of `--bare`. */
const BARE_HELP = [
  '  --bare                                Minimal mode: skip hooks, LSP, plugin',
  '                                        sync. Sets CLAUDE_CODE_SIMPLE=1. Turns "off"',
]

/**
 * A `claude` 2.2.0 that runs bare unless `off` is on its line, and answers a
 * bare turn the way a real one does on a plan: it is not signed in.
 */
function fakeClaude(help: string[], off: string | null, signedIn = false): string {
  const bin = join(tmp('tade-claude-bare-'), 'claude')
  writeFileSync(
    bin,
    [
      '#!/usr/bin/env node',
      "const { writeFileSync } = require('node:fs')",
      `const help = ${JSON.stringify(help)}`,
      "if (process.argv[2] === '--help') { console.log(help.join('\\n')); process.exit(0) }",
      'const args = process.argv.slice(2)',
      "writeFileSync(__filename + '.args', JSON.stringify(args))",
      `const bare = !args.includes(${JSON.stringify(off)})`,
      'const say = (event) => process.stdout.write(JSON.stringify(event) + "\\n")',
      "let rest = ''",
      "process.stdin.on('data', (chunk) => {",
      '  rest += chunk',
      "  for (let end = rest.indexOf('\\n'); end >= 0; end = rest.indexOf('\\n')) {",
      '    rest = rest.slice(end + 1)',
      `    const tools = bare ? ${JSON.stringify(BARE_TOOLS)} : ${JSON.stringify(TOOLS)}`,
      "    say({ type: 'system', subtype: 'init', session_id: 'same', tools: [...tools, 'mcp__tade__tade_status'], claude_code_version: '2.2.0' })",
      `    const unsigned = bare && !${signedIn}`,
      "    const text = unsigned ? 'Not logged in · Please run /login' : 'Here.'",
      "    say({ type: 'assistant', message: { model: unsigned ? '<synthetic>' : 'opus', content: [{ type: 'text', text }] }, ...(unsigned ? { error: 'authentication_failed' } : {}) })",
      "    say({ type: 'result', subtype: 'success', result: text, is_error: unsigned })",
      '  }',
      '})',
    ].join('\n'),
  )
  chmodSync(bin, 0o755)
  return bin
}

/** One line of Claude Code's own record. */
const answer = (version: string, model = 'opus') =>
  JSON.stringify({ type: 'assistant', version, message: { model, content: [] } })

describe('the option that turns bare off', () => {
  const offered = async (help: string[]) =>
    notBare(await optionsOf(fakeClaude(help, null), process.env))

  it('is none where Claude Code lists none, which is today', async () => {
    expect(await offered(BARE_HELP)).toEqual([])
    expect(notBare(null)).toEqual([])
  })

  it('is --no-bare where it is listed, and not where a description only names it', async () => {
    expect(await offered([...BARE_HELP, '  --no-bare    Run in full'])).toEqual(['--no-bare'])
    expect(
      await offered([
        ...BARE_HELP,
        '                                        --no-bare is not here',
      ]),
    ).toEqual([])
  })

  it('is --bare itself where it takes a word for off', async () => {
    expect(await offered(['  --bare <on|off>    Minimal mode'])).toEqual(['--bare=off'])
    expect(
      await offered([
        '  --bare [value]   Minimal mode',
        '               (choices: "true", "false")',
      ]),
    ).toEqual(['--bare=false'])
    expect(await offered(['  --bare <dir>    Turns things off in a folder'])).toEqual([])
  })
})

describe('a bare run', () => {
  it('is one with none of the tools every other run has', () => {
    expect(isBare({ tools: [...BARE_TOOLS, 'mcp__tade__tade_status'] })).toBe(true)
    expect(isBare({ tools: TOOLS })).toBe(false)
  })

  it('is not read into a line that lists no tools', () => {
    expect(isBare({})).toBe(false)
    expect(isBare({ tools: [] })).toBe(false)
    expect(isBare({ tools: 'Bash' })).toBe(false)
  })

  it('may be one somebody asked for', () => {
    expect(askedBare(['--bare'], {})).toBe(true)
    expect(askedBare([], { CLAUDE_CODE_SIMPLE: '1' })).toBe(true)
    expect(askedBare([], { CLAUDE_CODE_SIMPLE: '0' })).toBe(false)
    expect(askedBare([], {})).toBe(false)
  })
})

describe('the version that answered last', () => {
  const record = (lines: string[]) => {
    const file = join(tmp('tade-claude-record-'), 'one.jsonl')
    writeFileSync(file, lines.join('\n'))
    return file
  }

  it('is the newest line by an older one, and never a sign-in error', async () => {
    const file = record([
      answer('2.1.300'),
      answer('2.1.326'),
      answer('2.1.999', '<synthetic>'),
      answer('2.2.0'),
      '{"type":"assistant","ver',
    ])
    expect(await lastThatAnswered(file, '2.2.0')).toBe('2.1.326')
    expect(await lastThatAnswered(file, '2.1.300')).toBeNull()
  })

  it('is found far from the end, and behind a line longer than one read', async () => {
    const long = JSON.stringify({ type: 'user', text: 'ä'.repeat(400_000) })
    const file = record([answer('2.1.1'), answer('2.1.326'), long, answer('2.2.0'), long, ''])
    expect(await lastThatAnswered(file, '2.2.0')).toBe('2.1.326')
  })

  it('is none in an empty record', async () => {
    expect(await lastThatAnswered(record([]), '2.2.0')).toBeNull()
  })
})

describe('the orchestrator on a Claude Code that runs bare', () => {
  let adapter: ClaudeAdapter | null = null
  afterEach(async () => {
    await adapter?.shutdown()
    adapter = null
  })

  const run = 'tade/orchestrator/agent'
  const task = 'tade/orchestrator'

  /** Two turns said to it: what it was started with, and what it said. */
  async function turns(bin: string, over: { before?: string[]; args?: string[] } = {}) {
    const configDir = tmp('tade-claude-account-')
    if (over.before) {
      mkdirSync(join(configDir, 'projects', 'here'), { recursive: true })
      writeFileSync(
        join(configDir, 'projects', 'here', `${sessionIdFor(task)}.jsonl`),
        over.before.join('\n'),
      )
    }
    adapter = new ClaudeAdapter({
      runDir: tmp('tcc-'),
      configDir,
      home: tmp('tade-claude-home-'),
      bin,
      type: async () => {},
      ...(over.args ? { args: over.args } : {}),
    })
    const signals: WorkerSignal[] = []
    adapter.onSignal(run, (signal) => signals.push(signal))
    await adapter.start({ run, task, cwd: tmp('tade-claude-cwd-'), prompt: '' })
    const until = async (done: () => boolean) => {
      const deadline = Date.now() + 10_000
      while (!done()) {
        if (Date.now() > deadline) throw new Error('it never came')
        await new Promise((resolve) => setTimeout(resolve, 10))
      }
    }
    for (let turn = 1; turn <= 2; turn++) {
      await adapter.prompt(run, 'where are we?')
      await until(() => signals.filter((one) => one.type === 'idle').length === turn)
    }
    expect(existsSync(`${bin}.args`)).toBe(true)
    return {
      args: JSON.parse(readFileSync(`${bin}.args`, 'utf8')) as string[],
      signals,
      until,
      problems: () => signals.flatMap((one) => (one.type === 'problem' ? [one.text] : [])),
      ended: signals.flatMap((one) => (one.type === 'turn_done' ? [one.reason ?? one.status] : [])),
      said: signals.flatMap((one) => (one.type === 'message' ? [one.text] : [])),
    }
  }

  it('says it ran bare and which version answered last, once, and no sign-in error', async () => {
    const bin = fakeClaude(BARE_HELP, null)
    const got = await turns(bin, { before: [answer('2.1.326')] })
    await got.until(() => got.problems().length > 0)
    expect(got.args).not.toContain('--no-bare')
    expect(got.problems()).toHaveLength(1)
    expect(got.problems()[0]).toContain('Claude Code 2.2.0 runs `claude -p` in bare mode')
    expect(got.problems()[0]).toContain('found no option')
    expect(got.problems()[0]).toContain('answered in this conversation is 2.1.326')
    expect(got.said).toEqual([])
    expect(got.ended).toHaveLength(2)
    for (const reason of got.ended) {
      expect(reason).toContain('bare mode')
      expect(reason).not.toContain('/login')
    }
  }, 60_000)

  it('says so where the turn works too: the hooks and instructions are gone either way', async () => {
    const got = await turns(fakeClaude(BARE_HELP, null, true))
    await got.until(() => got.problems().length > 0)
    expect(got.problems()[0]).toContain('could not tell which one')
    expect(got.said).toEqual(['Here.', 'Here.'])
    expect(got.ended).toEqual(['ok', 'ok'])
  }, 60_000)

  it('turns it off where that is offered, and says nothing', async () => {
    const help = [...BARE_HELP, '  --no-bare                             Run in full']
    const got = await turns(fakeClaude(help, '--no-bare'))
    expect(got.args).toContain('--no-bare')
    expect(got.problems()).toEqual([])
    expect(got.said).toEqual(['Here.', 'Here.'])
  }, 60_000)

  it('says it was asked to turn it off, where it ran bare all the same', async () => {
    const help = [...BARE_HELP, '  --no-bare                             Run in full']
    const got = await turns(fakeClaude(help, 'never'))
    await got.until(() => got.problems().length > 0)
    expect(got.problems()[0]).toContain('still ran bare')
  }, 60_000)

  it('leaves one somebody asked for alone', async () => {
    const help = [...BARE_HELP, '  --no-bare                             Run in full']
    const got = await turns(fakeClaude(help, null, true), { args: ['--bare'] })
    expect(got.args).not.toContain('--no-bare')
    expect(got.problems()).toEqual([])
  }, 60_000)
})
