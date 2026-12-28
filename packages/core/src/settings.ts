import { ORG_MONTH_USD, PERSON_DAY_USD } from './boxes.ts'
import {
  CLOSE_WHEN_DONE_MEANS,
  CLOSE_WHEN_DONE_SAID,
  CLOSE_WHEN_DONE_WORDS,
} from './close-when-done.ts'
import {
  AGENT_WORKSPACES,
  COMMIT_RULES,
  type Config,
  THINKING_LEVELS,
  type ThinkingLevel,
} from './config.ts'
import { GIVE_WAY_DEFAULT, GIVE_WAY_MAX, GIVE_WAY_MEANS } from './give-way.ts'
import { machineNameByDefault } from './machine-name.ts'
import {
  NO_ATTRIBUTION_MEANS,
  NO_ATTRIBUTION_SAID,
  NO_ATTRIBUTION_SHORT,
  NO_ATTRIBUTION_WORDS,
} from './no-attribution.ts'
import { PUSH_BY_DEFAULT, PUSH_MODES, pushDefault } from './project.ts'
import { KEYS_AND_AGENTS, SEEN_BY_AGENTS } from './secrets.ts'
import { awayGroup } from './settings-away.ts'
import { bumpGroup } from './settings-bump.ts'
import { withDecimals } from './settings-decimals.ts'
import { drawnHere, marked, NUMBER_MODIFIERS, SHARED_TITLES } from './settings-groups.ts'
import { intakeGroup } from './settings-intake.ts'
import { keepGroup } from './settings-keep.ts'
import { modelsGroup } from './settings-models.ts'
import { numberFrom, numberWanted } from './settings-numbers.ts'
import { serverHeldRow } from './settings-opened.ts'
import { orchestratorGroup } from './settings-orchestrator.ts'
import { projectGroups } from './settings-projects.ts'
import { queueGroup } from './settings-queue.ts'
import { sharesGroup } from './settings-shares.ts'
import { findableBy, KEY_BINDINGS, settingFound, settingLabel, stepped } from './settings-shown.ts'
import type { SettingValue } from './settings-values.ts'
import { windowGroup } from './settings-window.ts'
import { KEEP_AWAKE_MEANS } from './sleep.ts'
import { UNATTENDED_TURNS_DEFAULT, UNATTENDED_TURNS_MEANS } from './waits.ts'

export { rowToAdd } from './settings-models.ts'
export { applySetting, type SettingValue } from './settings-values.ts'
export { findableBy, KEY_BINDINGS, settingFound, settingLabel, stepped }

// The settings a person actually changes, and what each one means.
//
// The config schema is the authority on what is *valid*; this is the authority
// on what is worth being shown a list of. Not every key belongs here — a
// setting nobody has ever wanted to change is noise in a menu — and the ones
// that do need a sentence saying what happens if you change them, because the
// answer is rarely guessable from the key's name.
//
// Pure: a config in, a described list out. What it takes to write one back is
// the caller's business.

export type SettingKind =
  | {
      kind: 'choice'
      options: readonly string[]
      /** Show as a list you open, even when it is short: its options need explaining. */
      list?: boolean
      /** For a list: the heading each option sits under, and a note beside it. */
      about?: Readonly<Record<string, { group: string; note: string; label?: string }>>
      /**
       * What limits the options — e.g. a model id whose catalog entry supports
       * only these thinking levels. When set, any non-empty value outside
       * `options` is refused by `parseSetting`, naming this and the options it has.
       */
      only?: string
    }
  | {
      kind: 'text'
      placeholder: string
      /** What its button says on a page, where typing it makes something rather than changes it. */
      press?: string
      /**
       * Read back as pairs — `tade=tade-app, web=web-a+web-b` — for a setting
       * whose reader wants a map rather than a line of text.
       */
      pairs?: boolean
      /**
       * The extension whose own setup page fills this in, a row per name: in
       * the window the row opens that page rather than a line, so one key has
       * one editor there. `tade config` in a terminal has no such page and
       * still takes it typed, as `pairs` reads it.
       */
      setUpIn?: string
      /**
       * Read back as a list — `studio.ts.net tunnel.example.com`, spaces or
       * commas between — for a setting the schema holds as one, drawn the
       * same way with spaces between. A list row without it hands the schema
       * a line of text, and every save of it was refused.
       */
      list?: boolean
    }
  | {
      kind: 'number'
      /** Said after the value: `an hour, at most`. */
      unit?: string
      /** A share of something, 0 to 1, rather than a whole number above zero. */
      fraction?: boolean
      /** Takes a fraction of its unit — $12.50 — as its schema says (`withDecimals`). */
      decimals?: boolean
      /**
       * The lowest the arrows go, which is 1 unless said: for most counts
       * nought is not a value. Where it means "off" — `agents.give_way` —
       * the arrows have to be able to get back to it, and the row takes it
       * typed (`numberFrom`).
       */
      from?: number
    }
  /** A span of the day, `22:00-07:00`, shown as two times. */
  | { kind: 'hours' }
  | {
      kind: 'flag'
      /** What on and off are called, and turning it either way, where a switch is not what it is. */
      words?: { on: string; off: string; turnOn: string; turnOff: string }
    }
  /** A key or combination, chosen by pressing it. */
  | { kind: 'key'; printable?: boolean }
  /**
   * A model from one harness's catalog, as `provider/id`. Which harness is
   * part of the question: a model is chosen per harness and never handed
   * across, so a list is only ever the models `harness` itself runs.
   */
  /** `account`: whose models, where not the one the machine's new agents run as; null is the own sign-in. */
  | { kind: 'model'; harness: string; account?: string | null }
  /**
   * Something done rather than a value kept, by writing it empty: a group removed, a
   * project's answers cleared. `press` is its button, `sure` what is asked before it
   * is done (empty where once is enough).
   */
  | { kind: 'act'; press: string; sure: string }

