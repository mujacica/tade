import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseTemplate, readDraft, templateDirs, writeDraft } from '@tade/core'
import { noActivity } from '@tade/core/activity'
import type { PlainPage, PlainPress } from '@tade/web'
import { NoLinkRuns } from '@tade/workbench/link-start'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { plainActing } from '../../src/wire/web-plain-acts.ts'
import {
  type ChatsShown,
  chatsPage,
  chatsRev,
  intakePage,
  startPage,
} from '../../src/wire/web-plain-rest.ts'
import { templateRev, templatesPage } from '../../src/wire/web-plain-templates.ts'
import { extensionsPage, offeredBy } from '../../src/wire/web-plain-tools.ts'
import { updatesPage, updatesRev } from '../../src/wire/web-plain-updates.ts'
import { usagePage } from '../../src/wire/web-plain-usage.ts'
import { queuedPage, waitsTyped } from '../../src/wire/web-plain-work.ts'

// The plain screens as functions of plain values, and their presses over the
// window's doors: what is not known is never drawn as nought, and a press made
// against what has moved does nothing.

const WANTED = { at: '', find: '', from: 0 }
const FROM = { how: 'remote' as const, device: '00112233445566aa' }
const rowsOf = (page: PlainPage) => page.parts.flatMap((part) => part.rows)
const pressesOf = (page: PlainPage): PlainPress[] => [
  ...page.parts.flatMap((part) => part.presses),
  ...rowsOf(page).flatMap((row) => row.presses),
]
type Doors = Parameters<typeof plainActing>[0]
const doing = (over: Partial<Record<keyof Doors, unknown>>) =>
  plainActing({ known: () => [], face: () => ({}), ...over } as unknown as Doors)

describe('chats', () => {
  const lane = {
    id: 'chats/3/agent',
    task: 'chats/3',
    harness: 'durable',
    alive: true,
    spec: { cwd: '/w' },
    startedAt: 1,
    openedAt: 1,
  }
  const shown = (over: Partial<ChatsShown>): ChatsShown => ({
    open: [],
    found: { closed: [], others: [], problems: [] },
    harnesses: [{ id: 'durable', title: 'Pi Durable' }],
    where: (path) => path,
    when: (at) => `at ${at}`,
    ...over,
  })

  it('say that they could not be asked, rather than that there are none', () => {
    const part = chatsPage(shown({ found: null }), WANTED).parts.find((one) => one.key === 'closed')
    expect(part?.said).toBe('They could not be asked.')
  })

  it('are closed once, and only as the screen had them', async () => {
    const lanes = [lane]
    const stopped: string[] = []
    const acting = doing({
      client: {
        lanes: () => lanes,
        stopAgent: async (task: string) => {
          stopped.push(task)
          lanes.length = 0
        },
      },
      sessions: async () => null,
    })
    const was = chatsRev([{ id: lane.id }])
    const close = { change: 'close' as const, chat: `open:${lane.id}`, was }
    await expect(acting.chat({ ...close, chat: 'open:other' }, FROM)).rejects.toThrow('not open')
    expect(await acting.chat(close, FROM)).toMatchObject({ did: true })
    expect(stopped).toEqual(['chats/3'])
    await expect(acting.chat(close, FROM)).rejects.toThrow('changed since')
    const bring = { change: 'bring' as const, chat: 'closed:chats/9', was: chatsRev([]) }
    await expect(acting.chat(bring, FROM)).rejects.toThrow('not there any more')
  })

  it('say why one could not be opened', async () => {
    const acting = doing({
      client: {
        lanes: () => {
          throw new Error('the lanes cannot be read')
        },
      },
    })
    await expect(acting.chat({ change: 'open', chat: '', was: 'c1' }, FROM)).rejects.toThrow(
      'cannot be read',
    )
  })
})

