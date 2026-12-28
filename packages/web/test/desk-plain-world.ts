import type { AccountsAnswer } from '../src/accounts.ts'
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

const turnOn = (name: string) => {
  const off = name === 'shelf'
  return {
    ...plainNone('extensions', null),
    at: `on/server/${name}`,
    tabs: [tab('', 'Extensions', false), tab('servers', 'Tool servers', true)],
    parts: [
      partOf('whole', off ? 'Shelf' : 'Linear', {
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
    tabs: [tab('agents', 'Agents', at !== 'voice'), tab('voice', 'Voice', at === 'voice')],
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
            facts: [fact('When nothing is set', 'the harness decides')],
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
    tabs: ['today', 'week', 'month'].map((one) => tab(one, one, one === (at || 'today'))),
    by: ['project', 'model'].map((one) => tab(`today/${one}`, `by ${one}`, one === 'project')),
    said: 'Money marked ~ is a guess made from tokens.',
    parts: [
      partOf('plans', 'Plan limits', {
        rows: [
          rowOf('durable', 'Pi Durable', {
            facts: [fact('5 hours', '42% used'), fact('Week', '91% used', 'bad')],
          }),
        ],
      }),
      partOf('rows', 'What was used', {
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
                    sure: 'Forget it? Press again',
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
  extensions: ({ at }) => ({
    ...plainNone('extensions', null),
    parts: [
      partOf('ours', 'Extensions', {
        rows: [
          rowOf('sentry', 'sentry', {
            said: 'On',
            tone: 'good',
            facts: [fact('Offers', 'sentry_issue, sentry_trace, sentry_events')],
            presses: [
              pressOf('tool', 'Turn it off', 'e-on', {
                typed: { kind: 'extension', name: 'sentry', on: false },
                sure: 'Turn it off? Press again',
              }),
            ],
          }),
          rowOf('linear', 'linear', {
            said: 'Off',
            presses: [
              pressOf('enable', 'Turn it on', '', {
                to: { page: 'extensions', at: 'on/server/linear' },
              }),
            ],
          }),
          rowOf('broken', 'weather', {
            said: 'Broken',
            tone: 'bad',
            long: 'It threw as it loaded.',
          }),
        ],
      }),
      partOf('servers', 'Tool servers', { said: 'None.' }),
    ],
    ...(at.startsWith('on/') ? turnOn(at.split('/').at(-1) ?? '') : {}),
  }),
  templates: ({ at }) => ({
    ...plainNone('templates', null),
    at,
    parts: [
      partOf('all', 'Templates', {
        rows: [
          rowOf('fix', 'fix-a-bug', { said: 'Version 2', to: { page: 'templates', at: 'fix' } }),
        ],
        presses: [
          pressOf('publish', 'Publish', '', {
            to: { page: 'templates', at: 'publish/fix-a-bug' },
          }),
        ],
      }),
    ],
    ...(at !== 'publish/fix-a-bug'
      ? {}
      : {
          parts: [
            partOf('whole', 'fix-a-bug', {
              blocks: [
                { name: 'Template', words: 'fix-a-bug', code: false },
                { name: 'Version', words: '3. A published version never changes.', code: false },
                { name: 'All of it, as it will be kept', words: SNAPSHOT, code: true },
              ],
              presses: [
                pressOf('publish', 'Publish it', 'w2', {
                  typed: { name: 'fix-a-bug' },
                  sure: 'Press again',
                }),
              ],
            }),
          ],
        }),
  }),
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
  schedules: () => ({
    ...plainNone('schedules', null),
    parts: [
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
                sure: 'Run it now? Press again',
              }),
              pressOf('timer', 'Rename', 't1', {
                about: 'harbor-web',
                typed: { clock: 's1', change: 'rename' },
                asks: [askOf('name', 'Its name', { value: 'Every morning' })],
              }),
              pressOf('timer', 'Remove', 't1', {
                about: 'harbor-web',
                typed: { clock: 's1', change: 'remove', name: '' },
                sure: 'Remove it? Press again',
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
    said: 'It is on main.',
    parts: [
      partOf('presses', '', {
        presses: [
          pressOf('branch', 'Pull', 'b1', {
            about: 'harbor-web',
            typed: { change: 'pull', branch: '' },
            sure: '3 agents work in this folder and move too. Press again',
          }),
          pressOf('branch', 'New branch', 'b1', {
            about: 'harbor-web',
            typed: { change: 'new' },
            asks: [askOf('branch', 'Its name (3 agents in this folder move too)')],
          }),
        ],
      }),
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
            ],
          }),
          rowOf('a:harbor-web/tide-tables', 'tide-tables', {
            said: 'tade/tide-tables',
            presses: [
              pressOf('branch', 'Rename its branch', 'b3', {
                about: 'harbor-web',
                typed: { change: 'rename', task: 'harbor-web/tide-tables' },
                off: 'It is pushed.',
              }),
            ],
          }),
        ],
      }),
      partOf('branches', 'Branches', {
        rows: [
          rowOf('b:main', 'main', { said: 'Here now', tone: 'good' }),
          rowOf(
            'b:long',
            'tade/a-branch-whose-name-is-longer-than-a-phone-is-wide-without-a-space',
            {
              said: '3 days ago',
              tone: 'quiet',
              presses: [
                pressOf('branch', 'Switch to it', 'b1', {
                  about: 'harbor-web',
                  typed: { change: 'switch', branch: 'tade/a-branch' },
                  sure: '3 agents work in this folder and move too. Press again',
                }),
              ],
            },
          ),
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
                sure: 'Close it? Press again',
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
  evaluations: () => plainNone('evaluations', 'early'),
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
  skills: () => ({
    ...plainNone('skills', null),
    parts: [
      partOf('skills', '', {
        rows: [
          rowOf('run-the-related-tests', 'run-the-related-tests', {
            said: 'Proposed',
            tone: 'warn',
            long: `# Run the related tests\n\n${'Run only the tests a change touches, by the import graph, and say which ones ran. '.repeat(6)}`,
            presses: [
              pressOf('skill', 'Let it count', 'k1', {
                typed: { name: 'run-the-related-tests', change: 'activate' },
                sure: 'It is in the prompt from the next start. Press again',
              }),
              pressOf('skill', 'Turn it down', 'k1', {
                typed: { name: 'run-the-related-tests', change: 'reject' },
              }),
            ],
          }),
        ],
      }),
    ],
  }),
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

export const ACCOUNTS: AccountsAnswer = {
  said: null,
  own: true,
  trouble: false,
  keys: 'An agent runs as you and can read every key Tade keeps.',
  accounts: [
    {
      harness: 'durable',
      title: 'Pi Durable',
      name: null,
      ownName: null,
      kind: 'subscription',
      folder: null,
      canAdd: true,
      why: null,
      signedIn: true,
      who: 'sam@example.com',
      plan: 'Max',
      problem: null,
      windows: [{ label: '5h', minutes: 300, used: 42 }],
      agents: 3,
      forNewAgents: true,
      projects: [],
      canSignIn: true,
      install: null,
    },
    {
      harness: 'durable',
      title: 'Pi Durable',
      name: 'work',
      ownName: null,
      kind: 'api-key',
      folder: null,
      canAdd: true,
      why: null,
      signedIn: false,
      who: null,
      plan: null,
      problem: null,
      windows: [],
      agents: 0,
      forNewAgents: false,
      projects: ['parcel-api'],
      canSignIn: false,
      install: null,
    },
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