export interface Setting {
  /** Dotted path into the config, which is also how it is written back. */
  path: string
  title: string
  /** What changing it does, in one sentence. */
  means: string
  /** The page's line under the row you are on, where `means` would run past it; `means` is still what search and `tade config` read. */
  short?: string
  /** The heading the page draws this row under, on a page with more than one kind of row. */
  section?: string
  /** What it is now, as text. Empty when nothing is set. */
  value: string
  /** What happens when nothing is set. */
  fallback: string
  type: SettingKind
  /** Whether a change takes effect at once; one that waits for a restart says so, honestly. */
  live: boolean
  /**
   * Other words that should find it, for what its title and `means` do not
   * happen to say. They find it on the panel and never name it: a search word
   * is a synonym, and a synonym is an ordinary word (`wordsFor`).
   */
  keywords?: readonly string[]
  /**
   * What a person says to name it when they do not say its title: each a
   * phrase no ordinary sentence of theirs says (`wordsFor`, held by the
   * audit in `reach-words.test.ts`). A line saying one of these is their say-so for
   * changing it, so a word goes here only if it says *this* setting.
   */
  saidAs?: readonly string[]
  /**
   * Words that name it when a line says every one of a set, in any order:
   * "github … template", "my phone … offline" — where each word alone is
   * ordinary and both together are only this setting (`wordsTogether`).
   */
  saidTogether?: readonly (readonly string[])[]
  /**
   * What this setting is one of, where a group holds the same settings over
   * and over (`SettingGroup.scoped`): a project's name, an intake source's id.
   * The title is then the setting's own — `Brief`, not `checkout brief` — and
   * a page showing one scope at a time says which once, at the top. Whoever
   * draws a list *across* scopes says which per row (`settingLabel`), because
   * three rows called `Brief` are three rows nobody can tell apart.
   */
  scope?: string
  /**
   * Who answers a project's row now, and who would if the project said nothing: `this
   * project`, `the Client A group`, `this machine`. Only where there are project groups.
   */
  answered?: { by: string; under: string; from: 'project' | 'group' | 'machine' | 'default' }
  /** What changing it would do, a line each, drawn with it so nobody presses it to find out. */
  says?: { name: string; lines: readonly string[] }
  /**
   * Behind its group's one fold, `Advanced · n`: never changed in three months
   * and rarely worth reading past (`ADVANCED`). Search still finds it.
   */
  advanced?: boolean
  /**
   * Guards what agents may do or what leaves the machine, so its state is on
   * its group's summary card whatever else is folded (`SAFETY`).
   */
  safety?: boolean
  /** Read only by a Tade Server, so drawn only on one (`drawnHere`). */
  serverOnly?: boolean
}

/** A credential something asked for, as Settings offers a field for it. */
export interface SecretRow {
  /** The setting it is: `extensions.jev.key`. */
  path: string
  /** What to call it: `Jev API key`. */
  title: string
  means: string
  /** What is written down now, as it is written: a key is drawn as itself. */
  value: string
  /** Where the one that is used comes from (`$TYPESAFE_API_KEY`), or null when there is none. */
  from: string | null
  placeholder?: string
  /** The environment variables it is read from first, for saying which wins. */
  variables?: readonly string[]
}

export interface SettingGroup {
  /** Stable name, for finding a group rather than reading its title. */
  id: string
  title: string
  /** One sentence under the title: what the group is about. */
  about: string
  /** Other words that should find this group and everything in it. */
  keywords?: readonly string[]
  settings: Setting[]
  /**
   * The scopes its rows are one of, in order — shown one at a time behind a
   * selector led by `word`, with `none` said where there are none. A row with
   * no scope is the group's own, and on every one of them.
   */
  scoped?: { word: string; scopes: readonly { id: string; title: string }[]; none: string }
  /**
   * Changed on the keys sheet (F1) rather than on a page of Settings: where
   * keys are looked for. Never drawn as a page of its own, and still found by
   * every search, `tade config` and the orchestrator, through the same write.
   */
  keysSheet?: true
}

/**
 * Everything worth putting in front of somebody, grouped as they think of it.
 *
 * `secrets` are the credentials whatever is loaded has asked for — an
 * extension's key, a forge's token. They are settings like any other, in the
 * config like any other: what is special about them is only that an extension
 * declares them rather than this table naming them.
 *
 * `levels` is how hard each harness can be told to think, by harness id, as
 * each declares it: offering a level the harness does not have is offering a
 * choice that is quietly taken away — pi thinks at `off`, Claude Code does
 * not. A harness nobody said anything about is offered all of them, as it
 * always was.
 */
