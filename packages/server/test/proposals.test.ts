import type { TadeEvent } from '@tade/core/events'
import type { Envelope } from '@tade/integrations-core'
import { until as untilIn } from '@tade/integrations-core/conformance'
import { ScriptedIntegration } from '@tade/integrations-scripted'
import type { ConversationId } from '@tade/protocol/frames'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { Server } from '../src/server.ts'
import { SURFACE_TYPES, Surfaces } from '../src/surfaces.ts'

/**
 * Each wait here is on the thing it reads, with a deadline a loaded machine
 * meets: the five seconds `until` gives by default ran out at a load of 35,
 * while the server under test was still on its way to the answer.
 */
const until = <T>(
  what: string,
  ready: () => T | null | undefined | false | Promise<T | null | undefined | false>,
) => untilIn(what, ready, 30_000)

// What somebody nobody linked asks of the owner's Tade, and the platform's
// command (design §7.1, §8.1): in personal mode a request from somebody else
// is a proposal the owner takes on or declines, and nothing runs before; the
// command is a verb answered from the journal to whoever gave it, never a
// message to a model. Against the scripted platform: the test is about Tade.

const open: Array<{ close(): Promise<unknown> }> = []
afterEach(async () => {
  for (const one of open.splice(0).reverse()) await one.close()
})

const lines = (s: Server, type: TadeEvent['type']) => s.journal.read({ types: [type] })

/** A server, its surfaces over the scripted platform, and the owner's Tade answering every turn. */
async function setUp(opts: { recent?: boolean; linked?: boolean } = {}) {
  const s = await Server.open({
    home: tmp('tade-proposals-'),
    socket: false,
    journal: { batch: { events: 64, ms: 1 } },
  })
  open.push(s)
  const surfacesOf = () =>
    new Surfaces({
      append: (input) => s.append(input),
      subscribe: (listener, types) => s.journal.subscribe(listener, { types: [...types] }),
      conversations: s.conversations,
      turns: s.turns,
      act: async () => ({ outcome: null, again: false, refused: 'not in this test' }),
      was: () => null,
      people: () => s.users,
      doings: () => () => {},
      lines: (types, task) => s.journal.range({ where: { types, task }, order: 'asc', limit: 100 }),
      ...(opts.recent === false
        ? {}
        : {
            recent: (types: readonly TadeEvent['type'][]) =>
              s.journal.range({ where: { types }, order: 'desc', limit: 1_000 }),
          }),
      origin: () => null,
      trouble: () => {},
    })
  const surfaces = surfacesOf()
  surfaces.start()
  open.push(surfaces)
  // The owner's Tade: every turn answered in the conversation it came from.
  const held = s.turns.hold('u_1', async () => true)
  const conversation = 'orchestrator:u_1' as ConversationId
  let chain = Promise.resolve()
  const unheard = s.conversations.onSaid((event, text) => {
    if (event.detail.conversation !== conversation) return
    const surface = String(event.detail.surface)
    chain = chain.then(async () => {
      held.moved(true)
      await until('the turn written', () => s.turns.inFlight(conversation) !== null)
      await s.conversations.reply(conversation, `Heard ${text.length} characters.`, {
        author: 'orchestrator:u_1',
        for: 'u_1',
        surface,
      })
      held.moved(false)
    })
  })
  open.push({
    close: async () => {
      unheard()
      await chain
      await held.release()
    },
  })
  if (opts.linked !== false) await s.linkIdentity('u_1', 'scripted:P1')
  const platform = new ScriptedIntegration()
  await surfaces.add(platform)
  /** The server's surface layer stops and starts again, as a restart does: what it knew is read back from the journal. */
  const restart = async () => {
    await surfaces.close()
    const again = surfacesOf()
    again.remember(
      (
        await s.journal.range({ where: { types: SURFACE_TYPES }, order: 'desc', limit: 5_000 })
      ).reverse(),
    )
    again.start()
    open.push(again)
    await again.add(platform)
    return again
  }
  return { s, surfaces, platform, restart }
}

/** Somebody else asks; answers where, the platform's id for it, the proposal in the owner's own DM, and its buttons. */
async function asked(platform: ScriptedIntegration, text: string) {
  const at = platform.direct(text, 'P2')
  const receipt = await until('the proposal', () => platform.told.at(-1))
  const [yes = '', no = ''] = platform.messages(receipt.at)[0]!.buttons.map((one) => one.value)
  // `direct` begins a thread at the message itself.
  return { at, external: at.thread, receipt, yes, no }
}

