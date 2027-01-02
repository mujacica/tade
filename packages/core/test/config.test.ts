import { chmod, mkdtemp, readFile, stat, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { awayProblems } from '../src/away.ts'
import { checksFor } from '../src/checks.ts'
import { ConfigSchema, updateCheckEvery } from '../src/config.ts'
import {
  configRefused,
  loadConfig,
  parseConfig,
  unknownSays,
  writeSetting,
} from '../src/config-file.ts'
import { conversationsKept } from '../src/conversations-kept.ts'
import { LANES_ARE_TADES, NOTHING_TO_ADOPT, ONE_HARNESS } from '../src/gone.ts'
import { ownAnswers } from '../src/groups.ts'
import { GIVE_WAY_DEFAULT } from '../src/priority.ts'
import {
  accountFor,
  isOwnSignIn,
  orchestratorAccount,
  ownSignInName,
  pushDefault,
  pushFor,
  pushNeedsABranch,
  pushProblems,
  signInChosen,
  signInUse,
  workspaceFor,
} from '../src/project.ts'

describe('parseConfig', () => {
  it('fills defaults for an empty file', () => {
    const r = parseConfig('')
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.config.workspace.driver).toBe('pty')
    expect(r.config.workers.default).toBe('default')
    expect(r.config.workers.routes.default?.harness).toBe('durable')
    expect(r.config.workers.sizes).toEqual({})
    expect(r.config.projects).toEqual({})
  })

  it('reads a project root written with ~ as the home’s, so no reader runs git in a literal ~', () => {
    // vrolta on 2026-10-17: `root: ~/vrolta`, and the queue's look at its
    // checkout failed with "cannot change to '~/vrolta'", holding its work.
    const r = parseConfig(
      'projects:\n  vrolta: { root: ~/vrolta }\n  home: { root: "~" }\n  shop: { root: /src/shop }\n',
    )
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.config.projects.vrolta?.root).toBe(join(homedir(), 'vrolta'))
    expect(r.config.projects.home?.root).toBe(homedir())
    expect(r.config.projects.shop?.root).toBe('/src/shop')
  })

  it('reads the old voice settings as what is true now, and says so', () => {
    const old = parseConfig(
      'surfaces: { voice: { muted: false, stt: { driver: openai }, attention: { quiet: 23:00-07:00, budget: 3 } } }',
    )
    expect(old.ok).toBe(true)
    if (!old.ok) return
    // Quiet hours and the budget were always the phone's too: kept, under the phone.
    expect(old.config.surfaces.web.attention).toEqual({ quiet: '23:00-07:00', budget: 3 })
    expect(old.warnings.join('\n')).toContain(
      'surfaces.voice.attention is read as surfaces.web.attention',
    )
    // The rest is gone, and said, never refused.
    expect(old.warnings.join('\n')).toContain('surfaces.voice is ignored')
    expect('voice' in old.config.surfaces).toBe(false)
  })

  it('keeps the new quiet hours where both are written', () => {
    const both = parseConfig(
      'surfaces: { voice: { attention: { quiet: 23:00-07:00 } }, web: { attention: { quiet: 21:00-06:00 } } }',
    )
    expect(both.ok && both.config.surfaces.web.attention.quiet).toBe('21:00-06:00')
  })

  it('accepts a fully populated config', () => {
    const r = parseConfig(`
workspace: { driver: tmux, adopt: true }
orchestrator: { harness: pi, provider: anthropic, model: claude-opus-5 }
workers:
  default: cheap
  routes:
    cheap: { provider: openrouter, model: deepseek/deepseek-v3 }
    subscription: { provider: anthropic, model: claude-opus-5, thinking: high }
surfaces:
  voice:
    stt: { driver: groq, language: en, api_key_env: GROQ_API_KEY }
    mic: { driver: ffmpeg, device: ":1" }
projects:
  checkout: { root: ~/src/checkout, brief: "Payments.", worker: subscription, max_parallel: 2 }
`)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(ownAnswers(r.config, 'checkout').max_parallel).toBe(2)
    expect(r.config.workers.routes.subscription?.thinking).toBe('high')
  })

  it('ignores a setting Tade no longer has, and says so rather than refusing the file', () => {
    // Sandboxes are gone, and people have them written down. Refusing the
    // whole file over one would take away everything else they wrote at the
    // same time, and accepting it silently would read like a promise.
    const r = parseConfig(`
workers:
  routes:
    default: { model: claude-opus-5, sandbox: seatbelt }
mcp:
  servers:
    linear: { enabled: true, sandbox: bwrap }
projects:
  checkout: { root: ~/src/checkout }
`)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    // Everything beside it survives, which is the whole point of not refusing.
    expect(r.config.workers.routes.default?.model).toBe('claude-opus-5')
    expect(r.config.mcp.servers.linear?.enabled).toBe(true)
    expect(r.config.projects.checkout?.root).toBe(join(homedir(), 'src/checkout'))
    expect(r.warnings).toHaveLength(2)
    expect(r.warnings[0]).toContain('workers.routes.default.sandbox')
    expect(r.warnings[0]).toContain('sandboxes are gone')
    expect(r.warnings[1]).toContain('mcp.servers.linear.sandbox')
  })

  it('says nothing about a config that names no setting Tade has dropped', () => {
    const r = parseConfig('workers:\n  routes:\n    default: { model: claude-opus-5 }\n')
    expect(r.ok && r.warnings).toEqual([])
  })

  it('leaves a key called sandbox alone where no rule names one', () => {
    // The rules are shapes, not the word: `mcp.servers.<name>.env.sandbox` is
    // somebody's environment variable and none of Tade's business.
    const r = parseConfig(
      'mcp:\n  servers:\n    linear: { enabled: true, env: { sandbox: "yes" } }\n',
    )
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.warnings).toEqual([])
    expect(r.config.mcp.servers.linear?.env).toEqual({ sandbox: 'yes' })
  })

  it('ignores from_ci and says what is true instead, at either level', () => {
    // It chose what a reading of somebody's CI was good for, because a reading
    // was a guess and `.tade/checks.yaml` was the definition. The reading is
    // the definition now, there is no manifest to adopt into, and so there is
    // nothing left for the key to choose between. Ignored rather than refused:
    // somebody wrote it, and refusing the file takes away everything else they
    // wrote at the same time.
    const r = parseConfig(
      'checks:\n  from_ci: run\nprojects:\n  demo:\n    root: /tmp/demo\n    checks:\n      from_ci: off\n',
    )
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.warnings.join('\n')).toContain('checks.from_ci is ignored')
    expect(r.warnings.join('\n')).toContain('projects.demo.checks.from_ci is ignored')
    expect(r.warnings.join('\n')).toContain('read from its CI workflows and its commit hook')
    expect('from_ci' in r.config.checks).toBe(false)
  })

  it('reads the ten settings folded away, and says what each is now', () => {
    // Nobody changed any of them in three months, and each is a constant, a
    // row there already is, or one row of five (`settings-redesign.md` §3).
    // An old file still loads, keeps what it meant, and is told.
    const r = parseConfig(
      [
        'checks:',
        '  keep: 50',
        'telemetry:',
        '  driver: sentry',
        '  environment: ci',
        'disk:',
        '  warn_below_percent: 10',
        '  transcripts: delete',
        '  transcripts_days: 7',
        'conversations:',
        '  archive: true',
        '  keep_days: 0',
        '  keep_gb: 2',
        'projects:',
        '  demo:',
        '    root: /tmp/demo',
        '    checks:',
        '      keep: 9',
        '',
      ].join('\n'),
    )
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const said = r.warnings.join('\n')
    for (const key of [
      'checks.keep',
      'projects.demo.checks.keep',
      'telemetry.environment',
      'telemetry.driver',
      'disk.warn_below_percent',
      'disk.transcripts',
      'disk.transcripts_days',
    ]) {
      expect(said).toContain(`${key} is ignored`)
    }
    expect(said).toContain('machine.name')
    expect(said).toContain(
      'conversations.archive, conversations.keep_days, conversations.keep_gb are read as conversations.keep: 2 GB',
    )
    expect(r.config.conversations).toEqual({ keep: '2 GB' })
    expect('keep' in r.config.checks).toBe(false)
    expect(ownAnswers(r.config, 'demo').checks).toEqual({})
  })

  it('drops the lessons switch and says what became of lessons', () => {
    const r = parseConfig('orchestrator:\n  reflect: false\n')
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.warnings.join('\n')).toContain('orchestrator.reflect is ignored')
    expect('reflect' in r.config.orchestrator).toBe(false)
  })

  it('reads an archive turned off as delete, and a reporter of none as nothing sent', () => {
    const r = parseConfig(
      'telemetry:\n  driver: none\n  dsn: https://k@o1.ingest.sentry.io/1\nconversations:\n  archive: false\n',
    )
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.config.conversations.keep).toBe('delete')
    expect(r.config.telemetry).toMatchObject({
      errors: false,
      logs: false,
      metrics: false,
      agents: false,
      traces: 0,
    })
    expect(r.warnings.join('\n')).toContain('telemetry.driver: none is read as every switch')
    // Both written, the new key stands.
    const both = parseConfig('conversations:\n  keep: keep\n  keep_days: 3\n')
    expect(both.ok && both.config.conversations.keep).toBe('keep')
    expect(both.ok && both.warnings.join('\n')).toContain('conversations.keep is there too')
  })

  it('ignores a user for agents, at either level, and says they run as you', () => {
    // Agents ran as a Unix user of their own through a sudo rule. Every
    // machine is one person's, so they run as whoever runs Tade; a config that
    // still names one keeps loading, and says so.
    const r = parseConfig(
      'agents:\n  user: tade-agent\n  commit: never\nprojects:\n  demo:\n    root: /tmp/demo\n    user: tade-demo\n',
    )
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.warnings.join('\n')).toContain('agents.user is ignored')
    expect(r.warnings.join('\n')).toContain('projects.demo.user is ignored')
    expect(r.warnings.join('\n')).toContain('agents run as whoever runs Tade')
    expect(r.config.agents.commit).toBe('never')
    expect('user' in r.config.agents).toBe(false)
    expect(r.config.projects.demo?.root).toBe('/tmp/demo')
  })

  it('ignores the away view’s settings and drafts switches, and says a phone uses the window’s', () => {
    // Each turned on a route the away page's own Settings and workflows pages
    // used; the page has neither now, so a config that still names them keeps
    // loading, and says so.
    const r = parseConfig(
      'surfaces:\n  web:\n    enabled: true\n    settings: false\n    drafts: true\n    acting: false\n',
    )
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.warnings.join('\n')).toContain('surfaces.web.settings is ignored')
    expect(r.warnings.join('\n')).toContain('surfaces.web.drafts is ignored')
    expect(r.warnings.join('\n')).toContain('on the Desk')
    expect(r.config.surfaces.web.acting).toBe(false)
    expect('settings' in r.config.surfaces.web).toBe(false)
  })

  it('ignores asking Seer, and says Seer is asked in Sentry itself', () => {
    // The Sentry extension asked Seer for a root cause unless this was false;
    // it no longer does, so a config that still says either keeps loading.
    const r = parseConfig('extensions:\n  sentry:\n    org: acme\n    seer: false\n')
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.warnings.join('\n')).toContain(
      'extensions.sentry.seer is ignored: Seer is asked in Sentry itself now',
    )
    expect(r.config.extensions.sentry).toEqual({ org: 'acme' })
  })

  it('ignores the local door’s and Slack’s intake grants, and says a Tade Server’s sources are what is left', () => {
    // Both were sources once: a config that still grants them keeps loading,
    // with the grants it can still honour, and says so.
    const r = parseConfig(
      [
        'surfaces:',
        '  intake:',
        '    enabled: true',
        '    sources:',
        '      cli: { accept: true, from: [kim] }',
        '      slack: { accept: true, from: [U1] }',
        '      github: { accept: true, from: [kim] }',
        '',
      ].join('\n'),
    )
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.warnings.join('\n')).toContain('surfaces.intake.sources.cli is ignored')
    expect(r.warnings.join('\n')).toContain('surfaces.intake.sources.slack is ignored')
    expect(r.warnings.join('\n')).toContain('a Tade Server’s')
    expect(Object.keys(r.config.surfaces.intake.sources)).toEqual(['github', 'linear'])
    expect(r.config.surfaces.intake.sources.github.from).toEqual(['kim'])
  })

  it('ignores who runs the conversation, and says machine links are gone, rather than refusing the file', () => {
    // `machine.orchestrator: hub` sent what was typed here to the hub's
    // orchestrator, one conversation on every machine; that went with the
    // links, and a config that still says it keeps loading with the rest.
    const r = parseConfig(['machine:', '  orchestrator: hub', '  hub_may: tidy', ''].join('\n'))
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.warnings.join('\n')).toContain(
      'machine.orchestrator is ignored: machine links are gone: link to a Tade Server with `tade server link`',
    )
    expect(r.warnings.join('\n')).toContain('machine.hub_may is ignored: machine links are gone')
    expect('orchestrator' in r.config.machine).toBe(false)
    expect('hub_may' in r.config.machine).toBe(false)
  })

  it('ignores the settings a machine kept to itself, now nothing keeps machines in step', () => {
    const r = parseConfig('machine: { pinned: [checks, queue.holds] }\n')
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.warnings.join('\n')).toContain('machine.pinned is ignored: machine links are gone')
    expect('pinned' in r.config.machine).toBe(false)
  })

  it('ignores a hub and every remote, and says machine links are gone, rather than refusing the file', () => {
    // `machine.hub` sent queued work to another machine and `remotes.<name>`
    // was how this machine reached one: both went with the links, and a
    // config that still says them keeps loading with the rest.
    const remote =
      '    ssh: vps\n    device: 0123abcd\n    session: 0123abcd.abcdefghijklmnop\n' +
      '    csrf: abcdefghijklmnop\n    host: localhost:7654\n'
    const r = parseConfig(`remotes:\n  vps:\n${remote}machine:\n  hub: vps\n  name: studio\n`)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.warnings).toEqual([
      'remotes is ignored: machine links are gone: link to a Tade Server with `tade server link`',
      'machine.hub is ignored: machine links are gone: link to a Tade Server with `tade server link`',
    ])
    expect('remotes' in r.config).toBe(false)
    expect(r.config.machine).toEqual({ name: 'studio' })
  })

  it('lets one project answer the checks rules for itself', () => {
    const r = parseConfig(
      ['projects:', '  demo:', '    root: /tmp/demo', '    checks:', '      on_red: tell', ''].join(
        '\n',
      ),
    )
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(checksFor(r.config, 'demo').on_red).toBe('tell')
    // Anything it does not answer still follows the rule above it.
    expect(checksFor(r.config, 'demo').before).toBe(r.config.checks.before)
    const bad = parseConfig(
      [
        'projects:',
        '  demo:',
        '    root: /tmp/demo',
        '    checks:',
        '      on_red: shout',
        '',
      ].join('\n'),
    )
    expect(bad.ok).toBe(false)
    if (bad.ok) return
    expect(bad.issues[0]?.path).toBe('projects.demo.checks.on_red')
  })

  it('ignores which machine watched a project or ran its batch, and says machine links are gone', () => {
    const r = parseConfig(
      'projects:\n  demo:\n    root: /tmp/demo\n    watches: vps\n    batches: here\n',
    )
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.warnings.join('\n')).toContain(
      'projects.demo.watches is ignored: machine links are gone',
    )
    expect(r.warnings.join('\n')).toContain(
      'projects.demo.batches is ignored: machine links are gone',
    )
    expect('watches' in (r.config.projects.demo ?? {})).toBe(false)
    expect('batches' in (r.config.projects.demo ?? {})).toBe(false)
  })

  it('swaps accounts as a plan runs low only when told to, at a share it can be told', () => {
    // Off unless somebody turns it on: which sign-in agents run as is whose
    // money and whose permissions (2026-12-29).
    const none = parseConfig('')
    expect(none.ok && none.config.workers.swap).toEqual({
      enabled: false,
      at: 90,
      back: true,
      to: [],
    })
    const on = parseConfig('workers:\n  swap:\n    enabled: true\n')
    expect(on.ok && on.config.workers.swap.enabled).toBe(true)
    const told = parseConfig('workers:\n  swap:\n    enabled: false\n    at: 80\n    back: false\n')
    expect(told.ok && told.config.workers.swap).toMatchObject({
      enabled: false,
      at: 80,
      back: false,
    })
    const over = parseConfig('workers:\n  swap:\n    at: 120\n')
    expect(over.ok).toBe(false)
    if (over.ok) return
    expect(over.issues[0]?.path).toBe('workers.swap.at')
  })

  it('names a bad enum value by its dotted key', () => {
    const r = parseConfig('workspace:\n  driver: screen\n')
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.issues[0]?.path).toBe('workspace.driver')
  })

  it('takes an editor by name, and only one it knows how to open', () => {
    const none = parseConfig('')
    expect(none.ok && none.config.surfaces.window.editor).toBeUndefined()
    const cursor = parseConfig('surfaces:\n  window:\n    editor: cursor\n')
    expect(cursor.ok && cursor.config.surfaces.window.editor).toBe('cursor')
    const notepad = parseConfig('surfaces:\n  window:\n    editor: notepad\n')
    expect(notepad.ok).toBe(false)
    if (notepad.ok) return
    expect(notepad.issues[0]?.path).toBe('surfaces.window.editor')
  })

  it('asks what is current once a day unless told otherwise, and only on a clock it knows', () => {
    const none = parseConfig('')
    expect(none.ok && none.config.surfaces.window.check_updates).toBe('daily')
    expect(updateCheckEvery('daily')).toBe(24 * 60 * 60 * 1000)
    expect(updateCheckEvery('weekly')).toBe(7 * 24 * 60 * 60 * 1000)
    // Never is an answer, and not a very long interval.
    expect(updateCheckEvery('never')).toBeNull()
    const hourly = parseConfig('surfaces:\n  window:\n    check_updates: hourly\n')
    expect(hourly.ok).toBe(false)
    if (hourly.ok) return
    expect(hourly.issues[0]?.path).toBe('surfaces.window.check_updates')
  })

  it('reloads a serve run from the repository on a new commit unless told not to', () => {
    const none = parseConfig('')
    expect(none.ok && none.config.surfaces.window.reload_on_commit).toBe(true)
    const off = parseConfig('surfaces:\n  window:\n    reload_on_commit: false\n')
    expect(off.ok && off.config.surfaces.window.reload_on_commit).toBe(false)
  })

  it('lets things move unless somebody asked for less motion', () => {
    const none = parseConfig('')
    expect(none.ok && none.config.surfaces.window.reduce_motion).toBe(false)
    const still = parseConfig('surfaces:\n  window:\n    reduce_motion: true\n')
    expect(still.ok && still.config.surfaces.window.reduce_motion).toBe(true)
    const bad = parseConfig('surfaces:\n  window:\n    reduce_motion: sometimes\n')
    expect(bad.ok).toBe(false)
    if (bad.ok) return
    expect(bad.issues[0]?.path).toBe('surfaces.window.reduce_motion')
  })

  it('holds the machine awake only when somebody has said so', () => {
    // Off is the decision rather than the absence of one: an anti-sleep hold
    // is somebody deciding about their own laptop, and Tade never decides it
    // for them because it happens to suit the agents.
    const none = parseConfig('')
    expect(none.ok && none.config.agents.keep_awake).toBe(false)
    const on = parseConfig('agents:\n  keep_awake: true\n')
    expect(on.ok && on.config.agents.keep_awake).toBe(true)
    const bad = parseConfig('agents:\n  keep_awake: sometimes\n')
    expect(bad.ok).toBe(false)
    if (bad.ok) return
    expect(bad.issues[0]?.path).toBe('agents.keep_awake')
  })

  it('lets a server’s boxes reach nothing beyond their route until a person lists it', () => {
    const none = parseConfig('')
    expect(none.ok && none.config.boxes.allow).toEqual([])
    const listed = parseConfig(
      'boxes:\n  allow: [github.com:443, registry.npmjs.org:443, objects.githubusercontent.com:443]\n',
    )
    expect(listed.ok && listed.config.boxes.allow).toEqual([
      'github.com:443',
      'registry.npmjs.org:443',
      'objects.githubusercontent.com:443',
    ])
    // A name and a port, and only that: the proxy matches it exactly.
    for (const wrong of [
      'github.com',
      'https://github.com:443',
      '*.github.com:443',
      'GitHub.com:443',
      '10.0.0.1:443',
      'github.com:443/path',
      'github.com:0',
      'github.com:70000',
    ]) {
      const bad = parseConfig(`boxes:\n  allow: ['${wrong}']\n`)
      expect(bad.ok, wrong).toBe(false)
      if (bad.ok) return
      expect(bad.issues[0]?.path).toBe('boxes.allow.0')
    }
  })

  it('gives each server box 2 CPUs and 6 GiB until a person writes other limits', () => {
    const none = parseConfig('')
    expect(none.ok && none.config.boxes.limits).toEqual({ cpus: 2, memory: 6 })
    const written = parseConfig('boxes:\n  limits: { cpus: 4, memory: 8 }\n')
    expect(written.ok && written.config.boxes.limits).toEqual({ cpus: 4, memory: 8 })
    for (const key of ['cpus', 'memory'] as const) {
      const bad = parseConfig(`boxes:\n  limits: { ${key}: 0 }\n`)
      expect(bad.ok).toBe(false)
      if (bad.ok) return
      expect(bad.issues[0]?.path).toBe(`boxes.limits.${key}`)
    }
  })

  it('holds a server’s boxes to $40 a person a day and $600 a month until a person writes others', () => {
    const none = parseConfig('')
    expect(none.ok && none.config.boxes.budgets).toEqual({
      person_day_usd: 40,
      month_usd: 600,
      turn_usd: null,
    })
    const written = parseConfig('boxes:\n  budgets:\n    person_day_usd: 12.5\n')
    expect(written.ok && written.config.boxes.budgets).toEqual({
      person_day_usd: 12.5,
      month_usd: 600,
      turn_usd: null,
    })
    const nought = parseConfig('boxes:\n  budgets:\n    month_usd: 0\n')
    expect(nought.ok).toBe(false)
    if (nought.ok) return
    expect(nought.issues[0]?.path).toBe('boxes.budgets.month_usd')
  })

  it('takes a turn ceiling only when somebody writes one', () => {
    const written = parseConfig('boxes:\n  budgets:\n    turn_usd: 2.50\n')
    expect(written.ok && written.config.boxes.budgets.turn_usd).toBe(2.5)
    const nought = parseConfig('boxes:\n  budgets:\n    turn_usd: 0\n')
    expect(nought.ok).toBe(false)
    if (nought.ok) return
    expect(nought.issues[0]?.path).toBe('boxes.budgets.turn_usd')
  })

  it('serves no previews until a person names where, and takes a name and only a name', () => {
    const none = parseConfig('')
    expect(none.ok && none.config.boxes.previews).toBe('')
    const named = parseConfig('boxes:\n  previews: preview.tade.example.com\n')
    expect(named.ok && named.config.boxes.previews).toBe('preview.tade.example.com')
    for (const wrong of [
      'https://preview.example.com',
      '*.preview.example.com',
      'preview.example.com:443',
      'preview.example.com/x',
      '10.0.0.1',
      'localhost',
      'get.tade.sh',
    ]) {
      const bad = parseConfig(`boxes:\n  previews: '${wrong}'\n`)
      expect(bad.ok, wrong).toBe(false)
      if (bad.ok) return
      expect(bad.issues[0]?.path).toBe('boxes.previews')
    }
  })

  it('summarises an agent’s conversation at a size, which 0 leaves to its harness', () => {
    const none = parseConfig('')
    expect(none.ok && none.config.agents.compact_tokens).toBe(200_000)
    const off = parseConfig('agents:\n  compact_tokens: 0\n')
    expect(off.ok && off.config.agents.compact_tokens).toBe(0)
    const bad = parseConfig('agents:\n  compact_tokens: -1\n')
    expect(bad.ok).toBe(false)
    if (!bad.ok) expect(bad.issues[0]?.path).toBe('agents.compact_tokens')
  })

  it('closes an idle agent after two hours unless told otherwise, and 0 is never', () => {
    const hours = (text: string) => {
      const read = parseConfig(text)
      return read.ok ? read.config.agents.close_idle_hours : read.issues[0]?.path
    }
    expect(hours('')).toBe(2)
    expect(hours('agents:\n  close_idle_hours: 0\n')).toBe(0)
    expect(hours('agents:\n  close_idle_hours: 0.5\n')).toBe(0.5)
    expect(hours('agents:\n  close_idle_hours: -1\n')).toBe('agents.close_idle_hours')
  })

  it('closes finished agents only where somebody said so', () => {
    const none = parseConfig('')
    expect(none.ok && none.config.agents.close_when_done).toBe(false)
    const on = parseConfig('agents:\n  close_when_done: true\n')
    expect(on.ok && on.config.agents.close_when_done).toBe(true)
    const bad = parseConfig('agents:\n  close_when_done: sometimes\n')
    expect(bad.ok).toBe(false)
    if (bad.ok) return
    expect(bad.issues[0]?.path).toBe('agents.close_when_done')
    // A project's own word has three answers, and a switch has two.
    const own = parseConfig('projects:\n  app:\n    root: /tmp/app\n    close_when_done: off\n')
    expect(own.ok && ownAnswers(own.config, 'app').close_when_done).toBe('off')
    const wrong = parseConfig('projects:\n  app:\n    root: /tmp/app\n    close_when_done: maybe\n')
    expect(wrong.ok).toBe(false)
    if (wrong.ok) return
    expect(wrong.issues[0]?.path).toBe('projects.app.close_when_done')
  })

  it('lowers the agents by default, and by as much as somebody asked for', () => {
    // On, because the window going slow while agents build is the complaint
    // and Tade first is what was asked for; agents and suites sit at one
    // level, so a suite's timeouts compare like with like (`priority.ts`).
    const none = parseConfig('')
    expect(none.ok && none.config.agents.give_way).toBe(GIVE_WAY_DEFAULT)
    expect(GIVE_WAY_DEFAULT).toBeGreaterThan(0)
    const five = parseConfig('agents:\n  give_way: 5\n')
    expect(five.ok && five.config.agents.give_way).toBe(5)
    // And off is still a value somebody can write.
    const off = parseConfig('agents:\n  give_way: 0\n')
    expect(off.ok && off.config.agents.give_way).toBe(0)
    // Past what nice itself can do, and refused by the dotted path rather
    // than clamped silently into something nobody wrote.
    const far = parseConfig('agents:\n  give_way: 25\n')
    expect(far.ok).toBe(false)
    if (far.ok) return
    expect(far.issues[0]?.path).toBe('agents.give_way')
  })

  it('puts what is happening in front of a reader unless somebody says not to', () => {
    // On, because without it a sentence is answered out of names — and said
    // out loud where the key that would read it is pasted, not only here.
    const on = parseConfig('')
    expect(on.ok && on.config.surfaces.search.context).toBe(true)
    const off = parseConfig('surfaces:\n  search:\n    context: false\n')
    expect(off.ok && off.config.surfaces.search.context).toBe(false)
    const wrong = parseConfig('surfaces:\n  search:\n    context: sometimes\n')
    expect(wrong.ok).toBe(false)
    if (wrong.ok) return
    expect(wrong.issues[0]?.path).toBe('surfaces.search.context')
  })

  it('names an unknown (typo) key, and takes the rest of the file without it', () => {
    const r = parseConfig('workspace:\n  drivr: tmux\nagents:\n  give_way: 5\n')
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.unknown).toEqual(['workspace.drivr'])
    expect(r.warnings).toEqual([unknownSays('workspace.drivr')])
    expect(r.config.workspace.driver, 'what it said was read as a setting').not.toBe('tmux')
    expect(r.config.agents.give_way).toBe(5)
  })

  it('takes a file a newer Tade wrote a key of its own into', () => {
    // A window on this Tade holds the home while a newer CLI writes: refused,
    // the window lost every setting it had, and every change after.
    const r = parseConfig(
      'tomorrow:\n  keep: true\nprojects:\n  app:\n    root: ~/app\n    later: 1\n',
    )
    expect(r.ok && r.unknown).toEqual(['projects.app.later', 'tomorrow'])
    expect(r.ok && r.config.projects.app?.root).toBe(join(homedir(), 'app'))
  })

  it('still refuses a value it cannot read, and names the unknown keys beside it', () => {
    const r = parseConfig('agents:\n  give_way: 25\nwhenever: 1\n')
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.issues.map((one) => one.path)).toEqual(['agents.give_way', 'whenever'])
  })

  it('names a key inside a project record', () => {
    const r = parseConfig('projects:\n  checkout:\n    root: ~/x\n    max_parallel: -1\n')
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.issues[0]?.path).toBe('projects.checkout.max_parallel')
  })

  it('runs one suite at a time on the machine unless somebody says more', () => {
    const r = parseConfig('')
    expect(r.ok && r.config.checks.suites).toBe(1)
    const two = parseConfig('checks:\n  suites: 2\n')
    expect(two.ok && two.config.checks.suites).toBe(2)
    const none = parseConfig('checks:\n  suites: 0\n')
    expect(!none.ok && none.issues[0]?.path).toBe('checks.suites')
  })

  it('has no project answer how many suites the machine runs', () => {
    // A bound each project set for itself is one per project, which is six
    // suites for six projects — the thing this setting exists to stop.
    const r = parseConfig('projects:\n  checkout:\n    root: ~/x\n    checks:\n      suites: 3\n')
    expect(r.ok && r.unknown).toEqual(['projects.checkout.checks.suites'])
  })

  it('has no MCP server in it until somebody writes one', () => {
    const r = parseConfig('')
    expect(r.ok && r.config.mcp.servers).toEqual({})
  })

  it('lends no server-held tools until somebody turns it on, and takes only a yes or a no', () => {
    const none = parseConfig('')
    expect(none.ok && none.config.mcp.server_held).toBe(false)
    const on = parseConfig('mcp:\n  server_held: true\n')
    expect(on.ok && on.config.mcp.server_held).toBe(true)
    const bad = parseConfig('mcp:\n  server_held: sometimes\n')
    expect(!bad.ok && bad.issues[0]?.path).toBe('mcp.server_held')
  })

  it('takes a server that is written out, and one that leans on the catalogue', () => {
    const r = parseConfig(
      'mcp:\n  servers:\n    linear:\n      enabled: true\n      transport: stdio\n      command: linear-mcp\n      args: ["--stdio"]\n      auth: env\n      auth_name: LINEAR_API_KEY\n      tools: [mcp_linear_search]\n      scope: window\n    sentry: {}\n',
    )
    expect(r.ok && r.config.mcp.servers.linear).toEqual({
      enabled: true,
      transport: 'stdio',
      command: 'linear-mcp',
      args: ['--stdio'],
      auth: 'env',
      auth_name: 'LINEAR_API_KEY',
      tools: ['mcp_linear_search'],
      scope: 'window',
    })
    // Nothing said about it: the catalogue fills it in, and it is still off.
    expect(r.ok && r.config.mcp.servers.sentry).toEqual({})
  })

  it('names a typo inside a server, rather than keeping a setting nothing reads', () => {
    const r = parseConfig('mcp:\n  servers:\n    linear:\n      transprt: stdio\n')
    expect(r.ok && r.unknown).toEqual(['mcp.servers.linear.transprt'])
    expect(r.ok && r.config.mcp.servers.linear).toEqual({})
  })

  it('refuses a transport and a name it has no meaning for', () => {
    const transport = parseConfig(
      'mcp:\n  servers:\n    linear:\n      transport: carrier-pigeon\n',
    )
    expect(!transport.ok && transport.issues[0]?.path).toBe('mcp.servers.linear.transport')
    // A server's name has to leave room for its tools' names, and be the
    // letters every harness can take.
    const named = parseConfig('mcp:\n  servers:\n    A_Very_Long_Server:\n      transport: stdio\n')
    expect(named.ok).toBe(false)
  })

  it('reports unparseable YAML as a file-level issue', () => {
    const r = parseConfig('workspace: [unclosed\n')
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.issues[0]?.path).toBe('')
    expect(r.issues[0]?.message).toMatch(/invalid YAML/)
  })
})

