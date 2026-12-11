import { describe, expect, it } from 'vitest'
import {
  appSteps,
  explain,
  SCREENS,
  screenAfter,
  screenOf,
  stepLine,
  waitsSaid,
} from '../src/desk/setup-flow.js'
import type { SetupFacts } from '../src/setup.ts'
import { wizardOf } from '../src/wizard.ts'

// The guided Setup's words and order, as the page draws them
// (`desk/setup-flow.js`): which screen follows which, a refusal said as what
// happened and what to do with its own words kept for Details, and each app's
// numbered steps. The drawing is `scripts/browser-desk.ts`'s.

const FACTS: SetupFacts = {
  passkey: true,
  mode: 'personal',
  origin: 'http://localhost:7480',
  github: null,
  models: [],
  sentry: { dsn: false, token: false },
  jev: false,
  hooks: { github: false, slack: false, linear: false, sentry: false },
}

describe('the screens', () => {
  it('go welcome, the five steps in order, then the checklist', () => {
    expect(SCREENS).toEqual(['welcome', 'models', 'github', 'address', 'apps', 'extras', 'done'])
    expect(screenAfter('welcome')).toBe('models')
    expect(screenAfter('extras')).toBe('done')
    expect(screenAfter('done')).toBe('done')
    expect(screenAfter('nowhere')).toBe('done')
  })

  it('open on the welcome until a model is kept, then on the checklist, unless one is asked for', () => {
    expect(screenOf(null, wizardOf(FACTS))).toBe('welcome')
    expect(screenOf(null, wizardOf({ ...FACTS, models: ['anthropic'] }))).toBe('done')
    expect(screenOf('apps', wizardOf(FACTS))).toBe('apps')
    expect(screenOf('../etc', wizardOf(FACTS))).toBe('welcome')
  })

  it('say which step of five and whether it is needed', () => {
    const wizard = wizardOf(FACTS)
    expect(stepLine(wizard, 'models')).toBe('Step 1 of 5 · needed')
    expect(stepLine(wizard, 'github')).toBe('Step 2 of 5 · recommended')
    expect(stepLine(wizard, 'models', 'Claude subscription')).toBe(
      'Step 1 of 5 · Claude subscription',
    )
  })

  it('say how long a sign-in still waits, and when it ran out', () => {
    expect(waitsSaid(552_000)).toBe('waits 9:12 more')
    expect(waitsSaid(1)).toBe('waits 0:01 more')
    expect(waitsSaid(0)).toBe('The sign-in ran out. Start again.')
  })
})

describe('a refusal', () => {
  it('says what happened and what to do, with the program’s own words under Details', () => {
    const raw = 'claude setup-token ended (127) before a link to sign in at: sh: claude: not found'
    expect(explain(raw, { harness: 'claude-code' })).toEqual({
      said: 'Claude Code isn’t installed on this server.',
      fix: 'Install Claude Code on the server, then press Try again.',
      details: raw,
    })
    expect(explain('codex ended (127): codex: command not found', { harness: 'codex' }).said).toBe(
      'Codex isn’t installed on this server.',
    )
  })

  it('names a refused key, an unreachable provider and a wrong shape plainly', () => {
    expect(explain('openrouter.ai did not take that key (401)').said).toBe('That key was refused.')
    expect(
      explain('api.anthropic.com could not be reached to try the key: no answer within 15 seconds')
        .said,
    ).toContain('couldn’t reach the provider')
    expect(explain('that is not the shape of an OpenRouter key').said).toContain(
      'doesn’t look right',
    )
    expect(explain('not approved').said).toBe('Your passkey didn’t approve it.')
    expect(explain('The server did not answer within 150 seconds.').said).toBe(
      'The server didn’t answer in time.',
    )
  })

  it('is said as itself where nothing here knows it, never guessed at', () => {
    expect(explain('GitHub did not make it: name taken')).toEqual({
      said: 'GitHub did not make it: name taken.',
      fix: null,
      details: null,
    })
    expect(explain('').said).toContain('said nothing more')
  })
})

describe('an app’s steps', () => {
  it('give Slack’s webhook where there is a name, and Socket Mode where there is none', () => {
    const named = wizardOf({ ...FACTS, origin: 'https://next.tade.example' })
    const slack = named.apps.find((one) => one.id === 'slack')!
    const steps = appSteps(slack)
    expect(steps[0]?.copy).toBe('https://next.tade.example/hooks/slack')
    expect(steps.map((one) => one.field?.name).filter(Boolean)).toEqual([
      'hooks.slack',
      'slack.bot',
    ])

    const here = appSteps(wizardOf(FACTS).apps.find((one) => one.id === 'slack')!)
    expect(here.some((one) => one.copy)).toBe(false)
    expect(here.map((one) => one.field?.name).filter(Boolean)).toEqual(['slack.app', 'slack.bot'])
  })

  it('give Linear’s install link once its client ID is held, and Sentry’s URL to paste', () => {
    const origin = 'https://next.tade.example'
    const linear = (clientId: string | null) =>
      appSteps(
        wizardOf({
          ...FACTS,
          origin,
          linear: { clientId, clientSecret: false, token: false },
        }).apps.find((one) => one.id === 'linear')!,
      )
    expect(linear(null)).toHaveLength(3)
    expect(linear('abcdefabcdefabcdef')[3]?.open).toContain('linear.app/oauth/authorize')
    const sentry = appSteps(wizardOf({ ...FACTS, origin }).apps.find((one) => one.id === 'sentry')!)
    expect(sentry[0]?.copy).toBe(`${origin}/hooks/sentry`)
    expect(sentry[2]?.field?.name).toBe('hooks.sentry')
  })
})
