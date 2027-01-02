import { accountUnsaid } from './account-use.ts'
import {
  type Config,
  OWN_SIGN_IN,
  ROLE_FALLS_BACK,
  ROUTE_ROLES,
  type RouteRole,
  THINKING_LEVELS,
  type ThinkingLevel,
} from './config.ts'
import { answersFor } from './groups.ts'
import { HARNESS_CHOICES } from './model.ts'
import { orchestratorSettings } from './orchestrators.ts'
import { accountsOffered, ownSignInOn } from './own-sign-in.ts'
import {
  accountFor,
  isOwnSignIn,
  orchestratorAccount,
  ownSignInName,
  signsInAs,
  sizeAccount,
} from './project.ts'
import { catalogModelLevels, modelChosen, resolveRoute, roleRoute, sizeModel } from './routes.ts'
import type { Setting, SettingGroup } from './settings.ts'
import { TASK_SIZES, type TaskSize } from './task-size.ts'
import { TASK_SOURCES, type TaskSource } from './task-source.ts'
import { DEFAULT_THINKING } from './thinking.ts'

// What new agents start on: each route's model, thinking and harness, and what
// they start on in each other harness under it (`routeIn`). Every one of them
// is a default, and every default is a row, because a default somebody can ask
// for has to be one somebody can find: the Settings page and `tade_settings`
// read this same list, and the orchestrator changes a row with
// `tade_setting_change`, on the person's own words naming it (`ALLOWED_UNDER`).
// Switching one running agent writes none of them. Its own file because
// `settings.ts` is at its budget, the reason `settings-keep.ts` gives.
//
// **The `provider` row is not here** but beside what only the person's own
// words reach (`settings-opened.ts`); a model row writes its own key alone, as `provider/id` where the harness names
// a model that way — so the default route, which sets no provider, is given a
// model without anything written beside it. A provider an older route keeps
// beside it is cleared by the person's own press of another provider's model,
// or by the orchestrator on their words naming the provider (`providerBeside`).

/** `thinksAt` is what a harness can be told to think at, least to most: none is no row. */
export function modelsGroup(
  config: Config,
  thinksAt: (harness: string) => readonly ThinkingLevel[],
  modelLevels?: Readonly<Record<string, readonly ThinkingLevel[]>>,
): SettingGroup {
  const main = config.workers.default
  const others = Object.keys(config.workers.routes)
    .filter((name) => name !== main)
    .sort()
  return {
    id: 'models',
    title: 'Models',
    about:
      'What new agents start on, unless a project says otherwise. Switching one agent changes that agent alone. A route that is not here yet is added by setting its model — workers.routes.<name>.model — and a project’s Route names it.',
    settings: [
      ...[main, ...others].flatMap((name) =>
        routeRows(config, name, name === main, thinksAt, modelLevels),
      ),
      ...routeChoiceRows(config),
      ...sizeRows(config, thinksAt, modelLevels),
      ...priceRows(config),
      ...accountRows(config),
      ...swapRows(config),
    ],
  }
}

/** What a choice that named the own sign-in falls back to while that is off. */
export const NO_ACCOUNT = 'none chosen'

/** Whether the own sign-in is an account at all: written by the workbench's act (`useOwnSignIn`). */
function ownRow(on: boolean): Setting {
  return {
    path: 'workers.own_sign_in',
    title: 'Use your own sign-in',
    means:
      'whether ~/.claude (or the CLAUDE_CONFIG_DIR Tade was started with) is an account; off, it is shown nowhere and nothing runs as it, and its folder and sign-in are left as they are',
    value: String(on),
    fallback: 'true',
    type: { kind: 'flag' },
    live: true,
    keywords: ['default account', 'claude', 'disable'],
    saidAs: ['use your own sign-in', 'use my own sign-in', 'own sign-in off', 'own sign-in on'],
    saidTogether: [
      ['own sign-in', 'turn off'],
      ['own sign-in', 'turn on'],
      ['own sign-in', 'disable'],
      ['own sign-in', 'enable'],
      ['default claude', 'disable'],
      ['~/.claude', 'disable'],
    ],
  }
}

