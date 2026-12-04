import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { until } from '@tade/drivers-core/conformance'
import type { WorkerSignal } from '@tade/harnesses-core'
import { afterEach, describe, expect, it } from 'vitest'
import { type FakeAnthropic, startFakeAnthropic } from '../../../../test/fixtures/fake-anthropic.ts'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { ClaudeAdapter } from '../src/adapter.ts'
import { CLAUDE_CONVERSATION } from '../src/conversation.ts'
import { sessionIdFor } from '../src/transcript.ts'

// What one machine's Claude Code was told of its own machine — where it works,
// its instruction files, its agent types — is not said to another's: taken in
// as it was written, each machine's list undid the other's, and every change
// of machines sent the whole of CLAUDE.md and every agent type again.

const TASK = 'tade/orchestrator-changing'
const RUN = `${TASK}/run`

/** An attachment as Claude Code writes one: what it sends of it beside it, as it sent it. */
function told(attachment: Record<string, unknown>, text: string): string {
  return JSON.stringify({
    parentUuid: 'before',
    isSidechain: false,
    attachment,
    type: 'attachment',
    uuid: 'an-entry',
    timestamp: '2026-12-03T17:35:05.596Z',
    rendered: [{ content: `<system-reminder>\n${text}\n</system-reminder>` }],
    renderedRole: 'system',
    userType: 'external',
    cwd: '/Users/me/tade',
    sessionId: sessionIdFor(TASK),
    version: '2.1.326',
  })
}

const OF_A_MACHINE = [
  told({ type: 'environment', snapshot: { workingDirectory: '/Users/me/tade' } }, '# Environment'),
  told({ type: 'instructions', files: [{ path: '/Users/me/CLAUDE.md', content: 'x' }] }, 'x'),
  told({ type: 'agent_listing_delta', addedTypes: ['alpha'], addedLines: ['- alpha'] }, '- alpha'),
]

describe('what a machine was told of itself, on another machine', () => {
  it.each(OF_A_MACHINE)(
    'is taken in as nothing to send, and reads as it was written: %s',
    (line) => {
      const read = CLAUDE_CONVERSATION.read(line)
      if (read.kind !== 'entry') throw new Error('expected an entry')
      // What travels is what it always was: a machine on an older Tade compares it equal.
      expect(read.text).toBe(line.replace('"cwd":"/Users/me/tade"', '"cwd":""'))
      const here = CLAUDE_CONVERSATION.localised(read.text, { cwd: '/srv/tade' })
      const taken = JSON.parse(here)
      const was = JSON.parse(line)
      expect(taken.rendered).toEqual([])
      expect(taken.attachment.type).not.toBe(was.attachment.type)
      expect([taken.uuid, taken.parentUuid, taken.cwd]).toEqual(['an-entry', 'before', '/srv/tade'])
      expect(CLAUDE_CONVERSATION.read(here)).toEqual(read)
      // Taken in twice — the copy of a copy — it is the same again.
      expect(CLAUDE_CONVERSATION.localised(read.text, { cwd: '/srv/tade' })).toBe(here)
    },
  )

  it('keeps every other attachment as it was: what somebody said while it worked, a file', () => {
    for (const type of ['queued_command', 'file', 'skill_listing', 'date', 'hook_success']) {
      const line = told({ type, prompt: 'and the other thing' }, 'and the other thing')
      const read = CLAUDE_CONVERSATION.read(line)
      if (read.kind !== 'entry') throw new Error('expected an entry')
      const here = CLAUDE_CONVERSATION.localised(read.text, { cwd: '/Users/me/tade' })
      expect(here, type).toBe(line)
    }
  })
})

describe.runIf(installed())('a conversation that changes machines, against the claude here', () => {
  const machines: Machine[] = []
  let model: FakeAnthropic | null = null
  afterEach(async () => {
    for (const one of machines.splice(0)) await one.adapter.shutdown()
    await model?.close()
  })

  it('sends only what was said since, every message and tool answer of it, from the same beginning', async () => {
    // One model for both, so no id of a message or a call is ever said twice.
    const tools: Call[] = []
    model = await startFakeAnthropic({ tools, finalText: 'Done.' })
    const at = { url: model.url, requests: model.requests, tools }
    const server = await machine('server', at, { agents: ['vps-only'] })
    const laptop = await machine('laptop', at, { guide: true, agents: ['mac-only'] })
    machines.push(server, laptop)
    await server.start()
    await server.say('heron')
    await take(server, laptop)
    await laptop.start()
    await laptop.say('wren')
    // The first change each way is where each is told of its own machine.
    await take(laptop, server)
    await server.reload()
    await server.say('kestrel')
    await take(server, laptop)
    await laptop.reload()
    await laptop.say('plover')

    for (const [from, to, theirs, words] of [
      [laptop, server, 'plover', 'dunlin'],
      [server, laptop, 'dunlin', 'osprey'],
      [laptop, server, 'osprey', 'sanderling'],
      [server, laptop, 'sanderling', 'whimbrel'],
    ] as const) {
      const before = plain(to.last())
      await take(from, to)
      await to.reload()
      await to.say(words)
      const now = plain(to.last())
      expect(now.system).toEqual(before.system)
      expect(now.tools).toEqual(before.tools)
      // Byte for byte what it was, then what came since.
      expect(now.messages.slice(0, before.messages.length)).toEqual(before.messages)
      const since = now.messages.slice(before.messages.length).join('\n')
      expect(since).toContain(words)
      expect(since).not.toContain('# Environment')
      expect(since).not.toContain('agent types')
      expect(since).not.toContain('nstruction')
      expect(since).not.toContain('Keep to the guide')
      // The other machine's call and what it answered, once each.
      expect(since.split(`answered-${theirs}`).length - 1).toBe(2)
      expect(since.split(`answered-${words}`).length - 1).toBe(2)
    }
    // Each machine was told of itself, and of no other.
    const onLaptop = plain(laptop.last()).messages.join('\n')
    const onServer = plain(server.last()).messages.join('\n')
    expect(onLaptop.split('Keep to the guide').length).toBe(2)
    expect(onServer).not.toContain('Keep to the guide')
    expect(onLaptop).not.toContain('vps-only')
    expect(onServer).not.toContain('mac-only')
    for (const word of ['heron', 'wren', 'kestrel', 'plover', 'dunlin', 'osprey', 'sanderling']) {
      expect(onLaptop).toContain(word)
      expect(onServer).toContain(word)
    }
  }, 180_000)
})

