import {
  CLOSE_WHEN_DONE_MEANS,
  CLOSE_WHEN_DONE_SAID,
  CLOSE_WHEN_DONE_WORDS,
} from './close-when-done.ts'
import { companyOfAccount } from './companies.ts'
import {
  AGENT_WORKSPACES,
  type AgentWorkspace,
  CLOSE_WHEN_DONE,
  type Config,
  type HarnessId,
  NO_ATTRIBUTION,
  OTHER_FOLDERS,
  OWN_SIGN_IN,
} from './config.ts'
import { allowedTo } from './given.ts'
import { groupWrites, NEW_GROUP, projectsMoved, withWrites } from './group-writes.ts'
import {
  type Answers,
  answerAt,
  answeredKeys,
  answersFor,
  companyOf,
  groupOf,
  groupTitle,
  ownAnswers,
  sameAsGroup,
} from './groups.ts'
import { typedHome } from './home.ts'
import { hasLinks, linkedTo } from './links.ts'
import { HARNESS_CHOICES } from './model.ts'
import {
  NO_ATTRIBUTION_MEANS,
  NO_ATTRIBUTION_SAID,
  NO_ATTRIBUTION_WORDS,
} from './no-attribution.ts'
import { OVERRUN_ROWS, OVERRUN_WORDS } from './overrun.ts'
import { accountsOffered, ownSignInOn } from './own-sign-in.ts'
import { PREPARE_DEADLINE_MINUTES } from './prepare.ts'
import {
  accountFor,
  ownSignInName,
  PUSH_MODES,
  pushDefault,
  pushFor,
  pushNeedsABranch,
  workspaceFor,
} from './project.ts'
import type { Setting, SettingGroup } from './settings.ts'
import { SHARED_TITLES } from './settings-groups.ts'
import { accountSaidAs, accountsAbout, NO_ACCOUNT, ownSignInSaid } from './settings-models.ts'
import { companyOrchestratorRows } from './settings-orchestrator.ts'
import { PROJECT_SYNC, SYNC_BY_DEFAULT, SYNC_MEANS } from './sync.ts'

// What one project answers for itself, as a person changes it.
//
// Its own half of `settingsOf`, split off when that file reached the size a
// file is allowed to be. It is a seam rather than a cut: these are exactly the
// settings `ALLOWED_UNDER` is about (`reach.ts`), exactly the ones Configure
// on a project's tab scopes to, and exactly the ones whose titles name the
// *setting* rather than the project, because a project's own name never names
// anything inside it (`wordsFor`).
//
// **One group, not three.** It was Projects, Checks per project and Budgets —
// three menu items, each a list of every project, so configuring one project
// meant visiting three of them and reading past the other projects in each.
// They are one question with a scope on it: which project, then everything
// that project answers. So every row carries `scope`, the page shows one scope
// at a time behind a selector, and a list that crosses them says which per row
// (`settingLabel`).
//
// Pure, like the table it came out of: a config in, described groups out.

/** Whose answers a set of rows is: a project's, or a group's under the projects in it. */
interface Place {
  /** Where they are written: `projects.app`, `groups.client`. */
  at: string
  /** Its name in the file, which is each row's `scope`. */
  name: string
  /** How a row's sentence says whose agents it is about. */
  who: string
  own: Answers
  /** Where its agents work, which is what an unset push mode follows. */
  worksIn: AgentWorkspace
  /** Why its push mode cannot mean what it says, or null. */
  pushProblem: string | null
  group: boolean
}

