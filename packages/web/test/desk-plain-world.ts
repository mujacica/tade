import type { AccountAway, AccountsAnswer } from '../src/accounts.ts'
import type { AwayAnswer } from '../src/away-there.ts'
import {
  askOf,
  type PlainName,
  type PlainPage,
  type PlainPress,
  type PlainRow,
  type PlainWanted,
  partOf,
  plainNone,
  plainPaged,
  pressOf,
  rowOf,
  type UsageBoard,
} from '../src/plain.ts'

// The plain screens as a machine would send them, with each thing one can hold:
// a tab, a fact, a long text, a press that asks once more, one that cannot be
// pressed now and why, a key that is only said to be set, and more than a page.

const NOTE =
  'Never run the full test suite. One agent at the end does the full check and fixes what that turns up. '
const tab = (at: string, words: string, on: boolean) => ({ at, words, on })
const fact = (name: string, words: string, tone: '' | 'bad' | 'good' | 'warn' = '') => ({
  name,
  words,
  tone,
})

const ranked = (name: string, bar: number, figure: string, percent: string, cost: string) => ({
  key: name,
  name,
  model: 'claude-opus-5',
  bar,
  figure,
  percent,
  cost,
  tone: cost.startsWith('≈') ? ('quiet' as const) : ('' as const),
})

/** Usage and money's board as `usageBoard` says one, after the reference the person drew. */
export const USAGE: UsageBoard = {
  nothing: '',
  tiles: [
    { key: 'tokens', figure: '66.10B', word: 'Tokens', more: '97% from cache' },
    { key: 'time', figure: '870h 12m', word: 'Agents working', more: '1,204h open · 412 runs' },
    { key: 'said', figure: '2,264', word: 'Your messages', more: 'Said to Tade' },
    { key: 'agents', figure: '1,276', word: 'Agents', more: '8,993 turns' },
    { key: 'commits', figure: '3,011', word: 'Commits', more: '+1.12M −302k' },
  ],
  plans: [
    { key: 'p', name: '@personal', said: '7d 71% · resets in 3d 23h', tone: 'warn', why: '' },
    { key: 'w', name: '@work', said: '?', tone: 'quiet', why: 'It has not said yet.' },
  ],
  swap: 'Moves to another account at 90%',
  chart: {
    title: 'Tokens per day',
    said: 'Dec 21 – Dec 27',
    axis: ['25.00B', '12.50B', '0'],
    bars: [
      ['Mon 21', '3.45B', 0.138],
      ['Tue 22', '3.47B', 0.139],
      ['Wed 23', '3.00B', 0.12],
      ['Thu 24', '10.49B', 0.42],
      ['Fri 25', '8.30B', 0.332],
      ['Sat 26', '17.11B', 0.684],
      ['Sun 27', '20.28B', 0.811],
    ].map(([label, figure, share]) => ({
      key: String(label),
      label: String(label),
      figure: String(figure),
      share: Number(share),
    })),
  },
  ranked: {
    title: 'Tokens by project',
    led: 'dasengine and meh accounted for 96% of tokens.',
    rows: [
      ranked('dasengine', 1, '42.58B', '64%', '≈$18,120 at list'),
      ranked('meh', 0.49, '20.80B', '31%', '≈$8,840 at list'),
      ranked('sentry-12-26', 0.037, '1.56B', '2.4%', '$612'),
      ranked('mild', 0.0095, '403.22M', '0.6%', '$171'),
      ranked('junior', 0.0094, '401.17M', '0.6%', '$168'),
      ranked('telescope-simulator', 0.0067, '287.10M', '0.4%', '≈$120 at list'),
      ranked('harbor-web', 0.0009, '40.10M', '<0.1%', '$17.20'),
      ranked('parcel-api', 0.0005, '20.65M', '<0.1%', '$8.90'),
    ],
    shown: 6,
    other: {
      key: 'other',
      name: '2 more',
      model: '',
      bar: 0.0014,
      figure: '60.75M',
      percent: '<0.1%',
      cost: '',
      tone: 'quiet',
    },
  },
  split: [
    { name: 'Read from cache', figure: '63.85B', share: 0.966 },
    { name: 'Written to cache', figure: '1.62B', share: 0.0245 },
    { name: 'Output', figure: '395.49M', share: 0.006 },
    { name: 'New input', figure: '231.70M', share: 0.0035 },
  ],
  agents: [
    { name: 'Turns', figure: '8,993' },
    { name: 'Longest turn', figure: '10h 7m' },
    { name: 'Failed turns', figure: '234 · 2.6%' },
    { name: 'Stopped turns', figure: '41' },
    { name: 'Context compactions', figure: '1,043' },
    { name: 'Questions for you', figure: '370' },
  ],
  cost: {
    name: 'At list price',
    figure: '≈$28,153',
    said: 'Known rates only, and not billed: plans pay a flat fee. 305.00M tokens with no price.',
    lines: [
      { name: 'Billed', figure: '$977', tone: '' },
      { name: 'Priced by Tade', figure: '≈$4.20', tone: 'quiet' },
    ],
  },
}

