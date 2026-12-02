import { join } from 'node:path'
import { type Arm, LOCAL } from '@tade/core'
import { EventLog, type PendingApproval, type Workbench } from '@tade/workbench'
import { actingFor } from '@tade/workbench/carried-words'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { NOT_CONFIRMED } from '../src/host-approvals.ts'
import { ToolHost } from '../src/tool-host.ts'
import { call } from './host-harness.ts'

// What lets the orchestrator allow a dangerous command: the person's own
// phrase, read out of a real journal, and nothing anybody else wrote.

let host: ToolHost
let log: EventLog
let path = ''
let waiting: PendingApproval[] = []
let decided: { request: string; allow: boolean; said?: string | undefined }[] = []
/** Run between the journal being read and the command being allowed. */
let meanwhile: (() => void) | null = null

const command = (over: Partial<PendingApproval> = {}): PendingApproval =>
  ({
    run: 'app/one/agent',
    task: 'app/one',
    requestId: 'q1',
    tool: 'bash',
    summary: 'bash: git push --force origin main',
    tier: 'hard',
    rule: 'force-push',
    reason: 'force push',
    at: Date.now() - 60_000,
    ...over,
  }) as PendingApproval

beforeEach(async () => {
  const home = tmp('tade-approve-')
  log = await EventLog.open({
    path: join(home, 'events.jsonl'),
    indexPath: join(home, 'index.db'),
  })
  path = join(home, 'tools.sock')
  waiting = [command()]
  decided = []
  meanwhile = null
  const tade = {
    log: {
      read: async (filter: Parameters<EventLog['read']>[0]) => {
        const found = await log.read(filter)
        meanwhile?.()
        return found
      },
    },
    pendingApprovals: () => [...waiting],
    decideApproval: async (
      run: string,
      requestId: string,
      decision: { allow: boolean; said?: string },
    ) => {
      const one = waiting.find((each) => each.run === run && each.requestId === requestId)
      if (!one) throw new Error(`no pending permission request: ${requestId}`)
      waiting = waiting.filter((each) => each !== one)
      decided.push({ request: requestId, allow: decision.allow, said: decision.said })
      // As the supervisor writes it.
      await log.append({
        type: decision.allow ? 'permission_granted' : 'permission_denied',
        task: one.task,
        detail: { requestId, summary: one.summary, tier: one.tier, said: decision.said ?? '' },
      })
    },
  } as unknown as Workbench
  host = await ToolHost.listen({ tade, path })
})

afterEach(async () => {
  await host.close()
  await log.close()
})

const said = (text: string) => log.append({ type: 'said', task: null, detail: { text } })
const params = (request = 'q1', decision: unknown = { allow: true }) => ({
  run: 'app/one/agent',
  requestId: request,
  decision,
})
const decide = (request?: string, decision?: unknown) =>
  call(path, 'worker/decide', params(request, decision))
const refused = async (request?: string, decision?: unknown) => {
  expect((await decide(request, decision)).error?.message).toBe(NOT_CONFIRMED)
  expect(decided).toEqual([])
}

