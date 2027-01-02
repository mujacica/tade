import type { Todo, TodoWork } from '@tade/core'
import { initialState, withProjects } from '../../../src/model.ts'
import {
  branchMenuItems,
  changeMenuItems,
  fileMenuItems,
  menuItems,
  menuPanel,
  thinkingMenuItems,
} from '../../../src/panels/menu/state.ts'
import { modelPanel } from '../../../src/panels/models/state.ts'
import { type OpenRowView, openProjectPanel } from '../../../src/panels/project/state.ts'
import {
  closeDonePanel,
  confirmRemovePanel,
  noteHeadlinePanel,
  promptPanel,
} from '../../../src/panels/small/state.ts'
import { type TodosView, todosPanel } from '../../../src/panels/todos/state.ts'
import { waitsPanel } from '../../../src/panels/waits/state.ts'
import { base, finished, frame, NOW, type Scenario, unfinished, utcDate } from './fixtures.ts'

// The panels: menus, and the pages that float over the window.
//
// A menu is opened on one thing — an agent, a file, a change, a branch — and
// a panel is a page you are taken to and come back from. They are together
// because they are the same act: something you asked for, over everything else.

/** A row of the Open project list, as the window would have found it. */
const folder = (
  kind: 'here' | 'folder' | 'new',
  path: string,
  name: string,
  git: boolean,
): OpenRowView => ({
  row: { kind, name, path, git },
  branch: git ? 'main' : null,
  tasks: 0,
  when: null,
})

/** The projects Tade already knows, which head the list. */
const recents = (): OpenRowView[] => [
  {
    row: { kind: 'recent', name: 'checkout', path: '/Users/me/src/checkout', git: true },
    branch: 'main',
    tasks: 3,
    when: '2h ago',
  },
  {
    row: { kind: 'recent', name: 'tade', path: '/Users/me/tade', git: true },
    branch: 'main',
    tasks: 0,
    when: '4 days ago',
  },
]

/** The folder being looked in and what is in it. */
const here = (): OpenRowView[] => [
  ...recents(),
  folder('here', '/Users/me/src', 'src', false),
  folder('folder', '/Users/me/src/payments', 'payments', true),
  folder('folder', '/Users/me/src/payroll', 'payroll', false),
  folder('folder', '/Users/me/src/search', 'search', true),
]

/** More folders than any list has room for. */
const MANY = [
  'analytics',
  'billing',
  'checkout',
  'dashboard',
  'edge-cache',
  'fulfilment',
  'gateway',
  'identity',
  'invoices',
  'ledger',
  'mailer',
  'notifications',
  'onboarding',
  'payments',
  'payroll',
  'pricing',
  'refunds',
  'reporting',
  'search',
  'shipping',
  'subscriptions',
  'webhooks',
]