describe('every kind of chat', () => {
  it('is listed with its own press, and what could not be asked is said', () => {
    const open = { id: 'chats/3/agent', name: 'durable 3', cwd: '/w', openedAt: 1 }
    const page = chatsPage(
      {
        open: [open],
        found: {
          closed: [
            { task: 'chats/2', name: 'durable 2', cwd: '/w', closedAt: null, first: 'hello' },
          ],
          others: [
            { harness: 'durable', account: null, cwd: '/v', session: 's', at: 2, first: 'hi' },
          ],
          problems: ['durable could not be asked.'],
        },
        harnesses: [{ id: 'durable', title: 'Pi Durable' }],
        where: (path: string) => path,
        when: (at: number) => `at ${at}`,
      } as never,
      WANTED,
    )
    expect(pressesOf(page).map((one) => one.typed.change)).toEqual([
      'open',
      'close',
      'bring',
      'bring',
    ])
    expect(page.parts.find((one) => one.key === 'closed')?.said).toBe('durable could not be asked.')
  })
})

describe('templates', () => {
  const DRAFT = `template: mine
version: 1
title: One change
project_input: project
said_input: summary
name_suffix: ticket
inputs:
  project: { kind: project }
  ticket: { kind: slug }
  summary: { kind: text }
agents:
  - name: fix
    persona: implementer
    prompt: Fix it.
`
  async function drafted() {
    const home = tmp('tade-plain-template-')
    const read = parseTemplate('mine', DRAFT)
    if (!read.ok) throw new Error('the draft does not parse')
    await writeDraft(home, read.template)
    const kept = await readDraft(home, 'mine')
    if ('problem' in kept) throw new Error(kept.problem)
    return { home, template: kept.template }
  }
  const call = { name: 'mine', step: -1, field: '', value: '' }

  it('change a draft’s field, add a step and remove it, in its own file', async () => {
    const { home, template } = await drafted()
    const acting = doing({ home })
    let was = templateRev(template)
    const edit = { ...call, change: 'field' as const, field: 'title', value: 'Two changes', was }
    const done = await acting.template(edit, FROM)
    expect(done).toMatchObject({ did: true, said: 'Saved.' })
    expect(readFileSync(join(templateDirs(home).drafts, 'mine.yaml'), 'utf8')).toContain(
      'Two changes',
    )
    // The same press again is made against what is not there any more.
    await expect(acting.template(edit, FROM)).rejects.toThrow('changed since')
    was = done.rev
    const added = await acting.template({ ...call, change: 'add', was }, FROM)
    const steps = async () => {
      const draft = await readDraft(home, 'mine')
      return 'problem' in draft ? -1 : draft.template.agents.length
    }
    expect(await steps()).toBe(2)
    await acting.template({ ...call, change: 'remove', step: 1, was: added.rev }, FROM)
    expect(await steps()).toBe(1)
  })

  it('refuse a field there is not, in the store’s own words, and write nothing', async () => {
    const { home, template } = await drafted()
    const was = templateRev(template)
    const got = await doing({ home }).template(
      { ...call, change: 'field', field: 'no-such-field', value: 'x', was },
      FROM,
    )
    expect(got).toMatchObject({ did: false, rev: was })
  })

  it('offer no press on a published one, and say why one cannot be read', async () => {
    const { template } = await drafted()
    const open = {
      name: 'mine',
      template,
      snapshot: 'A published version never changes.',
      problem: null,
      versions: [1],
      personas: new Map(),
    }
    const names = [{ name: 'mine', versions: [1] }]
    expect(pressesOf(templatesPage({ names, open }, WANTED))).toEqual([])
    const draft = templatesPage({ names, open: { ...open, snapshot: null } }, WANTED)
    expect(pressesOf(draft).map((one) => one.verb)).toContain('template')
    const bad = { ...open, template: null, problem: 'It does not parse.' }
    expect(templatesPage({ names, open: bad }, WANTED).parts[0]?.said).toBe('It does not parse.')
    expect(templatesPage({ names, open: null }, WANTED).parts[0]?.said).toBe('Choose one above.')
  })
})

