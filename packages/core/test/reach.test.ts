import {
  ConfigSchema,
  namedBy,
  reloadNamedBy,
  rowToAdd,
  settingFound,
  settingReach,
  settingsOf,
  spokenAs,
  updateNamedBy,
  wordsFor,
} from '@tade/core'
import { describe, expect, it } from 'vitest'

// How far the orchestrator's arm reaches into the config.
//
// The rule is pure, so it is tested as a rule: a path in, a tier out. What is
// being held here is not the list — lists change — but the shape of it, which
// is that everything dangerous is a *subtree* and nothing dangerous is a lone
// key somebody has to remember.

describe('what no words reach', () => {
  it('refuses the gate, whichever key of it is named', () => {
    for (const path of ['approvals.mode', 'approvals.auto_allow', 'approvals.rules']) {
      expect(settingReach(path).reach, path).toBe('never')
    }
  })

  it('refuses a sign-in, an account, and the key an account is paid for with', () => {
    for (const path of ['accounts.work', 'accounts.work.key', 'accounts.work.harness']) {
      expect(settingReach(path).reach, path).toBe('never')
    }
  })

  it('leaves which existing account new agents run as to the person’s words, here and per project', () => {
    // The person's decision (`ALLOWED_UNDER`): switching among accounts they
    // added is theirs to ask for, and making, removing or keying one is not.
    expect(settingReach('workers.accounts.claude-code').reach).toBe('asked')
    expect(settingReach('projects.app.accounts.codex').reach).toBe('asked')
    // Swapping when a plan runs low moves work among those same accounts
    // (`workers.swap`), so it is asked like the choice it automates.
    for (const key of ['enabled', 'at', 'back'])
      expect(settingReach(`workers.swap.${key}`).reach).toBe('asked')
    // The block is not one harness's choice, and a key beside one is nothing
    // anybody has decided about yet.
    expect(settingReach('projects.app.accounts').reach).toBe('never')
    expect(settingReach('projects.app.accounts.codex.key').reach).toBe('never')
  })

  it('refuses where a route sends work, while leaving what it thinks with', () => {
    expect(settingReach('workers.routes.default.provider').reach).toBe('never')
    // A model is not a permission: the route's own model, thinking and harness
    // are ordinary settings that happen to live beside a dangerous one.
    expect(settingReach('workers.routes.default.model').reach).toBe('asked')
    expect(settingReach('workers.routes.default.thinking').reach).toBe('asked')
    expect(settingReach('workers.routes.default.harness').reach).toBe('asked')
  })

  it('leaves what new agents start on in another harness, and never where that sends work', () => {
    // Defaults are settings the person may ask the orchestrator to change,
    // every one of them; which provider one sends work to is not a default.
    for (const path of [
      'workers.routes.default.harnesses.claude-code.model',
      'workers.routes.local.harnesses.codex.thinking',
    ]) {
      expect(settingReach(path).reach, path).toBe('asked')
    }
    for (const path of [
      'workers.routes.default.harnesses.claude-code.provider',
      'workers.routes.default.harnesses.claude-code',
      'workers.routes.default.harnesses',
      'workers.routes.local.provider',
    ]) {
      expect(settingReach(path).reach, path).toBe('never')
    }
  })

  it('refuses a whole extension, not only the switch that turns it on', () => {
    // The subtree is the point. `enabled` hands somebody's code to your
    // agents; `org` points an extension that is already on at somebody else's
    // data; `key` is a credential. One rule covers all three, and covers the
    // next key an extension declares on the day it declares it.
    for (const path of ['extensions.sentry.enabled', 'extensions.sentry.org', 'extensions.jev.key'])
      expect(settingReach(path).reach, path).toBe('never')
  })

  it('reaches an extension’s own setting only as far as the extension declared it', () => {
    // What Sentry declares beside its settings, as the window hands it over.
    const declared = {
      'extensions.sentry.projects': { reach: 'asked', because: 'only which projects it reads' },
      'extensions.sentry.brief_query': { reach: 'asked', because: 'only what the brief counts' },
      'extensions.sentry.org': { reach: 'never', because: 'whose Sentry your token reads' },
      'extensions.sentry.url': { reach: 'never', because: 'where your token is sent' },
      // Declared `asked`, and no declaration reaches these: the switch, a
      // credential, and the variable one is read from.
      'extensions.sentry.enabled': { reach: 'asked', because: 'wrongly said' },
      'extensions.sentry.token': { reach: 'asked', because: 'wrongly said' },
      'extensions.sentry.token_env': { reach: 'asked', because: 'wrongly said' },
      'extensions.jev.key': { reach: 'asked', because: 'wrongly said' },
    } as const
    expect(settingReach('extensions.sentry.projects', declared)).toEqual({
      reach: 'asked',
      because: 'only which projects it reads',
    })
    expect(settingReach('extensions.sentry.brief_query', declared).reach).toBe('asked')
    // A `never` says its own sentence, which is what the refusal quotes.
    expect(settingReach('extensions.sentry.org', declared)).toEqual({
      reach: 'never',
      because: 'whose Sentry your token reads',
    })
    expect(settingReach('extensions.sentry.url', declared).because).toBe('where your token is sent')
    for (const path of [
      'extensions.sentry.enabled',
      'extensions.sentry.token',
      'extensions.sentry.token_env',
      'extensions.jev.key',
    ]) {
      expect(settingReach(path, declared).reach, path).toBe('never')
      expect(settingReach(path, declared).because, path).not.toBe('wrongly said')
    }
    // Undeclared is the subtree's `never`: a key added tomorrow, one of yours.
    expect(settingReach('extensions.sentry.brief', declared).reach).toBe('never')
    expect(settingReach('extensions.weather.city', declared).reach).toBe('never')
    // A declaration is about that setting and nothing under it or beside it.
    expect(settingReach('extensions.sentry.projects.web', declared).reach).toBe('never')
    expect(settingReach('extensions.sentry', declared).reach).toBe('never')
    // And without the declarations — anything but the window asking — all of it.
    expect(settingReach('extensions.sentry.projects').reach).toBe('never')
  })

  it('refuses an MCP server, and the folder its own tools are read from', () => {
    expect(settingReach('mcp.servers.linear.enabled').reach).toBe('never')
    expect(settingReach('orchestrator.extensions').reach).toBe('never')
    // The rest of the orchestrator's own block is ordinary.
    expect(settingReach('orchestrator.model').reach).toBe('asked')
  })

  it('refuses where its own conversation is sent, as it does a route’s', () => {
    // Its Model row writes the provider beside the model, so a model that
    // would move it is refused by the window at both doors
    // (`ownProviderMoved`); this is the clause it is refused with.
    expect(settingReach('orchestrator.provider').reach).toBe('never')
    expect(settingReach('orchestrator.provider').because).toContain('where Tade sends something')
    expect(settingReach('orchestrator.thinking').reach).toBe('asked')
  })

  it('refuses where telemetry is sent, while letting it be turned off', () => {
    // A DSN is an endpoint, not a credential, and this is not about secrecy:
    // it is that changing where Tade sends anything, on the strength of a page
    // it read, is exfiltration whatever the payload. Sending less is not.
    expect(settingReach('telemetry.dsn').reach).toBe('never')
    expect(settingReach('telemetry.errors').reach).toBe('asked')
    expect(settingReach('telemetry.driver').reach).toBe('asked')
  })

  it('refuses widening what a server’s boxes may reach, and anything added beside it', () => {
    // An agent's way out is every agent's: a page read must not open a tunnel.
    expect(settingReach('boxes.allow').reach).toBe('never')
    expect(settingReach('boxes.previews').reach).toBe('never')
    expect(settingReach('boxes.something_next').reach).toBe('never')
  })

  it('refuses renaming this machine', () => {
    // Its name is whose its lines, notes and backups are said to be.
    expect(settingReach('machine.name').reach).toBe('never')
  })

  it('refuses moving a project, and allows the rest of its block', () => {
    expect(settingReach('projects.checkout.root').reach).toBe('never')
    expect(settingReach('projects.checkout.brief').reach).toBe('asked')
    expect(settingReach('projects.checkout.budget.usd_per_day').reach).toBe('asked')
    expect(settingReach('projects.checkout.checks.before').reach).toBe('asked')
    // Where a project's agents work is the machine-wide setting asked of one
    // project, and that is `asked`: it decides where the next agent works and
    // widens nothing any agent may do. `root` above stays refused.
    expect(settingReach('projects.checkout.workspace').reach).toBe('asked')
    // How many of its agents work at once says when the next one starts, and
    // nothing about what any of them may do.
    expect(settingReach('projects.checkout.max_parallel').reach).toBe('asked')
    // Closing a finished agent's lane loses nothing, and `tade_run_stop` can already.
    expect(settingReach('projects.checkout.close_when_done').reach).toBe('asked')
    expect(settingReach('agents.close_when_done').reach).toBe('asked')
    expect(settingReach('checks.suites').reach).toBe('asked')
  })

  it('says why, in a clause somebody can be told', () => {
    for (const path of [
      'approvals.mode',
      'mcp.servers.linear.enabled',
      'telemetry.dsn',
      'surfaces.web.enabled',
    ]) {
      expect(settingReach(path).because.length, path).toBeGreaterThan(20)
    }
    // Nothing to explain where nothing is refused.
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
    // And the away view's keys are under `surfaces` too, which is the one
    // place a subtree could have been read as covering them. It does not: the
    // dot is required, so `surfaces.window.*` and `surfaces.web.*` are two
    // subtrees and only one of them is refused.
    expect(settingReach('surfaces.web.enabled').reach).toBe('never')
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
    expect(settingReach('approvals.mode').reach).toBe('never')
    // And it buys nothing else under a project: moving where the work happens
    // is still refused, and a key that merely starts with the same letters is
    // not this one — the pattern is the whole path, so `projects` goes on being
    // the subtree where a key added tomorrow is refused until somebody looks.
    expect(settingReach('projects.checkout.root').reach).toBe('never')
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
      // `asked`: what Tade takes off the disk and when it warns — the
      // person's own words name it, like `documents` and `journal`.
      'disk',
      'documents',
      'drivers',
      'extensions',
      'journal',
      'machine',
      'mcp',
      'notes',
      'orchestrator',
      'prices',
      'projects',
      'queue',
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
    expect(byTier.never?.sort()).toEqual([
      'approvals.mode',
      'boxes.allow',
      // What a person's agents may spend a day, and everybody's a month: money.
      'boxes.budgets.month_usd',
      'boxes.budgets.person_day_usd',
      // Whether a box may go to a node billed by use, and how much: money.
      'boxes.burst.allowed',
      'boxes.burst.month_usd',
      // Where what a box serves is published: where Tade sends something.
      'boxes.previews',
      'extensions.sentry.brief',
      'extensions.sentry.brief_query',
      'extensions.sentry.enabled',
      'extensions.sentry.org',
      'extensions.sentry.projects',
      'extensions.sentry.token_env',
      'extensions.sentry.url',
      // What this machine is called, and so whose its lines, notes and
      // backups are said to be: never.
      'machine.name',
      // Whether what the person said is read to learn how they talk: only theirs.
      'orchestrator.learn_you',
      // A command run as you before an agent starts, and how long it may
      // run: `projects` is `never` because of `root`, and neither of these is
      // in `ALLOWED_UNDER`, because what a worktree runs is not a sentence a
      // page the orchestrator read gets to write (`prepare.ts`).
      'projects.app.prepare.command',
      'projects.app.prepare.deadline_minutes',
      'projects.app.root',
      // The away view's five, and **every one of them `never`**: each either
      // widens who can reach the control room (`enabled`, `bind`), decides
      // what the pairing code says (`port`), names a host whose `https`
      // origin is trusted (`trusted_hosts`), or decides whether a paired
      // device may change anything at all (`acting`). A page the orchestrator
      // read does not get to let anybody in, and it does not get to let a
      // phone park work either. They arrived in Settings with the slices that
      // read them, which is the rule about a setting with no reader; the tier
      // was already decided by subtree, which the test above asserts
      // directly, because a tier is a property of the path and not of whether
      // a page lists it.
      // Intake's own switch, and six of each source's eight: whose words make
      // work, where, whether a person approves it, and what is said back. The
      // other two — which of the owner's templates, and which of its documents
      // — are `asked`, and held below.
      'surfaces.intake.enabled',
      // The GitHub source's six, by one dotted prefix rather than by anybody
      // having listed them: a key added with the connector is
      // `never` on the day it is added, which is the whole point of the
      // subtree. `from` is the loudest of them — it is the list of logins
      // whose labelling starts work here, and the text the orchestrator reads
      // all day does not get to put itself on it. The newest of them, `names`,
      // arrived `never` without anybody touching this list's rule: whether a
      // status posted to somebody else's tracker may name this machine and
      // this work is disclosure.
      'surfaces.intake.sources.github.accept',
      'surfaces.intake.sources.github.from',
      'surfaces.intake.sources.github.mode',
      'surfaces.intake.sources.github.names',
      'surfaces.intake.sources.github.projects',
      'surfaces.intake.sources.github.reply',
      // And Linear's eight, which arrived the same way: nobody added a line to
      // `reach.ts` for them, and `settingReach` had them at `never` before the
      // connector was written. `from` here is a list of Linear **user ids**,
      // and the one thing worth saying about that is that an id is the only
      // spelling a stranger cannot take over — so the key the orchestrator
      // must never reach is also the key whose value a person has to go and
      // look up. Both of those make it `never` rather than `asked`.
      'surfaces.intake.sources.linear.accept',
      'surfaces.intake.sources.linear.from',
      'surfaces.intake.sources.linear.mode',
      'surfaces.intake.sources.linear.names',
      'surfaces.intake.sources.linear.projects',
      'surfaces.intake.sources.linear.reply',
      'surfaces.web.acting',
      'surfaces.web.bind',
      'surfaces.web.enabled',
      // The home network over https, on by default: who can reach the
      // control room, so `never` by the subtree like `bind`.
      'surfaces.web.network',
      // `install` and `offline` were here, by the subtree alone, and are not:
      // neither grants a device anything — one puts the static page on a phone
      // already paired and the other lets that phone keep counts it was already
      // shown — so they are `asked`, carved out by name (`ALLOWED_UNDER`).
      // The fourth away-view key, and `never` by the same subtree rather than
      // by a line of its own — which is the property this list is here to
      // show: a key added under `surfaces.web` is refused on the day it is
      // written, by somebody who never read `reach.ts`.
      'surfaces.web.orchestrator',
      // How long a passkey lets a phone act from the public name: lengthen it,
      // or set it to nought, and a copied session acts. Never a model's.
      'surfaces.web.passkey_hours',
      'surfaces.web.port',
      // The name the internet reaches this machine by: who can reach the
      // control room, as widely as it goes, and never a model's to set.
      'surfaces.web.public',
      'surfaces.web.push',
      'surfaces.web.push_details',
      'surfaces.web.push_key',
      'surfaces.web.trusted_hosts',
      'telemetry.dsn',
    ])
    // The rest — and it is most of them — needs the person's own words.
    expect(byTier.asked?.length).toBeGreaterThan(30)
  })
})

