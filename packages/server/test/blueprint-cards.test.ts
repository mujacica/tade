import { until as untilIn } from '@tade/integrations-core/conformance'
import { ScriptedIntegration } from '@tade/integrations-scripted'
import { afterEach, describe, expect, it } from 'vitest'
import { mkrepo, tmp } from '../../../test/fixtures/mkrepo.ts'
import { blueprintCard, pressOf } from '../src/blueprint-card.ts'
import { canonicalText } from '../src/environments.ts'
import { Server } from '../src/server.ts'
import { SURFACE_TYPES, Surfaces } from '../src/surfaces.ts'

// A blueprint waiting for its owner's Apply, put to them alone on a platform
// as the desk's card is (design §14.2): once per proposal, with Apply and
// Dismiss that go to the server's environments with no model between, the
// owner's press alone counting, and the card edited once it is settled,
// wherever that was. Against the scripted platform; never a real Slack.

const until = <T>(what: string, ready: () => T | null | undefined | false) =>
  untilIn(what, ready, 30_000)

const open: Array<{ close(): Promise<unknown> }> = []
afterEach(async () => {
  for (const one of open.splice(0).reverse()) await one.close()
})

async function setUp() {
  const repo = mkrepo()
  const s = await Server.open({
    home: tmp('tade-blueprint-cards-'),
    socket: false,
    journal: { batch: { events: 64, ms: 1 } },
  })
  open.push(s)
  s.holdProjects(() => ({ shop: { root: repo.root } }))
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
      origin: () => null,
      blueprints: {
        proposal: async (project, id) => {
          const { was, open: waiting } = await s.environments.proposals(project)
          const one = waiting.find((proposal) => proposal.id === id)
          return one
            ? {
                project,
                id,
                text: canonicalText(one.text) ?? one.text,
                by: one.by,
                why: one.why,
                was,
              }
            : null
        },
        apply: (project, id, was, by, surface) =>
          s.environments.apply(project, id, was, by, surface),
        dismiss: (project, id, by) => s.environments.dismiss(project, id, by),
      },
      trouble: () => {},
    })
  const surfaces = surfacesOf()
  surfaces.start()
  open.push(surfaces)
  await s.linkIdentity('u_1', 'scripted:P1')
  const platform = new ScriptedIntegration()
  await surfaces.add(platform)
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
  return { s, platform, restart }
}

const lines = (s: Server, type: 'blueprint_applied' | 'blueprint_dismissed') =>
  s.journal.read({ types: [type] })