describe('how long decided documents are kept', () => {
  it('keeps them thirty days unless told otherwise', () => {
    const r = parseConfig('')
    expect(r.ok && r.config.documents).toEqual({
      keep_days: 30,
      versions: true,
      // Every one of them: a limit is somebody's to set.
      keep_versions: 0,
      refresh: true,
      scripts: true,
    })
  })

  it('takes a number of days, and refuses none at all', () => {
    const r = parseConfig('documents:\n  keep_days: 7\n')
    expect(r.ok && r.config.documents.keep_days).toBe(7)
    const bad = parseConfig('documents:\n  keep_days: 0\n')
    expect(bad.ok).toBe(false)
    expect(!bad.ok && bad.issues[0]?.path).toBe('documents.keep_days')
  })
})

describe('what the disk sweep takes, and when the disk is said to be low', () => {
  it('warns under 50 GB, keeps conversations 14 days and 10 GB, keeps the rest thirty', () => {
    const r = parseConfig('')
    expect(r.ok && r.config.disk).toEqual({
      warn_below_gb: 50,
      agent_soft_gb: 10,
      keep_days: 30,
      keep_saved: 20,
    })
    expect(r.ok && r.config.conversations).toEqual({ keep: '14 days, 10 GB' })
  })

  it('takes days and gigabytes, delete or keep for conversations, and refuses anything else', () => {
    const r = parseConfig('conversations:\n  keep: delete\ndisk:\n  warn_below_gb: 12.5\n')
    expect(r.ok && r.config.conversations.keep).toBe('delete')
    expect(r.ok && r.config.disk.warn_below_gb).toBe(12.5)
    expect(conversationsKept('30 days, 2.5 GB')).toEqual({ how: 'archive', days: 30, gb: 2.5 })
    expect(conversationsKept('7 days')).toEqual({ how: 'archive', days: 7, gb: 0 })
    expect(conversationsKept('5gb')).toEqual({ how: 'archive', days: 0, gb: 5 })
    expect(conversationsKept('Keep')).toEqual({ how: 'keep' })
    for (const said of ['shred', '', '1.5 days', '3 days, 4 days', '3 weeks']) {
      expect(conversationsKept(said)).toBeNull()
    }
    const bad = parseConfig('conversations:\n  keep: shred\n')
    expect(!bad.ok && bad.issues[0]?.path).toBe('conversations.keep')
  })
})