/** Everything one project answers for itself, and the groups several of them share. */
export function projectGroups(config: Config, boxed = false): SettingGroup[] {
  const projects = Object.entries(config.projects)
  return [
    {
      id: 'projects',
      title: 'Projects',
      about:
        "Each repository Tade can start work in: where it is, what it is called, what its agents do with finished work, which account they run as, its own answers to the check rules, and what it may spend. Left empty each follows the machine's answer above. What a project actually checks is read from its own workflows and commit hook, which Settings does not hold because they live in the repository.",
      keywords: ['project', 'projects', 'repository', 'repo', 'checks', 'budget', 'spend'],
      scoped: {
        word: 'for',
        scopes: projects.map(([name]) => ({ id: name, title: name })),
        none: 'No projects are open.',
      },
      settings: projects.flatMap(([name, project]): Setting[] => [
        {
          path: `projects.${name}.root`,
          title: 'Where the repository is',
          means: `the checkout every agent in ${name} works in; moving it moves where all of them work`,
          // Absolute once read (`ProjectConfigSchema.root`), and shown as typed.
          value: typedHome(project.root),
          fallback: '',
          type: { kind: 'text', placeholder: '~/src/app' } as const,
          live: false,
          scope: name,
        },
        {
          // A label and never the id (`ProjectConfigSchema.title`), said in
          // `means` too: this is where somebody types one and wonders what it
          // will move.
          path: `projects.${name}.title`,
          saidAs: [
            `rename ${name}`,
            `rename the ${name} project`,
            `${name} title`,
            'project title',
            'display name',
          ],
          title: 'Shown as',
          means: `what to call ${name} on screen; its task ids, its commits and its journal keep the name ${name}`,
          value: project.title ?? '',
          fallback: name,
          type: { kind: 'text', placeholder: name } as const,
          live: true,
          keywords: ['rename', 'name', 'title', 'label'],
          scope: name,
        },
        {
          path: `projects.${name}.brief`,
          saidAs: [`${name} brief`, `${name}'s brief`, `${name}’s brief`, 'project brief'],
          title: 'Brief',
          means: 'one line the orchestrator is told about this project',
          value: project.brief ?? '',
          fallback: 'none',
          type: { kind: 'text', placeholder: 'Payments. Stripe, Postgres, Node.' } as const,
          live: false,
          scope: name,
        },
        ...groupRows(config, name, boxed),
        ...projectAnswers(config, name, boxed),
        ...shareRow(config, name),
        ...allowRows(config, name),
        // One row per check somebody has answered about on the ACTIONS page —
        // and only those, because a check id is only knowable by reading the
        // repository and this function reads nothing. So this is where an
        // override is seen, searched for and undone; making a new one is the
        // page's, where the checks actually are.
        ...Object.entries(ownAnswers(config, name).checks?.run_here ?? {}).map(
          ([id, runs]): Setting => ({
            path: `projects.${name}.checks.run_here.${id}`,
            title: `Run ${id} here`,
            means: `whether Tade runs ${name}'s ${id} check on this machine, over what its own CI and commit hook say`,
            value: String(runs),
            fallback: 'what the project says',
            type: { kind: 'flag' } as const,
            live: true,
            keywords: [name, 'checks', id, 'here', 'run'],
            scope: name,
          }),
        ),
      ]),
    },
    sharedGroup(config, boxed),
  ]
}

/** A project's place: boxed, every agent works on a branch of its own whatever the project says. */
function projectPlace(config: Config, name: string, boxed: boolean): Place {
  const worksIn = boxed ? 'worktree' : workspaceFor(config, name)
  return {
    at: `projects.${name}`,
    name,
    who: name,
    own: ownAnswers(config, name),
    worksIn,
    pushProblem: pushFor(config, name, worksIn).problem,
    group: false,
  }
}

function groupPlace(config: Config, name: string, boxed: boolean): Place {
  const own: Answers = config.groups[name] ?? {}
  const worksIn = boxed ? 'worktree' : (own.workspace ?? config.agents.workspace)
  const push = own.push ?? config.agents.push
  return {
    at: `groups.${name}`,
    name,
    who: `a ${groupTitle(config, name)} project`,
    own,
    worksIn,
    pushProblem:
      push === 'branch-and-review' && worksIn === 'checkout'
        ? pushNeedsABranch(`a ${groupTitle(config, name)} project`)
        : null,
    group: true,
  }
}

/** The settings with a machine-wide answer under a project's and its group's. */
const MACHINE_ANSWERS =
  /^(?:workspace|push|worker|close_when_done|report_after_hours|pause_after_hours|follow_up_depth|no_attribution|checks\..+|accounts\..+)$/

/**
 * A project's own answers, each with who answers it now and who would if the project
 * said nothing — its group, where that says, before the machine. With no groups there is
 * only the one place it could come from, and the rows are what they always were.
 */
function projectAnswers(config: Config, name: string, boxed: boolean): Setting[] {
  const place = projectPlace(config, name, boxed)
  const rows = answerRows(config, place, boxed)
  const group = groupOf(config, name)
  if (Object.keys(config.groups).length === 0) return rows
  const shared = new Map(
    group === null
      ? []
      : answerRows(config, groupPlace(config, group, boxed), boxed).map((row) => [
          keyOf(row.path),
          row,
        ]),
  )
  return [...rows, testCommandRow(place)].map((row): Setting => {
    const key = keyOf(row.path)
    const said =
      key === 'test_command'
        ? (config.groups[group ?? '']?.test_command ?? '')
        : (shared.get(key)?.value ?? '')
    const from =
      said !== '' && group !== null ? 'group' : MACHINE_ANSWERS.test(key) ? 'machine' : 'default'
    const under = {
      group: `the ${groupTitle(config, group ?? '')} group`,
      machine: 'this machine',
      default: 'Tade’s default',
    }[from]
    const fallback = said === '' ? row.fallback : (labelIn(row, said) ?? said)
    return {
      ...row,
      fallback,
      type:
        said !== '' && row.type.kind === 'choice' && row.type.about
          ? {
              ...row.type,
              about: {
                ...row.type.about,
                '': { group: '', note: '', label: `as ${under} says (${fallback})` },
              },
            }
          : row.type,
      answered:
        answerAt(place.own, key) === undefined
          ? { by: under, under, from }
          : { by: 'this project', under, from: 'project' },
    }
  })
}

const labelIn = (row: Setting, value: string) =>
  row.type.kind === 'choice' ? row.type.about?.[value]?.label : undefined

/** A row's key inside its project or group: `checks.before`. */
const keyOf = (path: string) => path.split('.').slice(2).join('.')