describe('a blueprint card on a platform', () => {
  it('is put to the owner alone, once, and applied by their press, the card then saying so', async () => {
    const { s, platform } = await setUp()
    await s.environments.propose('shop', 'install: [pnpm install]\ntest: pnpm test\n', {
      by: 'shop/work-out',
      why: 'pnpm test passed in the box',
    })
    const receipt = await until('the card', () => platform.told.at(-1))
    expect(receipt.at.place).toBe('D-P1')
    const [card] = platform.messages(receipt.at)
    expect(card?.text).toContain('*shop* environment, proposed by shop/work-out: pnpm test passed')
    expect(card?.text).toContain('  - pnpm install')
    const [apply, dismiss] = card!.buttons
    expect([apply?.label, dismiss?.label]).toEqual(['Apply', 'Dismiss'])

    platform.press(receipt, apply!.value, 'P1')
    await until('applied', async () => (await lines(s, 'blueprint_applied')).length === 1)
    expect((await lines(s, 'blueprint_applied'))[0]?.detail).toMatchObject({
      project: 'shop',
      by: 'u_1',
      surface: 'scripted',
    })
    await until('the card edited', () =>
      platform.messages(receipt.at).some((one) => one.text.includes('environment: applied')),
    )
    expect(platform.told).toHaveLength(1)
  })

  it('takes nobody’s press but the owner’s, and says so where it was pressed', async () => {
    const { s, platform } = await setUp()
    await s.environments.propose('shop', 'test: make test\n', { by: 'orchestrator', why: '' })
    const receipt = await until('the card', () => platform.told.at(-1))
    const apply = platform.messages(receipt.at)[0]!.buttons[0]!
    platform.press(receipt, apply.value, 'P9')
    await until('the refusal', () =>
      platform.messages(receipt.at).some((one) => one.text.includes('Only the owner')),
    )
    expect(await lines(s, 'blueprint_applied')).toEqual([])
  })

  it('refuses a press on a card settled elsewhere since, in its words, and changes nothing', async () => {
    const { s, platform } = await setUp()
    const one = await s.environments.propose('shop', 'test: make test\n', {
      by: 'orchestrator',
      why: '',
    })
    const receipt = await until('the card', () => platform.told.at(-1))
    const apply = platform.messages(receipt.at)[0]!.buttons[0]!
    // Dismissed on the desk meanwhile: the card is edited, and its old Apply pressed anyway.
    await s.environments.dismiss('shop', one.id, 'u_1')
    await until('the card edited', () =>
      platform.messages(receipt.at).some((m) => m.text.includes('environment: dismissed')),
    )
    // As Slack delivers a press made on a card drawn before its edit reached the person.
    platform.deliver({
      kind: 'press',
      id: 'ev-press-late',
      at: receipt.at,
      author: { id: 'P1' },
      action: apply.action,
      value: apply.value,
      on: receipt.external,
    })
    await until('the refusal', () =>
      platform.messages(receipt.at).some((m) => m.text.includes('was not applied')),
    )
    expect(await lines(s, 'blueprint_applied')).toEqual([])
  })

  it('is put to the owner on a platform held after it was proposed, once', async () => {
    // The server's own surface layer, wired as `tade server` holds Slack: after the proposal.
    const repo = mkrepo()
    const s = await Server.open({
      home: tmp('tade-blueprint-cards-late-'),
      socket: false,
      journal: { batch: { events: 64, ms: 1 } },
    })
    open.push(s)
    s.holdProjects(() => ({ shop: { root: repo.root } }))
    await s.linkIdentity('u_1', 'scripted:P1')
    const one = await s.environments.propose('shop', 'test: make test\n', {
      by: 'orchestrator',
      why: 'before Slack was connected',
    })
    await until('the proposal journalled', async () =>
      (await s.journal.read({ types: ['blueprint_proposed'] })).some(
        (line) => line.detail.id === one.id,
      ),
    )
    const platform = new ScriptedIntegration()
    await s.surfaces.add(platform)
    const receipt = await until('the card', () => platform.told.at(-1))
    expect(receipt.at.place).toBe('D-P1')
    expect(platform.messages(receipt.at)[0]?.text).toContain('before Slack was connected')
    // A press on it works as on any card.
    platform.press(receipt, platform.messages(receipt.at)[0]!.buttons[1]!.value, 'P1')
    await until('dismissed', async () => (await lines(s, 'blueprint_dismissed')).length === 1)
    expect(platform.told).toHaveLength(1)
  })

  it('is not said again by a server that stopped and started', async () => {
    const { s, platform, restart } = await setUp()
    const one = await s.environments.propose('shop', 'test: make test\n', {
      by: 'orchestrator',
      why: '',
    })
    const receipt = await until('the card', () => platform.told.at(-1))
    await restart()
    await s.environments.dismiss('shop', one.id, 'u_1')
    await until('the card edited after the restart', () =>
      platform.messages(receipt.at).some((m) => m.text.includes('environment: dismissed')),
    )
    expect(platform.told).toHaveLength(1)
  })
})

describe('a blueprint card’s words and presses', () => {
  it('keeps the verb in each value, and reads back only a press whose verb agrees', () => {
    const card = blueprintCard({
      project: 'shop',
      id: 'p-abcdef12',
      text: 'test: make test\n',
      by: 'orchestrator',
      why: '',
      was: 'none',
    })
    const [apply, dismiss] = card.buttons
    expect(apply?.value).not.toBe(dismiss?.value)
    expect(pressOf('apply', apply!.value)).toEqual({
      how: 'apply',
      project: 'shop',
      id: 'p-abcdef12',
      was: 'none',
    })
    expect(pressOf('dismiss', apply!.value)).toBeNull()
    expect(pressOf('apply', 'propose|yes|x')).toBeNull()
  })

  it('draws the blueprint as code, a fence inside it unable to end the block', () => {
    const card = blueprintCard({
      project: 'shop',
      id: 'p-abcdef12',
      text: 'test: echo ```done```\n',
      by: 'orchestrator',
      why: '',
      was: 'none',
    })
    expect(card.text.match(/```/g)).toHaveLength(2)
  })
})
