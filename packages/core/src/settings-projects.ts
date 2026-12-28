import {
  CLOSE_WHEN_DONE_MEANS,
  CLOSE_WHEN_DONE_SAID,
  CLOSE_WHEN_DONE_WORDS,
} from './close-when-done.ts'
import {
  AGENT_WORKSPACES,
  CLOSE_WHEN_DONE,
  type Config,
  type HarnessId,
  OTHER_FOLDERS,
  OWN_SIGN_IN,
} from './config.ts'
import { allowedTo } from './given.ts'
import { typedHome } from './home.ts'
import { hasLinks } from './links.ts'
import { HARNESS_CHOICES } from './model.ts'
import { accountsOffered, ownSignInOn } from './own-sign-in.ts'
import { PREPARE_DEADLINE_MINUTES } from './prepare.ts'
import {
  accountFor,
  ownSignInName,
  PUSH_MODES,
  pushDefault,
  pushFor,
  workspaceFor,
} from './project.ts'
import type { Setting, SettingGroup } from './settings.ts'
import { SHARED_TITLES } from './settings-groups.ts'
import { accountSaidAs, accountsAbout, NO_ACCOUNT, ownSignInSaid } from './settings-models.ts'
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

/** Everything one project answers for itself: what it is, what it checks, what it may spend. */
export function projectGroups(config: Config, boxed = false): SettingGroup[] {
  const projects = Object.entries(config.projects)
  // Boxed, every agent works on a branch of its own in its box whatever the
  // project says (`Workbench.agentPrompt`), as `pushProblems` reads it.
  const worksIn = (name: string) => (boxed ? 'worktree' : workspaceFor(config, name))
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
        {
          // Empty follows the Agents setting: two projects on one machine want
          // different answers — agents side by side where work is sequential,
          // a worktree each where two efforts are unrelated — and tasks that
          // already exist keep the answer they were made with.
          path: `projects.${name}.workspace`,
          saidAs: ['where agents work', `${name} workspace`],
          title: SHARED_TITLES['agents.workspace'],
          means: `checkout: all of ${name}'s agents in its own checkout at once; worktree: one each`,
          value: project.workspace ?? '',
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
          path: `projects.${name}.push`,
          title: SHARED_TITLES['agents.push'],
          means:
            pushFor(config, name, worksIn(name)).problem ??
            `never: nothing of ${name} reaches its remote; branch: agents push the branch they are on; branch-and-review: each pushes its own branch and opens a review on it, ${boxed ? 'which every agent here has in its box' : 'which needs a worktree each'}`,
          value: project.push ?? '',
          // What this project gets by saying nothing: the machine's answer
          // where there is one, and otherwise what this project's workspace
          // answers — never the bare word `never`, which is what a row with no
          // machine-wide setting used to read as in a worktree project that
          // pushes by default.
          fallback: config.agents.push ?? pushDefault(worksIn(name)),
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
          path: `projects.${name}.prepare.command`,
          title: 'Worktree setup',
          means: `what a new worktree of ${name}'s runs in its agent's lane, shown and with a deadline, before the agent starts; empty is what ${name} itself says`,
          value: project.prepare?.command ?? '',
          fallback: 'what the project says',
          type: { kind: 'text', placeholder: 'pnpm install' } as const,
          live: true,
          keywords: [name, 'setup', 'install', 'worktree', 'prepare', 'bootstrap'],
          scope: name,
        },
        {
          path: `projects.${name}.prepare.deadline_minutes`,
          title: 'Setup deadline',
          means: `how long ${name}'s worktree setup may run before it is stopped and the agent starts anyway`,
          value:
            project.prepare?.deadline_minutes === undefined
              ? ''
              : String(project.prepare.deadline_minutes),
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
          path: `projects.${name}.max_parallel`,
          saidAs: [
            'agents at once',
            'agents at a time',
            'agent at a time',
            'max parallel',
            'max_parallel',
          ],
          title: 'Agents at once',
          means: `the most of ${name}'s agents working at the same time; an agent counts until its task is finished, even stopped, and not after, even with its lane open; queued work waits for room, and a start you ask for goes past it`,
          value: project.max_parallel === undefined ? '' : String(project.max_parallel),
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
          path: `projects.${name}.close_when_done`,
          saidAs: CLOSE_WHEN_DONE_SAID,
          title: SHARED_TITLES['agents.close_when_done'],
          means: `on: ${name}'s finished agents close by themselves; off: they stay open; unset follows the Agents setting. ${CLOSE_WHEN_DONE_MEANS}`,
          short: `on or off for ${name}'s finished agents; unset follows the Agents setting`,
          value: project.close_when_done ?? '',
          fallback: config.agents.close_when_done ? 'on' : 'off',
          type: { kind: 'choice', options: ['', ...CLOSE_WHEN_DONE] } as const,
          live: true,
          keywords: [name, ...CLOSE_WHEN_DONE_WORDS],
          scope: name,
        },
        {
          // Read at every look the window takes at this checkout
          // (`wire/project-sync.ts`), so it is live. This checkout's own.
          path: `projects.${name}.sync`,
          saidAs: [
            'keep in step',
            'in step with origin',
            'fast-forward',
            'sync with origin',
            `sync ${name}`,
          ],
          title: 'Keep in step',
          means: `whether ${name}'s branch here is fast-forwarded to origin's — ${SYNC_MEANS}. Nobody's uncommitted work is ever touched: a move it would collide with is refused, naming the files`,
          short: `origin, ask or off for ${name}'s branch; unset is ${SYNC_BY_DEFAULT}`,
          value: project.sync ?? '',
          fallback: SYNC_BY_DEFAULT,
          type: { kind: 'choice', options: ['', ...PROJECT_SYNC] } as const,
          live: true,
          keywords: [name, 'sync', 'pull', 'fast-forward', 'in step', 'origin'],
          scope: name,
        },
        ...accountRows(config, name),
        ...allowRows(config, name),
        ...routeRow(config, name),
        {
          // `budget` rather than the project's name, which the page says once
          // at the top: a title is what a refusal tells somebody to say back,
          // and a project's own name no longer names anything inside that
          // project (`wordsFor`), so "say app" was advice that did nothing.
          // Live: the workbench holds an agent to it at every start, out of
          // the config the window last handed it (`guardBudget`).
          path: `projects.${name}.budget.usd_per_day`,
          saidAs: ['dollars a day', `${name} budget`, 'project budget'],
          title: SHARED_TITLES['budget.usd_per_day'],
          means: 'dollars a day; agents are warned at 80% and refused past it',
          value:
            project.budget?.usd_per_day === undefined ? '' : String(project.budget.usd_per_day),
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
          path: `projects.${name}.checks.before`,
          title: SHARED_TITLES['checks.before'],
          means: `when Tade runs ${name}'s checks unasked, whatever the rule above says; holding a push still needs approvals.mode policy`,
          value: project.checks?.before ?? '',
          fallback: config.checks.before,
          type: { kind: 'choice', options: ['', 'off', 'commit', 'push', 'commit and push'] },
          live: true,
          keywords: [name, 'checks', 'gate', 'push'],
          scope: name,
        },
        {
          path: `projects.${name}.checks.on_red`,
          title: SHARED_TITLES['checks.on_red'],
          means: `what a failed required check does in ${name}`,
          value: project.checks?.on_red ?? '',
          fallback: config.checks.on_red,
          type: { kind: 'choice', options: ['', 'hold', 'tell', 'note'] },
          live: true,
          keywords: [name, 'checks', 'red', 'fail'],
          scope: name,
        },
        {
          path: `projects.${name}.budget.tokens_per_day`,
          title: SHARED_TITLES['budget.tokens_per_day'],
          means: `tokens a day across ${name}'s agents — the cap that holds on a plan, where nobody is billed; warned at 80%, refused past it`,
          value:
            project.budget?.tokens_per_day === undefined
              ? ''
              : String(project.budget.tokens_per_day),
          fallback: 'no budget',
          type: { kind: 'number' } as const,
          live: true,
          keywords: ['tokens', 'token budget', 'token cap'],
          saidAs: ['tokens a day', 'token cap'],
          scope: name,
        },
        {
          path: `projects.${name}.checks.full`,
          saidAs: [`${name} full run`, 'full run rule'],
          title: SHARED_TITLES['checks.full'],
          means: `who runs ${name}'s full checks: every agent, or the window once a batch on HEAD`,
          value: project.checks?.full ?? '',
          fallback: config.checks.full ?? 'batched where the project has test:related',
          type: { kind: 'choice', options: ['', 'per-task', 'batched'] } as const,
          live: true,
          keywords: ['full run', 'batched', 'per-task'],
          scope: name,
        },
        {
          path: `projects.${name}.checks.ci`,
          title: SHARED_TITLES['checks.ci'],
          means: `put the review's own checks beside ${name}'s local run; nothing without a forge`,
          value: project.checks?.ci === undefined ? '' : String(project.checks.ci),
          fallback: String(config.checks.ci),
          type: { kind: 'flag' } as const,
          live: true,
          keywords: ['ci', 'continuous integration'],
          scope: name,
        },
        {
          path: `projects.${name}.checks.only`,
          title: SHARED_TITLES['checks.only'],
          means: `run only these of ${name}'s check ids; everything it defines when empty`,
          value: (project.checks?.only ?? []).join(' '),
          fallback: config.checks.only.join(' ') || 'every check',
          type: { kind: 'text', placeholder: 'types tests', list: true } as const,
          live: true,
          keywords: ['only checks', 'check ids'],
          scope: name,
        },
        {
          path: `projects.${name}.checks.parallel`,
          title: SHARED_TITLES['checks.parallel'],
          means: `how many of ${name}'s checks may run at once here`,
          value: project.checks?.parallel === undefined ? '' : String(project.checks.parallel),
          fallback: String(config.checks.parallel),
          type: { kind: 'number' } as const,
          live: true,
          keywords: [name, 'checks', 'parallel'],
          scope: name,
        },
        // One row per check somebody has answered about on the ACTIONS page —
        // and only those, because a check id is only knowable by reading the
        // repository and this function reads nothing. So this is where an
        // override is seen, searched for and undone; making a new one is the
        // page's, where the checks actually are.
        ...Object.entries(project.checks?.run_here ?? {}).map(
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
  ]
}