/** The rows a project and a group both answer, for whichever `place` is. */
function answerRows(config: Config, place: Place, boxed: boolean): Setting[] {
  const { at, name, who, own } = place
  // A number a group holds is each project's own, said on the row it is set on.
  const each = (title: string) => (place.group ? `${title}, for each project` : title)
  const apart = place.group ? ', for each project on its own and never a total between them' : ''
  const rows: Setting[] = [
    {
      // Empty follows the Agents setting: two projects on one machine want
      // different answers — agents side by side where work is sequential,
      // a worktree each where two efforts are unrelated — and tasks that
      // already exist keep the answer they were made with.
      path: `${at}.workspace`,
      saidAs: ['where agents work', `${name} workspace`],
      title: SHARED_TITLES['agents.workspace'],
      means: `checkout: all of ${who}'s agents in its own checkout at once; worktree: one each`,
      value: own.workspace ?? '',
      fallback: config.agents.workspace,
      type: { kind: 'choice', options: ['', ...AGENT_WORKSPACES] } as const,
      live: true,
      keywords: [name, 'workspace', 'worktree', 'checkout'],
      scope: name,
    },
    {
      // The one row here whose `means` changes with another setting, and
      // deliberately: `branch-and-review` needs a branch of the agent's
      // own, so in a project whose agents share its checkout it cannot
      // mean what it says. `pushFor` is the one place that decides, and
      // this is one of the three that say it — the page somebody sets it
      // on, `tade_settings` where the orchestrator reads the same row, and
      // `tade config --check` for a file written by hand.
      path: `${at}.push`,
      title: SHARED_TITLES['agents.push'],
      means:
        place.pushProblem ??
        `never: nothing of ${who} reaches its remote; branch: agents push the branch they are on; branch-and-review: each pushes its own branch and opens a review on it, ${boxed ? 'which every agent here has in its box' : 'which needs a worktree each'}`,
      value: own.push ?? '',
      // What this project gets by saying nothing: the machine's answer
      // where there is one, and otherwise what this project's workspace
      // answers — never the bare word `never`, which is what a row with no
      // machine-wide setting used to read as in a worktree project that
      // pushes by default.
      fallback: config.agents.push ?? pushDefault(place.worksIn),
      type: { kind: 'choice', options: ['', ...PUSH_MODES] } as const,
      live: true,
      keywords: [name, 'push', 'pushing', 'remote', 'review', 'pull request'],
      scope: name,
    },
    {
      // Over what the project says (`prepare.ts`): empty gives the question
      // back to its devcontainer, Cursor's worktrees.json or its lockfile.
      // A command run as you, so the orchestrator's arm never reaches it —
      // `projects` is a `never` subtree and this is not in `ALLOWED_UNDER`.
      path: `${at}.prepare.command`,
      title: 'Worktree setup',
      means: `what a new worktree of ${who}'s runs in its agent's lane, shown and with a deadline, before the agent starts; empty is what ${who} itself says`,
      value: own.prepare?.command ?? '',
      fallback: 'what the project says',
      type: { kind: 'text', placeholder: 'pnpm install' } as const,
      live: true,
      keywords: [name, 'setup', 'install', 'worktree', 'prepare', 'bootstrap'],
      scope: name,
    },
    // A project's own, never a group's: beside the setup that builds what it shares.
    ...(place.group ? [] : [sharedBuildsRow(config, name)]),
    {
      path: `${at}.prepare.deadline_minutes`,
      title: 'Setup deadline',
      means: `how long ${who}'s worktree setup may run before it is stopped and the agent starts anyway`,
      value:
        own.prepare?.deadline_minutes === undefined ? '' : String(own.prepare.deadline_minutes),
      fallback: String(PREPARE_DEADLINE_MINUTES),
      type: { kind: 'number', unit: 'minutes' } as const,
      live: true,
      keywords: [name, 'setup', 'install', 'timeout', 'deadline'],
      scope: name,
    },
    {
      // Read by the queue before it starts anything (`wire/queue.ts`) and by
      // the workbench before it starts an agent at all, so this is how a
      // project's work goes one agent at a time — except a start a person
      // asks for, which goes past it and says by how much (`pastLimitSays`). It was read and offered to
      // the orchestrator long before it had a row, which made it a key
      // nobody could set.
      path: `${at}.max_parallel`,
      saidAs: [
        'agents at once',
        'agents at a time',
        'agent at a time',
        'max parallel',
        'max_parallel',
      ],
      title: each('Agents at once'),
      means: `the most of ${who}'s agents working at the same time${apart}; an agent counts until its task is finished, even stopped, and not after, even with its lane open; queued work waits for room, and a start you ask for goes past it`,
      value: own.max_parallel === undefined ? '' : String(own.max_parallel),
      fallback: 'as many as are started',
      type: { kind: 'number' } as const,
      live: true,
      keywords: [
        'max parallel',
        'parallel',
        'agents at a time',
        'agent at a time',
        'one at a time',
        'concurrency',
      ],
      scope: name,
    },
    {
      // A choice rather than a switch: empty follows the Agents setting,
      // and a switch has no way back to that once somebody has pressed it.
      path: `${at}.close_when_done`,
      saidAs: CLOSE_WHEN_DONE_SAID,
      title: SHARED_TITLES['agents.close_when_done'],
      means: `on: ${who}'s finished agents close by themselves; off: they stay open until they are idle too long; unset follows the Agents setting. ${CLOSE_WHEN_DONE_MEANS}`,
      short: `on or off for ${who}'s finished agents; unset follows the Agents setting`,
      value: own.close_when_done ?? '',
      fallback: config.agents.close_when_done ? 'on' : 'off',
      type: { kind: 'choice', options: ['', ...CLOSE_WHEN_DONE] } as const,
      live: true,
      keywords: [name, ...CLOSE_WHEN_DONE_WORDS],
      scope: name,
    },
    ...OVERRUN_ROWS.map((one) => ({
      path: `${at}.${one.key}`,
      saidAs: [...one.saidAs],
      title: SHARED_TITLES[`agents.${one.key}`],
      means: `for ${who}, over the Agents setting: ${one.means}`,
      value: own[one.key] === undefined ? '' : String(own[one.key]),
      fallback: String(config.agents[one.key]),
      type: { kind: 'number', unit: one.unit, from: 0 } as const,
      live: true,
      keywords: [name, ...OVERRUN_WORDS],
      scope: name,
    })),
    {
      path: `${at}.no_attribution`,
      saidAs: NO_ATTRIBUTION_SAID,
      title: SHARED_TITLES['agents.no_attribution'],
      means: `on or off for ${who}; unset follows the Agents setting. On, it ${NO_ATTRIBUTION_MEANS}`,
      short: `on or off for ${who}; unset follows the Agents setting`,
      value: own.no_attribution ?? '',
      fallback: config.agents.no_attribution ? 'on' : 'off',
      type: { kind: 'choice', options: ['', ...NO_ATTRIBUTION] } as const,
      live: true,
      keywords: [name, ...NO_ATTRIBUTION_WORDS],
      scope: name,
    },
    {
      // Read at every look the window takes at this checkout
      // (`wire/project-sync.ts`), so it is live. This checkout's own.
      path: `${at}.sync`,
      saidAs: [
        'keep in step',
        'in step with origin',
        'fast-forward',
        'sync with origin',
        `sync ${name}`,
      ],
      title: 'Keep in step',
      means: `whether ${who}'s branch here is fast-forwarded to origin's — ${SYNC_MEANS}. Nobody's uncommitted work is ever touched: a move it would collide with is refused, naming the files`,
      short: `origin, ask or off for ${who}'s branch; unset is ${SYNC_BY_DEFAULT}`,
      value: own.sync ?? '',
      fallback: SYNC_BY_DEFAULT,
      type: { kind: 'choice', options: ['', ...PROJECT_SYNC] } as const,
      live: true,
      keywords: [name, 'sync', 'pull', 'fast-forward', 'in step', 'origin'],
      scope: name,
    },
    ...accountRows(config, place),
    ...routeRow(config, place),
    {
      // `budget` rather than the project's name, which the page says once
      // at the top: a title is what a refusal tells somebody to say back,
      // and a project's own name no longer names anything inside that
      // project (`wordsFor`), so "say app" was advice that did nothing.
      // Live: the workbench holds an agent to it at every start, out of
      // the config the window last handed it (`guardBudget`).
      path: `${at}.budget.usd_per_day`,
      saidAs: ['dollars a day', `${name} budget`, 'project budget'],
      title: each(SHARED_TITLES['budget.usd_per_day']),
      means: `dollars a day${apart}; agents are warned at 80% and refused past it`,
      value: own.budget?.usd_per_day === undefined ? '' : String(own.budget.usd_per_day),
      fallback: 'no budget',
      type: { kind: 'number' } as const,
      live: true,
      keywords: ['budget', 'spend', 'money', 'dollars', 'cap'],
      scope: name,
    },
    // The schema has always allowed `projects.<name>.checks`, and
    // `checksFor` has always read it; until these rows there was no way to
    // set one, which made it a key that read like a promise Tade did not
    // keep.
    {
      path: `${at}.checks.before`,
      title: SHARED_TITLES['checks.before'],
      means: `when Tade runs ${who}'s checks unasked, whatever the rule above says; holding a push still needs approvals.mode policy`,
      value: own.checks?.before ?? '',
      fallback: config.checks.before,
      type: { kind: 'choice', options: ['', 'off', 'commit', 'push', 'commit and push'] },
      live: true,
      keywords: [name, 'checks', 'gate', 'push'],
      scope: name,
    },
    {
      path: `${at}.checks.on_red`,
      title: SHARED_TITLES['checks.on_red'],
      means: `what a failed required check does in ${who}`,
      value: own.checks?.on_red ?? '',
      fallback: config.checks.on_red,
      type: { kind: 'choice', options: ['', 'hold', 'tell', 'note'] },
      live: true,
      keywords: [name, 'checks', 'red', 'fail'],
      scope: name,
    },
    {
      path: `${at}.budget.tokens_per_day`,
      title: each(SHARED_TITLES['budget.tokens_per_day']),
      means: `tokens a day across ${who}'s agents${apart} — the cap that holds on a plan, where nobody is billed; warned at 80%, refused past it`,
      value: own.budget?.tokens_per_day === undefined ? '' : String(own.budget.tokens_per_day),
      fallback: 'no budget',
      type: { kind: 'number' } as const,
      live: true,
      keywords: ['tokens', 'token budget', 'token cap'],
      saidAs: ['tokens a day', 'token cap'],
      scope: name,
    },
    {
      path: `${at}.checks.full`,
      saidAs: [`${name} full run`, 'full run rule'],
      title: SHARED_TITLES['checks.full'],
      means: `who runs ${who}'s full checks: every agent, or the window once a batch on HEAD`,
      value: own.checks?.full ?? '',
      fallback: config.checks.full ?? 'batched where the project has test:related',
      type: { kind: 'choice', options: ['', 'per-task', 'batched'] } as const,
      live: true,
      keywords: ['full run', 'batched', 'per-task'],
      scope: name,
    },
    {
      path: `${at}.checks.ci`,
      title: SHARED_TITLES['checks.ci'],
      means: `put the review's own checks beside ${who}'s local run; nothing without a forge`,
      value: own.checks?.ci === undefined ? '' : String(own.checks.ci),
      fallback: String(config.checks.ci),
      type: { kind: 'flag' } as const,
      live: true,
      keywords: ['ci', 'continuous integration'],
      scope: name,
    },
    {
      path: `${at}.checks.only`,
      title: SHARED_TITLES['checks.only'],
      means: `run only these of ${who}'s check ids; everything it defines when empty`,
      value: (own.checks?.only ?? []).join(' '),
      fallback: config.checks.only.join(' ') || 'every check',
      type: { kind: 'text', placeholder: 'types tests', list: true } as const,
      live: true,
      keywords: ['only checks', 'check ids'],
      scope: name,
    },
    {
      path: `${at}.checks.parallel`,
      title: SHARED_TITLES['checks.parallel'],
      means: `how many of ${who}'s checks may run at once here`,
      value: own.checks?.parallel === undefined ? '' : String(own.checks.parallel),
      fallback: String(config.checks.parallel),
      type: { kind: 'number' } as const,
      live: true,
      keywords: [name, 'checks', 'parallel'],
      scope: name,
    },
  ]
  return place.group ? rows.map((row) => namedByGroup(config, name, row)) : rows
}