/** The folder each added account is, for one the person keeps: written by `setAccountFolder`. */
function folderRows(config: Config, harness: string): Setting[] {
  return Object.entries(config.accounts).flatMap(([name, account]): Setting[] => {
    if (account.harness !== harness || account.kind !== 'subscription') return []
    return [
      {
        path: `accounts.${name}.folder`,
        title: `${name} account folder`,
        means: `the Claude Code folder ${name} is, one you already have: its sign-in, CLAUDE.md, skills and plugins; Tade changes nothing of yours in it, and the one it had is left as it is`,
        value: account.folder ?? '',
        fallback: 'one Tade makes',
        type: { kind: 'text', placeholder: '~/.claude-work' },
        live: true,
        keywords: ['CLAUDE_CONFIG_DIR', 'claude'],
        saidTogether: [
          [`${name} account`, 'folder'],
          [`${name} account`, '~/.claude'],
        ],
      },
    ]
  })
}

/**
 * Which account each harness's new agents run as, for a harness somebody has
 * added one to: a default like a model, so a row the orchestrator changes on
 * the person's own words (`ALLOWED_UNDER`), offering only the accounts there
 * are. Adding, signing in and removing one is the Accounts page's.
 */
function accountRows(config: Config): Setting[] {
  return HARNESS_CHOICES.flatMap((harness): Setting[] => {
    const names = accountsOffered(config, harness.id)
    const on = ownSignInOn(config)
    const called = ownSignInName(config, harness.id)
    const label = on ? [nameRow(harness, called)] : []
    if (names.length === 0)
      return [...(called === null ? [] : label), ownRow(on), ...folderRows(config, harness.id)]
    const own = on ? ownSignInSaid(called) : NO_ACCOUNT
    return [
      ...label,
      ownRow(on),
      ...folderRows(config, harness.id),
      {
        path: `workers.accounts.${harness.id}`,
        title: 'Agent account',
        means:
          'which of your sign-ins new agents run as, unless a project says otherwise; with more than one and none chosen here, a project that does not say starts nothing; an agent already working stays on its own',
        value: asChosen(
          config,
          harness.id,
          config.workers.accounts[harness.id as keyof Config['workers']['accounts']],
        ),
        fallback: accountUnsaid(config, null) === null ? own : NO_ACCOUNT,
        type: {
          kind: 'choice',
          options: [...(on ? [OWN_SIGN_IN] : []), ...names],
          list: true,
          about: accountsAbout(names, on ? { [OWN_SIGN_IN]: own } : {}),
        },
        live: true,
        keywords: ['sign-in', 'subscription'],
        saidAs: accountSaidAs(),
      },
    ]
  })
}

/** An account as its row's options have it: the own sign-in as `default`, whatever it is called. */
export function asChosen(config: Config, harness: string, said: string | undefined): string {
  return said !== undefined && isOwnSignIn(config, harness, said) ? OWN_SIGN_IN : (said ?? '')
}

/**
 * Moving work off a plan about to run out (`workers.swap`, `swap.ts`): beside
 * the account rows, because it is the same question — which of your sign-ins
 * agents run as — answered by a threshold instead of a press. Always drawn,
 * so it can be found and turned off before there is a second account to
 * move to; with one sign-in it has nowhere to send anything and does nothing.
 * `asked` like the account rows: it only ever moves work among accounts the
 * person added and signed in, and never signs one in.
 */
function swapRows(config: Config): Setting[] {
  const swap = config.workers.swap
  const keywords = [
    'swap',
    'switch account',
    'account swapping',
    'plan',
    'plan window',
    'limit',
    'quota',
    'run out',
    'subscription',
  ]
  return [
    {
      path: 'workers.swap.enabled',
      saidAs: ['swap accounts when a plan runs low', 'swap accounts', 'account swapping'],
      title: 'Swap accounts when a plan runs low',
      means: `on: once a plan window of the account agents run as is ${swap.at}% used, new agents run as the first of the accounts named under it that has room, and running ones move there as each finishes its turn, their conversations carried; off: work stays on the account you chose`,
      short: 'move work to another of your accounts as a plan runs out',
      value: String(swap.enabled),
      fallback: 'false',
      type: { kind: 'flag' },
      live: true,
      keywords,
    },
    {
      path: 'workers.swap.to',
      saidAs: ['swap accounts to', 'accounts to swap to'],
      title: 'Swap accounts to',
      means:
        'the accounts work may be moved to, by name, `default` for your own sign-in; none named, nothing moves. A project with links says for itself which of them take over, and the orchestrator has its own',
      value: swap.to.join(' '),
      fallback: 'none: nothing moves',
      type: { kind: 'text', placeholder: 'work default', list: true },
      live: true,
      keywords,
    },
    {
      path: 'workers.swap.at',
      saidAs: ['swap accounts at', 'swap threshold'],
      title: 'Swap accounts at',
      means: 'how full a plan window may get, in percent, before its work moves to another account',
      value: String(swap.at),
      fallback: '90',
      type: { kind: 'number', unit: '% of a window used', from: 50 },
      live: true,
      keywords: [...keywords, 'threshold', 'percent'],
    },
    {
      path: 'workers.swap.back',
      saidAs: ['swap accounts back', 'swap back'],
      title: 'Swap accounts back',
      means:
        'on: once the window that moved work resets, new agents run as the first account again and the agents moved off it go back between turns; off: work stays where it was moved',
      value: String(swap.back),
      fallback: 'true',
      type: { kind: 'flag' },
      live: true,
      keywords: [...keywords, 'reset', 'move back'],
    },
  ]
}