describe('how long a note about gone work is still told', () => {
  it('keeps telling it three days unless told otherwise', () => {
    const r = parseConfig('')
    expect(r.ok && r.config.notes).toEqual({ keep_days: 3 })
  })

  it('takes a number of days, and refuses none at all', () => {
    const r = parseConfig('notes:\n  keep_days: 14\n')
    expect(r.ok && r.config.notes).toEqual({ keep_days: 14 })
    const bad = parseConfig('notes:\n  keep_days: 0\n')
    expect(bad.ok).toBe(false)
    expect(!bad.ok && bad.issues[0]?.path).toBe('notes.keep_days')
  })
})

describe('who decides about held queued work', () => {
  it('leaves it to the orchestrator unless the person said to ask them', () => {
    const r = parseConfig('')
    expect(r.ok && r.config.queue).toEqual({ holds: 'orchestrator', hold_scheduled: true })
  })

  it('holds scheduled work on a full plan unless somebody turns that off', () => {
    // On by default: it only ever holds.
    const off = parseConfig('queue:\n  hold_scheduled: false\n')
    expect(off.ok && off.config.queue.hold_scheduled).toBe(false)
    const bad = parseConfig('queue:\n  hold_scheduled: sometimes\n')
    expect(bad.ok).toBe(false)
    expect(!bad.ok && bad.issues[0]?.path).toBe('queue.hold_scheduled')
  })

  it('takes asking the person, and refuses anybody else', () => {
    const r = parseConfig('queue:\n  holds: ask\n')
    expect(r.ok && r.config.queue.holds).toBe('ask')
    const bad = parseConfig('queue:\n  holds: agents\n')
    expect(bad.ok).toBe(false)
    expect(!bad.ok && bad.issues[0]?.path).toBe('queue.holds')
  })
})

