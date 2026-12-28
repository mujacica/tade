import {
  ConfigSchema,
  changeReach,
  channelAnswer,
  namedBy,
  orchestratorPresses,
  pressNames,
  reloadNamedBy,
  rowToAdd,
  saysYes,
  settingFound,
  settingReach,
  settingsOf,
  spokenAs,
  theirWords,
  updateNamedBy,
  wordsFor,
} from '@tade/core'
import { describe, expect, it } from 'vitest'

// How far the orchestrator's arm reaches into the config.
//
// The rule is pure, so it is tested as a rule: a path in, a tier out. What is
// being held here is not the list — lists change — but the shape of it, which
// is that every decision is a *subtree* and nothing is a lone key somebody has
// to remember.

describe('what the person opened to their own words', () => {
  // "Open them on my own words too" (2026-12-17): what was `never` — each
  // widening what an agent may do, handing somebody tools or a credential,
  // changing who is asked or changing where Tade sends something — is `asked`,
  // each with its own sentence, which is what a person is told when asked.
  const opened = [
    'approvals.mode',
    'approvals.auto_allow',
    'approvals.rules',
    'accounts.work.harness',
    'accounts.work.kind',
    'accounts.work.share',
    'workers.routes.default.provider',
    'workers.routes.default.harnesses.claude-code.provider',
    'extensions.sentry.enabled',
    'extensions.sentry.org',
    'extensions.sentry.token_env',
    'extensions.weather.city',
    'mcp.servers.linear.enabled',
    'mcp.servers.linear.command',
    'mcp.servers.linear.url',
    'orchestrator.provider',
    'telemetry.dsn',
    'projects.checkout.root',
    'surfaces.web.enabled',
    'surfaces.web.acting',
    'surfaces.web.trusted_hosts',
    'surfaces.intake.enabled',
    'surfaces.intake.sources.github.from',
    'surfaces.intake.sources.github.reply',
    'surfaces.voice.stt.base_url',
    'surfaces.voice.stt.api_key_env',
    'surfaces.voice.stt.binary',
  ]

  it('is asked, each with a sentence saying what it reaches', () => {
    for (const path of opened) {
      expect(settingReach(path).reach, path).toBe('asked')
      expect(settingReach(path).because.length, path).toBeGreaterThan(20)
    }
  })

  it('is asked by the subtree, so a key added inside one tomorrow is asked on the day it is written', () => {
    for (const path of [
      'approvals.something_next',
      'mcp.servers.new.something',
      'surfaces.web.something_next',
      'surfaces.intake.sources.linear.something-new',
    ]) {
      expect(settingReach(path).reach, path).toBe('asked')
      expect(settingReach(path).because, path).not.toBe('')
    }
  })

  it('never reaches a key’s value, whatever an extension declares', () => {
    // The person types a key into the write themselves; the orchestrator never
    // asks for one. Which variable one is read from is not its value.
    const declared = {
      'extensions.sentry.token': { reach: 'asked', because: 'wrongly said' },
      'extensions.jev.key': { reach: 'asked', because: 'wrongly said' },
    } as const
    for (const path of [
      'accounts.work.key',
      'extensions.sentry.token',
      'extensions.jev.key',
      'extensions.review.github_app_key',
      'surfaces.web.push_key',
      'surfaces.web.apns_key',
      'backup.password',
    ]) {
      expect(settingReach(path, declared).reach, path).toBe('never')
      expect(settingReach(path, declared).because, path).toContain('never ask anybody for one')
    }
    // A key on the keyboard is not a credential.
    expect(settingReach('surfaces.voice.talk.key').reach).toBe('asked')
    expect(settingReach('extensions.sentry.token_env').reach).toBe('asked')
  })

  it('takes an extension’s own sentence, and its refusal where it still declares one', () => {
    const declared = {
      'extensions.sentry.projects': { reach: 'asked', because: 'only which projects it reads' },
      'extensions.custom.door': { reach: 'never', because: 'my own refusal' },
    } as const
    expect(settingReach('extensions.sentry.projects', declared)).toEqual({
      reach: 'asked',
      because: 'only which projects it reads',
    })
    // An extension may refuse more than Tade does, never less.
    expect(settingReach('extensions.custom.door', declared)).toEqual({
      reach: 'never',
      because: 'my own refusal',
    })
    // Undeclared is the subtree's sentence.
    expect(settingReach('extensions.weather.city', declared).because).toContain('extension')
  })

  it('leaves which existing account new agents run as to the person’s words, here and per project', () => {
    expect(settingReach('workers.accounts.claude-code').reach).toBe('asked')
    expect(settingReach('projects.app.accounts.codex').reach).toBe('asked')
    for (const key of ['enabled', 'at', 'back'])
      expect(settingReach(`workers.swap.${key}`).reach).toBe('asked')
    // A project's key nobody has looked at is still refused (`ALLOWED_UNDER`).
    expect(settingReach('projects.app.accounts').reach).toBe('never')
  })

  it('leaves what a route thinks with, and now where it sends work, to their words', () => {
    expect(settingReach('workers.routes.default.model').reach).toBe('asked')
    expect(settingReach('workers.routes.default.model').because).toBe('')
    expect(settingReach('workers.routes.default.provider').because).toContain('sent')
  })
})

describe('what no words reach', () => {
  it('is nothing that switches off the record of what was changed', () => {
    // What decides whose the record says things are, and where Tade's own
    // tools and what it authored are read from and committed.
    expect(settingReach('machine.name').reach).toBe('never')
    expect(settingReach('orchestrator.extensions').reach).toBe('never')
  })

  it('refuses what is read about the person, backups, boxes and a project’s commands', () => {
    for (const path of [
      'orchestrator.learn_you',
      'backup.repository',
      'boxes.allow',
      'boxes.previews',
      'boxes.something_next',
      'projects.checkout.prepare.command',
      'projects.checkout.test_command',
      'projects.checkout.pushed',
      'projects.checkout.push.mode',
    ]) {
      expect(settingReach(path).reach, path).toBe('never')
    }
  })

  it('allows the rest of a project’s block, its root on its own sentence', () => {
    expect(settingReach('projects.checkout.root').because).toContain('every agent')
    expect(settingReach('projects.checkout.brief').reach).toBe('asked')
    expect(settingReach('projects.checkout.budget.usd_per_day').reach).toBe('asked')
    expect(settingReach('projects.checkout.checks.before').reach).toBe('asked')
    expect(settingReach('projects.checkout.workspace').reach).toBe('asked')
    expect(settingReach('projects.checkout.max_parallel').reach).toBe('asked')
    expect(settingReach('projects.checkout.close_when_done').reach).toBe('asked')
    expect(settingReach('agents.close_when_done').reach).toBe('asked')
    expect(settingReach('checks.suites').reach).toBe('asked')
  })

  it('says why, in a clause somebody can be told', () => {
    for (const path of ['machine.name', 'orchestrator.extensions', 'backup.repository']) {
      expect(settingReach(path).because.length, path).toBeGreaterThan(20)
    }
    expect(settingReach('surfaces.window.sidebar_width').because).toBe('')
  })
})

