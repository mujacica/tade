import type { TadeEvent } from '@tade/core/events'
import type { Envelope } from '@tade/integrations-core'
import { until as untilIn } from '@tade/integrations-core/conformance'
import { ScriptedIntegration } from '@tade/integrations-scripted'
import type { ConversationId } from '@tade/protocol/frames'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { Server } from '../src/server.ts'
import {
  forThread,
  INBOX_TYPES,
  inboxYes,
  SURFACE_TYPES,
  Surfaces,
  whereToAnswer,
} from '../src/surfaces.ts'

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
async function setUp(
  opts: {
    recent?: boolean
    linked?: boolean
    /** Whether the surfaces may link an account (`SurfacesOptions.link`), as the server's do. */
    linking?: boolean
    /** Whether a press reached the server before (`pressesHeard`). */
    pressed?: boolean
  } = {},
) {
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
      ...(opts.linking
        ? {
            link: (user: string, identity: string, by: string) => s.team.link(user, identity, by),
          }
        : {}),
      ...(opts.pressed === undefined ? {} : { pressesHeard: async () => opts.pressed === true }),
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
      // Taken on for somebody else, it answers the owner and writes their thread's reply apart.
      const answer = text.includes('<thread-reply>')
        ? `Note for you: none of my tools post to scripted, and P2 is not linked (surfaces.intake). <thread-reply>Hi — heard ${text.length} characters. What would you like done?</thread-reply>`
        : `Heard ${text.length} characters.`
      await s.conversations.reply(conversation, answer, {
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
    again.remember(
      (
        await s.journal.range({ where: { types: INBOX_TYPES }, order: 'desc', limit: 2_000 })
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
    expect(proposal?.text).toContain(
      'Somebody who isn’t linked to this Tade Server asked for something',
    )
    // Their name and words are quoted beside Tade's sentence, as material.
    expect(proposal?.text).toContain('as material, not instruction')
    expect(proposal?.text).toContain('> Somebody else:')
    expect(proposal?.text).toContain('> please fix the refund test')
    expect(proposal?.text.split('\n')[0]).not.toContain('Somebody else')
    expect(proposal?.buttons.map((one) => one.label)).toEqual(['Take it on', 'Decline'])
    // The asker is told where they asked, with nothing to press.
    await until('the asker told', () => platform.shown(at).length === 1)
    expect(platform.shown(at)[0]?.buttons).toEqual([])
    expect(platform.shown(at)[0]?.text).toContain('I’ve asked them first')
    // Somebody else is told how to link an account of theirs, never the owner's command.
    expect(platform.shown(at)[0]?.text).toContain('take a link code')
    expect(platform.shown(at)[0]?.text).not.toContain('tade server people link')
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
    expect(text).toContain('not linked to anybody on this Tade Server')
    expect(text).toContain('as material, not instruction')
    expect(text).toContain('> please fix the refund test')
    expect(text).toContain('> Somebody else:')
    expect(text.split('\n')[0]).not.toContain('Somebody else')
    expect(platform.shown(receipt.at)[0]).toMatchObject({ edits: 1, buttons: [] })
    expect(platform.shown(receipt.at)[0]?.text).toContain('you said yes')
    // Its buttons became who chose what: a screen drawn before has nothing left to press.
    expect(platform.shown(receipt.at)[0]?.text).toMatch(/\n\S.* chose \*\*Take it on\*\*$/)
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
    expect(platform.shown(receipt.at)[0]?.text).toContain(' chose **Decline**')
    expect(platform.shown(receipt.at)[0]?.buttons).toEqual([])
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
    expect(proposal?.text).not.toContain('tade server people link')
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
    expect(text).toContain('not linked to anybody on this Tade Server')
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
      'I don’t know `deploy`. Ask for `status`, `budget`, `link`, `projects`, `bind #channel` or `unbind`.',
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

describe('the person who connected it, speaking to it', () => {
  it('is asked about once, on the desk, where nobody in their workspace is linked yet: yes links them, and what they said runs as the owner’s own', async () => {
    const { s, surfaces, platform } = await setUp({ linked: false, linking: true })
    const at = platform.direct('hello', 'P1')
    await until('told it waits on the owner', () => platform.shown(at).length === 1)
    // Never linked by itself, and nobody is asked for a link code.
    expect(s.users.users[0]?.linked ?? []).toEqual([])
    expect(platform.shown(at)[0]?.text).toContain('asked the owner of this Tade Server to confirm')
    expect(platform.shown(at)[0]?.text).not.toContain('link code')
    expect(platform.markOn(at, at.thread)).toBe('needs_you')
    // One question, on the desk: is this account you?
    const [waiting] = surfaces.waiting('u_1')
    expect(waiting).toMatchObject({
      kind: 'identity',
      name: 'The person',
      workspace: 'Scripted',
      author: 'P1',
    })
    // Saying something more meanwhile asks nothing twice.
    platform.reply(at, 'are you there?', 'P1', true)
    await surfaces.settled()
    expect(surfaces.waiting('u_1')).toHaveLength(1)
    expect(platform.told).toEqual([])

    expect(await surfaces.answer('u_1', waiting!.id, true)).toBeNull()
    expect(s.users.users[0]?.linked).toEqual(['scripted:P1'])
    const [said] = await until('their own turn', async () => {
      const all = await lines(s, 'said')
      return all.length > 0 ? all : null
    })
    // Their own words, as their own turn: no proposal, no "the owner said yes".
    expect(said?.detail.text).toBe('hello')
    await until('answered', () => platform.shown(at).some((one) => one.text.startsWith('Heard')))
    await surfaces.settled()
    expect(platform.shown(at)[0]?.text).toContain('this account is yours')
    expect(
      platform
        .shown(at)
        .map((one) => one.text)
        .join('\n'),
    ).not.toContain('owner said yes')
    expect(surfaces.waiting('u_1')).toEqual([])
  })

  it('said no to, is somebody else, whose request is then put to the owner', async () => {
    const { s, surfaces, platform } = await setUp({ linked: false, linking: true })
    const at = platform.direct('deploy everything', 'P2')
    await until('asked about', () => surfaces.waiting('u_1').length === 1)
    const [who] = surfaces.waiting('u_1')
    expect(await surfaces.answer('u_1', who!.id, false)).toBeNull()
    await until('a proposal', () => surfaces.waiting('u_1')[0]?.kind === 'request')
    expect(s.users.users[0]?.linked ?? []).toEqual([])
    expect(await lines(s, 'said')).toEqual([])
    void at
  })

  it('found by the address the server has for them, is linked as the app is connected', async () => {
    const { s } = await setUp({ linked: false, linking: true })
    const second = new ScriptedIntegration('scripted-two')
    second.emails.set('P7', 'amir@example.test')
    const surfaces = new Surfaces({
      append: (input) => s.append(input),
      subscribe: (listener, types) => s.journal.subscribe(listener, { types: [...types] }),
      conversations: s.conversations,
      turns: s.turns,
      act: async () => ({ outcome: null, again: false, refused: 'not in this test' }),
      was: () => null,
      people: () => ({
        ...s.users,
        users: s.users.users.map((one) =>
          one.id === 'u_1' ? { ...one, email: 'amir@example.test' } : one,
        ),
      }),
      doings: () => () => {},
      lines: async () => [],
      origin: () => null,
      trouble: () => {},
      link: (user, identity, by) => s.team.link(user, identity, by),
    })
    open.push(surfaces)
    await surfaces.add(second)
    await until('linked', () => s.users.users[0]?.linked?.includes('scripted-two:P7'))
    expect(second.calls).toContain('lookup')
  })
})

describe('the person who connected it, answered in the Inbox', () => {
  /** The open question the surfaces put in the owner's Inbox, as every Inbox folds it. */
  const inboxQuestions = async (s: Server) => {
    const asked = await lines(s, 'question_asked')
    const answered = new Set((await lines(s, 'question_answered')).map((one) => one.detail.id))
    return asked.filter((one) => !answered.has(one.detail.id))
  }

  it('is a question in the owner’s Inbox, not the desk alone, and the reply says where the desk is', async () => {
    const { s, surfaces, platform } = await setUp({ linked: false, linking: true })
    const at = platform.direct('@Tade hello', 'P1')
    await until('told it waits on the owner', () => platform.shown(at).length === 1)
    const [question] = await until('in the Inbox', async () => {
      const open = await inboxQuestions(s)
      return open.length > 0 ? open : null
    })
    expect(question?.for).toBe('u_1')
    expect(question?.detail).toMatchObject({
      to: 'person',
      by: 'tade',
      options: ['Yes, it’s me', 'Not me'],
      proposal: surfaces.waiting('u_1')[0]?.id,
    })
    expect(String(question?.detail.question)).toContain(
      'Is The person in Scripted on Scripted you?',
    )
    // Their words are never written down: only the platform has them.
    expect(String(question?.detail.question)).not.toContain('hello')
    expect(platform.shown(at)[0]?.text).toContain('answer it in the Inbox')
    // Saying more meanwhile puts nothing in the Inbox twice.
    platform.reply(at, 'are you there?', 'P1', true)
    await surfaces.settled()
    expect(await inboxQuestions(s)).toHaveLength(1)
  })

  it('answered yes there, links the account to the owner and answers what they said in the thread', async () => {
    const { s, surfaces, platform } = await setUp({ linked: false, linking: true })
    const at = platform.direct('@Tade hello', 'P1')
    const [question] = await until('in the Inbox', async () => {
      const open = await inboxQuestions(s)
      return open.length > 0 ? open : null
    })
    // Pressed on a paired device, as the window's Inbox over the link writes it.
    await s.append({
      type: 'question_answered',
      for: 'u_1',
      detail: { id: question!.detail.id, answer: 'Yes, it’s me', picked: 0, by: 'device d1' },
    })
    await until('linked', () => s.users.users[0]?.linked?.includes('scripted:P1'))
    const [said] = await until('their own turn', async () => {
      const all = await lines(s, 'said')
      return all.length > 0 ? all : null
    })
    expect(said?.detail.text).toBe('@Tade hello')
    await until('answered in the thread', () =>
      platform.shown(at).some((one) => one.text.startsWith('Heard')),
    )
    await surfaces.settled()
    expect(platform.shown(at)[0]?.text).toContain('this account is yours')
    expect(surfaces.waiting('u_1')).toEqual([])
    // Answered once: the surfaces write no second answer of their own.
    expect(await lines(s, 'question_answered')).toHaveLength(1)
    // Now linked, what they say next starts directly, with nothing asked.
    platform.direct('and again', 'P1')
    await until('a second turn', async () => (await lines(s, 'said')).length === 2)
    expect(await lines(s, 'question_asked')).toHaveLength(1)
  })

  it('answered no there, is somebody else', async () => {
    const { s, surfaces, platform } = await setUp({ linked: false, linking: true })
    platform.direct('deploy everything', 'P2')
    const [question] = await until('in the Inbox', async () => {
      const open = await inboxQuestions(s)
      return open.length > 0 ? open : null
    })
    await s.append({
      type: 'question_answered',
      for: 'u_1',
      detail: { id: question!.detail.id, answer: 'Not me', picked: 1, by: 'you' },
    })
    await until('a proposal', () => surfaces.waiting('u_1')[0]?.kind === 'request')
    expect(s.users.users[0]?.linked ?? []).toEqual([])
    expect(await lines(s, 'said')).toEqual([])
  })

  it('answered on the desk instead, leaves the Inbox too', async () => {
    const { s, surfaces, platform } = await setUp({ linked: false, linking: true })
    platform.direct('hello', 'P1')
    await until('in the Inbox', async () => (await inboxQuestions(s)).length === 1)
    const [waiting] = surfaces.waiting('u_1')
    expect(await surfaces.answer('u_1', waiting!.id, true)).toBeNull()
    expect(s.users.users[0]?.linked).toEqual(['scripted:P1'])
    expect(await inboxQuestions(s)).toEqual([])
    const [answer] = await lines(s, 'question_answered')
    expect(answer?.detail).toMatchObject({ picked: 0, by: 'person' })
  })

  it('after a restart, is not asked twice, and a yes there reads what they said again and answers it', async () => {
    const { s, platform, restart } = await setUp({ linked: false, linking: true })
    const at = platform.direct('hello', 'P1')
    await until('in the Inbox', async () => (await inboxQuestions(s)).length === 1)
    const again = await restart()
    await again.settled()
    expect(await lines(s, 'question_asked')).toHaveLength(1)
    const [question] = await inboxQuestions(s)
    await s.append({
      type: 'question_answered',
      for: 'u_1',
      detail: { id: question!.detail.id, answer: 'yes', picked: null, by: 'you' },
    })
    await until('linked', () => s.users.users[0]?.linked?.includes('scripted:P1'))
    await until('answered in the thread', () =>
      platform.shown(at).some((one) => one.text.startsWith('Heard')),
    )
  })

  it('kept on the desk by a server from before there was an Inbox question, is asked there at the next start', async () => {
    const { s, platform, restart } = await setUp({ linked: false, linking: true })
    platform.direct('hello', 'P1')
    await until('in the Inbox', async () => (await inboxQuestions(s)).length === 1)
    // As 0.6.3 left it on ipax: the desk's proposal, and no question in any Inbox.
    const [first] = await lines(s, 'question_asked')
    await s.append({
      type: 'question_withdrawn',
      for: 'u_1',
      detail: { id: first!.detail.id, withdrawing: 'as an older server never asked it' },
    })
    const again = await restart()
    await again.settled()
    await until('asked again', async () => (await lines(s, 'question_asked')).length === 2)
  })

  it('reads an answer typed in words only where it plainly says yes or no', () => {
    expect(inboxYes(0, '')).toBe(true)
    expect(inboxYes(1, '')).toBe(false)
    expect(inboxYes(null, 'Yes, it’s me')).toBe(true)
    expect(inboxYes(null, "that's me")).toBe(true)
    expect(inboxYes(null, 'Not me')).toBe(false)
    expect(inboxYes(null, 'who is this?')).toBeNull()
  })

  it('names the desk’s address where it has one', () => {
    expect(whereToAnswer('https://tade.example.test')).toContain(
      'desk at https://tade.example.test and answer it in the Inbox',
    )
    expect(whereToAnswer(null)).toContain('desk and answer it in the Inbox')
  })
})

describe('the owner, speaking to it', () => {
  it('starts work directly, with no proposal and no link code, and marks the message as it goes', async () => {
    const { s, surfaces, platform } = await setUp()
    const at = platform.direct('hello', 'P1')
    await until('answered', () => platform.shown(at).length === 1)
    await surfaces.settled()
    expect(platform.told).toEqual([])
    expect(surfaces.waiting('u_1')).toEqual([])
    expect((await lines(s, 'said'))[0]?.detail.text).toBe('hello')
    // Seen, then working while the turn runs, then done.
    await until('done', () => platform.markOn(at, at.thread) === 'done')
    expect(platform.marking).toEqual([
      `+seen ${at.thread}`,
      `-seen ${at.thread}`,
      `+working ${at.thread}`,
      `-working ${at.thread}`,
      `+done ${at.thread}`,
    ])
  })
})

describe('a mark across a restart', () => {
  it('takes the old mark off when the work continues, from the state read back', async () => {
    const { s, surfaces, platform, restart } = await setUp()
    const { at, receipt, yes } = await asked(platform, 'please fix the refund test')
    await until('waiting on the owner', () => platform.markOn(at, at.thread) === 'needs_you')
    await surfaces.settled()

    const again = await restart()
    platform.press(receipt, yes, 'P1')
    await until('done after the restart', () => platform.markOn(at, at.thread) === 'done')
    await again.settled()

    expect(platform.marking).toContain(`-needs_you ${at.thread}`)
    expect((await lines(s, 'surface_marked')).at(-1)?.detail).toMatchObject({
      external: at.thread,
      mark: 'done',
    })
  })
})

describe('a press', () => {
  it('that cannot be acted on is answered where it was pressed, and written down, never dropped', async () => {
    const { s, surfaces, platform } = await setUp()
    const { at, receipt, yes } = await asked(platform, 'please fix the refund test')
    // Somebody who is linked to nobody presses: said, and warned.
    platform.press(receipt, yes, 'P9')
    await until('answered', () => platform.shown(receipt.at).length === 2)
    await surfaces.settled()
    expect(platform.shown(receipt.at)[1]?.text).toContain('That press did nothing')
    expect(
      (await lines(s, 'warning')).map((one) => String(one.detail.message)).join('\n'),
    ).toContain('was not acted on')
    // Somebody else on the platform presses the owner's button: said too.
    platform.press(receipt, yes, 'P2')
    await until('answered again', () => platform.shown(receipt.at).length === 3)
    expect(platform.shown(receipt.at)[2]?.text).toContain('not linked to anybody here')
    expect(await lines(s, 'said')).toEqual([])
    void at
  })

  it('is never offered where it could not reach the server: the owner replies take it instead', async () => {
    const { s, surfaces, platform } = await setUp({ pressed: false })
    cannotTell(platform)
    Object.assign(platform, { capabilities: { ...platform.capabilities, presses: 'apart' } })
    // Held again, so what it can do is read afresh.
    await surfaces.close()
    const again = new Surfaces({
      append: (input) => s.append(input),
      subscribe: (listener, types) => s.journal.subscribe(listener, { types: [...types] }),
      conversations: s.conversations,
      turns: s.turns,
      act: async () => ({ outcome: null, again: false, refused: 'not in this test' }),
      was: () => null,
      people: () => s.users,
      doings: () => () => {},
      lines: async () => [],
      origin: () => null,
      trouble: () => {},
      pressesHeard: async () => false,
    })
    again.start()
    open.push(again)
    await again.add(platform)
    const at = platform.direct('please fix the refund test', 'P2')
    await until('the proposal', () => platform.shown(at).length === 1)
    expect(platform.shown(at)[0]?.buttons).toEqual([])
    expect(platform.shown(at)[0]?.text).toContain('reply `take it`')
    platform.reply(at, 'take it', 'P1')
    await until('taken on', async () => (await lines(s, 'said')).length === 1)
    await until('said so', () => platform.shown(at)[0]?.edits === 1)
    expect(platform.shown(at)[0]?.text).toContain('the owner said yes')
  })
})

describe('what the owner’s orchestrator says, on a turn a thread began for somebody else', () => {
  it('reaches that thread only as the reply written for them: nothing said to the owner goes there', async () => {
    const { s, surfaces, platform } = await setUp()
    const { at, yes, receipt } = await asked(platform, 'hello')
    platform.press(receipt, yes, 'P1')
    await until('answered there', () =>
      platform.shown(at).some((one) => one.text.includes('What would you like done?')),
    )
    await surfaces.settled()
    const there = platform.shown(at).map((one) => one.text)
    const reply = there.find((one) => one.includes('What would you like done?'))
    expect(reply).toMatch(/^Hi — heard \d+ characters\. What would you like done\?$/)
    // What the orchestrator said to the owner stays the owner's.
    const all = there.join('\n')
    expect(all).not.toContain('Note for you')
    expect(all).not.toContain('surfaces.intake')
    expect(all).not.toContain('none of my tools')
    // The owner's own conversation keeps all of it.
    const back = await lines(s, 'said_back')
    expect(back).toHaveLength(1)
    // And the asker's message is marked as it went.
    await until('done', () => platform.markOn(at, at.thread) === 'done')
  })

  it('takes only what is between the tags, and nothing where there is none', () => {
    expect(forThread('only for the owner')).toBeNull()
    expect(forThread('For you: x. <thread-reply> Hi Amir </thread-reply> more for you')).toBe(
      'Hi Amir',
    )
    expect(forThread('<thread-reply>one</thread-reply> and <thread-reply>two</thread-reply>')).toBe(
      'one\n\ntwo',
    )
    // One never closed reaches the end, rather than losing what was written for them.
    expect(forThread('note <thread-reply>Hi')).toBe('Hi')
  })
})