describe('what the journal keeps', () => {
  it('lets the file reach 16 MB before anything is dropped, unasked', () => {
    const r = parseConfig('')
    expect(r.ok && r.config.journal).toEqual({ max_mb: 16 })
  })

  it('takes the number somebody wrote', () => {
    const r = parseConfig('journal:\n  max_mb: 64\n')
    expect(r.ok && r.config.journal).toEqual({ max_mb: 64 })
  })

  it('refuses a ceiling of nothing, which would be a setting that empties the journal', () => {
    for (const [yaml, path] of [['journal:\n  max_mb: 0\n', 'journal.max_mb']] as const) {
      const r = parseConfig(yaml)
      expect(r.ok, yaml).toBe(false)
      if (r.ok) continue
      expect(r.issues[0]?.path).toBe(path)
    }
    // A misspelling is said and left out, so the ceiling is still the default.
    const typo = parseConfig('journal:\n  max_md: 64\n')
    expect(typo.ok && typo.unknown).toEqual(['journal.max_md'])
    expect(typo.ok && typo.config.journal.max_mb).not.toBe(64)
  })
})

describe('what a lane keeps to scroll back through', () => {
  it('is 10,000 lines unasked, which is what it was before it was a setting', () => {
    const r = parseConfig('')
    expect(r.ok && r.config.drivers.pty.scrollback).toBe(10_000)
  })

  it('takes the number somebody wrote', () => {
    const r = parseConfig('drivers:\n  pty:\n    scrollback: 2000\n')
    expect(r.ok && r.config.drivers.pty.scrollback).toBe(2_000)
  })

  it('refuses none, a fraction, more than the machine should hold, and a misspelling', () => {
    for (const [yaml, path] of [
      ['drivers:\n  pty:\n    scrollback: 0\n', 'drivers.pty.scrollback'],
      ['drivers:\n  pty:\n    scrollback: 2.5\n', 'drivers.pty.scrollback'],
      ['drivers:\n  pty:\n    scrollback: 1000000\n', 'drivers.pty.scrollback'],
    ] as const) {
      const r = parseConfig(yaml)
      expect(r.ok, yaml).toBe(false)
      if (r.ok) continue
      expect(r.issues[0]?.path).toBe(path)
    }
    // A misspelling, and a driver there is none of, are said and left out.
    for (const [yaml, path] of [
      ['drivers:\n  pty:\n    scrolback: 2000\n', 'drivers.pty.scrolback'],
      ['drivers:\n  ghostty: {}\n', 'drivers.ghostty'],
    ] as const) {
      const r = parseConfig(yaml)
      expect(r.ok && r.unknown, yaml).toEqual([path])
    }
  })
})