describe('requests from outside', () => {
  const shown = {
    intake: [
      {
        item: 'github:1',
        source: 'github',
        externalId: '1',
        project: 'app',
        state: 'proposed',
        because: 'It waits for you.',
        mode: 'propose',
        moved: true,
        unsent: [{ saying: 'started', problem: 'refused' }],
        tasks: ['app/one'],
        title: '',
      },
    ],
    sources: [
      {
        source: 'linear',
        state: 'off',
        because: 'Nothing accepts it.',
        projects: [],
        trouble: 'It answers no one.',
        every: null,
        lookedAt: null,
      },
    ],
    runs: [
      {
        run: 'fix-1',
        projects: ['app'],
        finished: 0,
        total: 1,
        checks: 'unknown',
        usd: null,
        from: null,
        steps: [
          {
            task: 'app/one',
            name: 'fix',
            state: 'queued',
            finished: false,
            checks: 'unknown',
            waits: [{ task: 'app/two' }],
          },
        ],
      },
    ],
  }

  it('are read in three lists, and one waiting is approved only at the server', () => {
    const at = (tab: string) => intakePage(shown, { ...WANTED, at: tab })
    for (const tab of ['sources', 'runs']) expect(pressesOf(at(tab)), tab).toEqual([])
    // Approving is the server's own act: the press is off here, and says the command.
    expect(pressesOf(at(''))).toMatchObject([
      {
        verb: 'intake',
        off: 'A request from outside is approved at the server: tade server intake approve github:1',
        tade: '',
      },
    ])
    expect(rowsOf(at(''))[0]).toMatchObject({ name: '1', tone: 'warn' })
    expect(JSON.stringify(at(''))).toContain('It changed after its work was made')
    expect(rowsOf(at('sources'))[0]?.facts).toContainEqual({
      name: 'Last look',
      words: 'never',
      tone: '',
    })
    // What nobody looked at is not known, and never green.
    expect(rowsOf(at('runs'))[0]?.facts).toContainEqual({
      name: 'Checks',
      words: 'not known',
      tone: '',
    })
    const none = { intake: [], sources: [], runs: [] }
    for (const tab of ['', 'sources', 'runs'])
      expect(intakePage(none, { ...WANTED, at: tab }).parts[0]?.said, tab).toBe('There are none.')
  })
})