export function settingsOf(
  config: Config,
  secrets: readonly SecretRow[] = [],
  levels: Readonly<Record<string, readonly ThinkingLevel[]>> = {},
  /** What keeps this window open where something does (`keptByService`): said where it matters. */
  keptBy: string | null = null,
  /**
   * Whether every agent here starts in a box (a Tade Server's held Tade), on a
   * branch of its own — which is also whether this is a server, and so whether
   * the rows only a server reads are drawn (`drawnHere`).
   */
  boxed = false,
  /** Supported thinking levels per model id (`provider/id`), from the harness's model catalog. */
  modelLevels?: Readonly<Record<string, readonly ThinkingLevel[]>>,
): SettingGroup[] {
  const voice = config.surfaces.voice
  // `…/ggml-base.en.bin` is the base.en model: the name people know it by.
  const whisperModel =
    voice.stt.model
      ?.split('/')
      .at(-1)
      ?.replace(/^ggml-/, '')
      .replace(/\.bin$/, '') ?? 'base.en'
  // Each side of the model question asks its own harness, and says which.
  const thinkerHarness = config.orchestrator.harness
  const thinksAt = (harness: string): readonly ThinkingLevel[] => levels[harness] ?? THINKING_LEVELS
  // The Sentry extension's own settings, shown beside the reporting ones:
  // where Tade sends its trouble and where it reads it back are one decision,
  // and looking for “Sentry” should not end in two different panels.
  const sentry: Readonly<Record<string, unknown>> = config.extensions.sentry ?? {}
  const sentryText = (key: string): string =>
    typeof sentry[key] === 'string' ? (sentry[key] as string) : ''
  const groups = withDecimals([
    {
      id: 'agents',
      title: 'Agents',
      about:
        'Where agents work, what they commit, what they push, when they have to ask before they act, what this machine may spend on them in a day, and what happens to them when Tade closes.',
      keywords: ['approval', 'approvals', 'ask', 'permission', 'policy', 'bypass'],
      settings: [
        {
          path: 'agents.workspace',
          saidAs: ['where agents work'],
          title: SHARED_TITLES['agents.workspace'],
          means: 'checkout: all in the project’s own checkout at once; worktree: one each',
          value: config.agents.workspace,
          fallback: 'checkout',
          type: { kind: 'choice', options: [...AGENT_WORKSPACES] },
          live: true,
        },
        {
          path: 'agents.commit',
          saidAs: [
            'when agents commit',
            'commit rule',
            'agents commit',
            'commit as they go',
            'commit when done',
          ],
          title: 'When agents commit',
          means:
            'own-files: its own files; when-done: everything; as-you-go: small ones; never: you',
          value: config.agents.commit,
          fallback: 'own-files',
          type: { kind: 'choice', options: [...COMMIT_RULES] },
          live: true,
        },
        {
          // The machine's answer, which every project that has not given its
          // own follows (`projects.<name>.push`). Empty is a value here and
          // not a hole: it hands the question to the workspace, which answers
          // it differently in each (`PUSH_BY_DEFAULT`), and it is the only way
          // back to that after somebody has chosen a mode.
          path: 'agents.push',
          saidAs: ['what agents push', 'agents push', 'push mode', 'branch-and-review'],
          title: SHARED_TITLES['agents.push'],
          means: `never: nothing leaves the machine; branch: the branch they are on; branch-and-review: their own branch, with a review opened on it. Unset follows where agents work — ${PUSH_BY_DEFAULT}`,
          value: config.agents.push ?? '',
          // The resolved word rather than the rule, because this is read in a
          // field a line wide and in `tade config`'s padded listing: the rule
          // is in `means` above, and what it comes to here is what the machine
          // says about where its agents work.
          fallback: pushDefault(config.agents.workspace),
          type: { kind: 'choice', options: ['', ...PUSH_MODES] },
          live: true,
          keywords: ['push', 'pushing', 'remote', 'review', 'pull request'],
        },
        {
          // One setting about agents, on the page about agents. It had a
          // top-level menu item of its own holding this one row, which is how
          // a menu of seventeen items comes to exist: the question it answers
          // — when an agent has to ask before it acts — is asked by somebody
          // already reading what agents may do.
          path: 'approvals.mode',
          // `Approvals` is the section's own name, which names nothing alone.
          saidAs: ['approvals mode', 'approval mode', 'approvals to policy', 'approvals to bypass'],
          title: 'Approvals',
          means: 'bypass never interrupts; policy holds risky commands until you answer',
          value: config.approvals.mode,
          fallback: 'bypass',
          type: { kind: 'choice', options: ['bypass', 'policy'] },
          live: false,
          keywords: ['approval', 'approvals', 'ask', 'permission', 'policy', 'bypass', 'gate'],
        },
        // Both ends of a Tade Server's lent tools (`settings-opened.ts`).
        serverHeldRow(config),
        {
          // A Tade Server's (`boxes.ts`): read at each box's start, so the
          // server need not restart, but a box already running keeps the list
          // it started with — said here, where somebody is changing it.
          // `never` to the orchestrator with the rest of `boxes`.
          path: 'boxes.allow',
          title: 'What a server’s boxes may reach',
          means:
            'host:port tunnels every box on a Tade Server may open beside its route’s own, as github.com:443 registry.npmjs.org:443 — what every agent there may reach. A box takes the list it starts with: one already running keeps its own until it is restarted',
          short: 'tunnels every box may open, as github.com:443; a running box keeps its own',
          value: config.boxes.allow.join(' '),
          fallback: 'none',
          type: {
            kind: 'text',
            placeholder: 'github.com:443 registry.npmjs.org:443',
            list: true,
          },
          live: true,
          keywords: ['box', 'boxes', 'egress', 'proxy', 'tunnel', 'allowlist', 'github', 'npm'],
        },
        {
          // Read at each new agent box's start (`server-tade.ts`); a box keeps
          // the limits it started with. `never` with the rest of `boxes`: one box's
          // share of the machine is everybody's to decide, not a model's.
          path: 'boxes.limits.cpus',
          title: 'CPUs for each server box',
          means:
            'the CPU quota of each new agent box on a Tade Server; ipax sets boxes.limits.cpus: 4 beside boxes.limits.memory: 8. A box keeps the limits it started with',
          short: 'CPUs each new agent box may use; a running box keeps its own',
          value: String(config.boxes.limits.cpus),
          fallback: '2',
          type: { kind: 'number', unit: 'CPUs' },
          live: true,
          keywords: ['box', 'boxes', 'cpu', 'cpus', 'quota', 'limit', 'resources', 'ipax'],
        },
        {
          path: 'boxes.limits.memory',
          title: 'Memory for each server box',
          means:
            'the memory of each new agent box on a Tade Server, in GiB; ipax sets boxes.limits.memory: 8 beside boxes.limits.cpus: 4. gVisor swap stays off, and a box keeps the limits it started with',
          short: 'GiB each new agent box may use; gVisor swap stays off',
          value: String(config.boxes.limits.memory),
          fallback: '6',
          type: { kind: 'number', unit: 'GiB' },
          live: true,
          keywords: ['box', 'boxes', 'memory', 'ram', 'gib', 'limit', 'resources', 'swap', 'ipax'],
        },
        {
          // A Tade Server's (`boxes.ts`): read at every preview's opening and
          // request, so it holds at once. `never` to the orchestrator with the
          // rest of `boxes`: it changes where Tade serves what a box made.
          path: 'boxes.previews',
          title: 'Where a server’s previews are served',
          means:
            'a name every preview of a port in a box is served under, as <id>.preview.example.com, behind the desk’s sign-in. Its wildcard must reach the server: a DNS record and a tunnel or Caddy route for *.<name>. Empty is no previews',
          short: 'previews are served at <id>.<this name>; empty is none',
          value: config.boxes.previews,
          fallback: 'none',
          type: { kind: 'text', placeholder: 'preview.example.com' },
          live: true,
          keywords: [
            'preview',
            'previews',
            'dev server',
            'port',
            'url',
            'box',
            'boxes',
            'wildcard',
          ],
        },
        {
          // A Tade Server's (`boxes.ts`): read at each box's placing, so it
          // holds at once. `never` to the orchestrator with the rest of
          // `boxes`: it spends money your own machines would not.
          path: 'boxes.burst.allowed',
          title: 'Let a server’s boxes burst to hosted nodes',
          means:
            'whether a box may go to a hosted node billed by use when every node on your own hardware is full or unfit, up to the monthly budget below. Off, a box waits for one of yours',
          short: 'a box may go to a node billed by use when all of yours are full',
          value: String(config.boxes.burst.allowed),
          fallback: 'false',
          type: { kind: 'flag' },
          live: true,
          keywords: ['burst', 'hosted', 'cloud', 'node', 'nodes', 'box', 'boxes', 'spend'],
        },
        {
          path: 'boxes.burst.month_usd',
          title: 'Hosted burst budget a month',
          means:
            'the most hosted nodes may cost in a UTC month, in dollars; once it is spent no box goes to one until the month turns',
          short: 'dollars hosted nodes may cost in a UTC month',
          value: String(config.boxes.burst.month_usd),
          fallback: '0',
          type: { kind: 'number', unit: 'dollars a month', from: 0 },
          live: true,
          keywords: ['burst', 'budget', 'hosted', 'cloud', 'money', 'dollars', 'box', 'boxes'],
        },
        {
          // A Tade Server's (`boxes.ts`): handed to every node on its next
          // report, so it holds within seconds. `never` to the orchestrator
          // with the rest of `boxes`: raising it spends more of your money.
          path: 'boxes.budgets.person_day_usd',
          title: 'What one person may spend a day',
          means:
            'the most one person’s agents on a Tade Server may spend on models in a UTC day, in dollars, every node together; past it their calls are refused until the day turns',
          short: 'dollars one person’s agents may spend in a UTC day',
          value: String(config.boxes.budgets.person_day_usd),
          fallback: String(PERSON_DAY_USD),
          type: { kind: 'number', unit: 'dollars a day' },
          live: true,
          keywords: [
            'budget',
            'person',
            'daily',
            'day',
            'limit',
            'money',
            'dollars',
            'team',
            'box',
          ],
        },
        {
          path: 'boxes.budgets.month_usd',
          title: 'What a server may spend a month',
          means:
            'the most every agent on a Tade Server may spend on models in a UTC month, in dollars, every node and person together; past it every call is refused until the month turns',
          short: 'dollars every agent may spend in a UTC month',
          value: String(config.boxes.budgets.month_usd),
          fallback: String(ORG_MONTH_USD),
          type: { kind: 'number', unit: 'dollars a month' },
          live: true,
          keywords: [
            'budget',
            'monthly',
            'month',
            'limit',
            'money',
            'dollars',
            'team',
            'org',
            'box',
          ],
        },
        {
          // A Tade Server's (`boxes.ts`), beside the day and the month: one
          // turn's usage rows folded by the node's proxy. Empty is null, off;
          // a number is a ceiling somebody chose, never a default cap.
          path: 'boxes.budgets.turn_usd',
          title: 'What one turn may spend',
          means:
            'the most one agent turn on a Tade Server may spend on models, in dollars, folded from the journal’s usage rows; past it the turn’s next call is refused. Empty is off',
          short: 'dollars one turn may spend, empty for no ceiling',
          value:
            config.boxes.budgets.turn_usd === null ? '' : String(config.boxes.budgets.turn_usd),
          fallback: 'off',
          type: { kind: 'number', unit: 'dollars a turn' },
          live: true,
          keywords: ['budget', 'turn', 'ceiling', 'limit', 'money', 'dollars', 'team', 'box'],
        },
        {
          path: 'agents.instructions',
          saidAs: ['rules for every agent', 'agent instructions', 'instructions for every agent'],
          title: 'Rules for every agent',
          means: 'told to each agent as it starts, in your words',
          value: config.agents.instructions ?? '',
          fallback: '',
          type: { kind: 'text', placeholder: 'run pnpm check before committing' },
          live: true,
        },
        {
          path: 'agents.close_when_done',
          saidAs: CLOSE_WHEN_DONE_SAID,
          title: SHARED_TITLES['agents.close_when_done'],
          means: CLOSE_WHEN_DONE_MEANS,
          short:
            'a finished agent closes once its turn ends and the orchestrator is told; its work stays',
          value: String(config.agents.close_when_done),
          fallback: 'false',
          type: { kind: 'flag' },
          live: true,
          keywords: CLOSE_WHEN_DONE_WORDS,
        },
        {
          path: 'agents.no_attribution',
          saidAs: NO_ATTRIBUTION_SAID,
          title: SHARED_TITLES['agents.no_attribution'],
          means: NO_ATTRIBUTION_MEANS,
          short: NO_ATTRIBUTION_SHORT,
          value: String(config.agents.no_attribution),
          fallback: 'false',
          type: { kind: 'flag' },
          live: true,
          keywords: NO_ATTRIBUTION_WORDS,
        },
        {
          path: 'agents.keep_awake',
          saidAs: [
            'keep the machine awake',
            'machine awake',
            'machine sleep',
            'caffeinate',
            'anti-sleep',
          ],
          title: 'Keep the machine awake',
          means: KEEP_AWAKE_MEANS,
          value: String(config.agents.keep_awake),
          fallback: 'false',
          type: { kind: 'flag' },
          live: true,
          // What somebody would actually say for it, which is the half of
          // `asked` that decides whether a legitimate request is refused.
          keywords: ['caffeinate', 'awake', 'sleep', 'sleeping', 'asleep', 'anti-sleep'],
        },
        {
          path: 'agents.give_way',
          saidAs: [
            'how much agents give way',
            'give way',
            'niceness',
            'priority of the agents',
            'agents priority',
          ],
          title: 'How much agents give way',
          means: GIVE_WAY_MEANS,
          value: String(config.agents.give_way),
          fallback: String(GIVE_WAY_DEFAULT),
          // A number rather than a switch, because how far to go is a fact
          // about one machine: 10 is the default and 19 is "only when nothing
          // else wants the machine", which is a real answer for a long suite
          // and the wrong one for an agent you are waiting on. From nought,
          // which is off, and is written as a 0 like any other answer:
          // refused as a value, off was unreachable.
          type: {
            kind: 'number',
            unit: `steps below the window, up to ${GIVE_WAY_MAX}`,
            from: 0,
          },
          live: true,
          // The panel finds it by the symptom people complain about; it is
          // named only by what says this setting (`saidAs`), never by `slow`.
          keywords: [
            'give way',
            'niceness',
            'priority',
            'scheduling',
            'background',
            'slow',
            'laggy',
          ],
        },
        {
          path: 'agents.unattended_turns',
          saidAs: [
            'unattended turns',
            'how often a waiting agent is woken',
            'wakes in a row',
            'unattended wakes',
          ],
          title: 'Wakes in a row with nobody there',
          means: UNATTENDED_TURNS_MEANS,
          value: String(config.agents.unattended_turns),
          fallback: String(UNATTENDED_TURNS_DEFAULT),
          // From nought, which is no cap, as give_way's off is.
          type: { kind: 'number', unit: 'wakes, 0 for no cap', from: 0 },
          live: true,
          keywords: ['wait', 'woken', 'wake', 'unattended', 'polling', 'loop'],
        },
        {
          // Read wherever this machine is named (`machineLabel`), so it is
          // live. `never` to the orchestrator with the rest of `machine`.
          path: 'machine.name',
          title: 'This machine’s name',
          means:
            'what Tade calls this machine wherever it names it — a device’s list, a note’s machine, a backup; never the host name',
          value: config.machine.name ?? '',
          fallback: machineNameByDefault(),
          type: { kind: 'text', placeholder: machineNameByDefault() },
          live: true,
          keywords: [
            'name',
            'machine',
            'hostname',
            'host name',
            'label',
            'laptop',
            'remote',
            'mirror',
          ],
        },
        {
          // The machine's, beside each project's on its own tab: every
          // project's agents together and the orchestrator's turns, held at
          // each start (`budget.ts`). Empty until somebody writes an amount.
          path: 'budget.usd_per_day',
          saidAs: ['machine budget', 'dollars a day', 'budget for this machine'],
          title: SHARED_TITLES['budget.usd_per_day'],
          means:
            'dollars a day across every project, the orchestrator included; agents are warned at 80% and refused past it',
          value: config.budget.usd_per_day === undefined ? '' : String(config.budget.usd_per_day),
          fallback: 'no budget',
          type: { kind: 'number' },
          live: true,
          keywords: ['budget', 'spend', 'money', 'dollars', 'cap', 'machine', 'overnight'],
        },
        {
          path: 'budget.tokens_per_day',
          saidAs: ['tokens a day', 'token cap', 'daily tokens'],
          title: SHARED_TITLES['budget.tokens_per_day'],
          means:
            'tokens a day across every project — the cap that holds on a plan, where nobody is billed; warned at 80%, refused past it',
          value:
            config.budget.tokens_per_day === undefined ? '' : String(config.budget.tokens_per_day),
          fallback: 'no budget',
          type: { kind: 'number' },
          live: true,
          keywords: ['budget', 'tokens', 'cap', 'plan', 'subscription', 'machine', 'overnight'],
        },
      ],
    },
    modelsGroup(config, thinksAt, modelLevels),
    bumpGroup(config.workers.bump),
    orchestratorGroup(config, thinksAt(thinkerHarness), modelLevels, boxed),
    queueGroup(config),
    {
      id: 'checks',
      title: 'Checks',
      about:
        "A project's own checks, run here before anybody else sees the work. What a project checks is read from what it already says — its CI workflows and its commit hook — so there is nothing here to keep in step with them; these are the rules about when Tade runs them. Only `approvals.mode: policy` can actually hold an agent's push while they run — under the default `bypass` nothing here is a gate: the agent is told the rule and Tade writes down what happened.",
      settings: [
        {
          path: 'checks.before',
          saidAs: [
            'checks needed before',
            'needed before a push',
            'needed before a commit',
            'checks.before',
          ],
          title: SHARED_TITLES['checks.before'],
          // Honest about what it can hold where somebody chooses it: a setting
          // that reads like a promise Tade does not keep is worse than none.
          means:
            'when a push or commit needs a green run behind it — held only under approvals.mode policy, otherwise told and recorded; off also stops the batched full run on HEAD, leaving it to CI',
          value: config.checks.before,
          fallback: 'push',
          type: { kind: 'choice', options: ['off', 'commit', 'push', 'commit and push'] },
          live: true,
        },
        {
          path: 'checks.full',
          saidAs: ['full run rule', 'batch the full run'],
          title: SHARED_TITLES['checks.full'],
          means:
            'every agent, or the window once a batch on HEAD (none while checks.before is off); a push needs a green full run',
          value: config.checks.full ?? '',
          fallback: 'batched where the project has test:related',
          type: { kind: 'choice', options: ['', 'per-task', 'batched'] },
          live: true,
        },
        {
          path: 'checks.on_red',
          title: SHARED_TITLES['checks.on_red'],
          means: 'hold and hand back what failed, tell the person, or only write it down',
          value: config.checks.on_red,
          fallback: 'hold',
          type: { kind: 'choice', options: ['hold', 'tell', 'note'] },
          live: true,
        },
        {
          path: 'checks.parallel',
          saidAs: ['checks at once', 'parallel checks', 'checks in parallel'],
          title: SHARED_TITLES['checks.parallel'],
          means:
            'how many of one run\u2019s checks may go side by side; one that needs the machine to itself still goes alone',
          value: String(config.checks.parallel),
          fallback: '2',
          type: { kind: 'number' },
          live: true,
        },
        {
          // The machine's, across every project and worktree, which is why no
          // project has a row for it: six worktrees each allowed one suite was
          // six suites. A full test suite typed into a shell takes the same
          // turn (`test/one-suite.ts`), so this is the whole machine's bound
          // and not only the bound on what Tade starts.
          path: 'checks.suites',
          saidAs: [
            'suites on this machine',
            'suites at once',
            'one suite at a time',
            'suites at a time',
          ],
          title: 'Suites on this machine',
          means:
            'how many runs of checks may go at once across every project and worktree; the rest wait their turn, and so does a full suite started from a shell',
          value: String(config.checks.suites),
          fallback: '1',
          type: { kind: 'number' },
          live: true,
          keywords: ['suite', 'suites', 'machine', 'tests', 'test runs', 'one at a time', 'queue'],
        },
        {
          path: 'checks.only',
          title: SHARED_TITLES['checks.only'],
          means:
            'run only these check ids in every project; everything a project defines when empty',
          value: config.checks.only.join(' '),
          fallback: 'every check',
          type: { kind: 'text', placeholder: 'types tests', list: true },
          live: true,
        },
        {
          path: 'checks.ci',
          title: SHARED_TITLES['checks.ci'],
          means: 'put the review\u2019s own checks beside the local run; nothing without a forge',
          value: String(config.checks.ci),
          fallback: 'true',
          type: { kind: 'flag' },
          live: true,
        },
      ],
    },
    {
      id: 'voice',
      title: 'Voice',
      about: 'How you talk to Tade, and how it talks back.',
      // The key you hold to talk is one of Tade's keys too, and the keys sheet
      // (F1) changes it with them; here it is beside how you talk, and nowhere
      // else in Settings.
      settings: [
        {
          path: 'surfaces.voice.talk.key',
          title: 'Push to talk',
          means: 'the key you hold to talk; never one that types a character',
          value: voice.talk.key,
          fallback: 'ctrl+space',
          type: { kind: 'key' },
          live: true,
        },
        {
          path: 'surfaces.voice.talk.mode',
          saidAs: ['talk mode', 'push to talk mode'],
          title: 'Mode',
          means: 'hold needs a terminal that reports key releases; toggle works in any',
          value: voice.talk.mode,
          fallback: 'hold',
          type: { kind: 'choice', options: ['hold', 'toggle'] },
          live: true,
        },
        {
          path: 'surfaces.voice.stt.driver',
          title: 'Speech to text',
          means: 'whisper-cpp runs on this machine; the others send audio to a provider',
          value: voice.stt.driver,
          fallback: 'whisper-cpp',
          type: {
            kind: 'choice',
            options: ['whisper-cpp', 'openai', 'groq'],
            list: true,
            about: {
              'whisper-cpp': {
                group: 'On this machine',
                note: 'private, no key',
                label: `whisper · ${whisperModel} · on this machine`,
              },
              openai: {
                group: 'In the cloud',
                note: 'needs a key',
                label: 'OpenAI · whisper-1',
              },
              groq: {
                group: 'In the cloud',
                note: 'needs a key',
                label: 'Groq · whisper-large-v3',
              },
            },
          },
          live: false,
        },
        {
          path: 'surfaces.voice.stt.language',
          // Short, so the Voice page's names keep the column they had; the
          // longer words are still how a line names it.
          saidAs: ['spoken language', 'language you talk in'],
          title: 'Language',
          means: 'the language you talk in, as its two-letter code; the engine guesses when unset',
          value: voice.stt.language ?? '',
          fallback: 'the engine guesses',
          type: { kind: 'text', placeholder: 'en' },
          live: false,
        },
        {
          path: 'surfaces.voice.stt.model',
          saidAs: ['whisper model file', 'whisper model'],
          title: 'Whisper model',
          means: 'the local model whisper-cpp listens with, as a path to its file',
          value: voice.stt.model ?? '',
          fallback: 'base.en',
          type: { kind: 'text', placeholder: '~/models/ggml-base.en.bin' },
          live: false,
        },
        {
          path: 'surfaces.voice.mic.device',
          saidAs: ['microphone device', 'which microphone', 'mic device', 'input device'],
          title: 'Microphone',
          means: "the input device, in the system's own terms; the default when unset",
          value: voice.mic.device ?? '',
          fallback: 'the default microphone',
          type: { kind: 'text', placeholder: ':0' },
          live: false,
        },
        {
          path: 'surfaces.voice.muted',
          saidAs: ['orchestrator muted'],
          title: 'Muted',
          means: 'no speech and no sounds; the conversation still shows everything',
          value: String(voice.muted),
          fallback: 'true',
          type: { kind: 'flag' },
          live: true,
        },
        {
          path: 'surfaces.voice.speak',
          title: 'Spoken replies',
          means: 'say the short of an answer out loud; off keeps the sounds and the text',
          value: String(voice.speak),
          fallback: 'true',
          type: { kind: 'flag' },
          live: true,
        },
        {
          path: 'surfaces.voice.attention.budget',
          saidAs: ['spoken interruptions', 'interruptions an hour', 'interruption budget'],
          title: 'Interruptions',
          means: 'spoken interruptions an hour; beyond it they wait and come back as one',
          value: voice.attention.budget === undefined ? '' : String(voice.attention.budget),
          fallback: '6',
          type: { kind: 'number', unit: 'an hour, at most' },
          live: false,
        },
        {
          path: 'surfaces.voice.attention.quiet',
          title: 'Quiet hours',
          means: 'when Tade will not speak, however urgent',
          value: voice.attention.quiet ?? '',
          fallback: 'none',
          type: { kind: 'hours' },
          live: false,
        },
      ],
    },
    windowGroup(config),
    awayGroup(config, keptBy),
    sharesGroup(config),
    intakeGroup(config),
    ...projectGroups(config, boxed),
    keepGroup(config),
    {
      id: 'telemetry',
      title: 'Telemetry',
      about:
        'Tade reporting its own trouble to a Sentry project of yours, and reading that Sentry back. Never your work: what may be sent is an allow-list — names, counts and Tade’s own words, with paths scrubbed to ~.',
      keywords: [
        'telemetry',
        'sentry',
        'dsn',
        'reporting',
        'crashes',
        'errors',
        'traces',
        'logs',
        'metrics',
        'monitoring',
        'privacy',
      ],
      settings: [
        {
          // Not a credential, and drawn as itself. A DSN is an ingest
          // endpoint: Sentry ships one in the JavaScript of every page it
          // watches, and all it grants is the right to send events to that
          // one project — no reading, no admin, nothing about the account
          // behind it. Marked `secret` it got bullets in the field, so seventy
          // characters somebody pasted could not be read back and checked for
          // a typo. The real credential here is Sentry's auth token, which is
          // `extensions.sentry.token` — and which is now written in the same
          // file, in the same plain sight, for the same reason.
          path: 'telemetry.dsn',
          title: 'Send to',
          means:
            'a Sentry DSN of yours, from that project’s Client Keys; it is an ingest endpoint, not a key',
          value: config.telemetry.dsn,
          fallback: '$TADE_TELEMETRY_DSN, or nothing is sent',
          type: { kind: 'text', placeholder: 'https://…@…ingest.sentry.io/…' },
          live: false,
          keywords: ['sentry', 'dsn', 'telemetry'],
        },
        {
          path: 'telemetry.errors',
          title: 'Crashes and warnings',
          means:
            'Tade’s crashes and warnings as issues, with source lines from its files, never yours',
          value: String(config.telemetry.errors),
          fallback: 'true',
          type: { kind: 'flag' },
          live: false,
          keywords: ['sentry', 'issues', 'telemetry'],
        },
        {
          path: 'telemetry.logs',
          title: 'What happened around them',
          means:
            'tasks, runs, the queue and schedules beside an issue: names and kinds, never what was said',
          value: String(config.telemetry.logs),
          fallback: 'true',
          type: { kind: 'flag' },
          live: false,
          keywords: ['sentry', 'telemetry'],
        },
        {
          path: 'telemetry.metrics',
          saidAs: ['telemetry numbers', 'telemetry metrics', 'sentry metrics', 'metrics to sentry'],
          title: 'Numbers',
          means:
            'tokens, dollars, agents running and what failed, by model and task name: numbers, not the work',
          value: String(config.telemetry.metrics),
          fallback: 'true',
          type: { kind: 'flag' },
          live: false,
          keywords: ['sentry', 'telemetry', 'tokens', 'cost'],
        },
        {
          path: 'telemetry.agents',
          saidAs: [
            'telemetry agents',
            'agent traces',
            'traces of agents',
            'agents to sentry',
            'what agents do in telemetry',
          ],
          title: 'What agents do',
          means:
            'every turn as a trace: tools, model, tokens — never a prompt, an answer or a tool’s input',
          value: String(config.telemetry.agents),
          fallback: 'true',
          type: { kind: 'flag' },
          live: false,
          keywords: ['sentry', 'telemetry', 'traces', 'agents'],
        },
        {
          path: 'telemetry.traces',
          title: 'How much of Tade is timed',
          means:
            'the share of Tade’s own work that is timed; agents’ turns are timed whatever this says',
          value: String(config.telemetry.traces),
          fallback: '0.1',
          type: { kind: 'number', fraction: true, unit: 'of what Tade does' },
          live: false,
          keywords: ['sentry', 'telemetry', 'sampling'],
        },
        {
          path: 'extensions.sentry.enabled',
          title: 'Read Sentry back',
          means:
            'the Sentry extension: what broke, traces and logs in the window, and an agent put on an issue',
          value: sentry.enabled === false ? 'false' : 'true',
          fallback: 'true',
          type: { kind: 'flag' },
          live: false,
          keywords: ['sentry', 'extension', 'telemetry'],
        },
        {
          path: 'extensions.sentry.org',
          title: 'Sentry organization',
          means:
            'whose Sentry the extension reads, as its slug in the address of its pages; $SENTRY_ORG when empty',
          value: sentryText('org'),
          fallback: '$SENTRY_ORG, or sentry-cli’s default',
          type: { kind: 'text', placeholder: 'acme' },
          live: true,
          keywords: ['sentry', 'org', 'organization', 'telemetry'],
        },
        {
          path: 'extensions.sentry.projects',
          title: 'Sentry projects',
          means:
            'which Sentry project each Tade project reports to: tade=tade-app, + for more than one',
          short:
            'which Sentry project each Tade project reports to, filled in on Sentry’s own page',
          value: pairsText(sentry.projects),
          fallback: 'each project’s own name',
          type: {
            kind: 'text',
            placeholder: 'tade=tade-app, web=web-a+web-b',
            pairs: true,
            setUpIn: 'sentry',
          },
          live: true,
          keywords: ['sentry', 'project', 'slug', 'telemetry'],
        },
        {
          path: 'extensions.sentry.url',
          title: 'Your own Sentry',
          means: 'the address of a Sentry you run yourself; sentry.io when empty',
          value: sentryText('url'),
          fallback: 'https://sentry.io',
          type: { kind: 'text', placeholder: 'https://sentry.acme.com' },
          live: true,
          keywords: ['sentry', 'url', 'self-hosted', 'telemetry'],
        },
        {
          path: 'extensions.sentry.token_env',
          title: 'Token variable',
          means:
            'the variable the read token is in; Tade never keeps a copy. $SENTRY_AUTH_TOKEN when empty',
          value: sentryText('token_env'),
          fallback: 'SENTRY_AUTH_TOKEN',
          type: { kind: 'text', placeholder: 'SENTRY_AUTH_TOKEN' },
          live: true,
          keywords: ['sentry', 'token', 'auth', 'telemetry'],
        },
        {
          path: 'extensions.sentry.brief',
          title: 'New issues in the brief',
          means: 'say how many new Sentry issues there are when you are told how things stand',
          value: sentry.brief === false ? 'false' : 'true',
          fallback: 'true',
          type: { kind: 'flag' },
          live: true,
          keywords: ['sentry', 'brief', 'telemetry'],
        },
        {
          path: 'extensions.sentry.brief_query',
          title: 'What the brief counts',
          means: 'a Sentry search; is:unresolved firstSeen:-24h when empty',
          value: sentryText('brief_query'),
          fallback: 'is:unresolved firstSeen:-24h',
          type: { kind: 'text', placeholder: 'is:unresolved firstSeen:-24h' },
          live: true,
          keywords: ['sentry', 'brief', 'query', 'telemetry'],
        },
      ],
    },
    ...(secrets.length > 0
      ? [
          {
            id: 'credentials',
            title: 'Keys and tokens',
            // The one thing about a key that cannot be seen on the page, and
            // the file's mode is not it: `0600` keeps the file from other
            // people, and the programs you run here are not other people.
            about: `The keys Tade holds for you. ${KEYS_AND_AGENTS}`,
            keywords: [
              'key',
              'keys',
              'token',
              'secret',
              'credential',
              'api key',
              'paste',
              'password',
            ],
            settings: secrets.map(
              (secret): Setting => ({
                path: secret.path,
                title: secret.title,
                // What the key is for is the extension's to say; who else can
                // read it is Tade's, and is said under every one of them
                // rather than left to the group's heading — this line is what
                // a person actually reads, and only for the setting they are
                // on. Tade's half goes first because the line is cut at two,
                // and the half that may never be the one cut is this one.
                means: secret.means ? `${SEEN_BY_AGENTS}; ${secret.means}` : SEEN_BY_AGENTS,
                value: secret.value,
                // What is *used*, which is the environment where there is one:
                // a field that looks empty while an agent authenticates fine is
                // the question this answers before anybody asks it.
                fallback: secret.from ? `in use — ${secret.from}` : 'not set',
                type: { kind: 'text', placeholder: secret.placeholder || 'paste it here' },
                live: true,
                keywords: [
                  'key',
                  'token',
                  'secret',
                  'credential',
                  ...(secret.variables ?? []),
                  secret.path,
                ],
              }),
            ),
          },
        ]
      : []),
    {
      id: 'shortcuts',
      title: 'Shortcuts',
      about:
        'The keys Tade keeps for itself; everything else goes to your agent. In a terminal or an agent with the keyboard every key is its own but talking, Search and Tade from a lane, then one of these. A full-screen program such as nano keeps Search’s key for itself; there, Tade from a lane then that key is Search. Keys with shift, and ctrl with a number or m, need a terminal with the Kitty keyboard protocol.',
      // “Keys” is what a person types to find this, and what the panel used to
      // be called — but it is also what an API key is, one group above.
      keywords: ['key', 'keys', 'keyboard', 'shortcut', 'binding', 'hotkey', 'sheet'],
      // Changed where they are listed, on F1, rather than on a page of twenty
      // rows nobody opened (`settings-redesign.md` §3).
      keysSheet: true,
      settings: [
        {
          path: 'surfaces.window.keys.agent_by_number',
          title: 'Agent by number',
          means: 'held with 1–9: the agent in that place in the sidebar',
          value: config.surfaces.window.keys.agent_by_number,
          fallback: 'ctrl',
          type: { kind: 'choice', options: [...NUMBER_MODIFIERS] },
          live: true,
        },
        {
          path: 'surfaces.window.keys.project_by_number',
          title: 'Project by number',
          means: 'held with 1–9: the project in that place along the top',
          value: config.surfaces.window.keys.project_by_number,
          fallback: 'ctrl+shift',
          type: { kind: 'choice', options: [...NUMBER_MODIFIERS] },
          live: true,
        },
        ...KEY_BINDINGS.map(
          (binding): Setting => ({
            path: `surfaces.window.keys.${binding.key}`,
            title: binding.title,
            means: binding.means,
            value: config.surfaces.window.keys[binding.key],
            fallback: binding.fallback,
            type: binding.printable ? { kind: 'key', printable: true } : { kind: 'key' },
            live: true,
            // A key's title is what it does — Settings, Search, Reload, Allow
            // — and somebody saying that is asking for the act, not the key.
            saidAs: keySaidAs(binding.title),
          }),
        ),
      ],
    },
  ])
  return drawnHere(marked(groups), boxed)
}