describe('loadConfig', () => {
  it('treats a missing file as defaults', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'tade-cfg-'))
    const r = await loadConfig(join(dir, 'nope.yaml'))
    expect(r.ok && !r.exists).toBe(true)
  })

  it('says a file it could not read is unreadable, never invalid', async () => {
    // Run as another Unix user on a server's home, `tade status` said
    // "config.yaml: invalid config" of a file it was not allowed to open.
    const dir = await mkdtemp(join(tmpdir(), 'tade-cfg-'))
    const folder = await loadConfig(dir)
    expect(folder.ok).toBe(false)
    if (folder.ok) return
    expect(folder.unreadable).toBe(true)
    expect(configRefused(folder)).toBe(
      `${dir}: cannot read it: it is a folder, not a file (EISDIR)`,
    )
    // Root reads a file whatever its mode, so only somebody else is refused.
    if (process.getuid?.() === 0) return
    const path = join(dir, 'config.yaml')
    await writeFile(path, 'workers:\n  default: codex\n')
    await chmod(path, 0o000)
    const r = await loadConfig(path)
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(configRefused(r)).toMatch(/: cannot read it: permission denied \(EACCES\)/)
    expect(configRefused(r)).not.toContain('invalid')
    // A file that read and is wrong is still invalid.
    await chmod(path, 0o600)
    await writeFile(path, 'projects: nope\n')
    const bad = await loadConfig(path)
    expect(!bad.ok && configRefused(bad)).toBe(
      `${path}: invalid config (run \`tade config --check\`)`,
    )
  })

  it('reads a file from disk', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'tade-cfg-'))
    const path = join(dir, 'config.yaml')
    await writeFile(path, 'workers:\n  default: codex\n')
    const r = await loadConfig(path)
    expect(r.ok && r.config.workers.default).toBe('codex')
  })

  it('keeps a key it read past when a setting is written beside it', async () => {
    // What a newer Tade wrote is not this one's to lose: the write edits the
    // document, so the key is still there, and still named, afterwards.
    const dir = await mkdtemp(join(tmpdir(), 'tade-cfg-'))
    const path = join(dir, 'config.yaml')
    await writeFile(path, 'tomorrow:\n  keep: true\n')
    writeSetting(path, 'agents.give_way', 5)
    expect(await readFile(path, 'utf8')).toContain('tomorrow:\n  keep: true')
    const r = await loadConfig(path)
    expect(r.ok && r.unknown).toEqual(['tomorrow'])
    expect(r.ok && r.config.agents.give_way).toBe(5)
  })

  it('takes away a setting that is not there as nothing to do, whatever is missing above it', async () => {
    // `tade accounts use claude-code` on a machine that never chose another
    // account: its own sign-in is `workers.accounts.claude-code` unset, and
    // unsetting it threw because `workers` was not there.
    const dir = await mkdtemp(join(tmpdir(), 'tade-cfg-'))
    const path = join(dir, 'config.yaml')
    await writeFile(path, 'workers:\n  default_names:\n    claude-code: sentry\n')
    writeSetting(path, 'workers.accounts.claude-code', undefined)
    writeSetting(path, 'projects.app.accounts.claude-code', undefined)
    expect(await readFile(path, 'utf8')).toBe(
      'workers:\n  default_names:\n    claude-code: sentry\n',
    )
  })

  it('writes no file for taking away a setting where there is none, and a later one sets into it', async () => {
    // An empty document prints as `null`, and a file of `null` is one `setIn`
    // refuses to set into: "Expected a YAML collection as document contents".
    const dir = await mkdtemp(join(tmpdir(), 'tade-cfg-'))
    const path = join(dir, 'config.yaml')
    writeSetting(path, 'telemetry.dsn', undefined)
    await expect(stat(path)).rejects.toMatchObject({ code: 'ENOENT' })
    writeSetting(path, 'surfaces.web.enabled', true)
    expect(await readFile(path, 'utf8')).toBe('surfaces:\n  web:\n    enabled: true\n')
  })

  it('sets into a file that holds only `null`, as an unset on a missing one used to leave', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'tade-cfg-'))
    const path = join(dir, 'config.yaml')
    await writeFile(path, '# mine\nnull\n')
    writeSetting(path, 'surfaces.web.enabled', true)
    const text = await readFile(path, 'utf8')
    expect(text).toContain('# mine')
    expect(text).toContain('enabled: true')
    expect(text).not.toContain('null')
  })
})