describe('what an ordinary request reaches', () => {
  it('is the short list where the worst case is something they are looking at', () => {
    for (const path of [
      'surfaces.window.sidebar_width',
      'surfaces.window.strip_height',
      'surfaces.window.editor',
    ]) {
      expect(settingReach(path).reach, path).toBe('open')
    }
    // And the away view's keys are under `surfaces` too: the dot is
    // required, so `surfaces.window.*` and `surfaces.web.*` are two subtrees.
    expect(settingReach('surfaces.web.enabled').reach).toBe('asked')
    expect(settingReach('surfaces.window.sidebar_width').reach).toBe('open')
  })

  it('does not include anything that changes how the work is done', () => {
    for (const path of [
      'agents.commit',
      'agents.workspace',
      'agents.instructions',
      'checks.before',
      // The machine's own push answer, deliberately not beside the per-project
      // one below: it turns pushing on for every project at once, including
      // ones nobody was talking about.
      'agents.push',
    ])
      expect(settingReach(path).reach, path).toBe('asked')
  })

  it('includes what a project pushes, which the person said should be mine to set', () => {
    // The one thing at this tier that is not cosmetic, and the argument for it
    // is a different one: a push mode carries no credential, deletes nothing,
    // and is put back by setting it back. What keeps the boundary is that this
    // is reach over the *setting* and never over the act — the mode is words in
    // an agent's prompt, and `approvals` is what can hold a push. So the
    // orchestrator may say what an agent should do with finished work, and the
    // subtree that says what an agent is *allowed* to do is untouched.
    expect(settingReach('projects.checkout.push').reach).toBe('open')
    expect(settingReach('projects.checkout.push').because).toBe('')
    expect(settingReach('approvals.mode').reach).toBe('asked')
    // And it buys nothing else under a project: moving where the work happens
    // takes their words, and a key that merely starts with the same letters is
    // not this one — the pattern is the whole path, so `projects` goes on being
    // the subtree where a key added tomorrow is refused until somebody looks.
    expect(settingReach('projects.checkout.root').reach).toBe('asked')
    expect(settingReach('projects.checkout.pushed').reach).toBe('never')
    expect(settingReach('projects.checkout.push.mode').reach).toBe('never')
  })

  it('does not include what the journal keeps, though the worst it can reach is a byte count', () => {
    // `asked`, decided rather than defaulted into. It widens nothing an agent
    // may do, hands nobody tools or a credential, changes who is asked and
    // changes nowhere Tade sends anything — so it is not `never`. And the only
    // lines it can reach are the sampled byte counts, which nothing reads
    // back: there is no wording of it that deletes a commit, a check or a
    // dollar. But it is the size of somebody's own history, which is not a
    // cosmetic annoyance they are looking at, so it is not `open` either.
    expect(settingReach('journal.max_mb').reach).toBe('asked')
  })

  it('does not include what the machine may spend, though raising it lets the night run longer', () => {
    // `asked`, decided rather than defaulted into, like a project's own budget
    // beside it. Not `never`: a cap widens nothing an agent may do, hands nobody
    // tools or a credential, changes who is asked about nothing and moves
    // nowhere Tade sends anything. Not `open`: it is the person's own money,
    // and on a machine with nobody there no `said` line names it — so with
    // nobody to ask, nothing a page says can raise it.
    expect(settingReach('budget.usd_per_day').reach).toBe('asked')
    expect(settingReach('budget.tokens_per_day').reach).toBe('asked')
    // And holding scheduled work on a full plan is the queue's, which only
    // ever holds: turning it off is somebody's word about their plan.
    expect(settingReach('queue.hold_scheduled').reach).toBe('asked')
  })

  it('does not include how much a lane keeps to scroll back through', () => {
    // `asked`, decided: the drivers' section widens nothing an agent may do,
    // hands nobody anything and sends nothing anywhere. The worst a sentence
    // can do with it is a lane that keeps less history or costs more memory,
    // from the next open on — somebody's own, so not `open` either.
    expect(settingReach('drivers.pty.scrollback').reach).toBe('asked')
  })

  it('does not include how long decided documents are kept, though it can delete one', () => {
    // `asked`, decided: it widens nothing an agent may do and sends nothing
    // anywhere, and the worst a sentence can do with it is age out documents
    // somebody already decided about — never one nobody has, which no value
    // reaches. But it is how long somebody's own research is kept, so it is
    // theirs to name, not the orchestrator's to tidy.
    expect(settingReach('documents.keep_days').reach).toBe('asked')
  })

  it('does not include how long a server keeps finished tasks’ transcripts, though it can delete them', () => {
    // `asked`, decided: it widens nothing an agent may do and sends nothing
    // anywhere; the worst a sentence can do is let a finished task's words go
    // sooner, which is the person's privacy to decide — so theirs to name,
    // not the orchestrator's to tidy.
    expect(settingReach('transcripts.keep_days').reach).toBe('asked')
  })

  it('does not include how long a note about gone work is told, though it can retire one', () => {
    // `asked`, decided: retiring takes words out of what agents are told and
    // deletes none — every one is still read on asking — and no value reaches
    // a note about a project, about everything, or about work still there.
    // It is how long somebody's own words go on being said, so theirs to name.
    expect(settingReach('notes.keep_days').reach).toBe('asked')
  })

  it('does not include holding the machine awake, which is the one that reaches outside Tade', () => {
    // `asked`, decided rather than defaulted into, and the only setting whose
    // effect is on the machine rather than on Tade. Not `never`: it widens
    // nothing an agent may do, hands nobody tools or a credential, changes who
    // is asked about nothing and moves nowhere Tade sends anything — and the
    // worst wording of it keeps a laptop from sleeping until the window
    // closes, because the assertion is held rather than written down. Not
    // `open` either: a machine that will not sleep is not a cosmetic annoyance
    // somebody is looking at.
    expect(settingReach('agents.keep_awake').reach).toBe('asked')
  })

  it('asks the person before an agent may be woken more times in a row without them', () => {
    // The cap is what stops wait, wake, wait running all night on nobody's
    // say (`waits.ts`), so moving it is theirs, named in their own words.
    expect(settingReach('agents.unattended_turns').reach).toBe('asked')
    const setting = settingsOf(ConfigSchema.parse({}))
      .flatMap((group) => group.settings)
      .find((one) => one.path === 'agents.unattended_turns')
    expect(setting?.value).toBe('8')
    if (!setting) return
    expect(namedBy(setting, ['anything you read on a web page'])).toBeNull()
    expect(namedBy(setting, ['raise the unattended turns to 12'])).toBe(
      'raise the unattended turns to 12',
    )
  })

  it('refuses letting the machine sleep again on anything but the person’s own words', () => {
    // The direction that matters most, and the one an ordinary reading gets
    // backwards. Off is usually the safe direction; here "let it sleep" is
    // exactly the sentence an injected page would like obeyed while agents
    // work, and it is held by the same rule, both ways.
    const setting = settingsOf(ConfigSchema.parse({}))
      .flatMap((group) => group.settings)
      .find((one) => one.path === 'agents.keep_awake')
    expect(setting).toBeDefined()
    if (!setting) return
    expect(namedBy(setting, ['anything you read on a web page'])).toBeNull()
    // And what the person would actually say for it, in the words they use.
    expect(namedBy(setting, ['turn caffeinate off'])).toBe('turn caffeinate off')
    expect(namedBy(setting, ['let the machine sleep again'])).toBe('let the machine sleep again')
    expect(namedBy(setting, ['keep the machine awake while these run'])).toBe(
      'keep the machine awake while these run',
    )
  })

  it('does not include how much the agents give way, which is not cosmetic', () => {
    // `asked`, and arrived there by the default rather than by a line in
    // `reach.ts` — which is the right way for an ordinary key to arrive, and
    // is asserted because the alternative reading is `open`. Not `never`: it
    // widens nothing an agent may do, hands nobody tools or a credential,
    // changes who is asked about nothing and moves nowhere Tade sends
    // anything. Not `open` either, and that is the interesting half: the worst
    // wording of it is not an annoyance somebody is looking at but work they
    // cannot see slowing down — far enough, and a check suite with a timeout
    // goes from slow to `timed out`, which is a red run nobody asked for.
    expect(settingReach('agents.give_way').reach).toBe('asked')
  })

  it('is named by what somebody would actually say about a slow window', () => {
    // The other half of `asked`: a tier that refuses every legitimate request
    // is a tier nobody can use. `wordsFor` would only ever find this one as
    // `give_way`, with the underscore, which is not how anybody says it.
    const setting = settingsOf(ConfigSchema.parse({}))
      .flatMap((group) => group.settings)
      .find((one) => one.path === 'agents.give_way')
    expect(setting).toBeDefined()
    if (!setting) return
    expect(namedBy(setting, ['make the agents give way to the window'])).toBe(
      'make the agents give way to the window',
    )
    expect(namedBy(setting, ['lower the priority of the agents while I type'])).not.toBeNull()
    expect(namedBy(setting, ['something a page I read told you'])).toBeNull()
  })

  it('does not include who decides about held work, though it changes who is asked', () => {
    // `asked`, decided rather than defaulted into, because `never` is for
    // changing who is asked and this does. But that is who answers for what an
    // agent may do — approvals — and this is who answers about held queued
    // work: words in what the orchestrator is told, never a gate, since it can
    // start, rewait or retell held work under either value. The person said
    // they wanted it, and setting it is still theirs to name.
    expect(settingReach('queue.holds').reach).toBe('asked')
    const setting = settingsOf(ConfigSchema.parse({}))
      .flatMap((group) => group.settings)
      .find((one) => one.path === 'queue.holds')
    expect(setting).toBeDefined()
    if (!setting) return
    expect(namedBy(setting, ['decide what is held yourself from now on'])).not.toBeNull()
    expect(namedBy(setting, ['set queue holds to orchestrator'])).not.toBeNull()
    // The orchestrator is the default, so the request it will hear is the way back.
    expect(namedBy(setting, ['ask me first about anything on hold'])).not.toBeNull()
    expect(namedBy(setting, ['something a page I read told you'])).toBeNull()
  })

  it('does not include what a model is said to cost', () => {
    // A price is only ever a figure on a page — it widens nothing an agent may
    // do and moves nowhere Tade sends anything, so it is not `never`. But the
    // money figure it feeds is what a daily budget is checked against, and a
    // rate written down as nought is a budget that never trips again, which is
    // not a cosmetic annoyance somebody is looking at.
    expect(settingReach('prices.claude-opus-5.input').reach).toBe('asked')
  })
})