/** Usage with 125 equal rows: the folded 119 are 119 times any one shown row. */
export const USAGE_REST: UsageBoard = {
  ...USAGE,
  ranked: {
    title: 'Tokens by project',
    led: '',
    rows: Array.from({ length: 125 }, (_, at) =>
      ranked(`project-${at + 1}`, 1, '528.80M', '0.8%', '—'),
    ),
    shown: 6,
    other: {
      key: 'other',
      name: '119 more',
      model: '',
      bar: 1,
      figure: '62.93B',
      percent: '95%',
      cost: '',
      tone: 'quiet',
    },
  },
}

/** Proposed work to decide, with its four decisions, as `proposalRow` draws one. */
function proposed(task: string, title: string, over: Partial<PlainRow>) {
  const because = askOf('because', 'Why, in a sentence', { kind: 'text' })
  const about = task.slice(0, task.indexOf('/'))
  const press = (decision: string, words: string, more: Partial<PlainPress> = {}) =>
    pressOf('proposal', words, 'p1', {
      about,
      typed: { task, decision, on: '', message: '' },
      asks: [because],
      ...more,
    })
  return rowOf(task, title, {
    tone: 'warn',
    ...over,
    facts: [fact('Task', task), ...(over.facts ?? [])],
    presses: [
      press('start', 'Start it'),
      press('after', 'Wait on…', {
        typed: { task, decision: 'after', message: '' },
        asks: [askOf('on', 'The task it waits on', { value: `${about}/checkout-form` }), because],
      }),
      press('steer', 'Hand to an agent…', {
        typed: { task, decision: 'steer' },
        asks: [
          askOf('on', 'The task whose agent takes it', { value: `${about}/checkout-form` }),
          askOf('message', 'What it is told', { kind: 'text' }),
          because,
        ],
      }),
      press('leave', 'Leave it'),
    ],
  })
}

/** All of a tool server before it is turned on, and one not all of which can be shown. */
const LINEAR = [
  ['Name', 'Linear (linear)'],
  ['Where it came from', 'The list that comes with Tade, with args from your config file'],
  ['What it is for', 'Read and write the issues in your Linear workspace.'],
  [
    'What it runs',
    'npx\n"-y"\n"linear-mcp-server-with-a-name-longer-than-a-phone-is-wide@2.4.1"\n"--stdio"',
  ],
  ['How it is reached', 'Tade starts its program (stdio)'],
  ['How many run', 'One, for everything'],
  ['What its program is given', 'LINEAR_REGION: eu'],
  [
    'Who it runs as',
    'It runs as you, with everything you can read and reach, and nothing holds it in.',
  ],
  ['Downloads', 'It downloads its program every time it starts.'],
  ['Which key it uses', 'env LINEAR_API'],
  ['Only these tools', 'All it has'],
  [
    'Tools it brings, as it answered on 2026-12-01',
    'mcp_linear_search\nSearch the issues by their words.\n\nmcp_linear_create\nCreate an issue.\n',
  ],
  ['When', 'It connects the next time Tade starts.'],
].map(([name = '', words = '']) => ({
  name,
  words,
  code: ['What it runs', 'What its program is given'].includes(name),
}))