describe('usage', () => {
  const runtime = { ms: 0, running: false }
  const money = { usd: 0, usdExact: 0, usdEstimated: 0, usdListed: 0, usdOnPlan: 0 }
  const view = (over: Record<string, unknown>) =>
    ({
      ...money,
      tokens: 0,
      tokensUnpriced: 0,
      hasCost: false,
      runtime,
      rows: [],
      plan: [],
      budgets: [],
      by: 'agent',
      split: { cacheRead: 0, cacheWrite: 0, output: 0, input: 0, unsplit: 0, fromCache: null },
      days: [],
      hours: [],
      led: null,
      usdAtList: 0,
      listPrice: 'none',
      tokensAtListUnrated: 0,
      activity: noActivity(),
      ...over,
    }) as never

  it('is not known before the record has been read, and never nought', () => {
    expect(usagePage(WANTED, () => null)).toMatchObject({ why: 'early', parts: [] })
  })

  it('says which claim each sum of money is, and draws a dash where nothing cost a thing', () => {
    const nothing = usagePage(WANTED, () => view({}))
    expect(rowsOf(nothing)[0]).toMatchObject({ key: 'total', name: '—' })
    const three = usagePage(WANTED, () =>
      view({
        usd: 14.5,
        usdExact: 12,
        usdEstimated: 2,
        usdListed: 0.5,
        hasCost: true,
        tokens: 2_500_000,
        tokensUnpriced: 900,
        runtime: { ms: 60_000, running: true },
        rows: [
          {
            ...money,
            label: 'app/one',
            model: 'a-model',
            tokens: 4_200,
            priced: 'none',
            usdOnPlan: 3,
            runtime,
          },
        ],
      }),
    )
    const [total, row] = rowsOf(three)
    expect(total?.name).toBe('$15: $12 billed, $2.00 guessed by the harness, $0.50 priced by Tade')
    expect(total?.facts).toContainEqual({ name: 'With no price', words: '900 tokens', tone: '' })
    // What a plan covers is beside the money and never in it.
    expect(row?.said).toBe('—')
    expect(row?.facts).toContainEqual({
      name: 'On a plan, not billed',
      words: '≈$3.00 at list price',
      tone: '',
    })
  })

  it('heads a window run on plans with what it would have cost, said as not billed and added to nothing', () => {
    const planned = usagePage(WANTED, () =>
      view({ tokens: 783_500_000, tokensUnpriced: 783_500_000, usdOnPlan: 54.2, onPlan: 'listed' }),
    )
    expect(rowsOf(planned)[0]?.name).toBe('≈$54 at list price · on plans, not billed')
    const both = usagePage(WANTED, () =>
      view({ usd: 3.2, usdExact: 3.2, hasCost: true, usdOnPlan: 54.2, onPlan: 'partly' }),
    )
    expect(rowsOf(both)[0]?.name).toBe('$3.20 billed · ≥$54 at list price · on plans, not billed')
  })

  it('puts the plans first, and those that can tell before those that cannot', () => {
    const page = usagePage(WANTED, () =>
      view({
        plan: [
          { label: 'work', windows: [], cannotTell: 'It did not say.' },
          { label: 'own', windows: [{ label: '7d', used: 34, resetsIn: null }], cannotTell: null },
        ],
      }),
    )
    expect(page.parts.map((one) => one.key).slice(0, 2)).toEqual(['plans', 'total'])
    expect(
      rowsOf(page)
        .map((one) => one.key)
        .slice(0, 2),
    ).toEqual(['own', 'work'])
  })

  it('draws the plans against where work moves to another account (workers.swap.at)', () => {
    const plan = [
      { label: 'own', windows: [{ label: '5h', used: 82, resetsIn: null }], cannotTell: null },
    ]
    const at80 = usagePage(WANTED, () => view({ plan }), { enabled: true, at: 80 })
    const plans = at80.parts.find((one) => one.key === 'plans')
    expect(plans?.said).toBe('Work moves to another of your accounts at 80% of a window.')
    expect(plans?.rows[0]?.facts[0]).toMatchObject({ tone: 'bad' })
    const at95 = usagePage(WANTED, () => view({ plan }), { enabled: true, at: 95 })
    expect(at95.parts.find((one) => one.key === 'plans')?.rows[0]?.facts[0]).toMatchObject({
      tone: '',
    })
    const off = usagePage(WANTED, () => view({ plan }), { enabled: false, at: 80 })
    expect(off.parts.find((one) => one.key === 'plans')?.said).toBe(
      'Swapping accounts is off: work stays on its account.',
    )
  })

  it('says what a plan could not tell, and what is left of a budget', () => {
    const page = usagePage({ ...WANTED, at: 'week/model' }, () =>
      view({
        plan: [
          { label: 'work', windows: [], cannotTell: 'It did not say.' },
          { label: 'own', windows: [{ label: '5h', used: 95, resetsIn: null }], cannotTell: null },
        ],
        budgets: [
          { project: 'app', usd: 5, tokens: 10, budget: { usd_per_day: 4 }, share: 1.2 },
          { project: 'api', usd: 0, tokens: 10, budget: { tokens_per_day: 5_000 }, share: 0 },
          { project: 'web', usd: 1, tokens: 10, budget: null, share: null },
          { project: 'idle', usd: 0, tokens: 0, budget: null, share: null },
        ],
      }),
    )
    const rows = rowsOf(page)
    expect(rows.find((one) => one.key === 'work')?.said).toBe('It did not say.')
    expect(rows.find((one) => one.key === 'own')?.facts[0]).toMatchObject({ tone: 'bad' })
    expect(rows.find((one) => one.key === 'app')).toMatchObject({
      said: '$5.00 of $4.00 a day',
      tone: 'bad',
    })
    expect(rows.find((one) => one.key === 'api')?.said).toContain('5.0k tokens a day')
    expect(rows.find((one) => one.key === 'web')?.said).toBe('No budget')
    expect(rows.find((one) => one.key === 'idle')).toBeUndefined()
  })
  it('draws the board out of the fold: only what was counted, money apart from what is at list', () => {
    const runtime = {
      ms: 7_200_000,
      runs: 3,
      running: false,
      workingMs: 3_600_000,
      workingUnknown: 0,
    }
    const row = (label: string, tokens: number, share: number, over = {}) => ({
      ...money,
      label,
      kind: 'project',
      model: null,
      tokens,
      share,
      priced: 'none',
      onPlan: 'none',
      runtime: null,
      ...over,
    })
    const day = Date.parse('2026-12-21T00:00:00')
    const page = usagePage({ ...WANTED, at: 'week/project' }, () =>
      view({
        by: 'project',
        tokens: 66_100_000_000,
        usdExact: 977,
        usdListed: 4.2,
        runtime,
        usdAtList: 28_153.23,
        listPrice: 'partly',
        tokensAtListUnrated: 305_000_000,
        split: {
          cacheRead: 63_850_000_000,
          cacheWrite: 1_620_000_000,
          output: 395_490_000,
          input: 231_700_000,
          unsplit: 0,
          fromCache: 0.97,
        },
        days: [3.45e9, 20.28e9].map((tokens, n) => ({ at: day + n * 86_400_000, tokens })),
        led: { labels: ['dasengine', 'meh'], share: 0.96 },
        rows: [
          row('meh', 20_800_000_000, 0.315, { priced: 'exact', usd: 612 }),
          row('dasengine', 42_580_000_000, 0.644, { onPlan: 'partly', usdOnPlan: 18_120 }),
          ...Array.from({ length: 7 }, (_, n) => row(`p${n}`, 1_000_000, 0.001)),
        ],
        plan: [
          {
            label: '@personal',
            windows: [{ label: '7d', used: 71, resetsIn: 3_600_000 }],
            cannotTell: null,
          },
          { label: 'default', windows: [], cannotTell: 'It has not been reported.' },
        ],
        activity: {
          ...noActivity(),
          turns: 40,
          failedTurns: 1,
          commits: 3,
          added: 1_200,
          removed: 30,
        },
      }),
    )
    const board = page.usage
    expect(board?.tiles.map((one) => [one.word, one.figure, one.more])).toEqual([
      ['Tokens', '66.10B', '97% from cache'],
      ['Agents working', '1h 0m', '2h 0m open · 3 runs'],
      ['Commits', '3', '+1,200 −30'],
    ])
    // A plan that cannot tell is a quiet mark with its reason kept, never a paragraph.
    expect(board?.plans).toEqual([
      {
        key: '@personal',
        name: '@personal',
        said: '7d 71% · resets in 1h 0m',
        tone: 'good',
        why: '',
      },
      {
        key: 'default',
        name: 'default',
        said: '?',
        tone: 'quiet',
        why: 'It has not been reported.',
      },
    ])
    expect(board?.chart).toMatchObject({ title: 'Tokens per day', axis: ['25.00B', '12.50B', '0'] })
    expect(board?.chart.bars.map((one) => [one.label, one.figure])).toEqual([
      ['Mon 21', '3.45B'],
      ['Tue 22', '20.28B'],
    ])
    expect(board?.ranked.led).toBe('dasengine and meh accounted for 96% of tokens.')
    const [top, second] = board?.ranked.rows ?? []
    // A plan's turns at list price are marked as such and quiet; money is plain.
    expect(top).toMatchObject({
      name: 'dasengine',
      bar: 1,
      cost: '≥≈$18,120 at list',
      tone: 'quiet',
    })
    expect(second).toMatchObject({ name: 'meh', cost: '$612', tone: '' })
    expect(board?.ranked).toMatchObject({ shown: 6, other: { name: '3 more', figure: '3.00M' } })
    expect(board?.split[0]).toMatchObject({ name: 'Read from cache', figure: '63.85B' })
    expect(board?.agents.map((one) => one.name)).not.toContain('Longest turn')
    expect(board?.agents).toContainEqual({ name: 'Failed turns', figure: '1 · 2.5%' })
    // At list is a floor where some turns had no rate, and never a bill.
    expect(board?.cost).toMatchObject({
      figure: '≥≈$28,153',
      lines: [
        { name: 'Billed', figure: '$977', tone: '' },
        { name: 'Priced by Tade', figure: '≈$4.20', tone: 'quiet' },
      ],
    })
    expect(board?.cost.said).toContain('305.00M tokens with no price.')
    // What a board says nothing of, the parts under it keep, folded.
    expect(page.parts.find((one) => one.key === 'total')?.folded).toBe(true)
    expect(usagePage(WANTED, () => view({})).usage?.nothing).toBe('Nothing today.')
  })

  it('puts a key in use beside the plans: provider, tokens and cost, with the provider’s own facts', () => {
    const page = usagePage(WANTED, () =>
      view({
        apiKeys: [
          {
            id: 'openrouter',
            provider: 'OpenRouter',
            label: 'OpenRouter key from OPENROUTER_API_KEY',
            tokens: '100 tok',
            today: '~$1.24',
            week: '$3.80',
            reported: '$12.50',
            creditRemaining: '$46.00',
            limit: '$50.00',
            limitRemaining: '$20.00',
            problem: null,
          },
        ],
      }),
    )
    expect(page.parts.map((one) => one.key).slice(0, 3)).toEqual(['plans', 'api-keys', 'total'])
    const row = page.parts.find((one) => one.key === 'api-keys')?.rows[0]
    expect(row?.name).toBe('OpenRouter key from OPENROUTER_API_KEY')
    expect(row?.said).toBe('OpenRouter · 100 tok · ~$1.24 today · $3.80 in 7 days')
    expect(row?.facts).toContainEqual({
      name: 'OpenRouter reported',
      words: '$12.50 used through this key',
      tone: '',
    })
    expect(row?.facts).toContainEqual({ name: 'Credit left', words: '$46.00', tone: '' })
    expect(row?.facts).toContainEqual({ name: 'Key left', words: '$20.00', tone: '' })
    expect(rowsOf(page).find((one) => one.key === 'total')?.name).toBe('—')
  })
})