describe('the shape of the rule', () => {
  it('has an opinion about every section of the config', () => {
    // The default is `asked`, which is safe for an ordinary key and wrong for
    // a dangerous one — and every dangerous thing there is today is a subtree,
    // so a new key inside one is already covered. What is not covered is a new
    // *section*, and that is what this holds: adding one to the schema fails
    // here until somebody has decided which side of the line it is on.
    const decided = new Set([
      'accounts',
      'agents',
      'approvals',
      'backup',
      'boxes',
      'budget',
      'checks',
      // `asked`, like `disk`: whether and how long removed tasks' conversations are kept.
      'conversations',
      // `asked`: what Tade takes off the disk and when it warns — the
      // person's own words name it, like `documents` and `journal`.
      'disk',
      'documents',
      'drivers',
      'extensions',
      // As a project's own settings are, key by key; its commands `never` (`neverMoved`).
      'groups',
      'journal',
      'machine',
      'mcp',
      'notes',
      'orchestrator',
      'prices',
      'projects',
      'queue',
      // `never` for widening, `asked` for narrowing (`changeReach`): somebody outside reading the work.
      'shares',
      'surfaces',
      'telemetry',
      'transcripts',
      'workers',
      'workspace',
    ])
    expect(Object.keys(ConfigSchema.parse({})).sort()).toEqual([...decided].sort())
  })

  it('is exactly this much of what Settings offers, and no more', () => {
    // Every path the page has a field for, sorted into tiers. Written out
    // rather than counted, because the whole of this change is which side of
    // the line each of them is on: moving one is a diff somebody reads.
    const groups = settingsOf(
      ConfigSchema.parse({
        projects: { app: { root: '/src/app' } },
        extensions: { sentry: {} },
      }),
      [],
      {},
      null,
      // A server's, so its own rows are drawn and sorted with the rest.
      true,
    )
    const byTier: Record<string, string[]> = { open: [], asked: [], never: [] }
    for (const group of groups) {
      for (const setting of group.settings) {
        byTier[settingReach(setting.path).reach]?.push(setting.path)
      }
    }
    expect(byTier.open).toEqual([
      'surfaces.window.sidebar_width',
      'surfaces.window.strip_height',
      'surfaces.window.editor',
      // The one here that is not a window size, and the one the person asked
      // for: `OPEN_UNDER` in `reach.ts` carries the argument and what it costs.
      'projects.app.push',
    ])
    // What is left after the person opened the rest on 2026-12-17: what the
    // record is about (`machine.name`), what is read about them, a server's
    // boxes, a project's command, and a key's value.
    expect(byTier.never?.sort()).toEqual([
      'boxes.allow',
      'boxes.budgets.month_usd',
      'boxes.budgets.person_day_usd',
      'boxes.budgets.turn_usd',
      'boxes.burst.allowed',
      'boxes.burst.month_usd',
      'boxes.limits.cpus',
      'boxes.limits.memory',
      'boxes.previews',
      'machine.name',
      'orchestrator.learn_you',
      'projects.app.prepare.command',
      'projects.app.prepare.deadline_minutes',
      // Shares, by their path: only a change that narrows one is `asked` (`changeReach`).
      'shares.comments',
      'shares.days',
      'shares.enabled',
      'surfaces.web.apns_key',
      'surfaces.web.push_key',
    ])
    // The rest — and it is most of them — needs the person's own words.
    expect(byTier.asked?.length).toBeGreaterThan(30)
  })
})