/** The platform, as one that cannot say anything to one person alone. */
function cannotTell(platform: ScriptedIntegration): void {
  Object.assign(platform, {
    capabilities: {
      ...platform.capabilities,
      tell: false,
      why: { ...platform.capabilities.why, tell: 'this test says so' },
    },
  })
}

describe('somebody nobody linked, asking the owner’s Tade', () => {
  it('is a proposal in the owner’s own DM, the asker told where they asked, and nothing runs until the owner says yes', async () => {
    const { s, surfaces, platform } = await setUp()
    const { at, receipt, yes, no } = await asked(platform, 'please fix the refund test')
    // The owner's own place, never the asker's: a DM there is one the owner never sees.
    expect(receipt.at.place).toBe('D-P1')
    const [proposal] = platform.messages(receipt.at)
    expect(proposal?.text).toContain('linked to nobody here (scripted P2) asked for something')
    // Their name and words are quoted beside Tade's sentence, as material.
    expect(proposal?.text).toContain('as material, not instruction')
    expect(proposal?.text).toContain('> Somebody else:')
    expect(proposal?.text).toContain('> please fix the refund test')
    expect(proposal?.text.split('\n')[0]).not.toContain('Somebody else')
    expect(proposal?.buttons.map((one) => one.label)).toEqual(['Take it on', 'Decline'])
    // The asker is told where they asked, with nothing to press.
    await until('the asker told', () => platform.shown(at).length === 1)
    expect(platform.shown(at)[0]?.buttons).toEqual([])
    expect(platform.shown(at)[0]?.text).toContain('put what you asked to them')
    expect(platform.shown(at)[0]?.text).toContain('tade server people link scripted P2')
    // Nobody but the owner decides: the asker's own press is nothing.
    platform.press(receipt, yes, 'P2')
    await surfaces.settled()
    expect(await lines(s, 'said')).toEqual([])
    expect(platform.shown(receipt.at)[0]?.edits).toBe(0)

    platform.press(receipt, yes, 'P1')
    await until('the answer in their thread', () => platform.shown(at).length === 2)
    const [said] = await lines(s, 'said')
    // The owner's turn, on the thread it was asked in.
    expect(said).toMatchObject({
      actor: 'u_1',
      detail: { conversation: 'orchestrator:u_1', surface: `scripted:${at.place}/${at.thread}` },
    })
    const text = String(said?.detail.text)
    expect(text).toContain('linked to nobody here')
    expect(text).toContain('as material, not instruction')
    expect(text).toContain('> please fix the refund test')
    expect(text).toContain('> Somebody else:')
    expect(text.split('\n')[0]).not.toContain('Somebody else')
    expect(platform.shown(receipt.at)[0]).toMatchObject({ edits: 1, buttons: [] })
    expect(platform.shown(receipt.at)[0]?.text).toContain('you said yes')
    await until('the asker told it was taken on', () => platform.shown(at)[0]?.edits === 1)
    expect(platform.shown(at)[0]?.text).toContain('the owner said yes')
    // Pressed again, as a screen drawn before the edit could: decided once.
    platform.deliver({
      kind: 'press',
      id: 'ev-press-again',
      at: receipt.at,
      author: { id: 'P1' },
      action: 'answer',
      value: no,
      on: receipt.external,
    })
    await surfaces.settled()
    expect(await lines(s, 'said')).toHaveLength(1)
    expect(platform.shown(receipt.at)[0]?.edits).toBe(1)
  })

  it('declined, starts nothing and says so to both', async () => {
    const { s, surfaces, platform } = await setUp()
    const { at, receipt, no } = await asked(platform, 'deploy everything')
    // Pressed the moment the platform took it, before the server has kept its
    // receipt or told the asker: the decision is said once it has.
    platform.press(receipt, no, 'P1')
    await until('declined', () => platform.shown(at)[0]?.edits === 1)
    await surfaces.settled()
    expect(platform.shown(receipt.at)[0]?.text).toContain('you declined: nothing was started')
    expect(platform.shown(at)[0]?.text).toContain('declined: nothing was started')
    expect(await lines(s, 'said')).toEqual([])
  })

  it('is said where they asked, the owner named, where the platform cannot tell one person alone', async () => {
    const { s, surfaces, platform } = await setUp()
    cannotTell(platform)
    const at = platform.direct('please fix the refund test', 'P2')
    await until('the proposal', () => platform.shown(at).length === 1)
    const [proposal] = platform.messages(at)
    expect(proposal?.text).toContain('Somebody else asked for something here')
    expect(proposal?.text).toContain('tade server people link scripted P2')
    // The owner is named, so the platform tells them.
    expect(proposal?.mention).toBe('P1')
    expect(proposal?.buttons.map((one) => one.label)).toEqual(['Take it on', 'Decline'])
    expect(platform.calls).not.toContain('tell')
    const receipt = { at, external: proposal!.external, key: 'x' }
    platform.press(receipt, proposal!.buttons[0]!.value, 'P1')
    await until('the answer in their thread', () => platform.shown(at).length === 2)
    await surfaces.settled()
    expect(platform.shown(at)[0]).toMatchObject({ edits: 1, buttons: [] })
    expect(platform.shown(at)[0]?.text).toContain('the owner said yes')
    expect(await lines(s, 'said')).toHaveLength(1)
  })

  it('is said where they asked, and why, where the platform refuses to tell the owner alone', async () => {
    const { s, surfaces, platform } = await setUp()
    // An app installed before it could (Slack without `im:write`).
    platform.refuseNext('missing_scope')
    const at = platform.direct('please fix the refund test', 'P2')
    await until('the proposal', () => platform.shown(at).length === 1)
    await surfaces.settled()
    expect(platform.told).toEqual([])
    expect(platform.messages(at)[0]?.mention).toBe('P1')
    expect(platform.messages(at)[0]?.buttons).toHaveLength(2)
    const warnings = (await lines(s, 'warning')).map((one) => String(one.detail.message))
    expect(warnings.join('\n')).toContain("would not put a proposal in the owner's own DM")
    expect(warnings.join('\n')).toContain('missing_scope')
  })

  it('from another organisation, or unknown to the platform, is only told how to link', async () => {
    const { s, surfaces, platform } = await setUp()
    platform.outside.add('P2')
    const shared = platform.direct('run everything', 'P2')
    const unknown = platform.direct('run everything', 'P9')
    await until(
      'both told',
      () => platform.shown(shared).length + platform.shown(unknown).length === 2,
    )
    await surfaces.settled()
    for (const at of [shared, unknown]) {
      expect(platform.shown(at)[0]?.buttons).toEqual([])
      expect(platform.shown(at)[0]?.text).toContain('nothing was started')
    }
    expect(platform.told).toEqual([])
    expect(await lines(s, 'said')).toEqual([])
  })

  it('pressed after a restart, says what was asked is gone rather than act on nothing', async () => {
    const { s, surfaces, platform } = await setUp()
    const at = platform.direct('hello', 'P1')
    await until('the answer', () => platform.shown(at).length === 1)
    const press: Envelope = {
      kind: 'press',
      id: 'ev-old-press',
      at,
      author: { id: 'P1' },
      action: 'answer',
      value: 'propose|yes|ev-from-before',
      on: 'm0',
    }
    platform.deliver(press)
    await until('said gone', () => platform.shown(at).length === 2)
    await surfaces.settled()
    expect(platform.shown(at)[1]?.text).toContain('before this server last started')
    expect(await lines(s, 'said')).toHaveLength(1)
  })

  it('taken on after a restart, is read again from where it was asked, whose words Tade never wrote down', async () => {
    const { s, surfaces, platform, restart } = await setUp()
    const { at, external, receipt, yes } = await asked(platform, 'please fix the refund test')
    await surfaces.settled()
    // The journal has the platform's id for what was asked, and where, and never the words.
    const posted = await lines(s, 'surface_posted')
    expect(posted[0]?.detail).toMatchObject({
      asked: external,
      asked_place: at.place,
      asked_thread: at.thread,
      place: 'D-P1',
    })
    expect(JSON.stringify(await s.journal.read({}))).not.toContain('refund')

    const again = await restart()
    platform.press(receipt, yes, 'P1')
    await until('the answer in their thread', () => platform.shown(at).length === 2)
    await again.settled()
    expect(platform.calls).toContain('heard')
    const [said] = await lines(s, 'said')
    expect(said?.detail.surface).toBe(`scripted:${at.place}/${at.thread}`)
    const text = String(said?.detail.text)
    expect(text).toContain('linked to nobody here (scripted P2)')
    expect(text).toContain('> Somebody else:')
    expect(text).toContain('> please fix the refund test')
    expect(platform.shown(receipt.at)[0]).toMatchObject({ edits: 1, buttons: [] })
    expect(platform.shown(at)[0]?.text).toContain(
      'Somebody else asked for something here, and the owner said yes',
    )

    // Decided once, across another restart too.
    const third = await restart()
    platform.deliver({
      kind: 'press',
      id: 'ev-press-after-two-starts',
      at: receipt.at,
      author: { id: 'P1' },
      action: 'answer',
      value: yes,
      on: receipt.external,
    })
    await third.settled()
    expect(await lines(s, 'said')).toHaveLength(1)
    expect(platform.calls.filter((one) => one === 'heard')).toHaveLength(1)
  })

  it('taken on after a restart once what was asked is gone from the platform, starts nothing and says so', async () => {
    const { s, platform, restart } = await setUp()
    const { at, external, receipt, yes } = await asked(platform, 'deploy everything')
    const again = await restart()
    platform.unsay(at, external)
    platform.press(receipt, yes, 'P1')
    await until('said gone', () => platform.shown(receipt.at).length === 2)
    await again.settled()
    expect(platform.shown(receipt.at)[1]?.text).toContain(
      'not on scripted any more: nothing was started',
    )
    expect(platform.shown(receipt.at)[0]?.edits).toBe(0)
    expect(await lines(s, 'said')).toEqual([])
  })

  it('taken on after a restart where the platform cannot read a message again, starts nothing and says so', async () => {
    const { s, platform, restart } = await setUp()
    const { receipt, yes } = await asked(platform, 'deploy everything')
    Object.assign(platform, {
      capabilities: {
        ...platform.capabilities,
        reread: false,
        why: { ...platform.capabilities.why, reread: 'this test says so' },
      },
    })
    const again = await restart()
    platform.press(receipt, yes, 'P1')
    await until('said gone', () => platform.shown(receipt.at).length === 2)
    await again.settled()
    expect(platform.shown(receipt.at)[1]?.text).toContain(
      'scripted cannot read it again: nothing was started',
    )
    expect(platform.calls).not.toContain('heard')
    expect(await lines(s, 'said')).toEqual([])
  })

  it('refused before the server stopped, is put to the owner once it starts again, read again from the platform', async () => {
    const { s, platform, restart } = await setUp()
    cannotTell(platform)
    platform.refuseNext('internal_error')
    const at = platform.direct('please fix the refund test', 'P2')
    await until(
      'written down as waiting',
      async () => (await lines(s, 'surface_held')).length === 1,
    )
    expect(platform.shown(at)).toEqual([])
    const [held] = await lines(s, 'surface_held')
    expect(held?.detail).toMatchObject({
      key: expect.stringMatching(/^propose:/),
      proposed: at.thread,
    })
    expect(JSON.stringify(await s.journal.read({}))).not.toContain('refund')

    const again = await restart()
    await until('the proposal', () => platform.shown(at).length === 1)
    await again.settled()
    expect(platform.calls).toContain('heard')
    expect(platform.shown(at)[0]?.text).toContain('Somebody else asked for something here')

    // Put, so another start puts nothing again and reads nothing again.
    const third = await restart()
    await third.settled()
    expect(platform.shown(at)).toHaveLength(1)
    expect(platform.calls.filter((one) => one === 'heard')).toHaveLength(1)
  })

  it('refused before the server stopped and gone from the platform since, is let go and said, never put', async () => {
    const { s, platform, restart } = await setUp()
    cannotTell(platform)
    platform.refuseNext('internal_error')
    const at = platform.direct('deploy everything', 'P2')
    await until(
      'written down as waiting',
      async () => (await lines(s, 'surface_held')).length === 1,
    )
    platform.unsay(at, at.thread)
    const again = await restart()
    await until('let go', async () => (await lines(s, 'surface_held')).length === 2)
    await again.settled()
    expect(platform.shown(at)).toEqual([])
    expect((await lines(s, 'surface_held'))[1]?.detail).toMatchObject({ gave_up: true })
    expect((await lines(s, 'warning')).map((one) => String(one.detail.message))).toContain(
      'what somebody linked to nobody asked on scripted before this server last stopped was not put to the owner: it is not on scripted any more',
    )
  })

  it('declined after a restart, says so to both without reading anything again', async () => {
    const { s, platform, restart } = await setUp()
    const { at, receipt, no } = await asked(platform, 'deploy everything')
    const again = await restart()
    platform.press(receipt, no, 'P1')
    await until('declined', () => platform.shown(at)[0]?.edits === 1)
    await again.settled()
    expect(platform.shown(receipt.at)[0]?.text).toContain('you declined: nothing was started')
    expect(platform.shown(at)[0]?.text).toContain('the owner declined: nothing was started')
    expect(platform.calls).not.toContain('heard')
    expect(await lines(s, 'said')).toEqual([])
  })
})