/**
 * How to check a project whose CI and commit hook cannot be read. A command run as you,
 * so no words of the orchestrator's reach it (`ALLOWED_UNDER`).
 */
function testCommandRow(place: Place): Setting {
  return {
    path: `${place.at}.test_command`,
    title: 'Test command',
    means: `how to check ${place.who}'s work where its own workflows and commit hook cannot be read`,
    value: place.own.test_command ?? '',
    fallback: 'what the project says',
    type: { kind: 'text', placeholder: 'pnpm test' },
    live: true,
    keywords: ['test', 'check', 'command'],
    scope: place.name,
  }
}

/**
 * One folder a project's builds share. A project's alone — a group has none — and read when an
 * agent starts (`@tade/workbench`'s `builds.ts`), so an agent already working keeps the folder it
 * was handed.
 */
function sharedBuildsRow(config: Config, name: string): Setting {
  return {
    path: `projects.${name}.builds.shared`,
    saidAs: ['shared build folder', 'build folder', 'derived data', 'deriveddata'],
    title: 'Shared build folder',
    means: `one folder ${name}'s agents build in: xcodebuild is given -derivedDataPath under it and waits its turn, CARGO_TARGET_DIR points under it, and a folder nobody built in for a day is cleaned up; empty leaves each build where its tool puts it`,
    value: config.projects[name]?.builds?.shared ?? '',
    fallback: 'where each tool builds',
    type: { kind: 'text', placeholder: `~/builds/${name}` },
    live: true,
    keywords: [name, 'build', 'builds', 'xcode', 'derived data', 'cargo', 'target', 'disk'],
    scope: name,
  }
}

