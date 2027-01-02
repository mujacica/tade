import {
  ConfigSchema,
  machineNameByDefault,
  neverRead,
  type SettingGroup,
  settingsOf,
} from '@tade/core'
import { settingsPanel } from '../../../src/panels/settings/state.ts'
import { awayFixture } from './away.ts'
import { base, frame, NOW, type Scenario, utcDate } from './fixtures.ts'

// Settings: the categories down the side, one of them open beside them, and
// what the page does as the window narrows.

/** What the Settings panel is shown: a machine set up the way the design was drawn. */
/**
 * Accounts as the page shows them: Pi Durable, the one harness, on its own
 * sign-in — Claude through your Claude Code plan, with some of it used — and a
 * second account added beside it that one project runs as and nobody has
 * signed in to yet.
 */
const ACCOUNTS_SHOWN = [
  {
    harness: 'durable',
    name: null,
    kind: 'subscription' as const,
    canAdd: true,
    why: null,
    status: { signedIn: true, who: 'you@example.com', plan: 'max', problem: null },
    limits: { windows: [{ minutes: 300, used: 34, resetsAt: 1_789_900_000_000 }] },
    models: {
      account: null,
      who: null,
      readAt: NOW - 2 * 3_600_000,
      triedAt: NOW - 2 * 3_600_000,
      problem: null,
      models: ['opus-5-6', 'sonnet-5-6', 'haiku-5-5'].map((id) => ({
        id: `claude-code/claude-${id}`,
        provider: 'claude-code',
        name: id,
      })),
    },
    agents: 3,
    forNewAgents: true,
    canSignIn: true,
  },
  {
    harness: 'durable',
    name: 'work',
    kind: 'subscription' as const,
    canAdd: true,
    why: null,
    status: { signedIn: false, who: null, plan: null, problem: 'not signed in yet' },
    limits: null,
    models: neverRead('work'),
    agents: 0,
    forNewAgents: false,
    // A company repository on the company's sign-in, whatever the machine's is.
    projects: ['infra'],
    canSignIn: true,
  },
]

/**
 * What the Updates page would have read: a Tade behind its remote, a harness
 * that ships with Tade, something Homebrew owns that is behind, something the
 * system owns that nobody can ask about, and a driver's program nothing in
 * use needs. One of every answer the page has to be able to give.
 */
const UPDATES_SHOWN = {
  at: 0,
  asked: true,
  tade: {
    version: '0.1.0',
    from: 'checkout' as const,
    where: '~/src/tade',
    branch: 'main',
    commit: 'f8d73e1',
    install: null,
    newer: 'origin/main is at 1a2b3c4 and this checkout is on f8d73e1',
    cannotTell: null,
    update: { command: 'git -C ~/src/tade pull --ff-only && pnpm install' },
  },
  programs: [
    {
      need: {
        command: 'git',
        title: 'git',
        versionArgs: ['--version'],
        optional: false,
        needed: [
          {
            what: 'Tade',
            why: 'every reading of a project’s state, and every commit an agent makes',
            inUse: true,
          },
        ],
        inUse: true,
      },
      install: {
        manager: 'system' as const,
        name: 'git',
        where: '/usr/bin/git',
        said: 'the system’s own',
      },
      version: '2.39.5',
      latest: null,
      cannotTell: 'cannot ask what is current for the system’s own',
      update: {
        cannot: 'the system updates it — macOS: `xcode-select --install`',
      },
      behind: false,
    },
    {
      need: {
        command: 'restic',
        title: 'restic',
        versionArgs: ['version'],
        optional: true,
        needed: [
          {
            what: 'backups',
            why: 'backing up Tade’s home, encrypted, to a place you name (`tade host backup`)',
            inUse: false,
          },
        ],
        inUse: false,
      },
      install: null,
      version: null,
      latest: null,
      cannotTell: 'it is not on your PATH, so there is nothing here to read a version from',
      update: { cannot: 'nothing on your PATH answers to `restic`' },
      behind: false,
    },
    {
      need: {
        command: 'pi',
        title: 'pi',
        versionArgs: ['--version'],
        optional: false,
        needed: [
          {
            what: 'pi',
            why: 'being the agent: every lane Tade opens for work runs one',
            inUse: true,
          },
        ],
        inUse: true,
      },
      install: {
        manager: 'tade' as const,
        name: '@earendil-works/pi-coding-agent',
        where: '~/src/tade/node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js',
        said: 'shipped with Tade',
        version: '0.85.1',
      },
      version: '0.85.1',
      latest: null,
      cannotTell: 'it comes with Tade, and moves when Tade does',
      update: { cannot: 'it comes with Tade, so updating Tade is what moves it forward' },
      behind: false,
    },
    {
      need: {
        command: 'gh',
        title: 'GitHub CLI',
        versionArgs: ['--version'],
        optional: true,
        needed: [
          {
            what: 'github',
            why: 'finding your GitHub credential, unless a token is in the environment',
            inUse: true,
          },
        ],
        inUse: true,
      },
      install: {
        manager: 'homebrew' as const,
        name: 'gh',
        where: '/opt/homebrew/Cellar/gh/2.62.0/bin/gh',
        said: 'Homebrew',
        brew: 'formula' as const,
      },
      version: '2.62.0',
      latest: '2.65.0',
      cannotTell: null,
      update: { command: 'brew upgrade gh' },
      behind: true,
    },
  ],
}