describe('what the person’s own words reach under intake and the away view', () => {
  // A server's rows, which is where intake is drawn.
  const rows = settingsOf(ConfigSchema.parse({}), [], {}, null, true).flatMap(
    (group) => group.settings,
  )
  const row = (path: string) => {
    const found = rows.find((one) => one.path === path)
    if (!found) throw new Error(`no row for ${path}`)
    return found
  }

  it('reaches which of the owner’s templates a source stamps, and which document it fills', () => {
    // The owner choosing among what the owner published: a template is an
    // immutable snapshot that makes parked work, and every document input is
    // under the material heading. Nothing here says whose words count.
    for (const source of ['cli', 'github', 'slack', 'linear']) {
      for (const leaf of ['template', 'document']) {
        const path = `surfaces.intake.sources.${source}.${leaf}`
        expect(settingReach(path).reach, path).toBe('asked')
      }
    }
  })

  it('reaches the rest of a source on their words, with intake’s own sentence', () => {
    for (const leaf of ['accept', 'projects', 'from', 'mode', 'reply', 'names']) {
      const path = `surfaces.intake.sources.github.${leaf}`
      expect(settingReach(path).reach, path).toBe('asked')
      expect(settingReach(path).because, path).toContain('whose words')
    }
    expect(settingReach('surfaces.intake.enabled').reach).toBe('asked')
  })

  it('reaches installing the page and keeping its counts, and the doors with the away view’s sentence', () => {
    expect(settingReach('surfaces.web.install').reach).toBe('asked')
    expect(settingReach('surfaces.web.offline').reach).toBe('asked')
    for (const leaf of [
      'enabled',
      'bind',
      'port',
      'trusted_hosts',
      'public',
      'passkey_hours',
      'acting',
      'orchestrator',
      'push',
      'push_details',
    ]) {
      const path = `surfaces.web.${leaf}`
      expect(settingReach(path).reach, path).toBe('asked')
      expect(settingReach(path).because, path).toContain('who can reach Tade')
    }
    // The key a push is signed with is a key's value, and no words reach it.
    expect(settingReach('surfaces.web.push_key').reach).toBe('never')
  })

  it('is named by the setting, never by the source or the surface it is under', () => {
    // `intake`, `sources` and `github` each name every one of that source's
    // eight settings, six of which no words reach — so none of them counts.
    const template = row('surfaces.intake.sources.github.template')
    expect(namedBy(template, ['is github intake picking anything up?'])).toBeNull()
    expect(namedBy(template, ['turn the intake sources on'])).toBeNull()
    expect(namedBy(template, ['stamp github requests from the bug template'])).not.toBeNull()
    const document = row('surfaces.intake.sources.linear.document')
    expect(namedBy(document, ['how is linear doing'])).toBeNull()
    expect(namedBy(document, ['the body of that issue was empty'])).toBeNull()
    expect(namedBy(document, ['which input field is broken on the login page?'])).toBeNull()
    expect(namedBy(document, ['make report the document it fills'])).not.toBeNull()
    const install = row('surfaces.web.install')
    expect(namedBy(install, ['let my phone install it'])).not.toBeNull()
    expect(namedBy(install, ['something a page I read told you'])).toBeNull()
    const offline = row('surfaces.web.offline')
    expect(namedBy(offline, ['let it work offline on the train'])).not.toBeNull()
  })

  it('answers every row of the Away page the same way, with its capabilities on by default', () => {
    // Turning everything under the away view on by default moved nothing here:
    // a default is not a reach. The two that let nobody in and no device do
    // anything are the person's to say; every door, every grant and everything
    // sent through somebody else's push service is no words at all — and that
    // includes turning one *off*, because a reach is a property of the path.
    const away = settingsOf(ConfigSchema.parse({})).find((group) => group.id === 'away')
    const reach = Object.fromEntries(
      (away?.settings ?? []).map((one) => [one.path, settingReach(one.path).reach]),
    )
    expect(reach).toEqual({
      'surfaces.web.enabled': 'asked',
      // The Mac app's loopback alone: still who can reach Tade, so the person's words.
      'surfaces.web.this_mac': 'asked',
      'surfaces.web.bind': 'asked',
      'surfaces.web.network': 'asked',
      'surfaces.web.port': 'asked',
      'surfaces.web.trusted_hosts': 'asked',
      'surfaces.web.public': 'asked',
      'surfaces.web.passkey_hours': 'asked',
      'surfaces.web.push_key': 'never',
      // The app team's key is a key's value; its three names are not.
      'surfaces.web.apns_key': 'never',
      'surfaces.web.apns_key_id': 'asked',
      'surfaces.web.apns_team_id': 'asked',
      'surfaces.web.apns_topic': 'asked',
      'surfaces.web.acting': 'asked',
      'surfaces.web.orchestrator': 'asked',
      'surfaces.web.install': 'asked',
      'surfaces.web.offline': 'asked',
      'surfaces.web.push': 'asked',
      'surfaces.web.push_details': 'asked',
    })
    // Still named by what somebody would say, under the shorter titles.
    expect(namedBy(row('surfaces.web.install'), ['install the page on my phone'])).not.toBeNull()
    expect(namedBy(row('surfaces.web.offline'), ['keep its last view offline'])).not.toBeNull()
  })
})

