import { ConfigSchema, LOCAL } from '@tade/core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { FakeAdapter } from '../../workbench/test/workers-harness.ts'
import { ORCHESTRATOR_RUN, Orchestrator } from '../src/orchestrator.ts'

// A phone's words taken at once and sent as a turn of their own after the one
// before them — this machine's, a compaction, another device's — rather than
// its request kept waiting or its words steered into somebody else's turn.
// Against a scripted harness.

function harness(): FakeAdapter {
  const adapter = new FakeAdapter()
  adapter.capabilities.mcp = true
  adapter.hasConversation = async () => true
  return adapter
}

// A device that is not the person's own (`theirs`) — what waits for the turn
// before it. The person's own words go into the turn in flight instead
// (`person-first.test.ts`).
const phone = { how: 'owner', device: 'phone' } as const

describe('a device’s words around a turn of its own', () => {
  const started: Orchestrator[] = []
  afterEach(async () => {
    for (const one of started.splice(0)) await one.stop()
  })

  const start = async (adapter: FakeAdapter) => {
    const runDir = tmp('tade-turns-run-')
    const one = await Orchestrator.start({
      home: tmp('tade-turns-'),
      socket: '/nowhere.sock',
      runDir,
      cwd: runDir,
      config: ConfigSchema.parse({}),
      adapter,
    })
    started.push(one)
    return one
  }

  it('leaves nothing leased for a paired device when the prompt could not be sent', async () => {
    const adapter = harness()
    const one = await start(adapter)
    adapter.prompt = async () => {
      throw new Error('the harness refused the prompt')
    }
    await expect(
      one.askFrom('stop the api agent', { how: 'owner', device: 'phone', theirs: true }),
    ).rejects.toThrow('the harness refused the prompt')
    // No `idle` will come for a turn that never started, so the lease is let go now.
    expect(one.busy).toBe(false)
    expect(one.arm).toEqual(LOCAL)
  })

  it('sends the skill this machine’s own words call with them, to the harness', async () => {
    const adapter = harness()
    const one = await start(adapter)
    const skills: unknown[] = []
    const send = adapter.prompt.bind(adapter)
    adapter.prompt = (run, message, images, opts) => {
      skills.push(opts?.skill)
      return send(run, message, images, opts)
    }
    const deploy = { name: 'deploy', path: '/x/deploy/SKILL.md', text: 'Run the release.' }
    await one.ask('/deploy the harbor', [], { skill: deploy })
    expect(skills).toEqual([deploy])
  })

  it('sends the pictures that came with a device’s words, at once and after a turn before them', async () => {
    const adapter = harness()
    const one = await start(adapter)
    const sent: unknown[] = []
    const send = adapter.prompt.bind(adapter)
    adapter.prompt = (run, message, images, opts) => {
      sent.push(images)
      return send(run, message, images, opts)
    }
    const phone = { how: 'owner', device: 'phone', theirs: true } as const
    const first = { data: 'YQ==', mimeType: 'image/png' }
    const second = { data: 'Yg==', mimeType: 'image/png' }
    await one.askFrom('what is this?', phone, [first])
    await one.askFrom('and this?', phone, [second])
    adapter.emit(ORCHESTRATOR_RUN, { type: 'idle' })
    await vi.waitFor(() => expect(sent).toEqual([[first], [second]]))
  })

  it('sends a device’s words that waited behind a prompt that could not be sent, without waiting for an idle', async () => {
    const adapter = harness()
    const one = await start(adapter)
    const send = adapter.prompt.bind(adapter)
    let refuse: (error: Error) => void = () => {}
    adapter.prompt = (run, message, images, opts) => {
      if (adapter.prompted.length > 0) return send(run, message, images, opts)
      adapter.prompted.push({ run, message })
      return new Promise((_resolve, reject) => {
        refuse = reject
      })
    }
    const first = one.askFrom('stop the api agent', phone)
    await vi.waitFor(() => expect(adapter.prompted).toHaveLength(1))
    // Said while the first prompt is in the air: taken at once, and waiting.
    await one.askFrom('and the web one', phone)
    expect(adapter.prompted).toHaveLength(1)
    refuse(new Error('the harness refused the prompt'))
    await expect(first).rejects.toThrow('the harness refused the prompt')
    // No `idle` comes for a turn that never started, so nothing else would send it.
    await vi.waitFor(() => expect(adapter.prompted).toHaveLength(2))
    expect(adapter.prompted[1]?.message).toContain('and the web one')
  })

  it('takes a paired device’s words while a turn of this machine’s own is running, and sends them as a turn of their own after it', async () => {
    const adapter = harness()
    const one = await start(adapter)
    await one.ask('what is running?')
    expect(one.busy).toBe(true)
    // Answered at once, and nothing reaches the harness mid-turn, where it
    // would be steered into the person's question and under their arm.
    await one.askFrom('stop the api agent', phone)
    await one.askFrom('and the web one', phone)
    expect(adapter.prompted).toHaveLength(1)
    expect(one.arm).toEqual(LOCAL)
    adapter.emit(ORCHESTRATOR_RUN, { type: 'idle' })
    await vi.waitFor(() => expect(adapter.prompted).toHaveLength(2))
    expect(adapter.prompted[1]?.message).toContain('stop the api agent')
    expect(adapter.prompted[1]?.message).not.toContain('and the web one')
    expect(one.arm).toEqual(phone)
    // What is typed here once that turn is over goes after the words still waiting.
    adapter.emit(ORCHESTRATOR_RUN, { type: 'idle' })
    await one.ask('and now?')
    const words = ['what is running?', 'stop the api agent', 'and the web one', 'and now?']
    expect(
      adapter.prompted.map((p) => words.findIndex((word) => p.message.includes(word))),
    ).toEqual([0, 1, 2, 3])
    expect(one.arm).toEqual(phone)
    adapter.emit(ORCHESTRATOR_RUN, { type: 'idle' })
    expect(one.arm).toEqual(LOCAL)
  })

  it('takes a paired device’s words during a compaction, and sends them once it is over', async () => {
    const adapter = harness()
    const one = await start(adapter)
    let finish = () => {}
    adapter.compact = () =>
      new Promise<void>((resolve) => {
        finish = resolve
      })
    const compacting = one.compact()
    await vi.waitFor(() => expect(one.busy).toBe(true))
    await one.askFrom('stop the api agent', phone)
    expect(adapter.prompted).toHaveLength(0)
    finish()
    await compacting
    await vi.waitFor(() => expect(adapter.prompted).toHaveLength(1))
    expect(adapter.prompted[0]?.message).toContain('stop the api agent')
    expect(one.arm).toEqual(phone)
  })

  it('says where the conversation is drawn when the harness goes while a device’s words wait', async () => {
    const adapter = harness()
    const one = await start(adapter)
    const events: string[] = []
    one.onEvent((event) => {
      if (event.type === 'error') events.push(event.reason)
    })
    await one.ask('what is running?')
    await one.askFrom('stop the api agent', phone)
    adapter.emit(ORCHESTRATOR_RUN, { type: 'exited', code: 1 })
    await vi.waitFor(() => expect(events).toHaveLength(1))
    expect(events[0]).toBe(
      'what device phone said waited for the turn before it and could not be sent: The orchestrator is not running: it exited with code 1',
    )
    expect(adapter.prompted).toHaveLength(1)
  })
})