/**
 * The rows as a Mac reads them, wherever the goldens are drawn: an unnamed
 * machine is called for its kind (`machineNameByDefault`), which is `laptop`
 * on a Mac and `server` on the Linux CI runs on — so the drawing would
 * otherwise depend on the machine it was drawn on.
 */
function onTheLaptop(groups: SettingGroup[]): SettingGroup[] {
  const laptop = machineNameByDefault('darwin')
  return groups.map((group) => ({
    ...group,
    settings: group.settings.map((setting) =>
      setting.path !== 'machine.name'
        ? setting
        : {
            ...setting,
            fallback: laptop,
            type:
              setting.type.kind === 'text'
                ? { ...setting.type, placeholder: laptop }
                : setting.type,
          },
    ),
  }))
}

/** `server`: drawn on a Tade Server, where the rows only a server reads are (`drawnHere`). */
function settingsFacts(
  intake: Record<string, unknown> = {},
  web: Record<string, unknown> = {},
  server = false,
) {
  const config = ConfigSchema.parse({
    agents: { keep_awake: true },
    projects: {
      checkout: { root: '~/src/checkout', push: 'never', budget: { usd_per_day: 5 } },
      search: { root: '~/src/search', push: 'never', checks: { before: 'off' } },
      infra: { root: '~/src/infra' },
    },
    surfaces: {
      intake,
      web: { attention: { budget: 6, quiet: '22:00-07:00' }, ...web },
    },
  })
  return {
    settings: onTheLaptop(settingsOf(config, [], {}, null, server)),
    accounts: ACCOUNTS_SHOWN,
    configPath: '~/.tade/config.yaml',
    releases: true,
    budgetWarnings: 1,
  }
}

/** Two projects sharing a group's answers, one of them with an answer of its own over it. */
function groupFacts() {
  const config = ConfigSchema.parse({
    projects: {
      checkout: { root: '~/src/checkout', group: 'client-a', push: 'never', sync: 'off' },
      search: { root: '~/src/search', group: 'client-a' },
      infra: { root: '~/src/infra' },
    },
    groups: {
      'client-a': {
        title: 'Client A',
        push: 'branch',
        sync: 'off',
        budget: { usd_per_day: 20 },
        checks: { full: 'per-task' },
      },
    },
  })
  return { ...settingsFacts(), budgetWarnings: 0, settings: onTheLaptop(settingsOf(config)) }
}

/** The away view as the Away page of Settings is handed it: on, with one phone paired. */
function awayOn() {
  const fixture = awayFixture()
  return { ...fixture, devices: fixture.devices.slice(0, 1) }
}