// The config can hold a DSN, and a DSN is a credential: a file anybody on the
// machine can read is the leak nobody notices.
describe('writing a setting', () => {
  it('makes the file the owner’s alone to read', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'tade-cfg-'))
    const path = join(dir, 'config.yaml')
    writeSetting(path, 'telemetry.dsn', 'https://k@o1.ingest.sentry.io/2')
    expect((await stat(path)).mode & 0o777).toBe(0o600)
  })

  it('makes the home where nothing has written one yet', async () => {
    // `tade web on` on a new box before `tade setup`: an ENOENT stack trace.
    const home = join(await mkdtemp(join(tmpdir(), 'tade-cfg-')), 'not-yet', '.tade')
    const path = join(home, 'config.yaml')
    writeSetting(path, 'surfaces.web.enabled', true)
    expect(await readFile(path, 'utf8')).toContain('enabled: true')
    expect((await stat(home)).mode & 0o777).toBe(0o700)
  })

  it('narrows one that was already readable by everybody', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'tade-cfg-'))
    const path = join(dir, 'config.yaml')
    await writeFile(path, '# mine\nworkspace: { driver: tmux }\n')
    await chmod(path, 0o644)
    writeSetting(path, 'telemetry.dsn', 'https://k@o1.ingest.sentry.io/2')
    expect((await stat(path)).mode & 0o077).toBe(0)
    // And the file is still the one its owner wrote, comment and all.
    expect(await readFile(path, 'utf8')).toContain('# mine')
  })

  it('keeps a root the person wrote with ~ as they wrote it', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'tade-cfg-'))
    const path = join(dir, 'config.yaml')
    await writeFile(path, 'projects:\n  vrolta:\n    root: ~/vrolta\n')
    writeSetting(path, 'projects.vrolta.title', 'Vrolta')
    expect(await readFile(path, 'utf8')).toContain('root: ~/vrolta')
  })
})

describe('accounts', () => {
  const accounts = (yaml: string) => parseConfig(yaml, '/x/config.yaml')

  it('have none but each harness’s own sign-in by default', () => {
    const r = accounts('')
    expect(r.ok && r.config.accounts).toEqual({})
    expect(r.ok && r.config.workers.accounts).toEqual({})
  })

  it('name a second sign-in for a harness, and which one its new agents use', () => {
    const r = accounts(
      'accounts:\n  work:\n    harness: durable\nworkers:\n  accounts:\n    durable: work\n',
    )
    expect(r.ok && r.config.accounts.work).toEqual({
      harness: 'durable',
      kind: 'subscription',
      share: true,
    })
    expect(r.ok && r.config.workers.accounts.durable).toBe('work')
  })

  it('refuse to have new agents use an account that is not there', () => {
    const missing = accounts('workers:\n  accounts:\n    durable: work\n')
    expect(!missing.ok && missing.issues[0]?.path).toBe('workers.accounts.durable')
  })

  it('let the orchestrator run as an account of its own harness, and nothing else', () => {
    const on = (yaml: string) =>
      accounts(`accounts:\n  work:\n    harness: durable\norchestrator:\n${yaml}`)
    const work = on('  harness: durable\n  account: work\n')
    expect(work.ok && orchestratorAccount(work.config)).toBe('work')
    // Unset is its harness's own sign-in.
    const own = on('  harness: durable\n')
    expect(own.ok && orchestratorAccount(own.config)).toBeNull()
    const missing = on('  harness: durable\n  account: home\n')
    expect(!missing.ok && missing.issues[0]?.path).toBe('orchestrator.account')
  })

  it('let a project name its own account for a harness, or its own sign-in, and nothing else', () => {
    const base = 'accounts:\n  work:\n    harness: durable\nprojects:\n  app:\n    root: /src/app\n'
    const named = accounts(`${base}    accounts:\n      durable: work\n`)
    expect(named.ok && ownAnswers(named.config, 'app').accounts).toEqual({ durable: 'work' })
    const own = accounts(`${base}    accounts:\n      durable: default\n`)
    expect(own.ok && ownAnswers(own.config, 'app').accounts?.durable).toBe('default')
    const unset = accounts(base)
    expect(unset.ok && ownAnswers(unset.config, 'app').accounts).toBeUndefined()
    const missing = accounts(`${base}    accounts:\n      durable: home\n`)
    expect(!missing.ok && missing.issues[0]?.path).toBe('projects.app.accounts.durable')
  })

  it('resolve a project’s answer over the machine’s, in one place', () => {
    const config = ConfigSchema.parse({
      accounts: { work: { harness: 'durable' }, home: { harness: 'durable' } },
      workers: { accounts: { durable: 'work' } },
      projects: {
        shop: { root: '/src/shop', accounts: { durable: 'home' } },
        folio: { root: '/src/folio', accounts: { durable: 'default' } },
        docs: { root: '/src/docs' },
      },
    })
    expect(accountFor(config, 'shop', 'durable')).toBe('home')
    // `default` is the harness's own sign-in, over a machine that says `work`.
    expect(accountFor(config, 'folio', 'durable')).toBeNull()
    // Nothing said is the machine's answer, and no project is the machine.
    expect(accountFor(config, 'docs', 'durable')).toBe('work')
    expect(accountFor(config, null, 'durable')).toBe('work')
    // An account is one harness's, whatever is asked.
    expect(accountFor(config, 'shop', 'nope')).toBeNull()
    expect(signInUse(config, 'durable', 'work')).toEqual({ newAgents: true, projects: [] })
    expect(signInUse(config, 'durable', 'home')).toEqual({ newAgents: false, projects: ['shop'] })
    // The orchestrator is a durable agent too, on its own sign-in unless told otherwise.
    expect(signInUse(config, 'durable', null)).toEqual({
      newAgents: false,
      projects: ['folio'],
      orchestrator: true,
    })
  })

  it("keep 'default' for each harness's own sign-in", () => {
    const r = accounts('accounts:\n  default:\n    harness: durable\n')
    expect(!r.ok && r.issues[0]?.path).toBe('accounts.default')
  })

  it('name a harness’s own sign-in, and nothing else is called that', () => {
    const none = accounts('')
    expect(none.ok && none.config.workers.default_names).toEqual({})
    const named = accounts('workers:\n  default_names:\n    durable: sentry\n')
    expect(named.ok && ownSignInName(named.config, 'durable')).toBe('sentry')
    expect(named.ok && ownSignInName(named.config, 'nope')).toBeNull()
    // `default` is already every harness's own, and a name is a folder's shape.
    const reserved = accounts('workers:\n  default_names:\n    durable: default\n')
    expect(!reserved.ok && reserved.issues[0]?.path).toBe('workers.default_names.durable')
    const bad = accounts('workers:\n  default_names:\n    durable: My Login\n')
    expect(!bad.ok && bad.issues[0]?.path).toBe('workers.default_names.durable')
    // One name is one sign-in: an added account of the same harness has it already.
    const clash = accounts(
      'accounts:\n  sentry:\n    harness: durable\nworkers:\n  default_names:\n    durable: sentry\n',
    )
    expect(!clash.ok && clash.issues[0]?.path).toBe('workers.default_names.durable')
    expect(!clash.ok && clash.issues[0]?.message).toContain('already a durable account')
  })

  it('take the own sign-in’s name wherever an account is chosen, as that sign-in', () => {
    const config = ConfigSchema.parse({
      accounts: { personal: { harness: 'durable' } },
      workers: { default_names: { durable: 'sentry' }, accounts: { durable: 'sentry' } },
      orchestrator: { harness: 'durable', account: 'sentry' },
      projects: {
        shop: { root: '/src/shop', accounts: { durable: 'personal' } },
        folio: { root: '/src/folio', accounts: { durable: 'sentry' } },
      },
    })
    expect(accountFor(config, null, 'durable')).toBeNull()
    expect(accountFor(config, 'folio', 'durable')).toBeNull()
    expect(accountFor(config, 'shop', 'durable')).toBe('personal')
    expect(orchestratorAccount(config)).toBeNull()
    // The orchestrator on the own sign-in by its name is on the own sign-in, and says so.
    expect(signInUse(config, 'durable', null)).toEqual({
      newAgents: true,
      projects: ['folio'],
      orchestrator: true,
    })
    expect(signInUse(config, 'durable', 'personal')).toEqual({
      newAgents: false,
      projects: ['shop'],
    })
    expect(isOwnSignIn(config, 'durable', 'sentry')).toBe(true)
    expect(isOwnSignIn(config, 'durable', 'default')).toBe(true)
    expect(isOwnSignIn(config, 'nope', 'sentry')).toBe(false)
    expect(signInChosen(config, 'durable', 'sentry')).toBeNull()
    expect(signInChosen(config, 'durable', 'personal')).toBe('personal')
    // And a name that has gone is said with the ones there are.
    const gone = parseConfig(
      'workers:\n  default_names:\n    durable: sentry\n  accounts:\n    durable: work\n',
      '/x/config.yaml',
    )
    expect(!gone.ok && gone.issues[0]?.message).toContain('(have: sentry)')
  })

  it('accepts workers.sizes as a model/route string or an object, validates its fields, and promotes on writeSetting', async () => {
    const str = parseConfig(
      'workers:\n  sizes:\n    small: openrouter/openai/gpt-6.2-sol\n    medium: flash\n  routes:\n    default: {}\n    flash: {}\n',
    )
    expect(str.ok).toBe(true)
    if (str.ok) {
      expect(str.config.workers.sizes.small).toEqual({ model: 'openrouter/openai/gpt-6.2-sol' })
      expect(str.config.workers.sizes.medium).toEqual({ model: 'flash' })
      expect(str.config.workers.sizes.large).toBeUndefined()
    }
    const obj = parseConfig(
      [
        'accounts:',
        '  work:',
        '    harness: durable',
        'workers:',
        '  sizes:',
        '    small:',
        '      model: openrouter/openai/gpt-6.2-sol',
        '      thinking: medium',
        '      provider: openrouter',
        '      account: work',
        '    large:',
        '      account: default',
      ].join('\n'),
    )
    expect(obj.ok).toBe(true)
    if (obj.ok) {
      expect(obj.config.workers.sizes.small).toEqual({
        model: 'openrouter/openai/gpt-6.2-sol',
        thinking: 'medium',
        provider: 'openrouter',
        account: 'work',
      })
      expect(obj.config.workers.sizes.large).toEqual({ account: 'default' })
    }
    const badThinking = parseConfig('workers:\n  sizes:\n    small:\n      thinking: turbo\n')
    expect(!badThinking.ok && badThinking.issues[0]?.path).toBe('workers.sizes.small.thinking')
    const badAccount = parseConfig('workers:\n  sizes:\n    small:\n      account: missing\n')
    expect(!badAccount.ok && badAccount.issues[0]?.path).toBe('workers.sizes.small.account')
    // writeSetting promotes a bare string entry in place without dropping its model,
    // and deletes the whole size block when its last key is cleared.
    const dir = await mkdtemp(join(tmpdir(), 'tade-size-write-'))
    const file = join(dir, 'config.yaml')
    await writeFile(
      file,
      '# keep my comment\nworkers:\n  sizes:\n    small: openrouter/openai/gpt-6.2-sol\n',
    )
    writeSetting(file, 'workers.sizes.small.thinking', 'low')
    const promoted = parseConfig(await readFile(file, 'utf8'))
    expect(promoted.ok).toBe(true)
    if (promoted.ok) {
      expect(promoted.config.workers.sizes.small).toEqual({
        model: 'openrouter/openai/gpt-6.2-sol',
        thinking: 'low',
      })
    }
    expect(await readFile(file, 'utf8')).toContain('# keep my comment')
    writeSetting(file, 'workers.sizes.small.thinking', '')
    writeSetting(file, 'workers.sizes.small.model', '')
    const cleared = parseConfig(await readFile(file, 'utf8'))
    expect(cleared.ok && cleared.config.workers.sizes.small).toBeUndefined()
  })
})