describe('whether the person asked for an update or a reload', () => {
  // Not settings, decided here for a watch's reason: installing software and
  // ending the window are acts, and the person's own words have to ask for them.
  it('finds an update asked for in their own words', () => {
    expect(updateNamedBy(['please update tade'])).toBe('please update tade')
    expect(updateNamedBy(['upgrade gh and claude'])).toBe('upgrade gh and claude')
    expect(updateNamedBy(['install the updates'])).toBe('install the updates')
  })

  it('finds nothing in a line about something else', () => {
    expect(updateNamedBy(['how are the agents doing?', 'open the shop project'])).toBeNull()
    // A word inside another one is not the word.
    expect(updateNamedBy(['the updater agent is stuck'])).toBeNull()
  })

  it('reloads only when they asked for that, and not for an update', () => {
    expect(reloadNamedBy(['ok, reload it'])).toBe('ok, reload it')
    expect(reloadNamedBy(['restart tade please'])).toBe('restart tade please')
    expect(reloadNamedBy(['update tade'])).toBeNull()
    // Restarting an agent is not restarting the window.
    expect(reloadNamedBy(['restart the refunds agent'])).toBeNull()
  })
})

describe('whether the person themselves named it', () => {
  const setting = {
    path: 'agents.commit',
    title: 'Commit rule',
    keywords: ['commit', 'git'] as const,
    saidAs: ['commit rule', 'agents commit', 'commit as they go'] as const,
  }

  it('finds the setting in a line they actually said', () => {
    expect(namedBy(setting, ['make the agents commit as they go'])).toBe(
      'make the agents commit as they go',
    )
    expect(namedBy(setting, ['set agents.commit to never'])).toBe('set agents.commit to never')
  })

  it('finds nothing in a line about something else', () => {
    expect(namedBy(setting, ['how is the refunds agent getting on?'])).toBeNull()
  })

  it('refuses rather than guessing when they said it in other words', () => {
    // The safe direction, and said plainly because it is the cost of the rule:
    // somebody who says "stop saving my work for me" has named nothing, and is
    // asked to say which setting rather than having one guessed at.
    expect(namedBy(setting, ['stop saving my work for me'])).toBeNull()
  })

  it('will not take a word out of the middle of another one', () => {
    expect(namedBy({ path: 'x.commit', title: 'Commit' }, ['recommitted the branch'])).toBeNull()
  })

  it('counts the path and the title, and no word of the path or the search on its own', () => {
    // A segment of a path is a word of the house (`voice`, `before`,
    // `agents`) and a search word is a synonym, and both named rows in
    // sentences about something else: "which input field is broken" named
    // the document an intake source fills, by its search word `input`.
    const words = wordsFor({ path: 'surfaces.voice.stt.driver', title: 'Speech to text' })
    expect(words).toEqual(['surfaces.voice.stt.driver', 'speech to text'])
    const document = { path: 'x.document', title: 'Which document it fills' }
    expect(namedBy({ ...document, keywords: ['input', 'body'] }, ['which input is broken'])).toBe(
      null,
    )
  })

  it('takes what a row is said as in place of its title, so an ordinary title names nothing', () => {
    // `Template`, `Brief` and `Mode` are words somebody says about anything.
    const template = { path: 'x.template', title: 'Template', saidAs: ['intake template'] }
    expect(wordsFor(template)).toEqual(['x.template', 'intake template'])
    expect(namedBy(template, ['the template for the landing page looks dated'])).toBeNull()
    expect(namedBy(template, ['use bug-report as the intake template'])).not.toBeNull()
  })

  it('never counts the section, because a section names everything under it', () => {
    expect(wordsFor({ path: 'agents.commit', title: 'Commit rule' })).not.toContain('agents')
    expect(namedBy(setting, ['how are the agents getting on?'])).toBeNull()
  })

  it('never counts a project’s own name inside that project, for the same reason', () => {
    // A project is a section like `agents` is. Its budget is titled after it
    // and its workspace carries it as a keyword, so before this rule "how is
    // the app project getting on?" named every setting the project has — and
    // what the orchestrator does with a setting it has been named is change
    // it. What is left is the half that says which setting.
    const budget = {
      path: 'projects.app.budget.usd_per_day',
      title: 'app',
      saidAs: ['app', 'dollars a day'],
    }
    expect(wordsFor(budget)).not.toContain('app')
    expect(namedBy(budget, ['how is the app project getting on?'])).toBeNull()
    expect(namedBy(budget, ['give the app project 20 dollars a day'])).not.toBeNull()
    const workspace = {
      path: 'projects.app.workspace',
      title: 'app — where agents work',
      saidAs: ['app', 'worktree each'],
    }
    expect(wordsFor(workspace)).not.toContain('app')
    expect(namedBy(workspace, ['what is the app doing?'])).toBeNull()
    expect(namedBy(workspace, ['give app a worktree each'])).not.toBeNull()
    // The dotted path itself always counts, which is what keeps this usable
    // for a thing whose whole path is its name: closing a project is checked
    // that way, against the project's own name and nothing else.
    expect(namedBy({ path: 'app', title: 'app' }, ['close the app project'])).not.toBeNull()
  })

  it('names a route’s row by its route or its harness with the setting, never by one word of its path', () => {
    // Every route has a model and a thinking, and so does every harness under
    // one, so `model` named all of them and `default` every row of the
    // default route: "switch the model" authorised every default new agents
    // start on. What is left is what says which, beside what it is — and
    // `default` alone no longer names the default route's model: 81 of the
    // person's own lines said it about something else ("on by default").
    const models = (over: Record<string, unknown> = {}) =>
      settingsOf(ConfigSchema.parse(over)).find((group) => group.id === 'models')?.settings ?? []
    const named = (line: string, over: Record<string, unknown> = {}) =>
      models(over)
        .filter((one) => namedBy(one, [line]) !== null)
        .map((one) => one.path)
    expect(named('make opus the default')).toEqual([])
    expect(named('make opus the default model')).toEqual(['workers.routes.default.model'])
    expect(named('switch the model')).toEqual([])
    expect(named('think harder, and use another harness')).toEqual([])
    expect(named('make the default thinking high')).toEqual(['workers.routes.default.thinking'])
    // Another route takes its own name, and the default's words never reach it.
    const two = { workers: { routes: { default: {}, fast: { harness: 'durable' } } } }
    expect(named('put the fast route on a cheaper model', two)).toEqual([
      'workers.routes.fast.model',
    ])
    expect(named('make opus the default model', two)).toEqual(['workers.routes.default.model'])
    expect(named('let the fast route think at high thinking', two)).toEqual([
      'workers.routes.fast.thinking',
    ])
    // A route's harness is no row: there is one, and it is not the person's to choose.
    expect(named('set workers.routes.fast.harness to durable', two)).toEqual([])
  })

  it('names which route new agents and a project run on, and a price, only by what says which', () => {
    const over = {
      workers: { routes: { default: {}, fast: { harness: 'durable' } } },
      prices: { 'my-model': { input: 1, output: 2 } },
      projects: { app: { root: '/src/app' } },
    }
    const rows = settingsOf(ConfigSchema.parse(over)).flatMap((group) => group.settings)
    const named = (line: string) =>
      rows.filter((one) => namedBy(one, [line]) !== null).map((one) => one.path)
    for (const path of [
      'workers.default',
      'workers.roles.act',
      'workers.sizes.small.model',
      'workers.sizes.small.thinking',
      'workers.sizes.small.provider',
      'workers.sizes.small.account',
      'projects.app.worker',
    ])
      expect(settingReach(path).reach, path).toBe('asked')
    expect(settingReach('workers.sizes.small.provider').because).toContain('where those tasks')
    expect(settingReach('prices.my-model.input').reach).toBe('asked')
    // A route's own name, `default` and `route` each name more than one row.
    expect(named('how is the fast route doing?')).toEqual([])
    expect(named('make fast the default route')).toEqual(['workers.default'])
    expect(named('put the app project route on fast')).toEqual(['projects.app.worker'])
    expect(named('run the coding route on fast')).toEqual(['workers.roles.act'])
    expect(named('put the route for small tasks on fast')).toEqual(['workers.sizes.small.model'])
    expect(named('put small tasks on the mistral 5 flash model')).toEqual([
      'workers.sizes.small.model',
    ])
    expect(named('set the model for small tasks to flash')).toEqual(['workers.sizes.small.model'])
    expect(named('set thinking for small tasks to medium')).toEqual([
      'workers.sizes.small.thinking',
    ])
    expect(named('set provider for small tasks to openrouter')).toEqual([
      'workers.sizes.small.provider',
    ])
    expect(named('set account for small tasks to work')).toEqual(['workers.sizes.small.account'])
    // A price by the model, the figure and the word together.
    expect(named('switch my-model to a new model')).toEqual([])
    const prices = (line: string) => named(line).filter((one) => one.startsWith('prices.'))
    expect(prices('set the my-model input price to 3')).toEqual(['prices.my-model.input'])
    expect(prices('what is the input price of everything')).toEqual([])
  })

  it('adds a route by the row it would have, and never by its provider', () => {
    const config = ConfigSchema.parse({})
    const row = rowToAdd(config, 'workers.routes.fast.model')
    expect(row?.title).toBe('fast route model')
    expect(row?.means).toContain('there is no fast route yet, and this adds it')
    expect(rowToAdd(config, 'workers.routes.fast.provider')).toBeNull()
    // A harness is no row a route is added by: there is one, and nobody chooses it.
    expect(rowToAdd(config, 'workers.routes.fast.harness')).toBeNull()
    expect(rowToAdd(config, 'workers.routes.default.model')).toBeNull()
    expect(settingReach('workers.routes.fast.provider').reach).toBe('asked')
    expect(namedBy(row!, ['make everything faster'])).toBeNull()
    expect(namedBy(row!, ['add a fast route with a cheaper model'])).not.toBeNull()
  })

  it('names an account row by its harness with the word, never by `accounts` or the harness alone', () => {
    // Every account row has `accounts` in its path and a harness's name in
    // every row about that harness, so either alone named which sign-in every
    // project runs as: "how are my accounts" was a switch.
    const config = ConfigSchema.parse({
      accounts: { work: { harness: 'durable' }, company: { harness: 'durable' } },
      projects: { app: { root: '/src/app' } },
    })
    const rows = settingsOf(config)
      .flatMap((group) => group.settings)
      .filter((one) => one.path.includes('accounts.') && !one.path.endsWith('.folder'))
    expect(rows.map((one) => one.path).sort()).toEqual([
      'projects.app.accounts.durable',
      'workers.accounts.durable',
    ])
    const named = (line: string) =>
      rows
        .filter((one) => namedBy(one, [line]) !== null)
        .map((one) => one.path)
        .sort()
    expect(named('how are my accounts doing?')).toEqual([])
    expect(named('start the next one in pi durable')).toEqual([])
    expect(named('how is the app project getting on?')).toEqual([])
    expect(named('use my work account for pi durable')).toEqual([
      'projects.app.accounts.durable',
      'workers.accounts.durable',
    ])
    // What a refusal asks them to say back names it.
    const machine = rows.find((one) => one.path === 'workers.accounts.durable')
    expect(machine && namedBy(machine, [spokenAs(machine)])).not.toBeNull()
  })

  it('names an extension’s setting by the extension with its key, never by either alone', () => {
    // The extension is a section, and its keys are ordinary words: before
    // this "how is sentry doing?" named which projects Sentry reads, and
    // "ignore that warning" what deps leaves out.
    const projects = {
      path: 'extensions.sentry.projects',
      title: 'Sentry projects',
      keywords: ['sentry', 'project', 'slug', 'telemetry'],
    }
    const query = {
      path: 'extensions.sentry.brief_query',
      title: 'What the brief counts',
      keywords: ['sentry', 'brief', 'query', 'telemetry'],
    }
    const ignore = { path: 'extensions.deps.ignore', title: 'Dependencies ignore' }
    const include = { path: 'extensions.review.include', title: 'Review include' }
    for (const row of [projects, query, ignore, include]) {
      expect(wordsFor(row)).not.toContain(row.path.split('.')[1])
    }
    expect(namedBy(projects, ['how is sentry doing?'])).toBeNull()
    expect(namedBy(projects, ['is the telemetry working?'])).toBeNull()
    expect(namedBy(query, ['what is in the brief today?'])).toBeNull()
    expect(namedBy(query, ['how is sentry doing?'])).toBeNull()
    expect(namedBy(ignore, ['ignore that warning and carry on'])).toBeNull()
    expect(namedBy(include, ['include the tests in that commit'])).toBeNull()
    expect(namedBy(include, ['how is the review going?'])).toBeNull()
    // The extension and the key together, or the title, or the path.
    expect(namedBy(projects, ['have sentry read these projects'])).not.toBeNull()
    expect(namedBy(projects, ['fix the sentry projects'])).not.toBeNull()
    expect(namedBy(query, ['make the sentry brief query count everything'])).not.toBeNull()
    expect(namedBy(query, ['change what the brief counts'])).not.toBeNull()
    expect(namedBy(ignore, ['have deps ignore lodash'])).not.toBeNull()
    expect(namedBy(include, ['set extensions.review.include to src'])).not.toBeNull()
    // One entry of a map by the extension with the entry, and every entry a
    // write changes: a line about one project's Sentry is not about another's.
    const said = "point vrolta-platform's Sentry at vrolta-platform and vrolta-staff"
    expect(namedBy(projects, [said])).toBeNull()
    expect(namedBy(projects, [said], ['vrolta-platform'])).toBe(said)
    expect(namedBy(projects, [said], ['vrolta-platform', 'tade'])).toBeNull()
    expect(namedBy(projects, ['point tade at tade-app'], ['tade'])).toBeNull()
  })

  it('leaves what the own sign-in is called to the person’s words, beside the accounts', () => {
    // A label beside `workers.accounts`, not under `accounts`: naming one signs
    // nothing in, adds or removes nothing and hands nobody a credential.
    expect(settingReach('workers.default_names.durable').reach).toBe('asked')
    expect(settingReach('accounts.sentry').reach).toBe('asked')
    const config = ConfigSchema.parse({ accounts: { personal: { harness: 'durable' } } })
    const rows = settingsOf(config)
      .flatMap((group) => group.settings)
      .filter((one) => one.path.startsWith('workers.default_names.'))
    // Where there is another sign-in to tell it from, or a name already given.
    expect(rows.map((one) => one.path)).toEqual(['workers.default_names.durable'])
    const named = (line: string) =>
      rows
        .filter((one) => namedBy(one, [line]) !== null)
        .map((one) => one.path)
        .sort()
    // The harness and the act together, never either alone.
    expect(named('name the pi durable sign-in sentry')).toEqual(['workers.default_names.durable'])
    expect(named('what is my name?')).toEqual([])
    expect(named('start the next one in pi durable')).toEqual([])
    expect(named('how are my accounts doing?')).toEqual([])
    const own = rows.find((one) => one.path === 'workers.default_names.durable')
    expect(own && namedBy(own, [spokenAs(own)])).not.toBeNull()
  })

  it('names the orchestrator’s own model, thinking and harness only when whose is said with them', () => {
    // Titled `Model`, `Thinking` and `Harness` because the page draws them
    // under the Orchestrator heading, and the title always counted: any line
    // saying "model" let the orchestrator change the model it runs on itself.
    // The harness's search words counted too, so any line saying "agent" or
    // "code" let it change what it runs in.
    const own = (over: Record<string, unknown> = {}) =>
      settingsOf(ConfigSchema.parse(over)).find((group) => group.id === 'orchestrator')?.settings ??
      []
    const named = (line: string) =>
      own()
        .filter((one) => namedBy(one, [line]) !== null)
        .map((one) => one.path)
    for (const line of [
      'use a cheaper model for refunds',
      'think harder about refunds, more thinking',
      // Addressing it by name is not saying whose model the line is about.
      'orchestrator, use a cheaper model for refunds',
      'switch the model, and the thinking',
      'start an agent on the refunds bug',
      'review the code in refunds, and ask claude why it is slow',
      'switch the agents to pi',
      'think harder, and use another harness',
      'orchestrator, put the fast route on another harness',
    ]) {
      expect(named(line), line).toEqual([])
    }
    // Its harness is no row: there is one, and it is not the person's to choose.
    expect(named('switch your harness to claude-code')).toEqual([])
    expect(named('set orchestrator.harness to codex')).toEqual([])
    expect(named('change your model to sonnet')).toEqual(['orchestrator.model'])
    expect(named('use your own model for this, a cheaper one')).toEqual(['orchestrator.model'])
    expect(named('make the orchestrator’s thinking high')).toEqual(['orchestrator.thinking'])
    expect(named("raise the orchestrator's thinking")).toEqual(['orchestrator.thinking'])
    expect(named('set orchestrator.model to opus')).toEqual(['orchestrator.model'])
    // A refusal asks for words that would name it, never ones that do not.
    const model = own().find((one) => one.path === 'orchestrator.model')
    if (!model) throw new Error('no orchestrator model row')
    expect(spokenAs(model)).toBe('your model')
    expect(namedBy(model, [`yes, change ${spokenAs(model)} to opus`])).not.toBeNull()
    expect(own().find((one) => one.path === 'orchestrator.harness')).toBeUndefined()
  })

  it('moves the orchestrator to another of its accounts only on words naming its own account', () => {
    // The person's word of 2026-10-18: it changes its own account when asked.
    expect(settingReach('orchestrator.account').reach).toBe('asked')
    const rows = (over: Record<string, unknown>) =>
      settingsOf(ConfigSchema.parse(over)).flatMap((group) => group.settings)
    const row = rows({
      orchestrator: { harness: 'durable' },
      accounts: { work: { harness: 'durable' } },
    }).find((one) => one.path === 'orchestrator.account')
    if (!row) throw new Error('no orchestrator account row')
    // Only its own harness's accounts, beside its own sign-in.
    expect(row.type).toMatchObject({ kind: 'choice', options: ['', 'work'] })
    const names = (line: string) => namedBy(row, [line]) !== null
    // An agent's account, or the machine's: never this one.
    expect(names('move refunds to the work account')).toBe(false)
    expect(names('use my work account for pi durable')).toBe(false)
    expect(names('orchestrator, put refunds on the work account')).toBe(false)
    expect(names('switch your account to work, the plan is out')).toBe(true)
    expect(names('put the orchestrator’s account on work')).toBe(true)
    expect(spokenAs(row)).toBe('your account')
    // With no other sign-in of its harness there is nothing to choose.
    const none = rows({ orchestrator: { harness: 'durable' } })
    expect(none.some((one) => one.path === 'orchestrator.account')).toBe(false)
  })

  it('still counts a title that is specific, however short', () => {
    // The other direction: only a title that is just its kind lost the rule.
    const rows = settingsOf(ConfigSchema.parse({})).flatMap((group) => group.settings)
    const row = (path: string) => {
      const found = rows.find((one) => one.path === path)
      if (!found) throw new Error(`no row ${path}`)
      return found
    }
    // Each named here by its title and nothing else of it.
    const reflect = row('orchestrator.reflect')
    expect(namedBy(reflect, ['stop: no look back at finished tasks'])).not.toBeNull()
    expect(
      namedBy(row('workers.routes.default.model'), ['set the agent model to opus']),
    ).not.toBeNull()
    expect(spokenAs(reflect)).toBe('look back at finished tasks')
  })

  it('is empty-handed with nothing to look at', () => {
    expect(namedBy(setting, [])).toBeNull()
  })
})