/** A project linked to a company's account, and what its agents reached for outside it. */
function reachedFacts() {
  const config = ConfigSchema.parse({
    accounts: { northwind: { harness: 'durable' } },
    projects: {
      checkout: { root: '~/src/checkout', links: [{ account: 'northwind' }] },
      search: { root: '~/src/search' },
    },
  })
  const report = (name: string, program: string, path: string, at: number, blocked = false) => ({
    task: 'checkout/retry-stripe',
    place: 'project',
    name,
    program,
    path,
    blocked,
    at: NOW - at * 60_000,
  })
  return {
    ...settingsFacts(),
    settings: onTheLaptop(settingsOf(config)),
    folderReports: [
      report('search', 'rg', '/Users/you/src/search/src/index.ts', 4),
      report("Tade's own files", 'cat', '/Users/you/.tade/config.yaml', 31),
    ],
  }
}

/** A group kept apart, with an account of its own and one it may be given (#77). */
function companyFacts() {
  return {
    ...groupFacts(),
    groupShown: {
      group: 'client-a',
      title: 'Client A',
      company: true,
      owns: [{ account: 'client-a-max', name: 'client-a-max' }],
      offers: [
        { account: 'spare', name: 'spare', off: '' },
        {
          account: 'default',
          name: 'your own sign-in',
          off: 'it may see every project, which a company’s account may not',
        },
      ],
      several: true,
    },
  }
}

/** A project with two links, as Settings › Projects lists them under its name (#95). */
function linkFacts() {
  return {
    ...reachedFacts(),
    folderReports: null,
    projectLinks: {
      project: 'checkout',
      links: [
        {
          row: 1,
          account: 'northwind',
          model: 'claude-opus-5-6',
          thinking: 'high',
          work: 'Heavy work',
          takes: 'always',
          off: '',
        },
        {
          row: 2,
          account: 'default',
          model: '',
          thinking: '',
          work: 'every kind of work',
          takes: 'when the plans before it are full',
          off: '',
        },
      ],
      offers: [
        { account: 'spare', off: '' },
        { account: 'acme', off: 'Acme’s: never carries another company’s' },
      ],
    },
  }
}

const bumpFacts = {
  ...settingsFacts(),
  bumpHistory: {
    counts: { repeated_failure: 1, jev_circles: 2 },
    recent: [
      {
        seq: 20,
        task: 'checkout/retry-stripe',
        detector: 'repeated_failure',
        at: NOW - 26 * 60_000,
        fromModel: 'openrouter/mistral-small',
        toModel: 'openrouter/sol',
      },
    ],
  },
}