describe('extensions and tool servers', () => {
  const extension = (name: string, state: string, problem: string | null = null) => ({
    name,
    title: name,
    state,
    source: 'tade',
    problem,
    tools: [{ name: `${name}_look` }],
    description: 'What it is',
  })
  const shown = {
    extensions: [
      extension('sentry', 'ready'),
      extension('weather', 'off'),
      extension('bad', 'broken', 'It threw.'),
      { ...extension('brokered', 'ready'), source: 'mcp' },
    ],
    servers: [
      {
        name: 'linear',
        title: 'Linear',
        on: false,
        decided: false,
        problem: null,
        install: 'npm i linear',
        how: 'npx linear --all-of-it',
        tools: [],
        description: 'Issues',
        note: 'Read this',
      },
    ],
    written: [{ name: 'mine', why: 'Because', path: '~/x.ts', on: true }],
  } as never

  it('offers only the server switch, disabled with why where its owner alone may flip it', () => {
    const reason = 'Only the server’s owner can turn tool servers on or off.'
    const tools: Parameters<typeof offeredBy>[1] = {
      shown: async () => shown,
      turnOff: async () => 'off',
      whole: async () => null,
      turnOn: async () => 'on',
      switches: ['server'],
      switchOff: reason,
    }
    // Both an on row's press and an off row's link to its whole page carry a
    // kind, in the typed fields or in the address; neither kind but server is
    // offered here.
    expect(pressesOf(offeredBy(extensionsPage(shown, WANTED), tools))).toEqual([])
    const server = offeredBy(extensionsPage(shown, { ...WANTED, at: 'servers' }), tools)
    expect(pressesOf(server)).toMatchObject([{ words: 'Turn it on', off: reason, to: null }])
  })

  it('are turned off at once, and on from a page that shows all of one', () => {
    const page = extensionsPage(shown, WANTED)
    expect(rowsOf(page).map((row) => row.name)).toEqual(['sentry', 'weather', 'bad'])
    const [on, off, broken] = rowsOf(page)
    expect(on?.presses).toMatchObject([{ words: 'Turn it off', typed: { on: false }, off: '' }])
    // No press here turns one on: it is a way to where all of it is shown.
    expect(off?.presses).toMatchObject([
      { was: '', typed: {}, to: { page: 'extensions', at: 'on/extension/weather' } },
    ])
    expect(broken).toMatchObject({ tone: 'bad', presses: [] })
    const server = rowsOf(extensionsPage(shown, { ...WANTED, at: 'servers' }))[0]
    // The whole command, whoever turns it on.
    expect(server?.facts).toContainEqual({
      name: 'Runs',
      words: 'npx linear --all-of-it',
      tone: '',
    })
    expect(server).toMatchObject({
      said: 'Not turned on yet',
      presses: [{ to: { page: 'extensions', at: 'on/server/linear' } }],
    })
    const written = rowsOf(extensionsPage(shown, { ...WANTED, at: 'written' }))
    expect(written).toMatchObject([{ name: 'mine', said: 'On' }])
  })
})

