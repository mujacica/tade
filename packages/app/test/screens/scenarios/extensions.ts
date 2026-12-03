import { checksExtension } from '@tade/extension-checks'
import { depsExtension } from '@tade/extension-deps'
import { JEV_TABS, jevExtension, jevPage, RUBRIC, type Whose } from '@tade/extension-jev'
import { chart, type Group, History, type Proc, sampleOf } from '@tade/extension-resources'
import { sentryExtension } from '@tade/extension-sentry'
import type { TadeExtension } from '@tade/extensions-core'
import { CATALOGUE } from '@tade/mcp-core'
import { focusTask, toggleSection } from '../../../src/model.ts'
import { extensionSetupPanel, extensionViewPanel } from '../../../src/panels/extensions/setup.ts'
import {
  type ExtensionView,
  extensionsPanel,
  SERVERS,
  toolSummary,
} from '../../../src/panels/extensions/state.ts'
import { rowSummaryPanel } from '../../../src/panels/summary/state.ts'
import { emptyTranscript, said, suggest, youSaid } from '../../../src/transcript.ts'
import { base, frame, NOW, type Scenario } from './fixtures.ts'

// Extensions and the servers they come from, and what they put on screen:
// the page that lists them, what one brings, setting one up, and the findings,
// briefs and charts their own tools hand back.

/**
 * What the Resources panel shows, from the extension's own view.
 *
 * Written out by hand once, and it drifted: columns that no longer lined up,
 * a bar one cell short. So the picture is the extension's own `chart` over a
 * fixed sample — which is the only way a screen of somebody else's output
 * stays a screen of their output.
 */
function resourceChart(): string {
  const proc = (pid: number, command: string, cpu: number, mb: number): Proc => ({
    pid,
    ppid: 1,
    cpu,
    rss: mb * 1024 ** 2,
    command,
  })
  const group = (
    key: string,
    kind: Group['kind'],
    project: string | null,
    label: string,
    processes: Proc[],
  ): Group => ({
    key,
    kind,
    project,
    task: project === null ? null : key.split('/').slice(0, 2).join('/'),
    label,
    cpu: processes.reduce((sum, one) => sum + one.cpu, 0),
    rss: processes.reduce((sum, one) => sum + one.rss, 0),
    processes,
  })
  const groups: Group[] = [
    group('checkout/refunds/agent', 'agent', 'checkout', 'refunds', [
      proc(102, 'node /tade/packages/cli/src/cli.js refunds', 41, 244),
      proc(104, 'node vitest run', 30, 88),
      proc(103, 'zsh', 5, 29),
    ]),
    group('orchestrator', 'orchestrator', null, 'the orchestrator', [
      proc(101, 'node /tade/packages/cli/src/cli.js orchestrator', 12, 293),
    ]),
    group('window', 'window', null, 'the window', [
      proc(100, 'node /tade/packages/cli/src/bin.ts app', 2.5, 117),
    ]),
    group('checkout/terminals/1', 'terminal', 'checkout', 'terminal 1', [proc(105, 'zsh', 0.5, 8)]),
    group('helpers', 'helper', null, 'helpers', [proc(106, 'git status --porcelain=v2', 0.1, 4)]),
  ]
  const history = new History(720)
  // Eleven samples, a minute apart: enough for the sparkline the last stretch
  // is drawn as, and the last of them is the one everything else is read from.
  const curve = [0.62, 0.68, 0.7, 0.84, 1.54, 1.42, 1.1, 0.95, 0.8, 1.05, 1]
  curve.forEach((share, at) => {
    const scaled = groups.map((one) => ({
      ...one,
      cpu: one.cpu * share,
      rss: one.rss * (0.9 + at / 100),
    }))
    history.add(
      sampleOf(scaled, NOW - (curve.length - 1 - at) * 60_000, at === curve.length - 1 ? 21 : 20),
    )
  })
  const now = history.latest()
  if (!now) throw new Error('a chart needs a sample')
  // And the machine itself, as the same look found it: a laptop with room to spare.
  const machine = {
    at: now.at,
    cores: 10,
    cpu: 23,
    load: 3.18,
    memory: { used: 22.6 * 1024 ** 3, total: 32 * 1024 ** 3 },
    disk: { free: 412 * 1024 ** 3, total: 994 * 1024 ** 3, volumes: 1 },
  }
  return chart({ ...now, machine }, history, 900_000)
}

