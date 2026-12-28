import { askedIn, ConfigSchema, type EventInput, type TadeEvent } from '@tade/core'
import type { Workbench } from '@tade/workbench'
import { beforeEach, describe, expect, it } from 'vitest'
import { inboxMethods } from '../src/host-inbox.ts'
import { inboxTools } from '../src/tools-inbox.ts'

// `tade_ask` with `sets`: each option's exact changes, resolved when it is
// asked against the rows Tade offers, so the card draws what a press applies.
// What no words reach is never put on a card, and neither is a write that
// would change more than the one row it shows.

const NOW = Date.parse('2026-12-27T22:00:00Z')

describe('an option that changes settings', () => {
  let lines: TadeEvent[]
  let methods: ReturnType<typeof inboxMethods>
  const config = ConfigSchema.parse({
    projects: { app: { root: '/tmp/app' } },
    mcp: { servers: { linear: { url: 'https://mcp.linear.app/sse', enabled: true } } },
  })

  beforeEach(() => {
    lines = []
    const append = async (input: EventInput): Promise<TadeEvent> => {
      const line: TadeEvent = {
        seq: lines.length + 1,
        ts: new Date(NOW + lines.length * 1_000).toISOString(),
        type: input.type,
        urgency: input.urgency ?? 'notable',
        task: input.task ?? null,
        lane: null,
        run: null,
        detail: input.detail ?? {},
      }
      lines.push(line)
      return line
    }
    const tade = {
      log: { append },
      events: async (filter: { types?: readonly string[] } = {}) =>
        lines.filter((one) => !filter.types || filter.types.includes(one.type)),
      steerAgent: async () => {},
      config,
      schedules: () => [
        {
          project: 'app',
          paused: false,
          does: { kind: 'watch', watch: 'review.ci' },
        },
      ],
    }
    methods = inboxMethods(tade as unknown as Workbench, () => NOW)
  })

  const ask = (sets: unknown, options = ['Turn it off', 'Leave it']) =>
    methods['inbox/ask']!({ question: 'Turn the linear server off?', options, sets })

  it('writes each change with its label, what it is now and what it reaches', async () => {
    const said = await ask([[{ path: 'mcp.servers.linear.enabled', value: 'false' }], []])
    expect(said).toContain('applies exactly those as theirs')
    const [asked] = askedIn(lines)
    expect(asked?.sets).toEqual([
      [
        {
          path: 'mcp.servers.linear.enabled',
          value: 'false',
          was: 'true',
          title: expect.stringContaining('linear'),
          reach: expect.stringContaining('somebody else’s code'),
        },
      ],
      [],
    ])
  })

  it('takes a project’s setting as tade_project_configure does, and a watch as tade_watch_change does', async () => {
    await ask(
      [
        [
          { project: 'app', setting: 'checks.before', value: 'off' },
          { watch: 'review.ci', project: 'app', on: false },
        ],
        [],
      ],
      ['Stop gating app', 'Leave it'],
    )
    const [asked] = askedIn(lines)
    expect(asked?.sets?.[0]).toEqual([
      expect.objectContaining({ path: 'projects.app.checks.before', value: 'off' }),
      expect.objectContaining({ path: 'watch:app:review.ci', value: 'off', was: 'on' }),
    ])
  })

  it('refuses what no words reach, naming the option, and asks nothing', async () => {
    for (const change of [
      { path: 'machine.name', value: 'other' },
      { path: 'backup.enabled', value: 'true' },
      { path: 'accounts.work.key', value: 'sk-live' },
      { project: 'app', setting: 'test_command', value: 'rm -rf /' },
    ]) {
      await expect(ask([[change], []])).rejects.toThrow(/Option 0 \(“Turn it off”\)/)
    }
    expect(lines).toEqual([])
  })

  it('refuses a value the row does not take, a setting Tade has not, and a list that does not line up', async () => {
    await expect(ask([[{ path: 'agents.workspace', value: 'sometimes' }], []])).rejects.toThrow(
      /Option 0/,
    )
    await expect(ask([[{ path: 'no.such.setting', value: 'x' }], []])).rejects.toThrow(
      /no setting called no.such.setting/,
    )
    await expect(ask([[{ path: 'mcp.servers.linear.enabled', value: 'false' }]])).rejects.toThrow(
      /a list for each option/,
    )
    expect(lines).toEqual([])
  })

  it('never goes on an agent’s question passed on', async () => {
    lines.push({
      seq: 1,
      ts: new Date(NOW).toISOString(),
      type: 'question_asked',
      urgency: 'blocking',
      task: 'app/plan',
      lane: null,
      run: null,
      detail: { id: 'q1', question: 'Off?', options: ['Off'], to: 'orchestrator', by: 'agent' },
    })
    await expect(
      methods['inbox/ask']!({
        question: 'yours',
        pass: 'q1',
        sets: [[{ path: 'mcp.servers.linear.enabled', value: 'false' }]],
      }),
    ).rejects.toThrow(/sets goes on a question of your own/)
  })

  it('reaches inbox/ask from tade_ask with every option’s changes, as given', async () => {
    const asked: Record<string, unknown>[] = []
    const tool = inboxTools(async (method, params) => {
      expect(method).toBe('inbox/ask')
      asked.push(params)
      return 'Asked'
    }).find((one) => one.name === 'tade_ask')
    const ctx = {} as Parameters<NonNullable<typeof tool>['run']>[2]
    const sets = [[{ path: 'mcp.servers.linear.enabled', value: 'false' }], []]
    await tool?.run({ question: 'Off?', options: ['Off', 'Leave it'], sets }, 'c1', ctx)
    await tool?.run({ question: 'Which?', options: ['A', 'B'] }, 'c2', ctx)
    expect(asked).toEqual([
      { question: 'Off?', options: ['Off', 'Leave it'], sets },
      { question: 'Which?', options: ['A', 'B'] },
    ])
  })
})