/** What the model pickers list: a subscription, a saved key, an environment key and one with none. */
const CHOOSING_MODELS = [
  {
    id: 'claude-code/claude-opus-5-5',
    provider: 'claude-code',
    name: 'Claude Opus 5.5 on a Claude Code plan',
    contextWindow: 1_000_000,
  },
  {
    id: 'claude-code/claude-sonnet-5',
    provider: 'claude-code',
    name: 'Claude Sonnet 5 on a Claude Code plan',
    contextWindow: 200_000,
  },
  {
    id: 'openrouter/anthropic/claude-opus-5',
    provider: 'openrouter',
    name: 'Claude Opus 5',
    price: { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
    contextWindow: 1_000_000,
  },
  {
    id: 'openrouter/moonshotai/kimi-k2.6',
    provider: 'openrouter',
    name: 'Kimi K2.6',
    price: { input: 0.95, output: 4, cacheRead: 0.16, cacheWrite: 0 },
    contextWindow: 262_144,
  },
  {
    id: 'openrouter/nvidia/nemotron-3-super-120b-a12b:free',
    provider: 'openrouter',
    name: 'Nemotron 3 Super (free)',
    price: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 131_072,
  },
  {
    id: 'mistral/devstral-medium-latest',
    provider: 'mistral',
    name: 'Devstral Medium',
    price: { input: 0.4, output: 2, cacheRead: 0.04, cacheWrite: 0 },
    contextWindow: 128_000,
  },
  {
    id: 'ollama/qwen3-coder:30b',
    provider: 'ollama',
    name: 'qwen3-coder:30b',
    price: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  },
  {
    id: 'deepseek/deepseek-v4',
    provider: 'deepseek',
    name: 'DeepSeek V4',
    price: { input: 0.27, output: 1.1, cacheRead: 0.07, cacheWrite: 0 },
    contextWindow: 128_000,
  },
]

/** What pays for each, as the machine subject says it. */
const CHOOSING_PAYERS = {
  'claude-code': { said: 'Claude subscription · personal', usable: true },
  openrouter: { said: 'OpenRouter key from OPENROUTER_API_KEY', usable: true },
  mistral: { said: 'Mistral key (saved)', usable: true },
  ollama: { said: 'Ollama key (saved)', usable: true },
  deepseek: { said: 'DeepSeek — no key', usable: false },
}

/** Everything asked for on this machine, in every part of the list. */
const EVERY_TODO: TodosView = {
  over: null,
  talks: [],
  reading: false,
  leftOut: 0,
  now: NOW,
  items: [
    todo('Refunds go through the ledger', 50, [
      { task: 'checkout/refunds', stage: 'finished', tested: 'passed' },
    ]),
    todo('Move checkout to Stripe v15', 2, [
      { task: 'checkout/stripe-v15', stage: 'finished', tested: 'passed' },
      { task: 'search/stripe-links', stage: 'finished' },
      { task: 'checkout/receipts', stage: 'working' },
    ]),
    todo('Call the print shop about the label size', 1500, []),
    todo('Look at the import costs again', 1600, [], {
      until: NOW + 3 * 24 * 60 * 60_000,
    }),
    todo(
      'Paginate the search results',
      120,
      [
        {
          task: 'search/pagination',
          stage: 'finished',
          tested: 'passed',
          reviewed: { state: 'merged', url: 'https://github.com/acme/search/pull/88' },
        },
      ],
      { confirmed: { at: '2026-09-13T13:00:00.000Z', by: 'you' } },
    ),
  ],
}

/** Two orchestrators to choose between, each with its projects. */
const TODO_TALKS = [
  { id: '@tade', name: 'Tade', projects: ['search'] },
  { id: 'northwind', name: 'Northwind', projects: ['checkout'] },
]

export const PANEL_SCREENS: Scenario[] = [
  {
    name: 'writing-a-notes-headline',
    about:
      'Writing the line a note is read by, for one taken before anybody wrote one: the note’s own words above it, and what is asked for said plainly.',
    state: {
      ...base(),
      folded: ['changes', 'files', 'where'],
      panel: noteHeadlinePanel(
        { at: '2026-09-01T09:00:00.000Z', summary: null, scope: 'checkout', by: 'window' },
        'the staging key rotates on the 1st',
      ),
    },
    frame: frame({ date: utcDate }),
  },
  {
    name: 'choosing-a-model',
    about:
      'Clicking the orchestrator’s model: every model its harness runs, a heading per provider saying what pays for it — a subscription and whose, or which key, never the key — filtered as you type, the current one marked, with how much each holds and what it costs in, out and read back from the cache, against the right edge.',
    state: { ...base(), panel: { ...modelPanel('orchestrator'), index: 1 } },
    frame: frame({
      panel: {
        models: CHOOSING_MODELS,
        // Whose models these are. Every one of them is a model pi runs: a
        // picker is one harness's list, asked of that harness.
        modelsFrom: { harness: 'pi', why: null },
        modelTarget: 'the orchestrator',
        currentModel: 'claude-code/claude-opus-5-5',
        payers: CHOOSING_PAYERS,
      },
    }),
  },
  {
    name: 'choosing-a-model-narrow',
    about:
      'The same list in an 80-column window: the columns that do not fit are given up whole — what is read back from the cache first, then how much a model holds — rather than cut at the edge, and every heading still says what pays.',
    state: { ...base(), panel: { ...modelPanel('orchestrator'), index: 1 } },
    frame: frame({
      width: 80,
      panel: {
        models: CHOOSING_MODELS,
        modelsFrom: { harness: 'pi', why: null },
        modelTarget: 'the orchestrator',
        currentModel: 'claude-code/claude-opus-5-5',
        payers: CHOOSING_PAYERS,
      },
    }),
  },
  {
    name: 'picking-what-queued-work-waits-on',
    about:
      "Wait on… from queued work's menu: what it waits on now ticked first, a wait on a task that was removed said so, then the agents at work and the rest of the queue, each with its project and where it stands; typing narrows it, space ticks, tab writes why.",
    state: {
      ...base(),
      panel: {
        ...waitsPanel('tade/remote-end-to-end-rehearsal', [
          { task: 'tade/an-agent-of-its-own-user-cannot-work-in', why: '' },
          { task: 'tade/setup-says-bwrap-needs', why: 'setup has to pass first' },
        ]),
        index: 1,
      },
    },
    frame: frame({
      panel: {
        waits: {
          task: 'tade/remote-end-to-end-rehearsal',
          rows: [
            {
              task: 'tade/an-agent-of-its-own-user-cannot-work-in',
              project: 'tade',
              name: 'an-agent-of-its-own-user-cannot-work-in',
              standing: 'removed',
              group: 'now',
              about: '',
            },
            {
              task: 'tade/setup-says-bwrap-needs',
              project: 'tade',
              name: 'setup-says-bwrap-needs',
              standing: 'working',
              group: 'now',
              about: 'Setup says bwrap needs an AppArmor profile',
            },
            {
              task: 'tade/remote-backups-and-upgrades',
              project: 'tade',
              name: 'remote-backups-and-upgrades',
              standing: 'needs you',
              group: 'working',
              about: 'Remote backups, and upgrading a remote from the Mac',
            },
            {
              task: 'checkout/pagination',
              project: 'checkout',
              name: 'pagination',
              standing: 'working',
              group: 'working',
              about: 'Paginate the order history',
            },
            {
              task: 'tade/release-notes',
              project: 'tade',
              name: 'release-notes',
              standing: 'parked',
              group: 'queued',
              about: 'Write the release notes for 0.9',
            },
          ],
        },
      },
    }),
  },
  {
    name: 'the-documents-menu',
    about:
      '/documents: what agents wrote, by the day it was written, with what waits on a decision marked. Words and tables are read here, a picture and a PDF open in their app and a page in the browser.',
    state: {
      ...base(),
      panel: { ...menuPanel({ kind: 'documents', of: '' }, 'Documents'), index: 1 },
    },
    frame: frame({
      panel: {
        items: [
          { id: 'day:Today', label: 'Today', off: ' ', divider: false },
          { id: '1', label: 'search-plan.md', note: 'to decide · search · 15:50' },
          {
            id: '2',
            label: 'checkout-before-after.png',
            note: 'checkout · opens in its app · 14:30',
          },
          { id: '3', label: 'refunds-december.csv', note: 'checkout · 13:30' },
          { id: 'day:Yesterday', label: 'Yesterday', off: ' ', divider: true },
          { id: '4', label: 'label-guide.pdf', note: 'checkout · opens in its app · 18:30' },
          { id: '5', label: 'load-report.html', note: 'search · opens in the browser · 17:05' },
          {
            id: '6',
            label: 'settings',
            note: '6 pictures · search · opens in its app · 14:30',
          },
        ],
      },
    }),
  },
  {
    name: 'the-to-do-list',
    about:
      'Every to-do on this machine, from the rail’s To-do, Find or the leader then `o`: one row each however many agents work on it, by where it stands, over the filters for where it stands and its project. What is done is folded; typing narrows, and adds one of your own.',
    state: { ...base(), panel: { ...todosPanel('all'), index: 1 } },
    frame: frame({ todosOpen: 4, panel: { todos: EVERY_TODO } }),
  },
  {
    name: 'the-to-do-list-of-a-project',
    about:
      '/todos: the project you are in, every part of its list shown and only what is open a press away; tab widens it to its group and everything.',
    state: { ...base(), panel: todosPanel('project') },
    frame: frame({
      panel: {
        todos: {
          ...EVERY_TODO,
          over: 'checkout',
          items: EVERY_TODO.items.filter((one) => one.projects.includes('checkout')),
        },
      },
    }),
  },
  {
    name: 'the-to-do-list-filtered',
    about:
      'Every to-do narrowed to one project and one orchestrator’s list: each filter that is on is lit, how many were found is said under them with the press that clears them, and what is done is shown because the filter found it.',
    state: {
      ...base(),
      panel: { ...todosPanel('all'), project: 'search', whose: '@tade' },
    },
    frame: frame({
      todosOpen: 4,
      panel: { todos: { ...EVERY_TODO, talks: TODO_TALKS, leftOut: 2 } },
    }),
  },
  {
    name: 'the-to-do-list-choosing-a-filter',
    about:
      'Choosing where a to-do stands, on a narrow window: the options take the list’s place, and the filters wrap where the row has no room for the next.',
    state: { ...base(), panel: { ...todosPanel('all'), picking: 'part', index: 1 } },
    frame: frame({
      width: 60,
      height: 30,
      panel: { todos: { ...EVERY_TODO, talks: TODO_TALKS } },
    }),
  },
  {
    name: 'a-harness-that-cannot-say-its-models',
    about:
      'Choosing a model for an agent whose harness could not say what it runs: its own sentence, and no list — another harness’s models are names this one never heard of.',
    state: { ...base(), panel: modelPanel('checkout/stripe-v15') },
    frame: frame({
      panel: {
        models: [],
        modelsFrom: {
          harness: 'codex',
          why: 'names its own models (codex debug models), and the codex on this machine did not answer',
        },
        modelTarget: 'stripe-v15',
        currentModel: null,
      },
    }),
  },
  {
    name: 'asking-a-harness-its-models',
    about:
      'The model picker the moment it is clicked: opened on what the harness said the last time it was asked, saying that it is asking again, and filled in when it answers.',
    state: { ...base(), panel: modelPanel('checkout/stripe-v15') },
    frame: frame({
      panel: {
        models: [
          { id: 'openai/gpt-5.5', provider: 'openai', name: 'GPT-5.5' },
          { id: 'openai/gpt-5.5-mini', provider: 'openai', name: 'GPT-5.5 mini' },
        ],
        modelsFrom: { harness: 'codex', why: null, asking: true },
        modelTarget: 'stripe-v15',
        currentModel: 'gpt-5.5',
      },
    }),
  },
  {
    name: 'agent-menu',
    about: "An agent's menu, opened from its ≡: what can be done, and why not where it cannot.",
    state: {
      ...base(),
      panel: menuPanel({ kind: 'task', task: 'checkout/stripe-v15' }, 'stripe-v15', {
        row: 4,
        col: 2,
      }),
    },
    frame: frame({
      panel: {
        items: menuItems({ lane: 'checkout/stripe-v15/agent', state: 'blocked' }, 3),
      },
    }),
  },
  {
    name: 'pointing-at-a-list-row',
    about:
      'A menu item under the pointer, with the keyboard on another: the pointed row is a shade ' +
      'lighter and the marker stays where the keyboard is — chosen and pointed at are two ' +
      'different things, in every list Tade draws.',
    state: {
      ...base(),
      hover: { kind: 'control', id: 'item:stop' },
      panel: menuPanel({ kind: 'task', task: 'checkout/stripe-v15' }, 'stripe-v15', {
        row: 4,
        col: 2,
      }),
    },
    frame: frame({
      panel: {
        items: menuItems({ lane: 'checkout/stripe-v15/agent', state: 'blocked' }, 3),
      },
    }),
  },
  {
    name: 'choosing-how-hard-it-thinks',
    about:
      'The thinking button beside the model, opened: every level from off to max, the one the agent is at marked.',
    state: {
      ...base(),
      // Opened from the `high ▾` in the pane's header, which starts at column
      // 105 of row 2: it drops below it, pulled back from the right edge.
      panel: menuPanel(
        { kind: 'thinking', task: 'checkout/stripe-v15', current: 'high' },
        'Thinking',
        { row: 2, col: 105, control: true },
      ),
    },
    frame: frame({ panel: { items: thinkingMenuItems('high') } }),
  },
  {
    name: 'choosing-how-hard-tade-thinks',
    about:
      "The thinking button in the strip, beside the orchestrator's model: the same levels an " +
      'agent has, and the one it is at marked. It moves from its next reply.',
    state: {
      ...base(),
      // Opened from the `high ▾` in the strip, which starts at column 78 of
      // the last row: there is no room under it, so it rises over it.
      panel: menuPanel({ kind: 'thinking', task: 'orchestrator', current: 'high' }, 'Thinking', {
        row: 33,
        col: 78,
        control: true,
      }),
    },
    frame: frame({ panel: { items: thinkingMenuItems('high') } }),
  },
  {
    name: 'file-menu',
    about:
      'A file in FILES, right-clicked: open it here or in your editor, ask the agent, copy, reveal.',
    state: {
      ...base(),
      hover: { kind: 'file', path: 'src/webhooks.ts' },
      panel: menuPanel({ kind: 'file', path: 'src/webhooks.ts', folder: false }, 'webhooks.ts', {
        row: 19,
        col: 6,
      }),
    },
    frame: frame({
      panel: {
        items: fileMenuItems({
          folder: false,
          open: false,
          changed: true,
          agent: true,
          platform: 'darwin',
        }),
      },
    }),
  },
  {
    name: 'change-menu',
    about:
      'A changed file, right-clicked: its diff, the file, and discarding what is not committed.',
    state: {
      ...base(),
      panel: menuPanel(
        { kind: 'change', task: 'checkout/stripe-v15', path: 'src/webhooks.ts' },
        'webhooks.ts',
        { row: 13, col: 4 },
      ),
    },
    frame: frame({ panel: { items: changeMenuItems({ uncommitted: true, agent: true }) } }),
  },
  {
    name: 'branch-menu',
    about: "The project's branch under GIT: copy its name or its folder.",
    state: {
      ...withProjects(initialState(), ['checkout']),
      panel: menuPanel({ kind: 'branch' }, 'main', { row: 18, col: 4 }),
    },
    frame: frame({
      screen: '',
      changes: [],
      where: {
        repo: '~/src/checkout',
        branch: 'main',
        base: null,
        worktree: null,
        path: '/Users/me/src/checkout',
      },
      panel: { items: branchMenuItems({ agent: false, name: 'main' }) },
    }),
  },
  {
    name: 'adding-a-note',
    about: 'The + beside NOTES: a note, about this project or everything, kept word for word.',
    state: {
      ...base(),
      panel: {
        ...promptPanel('note', 'New note', 'NOTE ABOUT CHECKOUT'),
        text: 'The staging key rotates on the 1st',
      },
    },
    frame: frame(),
  },
  {
    name: 'remove-agent',
    about: 'Removing a task asks first, and says exactly what would be lost.',
    state: {
      ...base(),
      panel: confirmRemovePanel('checkout/stripe-v15', null, {
        work: {
          changes: frame().changes ?? [],
          unique: true,
          branch: 'tade/stripe-v15',
          base: 'main',
          problem: null,
        },
      }),
    },
    frame: frame(),
  },
  {
    name: 'removing-an-unfinished-agent',
    about:
      'The × on an agent nothing has said is finished never removes it in one press: it says so, and offers to resume it or mark it finished before removing it anyway.',
    state: {
      ...unfinished(base(), 'search/pagination'),
      panel: confirmRemovePanel('search/pagination', null, {
        unfinished: { said: 'stopped · not finished', running: false },
        shared: true,
      }),
    },
    frame: frame(),
  },
  {
    name: 'cleaning-up-finished-agents',
    about:
      'The X beside the + asks before it closes anything, and names every agent it would close.',
    state: {
      ...finished(),
      panel: closeDonePanel(['checkout/refund-emails', 'checkout/webhook-retries']),
    },
    frame: frame(),
  },
  {
    name: 'open-project',
    about:
      'Opening a project: one list of the projects Tade knows and the folders it is looking in, git offered where there is none.',
    state: {
      ...base(),
      panel: {
        ...openProjectPanel('/Users/me/src'),
        back: ['/Users/me'],
        index: 3,
      },
    },
    frame: frame({ panel: { browsing: '/Users/me/src', homeDir: '/Users/me', openRows: here() } }),
  },
  {
    name: 'open-project-as-it-opens',
    about:
      'The picker as it opens: nothing typed, nothing chosen, and the projects you have at the top of the list.',
    state: { ...base(), panel: openProjectPanel('/Users/me') },
    frame: frame({
      panel: {
        browsing: '/Users/me',
        homeDir: '/Users/me',
        openRows: [
          ...recents(),
          folder('here', '/Users/me', 'me', false),
          folder('folder', '/Users/me/Documents', 'Documents', false),
          folder('folder', '/Users/me/src', 'src', false),
          folder('folder', '/Users/me/tade', 'tade', true),
        ],
      },
    }),
  },
  {
    name: 'open-project-a-folder-to-make',
    about:
      'A path typed that is not there: the offer to make it, git it and open it, chosen and named.',
    state: {
      ...base(),
      panel: { ...openProjectPanel('/Users/me/src'), query: '~/src/refunds-api', index: 0 },
    },
    frame: frame({
      panel: {
        browsing: '/Users/me/src',
        homeDir: '/Users/me',
        openRows: [
          folder('new', '/Users/me/src/refunds-api', 'refunds-api', false),
          folder('here', '/Users/me/src', 'src', false),
        ],
      },
    }),
  },
  {
    name: 'open-project-a-long-list',
    about: 'More folders than fit: the list scrolls on its own bar, like everything else.',
    state: {
      ...base(),
      panel: { ...openProjectPanel('/Users/me/src'), index: 14, scroll: 8, following: false },
    },
    frame: frame({
      panel: {
        browsing: '/Users/me/src',
        homeDir: '/Users/me',
        openRows: [
          ...recents(),
          folder('here', '/Users/me/src', 'src', false),
          ...MANY.map((name, i) => folder('folder', `/Users/me/src/${name}`, name, i % 3 === 0)),
        ],
      },
    }),
  },
]

/** One to-do item, asked `minutes` before the screens' clock; with no work it is the person's own. */
function todo(
  asked: string,
  minutes: number,
  work: readonly (Partial<TodoWork> & { task: string })[],
  over: Partial<Todo> = {},
): Todo {
  const at = new Date(NOW - minutes * 60_000).toISOString()
  const all = work.map(
    (one): TodoWork => ({
      project: one.task.split('/')[0] ?? one.task,
      asked,
      by: 'you',
      at,
      stage: 'asked',
      finished: null,
      tested: null,
      reviewed: null,
      built: false,
      ...one,
    }),
  )
  const projects = [...new Set(all.map((one) => one.project))]
  return {
    id: all[0]?.task ?? `todo:${minutes}`,
    kind: all.length === 0 ? 'yours' : 'asked',
    asked,
    by: 'you',
    at,
    said: null,
    project: projects[0] ?? '',
    projects,
    work: all,
    followUps: [],
    until: null,
    confirmed: null,
    ...over,
  }
}