/**
 * The extensions the panel is drawn from.
 *
 * The built-in ones are taken from the extensions themselves rather than
 * copied here, for the same reason the resources chart is the extension's own:
 * this page is a claim about what an extension offers, and a hand-written copy
 * of that claim goes stale without anything failing. What cannot be read off
 * the extension — whether it is set up on this machine, where its key is — is
 * fixed here, because that is the part that differs by machine.
 */
function extensionShown(
  extension: TadeExtension,
  over: Partial<ExtensionView> & Pick<ExtensionView, 'state'>,
): ExtensionView {
  return {
    name: extension.name,
    title: extension.title,
    description: extension.description,
    workflow: extension.workflow ?? [],
    source: 'built-in',
    problem: null,
    tools: (extension.tools ?? []).map((tool) => ({
      name: tool.name,
      summary: toolSummary(tool.description),
      for: tool.for,
    })),
    actions: (extension.actions ?? []).map((action) => ({
      id: action.id,
      title: action.title,
    })),
    options: [],
    unknownSettings: [],
    configurable: true,
    folder: null,
    watches: (extension.watches ?? []).map((watch) => ({
      id: watch.id,
      title: watch.title,
      means: watch.means,
      every: watch.every,
      project: 'checkout',
      on: null,
      paused: false,
    })),
    ...over,
  }
}

/** One of your own, as somebody with a folder full of them has. */
function yourExtension(name: string, about: string): ExtensionView {
  return {
    name,
    title: name,
    description: about,
    workflow: [],
    source: 'yours',
    state: 'ready',
    problem: null,
    tools: [{ name: `${name.replace(/-/g, '_')}_run`, summary: about, for: ['orchestrator'] }],
    actions: [],
    options: [],
    unknownSettings: [],
    configurable: false,
    folder: `/Users/me/.tade/extensions/${name}`,
    watches: [],
  }
}

/** A folder somebody has been filling for a while: the list scrolls, and says so. */
function manyExtensionFacts() {
  const facts = extensionFacts()
  const mine = [
    yourExtension('changelog', 'Drafts the changelog from what merged this week.'),
    yourExtension('linear', 'Reads the tickets assigned to you.'),
    yourExtension('oncall', 'Says who is on call, and what has paged them.'),
    yourExtension('postgres', 'Runs a read-only query against the staging database.'),
    yourExtension('screenshots', 'Takes a picture of the app at a route.'),
    yourExtension('translations', 'Finds strings nobody has translated yet.'),
  ]
  return { ...facts, extensions: [...facts.extensions, ...mine] }
}

/**
 * The dependency watches where the repository is a project on the VPS too,
 * and the VPS looks with the first of them there (`watchWhere`).
 */
function depsOnVps() {
  const facts = extensionFacts()
  const vps = {
    on: 'vps',
    said: 'vps looks with it on the same repository (checkout there), so this machine does not',
  }
  return {
    ...facts,
    extensions: facts.extensions.map((one) =>
      one.name !== 'deps'
        ? one
        : {
            ...one,
            watches: one.watches.map((watch, at) =>
              at === 0 ? { ...watch, elsewhere: vps } : watch,
            ),
          },
    ),
  }
}