describe('what the person’s own words reach under intake and the away view', () => {
  const rows = settingsOf(ConfigSchema.parse({})).flatMap((group) => group.settings)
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

  it('reaches nothing else of a source, and nothing new under one', () => {
    for (const leaf of ['accept', 'projects', 'from', 'mode', 'reply', 'names']) {
      const path = `surfaces.intake.sources.github.${leaf}`
      expect(settingReach(path).reach, path).toBe('never')
    }
    expect(settingReach('surfaces.intake.enabled').reach).toBe('never')
    // The carve-out is the leaf and not its start: a key that only begins the
    // same way is a key nobody has looked at, and the subtree refuses it.
    expect(settingReach('surfaces.intake.sources.github.templates').reach).toBe('never')
    expect(settingReach('surfaces.intake.sources.github.template.name').reach).toBe('never')
  })

  it('reaches installing the page and keeping its counts, and none of the doors', () => {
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
      'push_key',
    ]) {
      const path = `surfaces.web.${leaf}`
      expect(settingReach(path).reach, path).toBe('never')
    }
    expect(settingReach('surfaces.web.installed').reach).toBe('never')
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
      'surfaces.web.enabled': 'never',
      'surfaces.web.bind': 'never',
      'surfaces.web.network': 'never',
      'surfaces.web.port': 'never',
      'surfaces.web.trusted_hosts': 'never',
      'surfaces.web.public': 'never',
      'surfaces.web.passkey_hours': 'never',
      'surfaces.web.push_key': 'never',
      'surfaces.web.acting': 'never',
      'surfaces.web.orchestrator': 'never',
      'surfaces.web.install': 'asked',
      'surfaces.web.offline': 'asked',
      'surfaces.web.push': 'never',
      'surfaces.web.push_details': 'never',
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
    expect(named('set codex thinking to high')).toEqual([
      'workers.routes.default.harnesses.codex.thinking',
    ])
    expect(named('start new ones in claude code on sonnet: the claude code model')).toEqual([
      'workers.routes.default.harnesses.claude-code.model',
    ])
    expect(named('make the default thinking high')).toEqual(['workers.routes.default.thinking'])
    // Another route takes its own name, and the default's words never reach it.
    const two = { workers: { routes: { default: {}, fast: { harness: 'pi' } } } }
    expect(named('put the fast route on a cheaper model', two)).toEqual([
      'workers.routes.fast.model',
    ])
    expect(named('make opus the default model', two)).toEqual(['workers.routes.default.model'])
    expect(named('let the fast route think at high thinking', two)).toEqual([
      'workers.routes.fast.thinking',
    ])
    expect(named('set the fast codex thinking to high', two)).toContain(
      'workers.routes.fast.harnesses.codex.thinking',
    )
    expect(named('set codex thinking to high', two)).not.toContain(
      'workers.routes.fast.harnesses.codex.thinking',
    )
    // The path itself still names a row, as it names everything else.
    expect(named('set workers.routes.fast.harness to codex', two)).toEqual([
      'workers.routes.fast.harness',
    ])
  })

  it('names which route new agents and a project run on, and a price, only by what says which', () => {
    const over = {
      workers: { routes: { default: {}, fast: { harness: 'codex' } } },
      prices: { 'my-model': { input: 1, output: 2 } },
      projects: { app: { root: '/src/app' } },
    }
    const rows = settingsOf(ConfigSchema.parse(over)).flatMap((group) => group.settings)
    const named = (line: string) =>
      rows.filter((one) => namedBy(one, [line]) !== null).map((one) => one.path)
    for (const path of ['workers.default', 'workers.roles.act', 'projects.app.worker'])
      expect(settingReach(path).reach, path).toBe('asked')
    expect(settingReach('prices.my-model.input').reach).toBe('asked')
    // A route's own name, `default` and `route` each name more than one row.
    expect(named('how is the fast route doing?')).toEqual([])
    expect(named('make fast the default route')).toEqual(['workers.default'])
    expect(named('put the app project route on fast')).toEqual(['projects.app.worker'])
    expect(named('run the coding route on fast')).toEqual(['workers.roles.act'])
    // A price by the model, the figure and the word together.
    expect(named('switch my-model to a new model')).toEqual([])
    const prices = (line: string) => named(line).filter((one) => one.startsWith('prices.'))
    expect(prices('set the my-model input price to 3')).toEqual(['prices.my-model.input'])
    expect(prices('what is the input price of everything')).toEqual([])
  })

  it('adds a route by the row it would have, and never by its provider', () => {
    const config = ConfigSchema.parse({})
    const row = rowToAdd(config, 'workers.routes.durable.harness')
    expect(row?.title).toBe('durable route harness')
    expect(row?.means).toContain('there is no durable route yet, and this adds it')
    expect(rowToAdd(config, 'workers.routes.durable.provider')).toBeNull()
    expect(rowToAdd(config, 'workers.routes.default.harness')).toBeNull()
    expect(settingReach('workers.routes.durable.provider').reach).toBe('never')
    expect(namedBy(row!, ['use pi durable for everything'])).toBeNull()
    expect(namedBy(row!, ['add a durable route with the durable harness'])).not.toBeNull()
  })

  it('names an account row by its harness with the word, never by `accounts` or the harness alone', () => {
    // Every account row has `accounts` in its path and a harness's name in
    // every row about that harness, so either alone named which sign-in every
    // project runs as: "how are my accounts" was a switch.
    const config = ConfigSchema.parse({
      accounts: { work: { harness: 'claude-code' }, company: { harness: 'codex' } },
      projects: { app: { root: '/src/app' } },
    })
    const rows = settingsOf(config)
      .flatMap((group) => group.settings)
      .filter((one) => one.path.includes('accounts.'))
    expect(rows.map((one) => one.path).sort()).toEqual([
      'projects.app.accounts.claude-code',
      'projects.app.accounts.codex',
      'workers.accounts.claude-code',
      'workers.accounts.codex',
    ])
    const named = (line: string) =>
      rows
        .filter((one) => namedBy(one, [line]) !== null)
        .map((one) => one.path)
        .sort()
    expect(named('how are my accounts doing?')).toEqual([])
    expect(named('start the next one in claude code')).toEqual([])
    expect(named('how is the app project getting on?')).toEqual([])
    expect(named('use my work account for claude code')).toEqual([
      'projects.app.accounts.claude-code',
      'workers.accounts.claude-code',
    ])
    expect(named('switch codex to the company account')).toEqual([
      'projects.app.accounts.codex',
      'workers.accounts.codex',
    ])
    // What a refusal asks them to say back names it.
    const machine = rows.find((one) => one.path === 'workers.accounts.claude-code')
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

  it('leaves what the own sign-in is called to the person’s words, apart from the accounts no words reach', () => {
    // A label beside `workers.accounts`, not under `accounts`: naming one signs
    // nothing in, adds or removes nothing and hands nobody a credential.
    expect(settingReach('workers.default_names.claude-code').reach).toBe('asked')
    expect(settingReach('accounts.sentry').reach).toBe('never')
    const config = ConfigSchema.parse({
      accounts: { personal: { harness: 'claude-code' } },
      workers: { default_names: { codex: 'work' } },
    })
    const rows = settingsOf(config)
      .flatMap((group) => group.settings)
      .filter((one) => one.path.startsWith('workers.default_names.'))
    // Where there is another sign-in to tell it from, or a name already given.
    expect(rows.map((one) => one.path).sort()).toEqual([
      'workers.default_names.claude-code',
      'workers.default_names.codex',
    ])
    const named = (line: string) =>
      rows
        .filter((one) => namedBy(one, [line]) !== null)
        .map((one) => one.path)
        .sort()
    // The harness and the act together, never either alone.
    expect(named('name the claude code sign-in sentry')).toEqual([
      'workers.default_names.claude-code',
    ])
    expect(named('rename my codex login to company')).toEqual(['workers.default_names.codex'])
    expect(named('what is my name?')).toEqual([])
    expect(named('start the next one in claude code')).toEqual([])
    expect(named('how are my accounts doing?')).toEqual([])
    const claude = rows.find((one) => one.path === 'workers.default_names.claude-code')
    expect(claude && namedBy(claude, [spokenAs(claude)])).not.toBeNull()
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
    expect(named('switch your harness to claude-code')).toEqual(['orchestrator.harness'])
    expect(named('set the orchestrator’s harness to pi')).toEqual(['orchestrator.harness'])
    expect(named('set orchestrator.harness to codex')).toEqual(['orchestrator.harness'])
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
    const harness = own().find((one) => one.path === 'orchestrator.harness')
    if (!harness) throw new Error('no orchestrator harness row')
    expect(spokenAs(harness)).toBe('your harness')
    // Its search words still find it on the panel; they only stopped naming it.
    const group = settingsOf(ConfigSchema.parse({})).find((one) => one.id === 'orchestrator')
    if (!group) throw new Error('no orchestrator group')
    expect(settingFound(group, harness, ['claude', 'code'])).toBe(true)
  })

  it('moves the orchestrator to another of its accounts only on words naming its own account', () => {
    // The person's word of 2026-10-18: it changes its own account when asked.
    expect(settingReach('orchestrator.account').reach).toBe('asked')
    const rows = (over: Record<string, unknown>) =>
      settingsOf(ConfigSchema.parse(over)).flatMap((group) => group.settings)
    const row = rows({
      orchestrator: { harness: 'claude-code' },
      accounts: { work: { harness: 'claude-code' }, company: { harness: 'codex' } },
    }).find((one) => one.path === 'orchestrator.account')
    if (!row) throw new Error('no orchestrator account row')
    // Only its own harness's accounts, beside its own sign-in.
    expect(row.type).toMatchObject({ kind: 'choice', options: ['', 'work'] })
    const names = (line: string) => namedBy(row, [line]) !== null
    // An agent's account, or the machine's: never this one.
    expect(names('move refunds to the work account')).toBe(false)
    expect(names('use my work account for claude code')).toBe(false)
    expect(names('orchestrator, put refunds on the work account')).toBe(false)
    expect(names('switch your account to work, the plan is out')).toBe(true)
    expect(names('put the orchestrator’s account on work')).toBe(true)
    expect(spokenAs(row)).toBe('your account')
    // With no other sign-in of its harness there is nothing to choose.
    const none = rows({
      orchestrator: { harness: 'pi' },
      accounts: { work: { harness: 'claude-code' } },
    })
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
