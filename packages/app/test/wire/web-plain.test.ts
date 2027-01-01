import { noActivity } from '@tade/core/activity'
import { ServerRemovalRefused } from '@tade/mcp-broker'
import { Moved, NotOffered, type PlainPage, type PlainPress } from '@tade/web'
import { NoLinkRuns } from '@tade/workbench/link-start'
import { describe, expect, it } from 'vitest'
import { withServerRemoval } from '../../src/wire/server-removal.ts'
import { settingsScreens } from '../../src/wire/web-plain.ts'
import { plainActing } from '../../src/wire/web-plain-acts.ts'
import {
  type ChatsShown,
  chatsPage,
  chatsRev,
  intakePage,
  startPage,
} from '../../src/wire/web-plain-rest.ts'
import { needsLine, serverSeen } from '../../src/wire/web-plain-tool.ts'
import { extensionsPage, offeredBy, type ToolsShown } from '../../src/wire/web-plain-tools.ts'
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

  it('caps a folded rest row bigger than every shown row without changing their scale', () => {
    const rows = Array.from({ length: 125 }, (_, at) => ({
      ...money,
      label: `agent-${at}`,
      kind: 'agent',
      model: null,
      tokens: 1_000_000,
      share: 1 / 125,
      priced: 'none',
      onPlan: 'none',
      runtime: null,
    }))
    const ranked = usagePage(WANTED, () => view({ tokens: 125_000_000, rows })).usage?.ranked
    expect(ranked?.other).toMatchObject({ name: '119 more', bar: 1, figure: '119.00M' })
    expect(ranked?.rows[0]?.bar).toBe(1)
    for (const one of [...(ranked?.rows ?? []), ...(ranked?.other ? [ranked.other] : [])]) {
      expect(one.bar).toBeGreaterThan(0)
      expect(one.bar).toBeLessThanOrEqual(1)
    }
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

/** A key as a config holds one, which no page may carry. */
const KEY = 'sntryu_not-to-be-said'

describe('extensions and tool servers', () => {
  const extension = (name: string, state: string, problem: string | null = null) => ({
    name,
    title: name,
    state,
    source: 'tade',
    problem,
    tools: [{ name: `${name}_look`, description: 'Looks.' }],
    unknownSettings: [],
    description: 'What it is',
  })
  const server = (over: object = {}) => ({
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
    ...over,
  })
  const shown = {
    extensions: [
      extension('sentry', 'ready'),
      extension('weather', 'off'),
      extension('bad', 'broken', 'It threw.'),
      { ...extension('brokered', 'ready'), source: 'mcp' },
    ],
    servers: [
      server(),
      server({
        name: 'broken-server',
        title: 'Broken server',
        on: true,
        problem: 'It threw.',
      }),
    ],
    written: [{ name: 'mine', why: 'Because', path: '~/x.ts', on: true }],
  } as unknown as ToolsShown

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
    const at = (kind: string, name: string) =>
      offeredBy(extensionsPage(shown, { ...WANTED, at: `one/${kind}/${name}` }), tools)
    // An extension's switch has no door here: its row is the word it stands at.
    for (const name of ['sentry', 'weather']) {
      expect(pressesOf(at('extension', name)), name).toEqual([])
      expect(rowsOf(at('extension', name))[0]).not.toHaveProperty('switch')
    }
    expect(rowsOf(at('server', 'linear'))[0]).toMatchObject({
      switch: false,
      presses: [{ words: 'Turn it on', off: reason, to: null }],
    })
  })

  it('are one list, what needs the person first, each row opening its own page', () => {
    const page = extensionsPage(shown, WANTED)
    expect(page.tabs).toEqual([])
    expect(
      page.parts.map((part) => [part.title, part.list, part.rows.map((row) => row.name)]),
    ).toEqual([
      ['Needs you', true, ['bad']],
      ['Extensions', true, ['sentry']],
      ['MCP servers on', true, ['Broken server']],
      ['Written by Tade', true, ['Mine']],
      ['Off', true, ['weather']],
      ['MCP servers', true, ['Linear']],
    ])
    expect(rowsOf(page)[0]).toMatchObject({
      said: 'It could not start',
      tone: 'bad',
      state: 'Broken',
    })
    // Nothing is flipped from the list, and an older address of a tab is the list.
    expect(pressesOf(page)).toEqual([])
    expect(rowsOf(page).every((row) => row.to?.at.startsWith('one/') && row.icon)).toBe(true)
    expect(extensionsPage(shown, { ...WANTED, at: 'servers' }).parts).toEqual(page.parts)
    // No tool is named before its own page.
    expect(JSON.stringify(page)).not.toContain('sentry_look')
    expect(extensionsPage(shown, { ...WANTED, at: 'one/server/gone' }).why).toContain('not here')
  })

  it('puts Add your own with the off MCP servers, not under unrelated tools', () => {
    const around = {
      servers: [],
      settings: [],
      fields: () => ({}),
      watches: [],
      actions: [],
      projects: [],
    }
    const page = extensionsPage(shown, WANTED, around)
    expect(
      page.parts.find((part) => part.key === 'mcp-servers')?.rows.map((row) => row.name),
    ).toEqual(['Linear', 'Add your own'])
    expect(page.parts.some((part) => part.key === 'more')).toBe(false)
  })

  it('offers Remove only with its door, carrying the exact deletion and literal confirmation', () => {
    const what =
      'the whole mcp.servers.unsampled entry in /tmp/config.yaml; no environment variable, which is never deleted.'
    const custom = {
      ...shown,
      servers: [
        server({
          name: 'unsampled',
          title: 'Unsampled',
          from: 'yours',
          decided: true,
          removal: { rev: 'r1', what },
        }),
      ],
    } as unknown as ToolsShown
    const page = extensionsPage(custom, { ...WANTED, at: 'one/server/unsampled' })
    const part = page.parts.find((each) => each.key === 'remove')
    expect(part?.said).toBe(what)
    expect(part?.presses[0]).toMatchObject({
      verb: 'delete',
      was: 'r1',
      typed: { name: 'unsampled', confirm: true },
      sure: 'Remove Unsampled?',
      what,
    })
    const tools: Parameters<typeof offeredBy>[1] = {
      shown: async () => custom,
      remove: async () => 'removed',
    }
    expect(pressesOf(offeredBy(page, tools)).filter((one) => one.verb === 'delete')).toHaveLength(1)
    expect(
      pressesOf(offeredBy(page, { shown: async () => custom })).filter(
        (one) => one.verb === 'delete',
      ),
    ).toEqual([])
    const reason = 'Only the server’s owner can turn tool servers on or off.'
    const base = { ...tools, switchOff: reason }
    const settings = {
      serverRemoval: async () => {
        throw new Error('a non-owner must not even read a removal preview')
      },
      removeServer: async () => {
        throw new Error('a non-owner must not be handed a removal door')
      },
    }
    expect(withServerRemoval(base, settings as never)).toBe(base)
  })

  it('carries Remove through the live Away door, rechecking the row and revision at the act', async () => {
    const custom = {
      ...shown,
      servers: [
        server({
          name: 'unsampled',
          title: 'Unsampled',
          from: 'yours',
          decided: true,
          removal: { rev: 'r1', what: 'the whole entry and kept key' },
        }),
      ],
    }
    const removed: string[] = []
    const acting = doing({
      face: () => ({
        tools: {
          shown: async () => custom,
          remove: async (name: string, was: string, by: string) => {
            removed.push(`${name}:${was}:${by}`)
            return 'Unsampled removed'
          },
        },
      }),
    })
    expect(await acting.delete({ name: 'unsampled', was: 'r1', confirm: true }, FROM)).toEqual({
      did: true,
      rev: 'gone',
      said: 'Unsampled removed',
    })
    expect(removed).toHaveLength(1)
    expect(removed[0]).toContain(`unsampled:r1:`)
    expect(removed[0]).toContain(FROM.device)

    // A crafted press for a catalogue row, an old revision, or no door is
    // refused before the removal door runs.
    const catalogue = doing({
      face: () => ({
        tools: {
          shown: async () => ({
            ...custom,
            servers: [{ ...custom.servers[0], from: 'catalogue' }],
          }),
          remove: async () => {
            throw new Error('a catalogue reset is not the Away Remove door')
          },
        },
      }),
    })
    await expect(
      catalogue.delete({ name: 'unsampled', was: 'r1', confirm: true }, FROM),
    ).rejects.toBeInstanceOf(NotOffered)
    await expect(
      acting.delete({ name: 'unsampled', was: 'old', confirm: true }, FROM),
    ).rejects.toMatchObject({ rev: 'r1' })
    expect(removed).toHaveLength(1)
    const noDoor = doing({ face: () => ({ tools: { shown: async () => custom } }) })
    await expect(
      noDoor.delete({ name: 'unsampled', was: 'r1', confirm: true }, FROM),
    ).rejects.toBeInstanceOf(NotOffered)

    // The shared broker can move between the page's read and its write; that
    // remains a Moved answer with the new revision, not a second deletion.
    const moved = doing({
      face: () => ({
        tools: {
          shown: async () => custom,
          remove: async () => {
            throw new ServerRemovalRefused('moved', 'Unsampled moved', 'r2')
          },
        },
      }),
    })
    await expect(
      moved.delete({ name: 'unsampled', was: 'r1', confirm: true }, FROM),
    ).rejects.toEqual(expect.objectContaining({ rev: 'r2' }))
    await expect(
      moved.delete({ name: 'unsampled', was: 'r1', confirm: true }, FROM),
    ).rejects.toBeInstanceOf(Moved)
  })

  it('are turned off at once, and on only from the page that shows all of one', () => {
    const page = (at: string) => extensionsPage(shown, { ...WANTED, at })
    const switched = (at: string) => rowsOf(page(at))[0]
    expect(switched('one/extension/sentry')).toMatchObject({
      switch: true,
      presses: [{ verb: 'tool', words: 'Turn it off', typed: { on: false }, to: null }],
    })
    // No press here turns one on: it is a way to where all of it is shown.
    expect(switched('one/extension/weather')).toMatchObject({
      switch: false,
      presses: [{ was: '', typed: {}, to: { page: 'extensions', at: 'on/extension/weather' } }],
    })
    expect(switched('one/server/linear')?.presses[0]?.to?.at).toBe('on/server/linear')
    expect(switched('one/extension/bad')).toMatchObject({ said: 'Broken', presses: [] })
    // The whole command, whoever turns it on, and the tools, each behind its folded title.
    const details = page('one/server/linear').parts.find((part) => part.key === 'details')
    expect(details?.folded).toBe(true)
    expect(details?.rows[0]?.facts).toContainEqual({
      name: 'Runs',
      words: 'npx linear --all-of-it',
      tone: '',
    })
    expect(page('one/extension/sentry').parts.at(-1)).toMatchObject({
      title: 'Tools · 1',
      folded: true,
    })
  })
})