/** What names a key's row: the key or shortcut for what it does, never what it does alone. */
function keySaidAs(title: string): string[] {
  const does = title.toLowerCase()
  return [`${does} key`, `${does} shortcut`, `key for ${does}`, `shortcut for ${does}`]
}

/** What a setting wanted instead, when what was typed could not be read as one. */
export function wantedInstead(setting: Setting): string {
  const type = setting.type
  if (type.kind === 'number') return numberWanted(type)
  if (type.kind === 'text' && type.pairs) return `pairs, like ${type.placeholder}`
  return 'a usable value'
}

/**
 * Why `said` was refused for `setting`, as the sentence the page and the
 * terminal say. Pairs say which part did not read, first, because "needs
 * pairs" over a line with three of them right is a riddle, and a page that
 * has one row for the reason cuts the end of it.
 */
export function refusedSays(setting: Setting, said: string): string {
  const type = setting.type
  if (type.kind === 'choice' && type.only !== undefined) {
    const has = type.options.filter((one) => one !== '')
    return `${setting.title}: ${type.only} does not support "${said.trim()}" (has: ${has.join(', ') || 'none'}).`
  }
  const read = type.kind === 'text' && type.pairs ? readPairs(said) : null
  return read && 'problem' in read
    ? `${setting.title}: ${read.problem}.`
    : `${setting.title} needs ${wantedInstead(setting)}.`
}

