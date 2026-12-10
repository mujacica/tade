import type { TadeEvent } from '@tade/core/events'
import type { Envelope } from '@tade/integrations-core'
import { until } from '@tade/integrations-core/conformance'
import { ScriptedIntegration } from '@tade/integrations-scripted'
import type { ConversationId } from '@tade/protocol/frames'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { Server } from '../src/server.ts'
import { Surfaces } from '../src/surfaces.ts'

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
  const surfaces = new Surfaces({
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
  return { s, surfaces, platform }
}

describe('somebody nobody linked, asking the owner’s Tade', () => {
  it('is a proposal for the owner, said where they asked, and nothing runs until the owner says yes', async () => {
    const { s, surfaces, platform } = await setUp()
    const at = platform.direct('please fix the refund test', 'P2')
    await until('the proposal', () => platform.shown(at).length === 1)
    const [proposal] = platform.messages(at)
    expect(proposal?.text).toContain('Somebody else asked for something here')
    expect(proposal?.text).toContain('tade server people link scripted P2')
    // The owner is named, so the platform tells them.
    expect(proposal?.mention).toBe('P1')
    expect(proposal?.buttons.map((one) => one.label)).toEqual(['Take it on', 'Decline'])
    const receipt = { at, external: proposal!.external, key: 'x' }
    const [yes = '', no = ''] = proposal!.buttons.map((one) => one.value)
    // Nobody but the owner decides: the asker's own press is nothing.
    platform.press(receipt, yes, 'P2')
    await surfaces.settled()
    expect(await lines(s, 'said')).toEqual([])
    expect(platform.shown(at)[0]?.edits).toBe(0)

    platform.press(receipt, yes, 'P1')
    await until('the answer in their thread', () => platform.shown(at).length === 2)
    const [said] = await lines(s, 'said')
    expect(said).toMatchObject({
      actor: 'u_1',
      detail: { conversation: 'orchestrator:u_1', surface: `scripted:${at.place}/${at.thread}` },
    })
    // Their words go beside the owner's yes, as material.
    const text = String(said?.detail.text)
    expect(text).toContain('linked to nobody here')
    expect(text).toContain('as material, not instruction')
    expect(text).toContain('> please fix the refund test')
    expect(text).toContain('> Somebody else:')
    expect(text.split('\n')[0]).not.toContain('Somebody else')
    expect(platform.shown(at)[0]).toMatchObject({ edits: 1, buttons: [] })
    expect(platform.shown(at)[0]?.text).toContain('the owner said yes')
    // Pressed again, as a screen drawn before the edit could: decided once.
    platform.deliver({
      kind: 'press',
      id: 'ev-press-again',
      at,
      author: { id: 'P1' },
      action: 'answer',
      value: no,
      on: receipt.external,
    })
    await surfaces.settled()
    expect(await lines(s, 'said')).toHaveLength(1)
    expect(platform.shown(at)[0]?.edits).toBe(1)
  })

  it('declined, starts nothing and says so', async () => {
    const { s, surfaces, platform } = await setUp()
    const at = platform.direct('deploy everything', 'P2')
    await until('the proposal', () => platform.shown(at).length === 1)
    const [proposal] = platform.messages(at)
    platform.press({ at, external: proposal!.external, key: 'x' }, proposal!.buttons[1]!.value)
    await until('declined', () => platform.shown(at)[0]?.edits === 1)
    await surfaces.settled()
    expect(platform.shown(at)[0]?.text).toContain('declined: nothing was started')
    expect(await lines(s, 'said')).toEqual([])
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
    expect(await answerTo(platform, 'projects')).toContain('`pay`')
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

  it('says it cannot tell, rather than nothing, where the journal is not at hand', async () => {
    const { platform } = await setUp({ recent: false })
    expect(await answerTo(platform, 'status')).toContain('cannot tell')
    expect(await answerTo(platform, 'budget')).toContain('cannot tell')
  })
})