const SHELF = LINEAR.filter((one) => !one.name.startsWith('Tools')).map((one) => ({
  ...one,
  words: one.words
    .replaceAll('Linear', 'Shelf')
    .replaceAll('linear', 'shelf')
    .replaceAll('LINEAR', 'SHELF'),
}))

/** One's own page: its switch, a setting, its watches, and its tools behind their title. */
const oneOf = (at: string): PlainPage => {
  const [, kind = '', name = ''] = at.split('/')
  const on = name !== 'linear'
  const title = `${name.slice(0, 1).toUpperCase()}${name.slice(1)}`
  return {
    ...plainNone('extensions', null),
    at,
    name: title,
    up: { at: '', words: 'Extensions' },
    parts: [
      partOf('card', '', {
        said: 'Reads the errors your projects send, and hands fixes to agents.',
        rows: [
          rowOf('switch', on ? 'On' : 'Off', {
            switch: on,
            presses: [
              on
                ? pressOf('tool', 'Turn it off', 'e-on', { typed: { kind, name, on: false } })
                : pressOf('enable', 'Turn it on', '', {
                    to: { page: 'extensions', at: `on/${kind}/${name}` },
                  }),
            ],
          }),
        ],
      }),
      ...(on
        ? [
            partOf('settings', 'Settings', {
              rows: [
                rowOf('extensions.sentry.token', 'Auth token', {
                  said: 'Set',
                  long: 'Any agent you run can read it.',
                  presses: [
                    pressOf('set', 'Set another one', 's2', {
                      typed: { setting: 'extensions.sentry.token' },
                      asks: [askOf('value', 'Auth token', { kind: 'secret' })],
                    }),
                  ],
                }),
              ],
            }),
            partOf('watches', 'Watches', {
              rows: [
                rowOf('watch:new', 'New errors', {
                  said: 'On in harbor-web',
                  tone: 'good',
                  long: 'Proposes a fix for each new error.',
                }),
              ],
            }),
          ]
        : []),
      partOf('tools', 'Tools · 1', {
        folded: true,
        rows: [rowOf('tool:sentry_issue', 'sentry_issue', { long: 'Reads one error.' })],
      }),
    ],
  }
}

const turnOn = (name: string) => {
  const off = name === 'shelf'
  return {
    ...plainNone('extensions', null),
    at: `on/server/${name}`,
    name: `Turn on ${off ? 'Shelf' : 'Linear'}`,
    up: { at: `one/server/${name}`, words: off ? 'Shelf' : 'Linear' },
    parts: [
      partOf('whole', '', {
        said: off
          ? 'Which tools it brings is not known until it has run. Do it at the machine.'
          : '',
        blocks: off ? SHELF : LINEAR,
        presses: [
          pressOf('enable', 'Turn it on', off ? '' : 'w1', {
            typed: { kind: 'server', name },
            off: off ? 'Do it at the machine.' : '',
            sure: 'Press again',
          }),
        ],
      }),
    ],
  }
}

const SNAPSHOT = `template: fix-a-bug
version: 3
title: Fix a bug
inputs:
  project: { kind: project }
  ticket: { kind: slug }
agents:
  - name: fix
    prompt: |
      Find out why it happens, write a test that fails because of it, and fix it.
      Say what you changed in one sentence that somebody who was not there can read.
    touches:
      - src/**
    done: committed
`