describe('a harness, a driver or a key that is gone', () => {
  it('reads a harness that is gone as durable, and says so, wherever one is named', () => {
    const r = parseConfig(
      [
        'orchestrator: { harness: claude-code }',
        'workers:',
        '  routes:',
        '    default: { harness: pi, harnesses: { codex: { model: gpt-5 } } }',
        '    fast: { harness: codex }',
        '  accounts: { claude-code: work }',
        'accounts:',
        '  work: { harness: claude-code }',
        '  other: { harness: codex }',
        '',
      ].join('\n'),
    )
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.config.orchestrator.harness).toBe('durable')
    expect(r.config.workers.routes.default?.harness).toBe('durable')
    expect(r.config.workers.routes.default?.harnesses).toEqual({})
    expect(r.config.workers.routes.fast?.harness).toBe('durable')
    expect(r.config.workers.accounts.durable).toBe('work')
    expect(r.config.accounts.other?.harness).toBe('durable')
    expect(r.warnings.join('\n')).not.toContain('Pi Durable')
    expect(r.warnings).toEqual(
      expect.arrayContaining([
        'orchestrator.harness: claude-code is read as durable: ' + ONE_HARNESS,
        'workers.routes.default.harnesses.codex is ignored: ' + ONE_HARNESS,
      ]),
    )
  })

  it('keeps the account somebody chose under the new name where both are written', () => {
    const r = parseConfig(
      'accounts:\n  a: { harness: durable }\n  b: { harness: durable }\nworkers:\n  accounts: { claude-code: a, durable: b }\n',
    )
    expect(r.ok && r.config.workers.accounts.durable).toBe('b')
    expect(r.ok && r.warnings.join('\n')).toContain('workers.accounts.durable is there too')
  })

  it('reads tmux as pty, and adopting outside sessions as nothing, and says both', () => {
    const r = parseConfig('workspace: { driver: tmux, fallback: tmux, adopt: true }\n')
    expect(r.ok && r.config.workspace).toEqual({ driver: 'pty', fallback: 'pty' })
    expect(r.ok && r.warnings).toEqual(
      expect.arrayContaining([
        `workspace.driver: tmux is read as pty: ${LANES_ARE_TADES}`,
        `workspace.adopt is ignored: ${NOTHING_TO_ADOPT}`,
      ]),
    )
  })
})

describe('the orchestrator’s harness', () => {
  it('is durable, the one harness there is', () => {
    const r = parseConfig('orchestrator:\n  harness: durable\n')
    expect(r.ok && r.config.orchestrator.harness).toBe('durable')
  })

  it('is refused as a typo, like any other harness that does not exist', () => {
    const r = parseConfig('orchestrator:\n  harness: clod\n')
    expect(!r.ok && r.issues[0]?.path).toBe('orchestrator.harness')
  })
})

describe('how full the orchestrator’s context may get', () => {
  it('is 80% unless somebody says otherwise', () => {
    const r = parseConfig('')
    expect(r.ok && r.config.orchestrator.compact_at).toBe(80)
  })

  it('takes a percentage, and 0 for leaving it to the harness', () => {
    const r = parseConfig('orchestrator:\n  compact_at: 0\n')
    expect(r.ok && r.config.orchestrator.compact_at).toBe(0)
  })

  it('is refused past the whole of it', () => {
    const r = parseConfig('orchestrator:\n  compact_at: 120\n')
    expect(!r.ok && r.issues[0]?.path).toBe('orchestrator.compact_at')
  })
})

describe('where a project’s agents work', () => {
  it('means exactly what it meant before the key existed', () => {
    // A config written before this: no project says anything, so every project
    // is the machine's answer, and the machine's default is still `checkout`.
    const before = ConfigSchema.parse({ projects: { shop: { root: '~/src/shop' } } })
    expect(before.agents.workspace).toBe('checkout')
    expect(before.projects.shop?.workspace).toBeUndefined()
    expect(workspaceFor(before, 'shop')).toBe('checkout')
  })

  it('is one project’s to answer, over the machine’s', () => {
    const config = ConfigSchema.parse({
      agents: { workspace: 'checkout' },
      projects: {
        shop: { root: '~/src/shop' },
        docs: { root: '~/src/docs', workspace: 'worktree' },
      },
    })
    expect(workspaceFor(config, 'shop')).toBe('checkout')
    expect(workspaceFor(config, 'docs')).toBe('worktree')
    // Nothing else changes meaning: a project Tade does not have, and no
    // project at all, are still the machine's answer.
    expect(workspaceFor(config, 'ghost')).toBe('checkout')
    expect(workspaceFor(config, null)).toBe('checkout')
  })

  it('refuses a word that is not one of the two, rather than accepting and ignoring it', () => {
    const wrong = ConfigSchema.safeParse({
      projects: { shop: { root: '~/src/shop', workspace: 'worktrees' } },
    })
    expect(wrong.success).toBe(false)
  })
})