function extensionFacts() {
  return {
    extensions: [
      extensionShown(checksExtension, { state: 'ready' }),
      extensionShown(depsExtension, {
        state: 'ready',
        options: [
          { key: 'registry', label: 'Registry', value: '', have: '', secret: false },
          { key: 'ignore', label: 'Never touch', value: 'typescript', have: '', secret: false },
        ],
      }),
      extensionShown(jevExtension, {
        state: 'ready',
        options: [
          {
            key: 'key',
            label: 'API key',
            value: 'tsk_0123456789',
            have: 'config.yaml',
            secret: true,
          },
          { key: 'model', label: 'Version', value: 'jev-1.14.0', have: '', secret: false },
          { key: 'projects', label: 'Projects', value: '', have: '', secret: false },
          { key: 'report', label: 'Report at', value: '0.6', have: '', secret: false },
          { key: 'act', label: 'Act at', value: '0.85', have: '', secret: false },
        ],
      }),
      extensionShown(sentryExtension, {
        state: 'needs setup',
        problem:
          'no Sentry token: set $SENTRY_AUTH_TOKEN to a user auth token (org:read, project:read, event:read, event:write), or log in with sentry-cli',
        unknownSettings: ['orgg'],
        options: [
          { key: 'token', label: 'API key', value: '', have: '', secret: true },
          { key: 'org', label: 'Organization', value: '', have: '', secret: false },
        ],
      }),
      {
        name: 'standup',
        title: 'standup',
        description: 'Reads out what each agent did yesterday.',
        workflow: [],
        source: 'yours' as const,
        state: 'broken' as const,
        problem: "SyntaxError: Unexpected token '!'",
        tools: [],
        actions: [],
        options: [],
        unknownSettings: [],
        configurable: false,
        folder: '/Users/me/.tade/extensions/standup',
        watches: [],
      },
      // One somebody turned on: a live source of tools, beside the others.
      {
        name: 'mcp-github',
        title: 'GitHub',
        description:
          'Issues, pull requests and code search on GitHub. From the MCP server `github`, which nobody here wrote.',
        workflow: ['Ask about an issue or a pull request by number and get what it actually says.'],
        source: 'mcp' as const,
        state: 'ready' as const,
        problem: null,
        tools: [
          {
            name: 'mcp_github_issue',
            summary: 'Read an issue',
            for: ['agent', 'orchestrator'] as const,
          },
          {
            name: 'mcp_github_search',
            summary: 'Search code',
            for: ['agent', 'orchestrator'] as const,
          },
        ],
        actions: [],
        options: [
          {
            key: 'key',
            label: 'API key',
            value: 'tsk_0123456789',
            have: 'config.yaml',
            secret: true,
          },
        ],
        unknownSettings: [],
        configurable: true,
        folder: null,
        watches: [],
        server: {
          name: 'github',
          how: 'https://api.githubcopilot.com/mcp/',
          on: true,
          startedOn: true,
          decided: true,
          install: null,
          note: 'Reviews, checks and merges are the Forge port’s, not this server’s.',
          asked: '2026-09-21T08:12:00.000Z',
          dropped: [],
          fetches: false,
          theirs: { mcp_github_issue: 'get_issue', mcp_github_search: 'search_code' },
        },
      },
      {
        name: 'release-notes',
        title: 'release-notes',
        description:
          'Drafts release notes from merged work, because you asked for them every Friday.',
        workflow: [],
        source: 'yours' as const,
        state: 'off' as const,
        problem: 'not turned on',
        tools: [],
        actions: [],
        options: [],
        unknownSettings: [],
        configurable: false,
        folder: '/Users/me/.tade/extensions/release-notes',
        watches: [],
      },
    ],
    written: [
      {
        name: 'standup-notes',
        why: 'Reads out what each agent did yesterday, because you ask every morning.',
        path: '/Users/me/.tade/extensions/standup-notes.ts',
        on: false,
      },
    ],
    harnessExtensions: [
      { name: 'plan-mode', where: '~/.pi/agent/extensions' },
      { name: 'linear', where: '~/.claude.json (Claude Code)' },
    ],
    // The catalogue: servers somebody could turn on, none of them on. Taken
    // from the shipped one rather than written out here, for the same reason
    // the extensions are taken from the extensions: a copy of a claim goes
    // stale without anything failing.
    // One that needs a program installed first, so the page shows the line
    // and the button that runs it where somebody can watch.
    servers: [...CATALOGUE.filter((one) => one.install).slice(0, 1), ...CATALOGUE.slice(0, 3)].map(
      (entry) => ({
        name: entry.name,
        title: entry.title,
        description: entry.description,
        workflow: entry.workflow,
        how: entry.url ?? [entry.command ?? '', ...(entry.args ?? [])].join(' '),
        needs:
          entry.auth && entry.auth !== 'none'
            ? `${entry.name} needs a credential: paste one`
            : null,
        install: entry.install ?? null,
        note: entry.note ?? null,
        fetches: false,
      }),
    ),
    extensionsRoot: '~/.tade/extensions',
  }
}

