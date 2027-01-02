import { tadeOffers } from './account-cards.ts'
import { orchestratorUnsaid } from './account-use.ts'
import { OWN_SIGN_IN } from './borrows.ts'
import { accountsOfCompany, companiesOf } from './companies.ts'
import { type Config, THINKING_LEVELS, type ThinkingLevel } from './config.ts'
import { groupTitle } from './groups.ts'
import { accountSaid } from './links.ts'
import { HARNESS_CHOICES } from './model.ts'
import { orchestratorAt, perCompany, reachSays, switchSays } from './orchestrators.ts'
import { accountsOffered, ownSignInOn } from './own-sign-in.ts'
import { PERSONALITIES, PERSONALITY_ABOUT } from './personality.ts'
import { ownSignInName } from './project.ts'
import { catalogModelLevels } from './routes.ts'
import type { Setting, SettingGroup } from './settings.ts'
import { accountsAbout, asChosen, modelType, NO_ACCOUNT, ownSignInSaid } from './settings-models.ts'
import { DEFAULT_THINKING } from './thinking.ts'

// The one you talk to: what it runs in, on and at, and when Tade makes its
// conversation shorter. Its own file because `settings.ts` is at its budget,
// the reason `settings-keep.ts` gives.

/** Where the profile is, as the person would find it: `youProfilePath` under the usual home. */
const YOU_FILE_SAID = '~/.tade/personality/you.json'

/** `levels` is what its harness can be told to think at, least to most. */
export function orchestratorGroup(
  config: Config,
  levels: readonly ThinkingLevel[],
  modelLevels?: Readonly<Record<string, readonly ThinkingLevel[]>>,
  boxed = false,
): SettingGroup {
  const catalog = catalogModelLevels(
    config.orchestrator.model,
    config.orchestrator.provider,
    modelLevels,
  )
  const supported = catalog?.levels ?? levels
  return {
    id: 'orchestrator',
    title: 'Orchestrator',
    about: 'The one you talk to.',
    settings: [
      // No harness row: the orchestrator runs on Tade's own harness, which is
      // nobody's to choose or read. `orchestrator.harness` still reads (`gone.ts`).
      {
        path: 'orchestrator.model',
        title: 'Model',
        means: 'what you talk to. Omit to use whatever the harness is logged in to',
        value: config.orchestrator.model
          ? config.orchestrator.provider
            ? `${config.orchestrator.provider}/${config.orchestrator.model}`
            : config.orchestrator.model
          : '',
        fallback: 'the harness decides',
        type: modelType(config, config.orchestrator.harness, 'orchestrator.model'),
        // Started again on it as it is saved, its conversation with it (`Settings.followed`).
        live: true,
      },
      {
        path: 'orchestrator.thinking',
        title: 'Thinking',
        means: `how hard it thinks before it answers; ${DEFAULT_THINKING} when unset, or the nearest its model can do; it moves from its next reply`,
        value: config.orchestrator.thinking ?? '',
        fallback: DEFAULT_THINKING,
        type: {
          kind: 'choice',
          options: [...supported],
          ...(catalog ? { only: catalog.id } : {}),
        },
        live: true,
      },
      {
        path: 'orchestrator.provider',
        title: 'Provider',
        means: 'the provider everything said to the orchestrator is sent to, beside its model',
        value: config.orchestrator.provider ?? '',
        fallback: 'the model names it',
        type: { kind: 'text', placeholder: 'anthropic' },
        live: false,
      },
      ...accountRow(config),
      // A Tade Server has one for each person, and none for a company yet.
      ...(boxed ? [] : perCompanyRow(config)),
      {
        // Live: a change to what it is told starts it again on the same
        // conversation between turns (`wire/keeping.ts`), which reads that
        // conversation whole once — so it is said, not hidden.
        path: 'orchestrator.personality',
        saidAs: [
          'personality of yours',
          'your personality',
          'a personality',
          'grumpy personality',
          "orchestrator's personality",
          'orchestrator’s personality',
          'mission control',
          'grumpy senior',
        ],
        title: 'Personality',
        means:
          'how it sounds — its wording and humour, never what it does or may change. It moves between turns, and switching reads its conversation again once',
        value: config.orchestrator.personality,
        fallback: 'vanilla',
        type: {
          kind: 'choice',
          options: [...PERSONALITIES],
          list: true,
          about: Object.fromEntries(
            PERSONALITIES.map((name) => [
              name,
              {
                group: 'Personality',
                note: PERSONALITY_ABOUT[name].note,
                label: PERSONALITY_ABOUT[name].label,
              },
            ]),
          ),
        },
        keywords: [
          'tone',
          'style',
          'character',
          'vanilla',
          'mission control',
          'grumpy',
          'grumpy senior',
        ],
        live: true,
      },
      {
        // `never` (`reach.ts`): only the person decides what is read about
        // them. Read at the orchestrator's next start or the next look at
        // what it would be told, which is when an off deletes the file.
        path: 'orchestrator.learn_you',
        title: 'Learn how you talk',
        means: `for the You personality: count your habits out of what you say to it — how long, how direct, which languages, a few common phrases, never a sentence of yours — into ${YOU_FILE_SAID}. Counted again when its conversation starts fresh; off deletes it`,
        value: String(config.orchestrator.learn_you),
        fallback: 'false',
        type: { kind: 'flag' },
        keywords: ['learn', 'my style', 'how i talk', 'sound like me', 'profile'],
        live: true,
      },
      {
        // Read by the window between turns, so it moves at once.
        path: 'orchestrator.compact_at',
        saidAs: ['compact at', 'compact your context', 'when you compact'],
        title: 'Compact at',
        means:
          'how full its context may get before Tade compacts it — between turns, never while you type — keeping the conversation and its session, shorter. 0 leaves it to the harness',
        value: String(config.orchestrator.compact_at),
        fallback: '80',
        type: { kind: 'number', unit: '% of its context' },
        keywords: ['context', 'compaction', 'compact', 'summarise', 'full', 'tokens', 'limit'],
        live: true,
      },
      {
        // Read at each start of a job, so it moves at once.
        path: 'orchestrator.background.most',
        saidAs: ['background jobs', 'jobs at once'],
        title: 'Background jobs at once',
        means:
          'how many long commands and helpers it may leave running at once so it can keep answering; one more is refused until one ends',
        value: String(config.orchestrator.background.most),
        fallback: '4',
        type: { kind: 'number', unit: 'jobs' },
        keywords: ['background', 'jobs', 'async', 'parallel', 'helpers', 'commands', 'running'],
        live: true,
      },
      {
        path: 'orchestrator.background.limit_minutes',
        saidAs: ['background time limit', 'job time limit'],
        title: 'Background job time limit',
        means:
          'how long a command it left in the background may run before it is stopped, unless it asked for less',
        value: String(config.orchestrator.background.limit_minutes),
        fallback: '30',
        type: { kind: 'number', unit: 'minutes' },
        keywords: ['background', 'jobs', 'timeout', 'limit', 'minutes', 'deadline'],
        live: true,
      },
    ],
  }
}