export const SETTINGS_SCREENS: Scenario[] = [
  {
    name: 'settings-task-size-bumps',
    about: 'Automatic task size bumps: detector switches, editable thresholds and recorded fires.',
    state: { ...base(), panel: { ...settingsPanel('task-bumps'), row: 31 } },
    frame: frame({ panel: bumpFacts }),
  },
  {
    name: 'settings-task-size-bump-history',
    about: 'Recent task size bumps: the task, both models, the detector and when it happened.',
    state: { ...base(), panel: { ...settingsPanel('task-bumps'), scroll: 132, following: false } },
    frame: frame({ panel: bumpFacts }),
  },
  {
    name: 'settings',
    about:
      'Settings over the window: five groups down the side, each with what it says now; a ' +
      'summary card with the safety rows on it; a ● beside anything not at its default, and ' +
      'which projects answer differently, beside the machine’s own value.',
    state: { ...base(), panel: { ...settingsPanel('how-agents-work'), row: 0 } },
    frame: frame({ panel: settingsFacts() }),
  },
  {
    name: 'settings-advanced',
    about:
      'A page’s Advanced fold, opened: the rows nobody needs to read past, under their groups.',
    state: {
      ...base(),
      panel: { ...settingsPanel('how-agents-work'), advanced: true, row: 12, scroll: 40 },
    },
    frame: frame({ panel: settingsFacts() }),
  },
  {
    name: 'settings-changed',
    about: 'Changed only (`c`): every row not at its default, wherever each lives, and where.',
    state: { ...base(), panel: { ...settingsPanel('how-agents-work'), changed: true, row: 0 } },
    frame: frame({ panel: settingsFacts() }),
  },
  {
    name: 'settings-detail',
    about:
      'One setting in full (`?`): the machine’s value, every project’s own answer under it, ' +
      'what it means, its default, who may change it, its history and where it is in the file.',
    state: { ...base(), panel: { ...settingsPanel('how-agents-work'), detail: 'agents.push' } },
    frame: frame({
      panel: {
        ...settingsFacts(),
        settingHistory: [
          {
            at: '2026-12-21T10:00:00.000Z',
            path: 'projects.search.push',
            by: 'orchestrator',
            was: '',
            now: 'never',
            said: 'never push search',
          },
        ],
      },
    }),
  },
  {
    name: 'settings-nothing-found',
    about: 'A search nothing answers: it says so, and offers to ask Tade in the words typed.',
    state: {
      ...base(),
      panel: { ...settingsPanel('how-agents-work', 'dark theme'), row: 0 },
    },
    frame: frame({ panel: settingsFacts() }),
  },
  {
    name: 'settings-projects',
    about:
      'One project at a time: which project you are configuring along the top, the way the ' +
      'projects along the top of the window are chosen, and then everything that project answers ' +
      'for itself — where it is, what it is called, what its agents push, what it checks before ' +
      'they do, and what it may spend a day.',
    state: { ...base(), panel: { ...settingsPanel('projects', '', 'search'), row: 4 } },
    frame: frame({ panel: settingsFacts() }),
  },
  {
    name: 'settings-project-reached-outside',
    about:
      'A linked project’s Other folders, and under it what its agents reached for outside it — ' +
      'whose, by what and where — each with Allow, and Block while it is only reported.',
    state: {
      ...base(),
      panel: {
        ...settingsPanel('projects', '', 'checkout'),
        scroll: 46,
        following: false,
      },
    },
    frame: frame({ panel: reachedFacts() }),
  },
  {
    name: 'settings-project-links',
    about:
      'A project’s links under its name, as away’s project page lists them: each account with ' +
      'the model and thinking it names and the work it is for, Change and Remove — its only ' +
      'one says so rather than Remove — then the accounts it could add, or why not.',
    state: { ...base(), panel: { ...settingsPanel('projects', '', 'checkout'), row: 1 } },
    frame: frame({ panel: linkFacts() }),
  },
  {
    name: 'settings-project-in-a-group',
    about:
      'A project in a group: beside each value who gives it — this project, its group or this ' +
      'machine — and, for the row you are on, how to give its own answer up for the group’s.',
    state: { ...base(), panel: { ...settingsPanel('projects', '', 'checkout'), row: 6 } },
    frame: frame({ panel: groupFacts() }),
  },
  {
    name: 'settings-project-groups',
    about:
      'What several projects share, set once: which projects are in the group, each with what ' +
      'putting it in or taking it out would change, and then the group’s own answers.',
    state: { ...base(), panel: { ...settingsPanel('project-groups', '', 'client-a'), row: 4 } },
    frame: frame({ panel: groupFacts() }),
  },
  {
    name: 'settings-group-kept-apart',
    about:
      'A group kept apart, under its name, as away’s Groups page has it: the accounts that are ' +
      'its own with Take it away, those it may be given with Give it or why not, and Make it ' +
      'ordinary. Each press says what it would change, and stops, before it is done.',
    state: { ...base(), panel: { ...settingsPanel('project-groups', '', 'client-a'), row: 1 } },
    frame: frame({ panel: companyFacts() }),
  },
  {
    name: 'settings-intake',
    about:
      'One source at a time, the way the Projects page is one project at a time: every source ' +
      'Tade can take work from along the top, the switch every one of them is behind, and then ' +
      'that source’s own answers — whether it accepts, where, from whom, whether a person ' +
      'approves, what it is stamped from and what is said back — with where the guided pages ' +
      'that connect it are, under the switch.',
    state: { ...base(), panel: { ...settingsPanel('intake', '', 'github'), row: 1 } },
    frame: frame({
      panel: {
        ...settingsFacts(
          {
            enabled: true,
            sources: {
              github: {
                accept: true,
                projects: ['checkout'],
                from: ['kim'],
              },
            },
          },
          {},
          true,
        ),
        // Where the guided pages that connect it are, under the switch.
        connect: {
          url: 'http://localhost:7654/connect',
          how: 'here, or from another machine through `ssh -L 7654:localhost:7654`',
        },
      },
    }),
  },
  {
    name: 'settings-searched',
    about:
      'Words rather than a page: every setting that matches them, best first, each saying where ' +
      'it lives — and, under them, Ask Tade.',
    state: { ...base(), panel: { ...settingsPanel('agents', 'how long conversations'), row: 0 } },
    frame: frame({ panel: settingsFacts() }),
  },
  {
    name: 'settings-updates',
    about:
      'Keeping what Tade runs current: which of the programs it shells out to are here, how each ' +
      'got here, what is current, and whether there is a newer Tade — with what reloading costs ' +
      'said before anybody presses it.',
    state: { ...base(), panel: { ...settingsPanel('updates'), row: 0 } },
    frame: frame({ panel: { ...settingsFacts(), updates: UPDATES_SHOWN, running: 2 } }),
  },
  {
    name: 'settings-accounts',
    about:
      'Who agents run as: Pi Durable’s own sign-in, a second account beside it that one project ' +
      'runs as, how much of each plan is used, what can be done to each, and that an agent runs ' +
      'as you whichever it is on.',
    state: { ...base(), panel: { ...settingsPanel('accounts'), row: 0 } },
    frame: frame({ panel: settingsFacts() }),
  },
  {
    name: 'settings-list-open',
    about:
      'A setting whose choices need explaining opens as a list, grouped, with what each needs.',
    state: {
      ...base(),
      panel: {
        ...settingsPanel('orchestrator'),
        row: 3,
        dropdown: { path: 'orchestrator.personality', query: '', index: 0 },
      },
    },
    frame: frame({ panel: settingsFacts() }),
  },
  {
    name: 'settings-away',
    about:
      'The away view’s own group, on a machine nobody has turned it on at: its switch off, ' +
      'who may reach it, the port, the trusted names and the signing key under it, then what a ' +
      'paired device may do as short names under one heading — every one of them on, so ' +
      'turning the first on is the one click — with the restart mark on the ones read when ' +
      'the listener is built.',
    state: { ...base(), panel: { ...settingsPanel('away'), row: 0 } },
    frame: frame({ panel: settingsFacts() }),
  },
  {
    name: 'settings-away-on',
    about:
      'The away view turned on from its own switch, with two ways in drawn under it: this ' +
      'laptop at localhost with Open, Copy and no pairing or passkey, and phones at Tailscale ' +
      'with a QR code, pairing link and passkey; then who may reach it, the port and the paired ' +
      'devices.',
    state: { ...base(), panel: { ...settingsPanel('away'), row: 0 } },
    frame: frame({
      date: utcDate,
      height: 64,
      remote: { on: true, devices: 1 },
      panel: { ...settingsFacts({}, { enabled: true }), away: awayOn() },
    }),
  },
  {
    name: 'settings-with-long-names',
    about:
      'The group with the longest names in it: one column of switches, every name whole or cut ' +
      'with an ellipsis, and what the group is about kept inside the panel.',
    state: { ...base(), panel: { ...settingsPanel('telemetry'), row: 2 } },
    frame: frame({ panel: settingsFacts() }),
  },
  {
    name: 'pointing-at-a-switch',
    about: 'A switch under the pointer: the row lights, and the switch with it.',
    state: {
      ...base(),
      hover: { kind: 'control', id: 'toggle:telemetry.metrics' },
      panel: { ...settingsPanel('telemetry'), row: 0 },
    },
    frame: frame({ panel: settingsFacts() }),
  },
  {
    name: 'settings-on-a-small-terminal',
    about:
      'Settings at 80×24: a narrower list of categories, names cut with an ellipsis, and the ' +
      'restart note as its own mark — nothing runs into anything.',
    state: { ...base(), panel: { ...settingsPanel('telemetry'), row: 1 } },
    frame: frame({ width: 80, height: 24, panel: settingsFacts() }),
  },
  {
    name: 'settings-with-no-room-beside',
    about:
      'Narrower still: where a control cannot fit beside its name it goes under it, indented, ' +
      'which is the one shape that cannot overlap.',
    state: { ...base(), panel: { ...settingsPanel('telemetry'), row: 1 } },
    frame: frame({ width: 56, height: 22, panel: settingsFacts() }),
  },
]