/**
 * Which route new agents run on where a project names none (`workers.default`)
 * and which one each step runs on (`workers.roles`): a choice among the routes
 * there are, so a name nobody wrote is refused by the schema, and drawn only
 * where there is a second route to choose. Each route keeps the provider a
 * person wrote on it, so choosing among them moves nothing nobody chose
 * (`ALLOWED_UNDER` says why that is `asked`).
 */
function routeChoiceRows(config: Config): Setting[] {
  const routes = Object.keys(config.workers.routes).sort()
  if (routes.length < 2) return []
  // Never `route` or `default` alone, which every one of these and every
  // route's own rows share (`ROUTE_CHOICE_ROW` in `reach.ts`).
  return [
    {
      path: 'workers.default',
      title: 'Default route',
      means:
        'which route new agents run on where neither their project nor their step names one; an agent already working stays on its own',
      value: config.workers.default,
      fallback: 'default',
      type: { kind: 'choice', options: routes },
      live: true,
    },
    ...ROUTE_ROLES.map(
      (role): Setting => ({
        path: `workers.roles.${role}`,
        title: ROLE_ROWS[role].title,
        means: `which route ${ROLE_ROWS[role].who} runs on where its project names none; empty is ${ROLE_FALLS_BACK[role] ? `the route for ${ROLE_ROWS[ROLE_FALLS_BACK[role]].short}` : 'the default route'}`,
        value: config.workers.roles[role] ?? '',
        fallback: roleRoute(config, ROLE_FALLS_BACK[role]) ?? config.workers.default,
        type: { kind: 'choice', options: ['', ...routes] },
        live: true,
        saidAs: [...ROLE_ROWS[role].saidAs],
        keywords: ROLE_ROWS[role].saidAs.slice(1),
      }),
    ),
    // Where the work came from (`workers.sources`): what Slack started runs on its own route, whatever it is.
    ...TASK_SOURCES.map(
      (source): Setting => ({
        path: `workers.sources.${source}`,
        title: `Route for what ${SOURCE_SAID[source]} starts`,
        means: `which route work that came from ${SOURCE_SAID[source]} runs on, whatever kind it is, where its project names none; empty is by kind of work`,
        value: config.workers.sources[source] ?? '',
        fallback: 'by kind of work',
        type: { kind: 'choice', options: ['', ...routes] },
        live: true,
        saidAs: [`route for ${source}`, `${source} route`],
        keywords: [`${source} route`, 'source route', 'inbound'],
      }),
    ),
  ]
}

/** Each role's row, in a person's words. */
const ROLE_ROWS: Readonly<
  Record<RouteRole, { title: string; who: string; short: string; saidAs: readonly string[] }>
> = {
  act: {
    title: 'Route for changing code',
    who: 'an agent that changes code',
    short: 'changing code',
    saidAs: ['route for changing code', 'act route', 'coding route', 'route for code'],
  },
  plan: {
    title: 'Route for writing plans',
    who: 'an agent that writes a plan or a document',
    short: 'writing plans',
    saidAs: ['route for writing plans', 'plan route', 'planning route', 'route for plans'],
  },
  research: {
    title: 'Route for research',
    who: 'an agent that reads and investigates',
    short: 'research',
    saidAs: ['route for research', 'research route', 'investigation route'],
  },
  answer: {
    title: 'Route for answers',
    who: 'an answer task',
    short: 'answers',
    saidAs: ['route for answers', 'answer route'],
  },
}