describe('queued work', () => {
  it('says what each waits for and keeps the reason it had', () => {
    const start = {
      after: [
        { task: 'app/plan', why: 'it decides', approved: true },
        { task: 'app/two', why: '' },
      ],
      prompt: 'Do it',
      touches: [],
    } as never
    const page = queuedPage(
      [{ task: 'app/one', project: 'app', parked: true, start }],
      ['app'],
      WANTED,
    )
    expect(rowsOf(page)[0]).toMatchObject({
      said: 'Parked',
      facts: [
        { words: 'app/plan and your approval of its document (it decides)' },
        { words: 'app/two' },
      ],
    })
    expect(
      waitsTyped(
        'plan\napp/three, app/three',
        [{ task: 'app/plan', why: 'it decides', approved: true }],
        'app',
      ),
    ).toEqual([
      { task: 'app/plan', why: 'it decides', approved: true },
      { task: 'app/three', why: 'asked for on the Desk' },
    ])
  })
})

describe('updates', () => {
  const look = (at: number) =>
    ({
      at,
      asked: true,
      tade: {
        newer: '1.2.0 is out',
        version: '1.1.0',
        branch: null,
        commit: null,
        from: 'npm',
        where: 'npm',
        install: null,
        cannotTell: null,
        update: { command: 'npm i -g tade-sh' },
      },
      programs: [
        {
          need: { command: 'tmux', title: 'tmux', oldest: '3.0' },
          install: null,
          behind: false,
          latest: null,
          version: null,
          tooOld: null,
          cannotTell: 'It did not answer.',
          update: { cannot: 'Update it by hand.' },
        },
        {
          // A Mac's own: on PATH, and says no version to any argument.
          need: { command: 'ps', title: 'ps' },
          install: { where: '/bin/ps', how: 'system' },
          behind: false,
          latest: null,
          version: null,
          cannotTell: 'nobody has been asked what is current',
          update: { cannot: 'macOS ships with it' },
        },
      ],
    }) as never
  const held = (over: Record<string, unknown> = {}) =>
    ({ look: look(5), busy: false, running: null, runs: true, ...over }) as never

  it('show the whole command, and say what could not be told', () => {
    const page = updatesPage(held(), WANTED, (at) => `at ${at}`)
    const [tade, tmux] = rowsOf(page)
    expect(tade).toMatchObject({ long: 'npm i -g tade-sh', tone: 'warn' })
    expect(tmux).toMatchObject({ said: 'Not here', long: 'Update it by hand.', presses: [] })
    expect(tmux?.facts).toContainEqual({ name: 'Why', words: 'It did not answer.', tone: '' })
    // Here and saying no version is not missing.
    expect(rowsOf(page)[2]).toMatchObject({ said: 'Here, says no version', tone: '' })
    const unread = updatesPage(held({ look: null }), WANTED, String)
    expect(unread.said).toBe('Not checked yet.')
    expect(pressesOf(unread).map((one) => one.words)).toEqual(['Check what is current'])
    expect(pressesOf(updatesPage(held({ look: null, busy: true }), WANTED, String))).toEqual([])
    const going = updatesPage(held({ running: { done: 1, of: 2 } }), WANTED, String)
    expect(going.said).toBe('Updating: 1 of 2 done.')
    expect(pressesOf(going).map((one) => one.words)).toEqual(['Check what is current'])
  })

  it('say why one is not run where nobody is in front of a terminal', () => {
    const update = pressesOf(updatesPage(held({ runs: false }), WANTED, String)).find(
      (one) => one.words === 'Update it',
    )
    expect(update?.off).toContain('terminal at the machine')
  })

  it('are run by the name the look had', async () => {
    const ran: string[] = []
    const updates = {
      shown: () => held(),
      run: async (what: string) => {
        ran.push(what)
        return 'It runs.'
      },
    }
    const acting = doing({ face: () => ({ updates }) })
    const was = updatesRev(held())
    expect(await acting.update({ what: 'tade', was }, FROM)).toMatchObject({ did: true })
    await expect(acting.update({ what: 'tade', was: 'u1' }, FROM)).rejects.toThrow('asked again')
    expect(ran).toEqual(['tade'])
  })
})

