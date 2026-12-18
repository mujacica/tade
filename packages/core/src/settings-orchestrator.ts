import type { Config, ThinkingLevel } from './config.ts'
import { HARNESS_CHOICES } from './model.ts'
import { PERSONALITIES, PERSONALITY_ABOUT } from './personality.ts'
import { orchestratorAccount, ownSignInName } from './project.ts'
import type { Setting, SettingGroup } from './settings.ts'
import { accountsAbout, ownSignInSaid } from './settings-models.ts'

// The one you talk to: what it runs in, on and at, and when Tade makes its
// conversation shorter. Its own file because `settings.ts` is at its budget,
// the reason `settings-keep.ts` gives.

/** Where the profile is, as the person would find it: `youProfilePath` under the usual home. */
const YOU_FILE_SAID = '~/.tade/personality/you.json'

/** `levels` is what its harness can be told to think at, least to most. */
export function orchestratorGroup(config: Config, levels: readonly ThinkingLevel[]): SettingGroup {
  return {
    id: 'orchestrator',
    title: 'Orchestrator',
    about: 'The one you talk to.',
    settings: [
      {
        path: 'orchestrator.harness',
        title: 'Harness',
        means: 'the program you talk through; each harness keeps its own conversation',
        value: config.orchestrator.harness,
        fallback: 'durable',
        // Only the harnesses that can be the thing you talk to.
        type: {
          kind: 'choice',
          options: HARNESS_CHOICES.filter((one) => one.orchestrates).map((one) => one.id),
        },
        keywords: ['claude', 'code', 'pi', 'durable', 'agent'],
        live: false,
      },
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
        type: { kind: 'model', harness: config.orchestrator.harness },
        live: false,
      },
      {
        path: 'orchestrator.thinking',
        title: 'Thinking',
        means: 'how hard it thinks before it answers; it moves from its next reply',
        value: config.orchestrator.thinking ?? '',
        fallback: 'the harness decides',
        type: { kind: 'choice', options: [...levels] },
        live: true,
      },
      ...accountRow(config),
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
        path: 'orchestrator.reflect',
        title: 'Look back at finished tasks',
        means: 'write down a lesson when a task lands, if there is one to write',
        value: String(config.orchestrator.reflect),
        fallback: 'true',
        type: { kind: 'flag' },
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
    ],
  }
}

/**
 * Which of its harness's sign-ins it runs as, where somebody has added one
 * beside the harness's own: the way off a plan that has run out, since an
 * orchestrator out of turns cannot be asked to move itself. Choosing one
 * starts it again there at once, its conversation carried with it.
 */
function accountRow(config: Config): Setting[] {
  const harness = HARNESS_CHOICES.find((one) => one.id === config.orchestrator.harness)
  const names = Object.keys(config.accounts).filter(
    (name) => config.accounts[name]?.harness === config.orchestrator.harness,
  )
  if (!harness || names.length === 0) return []
  const own = ownSignInSaid(harness.title, ownSignInName(config, harness.id))
  return [
    {
      path: 'orchestrator.account',
      title: 'Account',
      means: `which of your ${harness.title} sign-ins you talk through; it starts again on it at once, its conversation with it`,
      value: orchestratorAccount(config) ?? '',
      fallback: own,
      type: {
        kind: 'choice',
        options: ['', ...names],
        list: true,
        about: accountsAbout(harness.title, names, { '': own }),
      },
      live: true,
      keywords: [`${harness.title} sign-in`, `${harness.title} subscription`, 'plan', 'quota'],
    },
  ]
}
