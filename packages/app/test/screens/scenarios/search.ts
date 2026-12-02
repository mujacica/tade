import { searchPanel } from '../../../src/panels/search/state.ts'
import {
  type SearchDocument,
  type SearchEntry,
  searchDocuments,
  searchFile,
  searchResults,
} from '../../../src/search.ts'
import { base, checkout, frame, type Scenario } from './fixtures.ts'

// Search: letters matched against what Tade already has, and the shortlist
// somebody is asked to read when they match nothing.

const stripeTree = {
  path: '/Users/me/.tade/worktrees/checkout-stripe-v15',
  label: 'checkout › stripe-v15',
  task: 'checkout/stripe-v15',
}

/** Where `~` points in these pictures, as everywhere else in them. */
const HOME = '/Users/me'

/** What search shows for a query, from the same function the window uses. */
function searched(query: string, meant?: readonly SearchEntry[]): SearchEntry[] {
  const agents: SearchEntry[] = [
    {
      id: 'approve:checkout/stripe-v15',
      kind: 'approval',
      label: 'Allow or deny: npm i stripe@15',
      detail: 'stripe-v15',
      mark: '▲',
      tone: 'waiting',
    },
    {
      id: 'task:checkout/stripe-v15',
      kind: 'agent',
      label: 'stripe-v15',
      detail: 'in checkout',
      mark: '●',
      tone: 'waiting',
      note: 'waiting on you',
      complete: '@stripe-v15',
    },
    {
      // Found by what is happening rather than by what it is called: nothing
      // here is named `webhook`, and one agent was asked to fix one.
      id: 'task:checkout/ledger',
      kind: 'agent',
      label: 'ledger',
      detail: 'in checkout',
      mark: '●',
      tone: 'busy',
      complete: '@ledger',
      about: 'working · 3 commits, tests green\nasked for: retry the webhook that double-charges',
    },
    { id: 'run:new-agent', kind: 'action', label: 'New agent', mark: '›' },
    { id: 'stop:checkout/stripe-v15', kind: 'action', label: 'Stop stripe-v15', mark: '■' },
    {
      id: 'setting:approvals',
      kind: 'setting',
      label: 'Approvals › Tools that always ask',
      mark: '◇',
    },
  ]
  const files = ['src/webhooks.ts', 'src/webhooks.test.ts', 'src/ledger.ts', 'README.md']
  return searchResults(query, {
    entries: agents,
    files: [
      ...files.map((path) => searchFile(checkout, path)),
      ...files.map((path) => searchFile(stripeTree, path)),
    ],
    // A whole sentence is grepped for like anything else and found nowhere,
    // which is the other half of why anybody was asked about it.
    matches: meant
      ? []
      : [
          {
            root: stripeTree,
            path: 'src/webhooks.ts',
            line: 9,
            text: '  const event = await stripe.webhooks.constructEventAsync(',
          },
          {
            root: checkout,
            path: 'README.md',
            line: 7,
            text: '- `pnpm test` runs everything, webhooks included',
          },
        ],
    home: HOME,
    ...(meant ? { meant } : {}),
  })
}

/** The two of those a judge said the sentence below might have meant. */
function mightMean(): SearchEntry[] {
  const all = searched('')
  return ['stop:checkout/stripe-v15', 'task:checkout/stripe-v15'].flatMap((id) => {
    const found = all.find((entry) => entry.id === id)
    return found ? [found] : []
  })
}

/** Where the checkout project's tasks keep what they produced, in these pictures. */
const DOCUMENTS = `${HOME}/.tade/projects/checkout/documents`

/**
 * Three documents tasks produced: one waiting on somebody, one decided about,
 * and one whose task has gone and which the journal never asked anybody about.
 */
function documents(): SearchDocument[] {
  const record = (task: string, within: string, at: string) => ({
    task: `checkout/${task}`,
    path: `${DOCUMENTS}/${within}`,
    state: 'written' as const,
    summary: '',
    at,
    asked: '',
    finished: true,
    removedAt: null,
    missing: false,
    bytes: 4_210,
    followed: [],
    reused: false,
    triaged: null,
    deleted: null,
  })
  const within = [
    'stripe-v15-research/STRIPE-V15-RESEARCH.md',
    'stripe-refund-audit/REFUND-AUDIT.md',
    'old-stripe-spike/notes.md',
  ]
  return searchDocuments(
    within.map((one) => ({ project: 'checkout', path: `${DOCUMENTS}/${one}`, within: one })),
    [
      record('stripe-v15-research', within[0] ?? '', '2026-10-19T09:00:00.000Z'),
      {
        ...record('stripe-refund-audit', within[1] ?? '', '2026-10-12T09:00:00.000Z'),
        triaged: { by: 'person', decided: 'keep', at: '2026-10-13T09:00:00.000Z', approved: false },
      },
    ],
    Date.parse('2026-10-20T09:00:00.000Z'),
  )
}

/** What somebody typed that no letter of matches anything Tade has. */
const A_SENTENCE = 'stop whoever is doing the stripe upgrade'

/** A path to a document no project indexes, as it would be pasted in. */
const A_PATH = '~/.tade/projects/checkout/tasks/stripe-v15/research.md'

export const SEARCH_SCREENS: Scenario[] = [
  {
    name: 'searching',
    about:
      'ctrl+k: agents, files in every worktree and lines inside them, grouped, with what matched lit.',
    state: { ...base(), panel: { ...searchPanel('webhook'), index: 1 } },
    frame: frame({ panel: { entries: searched('webhook'), searching: false } }),
  },
  {
    name: 'asking-in-search',
    about:
      'A sentence rather than a name: its letters match nothing, so what is already in the list is put to a judge — which of these did they mean — and comes back as MIGHT MEAN, above the ordinary results and never instead of them.',
    state: { ...base(), panel: { ...searchPanel(A_SENTENCE), index: 0 } },
    frame: frame({
      panel: { entries: searched(A_SENTENCE, mightMean()), searching: false },
    }),
  },
  {
    name: 'searching-a-path',
    about:
      'A path pasted in: a document an agent wrote under Tade\u2019s own home, in no project and in no worktree, offered as the one row they asked for \u2014 above everything the letters found, and opened in the same viewer every other file opens in.',
    state: { ...base(), panel: searchPanel(A_PATH) },
    frame: frame({
      panel: {
        entries: searchResults(A_PATH, {
          entries: [],
          files: [],
          matches: [],
          home: HOME,
          look: { path: `${HOME}${A_PATH.slice(1)}`, is: 'file' },
        }),
        searching: false,
      },
    }),
  },
  {
    name: 'searching-documents',
    about:
      'The documents tasks produced, kept in Tade\u2019s home past their tasks: found by the file or by the task that wrote it, each saying its task and project and whether it waits on you, and opened in the viewer.',
    state: { ...base(), panel: searchPanel('stripe') },
    frame: frame({
      panel: {
        entries: searchResults('stripe', {
          entries: [],
          documents: documents(),
          files: [],
          matches: [],
          home: HOME,
        }),
        searching: false,
      },
    }),
  },
  {
    name: 'searching-to-a-line',
    about: 'A file and a line: tab completes the name, enter opens it there.',
    state: { ...base(), panel: searchPanel('hooks.ts:42') },
    frame: frame({ panel: { entries: searched('hooks.ts:42'), searching: false } }),
  },
]