/** One line per setting, for a list you choose from. */
export function describeSetting(setting: Setting): string {
  const shown = setting.value === '' ? `(${setting.fallback})` : setting.value
  // Which project's brief, where it is one of several: a list that crosses
  // scopes says which per row, since the heading above it cannot.
  // And whose answer it is, where a group may have given it.
  const from = setting.answered ? `  — ${setting.answered.by}` : ''
  return `${settingLabel(setting).padEnd(30)} ${shown}${from}`
}

/** A map setting as it is typed: `tade=tade-app, web=web-a+web-b`. */
export function pairsText(value: unknown): string {
  if (typeof value !== 'object' || value === null) return ''
  return Object.entries(value as Record<string, unknown>)
    .map(([key, one]) => `${key}=${Array.isArray(one) ? one.map(String).join('+') : String(one)}`)
    .join(', ')
}

/** Pairs read: the map their reader wants, or the sentence saying which part could not be. */
export type PairsRead = { pairs: Record<string, string | string[]> } | { problem: string }

/**
 * Pairs as they were typed — `tade=tade-app, web=web-a+web-b` — as the map
 * their reader wants.
 *
 * Every part has to read, or none of it is taken. This used to keep the parts
 * that read and drop the rest without a word, so `web, platform` — two names
 * and no `=` — came out as an empty map, was written as `{}`, and the page
 * said it was saved: a setting that resets itself, and nothing to say why.
 * An empty part (`a=b,`) is a stray comma rather than an entry, and is passed.
 */