/** Each source as a row says it. */
const SOURCE_SAID: Readonly<Record<TaskSource, string>> = {
  slack: 'Slack',
  linear: 'Linear',
  github: 'GitHub',
  sentry: 'Sentry',
  jira: 'Jira',
}

/** A route as a size row shows it: its name and the model new agents start on. */
function routeLabel(config: Config, name: string): string {
  const route = config.workers.routes[name]
  return `${name}${route?.model ? ` — ${shown(route)}` : ' — harness default'}`
}

/** What a size row says it resolves to: the model and the route it is on. */
function sizeLabel(
  config: Config,
  size: (typeof TASK_SIZES)[number],
  role: 'act' | 'plan',
): string {
  const resolved = resolveRoute(config, { size, role })
  const model = config.workers.sizes[size]?.model
  if (!model || sizeModel(config, model) === undefined) {
    return routeLabel(config, resolved.name)
  }
  return `${shown(resolved)} on the ${resolved.name} route`
}

/**
 * What each task size runs on (`workers.sizes`), beside the role rows: each
 * size has the same four rows as the orchestrator — its model, thinking level
 * (limited to what the chosen model supports from its catalog entry), provider
 * and account (sign-in). A size that names a route still reads and is shown as
 * that route; unset fields fall back to the default route's thinking, the
 * model's provider and the harness's account row.
 */
function sizeRows(
  config: Config,
  thinksAt: (harness: string) => readonly ThinkingLevel[],
  modelLevels?: Readonly<Record<string, readonly ThinkingLevel[]>>,
): Setting[] {
  const defaultRoute =
    config.workers.routes[config.workers.default] ?? Object.values(config.workers.routes)[0]
  const defaultThinking = defaultRoute?.thinking
  const thinkingFallback = defaultThinking ?? DEFAULT_THINKING
  return TASK_SIZES.flatMap((size): Setting[] => {
    const chosen = config.workers.sizes[size]
    const resolved = resolveRoute(config, { size })
    const harness = resolved.harness
    const section = `${size.charAt(0).toUpperCase()}${size.slice(1)} tasks`
    const unset = { ...config, workers: { ...config.workers, sizes: {} } }
    const fell = (role: 'act' | 'plan') =>
      routeLabel(unset, resolveRoute(unset, { size, role }).name)
    const fallback = `${fell('act')} for changes; ${fell('plan')} for plans and documents`
    const now = chosen?.model
      ? `${sizeLabel(config, size, 'act')} for changes; ${sizeLabel(config, size, 'plan')} for plans and documents`
      : `unset: ${fallback}`
    const catalog = catalogModelLevels(resolved.model, resolved.provider, modelLevels)
    const supported = catalog?.levels ?? thinksAt(harness)
    const thinkingAbout: Record<string, { group: string; note: string; label: string }> = {
      '': {
        group: 'Thinking',
        note: '',
        label: `as default route (${thinkingFallback})`,
      },
    }
    for (const level of supported) {
      thinkingAbout[level] = { group: 'Thinking', note: '', label: level }
    }
    const fromModel = chosen?.model ? modelChosen(chosen.model).provider : undefined
    const providerFallback = fromModel ? `${fromModel} (from model)` : 'the model names it'
    const signs = signsInAs(harness)
    const accountNames = accountsOffered(config, signs)
    const on = ownSignInOn(config)
    const own = on ? ownSignInSaid(ownSignInName(config, harness)) : NO_ACCOUNT
    const machineAccount = accountFor(config, null, harness) ?? own
    return [
      {
        path: `workers.sizes.${size}.model`,
        title: `Model for ${size} tasks`,
        section,
        means: `the model ${size} tasks start on where their project names no route, ahead of the role's route; a route's name here runs them on that route instead; ${now}`,
        value: shown(chosen),
        fallback,
        type: modelType(config, harness, `workers.sizes.${size}.model`),
        live: true,
        saidAs: [
          `model for ${size} tasks`,
          `${size} task model`,
          `${size} tasks model`,
          `route for ${size} tasks`,
          `${size} task route`,
        ],
        // "small tasks to the mistral route", "small tasks on mistral 5 flash".
        saidTogether: [
          [`${size} tasks`, 'model'],
          [`${size} tasks`, 'route'],
        ],
        keywords: ['task size', size, 'model', 'route'],
      },
      {
        path: `workers.sizes.${size}.thinking`,
        title: `Thinking for ${size} tasks`,
        section,
        means: `how hard ${size} tasks think; empty falls back to the default route’s thinking (${thinkingFallback})`,
        value: chosen?.thinking ?? '',
        fallback: thinkingFallback,
        type: {
          kind: 'choice',
          options: ['', ...supported],
          list: true,
          about: thinkingAbout,
          ...(catalog ? { only: catalog.id } : {}),
        },
        live: true,
        saidAs: [`thinking for ${size} tasks`, `${size} task thinking`, `${size} tasks thinking`],
        saidTogether: [
          [`${size} tasks`, 'thinking'],
          [`${size} task`, 'thinking'],
        ],
        keywords: ['task size', size, 'thinking', 'reasoning', 'effort'],
      },
      {
        path: `workers.sizes.${size}.provider`,
        title: `Provider for ${size} tasks`,
        section,
        means: `the provider ${size} tasks’ work is sent to, beside their model; empty lets the model name its own`,
        value: chosen?.provider ?? '',
        fallback: providerFallback,
        type: { kind: 'text', placeholder: 'openrouter' },
        live: true,
        saidAs: [`provider for ${size} tasks`, `${size} task provider`, `${size} tasks provider`],
        saidTogether: [
          [`${size} tasks`, 'provider'],
          [`${size} task`, 'provider'],
        ],
        keywords: ['task size', size, 'provider'],
      },
      {
        path: `workers.sizes.${size}.account`,
        title: `Account for ${size} tasks`,
        section,
        means: `which of your sign-ins ${size} tasks run as; empty uses the harness’s account row (${machineAccount})`,
        value: chosen?.account ?? '',
        fallback: machineAccount,
        type: {
          kind: 'choice',
          options: ['', ...(on ? [OWN_SIGN_IN] : []), ...accountNames],
          list: true,
          about: accountsAbout(accountNames, {
            '': `as agents do (${machineAccount})`,
            ...(on ? { [OWN_SIGN_IN]: own } : {}),
          }),
        },
        live: true,
        saidAs: [
          `account for ${size} tasks`,
          `${size} task account`,
          `${size} tasks account`,
          `${size} task sign-in`,
          `${size} tasks sign-in`,
        ],
        saidTogether: [
          [`${size} tasks`, 'account'],
          [`${size} task`, 'account'],
          [`${size} tasks`, 'sign-in'],
          [`${size} task`, 'sign-in'],
        ],
        keywords: ['task size', size, 'account', 'sign-in', 'subscription'],
      },
    ]
  })
}