/** Every way a line says which group: its name, with spaces for hyphens, and its title. */
function saidGroup(config: Config, group: string): string[] {
  return [
    ...new Set([group, group.replace(/-/g, ' '), groupTitle(config, group).toLowerCase()]),
  ].filter((one) => one !== '')
}

/**
 * A group's row named only by the group with the setting: its answer reaches every
 * project in it, so a line about one project's budget is not a line about the group's.
 */
function namedByGroup(config: Config, group: string, row: Setting): Setting {
  const title = row.title.replace(/, for each project$/, '').toLowerCase()
  const words = [title, ...(row.saidAs ?? []).map((word) => word.toLowerCase())]
  if (row.path.includes('.accounts.')) words.push('account')
  if (row.path.endsWith('.usd_per_day')) words.push('group budget')
  return {
    ...row,
    saidAs: [`${group} group ${words[0]}`],
    saidTogether: saidGroup(config, group).flatMap((said) =>
      words.map((word) => [said, 'group', word]),
    ),
  }
}

/** The groups' own page: making one, then each with its projects, what they share, and removing it. */
function sharedGroup(config: Config, boxed: boolean): SettingGroup {
  const groups = Object.keys(config.groups)
  return {
    id: 'project-groups',
    title: 'Project groups',
    about:
      'Projects that share settings, set once: a setting is answered by the project where it says, then by its group, then by this machine. A budget or a limit on agents is each project’s own, never a total the group shares.',
    keywords: ['group', 'groups', 'project', 'projects', 'shared', 'together'],
    scoped: {
      word: 'for',
      scopes: groups.map((name) => ({ id: name, title: groupTitle(config, name) })),
      none: 'No groups yet.',
    },
    settings: [
      {
        path: NEW_GROUP,
        title: 'New group',
        means: 'make a group of projects that share settings, by what to call it',
        value: '',
        fallback: 'type a name to make one',
        type: { kind: 'text', placeholder: 'Client A', press: 'Make a group' },
        live: true,
        saidAs: ['new group', 'group of projects', 'make a group', 'create a group'],
      },
      ...groups.flatMap((name): Setting[] => {
        const place = groupPlace(config, name, boxed)
        return [
          {
            path: `groups.${name}.title`,
            title: 'Called',
            means: `what to call this group; config.yaml and every project in it keep the name ${name}`,
            value: config.groups[name]?.title ?? '',
            fallback: name,
            type: { kind: 'text', placeholder: name },
            live: true,
            saidAs: [`rename the ${name} group`],
            saidTogether: saidGroup(config, name).map((said) => [said, 'group', 'rename']),
            keywords: ['rename', 'name', 'title'],
            scope: name,
          },
          ...Object.keys(config.projects).map((project) => memberRow(config, name, project, boxed)),
          ...[
            ...answerRows(config, place, boxed),
            namedByGroup(config, name, testCommandRow(place)),
          ].map((row) => ({ ...row, section: 'What they share' })),
          ...companyOrchestratorRows(config, name),
          // A company is taken apart in a terminal, which says what stops (`group-writes.ts`).
          ...(config.groups[name]?.company === true ? [] : [removeRow(config, name, boxed)]),
        ]
      }),
    ],
  }
}