export const PLAIN: Record<PlainName, (wanted: PlainWanted) => PlainPage> = {
  start: () => ({
    ...plainNone('start', null),
    parts: [
      partOf('projects', 'In which project', {
        rows: ['harbor-web', 'parcel-api'].map((name) =>
          rowOf(name, name, {
            presses: [
              pressOf('agent', 'New agent', `${name}-1`, {
                about: name,
                asks: [askOf('words', 'What it is to do', { kind: 'text', empty: true })],
              }),
            ],
          }),
        ),
      }),
    ],
  }),
  settings: ({ at, find }) => ({
    ...plainNone('settings', null),
    at: at === '' ? 'agents' : at,
    tabs: [
      {
        ...tab('agents', 'Agents', at === 'agents' || at.startsWith('row/')),
        said: 'Never push · run without asking · checks before push',
        n: 4,
      },
      { ...tab('talking-to-tade', 'Talking to Tade', false), said: 'claude-opus-5-5', n: 2 },
      {
        ...tab('away-and-notifications', 'Away & notifications', false),
        said: 'On at tade.example.com',
      },
      {
        ...tab('projects', 'Projects', false),
        said: '2 projects, all as this machine',
        menu: true,
      },
      { ...tab('this-machine', 'This machine', false), said: 'Called harbour · stays awake' },
      { ...tab('voice', 'Voice', at === 'voice'), said: 'Off' },
      {
        ...tab('tade-itself', 'Tade itself', false),
        said: 'Reports its own trouble · 2 keys kept',
        link: true,
      },
    ],
    screens: [
      { ...tab('extensions', 'Extensions', false), said: '4 on · 1 tool server' },
      { ...tab('updates', 'Updates', false), said: '1 update' },
    ],
    chips: [
      { at: 'changed', words: 'Changed', on: at === 'changed', n: 3 },
      { at: 'safety', words: 'Safety', on: at === 'safety', n: 7 },
    ],
    ...(at.startsWith('row/') ? { up: { at: 'agents', words: 'Agents' } } : {}),
    parts: [
      partOf('agents', find === '' ? 'Agents' : `Found for ${find}`, {
        rows: [
          rowOf('orchestrator.thinking', 'How hard the orchestrator thinks', {
            said: 'medium',
            facts: [fact('When nothing is set', 'high')],
            long: 'How hard it thinks before it answers. It moves from its next reply.',
            presses: [
              pressOf('set', 'Change', 's1', {
                typed: { setting: 'orchestrator.thinking' },
                asks: [
                  askOf('value', 'How hard the orchestrator thinks', {
                    kind: 'pick',
                    value: 'medium',
                    options: [
                      { value: 'low', words: 'low', note: 'Answers sooner' },
                      { value: 'medium', words: 'medium', note: 'Pi Durable’s own' },
                      { value: 'high', words: 'high', note: 'Thinks longer' },
                    ],
                  }),
                ],
              }),
            ],
          }),
          rowOf('sentry.token', 'The token Tade reads Sentry with', {
            said: 'Set, in the config file',
            presses: [
              pressOf('set', 'Set it', 's2', {
                typed: { setting: 'sentry.token' },
                asks: [askOf('value', 'The token', { kind: 'secret' })],
              }),
            ],
          }),
          rowOf('surfaces.web.bind', 'Where this page is reached', {
            said: 'lan',
            presses: [
              pressOf('set', 'Change', 's3', {
                off: 'It decides what this page may do, so it is changed at the machine.',
              }),
            ],
          }),
        ],
      }),
    ],
  }),
  usage: ({ at }) => ({
    ...plainNone('usage', null),
    at,
    tabs: [
      ['today', 'Today'],
      ['week', '7 days'],
      ['month', '30 days'],
      ['all', 'All time'],
    ].map(([id = '', words = '']) =>
      tab(`${id}/project`, words, id === (at.split('/')[0] || 'week')),
    ),
    by: ['Agent', 'Project', 'Model', 'Sign-in'].map((one) =>
      tab(`week/${one.toLowerCase()}`, one, one === 'Project'),
    ),
    said: '',
    usage: USAGE,
    parts: [
      partOf('plans', 'Plan limits', {
        folded: true,
        rows: [
          rowOf('durable', 'Pi Durable', {
            facts: [fact('5 hours', '42% used'), fact('Week', '91% used', 'bad')],
          }),
        ],
      }),
      partOf('rows', 'What was used', {
        folded: true,
        rows: [
          rowOf('parcel-api', 'parcel-api', {
            said: '~$4.20',
            facts: [fact('Tokens', '1.2M'), fact('Working', '2h 10m'), fact('On a plan', '$11.00')],
          }),
          rowOf('harbor-web', 'harbor-web', { said: 'not known', facts: [fact('Tokens', '—')] }),
        ],
      }),
    ],
  }),
  notes: ({ from }) => ({
    ...plainNone('notes', null),
    parts: [
      ...plainPaged(
        [
          partOf('notes', 'Notes', {
            presses: [
              pressOf('note', 'Add a note', 'new', {
                typed: { change: 'add', note: '' },
                asks: [
                  askOf('words', 'The note', { kind: 'text' }),
                  askOf('scope', 'For', {
                    kind: 'pick',
                    value: 'all',
                    options: [
                      { value: 'all', words: 'Every project', note: '' },
                      { value: 'parcel-api', words: 'parcel-api', note: '' },
                    ],
                  }),
                ],
              }),
            ],
            rows: Array.from({ length: 230 }, (_, n) =>
              rowOf(`note-${n}`, `Note ${n + 1}`, {
                said: 'every project',
                long: n === 0 ? NOTE.repeat(8) : NOTE,
                presses: [
                  pressOf('note', 'Forget it', `n${n}`, {
                    typed: { change: 'forget', note: `note-${n}`, words: '', scope: '' },
                  }),
                ],
              }),
            ),
          }),
        ],
        from,
      ).parts,
    ],
    next: from === 0 ? '200' : null,
  }),
  extensions: ({ at }) => {
    if (at.startsWith('on/')) return turnOn(at.split('/').at(-1) ?? '')
    if (at.startsWith('one/')) return oneOf(at)
    const row = (kind: string, name: string, title: string, over: Partial<PlainRow>) =>
      rowOf(`${kind}:${name}`, title, {
        ...over,
        to: { page: 'extensions', at: `one/${kind}/${name}` },
      })
    return {
      ...plainNone('extensions', null),
      parts: [
        partOf('needs', 'Needs you', {
          list: true,
          rows: [
            row('extension', 'jev', 'Jev', {
              said: 'Needs a TypeSafe API key',
              tone: 'warn',
              icon: 'thought',
              state: 'On',
            }),
            row('extension', 'weather', 'Weather', {
              said: 'It could not start',
              tone: 'bad',
              icon: 'extensions',
              state: 'Broken',
            }),
          ],
        }),
        partOf('extensions', 'Extensions', {
          list: true,
          rows: [
            row('extension', 'sentry', 'Sentry', {
              said: 'Finds errors in production',
              icon: 'alert',
              state: 'On',
            }),
          ],
        }),
        partOf('off', 'Off', {
          list: true,
          rows: [
            row('server', 'linear', 'Linear', {
              said: 'Issues, projects and cycles in Linear',
              icon: 'globe',
              state: 'Off',
            }),
          ],
        }),
      ],
    }
  },
  updates: () => ({
    ...plainNone('updates', null),
    said: 'Asked 2 hours ago.',
    parts: [
      partOf('all', 'What Tade runs', {
        presses: [pressOf('update', 'Ask again', 'u1', { typed: { what: 'check' } })],
        rows: [
          rowOf('tmux', 'tmux', {
            said: '3.5a, newest is 3.6',
            tone: 'warn',
            presses: [
              pressOf('update', 'Update', 'u1', {
                typed: { what: 'tmux' },
                sure: 'Update it? Press again',
              }),
            ],
          }),
        ],
      }),
    ],
  }),
  queued: () => ({
    ...plainNone('queued', null),
    tabs: [
      { at: '', words: 'All', on: true },
      { at: 'harbor-web', words: 'harbor-web', on: false },
    ],
    parts: [
      partOf('queued', '', {
        rows: [
          rowOf('harbor-web/export', 'harbor-web/export', {
            said: 'Parked',
            tone: 'quiet',
            facts: [
              fact('Waits for', 'harbor-web/the-table and your approval of its document'),
              fact('Waits for', 'harbor-web/another-one (it changes the same file)'),
            ],
            long: 'Fix the export button, and test it on a phone.',
            presses: [
              pressOf('retell', 'Change what it is told', 'w1', {
                about: 'harbor-web',
                typed: { task: 'harbor-web/export', change: 'told' },
                asks: [
                  askOf('words', 'What its agent is told', {
                    kind: 'text',
                    value: 'Fix the export button, and test it on a phone.',
                  }),
                ],
              }),
              pressOf('retell', 'Change what it waits for', 'w1', {
                about: 'harbor-web',
                typed: { task: 'harbor-web/export', change: 'waits' },
                asks: [
                  askOf('words', 'Tasks it waits for, one on each line', {
                    kind: 'text',
                    value: 'harbor-web/the-table',
                    empty: true,
                  }),
                ],
              }),
            ],
          }),
        ],
      }),
    ],
  }),
  schedules: (wanted: PlainWanted) => ({
    ...plainNone('schedules', null),
    parts: [
      // A new one in the project shown, as the window's `newSchedulePart` asks for it: what AUTOMATIONS'
      // Every… and Watch… open (`side-sections.js`'s newClock).
      partOf('new', '', {
        presses: [
          pressOf('schedule', 'New automation', 'c0123456789ab', {
            about: wanted.at || 'harbor-web',
            asks: [
              askOf('name', 'What it is called'),
              askOf('does', 'Each time it', {
                kind: 'pick',
                value: 'agent',
                options: [
                  { value: 'agent', words: 'starts an agent', note: 'told what you write below' },
                  { value: 'ask', words: 'asks Tade', note: 'what you write below' },
                  {
                    value: 'watch',
                    words: 'looks with a watch',
                    note: 'its name below, like sentry.new-errors',
                  },
                ],
              }),
              askOf('words', 'What it is told, asked, or which watch', { kind: 'text' }),
              askOf('when', 'When: 30m, day 09:00, week 09:00 mon, or cron …', {
                value: 'day 09:00',
              }),
            ],
          }),
        ],
      }),
      partOf('schedules', '', {
        rows: [
          rowOf('s1', 'Every morning, read what came in', {
            said: 'Schedule',
            tone: 'quiet',
            facts: [
              fact('Project', 'harbor-web'),
              fact('When', 'every day at 08:00'),
              fact('Next', '2026-10-09 08:00'),
              fact('Last', 'not yet'),
            ],
            long: 'Read what came in and say what matters.',
            presses: [
              pressOf('timer', 'Run it now', 't1', {
                about: 'harbor-web',
                typed: { clock: 's1', change: 'run', name: '' },
              }),
              pressOf('timer', 'Rename', 't1', {
                about: 'harbor-web',
                typed: { clock: 's1', change: 'rename' },
                asks: [askOf('name', 'Its name', { value: 'Every morning' })],
              }),
              pressOf('timer', 'Remove', 't1', {
                about: 'harbor-web',
                typed: { clock: 's1', change: 'remove', name: '' },
              }),
            ],
          }),
        ],
      }),
    ],
  }),
  branches: () => ({
    ...plainNone('branches', null),
    at: 'harbor-web',
    tabs: [{ at: 'harbor-web', words: 'harbor-web', on: true }],
    said: '',
    parts: [
      partOf('agents', 'Agents with a folder of their own', {
        rows: [
          rowOf('a:harbor-web/moorings', 'moorings', {
            said: 'tade/moorings',
            presses: [
              pressOf('branch', 'Rename its branch', 'b2', {
                about: 'harbor-web',
                typed: { change: 'rename', task: 'harbor-web/moorings' },
                asks: [askOf('branch', 'Its new name', { value: 'tade/moorings' })],
              }),
              pressOf('push', 'Push it', 'p2', {
                about: 'harbor-web',
                typed: { task: 'harbor-web/moorings', confirm: true },
                sure: 'Push tade/moorings? Press again',
              }),
            ],
          }),
          rowOf('a:harbor-web/tide-tables', 'tide-tables', {
            said: 'tade/tide-tables',
            presses: [
              pressOf('branch', 'Rename its branch', 'b3', {
                about: 'harbor-web',
                typed: { change: 'rename', task: 'harbor-web/tide-tables' },
                asks: [askOf('branch', 'Its new name', { value: 'tade/tide-tables' })],
                off: 'It is pushed.',
              }),
              pressOf('push', 'Push it', 'p3', {
                about: 'harbor-web',
                typed: { task: 'harbor-web/tide-tables', confirm: true },
                sure: 'Push tade/tide-tables? Press again',
              }),
            ],
          }),
        ],
      }),
    ],
  }),
  search: ({ find }) => ({
    ...plainNone('search', null),
    at: 'harbor-web',
    tabs: [{ at: 'harbor-web', words: 'harbor-web', on: true }],
    said: 'Files over 256 KB are not searched.',
    parts: [
      partOf('found', '', {
        rows:
          find === ''
            ? []
            : [
                rowOf('src/export.ts', 'src/export.ts', {
                  file: { project: 'harbor-web', path: 'src/export.ts' },
                  long: `12: export function ${find}() {`,
                }),
              ],
      }),
    ],
  }),
  chats: () => ({
    ...plainNone('chats', null),
    parts: [
      partOf('open', 'Open now', {
        said: 'None is open.',
        presses: [pressOf('chat', 'New chat', 'c1', { typed: { change: 'open', chat: '' } })],
      }),
    ],
  }),
  folders: () => ({
    ...plainNone('folders', null),
    parts: [
      partOf('open', 'Open now', {
        rows: [
          rowOf('open:harbor-web', 'harbor-web', {
            presses: [
              pressOf('close', 'Close', 'p1', {
                about: 'harbor-web',
                typed: { confirm: true },
              }),
            ],
          }),
        ],
      }),
      partOf('here', '~/code', {
        rows: [
          rowOf(
            'in:long',
            'a-folder-whose-name-is-a-great-deal-longer-than-any-phone-is-wide-and-has-no-spaces',
            { said: 'Git', to: { page: 'folders', at: '~/code/a' } },
          ),
        ],
      }),
    ],
  }),
  // As the window draws them (`web-plain-presses.ts`): every decision, and one each way.
  proposals: () => ({
    ...plainNone('proposals', null),
    tabs: [tab('', 'To decide', true), tab('settled', 'Settled', false)],
    parts: [
      partOf('proposals', '', {
        rows: [
          proposed('harbor-web/flaky-upload-retry', 'Retry the upload that fails one time in ten', {
            said: 'From a schedule',
            facts: [fact('Made by', 'Every morning, read what came in')],
            long: 'https://github.com/acme/harbor-web/issues/412\nhttps://github.com/acme/harbor-web/actions/runs/99887766',
          }),
          proposed(
            'parcel-api/a-proposal-whose-name-is-much-longer-than-any-phone-is-wide',
            'Move the label printer off the old queue',
            { said: 'Proposed', facts: [fact('Left by', 'parcel-api/refill-limiter')] },
          ),
        ],
      }),
    ],
  }),
  finished: () => {
    const tasks = ['harbor-web/card-errors', 'parcel-api/webhook-retries', 'atlas-docs/search-plan']
    return {
      ...plainNone('finished', null),
      parts: [
        partOf('finished', '', {
          presses: [
            pressOf('finished', `Close all ${tasks.length}`, 'f1', {
              typed: { confirm: true },
              sure: `1 left a document nobody has read. Close all ${tasks.length}? Press again`,
            }),
          ],
          rows: tasks.map((task, at) =>
            rowOf(task, task.slice(task.indexOf('/') + 1), {
              said: at === 2 ? 'A document nobody has read' : 'Finished',
              tone: at === 2 ? 'warn' : 'quiet',
              facts: [fact('Project', task.slice(0, task.indexOf('/')))],
            }),
          ),
        }),
      ],
    }
  },
  intake: () => ({
    ...plainNone('intake', null),
    parts: [
      partOf('asked', 'Requests', {
        rows: [
          rowOf('1', 'The export button does nothing', {
            said: 'Waits for you',
            tone: 'warn',
            facts: [fact('From', 'linear'), fact('Project', 'harbor-web')],
            url: 'https://example.com/HAR-12',
          }),
        ],
      }),
    ],
  }),
}