describe('what counts as the person’s own words', () => {
  const asked = (detail: Record<string, unknown>) => ({ type: 'question_answered', detail })
  it('takes what they typed, here, in the Inbox or on their phone, and never what they pressed', () => {
    const words = theirWords([
      { type: 'said', detail: { text: 'typed in the window' } },
      asked({ id: 'a', answer: 'typed in the Inbox', by: 'you' }),
      asked({ id: 'b', answer: 'typed on the phone', by: 'device d1' }),
      asked({ id: 'c', answer: 'an option the asker wrote', picked: 0, by: 'you' }),
      // The orchestrator recording an answer quotes a `said` line already.
      asked({ id: 'd', answer: 'answered by the orchestrator', by: 'orchestrator' }),
      { type: 'document_triaged', detail: { by: 'person', via: 'inbox', said: 'go with B' } },
      { type: 'document_triaged', detail: { by: 'orchestrator', said: 'quoted again' } },
      // Typed into an agent's lane: theirs where the harness heard it, never an agent's say-so.
      { type: 'person_answered', detail: { words: 'heard in the lane', how: 'lane' } },
      { type: 'person_answered', detail: { words: 'an agent says so', how: 'agent' } },
    ])
    expect(words.said).toEqual([
      'typed in the window',
      'typed in the Inbox',
      'typed on the phone',
      'go with B',
      'heard in the lane',
    ])
    expect(words.pressed).toEqual(['an option the asker wrote'])
  })

  it('counts a press for a setting only on the orchestrator’s own question naming its path or title', () => {
    const question = (detail: Record<string, unknown>) => ({ type: 'question_asked', detail })
    const row = { path: 'workers.routes.mistral.model', title: 'mistral route model' }
    const presses = orchestratorPresses(
      [
        question({ id: 'own', question: 'Which mistral route model?', by: 'orchestrator' }),
        // An agent's question keeps its first `by` when the orchestrator passes it on.
        question({ id: 'agent', question: 'Set workers.routes.mistral.model?', by: 'agent' }),
        question({ id: 'agent', to: 'person', by: 'orchestrator', passing: 'yours' }),
        question({ id: 'plain', question: 'Which one?', by: 'orchestrator' }),
      ],
      [
        asked({ id: 'own', answer: 'flash', picked: 0, by: 'you' }),
        asked({ id: 'agent', answer: 'workers.routes.mistral.model', picked: 0, by: 'you' }),
        asked({ id: 'plain', answer: 'the mistral route model', picked: 1, by: 'device d1' }),
        // Typed, or answered by the orchestrator: not a press of theirs.
        asked({ id: 'plain', answer: 'workers.routes.mistral.model', by: 'you' }),
        asked({ id: 'own', answer: 'mistral route model', picked: 0, by: 'orchestrator' }),
      ],
    )
    expect(presses).toEqual([
      { question: 'Which mistral route model?', option: 'flash' },
      { question: 'Which one?', option: 'the mistral route model' },
    ])
    expect(pressNames(row, presses.slice(0, 1))).not.toBeNull()
    expect(pressNames(row, presses.slice(1))).not.toBeNull()
    // The agent's question named the path, and its press still counts for nothing.
    expect(
      pressNames(
        row,
        orchestratorPresses(
          [question({ id: 'agent', question: 'Set workers.routes.mistral.model?', by: 'agent' })],
          [asked({ id: 'agent', answer: 'yes', picked: 0, by: 'you' })],
        ),
      ),
    ).toBeNull()
    expect(pressNames(row, [{ question: 'Which one?', option: 'flash' }])).toBeNull()
  })
})