/** The four figures a price is written as, and what each is called. */
const PRICE_FIGURES = [
  ['input', 'input'],
  ['output', 'output'],
  ['cache_read', 'cache read'],
  ['cache_write', 'cache write'],
] as const

/**
 * What a model costs per million tokens, for each model somebody has written
 * a rate for (`prices`, `prices.ts`): figures on a page, so `asked` like any
 * other — the worst a wrong one does is a wrong figure on the Spend page.
 * Adding a model is `tade config`, because a rate needs input and output both.
 */
function priceRows(config: Config): Setting[] {
  // A model whose name has a dot in it is no path a row can write by.
  return Object.keys(config.prices)
    .filter((model) => !model.includes('.'))
    .sort()
    .flatMap((model) =>
      PRICE_FIGURES.map(
        ([key, said]): Setting => ({
          path: `prices.${model}.${key}`,
          title: `${model} ${said} price`,
          means: `dollars per million ${said} tokens of ${model}, where the harness that spent them prices nothing`,
          value: String(config.prices[model]?.[key] ?? ''),
          fallback: key.startsWith('cache') ? 'the input rate' : 'none',
          type: { kind: 'number', unit: 'dollars a million tokens', from: 0 },
          live: true,
        }),
      ),
    )
}

/** A route not written yet, by one of its own rows' paths. */
const NEW_ROUTE_ROW = /^workers\.routes\.([a-z0-9][a-z0-9-]*)\.(model|thinking)$/

/**
 * The row a route that is not in the config yet would have at `path` — which
 * is how one is added: by setting its model or thinking, the same
 * write and the same reach as a route that is there (`ALLOWED_UNDER`) — or
 * null where the path is no such row.
 */
