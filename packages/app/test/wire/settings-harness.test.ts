import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ConfigSchema } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { type AppState, initialState } from '../../src/model.ts'
import type { Wiring } from '../../src/wire/context.ts'
import { Settings } from '../../src/wire/settings.ts'
import { until } from './harness.ts'

// Changing a harness, and the two things that have to happen with it.
//
// Built by hand rather than through the window harness: what is under test is
// what one write does — which keys it clears, and who it tells — and a real
// window would answer that with a real workbench and three harnesses behind
// it. `settings.test.ts` is where a keystroke reaches this subject.

function world(over: { extensions?: boolean } = {}) {
  const home = tmp('tade-harness-')
  mkdirSync(home, { recursive: true })
  writeFileSync(
    join(home, 'config.yaml'),
    'orchestrator:\n  harness: durable\n  model: kimi-k2.6\n',
  )
  const asked: string[] = []
  const lines: Array<{ type: string; ts: string; detail: Record<string, unknown> }> = []
  let state: AppState = initialState()
  const wire = {
    opts: {
      home,
      config: ConfigSchema.parse({
        orchestrator: { harness: 'durable', model: 'kimi-k2.6' },
      }),
      client: {
        config: null as unknown,
        capabilitiesOf: () => null,
        // Every change is written down as `config_changed`, which is what
        // makes one findable and undoable; kept, so a row's history reads it.
        log: {
          append: async (line: { type: string; detail: Record<string, unknown> }) => {
            lines.push({ ...line, ts: new Date(1_000 + lines.length).toISOString() })
          },
        },
        events: async () => lines,
      },
      // What the extensions are handed, for a key with no field.
      extensions: over.extensions
        ? {
            reconfigure: async (extensions: Record<string, unknown>) =>
              void asked.push(`reconfigure ${Object.keys(extensions).join(',')}`),
            useProjects: () => {},
            useRouting: () => {},
            useServers: () => {},
          }
        : null,
    },
    get state() {
      return state
    },
    put: (next: AppState) => {
      state = next
    },
    live: null,
    now: () => 1_000,
    openedAt: 0,
    draw: () => {},
    journal: null,
    note: () => {},
  } as unknown as Wiring
  const settings = new Settings(wire, {
    loadAccounts: () => {},
    refreshModels: async () => void asked.push('refreshModels'),
    lookAtWhatIsInstalled: () => {},
    tellThinking: async () => null,
    moveThinker: (afterTurn: boolean) => void asked.push(`moveThinker afterTurn=${afterTurn}`),
    setupChanged: () => void asked.push('setupChanged'),
    openSetup: () => false,
    silence: () => {},
    holdSleep: () => {},
    away: () => ({ follow: () => {}, carry: async () => {} }),
  } as never)
  return { settings, asked, config: () => readFileSync(join(home, 'config.yaml'), 'utf8') }
}

describe('changing which harness the orchestrator talks through', () => {
  it('takes the model with it, and asks the new harness what it runs', async () => {
    const it_ = world()
    await it_.settings.write('orchestrator.harness', 'claude-code')
    const written = it_.config()
    expect(written).toContain('harness: claude-code')
    // A model belongs to the harness it was chosen in — pi's `kimi-k2.6` is a
    // name Claude Code never heard of — so it goes, and unset is the harness
    // deciding, which is where the setting sits before anybody chooses.
    expect(written).not.toContain('kimi-k2.6')
    // And the new harness has never been asked what it runs, which is the next
    // thing somebody opens: unasked, its model picker opens empty. (The list
    // that offered "pi, claude, codex" under it was the keyboard's row drawn
    // in the field's place — `settings.test.ts` holds that one.)
    expect(it_.asked).toEqual(['refreshModels'])
  })

  it('asks nobody when the harness did not actually change', async () => {
    // Choosing the harness you are already on is not a new choice, and may
    // not quietly take your model away either.
    const it_ = world()
    await it_.settings.write('orchestrator.harness', 'durable')
    expect(it_.config()).toContain('kimi-k2.6')
    expect(it_.asked).toEqual([])
  })

  it('asks nobody for a setting that is not a harness', async () => {
    const it_ = world()
    await it_.settings.write('orchestrator.reflect', 'false')
    expect(it_.config()).toContain('kimi-k2.6')
    expect(it_.asked).toEqual([])
  })
})

describe('a key with no field, written by the one door', () => {
  // Connect Slack keeping a token, Connect GitHub keeping an App: an
  // extension's own key means nothing until the extension has it, so the door
  // hands the extensions the config as the Settings page does — and a key that
  // is not an extension's asks nothing of them.
  it('hands an extension’s key to the extensions, and nothing else to them', async () => {
    const it_ = world({ extensions: true })
    await it_.settings.writeKey('extensions.intake.slack_token', 'xoxb-kept', 'not set', {
      by: 'connect slack',
    })
    expect(it_.config()).toContain('slack_token: xoxb-kept')
    expect(it_.asked).toEqual(['reconfigure intake', 'setupChanged'])
    await it_.settings.writeKey('agents.keep_awake', true, 'false')
    expect(it_.asked).toHaveLength(2)
  })

  it('starts the orchestrator again as an account written through this door, at once', async () => {
    // Without it the file said one account and the orchestrator went on as
    // whoever it started as: "Not logged in", on a sign-in never made.
    const it_ = world()
    await it_.settings.writeKey(
      'accounts',
      { personal: { harness: 'durable' } } as never,
      'not set',
    )
    expect(it_.asked).toEqual([])
    await it_.settings.writeKey('orchestrator.account', 'personal', '', { by: 'connect' })
    expect(it_.config()).toContain('account: personal')
    expect(it_.asked).toEqual(['moveThinker afterTurn=false'])
  })

  it('says which rows are changed, and each one’s history with whose words, a key’s only as set', async () => {
    const it_ = world()
    // The file names a model, so that row is somebody's; nothing else is yet.
    expect(it_.settings.changed()).toEqual(['orchestrator.model'])
    await it_.settings.write('agents.commit', 'never', 'orchestrator', 'never commit for me')
    await it_.settings.write('agents.commit', 'own-files')
    // Back at its fallback is not changed, whatever its history says.
    expect(it_.settings.changed()).toEqual(['orchestrator.model'])
    await until(
      'both written down',
      async () => (await it_.settings.history('agents.commit')).length === 2,
    )
    expect(await it_.settings.history('agents.commit')).toMatchObject([
      { path: 'agents.commit', by: 'window', was: 'never', now: 'own-files' },
      { by: 'orchestrator', was: 'own-files', now: 'never', said: 'never commit for me' },
    ])
    await it_.settings.writeKey('extensions.intake.github_app_key', 'pem-secret', 'not set')
    await until(
      'the key written down',
      async () => (await it_.settings.history('extensions.intake.github_app_key')).length === 1,
    )
    expect(await it_.settings.history('extensions.intake.github_app_key')).toMatchObject([
      { was: 'not set', now: 'set' },
    ])
  })

  it('lists the GitHub App’s private key where intake is not loaded', () => {
    // A local Tade loads no intake, which declares the key; Connect GitHub
    // still writes it there, so Settings must still show it.
    const it_ = world()
    const found = it_.settings
      .rows()
      .flatMap((group) => group.settings)
      .find((one) => one.path === 'extensions.intake.github_app_key')
    expect(found).toBeDefined()
  })
})