describe('what a project pushes', () => {
  it('is answered by where the agents work, where nobody has said', () => {
    // The person's own answer, in as many words: a worktree each is a branch
    // of the agent's own that nobody else is on, so finished work goes up for
    // review; a shared checkout has no such branch, so it is still committed
    // and left. Nothing is written down to get either — `agents.push` carries
    // no schema default, which is what makes "nobody said" a state at all.
    const bare = ConfigSchema.parse({ projects: { shop: { root: '~/src/shop' } } })
    expect(bare.agents.push).toBeUndefined()
    expect(bare.projects.shop?.push).toBeUndefined()
    expect(pushFor(bare, 'shop', 'worktree').mode).toBe('branch-and-review')
    expect(pushFor(bare, 'shop', 'checkout').mode).toBe('never')
    // Including for a project Tade does not have and for no project at all,
    // which is the same question with nothing to read on either side of it.
    expect(pushDefault('worktree')).toBe('branch-and-review')
    expect(pushDefault('checkout')).toBe('never')
    expect(pushFor(bare, 'ghost', 'worktree').mode).toBe('branch-and-review')
    expect(pushFor(bare, null, 'checkout').mode).toBe('never')
  })

  it('keeps a `never` somebody wrote, in the workspace that would push by default', () => {
    // The half that makes the default safe to have: a word in the file is a
    // decision and the default never argues with it. Either level does it —
    // one project refusing, or the machine refusing for all of them — and in
    // the workspace whose default is the opposite of what was asked.
    const project = ConfigSchema.parse({
      agents: { workspace: 'worktree' },
      projects: { shop: { root: '~/src/shop', push: 'never' } },
    })
    expect(pushFor(project, 'shop', 'worktree').mode).toBe('never')
    expect(pushFor(project, 'shop', 'worktree').problem).toBeNull()
    const machine = ConfigSchema.parse({
      agents: { workspace: 'worktree', push: 'never' },
      projects: { shop: { root: '~/src/shop' } },
    })
    expect(machine.agents.push).toBe('never')
    expect(pushFor(machine, 'shop', 'worktree').mode).toBe('never')
  })

  it('is one project’s to answer, over the machine’s', () => {
    const config = ConfigSchema.parse({
      agents: { push: 'never' },
      projects: {
        shop: { root: '~/src/shop' },
        docs: { root: '~/src/docs', push: 'branch' },
        api: { root: '~/src/api', workspace: 'worktree', push: 'branch-and-review' },
      },
    })
    // (c) nothing is pushed, which is what the machine here says; (b) the
    // branch the agents are on, in a shared checkout; (a) each agent's own
    // branch with a review opened on it, in a worktree each.
    expect(pushFor(config, 'shop', 'checkout').mode).toBe('never')
    expect(pushFor(config, 'docs', 'checkout').mode).toBe('branch')
    expect(pushFor(config, 'api', 'worktree').mode).toBe('branch-and-review')
    // And nothing else changes meaning: a project Tade does not have, and no
    // project at all, are still the machine's answer.
    expect(pushFor(config, 'ghost', 'worktree').mode).toBe('never')
    expect(pushFor(config, null, 'worktree').mode).toBe('never')
  })

  it('is asked of the workspace it is given, not of the config’s answer today', () => {
    // A task keeps the workspace it was made with, so the resolution has to be
    // given one: reading the config here would move an agent that is already
    // working the moment somebody changed the setting under it.
    const config = ConfigSchema.parse({
      agents: { workspace: 'checkout' },
      projects: { api: { root: '~/src/api', workspace: 'worktree', push: 'branch-and-review' } },
    })
    expect(pushFor(config, 'api', 'worktree').mode).toBe('branch-and-review')
    expect(pushFor(config, 'api', 'checkout').mode).toBe('never')
  })

  it('pushes nothing rather than pushing a shared branch it was not asked to', () => {
    // The one pairing that cannot hold: there is no branch of an agent's own to
    // open a review for. It resolves to `never` and never to `branch` — pushing
    // straight to the branch everybody shares is *more* on the remote than was
    // asked for, which is the one wrong answer here.
    const config = ConfigSchema.parse({
      projects: { api: { root: '~/src/api', push: 'branch-and-review' } },
    })
    const pushes = pushFor(config, 'api', 'checkout')
    expect(pushes.mode).toBe('never')
    expect(pushes.asked).toBe('branch-and-review')
    expect(pushes.problem).toBe(pushNeedsABranch('api'))
    // Said rather than accepted and ignored, and said where a hand-written file
    // is read: `tade config --check` prints these.
    const read = parseConfig(
      'projects:\n  api:\n    root: ~/src/api\n    push: branch-and-review\n',
    )
    expect(read.ok && read.warnings).toEqual([pushNeedsABranch('api')])
  })

  it('says nothing of a shared checkout to a reader whose agents are all boxed', () => {
    // A boxed agent works on a branch of its own in its box whatever the
    // project says, so on a Tade Server `branch-and-review` means what it says.
    const text = 'projects:\n  api:\n    root: ~/src/api\n    push: branch-and-review\n'
    const read = parseConfig(text, '<inline>', { boxed: true })
    expect(read.ok && read.warnings).toEqual([])
    const config = ConfigSchema.parse({
      projects: { api: { root: '~/a', push: 'branch-and-review' } },
    })
    expect(pushProblems(config, true)).toEqual([])
    expect(pushProblems(config)).toEqual([pushNeedsABranch('api')])
  })

  it('says nothing about a project whose mode can mean what it says', () => {
    const read = parseConfig(
      'agents:\n  workspace: worktree\nprojects:\n  api:\n    root: ~/src/api\n    push: branch-and-review\n',
    )
    expect(read.ok && read.warnings).toEqual([])
    expect(pushProblems(ConfigSchema.parse({ projects: { api: { root: '~/a' } } }))).toEqual([])
    // And no default can produce the pairing that cannot hold, whichever
    // workspace a file asks for: the one that opens reviews is only ever the
    // answer where there is a branch of the agent's own to open one for.
    expect(
      pushProblems(
        ConfigSchema.parse({
          agents: { workspace: 'worktree' },
          projects: { api: { root: '~/a' } },
        }),
      ),
    ).toEqual([])
  })

  it('says an away-view key that is on and cannot mean what it says', () => {
    // The one way somebody turns notifications on, waits, hears nothing and
    // has no sentence anywhere to read: `push` is narrowed under `install`,
    // because a notification is delivered to the worker the installed page
    // registers. A warning and never an issue — refusing the file would take
    // away everything else they wrote in it.
    const read = parseConfig('surfaces:\n  web:\n    enabled: true\n    install: false\n')
    expect(read.ok).toBe(true)
    expect(read.ok && read.warnings.join(' ')).toContain('surfaces.web.push is on')
    expect(read.ok && read.warnings.join(' ')).toContain('install is off')
  })

  it('is off, and everything under it on, so turning it on is one switch', () => {
    // The person's ask: the away view itself stays off by default, and every
    // capability under it is on, so turning it on is a working setup rather
    // than a second page of switches. `bind` is a choice of network and stays
    // on this machine — `lan` is the clear.
    const web = ConfigSchema.parse({}).surfaces.web
    expect(web.enabled).toBe(false)
    expect(web.bind).toBe('loopback')
    for (const key of [
      'acting',
      'orchestrator',
      'install',
      'offline',
      'push',
      'push_details',
    ] as const) {
      expect(web[key], key).toBe(true)
    }
    // And turned on alone, nothing is left that cannot mean what it says.
    const read = parseConfig('surfaces:\n  web:\n    enabled: true\n')
    expect(read.ok && read.warnings).toEqual([])
  })

  it('is on the home network once it is on, and that is one switch to turn off', () => {
    // 16 Dec: "always start available on the network so I can connect from my
    // phone when I am at home" — https at this machine's `.local` name.
    expect(ConfigSchema.parse({}).surfaces.web.network).toBe(true)
    const off = parseConfig('surfaces:\n  web:\n    enabled: true\n    network: false\n')
    expect(off.ok && off.config.surfaces.web.network).toBe(false)
    const bad = parseConfig('surfaces:\n  web:\n    network: sometimes\n')
    expect(bad.ok).toBe(false)
    if (!bad.ok) expect(bad.issues[0]?.path).toBe('surfaces.web.network')
  })

  it('takes a public name, none by default, and refuses what is not a name', () => {
    expect(ConfigSchema.parse({}).surfaces.web.public).toBe('')
    const named = parseConfig('surfaces:\n  web:\n    public: tade.example.com\n')
    expect(named.ok && named.config.surfaces.web.public).toBe('tade.example.com')
    // Each of these would put something other than a name into a site block,
    // a certificate request or a passkey's relying party.
    for (const value of [
      'https://tade.example.com',
      'tade.example.com:443',
      'tade.example.com/away',
      '203.0.113.7',
      'localhost',
      '-tade.example.com',
      'tade example.com',
    ]) {
      const read = parseConfig(`surfaces:\n  web:\n    public: '${value}'\n`)
      expect(read.ok, value).toBe(false)
      if (!read.ok) expect(read.issues[0]?.path, value).toBe('surfaces.web.public')
    }
  })

  it('says each of the three pairings that cannot hold, and nothing otherwise', () => {
    const on = (over: Record<string, unknown>) =>
      awayProblems({
        enabled: true,
        install: false,
        offline: false,
        push: false,
        push_details: false,
        ...over,
      })
    expect(on({ offline: true }).join(' ')).toContain('surfaces.web.offline is on')
    expect(on({ push: true }).join(' ')).toContain('surfaces.web.push is on')
    expect(on({ install: true, push_details: true }).join(' ')).toContain('push_details is on')
    // Each key on with what it is narrowed under also on: nothing to say.
    expect(on({ install: true, offline: true, push: true, push_details: true })).toEqual([])
    expect(on({})).toEqual([])
    // **Nothing listening is said once, by the first decision**, and not four
    // times over: every surface that draws these already says the away view is
    // off, and a sentence per key would be four about one off switch.
    expect(
      awayProblems({
        enabled: false,
        install: false,
        offline: true,
        push: true,
        push_details: true,
      }),
    ).toEqual([])
  })

  it('refuses a mode that is not one of the three, rather than accepting and ignoring it', () => {
    const wrong = ConfigSchema.safeParse({
      projects: { shop: { root: '~/src/shop', push: 'pr' } },
    })
    expect(wrong.success).toBe(false)
    expect(!wrong.success && wrong.error.issues[0]?.path).toEqual(['projects', 'shop', 'push'])
    expect(ConfigSchema.safeParse({ agents: { push: 'yes' } }).success).toBe(false)
  })
})