describe('a new agent', () => {
  const open = [{ name: 'tade', rev: 'r1', closes: true }]

  it('names the projects closed here and the way to open one, rather than leaving them out without a word', () => {
    const page = startPage(open, WANTED, ['vrolta', 'riftwright'])
    expect(rowsOf(page).map((one) => one.key)).toEqual(['tade'])
    const closed = page.parts.find((one) => one.key === 'closed')
    expect(closed?.said).toBe(
      'vrolta, riftwright are closed here, so they take no agent until they are opened.',
    )
    expect(closed?.presses[0]).toMatchObject({ words: 'Open a project', to: { page: 'folders' } })
    expect(startPage(open, WANTED, ['a', 'b', 'c', 'd', 'e']).parts.at(-1)?.said).toContain(
      'a, b, c and 2 more are closed here',
    )
    expect(startPage(open, WANTED, ['vrolta']).parts.at(-1)?.said).toBe(
      'vrolta is closed here, so it takes no agent until it is opened.',
    )
  })

  it('says nothing of closed ones where none are, or where one project was named', () => {
    expect(startPage(open, WANTED).parts.map((one) => one.key)).toEqual(['projects'])
    const named = startPage(open, { ...WANTED, at: 'tade' }, ['vrolta'])
    expect(named.parts.map((one) => one.key)).toEqual(['projects'])
  })
})

describe('a new agent none of its project’s links can run', () => {
  const call = { project: 'tides', words: 'fix it', was: 'p1', key: 'k1', size: 'large' as const }

  it('is answered with every link’s reason, as nothing started rather than a failure', async () => {
    const why = 'tides: no linked account can run this now. bluefin-pro · opus: not signed in'
    const acting = doing({
      projectRev: () => 'p1',
      agent: () => Promise.reject(new NoLinkRuns(why)),
    })
    expect(await acting.agent(call, FROM)).toEqual({ did: false, rev: 'p1', said: why })
    const broken = doing({
      projectRev: () => 'p1',
      agent: () => Promise.reject(new Error('the disk went')),
    })
    await expect(broken.agent(call, FROM)).rejects.toThrow('the disk went')
  })
})