export function rowToAdd(config: Config, path: string): Setting | null {
  const found = NEW_ROUTE_ROW.exec(path)
  if (!found?.[1] || Object.hasOwn(config.workers.routes, found[1])) return null
  const name = found[1]
  const added = {
    ...config,
    workers: { ...config.workers, routes: { [name]: { harness: 'durable' as const } } },
  }
  const row = routeRows(added, name, false, () => THINKING_LEVELS).find((one) => one.path === path)
  return row
    ? { ...row, means: `${row.means}; there is no ${name} route yet, and this adds it` }
    : null
}

/**
 * What names an agents' account row, the machine's or a project's. Never the
 * harness's name, which nobody using Tade is shown: what new agents run as.
 */
export function accountSaidAs(): string[] {
  return [
    'agent account',
    'agents account',
    'agents’ account',
    'agents sign-in',
    'agents subscription',
  ]
}

/** The own sign-in as a choice says it: by the name somebody gave it, where they did. */
export function ownSignInSaid(called: string | null): string {
  return called === null ? 'own sign-in' : `${called} (own sign-in)`
}

/**
 * What a harness's own sign-in is called (`workers.default_names`): a label,
 * so it is a row beside the account rows, offered where there is another
 * sign-in to tell it from or a name is already given. It is `asked` with no
 * sentence of its own, unlike `accounts` (`ASKED` in `reach.ts`): naming one
 * signs nothing in.
 */
function nameRow(harness: { id: string; title: string }, called: string | null): Setting {
  return {
    path: `workers.default_names.${harness.id}`,
    title: 'Own sign-in name',
    means:
      'what your own sign-in is called wherever an account is shown or chosen; it still signs in where it always does',
    value: called ?? '',
    fallback: 'no name',
    type: { kind: 'text', placeholder: 'work' },
    live: true,
    keywords: ['default account name'],
    saidAs: ['own sign-in name', 'default account name'],
  }
}

/** An account choice's list: each option under the row's heading, the ones that are not a name labelled. */
export function accountsAbout(
  names: readonly string[],
  labels: Readonly<Record<string, string>>,
): Record<string, { group: string; note: string; label: string }> {
  const about: Record<string, { group: string; note: string; label: string }> = {}
  for (const [option, label] of Object.entries(labels))
    about[option] = { group: 'Accounts', note: '', label }
  for (const name of names) about[name] = { group: 'Accounts', note: '', label: name }
  return about
}

/**
 * Whose models a model row chooses among, where that is not the account the
 * machine's new agents run as: the orchestrator's, a size's own, or the one
 * every project on a route runs as. Undefined where it is, or for no such row.
 */
export function modelRowAccount(config: Config, path: string): string | null | undefined {
  const machine = accountFor(config, null, 'durable')
  const not = (one: string | null | undefined) => (one === machine ? undefined : one)
  if (path === 'orchestrator.model') return not(orchestratorAccount(config))
  const company = /^groups\.([a-z0-9-]+)\.orchestrator\.model$/.exec(path)?.[1]
  if (company) return not(orchestratorSettings(config, company).account ?? null)
  const size = /^workers\.sizes\.(small|medium|large)\.model$/.exec(path)?.[1]
  if (size) return not(sizeAccount(config, size as TaskSize, 'durable'))
  const route = /^workers\.routes\.([a-z0-9-]+)\.(?:model|fallback)$/.exec(path)?.[1]
  if (!route) return undefined
  const users = Object.keys(config.projects).filter(
    (one) => answersFor(config, one).worker === route,
  )
  const accounts = new Set(users.map((project) => accountFor(config, project, 'durable')))
  return accounts.size === 1 ? not([...accounts][0]) : undefined
}

/** A model row's type: its harness, and whose models where they are not the machine's. */
export function modelType(config: Config, harness: string, path: string): Setting['type'] {
  const account = modelRowAccount(config, path)
  return { kind: 'model', harness, ...(account === undefined ? {} : { account }) }
}

