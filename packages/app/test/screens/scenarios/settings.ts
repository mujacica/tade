import { ConfigSchema, settingsOf } from '@tade/core'
import { blocksFor, codeFor } from '@tade/web'
import { settingsPanel } from '../../../src/panels/settings/state.ts'
import { awayFixture } from './away.ts'
import { base, frame, type Scenario, utcDate } from './fixtures.ts'

// Settings: the categories down the side, one of them open beside them, and
// what the page does as the window narrows.

/** What the Settings panel is shown: a machine set up the way the design was drawn. */
/**
 * Accounts as the page shows them: every harness Tade can run, each on its own
 * sign-in — pi on its providers, Claude Code on your own plan with some of it
 * used and a second account added and not yet signed in to, Codex on its own,
 * ACP with no sign-in of its own because each agent it drives keeps one, Grok
 * Build signed in and saying nothing of who, and OpenCode on its Go plan.
 *
 * All six, in the order `listAccounts` gives them, because that is what the
 * page is: `HARNESS_CHOICES` has six harnesses that are ready, and a screen
 * of this page with some of them left out is a screen that cannot show the
 * one thing it exists to show — that each harness signs in as itself, in its
 * own way.
 */
const ACCOUNTS_SHOWN = [
  {
    harness: 'pi',
    name: null,
    kind: 'subscription' as const,
    canAdd: false,
    why: 'keeps one set of sign-ins, in ~/.pi: its providers are its accounts, and you sign in to them inside pi',
    status: { signedIn: true, who: 'anthropic, openrouter', plan: null, problem: null },
    limits: null,
    agents: 1,
    forNewAgents: true,
    canSignIn: true,
  },
  {
    harness: 'claude-code',
    name: null,
    kind: 'subscription' as const,
    canAdd: true,
    why: null,
    status: { signedIn: true, who: 'you@example.com', plan: 'max', problem: null },
    limits: { windows: [{ minutes: 300, used: 34, resetsAt: 1_789_900_000_000 }] },
    agents: 2,
    forNewAgents: true,
    canSignIn: true,
  },
  {
    harness: 'claude-code',
    name: 'work',
    kind: 'subscription' as const,
    canAdd: true,
    why: null,
    status: { signedIn: false, who: null, plan: null, problem: 'not signed in yet' },
    limits: null,
    agents: 0,
    forNewAgents: false,
    // A company repository on the company's sign-in, whatever the machine's is.
    projects: ['infra'],
    canSignIn: true,
  },
  {
    harness: 'codex',
    name: null,
    kind: 'subscription' as const,
    canAdd: true,
    why: null,
    status: { signedIn: true, who: 'you@example.com', plan: 'pro', problem: null },
    // No window to show yet, and that is Codex rather than a gap in the
    // fixture: it says how much of its plan is gone as a turn ends, so an
    // account none of whose agents has worked has no number to give -- see
    // `spend.limits: 'while-working'` on the Codex adapter.
    limits: null,
    agents: 1,
    forNewAgents: true,
    canSignIn: true,
  },
  {
    harness: 'acp',
    name: null,
    kind: 'subscription' as const,
    canAdd: false,
    why: 'runs each agent as it is signed in on this machine: its accounts are the agent’s own, in its own folders',
    // What the ACP adapter's `account()` always says: there is nobody to be
    // signed in as here, and the agent asks in its own lane.
    status: {
      signedIn: false,
      who: null,
      plan: null,
      problem:
        'each agent keeps its own sign-in, and asks for it in its lane when a session starts',
    },
    limits: null,
    agents: 1,
    forNewAgents: true,
    canSignIn: false,
  },
  {
    harness: 'grok',
    name: null,
    kind: 'subscription' as const,
    canAdd: true,
    why: null,
    // Grok says whether it is signed in and never who, so nothing is said of who.
    status: { signedIn: true, who: null, plan: null, problem: null },
    // And how much of a plan is used only inside its own terminal.
    limits: null,
    agents: 1,
    forNewAgents: true,
    canSignIn: true,
  },
  {
    harness: 'opencode',
    name: null,
    kind: 'subscription' as const,
    canAdd: true,
    why: null,
    status: { signedIn: true, who: null, plan: 'OpenCode Go', problem: null },
    // The Go plan's five-hour window, as OpenCode answers it when asked.
    limits: { windows: [{ minutes: 300, used: 12, resetsAt: 1_789_900_000_000 }] },
    agents: 1,
    forNewAgents: true,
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
        command: 'tmux',
        title: 'tmux',
        versionArgs: ['-V'],
        optional: false,
        needed: [
          {
            what: 'the tmux driver',
            why: 'holding every lane, so agents go on working after Tade closes',
            inUse: false,
          },
        ],
        inUse: false,
      },
      install: null,
      version: null,
      latest: null,
      cannotTell: 'it is not on your PATH, so there is nothing here to read a version from',
      update: { cannot: 'nothing on your PATH answers to `tmux`' },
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

function settingsFacts(intake: Record<string, unknown> = {}, web: Record<string, unknown> = {}) {
  const config = ConfigSchema.parse({
    projects: {
      checkout: { root: '~/src/checkout', budget: { usd_per_day: 5 } },
      search: { root: '~/src/search' },
      infra: { root: '~/src/infra' },
    },
    surfaces: {
      voice: {
        mic: { device: 'MacBook Pro Microphone' },
        attention: { budget: 6, quiet: '22:00-07:00' },
      },
      intake,
      web,
    },
  })
  return {
    settings: settingsOf(config),
    accounts: ACCOUNTS_SHOWN,
    configPath: '~/.tade/config.yaml',
    releases: true,
    budgetWarnings: 1,
  }
}

/** The away view as the Away page of Settings is handed it: on, on this machine, one phone paired. */
function awayOn() {
  const url = 'http://localhost:7654/pair#t=Qp3vNn1bXg7kQ2mPvR4tLz8'
  const code = codeFor(url)
  const fixture = awayFixture()
  return {
    ...fixture,
    ticket: { url, secondsLeft: 84 },
    code: code === null ? [] : blocksFor(code),
    devices: fixture.devices.slice(0, 1),
  }
}

export const SETTINGS_SCREENS: Scenario[] = [
  {
    name: 'settings',
    about: 'Settings over the window: categories down the side, real controls on the right.',
    state: { ...base(), panel: { ...settingsPanel('voice'), row: 0 } },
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
        ...settingsFacts({
          enabled: true,
          sources: {
            github: {
              accept: true,
              projects: ['checkout'],
              from: ['kim'],
              template: 'github-bug',
            },
          },
        }),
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
      'Words rather than a category: every setting that matches them, whatever page each lives ' +
      'on, with the project named on the rows that are one project’s own.',
    state: { ...base(), panel: { ...settingsPanel('agents', 'push'), row: 1 } },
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
      "Who each harness's agents run as, for all six: each harness's own sign-in, a second " +
      'Claude Code account beside it that one project runs as, ACP leaving sign-in to each ' +
      'agent it drives, how much of each plan is used, what can be done to each, and that an ' +
      'agent runs as you whichever it is on.',
    state: { ...base(), panel: { ...settingsPanel('accounts'), row: 0 } },
    // Tall enough for all six harnesses at once: at the window's usual 34 rows
    // the page scrolls after the fourth, and the picture is of the page whole.
    frame: frame({ panel: settingsFacts(), height: 55 }),
  },
  {
    name: 'settings-list-open',
    about:
      'A setting whose choices need explaining opens as a list, grouped, with what each needs.',
    state: {
      ...base(),
      panel: {
        ...settingsPanel('voice'),
        row: 2,
        dropdown: { path: 'surfaces.voice.stt.driver', query: '', index: 0 },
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
      'The away view turned on from its own switch, and what it is for drawn under it: the ' +
      'code, the link to open on this machine with Open and Copy beside it, and every device ' +
      'with a chip per grant — then ' +
      'who may reach it, the port and what a paired device may do, as names under one heading, ' +
      'each on, each still nothing until a device is granted it, and none waiting for Tade to ' +
      'start again.',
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
  {
    name: 'choosing-the-talk-key',
    about: 'Pressing a key to talk with, and being told what it would take away.',
    state: {
      ...base(),
      panel: {
        ...settingsPanel('voice'),
        capture: { path: 'surfaces.voice.talk.key', key: 'ctrl+r' },
      },
    },
    frame: frame({ panel: settingsFacts() }),
  },
]