/** One project, in this group or not: a switch each, since a project is in one group or none. */
function memberRow(config: Config, group: string, project: string, boxed: boolean): Setting {
  const now = groupOf(config, project)
  const isIn = now === group
  const path = `groups.${group}.projects.${project}`
  const from =
    now === null || isIn ? '' : ` It is in ${groupTitle(config, now)} now, and would leave it.`
  const says = effectsSaid(config, path, isIn ? 'false' : 'true', boxed)
  return {
    path,
    title: project,
    section: 'Projects in it',
    means: `whether ${project} is in this group; its own answers stay and still win.${from}`,
    value: isIn ? 'true' : '',
    fallback: 'false',
    type: {
      kind: 'flag',
      words: { on: 'In it', off: 'Not in it', turnOn: 'Put it in', turnOff: 'Take it out' },
    },
    live: true,
    says: {
      name: isIn ? 'Taken out, what changes' : 'Put in, what changes',
      lines: noneSaid(says),
    },
    ...movingSaid(config, project, isIn ? null : group),
    scope: group,
  }
}

/**
 * How a line asks for a project to go into a group, or out of the one it is in: the
 * project and the group by name, and never "group" alone, which names every one of them.
 */
export function movingSaid(
  config: Config,
  project: string,
  group: string | null,
): Pick<Setting, 'saidAs' | 'saidTogether'> {
  if (group !== null)
    return {
      saidAs: [`${project} in the ${group} group`],
      saidTogether: saidGroup(config, group).map((said) => [project, said, 'group']),
    }
  return {
    saidAs: [`${project} out of its group`],
    saidTogether: ['out', 'leave', 'leaves', 'remove', 'ungroup'].map((word) => [
      project,
      'group',
      word,
    ]),
  }
}

function removeRow(config: Config, group: string, boxed: boolean): Setting {
  const says = effectsSaid(config, `groups.${group}`, '', boxed)
  return {
    path: `groups.${group}`,
    title: 'Remove this group',
    section: 'Removing it',
    means: `take ${group} away and its projects out of it, by setting it empty: no project is closed and nothing of its work moves`,
    short: 'no project is closed and nothing of its work moves',
    value: '',
    fallback: 'kept',
    type: {
      kind: 'act',
      press: 'Remove it',
      sure: `Remove ${groupTitle(config, group)}? Press again`,
    },
    live: true,
    says: { name: 'What changes', lines: noneSaid(says) },
    saidAs: [`remove the ${group} group`, `delete the ${group} group`],
    saidTogether: saidGroup(config, group).flatMap((one) =>
      ['remove', 'delete', 'disband'].map((word) => [one, 'group', word]),
    ),
    scope: group,
  }
}