/**
 * Which route this project's new agents run on (`worker`), over the step's
 * and the machine's: a choice among the routes there are, drawn where there is
 * a second one. `asked` (`ALLOWED_UNDER` says why).
 */
function routeRow(config: Config, name: string): Setting[] {
  const routes = Object.keys(config.workers.routes).sort()
  const worker = config.projects[name]?.worker
  if (routes.length < 2 && worker === undefined) return []
  return [
    {
      path: `projects.${name}.worker`,
      title: 'Project route',
      means: `which route ${name}'s new agents run on — its model and thinking — over the machine's; an agent already working stays on its own`,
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

/**
 * Which account this project's new agents of each harness run as, for every
 * harness somebody has added an account to: empty is the machine's answer
 * (`accountFor`), and `default` the harness's own sign-in where the machine's
 * is another. Remembered in the config, so the project starts there every time.
 */
function accountRows(config: Config, name: string): Setting[] {
  const project = config.projects[name]
  return HARNESS_CHOICES.flatMap((harness): Setting[] => {
    const names = accountsOffered(config, harness.id)
    const on = ownSignInOn(config)
    if (names.length === 0) return []
    const own = on ? ownSignInSaid(ownSignInName(config, harness.id)) : NO_ACCOUNT
    const machine = accountFor(config, null, harness.id) ?? own
    return [
      {
        path: `projects.${name}.accounts.${harness.id}`,
        title: 'Agent account',
        means: `which of your sign-ins ${name}'s new agents run as, over the machine's; an agent already working stays on its own`,
        value: project?.accounts?.[harness.id as HarnessId] ?? '',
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
  const row = (key: 'env' | 'connections', title: string, means: string, placeholder: string) => ({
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