/** One orchestrator for every project or one per company: a question only where there are companies. */
function perCompanyRow(config: Config): Setting[] {
  if (companiesOf(config).length === 0) return []
  const on = perCompany(config)
  return [
    {
      path: 'orchestrator.per_company',
      title: 'One for each company',
      means:
        'whether each company has an orchestrator of its own, which hears of its projects alone, beside the one for everything else',
      value: String(on),
      fallback: 'false',
      type: { kind: 'flag' },
      live: true,
      says: { name: on ? 'Turned off' : 'Turned on', lines: switchSays(config, !on) },
      keywords: ['company', 'companies', 'separate', 'client'],
    },
  ]
}

/** A company's own orchestrator, on its group's page: which account it runs on, and what Tade hears of it. */
export function companyOrchestratorRows(config: Config, company: string): Setting[] {
  if (!perCompany(config) || !companiesOf(config).includes(company)) return []
  const section = 'Its orchestrator'
  const { account, provider, model, thinking } = config.groups[company]?.orchestrator ?? {}
  const reaches = config.groups[company]?.tade_reaches === true
  const next = config.groups[company]?.orchestrator?.when_full ?? []
  const names = accountsOfCompany(config, company).map((one) => one ?? 'default')
  const about = Object.fromEntries(
    names.map((one) => [
      one,
      {
        group: 'Accounts',
        note: '',
        label: accountSaid(config, one === 'default' ? null : one),
      },
    ]),
  )
  return [
    {
      path: orchestratorAt(company, 'account'),
      title: 'Its orchestrator’s account',
      means: `which of ${groupTitle(config, company)}’s accounts its orchestrator runs on; no project has to link it`,
      value: account ?? '',
      fallback: names.length === 0 ? 'no account yet' : 'not chosen, so it does not run',
      type: { kind: 'choice', options: names, list: true, about },
      live: true,
      section,
      scope: company,
    },
    // Only where there is another of its accounts to go on as, or one is named already.
    ...(names.length > 1 || next.length > 0
      ? [
          {
            path: orchestratorAt(company, 'when_full'),
            title: 'Its orchestrator’s accounts when its plan is full',
            means: `which of ${groupTitle(config, company)}’s accounts its orchestrator goes on as, in order, while its own has used up its plan, and back once there is room; none named, it stays where it is`,
            value: next.join(' '),
            fallback: 'none: it stays on its own',
            type: { kind: 'text', placeholder: names.join(' '), list: true } as const,
            live: true,
            section,
            scope: company,
            keywords: ['swap', 'limit', 'run out', 'quota', 'plan'],
          },
        ]
      : []),
    {
      path: orchestratorAt(company, 'model'),
      title: 'Its orchestrator’s model',
      means: 'what it thinks on; its account decides where nothing is chosen',
      value: model ? (provider ? `${provider}/${model}` : model) : '',
      fallback: 'the harness decides',
      type: modelType(config, 'durable', orchestratorAt(company, 'model')),
      live: true,
      section,
      scope: company,
    },
    {
      path: orchestratorAt(company, 'thinking'),
      title: 'Its orchestrator’s thinking',
      means: `how hard it thinks before it answers; ${DEFAULT_THINKING} when unset, or the nearest its model can do; it moves from its next reply`,
      value: thinking ?? '',
      fallback: DEFAULT_THINKING,
      type: { kind: 'choice', options: [...THINKING_LEVELS] },
      live: true,
      section,
      scope: company,
    },
    {
      path: `groups.${company}.tade_reaches`,
      title: 'Tade hears of it too',
      means: `whether Tade’s own orchestrator is told of ${groupTitle(config, company)} and may steer its agents`,
      value: String(reaches),
      fallback: 'false',
      type: { kind: 'flag' },
      live: true,
      says: {
        name: reaches ? 'Turned off' : 'Turned on',
        lines: reachSays(config, company, !reaches),
      },
      section,
      scope: company,
    },
  ]
}