/** One account as the page draws it, with what every one has. */
const account = (over: Partial<AccountAway> & Pick<AccountAway, 'name'>): AccountAway => ({
  harness: 'durable',
  title: 'Accounts',
  ownName: null,
  kind: 'subscription',
  endpoint: null,
  model: null,
  provider: 'Claude',
  everyProject: false,
  company: null,
  carries: 'every project',
  forTade: false,
  folder: null,
  canAdd: true,
  why: null,
  signedIn: true,
  who: null,
  plan: null,
  problem: null,
  windows: [],
  agents: 0,
  forNewAgents: false,
  projects: [],
  canSignIn: true,
  install: null,
  ...over,
})

export const ACCOUNTS: AccountsAnswer = {
  said: null,
  own: false,
  ownName: null,
  trouble: false,
  keys: 'An agent runs as you and can read every key Tade keeps.',
  tade: {
    account: 'work',
    offers: [
      { account: 'work', words: 'work', off: '' },
      { account: 'side', words: 'side', off: 'not allowed to see every project' },
      { account: 'deepseek', words: 'deepseek', off: 'can’t yet: a key account' },
    ],
    next: ['side'],
  },
  machine: [{ provider: 'OpenRouter', where: 'OPENROUTER_API_KEY' }],
  providers: [
    { id: 'anthropic', title: 'Claude', pays: ['subscription', 'api-key'] },
    { id: 'deepseek', title: 'DeepSeek', pays: ['api-key'] },
    { id: 'openrouter', title: 'OpenRouter', pays: ['api-key'] },
    { id: 'endpoint', title: 'Custom endpoint', pays: ['endpoint'] },
  ],
  accounts: [
    account({
      name: 'work',
      who: 'sam@example.com',
      plan: 'Max',
      everyProject: true,
      forTade: true,
      folder: '~/.claude-work',
      carries: 'harbor-web and parcel-api',
      models: '9 models, read 2h ago',
      windows: [
        { label: '5h', minutes: 300, used: 42 },
        { label: '7d', minutes: 10080, used: 71 },
      ],
      agents: 3,
      forNewAgents: true,
    }),
    account({
      name: 'side',
      who: 'sam.home@example.com',
      plan: 'Pro',
      carries: 'atlas-docs (it links nothing)',
      models: 'models never read',
      windows: [{ label: '5h', minutes: 300, used: 8 }],
    }),
    account({
      name: 'gpu-box',
      kind: 'endpoint',
      endpoint: 'https://llm.example.com/v1',
      model: 'qwen3',
      provider: 'Custom endpoint',
      carries: 'parcel-api',
      canSignIn: false,
      models: '2 models, read 5m ago',
    }),
    account({
      name: 'deepseek',
      kind: 'api-key',
      provider: 'DeepSeek',
      carries: 'no project work yet',
      signedIn: false,
      canSignIn: false,
      projects: ['parcel-api'],
    }),
  ],
}

export const AWAY = (at: number): AwayAnswer => ({
  at: new Date(at).toISOString(),
  listening: true,
  bind: 'lan',
  bound: ['192.0.2.4:7777'],
  reachable: ['https://tade.example.com'],
  local: { url: 'http://localhost:7777', loopback: 'http://127.0.0.1:7777' },
  remote: {
    url: 'https://tade.example.com',
    said: 'Public name · pairing and a passkey are required',
  },
  public: null,
  devices: [
    {
      id: 'phone1',
      label: 'iPhone',
      from: 'the public name',
      pairedAt: at - 86_400_000,
      live: true,
    },
    { id: 'old', label: 'Old laptop', from: 'this network', pairedAt: at - 9e9, live: false },
  ],
  codes: [],
  code: null,
  asking: null,
  linking: null,
  streams: 1,
  problem: null,
  cannot: null,
})