/** One route's rows: its model and thinking, then a model and thinking for each other harness. */
function routeRows(
  config: Config,
  name: string,
  main: boolean,
  thinksAt: (harness: string) => readonly ThinkingLevel[],
  modelLevels?: Readonly<Record<string, readonly ThinkingLevel[]>>,
): Setting[] {
  const route = config.workers.routes[name]
  const harness = route?.harness ?? 'durable'
  const at = `workers.routes.${name}`
  // The default route's rows keep the names they have always had; another
  // route's say which, and whose new agents it is.
  const title = main ? 'Agent' : `${name} route`
  const users = Object.keys(config.projects).filter(
    (one) => answersFor(config, one).worker === name,
  )
  const whose = main
    ? 'new agents'
    : `new agents in ${users.join(', ') || 'a project that names it'}`
  const catalog = catalogModelLevels(route?.model, route?.provider, modelLevels)
  const supported = catalog?.levels ?? thinksAt(harness)
  const rows: Setting[] = [
    {
      path: `${at}.model`,
      title: `${title} model`,
      means: `the model ${whose} start on; the harness picks when unset`,
      value: shown(route),
      fallback: 'the harness decides',
      type: modelType(config, harness, `${at}.model`),
      live: true,
    },
    // A second model for a content-policy refusal only, and only where the
    // harness declares it can move (`capabilities.refusalFallback`): a row
    // beside the model it stands in for, so it can be found and unset.
    {
      path: `${at}.fallback`,
      title: `${title} fallback model`,
      means: `the model ${whose} move to when a request is refused on content policy, from the next turn; rate limits and outages never move them, and unset means no fallback`,
      value: route?.fallback ?? '',
      fallback: 'no fallback',
      type: modelType(config, harness, `${at}.fallback`),
      live: true,
      keywords: ['refusal', 'content policy', 'fallback'],
    },
    {
      path: `${at}.thinking`,
      title: `${title} thinking`,
      means: `how hard ${whose} think; ${DEFAULT_THINKING} when unset, or the nearest a model can do; each agent can be changed from its pane`,
      value: route?.thinking ?? '',
      fallback: DEFAULT_THINKING,
      type: {
        kind: 'choice',
        options: [...supported],
        ...(catalog ? { only: catalog.id } : {}),
      },
      live: true,
    },
    // No harness row: there is one, Tade's own, and which it is is nobody's to
    // choose or read. `workers.routes.<name>.harness` still reads for a config
    // that names one (`gone.ts`).
  ]
  // Another harness than the route's: what an agent moved there from its pane,
  // or started there by name, begins on — never the route's own model, which
  // is a name that harness never heard of.
  for (const other of HARNESS_CHOICES.filter((one) => one.ready && one.id !== harness)) {
    const chosen = route?.harnesses?.[other.id as keyof NonNullable<typeof route.harnesses>]
    const named = main ? other.title : `${name} route ${other.title}`
    const where = `${whose} start on in ${other.title}`
    rows.push({
      path: `${at}.harnesses.${other.id}.model`,
      title: `${named} model`,
      means: `the model ${where}; ${other.title} picks when unset`,
      value: shown(chosen),
      fallback: `${other.title} decides`,
      type: { kind: 'model', harness: other.id },
      live: true,
    })
    rows.push({
      path: `${at}.harnesses.${other.id}.fallback`,
      title: `${named} fallback model`,
      means: `the model ${where} move to when a request is refused on content policy, from the next turn; unset means no fallback`,
      value: chosen?.fallback ?? '',
      fallback: 'no fallback',
      type: { kind: 'model', harness: other.id },
      live: true,
      keywords: ['refusal', 'content policy', 'fallback'],
    })
    const levels = thinksAt(other.id)
    if (levels.length === 0) continue
    rows.push({
      path: `${at}.harnesses.${other.id}.thinking`,
      title: `${named} thinking`,
      means: `how hard ${whose} think in ${other.title}; ${other.title} decides when unset`,
      value: chosen?.thinking ?? '',
      fallback: `${other.title} decides`,
      type: { kind: 'choice', options: [...levels] },
      live: true,
    })
  }
  return rows
}

/**
 * A model as its row shows it: `provider/id` where a provider is kept beside
 * it, and the provider said once. A route with a `provider` whose model row was
 * written as the row offers it — `anthropic/claude-…` — holds the provider
 * twice, which pi takes as one model (`--provider p --model p/id`), and the row
 * read back as `anthropic/anthropic/claude-…`.
 */
function shown(at: { provider?: string | undefined; model?: string | undefined } | undefined) {
  if (!at?.model) return ''
  if (!at.provider || at.model.startsWith(`${at.provider}/`)) return at.model
  return `${at.provider}/${at.model}`
}