/**
 * Which of its harness's sign-ins it runs as, where somebody has added one
 * beside the harness's own: the way off a plan that has run out, since an
 * orchestrator out of turns cannot be asked to move itself. Choosing one
 * starts it again there at once, its conversation carried with it.
 */
function accountRow(config: Config): Setting[] {
  const harness = HARNESS_CHOICES.find((one) => one.id === config.orchestrator.harness)
  const offered = accountsOffered(config, config.orchestrator.harness)
  // A company's too, where every project Tade hears of links it (`tadeOffers`).
  const shared = perCompany(config)
    ? tadeOffers(config, null).flatMap(({ account, off }) =>
        account !== null && off === '' && !offered.includes(account) ? [account] : [],
      )
    : []
  const names = [...offered, ...shared]
  const on = ownSignInOn(config)
  if (!harness || names.length === 0) return []
  const own = on ? ownSignInSaid(ownSignInName(config, harness.id)) : NO_ACCOUNT
  return [
    {
      path: 'orchestrator.account',
      title: 'Account',
      means:
        'which of your sign-ins you talk through; it starts again on it at once, its conversation with it',
      value: asChosen(config, harness.id, config.orchestrator.account),
      fallback: orchestratorUnsaid(config) === null ? own : NO_ACCOUNT,
      type: {
        kind: 'choice',
        options: [...(on ? [OWN_SIGN_IN] : []), ...names],
        list: true,
        about: accountsAbout(names, on ? { [OWN_SIGN_IN]: own } : {}),
      },
      live: true,
      keywords: ['sign-in', 'subscription', 'plan', 'quota'],
    },
    {
      path: 'orchestrator.when_full',
      title: 'Accounts when its plan is full',
      means:
        'the accounts it goes on as, in order, while its own has used up its plan, and back once there is room, its conversation with it; none named, it stays where it is',
      value: (config.orchestrator.when_full ?? []).join(' '),
      fallback: 'none: it stays on its own',
      type: { kind: 'text', placeholder: 'work default', list: true },
      live: true,
      keywords: ['swap', 'limit', 'run out', 'quota', 'plan'],
      saidAs: ['orchestrator accounts when full', 'accounts when its plan is full'],
    },
  ]
}
