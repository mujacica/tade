import type { AccountsAnswer } from '../src/accounts.ts'
import type { AwayAnswer } from '../src/away-there.ts'
import {
  askOf,
  type PlainName,
  type PlainPage,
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
            sure: 'Press again, then use your passkey',
            proof: 'always',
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
    parts: [
      partOf('agents', find === '' ? 'Agents' : `Found for ${find}`, {
        rows: [
          rowOf('workers.harness', 'Which harness new agents use', {
            said: 'claude-code',
            facts: [fact('When nothing is set', 'pi')],
            long: 'What an agent runs in. An agent that is running keeps the one it has.',
            presses: [
              pressOf('set', 'Change', 's1', {
                typed: { setting: 'workers.harness' },
                asks: [
                  askOf('value', 'Which harness new agents use', {
                    kind: 'pick',
                    value: 'claude-code',
                    options: [
                      { value: 'pi', words: 'pi', note: 'Its own models' },
                      { value: 'claude-code', words: 'Claude Code', note: 'On your plan' },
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
          rowOf('claude', 'Claude Code', {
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
                proof: 'public',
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
                  sure: 'Press again, then use your passkey',
                  proof: 'always',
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
              pressOf('move', 'Move it…', '', { to: { page: 'move', at: '' } }),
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
  move: ({ at }) => movePages(at),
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
  machine: null,
  machines: [
    { id: null, label: 'This machine' },
    { id: 'cellar', label: 'cellar' },
  ],
  said: null,
  trouble: false,
  keys: 'An agent runs as you and can read every key Tade keeps.',
  accounts: [
    {
      harness: 'claude-code',
      title: 'Claude Code',
      name: null,
      ownName: null,
      kind: 'subscription',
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
      harness: 'claude-code',
      title: 'Claude Code',
      name: 'work',
      ownName: null,
      kind: 'api-key',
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
  streams: 1,
  problem: null,
  cannot: null,
})

/** Work that may be moved, and all of one move: as queued work, handed over, and kept here. */
function movePages(at: string): PlainPage {
  const page = { ...plainNone('move', null), at }
  if (at === 'to/studio/harbor-web/kept') {
    const said = 'It is parked. Parked work stays here until somebody picks it up.'
    return {
      ...page,
      parts: [
        partOf('whole', 'harbor-web/kept to studio', {
          said,
        }),
      ],
    }
  }
  if (at === 'to/studio/harbor-web/export' || at === 'to/studio/harbor-web/the-table') {
    const runs = at.endsWith('the-table')
    const task = at.slice('to/studio/'.length)
    const words: [string, string][] = [
      ['Task', task],
      ['What you said', 'The export button does nothing on a phone. Fix it, and say why.'],
      ...(runs
        ? ([
            [
              'What its agent here is told now',
              'This task is being handed to the machine called studio, where the work carries on from your branch. Commit everything you have now, then push it with `git push origin HEAD:refs/heads/tade/the-table` and say when it is pushed.',
            ],
          ] as [string, string][])
        : []),
      [
        'What its agent on studio is told',
        'Fix the export button, and test it on a phone.\nSay what you changed in one sentence that somebody who was not there can read.',
      ],
      ['Its context file', '## What we know\n\nIt works on a desk. It stopped on 1 December.'],
      ['What else goes with it', 'Finished when: committed\nWill change: src/export/**'],
      ['Attached files', 'phone.png, 48211 bytes (9f86d081884c7d65)'],
      ['Goes to', `studio, as ${task}`],
      [
        'Will it start there',
        runs
          ? 'Yes. Once its work is there. The queue on studio starts it by its own rule, with that machine’s own agent and account.'
          : 'No. The queue on studio is paused, so it waits there.',
      ],
      [
        'What happens here',
        'It is set aside here first. Once studio has it, it is removed from this queue.',
      ],
    ]
    return {
      ...page,
      parts: [
        partOf('whole', `${task} to studio`, {
          blocks: words.map(([name, said]) => ({ name, words: said, code: false })),
          presses: [
            pressOf('move', runs ? 'Hand over to studio' : 'Move to studio', 'w-move', {
              about: 'harbor-web',
              typed: { task, to: 'studio' },
              sure: 'Press again, then use your passkey',
              proof: 'always',
            }),
          ],
        }),
      ],
    }
  }
  const row = (task: string, said: string, off = '') =>
    rowOf(task, task, {
      said,
      tone: 'quiet',
      presses: [
        pressOf('move', 'Move to studio', '', {
          to: { page: 'move', at: `to/studio/${task}` },
        }),
        pressOf('move', 'Move to a-much-longer-machine-name', '', { off }),
      ],
    })
  return {
    ...page,
    parts: [
      partOf('running', 'Agents running here', {
        rows: [
          row('harbor-web/the-table', 'Running', 'a-much-longer-machine-name is not linked now'),
        ],
      }),
      partOf('queued', 'Queued here', {
        rows: [
          row('harbor-web/export', 'Queued', 'a-much-longer-machine-name is not linked now'),
          row('harbor-web/kept', 'Parked', 'a-much-longer-machine-name is not linked now'),
        ],
      }),
    ],
  }
}