/**
 * The window the page is drawn over: what "today" was at four in the afternoon.
 *
 * Said as a number rather than asked of `sinceOf`, which reads the local clock:
 * the picture is compared byte for byte, and a midnight that moves with the
 * machine's time zone is a picture that is right here and wrong on the runner.
 */
const TODAY = NOW - 16 * 3_600_000

/**
 * What Jev has read today, as its own page draws it: the real function over
 * made-up records, so the picture shows the panel a person opens rather than a
 * drawing of one.
 */
function jevFindings(): string {
  const said = (at: number) => new Date(NOW - at).toISOString()
  const review = (
    at: number,
    unit: string,
    answers: Record<string, number>,
    raised: string[],
    answered: {
      account?: Record<string, { did: 'fixed' | 'not real'; by: string; said: string; at: string }>
      verdict?: Record<
        string,
        { was: 'confirmed' | 'false positive'; by: string; said: string; at: string; cited: string }
      >
    } = {},
  ) => ({
    at: said(at),
    project: 'checkout',
    unit,
    tasks: [unit],
    base: 'main',
    head: 'a1b2c3d',
    version: 'jev-1.14.0',
    rubric: RUBRIC,
    files: 7,
    part: null,
    requests: 16,
    cost_usd: 0.004,
    answers,
    where: Object.fromEntries(raised.map((id) => [id, 'src/webhook.ts'])),
    raised,
    account: Object.fromEntries(
      Object.entries(answered.account ?? {}).map(([id, one]) => [id, { ...one, rubric: RUBRIC }]),
    ),
    verdict: Object.fromEntries(
      Object.entries(answered.verdict ?? {}).map(([id, one]) => [id, { ...one, rubric: RUBRIC }]),
    ),
  })
  return jevPage(
    {
      reviews: [
        review(
          40 * 60_000,
          'checkout/stripe-v15',
          { shell_injection: 0.04, test_missing: 0.88, error_swallowed: 0.71, severity: 1.6 },
          ['test_missing', 'error_swallowed'],
          {
            verdict: {
              error_swallowed: {
                was: 'confirmed',
                by: 'you',
                said: 'src/webhook.ts catches the parse error and still returns 200',
                at: said(30 * 60_000),
                cited: 'src/webhook.ts',
              },
            },
            // Answered by the agent that wrote it and by nobody else yet: the
            // gap the sweep is for, drawn as the page draws it.
            account: {
              test_missing: {
                did: 'not real',
                by: 'checkout/stripe-v15',
                said: 'the new branch is covered by the contract tests in test/stripe.test.ts',
                at: said(35 * 60_000),
              },
            },
          },
        ),
        review(
          6 * 3_600_000,
          'checkout/refund-window',
          { secret_committed: 0.02, test_missing: 0.64, kind_fixture: 0.66 },
          ['test_missing', 'kind_fixture'],
          {
            verdict: {
              kind_fixture: {
                was: 'false positive',
                by: 'you',
                said: 'the fixture in test/fixtures/refunds.ts is small on purpose',
                at: said(5 * 3_600_000),
                cited: 'test/fixtures/refunds.ts',
              },
            },
          },
        ),
        review(26 * 3_600_000, 'search/rank-by-recency', { authz_removed: 0.03 }, []),
      ],
      looks: [
        { at: NOW - 9 * 60_000, found: 2, fresh: 0, left: 0, problem: null },
        { at: NOW - 40 * 60_000, found: 2, fresh: 2, left: 0, problem: null },
      ],
      findings: [
        {
          at: NOW - 40 * 60_000,
          key: 'checkout/stripe-v15:error_swallowed',
          title: 'Does this change catch an error and carry on without reporting it anywhere?',
          task: 'checkout/fix-swallowed-error',
          told: null,
          problem: null,
        },
        {
          at: NOW - 40 * 60_000,
          key: 'checkout/stripe-v15:test_missing',
          title:
            'Does this change alter what the program does without adding or changing a test that covers it?',
          task: null,
          told: 'orchestrator',
          problem: null,
        },
        {
          at: NOW - 6 * 3_600_000,
          key: 'checkout/refund-window:kind_fixture',
          title:
            'Does this change make a test fixture tidier or more forgiving than a real project would be?',
          task: null,
          told: 'orchestrator',
          problem: null,
        },
      ],
      finished: new Set<string>(),
      now: NOW,
    },
    { tab: 'overview', since: TODAY, window: 'today' },
    // The agent that wrote `checkout/stripe-v15` is still at work, so the one
    // finding nobody has accounted for is waiting on *it* rather than on a
    // person — which is the distinction the page is for.
    {
      going: (task: string) => task === 'checkout/refund-window',
      told: (key: string) => key.startsWith('checkout/stripe-v15:test_missing@'),
    } satisfies Whose,
  )
}