describe('allowing a dangerous command from the orchestrator', () => {
  it('is refused with nothing said, and the refusal never holds the command', async () => {
    await refused()
    expect(waiting).toHaveLength(1)
    expect(NOT_CONFIRMED).not.toContain('git push')
  })

  it('is done on the person’s phrase, which is kept as what decided it', async () => {
    await said('Confirm force push')
    expect((await decide()).error).toBeUndefined()
    expect(decided).toEqual([{ request: 'q1', allow: true, said: 'Confirm force push' }])
  })

  it('is refused on any other words of theirs', async () => {
    for (const words of [
      'yes',
      'approve',
      'go ahead and force push',
      'please confirm force push',
      'confirm',
      'confirm it',
      'confirm the database drop',
    ]) {
      await said(words)
    }
    await refused()
  })

  it('is refused on a phrase only an agent, a page, a note or the call itself said', async () => {
    const phrase = 'confirm force push'
    await log.append({ type: 'turn_done', task: 'app/one', detail: { text: phrase } })
    await log.append({ type: 'web_asked', task: null, detail: { text: phrase, said: phrase } })
    await log.append({ type: 'notes_shared', task: null, detail: { text: phrase } })
    await log.append({
      type: 'warning',
      task: 'app/one',
      detail: { message: phrase, text: phrase } as never,
    })
    await refused('q1', { allow: true, said: phrase, reason: phrase })
  })

  it('is refused on a phrase said before the command began to wait', async () => {
    await said('confirm force push')
    waiting = [command({ at: Date.now() + 60_000 })]
    await refused()
  })

  it('counts a phrase that waited on another machine from when it was typed', async () => {
    const late = (typedAt: unknown) =>
      log.append({ type: 'said', task: null, detail: { text: 'confirm force push', typedAt } })
    await late(Date.now() - 120_000)
    await late('soon')
    await late(Number.NaN)
    await refused()
    // Never counted as later than it was written down.
    waiting = [command({ at: Date.now() + 60_000 })]
    await late(Date.now() + 120_000)
    await refused()
    waiting = [command()]
    await late(Date.now() - 30_000)
    expect((await decide()).error).toBeUndefined()
  })

  it('is refused when the phrase fits another command waiting too', async () => {
    waiting.push(command({ requestId: 'q2', summary: 'bash: git push --force origin dev' }))
    await said('confirm force push')
    await refused()
    // Said of one of them, it allows that one and still not the other.
    await said('confirm force push dev')
    await decide('q2')
    expect(decided).toEqual([{ request: 'q2', allow: true, said: 'confirm force push dev' }])
    expect((await decide('q1')).error?.message).toBe(NOT_CONFIRMED)
  })

  it('spends a phrase once', async () => {
    await said('confirm force push')
    await decide()
    // Already waiting when the phrase was said, so only its being spent refuses it.
    waiting = [command({ requestId: 'q2' })]
    expect((await decide('q2')).error?.message).toBe(NOT_CONFIRMED)
    await said('confirm force push')
    expect((await decide('q2')).error).toBeUndefined()
  })

  it('is refused when another command took its place while the journal was read', async () => {
    await said('confirm force push')
    meanwhile = () => {
      waiting = [command({ summary: 'bash: rm -rf /' })]
    }
    await refused()
  })

  it('treats a command whose tier cannot be read as dangerous', async () => {
    for (const tier of [undefined, null, '', 'HARD', 'none']) {
      waiting = [command({ tier: tier as never })]
      await refused()
    }
  })

  it('treats anything but a plain no as allowing', async () => {
    for (const allow of ['yes', 1, {}]) await refused('q1', { allow })
  })

  it('is refused for a person’s phone and their own keyboard turn alike', async () => {
    const owner: Arm = { how: 'owner', device: 'd', theirs: true }
    for (const arm of [LOCAL, owner]) {
      await expect(host.act('worker/decide', params(), arm)).rejects.toThrow(NOT_CONFIRMED)
    }
    expect(decided).toEqual([])
  })
})

describe('the same, sent from another machine', () => {
  const owner: Arm = { how: 'owner', device: 'mac' }
  const sent = (quoted: string[]) =>
    actingFor(quoted, 'mac', () => host.act('worker/decide', params(), owner))

  it('is refused on words it carried, which say nothing of when they were said', async () => {
    await expect(sent([])).rejects.toThrow(NOT_CONFIRMED)
    await expect(sent(['confirm force push'])).rejects.toThrow(NOT_CONFIRMED)
    expect(decided).toEqual([])
  })

  it('is done on a phrase they said on this machine', async () => {
    await said('confirm force push')
    expect(await sent([])).toEqual({ ok: true })
    expect(decided).toHaveLength(1)
  })
})

describe('what stays as it was', () => {
  it('refuses a dangerous command freely, with the reason it was given', async () => {
    expect((await decide('q1', { allow: false, reason: 'not today' })).error).toBeUndefined()
    expect(decided).toEqual([{ request: 'q1', allow: false, said: undefined }])
  })

  it('allows an ordinary command with nothing read back', async () => {
    waiting = [command({ tier: 'soft' })]
    expect((await decide()).error).toBeUndefined()
    expect(decided).toEqual([{ request: 'q1', allow: true, said: undefined }])
  })

  it('says a request nobody waits on is not there', async () => {
    expect((await decide('made-up')).error?.message).toContain('no pending permission request')
    const no = await decide('made-up', { allow: false })
    expect(no.error?.message).toContain('no pending permission request')
  })
})