export function readPairs(text: string): PairsRead {
  const pairs: Record<string, string | string[]> = {}
  for (const part of text
    .split(',')
    .map((one) => one.trim())
    .filter(Boolean)) {
    const at = part.indexOf('=')
    if (at < 0) return { problem: `“${part}” has no “=” in it — each one is name=value` }
    const key = part.slice(0, at).trim()
    const values = part
      .slice(at + 1)
      .split('+')
      .map((one) => one.trim())
      .filter(Boolean)
    if (key === '') return { problem: `“${part}” has nothing in front of its “=”` }
    if (values.length === 0) return { problem: `“${part}” has nothing after its “=”` }
    if (key in pairs) return { problem: `${key} is there twice` }
    pairs[key] = values.length === 1 ? (values[0] ?? '') : values
  }
  return { pairs }
}

/** What a typed answer means for a setting, or undefined if it cannot mean anything. */
export function parseSetting(setting: Setting, said: string): SettingValue {
  const text = said.trim()
  if (text === '') return undefined
  switch (setting.type.kind) {
    case 'choice':
      if (setting.type.only !== undefined && !setting.type.options.includes(text)) return undefined
      return text
    case 'flag':
      return /^(y|yes|true|on)$/i.test(text)
    case 'number':
      return numberFrom(setting.type, text)
    case 'text': {
      if (setting.type.list) {
        // Nothing on the list is the list's default, which is empty: the key goes away.
        const items = text.split(/[\s,]+/).filter((one) => one !== '')
        return items.length > 0 ? items : undefined
      }
      if (!setting.type.pairs) return text
      // A part that does not read is no value at all, and the writer says
      // which part (`wantedInstead`); nothing that reads as a pair is nothing
      // to write, so the key goes away rather than being left as an empty map.
      const read = readPairs(text)
      if ('problem' in read) return undefined
      return Object.keys(read.pairs).length > 0 ? read.pairs : undefined
    }
    default:
      return text
  }
}