describe('what one needs, in a line', () => {
  it('is its first clause in plain words, without the name its row has already', () => {
    for (const [problem, title, line] of [
      [
        'Jev needs a TypeSafe API key: paste one into Extensions',
        'Jev',
        'Needs a TypeSafe API key',
      ],
      ['context7 needs a credential: paste one, or set $KEY', 'Context7', 'Needs a key'],
      [
        'which Sentry organization? set extensions.sentry.org',
        'Sentry',
        'Which Sentry organization?',
      ],
      [
        'git is needed to find a project’s manifests',
        '',
        'Git is needed to find a project’s manifests',
      ],
      // A path, or more than a line, says only that there is something to do.
      ['the runner is not installed in /Users/me/.tade: press it', '', 'Needs setting up'],
      [`it ${'really '.repeat(20)}does not work`, '', 'Needs setting up'],
    ] as const)
      expect(needsLine(problem, title), problem).toBe(line)
  })
})

describe('a tool server, as its row and its page read it', () => {
  type Server = Parameters<typeof serverSeen>[0]
  type Loaded = NonNullable<Parameters<typeof serverSeen>[1]>
  const seen = (over: Partial<Server>, loaded?: Partial<Loaded>) =>
    serverSeen(
      {
        name: 'linear',
        title: 'Linear',
        description: 'Issues in Linear. And more.',
        on: true,
        decided: true,
        problem: null,
        how: 'https://mcp.linear.app',
        install: null,
        note: null,
        tools: [],
        dropped: [],
        fetches: false,
        auth: 'none',
        signedIn: false,
        ...over,
      } as Server,
      loaded as Loaded | undefined,
    )

  it('asks for a sign-in with Connect, until one is kept', () => {
    const signs = seen({ auth: 'oauth' }, { state: 'needs setup', problem: 'not signed in' })
    expect(signs.needs).toBe('Sign in to use it')
    expect(signs.presses.map((one) => one.words)).toEqual(['Turn it off', 'Connect'])
    const signed = seen({ auth: 'oauth', signedIn: true }, { state: 'ready', problem: null })
    expect(signed.needs).toBeNull()
    expect(signed.presses.map((one) => one.words)).toEqual(['Turn it off'])
  })

  it('says what is missing as the server made of it says, and a restart where there is none yet', () => {
    const key = seen({}, { state: 'needs setup', problem: 'Linear needs a credential: paste one' })
    expect([key.needs, key.problem]).toEqual([
      'Needs a key',
      'Linear needs a credential: paste one',
    ])
    // Turned on since Tade started: nothing connected it, whatever the row was before.
    expect(seen({}).needs).toBe('Connects when Tade restarts')
    expect(seen({}, { state: 'off', problem: 'turned on' }).needs).toBe(
      'Connects when Tade restarts',
    )
    // Its own declaration being wrong comes before either.
    expect(seen({ problem: 'nothing says where' }).needs).toBe('Nothing says where')
  })

  it('needs nothing while it is off, and says no state where nobody decided', () => {
    expect(seen({ on: false, problem: 'nothing says where', auth: 'oauth' })).toMatchObject({
      needs: null,
      problem: null,
      state: 'Off',
      presses: [{ verb: 'enable' }],
    })
    expect(seen({ on: false, decided: false }).state).toBe('')
  })

  it('wears a globe for an address and a terminal for a program', () => {
    expect(seen({}).icon).toBe('globe')
    expect(seen({ how: 'npx linear' }).icon).toBe('terminal')
    expect(seen({}).line).toBe('Issues in Linear')
  })
})