interface Machine {
  name: string
  cwd: string
  adapter: ClaudeAdapter
  start(): Promise<void>
  reload(): Promise<void>
  say(words: string): Promise<void>
  last(): Record<string, unknown>
}

interface Call {
  name: string
  input: Record<string, unknown>
}

async function machine(
  name: string,
  model: { url: string; requests: FakeAnthropic['requests']; tools: Call[] },
  has: { guide?: boolean; agents: readonly string[] },
): Promise<Machine> {
  const account = tmp(`tade-claude-${name}-`)
  const cwd = tmp(`tade-claude-${name}-work-`)
  writeFileSync(join(account, 'settings.json'), JSON.stringify({ apiKeyHelper: 'echo sk-fake' }))
  writeFileSync(join(account, '.claude.json'), JSON.stringify({ hasCompletedOnboarding: true }))
  mkdirSync(join(account, 'agents'))
  for (const agent of has.agents) {
    writeFileSync(
      join(account, 'agents', `${agent}.md`),
      `---\nname: ${agent}\ndescription: Looks at things on ${name}.\n---\nLook.\n`,
    )
  }
  mkdirSync(join(cwd, 'within'))
  if (has.guide) writeFileSync(join(cwd, 'CLAUDE.md'), 'Keep to the guide.\n')
  const adapter = new ClaudeAdapter({ runDir: tmp('tcc-changing-'), configDir: account })
  const signals: WorkerSignal[] = []
  let sent: Record<string, unknown> | undefined
  adapter.onSignal(RUN, (signal) => signals.push(signal))
  const env = { ANTHROPIC_BASE_URL: model.url, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' }
  const self: Machine = {
    name,
    cwd,
    adapter,
    start: async () => {
      await adapter.start({ run: RUN, task: TASK, cwd, prompt: '', env })
    },
    reload: () => adapter.conversation.reload(RUN),
    say: async (words) => {
      signals.length = 0
      // One call a turn: the model asks for the tool at the number of answers it has had.
      const had = (await entriesOn(self)).filter((one) => one.text.includes('"tool_result"')).length
      model.tools[had] = {
        name: 'Bash',
        input: { command: `cd ${cwd}/within && echo answered-${words}` },
      }
      await adapter.prompt(RUN, words)
      await until(() => signals.some((one) => one.type === 'idle'), { timeout: 60_000 })
      sent = model.requests.filter((one) => Array.isArray(one.tools) && one.tools.length > 0).at(-1)
    },
    last: () => sent ?? {},
  }
  return self
}

/** The entries one holds and the other lacks, taken in as Tade does. */
async function take(from: Machine, to: Machine): Promise<void> {
  const held = await entriesOn(to)
  const ids = new Set(held.map((one) => one.id))
  const lacks = (await entriesOn(from)).filter((one) => !ids.has(one.id))
  await to.adapter.conversation.take(
    TASK,
    to.cwd,
    lacks.map((one) => one.text),
    lacks.filter((one) => !one.side).at(-1)?.id ?? null,
  )
}

async function entriesOn(machine: Machine) {
  const record = await machine.adapter.conversation.recordFor(TASK, machine.cwd)
  if (!existsSync(record)) return []
  return readFileSync(record, 'utf8')
    .split('\n')
    .flatMap((line) => {
      const read = line === '' ? null : CLAUDE_CONVERSATION.read(line)
      if (read?.kind === 'unknown') throw new Error(read.why)
      return read?.kind === 'entry' ? [read] : []
    })
}

/** A request as it is compared: without where its cache ends, each message's words on a line. */
function plain(request: Record<string, unknown>) {
  const bare = JSON.parse(
    JSON.stringify(request, (key, value) => (key === 'cache_control' ? undefined : value)),
  )
  return {
    system: bare.system as unknown,
    tools: bare.tools as unknown,
    messages: (bare.messages as { role: string; content: unknown }[]).map((one) => {
      const parts =
        typeof one.content === 'string' ? [{ type: 'text', text: one.content }] : one.content
      return `${one.role}: ${JSON.stringify(parts)}`
    }),
  }
}

function installed(): boolean {
  try {
    execFileSync('claude', ['--version'], { stdio: 'pipe', timeout: 10_000 })
    return true
  } catch {
    return false
  }
}