export const EXTENSION_SCREENS: Scenario[] = [
  {
    name: 'extensions',
    about:
      'The Extensions panel: every extension down the side with what it is doing at a glance, and ' +
      'the one you are on beside it \u2014 what it is for in the work you do, what you can press, what ' +
      'it can be given, every tool it brings with what each is for, and what it offers to watch.',
    state: { ...base(), panel: extensionsPanel('jev') },
    frame: frame({ panel: extensionFacts() }),
  },
  {
    name: 'mcp-servers',
    about:
      'The MCP servers Tade knows about, none of them on: what each one is for, how Tade would ' +
      'talk to it, and what turning it on would need. A server somebody turned on is a row of ' +
      'its own up among the extensions, because it is a live source of tools like any other.',
    state: { ...base(), panel: extensionsPanel(SERVERS) },
    frame: frame({ panel: extensionFacts() }),
  },
  {
    name: 'a-server-that-is-on',
    about:
      'A server somebody turned on: the tools it offered, each by the name agents call it with ' +
      'the server\u2019s own beside it, where Tade reaches it, and when it was last asked.',
    state: { ...base(), panel: extensionsPanel('mcp-github') },
    frame: frame({ panel: extensionFacts() }),
  },
  {
    name: 'a-lot-of-extensions',
    about:
      'A folder somebody has been filling: the list down the side scrolls under its own bar, the ' +
      'page beside it under its own, and neither runs into the two rows at the foot.',
    state: {
      ...base(),
      panel: { ...extensionsPanel('screenshots'), listScroll: 5 },
    },
    frame: frame({ width: 100, height: 20, panel: manyExtensionFacts() }),
  },
  {
    name: 'what-an-extension-brings',
    about:
      'The same extension, read further down: every tool it brings with what each is for, what it ' +
      'offers to watch, and what it can be given \u2014 the page saying what eight tools are, where a ' +
      'count of them said nothing.',
    state: {
      ...base(),
      panel: { ...extensionsPanel('jev'), focus: 'body', following: false, scroll: 24 },
    },
    frame: frame({ panel: extensionFacts() }),
  },
  {
    name: 'a-watch-another-machine-runs',
    about:
      'A watch another machine of yours looks with on the same repository: the row says which ' +
      'machine where its button was, and why beneath it \u2014 nothing to press that would only ' +
      'be refused.',
    state: {
      ...base(),
      panel: { ...extensionsPanel('deps'), focus: 'body', following: false, scroll: 14 },
    },
    frame: frame({ panel: depsOnVps() }),
  },
  {
    name: 'an-extension-that-needs-setting-up',
    about:
      'One that cannot work yet: what is missing said where you are looking, the button that takes ' +
      'the key, the settings it was given and does not read, and the key said as a place rather ' +
      'than a value.',
    state: {
      ...base(),
      panel: { ...extensionsPanel('sentry'), focus: 'body', index: 0 },
    },
    frame: frame({ panel: extensionFacts() }),
  },
  {
    name: 'searching-the-extensions',
    about:
      'Searching them on a small terminal: the list narrowed by anything the page would say \u2014 ' +
      'here a tool nobody remembers the name of the extension for.',
    state: {
      ...base(),
      panel: { ...extensionsPanel(), focus: 'search', search: 'vulnerab' },
    },
    frame: frame({ width: 80, height: 24, panel: extensionFacts() }),
  },
  {
    name: 'extensions-written-by-tade',
    about:
      'The tools Tade wrote for itself, listed with everything else: one you turn on loads the ' +
      'next time Tade starts, and reading it first is the point.',
    state: { ...base(), panel: extensionsPanel('written') },
    frame: frame({ panel: extensionFacts() }),
  },
  {
    name: 'setting-up-sentry',
    about:
      'Setting an extension up: why it is not working, a guide in steps, where to get what it needs, and a field for each thing — the key typed in as itself, written into config.yaml — with what the token can see offered to pick, and which Sentry projects each of yours reports to a row each, the open projects with none yet offered to add.',
    state: {
      ...base(),
      panel: {
        ...extensionSetupPanel(
          'sentry',
          [
            { key: 'token', value: 'sntryu_typed_just_now' },
            { key: 'org', value: 'acme' },
            { key: 'projects', value: '' },
          ],
          {
            projects: [
              { key: 'checkout', value: 'checkout-web checkout-api' },
              { key: 'refunds', value: 'refunds' },
            ],
          },
        ),
        index: 0,
      },
    },
    frame: frame({
      panel: {
        setup: {
          title: 'Sentry',
          state: 'needs setup',
          problem: 'no Sentry token',
          guide: [
            'Create a **user auth token** with `org:read`, `project:read`, `event:read` and `event:write`.',
            'Paste it below, or log in with `sentry-cli login` and leave it empty.',
            'Say which Sentry project each of your projects sends to.',
          ],
          links: [
            { title: 'Create a token', url: 'https://sentry.io/settings/account/api/auth-tokens/' },
          ],
          fields: [
            {
              key: 'token',
              label: 'Auth token',
              help: '$SENTRY_AUTH_TOKEN wins when it is set',
              placeholder: 'sntryu_…',
              // A key is typed as itself and written as the setting it is:
              // one you cannot read is one you cannot check.
              kind: 'secret',
              choices: [],
            },
            {
              key: 'org',
              label: 'Organization',
              help: 'its slug, as in the URL',
              placeholder: 'acme',
              kind: 'text',
              choices: ['acme', 'acme-labs'],
            },
            {
              key: 'projects',
              label: 'Projects',
              help: 'only where a Sentry project is called something else',
              placeholder: 'its Sentry projects',
              kind: 'map',
              choices: ['checkout', 'refunds', 'search'],
              several: true,
            },
          ],
        },
      },
    }),
  },
  {
    name: 'resource-usage',
    about:
      'What Tade is using, kept in the status bar and clicked open: by project, kind, agent and process, with the last fifteen minutes.',
    state: { ...base(), panel: extensionViewPanel('resources') },
    frame: frame({
      statuses: [
        {
          extension: 'resources',
          text: '91% · 783 MB · 412 GB free',
          tone: 'quiet',
          viewable: true,
        },
      ],
      panel: {
        extensionView: {
          title: 'Resources',
          markdown: resourceChart(),
          // What Tade is using is about now, so it has no tabs and no window.
          tabs: [],
          windowed: false,
        },
      },
    }),
  },
  {
    name: 'what-jev-flagged',
    about:
      'What Jev has read today: what it cost, where every finding stands and why the open ones are open, whether any of it is worth running — with the counts said and a percentage only once there are enough verdicts behind it — and the questions that fire loudest. Five tabs over one window of time, today by default.',
    state: { ...base(), panel: extensionViewPanel('jev') },
    frame: frame({
      // Tall enough for the whole of the tab it is on, which is now the point:
      // the overview is four short sections rather than four tables end to end,
      // so the picture shows the answer instead of the first screen of it.
      height: 35,
      // Today's, like the page it opens: a figure that never goes down reads as
      // a figure that is stuck.
      statuses: [{ extension: 'jev', text: 'jev 2/4 $0.03', tone: 'quiet', viewable: true }],
      panel: {
        extensionView: {
          title: 'Jev',
          markdown: jevFindings(),
          tabs: JEV_TABS,
          windowed: true,
        },
      },
    }),
  },
  {
    name: 'a-brief-on-demand',
    about:
      'The brief, asked for: one paragraph, and what extensions found offered as something to ask.',
    state: {
      ...focusTask(base(), 'checkout/refunds'),
      transcript: suggest(
        said(
          youSaid(emptyTranscript(), 'brief me', 0),
          'Morning. stripe-v15 is blocked on npm i stripe@15, 1 still working and Sentry has 3 new issues in checkout.',
          1,
        ),
        'Sentry has 3 new issues in checkout',
        'Look at the new Sentry issues in checkout and tell me which are worth fixing first, and why',
        2,
      ),
    },
    frame: frame({ screen: '' }),
  },
  {
    name: 'a-review-in-front-of-you',
    about:
      'A review clicked open: where it stands, every check the forge ran and how each went, who has approved it and who wants changes — one verdict per person, their latest — the branches it joins, whose task it is, and its link. The same facts the two rows down the side carry, with the room to say all of them; asking the conversation about it is a button rather than the only thing a click could do.',
    state: {
      ...base(),
      panel: rowSummaryPanel(
        'review.open',
        'github.com/acme/checkout#418',
        '#418  stripe v15',
        'https://github.com/acme/checkout/pull/418',
      ),
    },
    frame: frame({
      panel: {
        summary: {
          title: 'review #418 — stripe v15',
          marks: [
            { text: 'draft', tone: 'quiet' },
            { text: '\u2717 checks', tone: 'bad' },
            { text: 'review required', tone: 'quiet' },
          ],
          groups: [
            {
              label: 'CHECKS',
              note: '3 passed \u00b7 1 failed \u00b7 5 ran',
              marks: [
                { text: '\u2713 format', tone: 'good' },
                { text: '\u2713 types', tone: 'good' },
                { text: '\u2717 tests', tone: 'bad' },
                { text: '\u2713 licences', tone: 'good' },
                { text: '\u22ef integration', tone: 'quiet' },
              ],
            },
            {
              label: 'VERDICTS',
              note: '1 approval \u00b7 1 wants changes',
              marks: [
                { text: '\u2713 jo', tone: 'good' },
                { text: '\u2717 sam', tone: 'bad' },
                { text: '\u00b7 coderabbitai (a bot)', tone: 'quiet' },
              ],
            },
          ],
          facts: [
            { label: 'Branch', value: 'stripe-v15 \u2192 main' },
            { label: 'Repository', value: 'acme/checkout' },
            { label: 'Author', value: 'mujacica \u2014 yours' },
            { label: 'Unresolved', value: '2 conversations', tone: 'warning' },
            { label: 'Files', value: '7, +148 \u2212162' },
            { label: 'Task', value: 'checkout/stripe-v15' },
          ],
          links: [{ title: 'review #418', url: 'https://github.com/acme/checkout/pull/418' }],
        },
      },
    }),
  },
  {
    name: 'an-agent-on-a-sentry-issue',
    about:
      'An agent started on a Sentry issue: where its work came from, under GIT, one click away; its short id clickable where it is said.',
    state: toggleSection(toggleSection(base(), 'files'), 'changes'),
    frame: frame({
      where: {
        repo: '~/src/checkout',
        branch: 'tade/fix-shop-1a',
        base: 'main',
        worktree: '~/.tade/worktrees/checkout-fix-shop-1a',
        path: '/Users/me/.tade/worktrees/checkout-fix-shop-1a',
        links: [
          { title: 'SHOP-1A', url: 'https://acme.sentry.io/issues/4411/' },
          { title: 'trace a1b2c3d4', url: 'https://acme.sentry.io/explore/traces/trace/a1b2/' },
        ],
      },
      linkers: [
        { pattern: '\\bSHOP-[0-9A-Z]{1,10}\\b', url: 'https://acme.sentry.io/issues/?query=$&' },
      ],
      screen: 'Reading what Tade left about SHOP-1A before touching src/refunds.ts',
    }),
  },
]