describe('one extension’s page', () => {
  const setting = (key: string, over: object = {}) => ({
    path: `extensions.sentry.${key}`,
    title: `Sentry ${key.replace(/_/g, ' ')}`,
    means: 'Its long and technical words; and more of them',
    value: '',
    fallback: '$SENTRY_ORG, or sentry-cli’s default',
    type: { kind: 'text', placeholder: '' },
    live: true,
    ...over,
  })
  const loaded = {
    name: 'sentry',
    title: 'Sentry',
    description: 'Reads errors.',
    summary: 'Finds errors in production',
    icon: 'alert',
    source: 'built-in',
    state: 'needs setup',
    problem: 'which Sentry organization? set extensions.sentry.org, or $SENTRY_ORG',
    path: null,
    tools: [],
    unknownSettings: [],
  }
  const around = {
    servers: [],
    projects: ['app', 'web'],
    settings: [
      {
        id: 'telemetry',
        settings: [
          setting('org'),
          setting('brief', { type: { kind: 'flag' }, fallback: 'true' }),
          setting('attempts'),
          setting('enabled', { type: { kind: 'flag' } }),
        ],
      },
      // As Settings hands a key over: in the credentials' own group, its value in the clear.
      { id: 'credentials', settings: [setting('token', { value: KEY, fallback: 'not set' })] },
    ],
    fields: () => ({
      org: { label: 'Organization', line: 'its name in the address', hint: 'acme' },
      brief: { label: 'In the brief', line: '', hint: '' },
    }),
    watches: [
      { extension: 'sentry', title: 'New errors', means: 'looks', on: ['app'], paused: ['web'] },
      { extension: 'deps', title: 'Not its own', means: '', on: [], paused: [] },
    ],
    actions: [
      { extension: 'sentry', id: 'new', title: 'New issues', project: true, press: 'Show' },
      { extension: 'deps', id: 'check', title: 'Not its own', project: true },
    ],
  }
  const pageOf = (over: object = {}, near: object = {}) =>
    extensionsPage(
      { extensions: [{ ...loaded, ...over }], servers: [], written: [] } as never,
      { ...WANTED, at: 'one/extension/sentry' },
      { ...around, ...near } as never,
    )
  const partIn = (page: ReturnType<typeof pageOf>, key: string) =>
    page.parts.find((part) => part.key === key)

  it('asks for what it needs where it says so, in plain words', () => {
    const needs = partIn(pageOf(), 'needs')
    expect(needs?.said).toBe('Which Sentry organization?')
    expect(needs?.rows).toMatchObject([
      { name: 'Organization', long: 'Its name in the address', edit: { hint: 'acme' } },
    ])
    // It is asked for once, and the whole of what is wrong is kept in Details.
    expect(partIn(pageOf(), 'settings')?.rows.map((row) => row.name)).not.toContain('Organization')
    expect(partIn(pageOf(), 'details')?.rows[0]?.facts.at(-1)?.words).toContain('$SENTRY_ORG')
    expect(partIn(pageOf({ state: 'ready', problem: null }), 'needs')).toBeUndefined()
  })

  it('never says a key, only whether one is set', () => {
    const page = pageOf()
    expect(JSON.stringify(page)).not.toContain(KEY)
    const token = partIn(page, 'settings')?.rows.find((row) => row.key.endsWith('.token'))
    expect(token).toMatchObject({
      said: 'Set',
      presses: [{ asks: [{ kind: 'secret', value: '' }] }, {}],
    })
  })

  it('draws a yes or no as a switch as it stands, and folds what its setup never asks for', () => {
    const page = pageOf()
    const brief = partIn(page, 'settings')?.rows.find((row) => row.name === 'In the brief')
    expect(brief?.edit).toMatchObject({ kind: 'switch', value: 'true' })
    expect(partIn(page, 'rare')).toMatchObject({
      title: 'More settings · 1',
      folded: true,
      rows: [{ name: 'Attempts', edit: { hint: 'Not set' } }],
    })
    // Its own switch is the page's, never a second one among its settings.
    expect(rowsOf(page).some((row) => row.key.endsWith('.enabled'))).toBe(false)
  })

  it('says where its own watches are on, and gives each thing it can do its verb', () => {
    const page = pageOf()
    expect(partIn(page, 'watches')?.rows.map((row) => [row.name, row.said])).toEqual([
      ['New errors', 'On in app · Paused in web'],
    ])
    const where = (on: string[], paused: string[]) =>
      partIn(
        pageOf({}, { watches: [{ extension: 'sentry', title: 'w', means: 'x', on, paused }] }),
        'watches',
      )
    expect(where(['app', 'web'], [])?.rows[0]?.said).toBe('On in app, web')
    expect(where([], ['web'])?.rows[0]?.said).toBe('Paused in web')
    // On nowhere is said, with the way to turn one on.
    expect(where([], [])?.rows[0]?.said).toBe('Off')
    expect(where([], [])?.said).toContain('Ask Tade')
    const actions = partIn(page, 'actions')?.rows ?? []
    expect(actions.map((row) => [row.name, row.presses[0]?.words])).toEqual([
      ['New issues', 'Show'],
    ])
    expect(actions[0]?.presses[0]?.asks).toHaveLength(1)
    // With one project open there is nothing to ask, and with none it says why not.
    const alone = partIn(pageOf({}, { projects: ['app'] }), 'actions')?.rows[0]?.presses[0]
    expect(alone).toMatchObject({ asks: [], typed: { project: 'app' }, off: '' })
    const none = partIn(pageOf({}, { projects: [] }), 'actions')?.rows[0]?.presses[0]
    expect(none?.off).toBe('Open a project first.')
  })

  it('leaves out a fact with nothing in it', () => {
    for (const row of rowsOf(pageOf({ unknownSettings: [], path: '' })))
      for (const fact of row.facts) expect(fact.words.trim(), fact.name).not.toBe('')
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
    // One piece by its task's id is that piece alone, with all it will be told.
    const told = { ...(start as object), prompt: 'Do **this**.' } as never
    const many = [
      { task: 'app/one', project: 'app', parked: true, start },
      { task: 'app/two', project: 'app', parked: false, start: told },
    ]
    const own = rowsOf(queuedPage(many, ['app'], { ...WANTED, at: 'app/two' }))
    expect(own.map((row) => [row.key, row.long])).toEqual([['app/two', 'Do **this**.']])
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

describe('Settings’ home rows for the machine’s screens', () => {
  type Wire = Parameters<typeof settingsScreens>[0]
  type Face = Parameters<typeof settingsScreens>[1]
  const wireOf = (states: string[], servers: Record<string, { enabled?: boolean }> = {}) =>
    ({
      opts: {
        extensions: {
          list: () => states.map((state, at) => ({ name: `e${at}`, source: 'built-in', state })),
        },
        config: { mcp: { servers } },
      },
    }) as unknown as Wire
  const look = (asked: boolean, newer: string | null) => ({
    at: 1,
    asked,
    tade: { newer, update: { command: 'tade update' } },
    programs: [],
  })
  const faceOf = (shown: unknown): Face =>
    ({ tools: {}, updates: { shown: () => shown } }) as unknown as Face

  it('counts what is on and what needs you, and never says a nought', () => {
    const none = settingsScreens(wireOf(['off']), faceOf({ look: null, running: null }))
    expect(none.find((one) => one.at === 'extensions')?.said).toBe('None on')
    expect(none.find((one) => one.at === 'updates')?.said).toBe('Not checked yet')
    const some = settingsScreens(
      wireOf(['ready', 'ready', 'broken'], { linear: { enabled: true }, off: {} }),
      faceOf({ look: look(true, '3.6'), running: null }),
    )
    expect(some.find((one) => one.at === 'extensions')?.said).toBe(
      '2 on · 1 tool server · 1 needs you',
    )
    expect(some.find((one) => one.at === 'updates')?.said).toBe('1 update')
    const current = settingsScreens(wireOf([]), faceOf({ look: look(true, null), running: null }))
    expect(current.find((one) => one.at === 'updates')?.said).toBe('Up to date')
    // One held back for a caution is out all the same.
    const held = { ...look(true, null), programs: [{ behind: true, caution: 'Read first' }] }
    const waits = settingsScreens(wireOf([]), faceOf({ look: held, running: null }))
    expect(waits.find((one) => one.at === 'updates')?.said).toBe('1 update')
    for (const one of [...none, ...some, ...current]) expect(one.said).not.toMatch(/\b0\b/)
  })

  it('lists no row for a door this Tade does not have', () => {
    expect(settingsScreens(wireOf([]), {} as Face)).toEqual([])
  })
})