/** Which group a project is in, and the offer to clear what it says the same: only where there are groups. */
function groupRows(config: Config, project: string, boxed: boolean): Setting[] {
  const groups = Object.keys(config.groups)
  if (groups.length === 0) return []
  const path = `projects.${project}.group`
  const now = groupOf(config, project)
  const others = new Map(
    ['', ...groups]
      .filter((group) => group !== (now ?? ''))
      .map((group) => [group, noneSaid(effectsSaid(config, path, group, boxed)).join('; ')]),
  )
  const called = (group: string) => (group === '' ? 'none' : groupTitle(config, group))
  const about = Object.fromEntries(
    ['', ...groups].map((group) => {
      const changes = others.get(group)
      return [
        group,
        { group: '', note: changes ? `What changes: ${changes}` : '', label: called(group) },
      ]
    }),
  )
  const same = sameAsGroup(config, project)
  const titles = new Map(
    projectAnswers(config, project, boxed).map((row) => [
      keyOf(row.path),
      `${row.title}: ${row.value}`,
    ]),
  )
  const says = same.map((key) => titles.get(key) ?? key)
  return [
    {
      path,
      title: 'Group',
      means: `the group whose settings ${project} takes where it says nothing itself; its own answers stay and still win`,
      value: now ?? '',
      fallback: 'none',
      type: { kind: 'choice', options: ['', ...groups], list: true, about },
      live: true,
      says: {
        name: 'Moved, what changes',
        lines: [...others].map(([group, changes]) => `to ${called(group)}: ${changes}`),
      },
      ...movingSaid(config, project, null),
      keywords: ['group', 'shared'],
      scope: project,
    },
    ...(same.length === 0 || now === null
      ? []
      : [
          {
            path: `projects.${project}.same_as_group`,
            title: 'Said twice',
            means: `${project} says these itself exactly as ${groupTitle(config, now)} does; cleared, by setting this empty, the group's apply`,
            short: `cleared, ${groupTitle(config, now)}'s apply, and follow it when it changes`,
            value: '',
            fallback: `${same.length} the same as its group`,
            type: { kind: 'act', press: 'Use the group’s', sure: '' },
            live: true,
            says: { name: 'The same in both', lines: says },
            saidAs: [`${project} same as its group`],
            saidTogether: [
              [project, 'group', 'clear'],
              [project, 'group', 'same'],
            ],
            scope: project,
          } satisfies Setting,
        ]),
  ]
}

/** One value that is another after a change to a group: `app — What agents push: never → branch`. */
export interface GroupEffect {
  project: string
  what: string
  was: string
  now: string
}

/**
 * Which values are others between two configs, project by project: what joining,
 * leaving or removing a group changes. What applies is compared, never what is written,
 * so an answer a project gives itself is not in it.
 */
export function groupEffects(
  before: Config,
  after: Config,
  projects: readonly string[],
  boxed = false,
): GroupEffect[] {
  return projects.flatMap((project) => {
    const [was, now] = [before, after].map((config) => {
      const place = projectPlace(config, project, boxed)
      const answers = answersFor(config, project)
      // A project's rows, each at what applies to it, whoever says so.
      const at = { ...place, own: answers }
      const rows = [...answerRows(config, at, boxed), testCommandRow(at)]
      const applies = new Map(
        rows.map((row) => [keyOf(row.path), { what: row.title, is: row.value || row.fallback }]),
      )
      // What the file holds and no row does (`prepare.files`) is still something that changes.
      for (const key of answeredKeys(answers))
        if (!applies.has(key)) applies.set(key, { what: key, is: textIn(answerAt(answers, key)) })
      const company = companyOf(config, project)
      if (company !== null)
        applies.set('company', { what: 'Company', is: groupTitle(config, company) })
      if (hasLinks(config, project))
        applies.set('runs-on', {
          what: 'Its agents run on',
          is:
            linkedTo(config, project)
              .map((one) => one ?? 'your own sign-in')
              .join(', ') || 'no account until one is linked',
        })
      return applies
    }) as [Applies, Applies]
    return [...new Set([...was.keys(), ...now.keys()])].flatMap((key): GroupEffect[] => {
      const [a, b] = [was.get(key), now.get(key)]
      if (a?.is === b?.is) return []
      return [
        { project, what: (a ?? b)?.what ?? key, was: a?.is ?? 'unset', now: b?.is ?? 'unset' },
      ]
    })
  })
}

type Applies = Map<string, { what: string; is: string }>

const textIn = (value: unknown) => (Array.isArray(value) ? value.join(' ') : String(value))

/** What a change to which projects share what would do, a line for each value it changes. */
export function effectsSaid(config: Config, path: string, value: string, boxed = false): string[] {
  const writes = groupWrites(config, path, value) ?? []
  const after = withWrites(config, writes)
  const moved = projectsMoved(writes)
  const removing = writes.some((one) => /^groups\.[^.]+$/.test(one.path))
  return groupEffects(config, after, moved, boxed).map((one) => {
    const what = `${one.what}: ${one.was} → ${one.now}`
    return removing ? `${one.project} — ${what}` : what
  })
}

const noneSaid = (says: readonly string[]) => (says.length === 0 ? ['no value changes'] : says)

/**
 * Which route this project's new agents run on (`worker`), over the step's
 * and the machine's: a choice among the routes there are, drawn where there is
 * a second one. `asked` (`ALLOWED_UNDER` says why).
 */