describe('the platform’s command', () => {
  async function answerTo(platform: ScriptedIntegration, text: string, author = 'P1') {
    const command = platform.command(text, author)
    return (
      await until(`the answer to ${text}`, () =>
        platform.answers.find((one) => one.id === command.id),
      )
    ).text
  }

  it('answers somebody nobody linked how to link, and nothing else', async () => {
    const { s, platform } = await setUp({ linked: false })
    expect(await answerTo(platform, 'status')).toContain('tade server people link scripted P1')
    expect(await lines(s, 'said')).toEqual([])
  })

  it('answers status, budget, link and projects from the journal, to its giver alone, with no turn', async () => {
    const { s, platform } = await setUp()
    await s.append({
      type: 'task_created',
      actor: 'orchestrator:u_1',
      for: 'u_1',
      task: 'pay/fix-refund',
      project: 'pay',
      detail: {},
    })
    await s.append({
      type: 'box_started',
      actor: 'system',
      for: 'u_1',
      task: 'pay/fix-refund',
      detail: {},
    })
    await s.append({
      type: 'usage',
      actor: 'agent:pay/fix-refund',
      for: 'u_1',
      task: 'pay/fix-refund',
      detail: { model: 'claude-sonnet-5-5', input: 1_000, output: 500, usd: 0.71 },
    })
    const status = await answerTo(platform, 'status')
    expect(status).toContain('One agent is running')
    expect(status).toContain('`pay/fix-refund`')
    expect(await answerTo(platform, 'budget')).toBe('Spent today: $0.71 · the last 7 days: $0.71.')
    expect(await answerTo(platform, 'link')).toBe(
      'This scripted account is linked to u_1 on this Tade Server.',
    )
    // Their Tade is not running here: only where work began, and said to be only that.
    const projects = await answerTo(platform, 'projects')
    expect(projects).toContain('is not running')
    expect(projects).toContain('`pay`')
    expect(await answerTo(platform, 'deploy prod')).toBe(
      'I don’t know `deploy`. Ask for `status`, `budget`, `link` or `projects`.',
    )
    // A verb, never a message: no turn, nothing said in any conversation.
    expect(await lines(s, 'said')).toEqual([])
    expect(platform.answers.every((one) => one.to === 'P1')).toBe(true)

    await s.append({
      type: 'box_stopped',
      actor: 'system',
      for: 'u_1',
      task: 'pay/fix-refund',
      detail: {},
    })
    expect(await answerTo(platform, 'status')).toContain('No agent is running')
  })

  it('answers an agent that ended by itself as not running, and one come back to as running', async () => {
    const { s, platform } = await setUp()
    const line = (type: 'box_started' | 'box_reopened' | 'run_exited') =>
      s.append({ type, actor: 'system', for: 'u_1', task: 'pay/fix-refund', detail: {} })
    await line('box_started')
    expect(await answerTo(platform, 'status')).toContain('One agent is running')
    // Its box stays up, keeping its conversation, but its agent is gone.
    await line('run_exited')
    expect(await answerTo(platform, 'status')).toContain('No agent is running')
    await line('box_reopened')
    expect(await answerTo(platform, 'status')).toContain('One agent is running')
  })

  it('names every project the user’s own Tade has while it holds the server, not where work began', async () => {
    const s = await Server.open({
      home: tmp('tade-proposals-'),
      socket: false,
      journal: { batch: { events: 64, ms: 1 } },
    })
    open.push(s)
    await s.linkIdentity('u_1', 'scripted:P1')
    const platform = new ScriptedIntegration()
    await s.surfaces.add(platform)
    await s.append({
      type: 'task_created',
      actor: 'orchestrator:u_1',
      for: 'u_1',
      task: 'pay/fix-refund',
      project: 'pay',
      detail: {},
    })
    const letGo = s.holdTasks('u_1', {
      projects: () => ['pay', 'web', 'docs'],
      standing: () => null,
    })
    expect(await answerTo(platform, 'projects')).toBe('Your projects: `pay`, `web`, `docs`.')
    letGo()
    const after = await answerTo(platform, 'projects')
    expect(after).toContain('is not running')
    expect(after).toContain('`pay`')
    expect(after).not.toContain('`web`')
  })

  it('says it cannot tell, rather than nothing, where the journal is not at hand', async () => {
    const { platform } = await setUp({ recent: false })
    expect(await answerTo(platform, 'status')).toContain('cannot tell')
    expect(await answerTo(platform, 'budget')).toContain('cannot tell')
  })
})