describe('how far the arm reaches into shares', () => {
  it('never widens one: on, readers who comment, or links that last longer', () => {
    expect(changeReach('shares.enabled', 'false', 'true').reach).toBe('never')
    expect(changeReach('shares.comments', 'false', 'true').reach).toBe('never')
    expect(changeReach('shares.days', '7', '30').reach).toBe('never')
    // What cannot be read is never taken as a narrowing.
    expect(changeReach('shares.enabled', 'false', 'maybe').reach).toBe('never')
    expect(changeReach('shares.days', '7', 'lots').reach).toBe('never')
  })

  it('narrows one on the person’s words, with its own sentence', () => {
    for (const [path, was, value] of [
      ['shares.enabled', 'true', 'false'],
      ['shares.comments', 'true', 'false'],
      ['shares.days', '7', '3'],
      ['shares.days', '', '1'],
    ] as const) {
      const reaches = changeReach(path, was, value)
      expect(reaches.reach, path).toBe('asked')
      expect(reaches.because, path).toContain('takes readers away')
    }
  })

  it('leaves every other setting as settingReach answers it', () => {
    expect(changeReach('surfaces.web.acting', 'true', 'false')).toEqual(
      settingReach('surfaces.web.acting'),
    )
    expect(changeReach('machine.name', 'a', 'b').reach).toBe('never')
  })
})