function routeRow(config: Config, { at, name, who, own }: Place): Setting[] {
  const routes = Object.keys(config.workers.routes).sort()
  const worker = own.worker
  if (routes.length < 2 && worker === undefined) return []
  return [
    {
      path: `${at}.worker`,
      title: 'Project route',
      means: `which route ${who}'s new agents run on — its model and thinking — over the machine's; an agent already working stays on its own`,
      value: worker ?? '',
      fallback: config.workers.default,
      type: { kind: 'choice', options: ['', ...routes] },
      live: true,
      keywords: [`${name} route`, 'worker route'],
      saidAs: ['project route', `${name} route`, 'worker route'],
      scope: name,
    },
  ]
}

/** How a start chooses among a project's links (`link-start.ts`): only where it has any. */
function shareRow(config: Config, name: string): Setting[] {
  const project = config.projects[name]
  if (project?.links === undefined) return []
  return [
    {
      path: `projects.${name}.share`,
      title: 'When several links could run',
      means: `whether ${name}'s new agents take the first of its links that can run, or the least used plan among those with that one's model; its links are made with \`tade links\``,
      value: project.share ?? '',
      fallback: 'in-order',
      type: { kind: 'choice', options: ['', 'in-order', 'evenly'] },
      live: true,
      keywords: [name, 'links', 'rotation', 'accounts', 'share'],
      scope: name,
    },
  ]
}

/**
 * Which account this project's new agents of each harness run as, for every
 * harness somebody has added an account to: empty is the machine's answer
 * (`accountFor`), and `default` the harness's own sign-in where the machine's
 * is another. Remembered in the config, so the project starts there every time.
 */
function accountRows(config: Config, { at, name, who, own: answers, group }: Place): Setting[] {
  const company = group
    ? config.groups[name]?.company === true
      ? name
      : null
    : companyOf(config, name)
  return HARNESS_CHOICES.flatMap((harness): Setting[] => {
    const names = accountsOffered(config, harness.id, company)
    const on = ownSignInOn(config) && companyOfAccount(config, null) === company
    if (names.length === 0) return []
    // Its links decide instead (`link-rows.ts`): shown only to be taken away.
    if (
      !group &&
      hasLinks(config, name) &&
      answers.accounts?.[harness.id as HarnessId] === undefined
    )
      return []
    const own = on ? ownSignInSaid(ownSignInName(config, harness.id)) : NO_ACCOUNT
    const machine = accountFor(config, null, harness.id) ?? own
    return [
      {
        path: `${at}.accounts.${harness.id}`,
        title: 'Agent account',
        means: `which of your sign-ins ${who}'s new agents run as, over the machine's; an agent already working stays on its own`,
        value: answers.accounts?.[harness.id as HarnessId] ?? '',
        fallback: machine,
        type: {
          kind: 'choice',
          options: ['', ...(on ? [OWN_SIGN_IN] : []), ...names],
          list: true,
          about: accountsAbout(names, {
            '': `as all projects do (${machine})`,
            ...(on ? { [OWN_SIGN_IN]: own } : {}),
          }),
        },
        live: true,
        keywords: [name, 'sign-in', 'subscription'],
        saidAs: accountSaidAs(),
        scope: name,
      },
    ]
  })
}

/**
 * What the agents of a project with links are given beside the fixed list
 * (`given.ts`): rows only where it has links, since without them it does nothing.
 */
function allowRows(config: Config, name: string): Setting[] {
  if (!hasLinks(config, name)) return []
  const row = (
    key: 'env' | 'connections' | 'folders',
    title: string,
    means: string,
    placeholder: string,
  ) => ({
    path: `projects.${name}.allow.${key}`,
    title,
    means,
    value: allowedTo(config, name, key).join(' '),
    fallback: 'none',
    type: { kind: 'text', placeholder, list: true } as const,
    live: true,
    keywords: [name, 'links', 'allow'],
    scope: name,
  })
  return [
    row(
      'env',
      'Variables allowed',
      `environment variables ${name}'s agents get beside the fixed list; \`tade links given ${name}\` says which are left out`,
      'DATABASE_URL',
    ),
    row(
      'connections',
      'Connections allowed',
      `MCP servers, notion or confluence turned on for ${name}'s agents, who can then read everything that sign-in can, other projects' things too`,
      'linear notion',
    ),
    // What an Allow on one it reached for writes (`folder-reports.ts`), and where it is undone.
    row(
      'folders',
      'Folders allowed',
      `folders and files outside ${name} its agents may read all the same, each a whole path; what they reached for is listed beside these, with Allow`,
      '~/src/shared',
    ),
    {
      path: `projects.${name}.other_folders`,
      title: 'Other folders',
      means: `what becomes of ${name}'s agents reaching for other projects' folders, Tade's own files, other accounts' or your shell's startup files, on macOS alone: report stops nothing, block refuses it; \`tade links allow ${name} <folder>\` lets one through`,
      short: 'report stops nothing; block refuses it; on macOS alone',
      value: config.projects[name]?.other_folders ?? '',
      fallback: 'report',
      type: { kind: 'choice', options: ['', ...OTHER_FOLDERS] } as const,
      live: true,
      keywords: [name, 'links', 'folders', 'block', 'sandbox'],
      scope: name,
    },
  ]
}