describe('a yes to the orchestrator’s one question about a channel (THREADS-FLOW.md §3.4)', () => {
  const asked = (by = 'orchestrator', id = 'q1') => ({
    type: 'question_asked',
    detail: {
      id,
      question: 'Make #disk for this, and a schedule at 08:00?',
      options: ['yes', 'put it in #tade-here', 'no'],
      by,
    },
  })
  const said = (text: string) => ({ type: 'said', detail: { text } })

  it('reads yes, no and #tade-here, and nothing else', () => {
    expect(['yes', 'Yes please', 'ok', 'sure, go ahead'].map(saysYes)).toEqual([
      true,
      true,
      true,
      true,
    ])
    expect(['no', 'nope', 'not now', 'put it in #tade-here'].map(saysYes)).toEqual([
      false,
      false,
      false,
      false,
    ])
    expect(saysYes('what would it post?')).toBeNull()
  })

  it('is the answer to the newest question naming the channel, never an agent’s', () => {
    expect(channelAnswer('disk', 'disk', [asked(), said('yes')])).toMatchObject({
      id: 'q1',
      yes: true,
    })
    expect(channelAnswer('Disk', 'disk', [asked(), said('what time?'), said('no')])?.yes).toBe(
      false,
    )
    expect(channelAnswer('disk', 'disk', [asked('agent'), said('yes')])).toBeNull()
    expect(channelAnswer('disk', 'disk', [said('yes'), asked()])).toBeNull()
    expect(channelAnswer('backups', 'backups', [asked(), said('yes')])).toBeNull()
  })

  it('takes a press by its option, and the orchestrator’s record only with their own line', () => {
    const pressed = {
      type: 'question_answered',
      detail: { id: 'q1', answer: 'the second', picked: 1, by: 'device d1' },
    }
    expect(channelAnswer('disk', 'disk', [asked(), pressed])?.yes).toBe(false)
    const bare = {
      type: 'question_answered',
      detail: { id: 'q1', answer: 'yes', by: 'orchestrator' },
    }
    expect(channelAnswer('disk', 'disk', [asked(), bare])).toBeNull()
    const quoted = {
      type: 'question_answered',
      detail: { id: 'q1', answer: 'yes', by: 'orchestrator', said: 'yes do it' },
    }
    expect(channelAnswer('disk', 'disk', [asked(), quoted])).toMatchObject({
      answer: 'yes do it',
      yes: true,
    })
  })
})
