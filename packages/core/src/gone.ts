// A setting Tade used to have, and what is true without it.
//
// The two halves are here together on purpose. A key that is gone and the
// sentence saying what is now true instead are one change, and filed apart
// the sentence is what somebody tidying up deletes: it reads like a stray
// remark once nothing near it explains why anybody wrote it down.
//
// Pure: the object a YAML parser made in, the keys Tade no longer reads taken
// out of it, and a line about each. No filesystem, no clock — the file itself
// is never touched, because the file is the person's to edit.

import { conversationsKeptSaid } from './conversations-kept.ts'

/**
 * The short of it, for the one line a whole list of servers gets: `and
 * nothing here holds it`. A clause of the sentence below, and never a second
 * wording of it.
 */
export const SERVER_HELD_BY_NOTHING = 'nothing here holds it'

/**
 * What turning an MCP server on means, said wherever somebody is deciding to.
 *
 * `mcp.servers.<name>.sandbox` used to be a key, and a server that asked for
 * one and could not have it was listed broken rather than started loose —
 * which read like a promise that a server could be held. It could not: Tade
 * half-owned it, every default was `none`, and the program it was meant to
 * contain is one somebody deliberately handed the machine to. So the key is
 * gone and what is actually true is said instead — here, once, so the
 * Extensions page and `tade mcp enable` cannot drift apart about it.
 *
 * What is left is real and is all there is: a scratch directory of its own
 * (`<home>/mcp/<name>/`), an environment scrubbed to `PATH`, `HOME`, `TMPDIR`
 * and what the declaration names, and its own process group. None of that
 * stops the program reading or writing anything you can.
 */
export const SERVER_RUNS_AS_YOU =
  'A server is somebody else’s program and runs as you: a scratch directory of its own and an ' +
  `environment scrubbed to what it declared are all it gets, and ${SERVER_HELD_BY_NOTHING} — ` +
  'so turn on only what you would run yourself.'

/**
 * What a project checks, now that Tade has no list of its own.
 *
 * `checks.from_ci` chose what a reading of somebody's CI was good for — shown,
 * run, or ignored — because a reading was a guess and `.tade/checks.yaml` was
 * the definition. The reading is now the definition: it takes only what the
 * workflow file *states* is a gate, names everything it did not take, and
 * there is no manifest to adopt into, so there is nothing left for the key to
 * choose between.
 */
export const CHECKS_ARE_READ =
  'what a project checks is read from its CI workflows and its commit hook, so there is nothing to ' +
  'adopt and nothing to choose: use projects.<name>.test_command where neither can be read'

/**
 * Who agents run as, now that it is not a setting.
 *
 * `agents.user` and `projects.<name>.user` ran a machine's agents, or one
 * project's, as a Unix user of their own through a `sudo` rule. Tade's
 * machines are each one person's, so agents run as whoever runs Tade, on a
 * server as on a laptop, and there is nothing left for the keys to choose.
 */
export const AGENTS_RUN_AS_YOU =
  'agents run as whoever runs Tade, on every machine: there is no user of their own to run them as'

/**
 * What a phone may change of a setting or a workflow, now that the away view
 * has no door of its own for either.
 *
 * `surfaces.web.settings` and `surfaces.web.drafts` turned on a route that
 * changed a setting and one that saved a field of a draft workflow, for pages
 * the away view no longer has. A phone reads and changes both on the Desk, as
 * acts (`set`, `template`), so there is no door left for either key to open.
 */
export const AWAY_HAS_THE_WINDOW =
  'the away view has no settings or drafts page of its own: a phone changes a setting or a draft on the Desk, where acting is on'

/**
 * What became of the local intake door, `tade intake add`'s spool: intake is a
 * Tade Server's (design §16), and a request reaches one as a labelled issue or
 * a `/tade` command on GitHub, or a labelled issue in Linear.
 */
export const INTAKE_DOOR_IS_GONE =
  'the local intake door is gone: intake is a Tade Server’s, and a request reaches it as a labelled GitHub issue, a /tade command or a labelled Linear issue'

/**
 * What became of Slack as an intake source, the `@tade` channel watch: Slack
 * is where people talk to a Tade Server (its Slack integration), not a source
 * a watch polls.
 */
export const SLACK_IS_NOT_INTAKE =
  'Slack is not an intake source any more: a Tade Server’s Slack integration is where people ask it for work'

/**
 * What became of linking one Tade to another over SSH (`tade remote`, the hub,
 * one conversation on every machine): a local Tade links to a Tade Server,
 * which holds the work and the conversation every device reaches.
 */
export const MACHINE_LINKS_GONE =
  'machine links are gone: link to a Tade Server with `tade server link`'

/**
 * What became of `ff` and `merge` as answers to `projects.<name>.sync`: both
 * moved a checkout to origin's branch *or another machine's*, and `merge`
 * also brought two machines' branches together. With machine links gone,
 * origin is the one source left, so both mean what `origin` means.
 */
export const SYNC_IS_ORIGIN =
  'a checkout is kept in step with origin only now that machine links are gone, so this reads as origin'

/**
 * What became of Seer in the Sentry extension — `sentry_root_cause`, the
 * `sentry.seer` watch and `extensions.sentry.seer`, which asked Seer for an
 * issue's root cause and told you what it found: Seer is asked in Sentry
 * itself, where it already is, so Tade neither asks it nor reads it back.
 */
export const SEER_IS_SENTRYS =
  'Seer is asked in Sentry itself now: Tade neither asks it for a root cause nor tells you what it found'

/**
 * What became of every agent harness but one: Claude Code, Codex, Grok, OpenCode, ACP agents and
 * pi in a lane were harnesses an agent could run in, and Tade's own agent on Pi Durable is the one
 * left — for projects, chats and the orchestrator alike. A config naming one of the others is read
 * as `durable`, so the agents it meant still start; on Claude, Pi Durable runs on the same Claude
 * Code sign-ins, so an account or a choice of account filed under `claude-code` is Pi Durable's.
 */
export const ONE_HARNESS =
  'Tade runs every agent on its own — Claude through your Claude Code sign-in, ChatGPT through pi’s — so there is nothing to choose here, and this is read as the one there is'

/** The harnesses there were, beside the one there is. */
const GONE_HARNESSES = ['pi', 'claude-code', 'codex', 'acp', 'grok', 'opencode'] as const

/** A harness named in persisted state reads as the one there is now; an unknown name stays unknown. */
export function harnessNow(harness: string): string {
  return GONE_HARNESSES.some((one) => one === harness) ? 'durable' : harness
}

/**
 * What became of tmux as a place for lanes: an agent is not in a lane any more, only viewed
 * through one, and it works on when Tade closes in its agent host. A lane is Tade's own terminal.
 */
export const LANES_ARE_TADES =
  'agents keep working when Tade closes in their agent host, so a lane is Tade’s own terminal and tmux is not needed'

/**
 * What became of adopting sessions started outside Tade (`workspace.adopt`), which read Claude
 * Code's, Codex's and Grok's transcripts to show agents somebody ran in a terminal: every agent is
 * Tade's own now, and Tade reads no other program's transcripts.
 */
export const NOTHING_TO_ADOPT =
  'every agent is Tade’s own, so there are no sessions started elsewhere to adopt'

/**
 * What became of `checks.keep`, machine-wide and a project's: how many finished
 * runs a worktree keeps a record of. Nobody had a reason to tune it, so it is
 * the constant it always defaulted to (`DEFAULT_KEEP`, `@tade/checks-core`).
 */
export const RUNS_KEPT_IS_FIXED =
  'a worktree keeps the last 200 check runs, which is no longer a setting'

/**
 * What became of `telemetry.environment`, which Tade's issues were filed under
 * in Sentry: it is what this machine is called, `machine.name`, which is
 * already a setting and already safe to send.
 */
export const ENVIRONMENT_IS_MACHINE_NAME =
  'Sentry files this machine’s issues under machine.name, its name everywhere else'

/**
 * What became of `telemetry.driver`: `none` was the same as no DSN, and the
 * DSN row already says empty sends nothing. A file that said `none` is read as
 * every switch under telemetry off, so somebody who said send nothing still
 * sends nothing with `$TADE_TELEMETRY_DSN` set.
 */
export const NO_REPORTER_TO_CHOOSE =
  'there is one reporter, and an empty telemetry.dsn sends nothing'

/**
 * What became of `disk.warn_below_percent`: the warning is one row, the
 * gigabytes, and the share is a constant under it for a disk small enough that
 * the gigabytes never say it (`LOW_SHARE`, the window's `wire/disk.ts`).
 */
export const LOW_DISK_IS_ONE_ROW =
  'the disk warning is disk.warn_below_gb, or 5% of the disk where that is more'

/**
 * What became of the five keys about a removed task's conversation
 * (`disk.transcripts`, `disk.transcripts_days`, `conversations.archive`,
 * `conversations.keep_days`, `conversations.keep_gb`): one row,
 * `conversations.keep` (`conversations-kept.ts`).
 */
export const CONVERSATIONS_KEPT =
  'how long a removed task’s conversation is kept is one setting now, conversations.keep'

/**
 * What became of `surfaces.voice`: Tade neither listens nor speaks. Nothing
 * recorded anybody using it, and a phone or a Mac already turns speech into
 * words in whatever box has the cursor — the line included. Its quiet hours
 * and hourly budget were the phone's all along, and are read as
 * `surfaces.web.attention` (`foldGone`).
 */
export const VOICE_IS_GONE =
  'Tade no longer listens or speaks: your phone’s or your computer’s own dictation types into the line'

/** What became of who answers a thread by itself (`threads.answers`, a channel's own). */
export const MENTIONS_ANSWER =
  'who answers a thread is no setting now: every message asks its channel’s orchestrator, and an agent’s @name asks that agent instead'

/**
 * What became of lessons (`orchestrator.reflect`, `tade skills`,
 * `tade_propose_skill`), which Tade proposed for itself and nobody ever
 * approved one of: what is worth keeping goes in a note.
 */
export const LESSONS_ARE_NOTES =
  'lessons are gone: what is worth keeping goes in a note, and nothing looks back at a finished task to write one'

/**
 * What became of stored workflows (templates): an intake grant's `template`
 * and `document` named one to stamp out and which of its inputs took the
 * request's body. Templates went on 28 Dec 2026 — none was ever used — so an
 * accepted request is one ordinary task, as a grant that named none always was.
 */
export const TEMPLATES_ARE_GONE = 'templates are gone: an accepted request makes one ordinary task'

/**
 * Watches Tade used to offer and does not any more, and what to say about
 * each: a schedule written for one — by hand, or as a standing watch — is
 * skipped rather than failing every look for ever, and said once.
 *
 * The schedule is never touched, for the reason the file above never is: it is
 * the person's to pause or remove, and a removal is a fact that outlives it.
 */
const GONE_WATCHES: readonly (readonly [watch: string, said: string])[] = [
  ['sentry.seer', SEER_IS_SENTRYS],
]

/** Why a watch is one Tade no longer has, or null for one it may still have. */
export function goneWatch(watch: string): string | null {
  return GONE_WATCHES.find(([id]) => id === watch)?.[1] ?? null
}

/**
 * Keys Tade used to read and does not any more, and what to say about each.
 *
 * A setting somebody wrote down is a sentence they meant. Refusing the whole
 * file over one is the worst of the three answers — it takes away everything
 * else they wrote at the same time — and accepting it silently is the other
 * wrong one, because a key Tade reads and ignores reads like a promise. So it
 * is dropped before the schema sees it and said in a line, which is what
 * makes it something a person can go and delete.
 *
 * Matched on the *shape* of the path, `*` standing for one segment, because
 * these live under names people chose. Tested by the two that exist today;
 * the list is what a third would join.
 */
const GONE: readonly (readonly [pattern: string, said: string])[] = [
  [
    'workers.routes.*.sandbox',
    'sandboxes are gone from Tade: agents run as you, and what needs containing is a harness’s or an agent’s to do',
  ],
  ['mcp.servers.*.sandbox', `sandboxes are gone from Tade. ${SERVER_RUNS_AS_YOU}`],
  ['checks.from_ci', CHECKS_ARE_READ],
  ['agents.user', AGENTS_RUN_AS_YOU],
  ['projects.*.user', AGENTS_RUN_AS_YOU],
  ['projects.*.checks.from_ci', CHECKS_ARE_READ],
  ['surfaces.web.settings', AWAY_HAS_THE_WINDOW],
  ['surfaces.web.drafts', AWAY_HAS_THE_WINDOW],
  ['surfaces.intake.sources.cli', INTAKE_DOOR_IS_GONE],
  ['surfaces.intake.sources.slack', SLACK_IS_NOT_INTAKE],
  ['machine.orchestrator', MACHINE_LINKS_GONE],
  ['machine.hub_may', MACHINE_LINKS_GONE],
  ['machine.pinned', MACHINE_LINKS_GONE],
  ['projects.*.watches', MACHINE_LINKS_GONE],
  ['projects.*.batches', MACHINE_LINKS_GONE],
  ['machine.hub', MACHINE_LINKS_GONE],
  ['remotes', MACHINE_LINKS_GONE],
  ['extensions.sentry.seer', SEER_IS_SENTRYS],
  ['workspace.adopt', NOTHING_TO_ADOPT],
  ['checks.keep', RUNS_KEPT_IS_FIXED],
  ['projects.*.checks.keep', RUNS_KEPT_IS_FIXED],
  ['telemetry.environment', ENVIRONMENT_IS_MACHINE_NAME],
  ['disk.warn_below_percent', LOW_DISK_IS_ONE_ROW],
  ['disk.transcripts', CONVERSATIONS_KEPT],
  ['disk.transcripts_days', CONVERSATIONS_KEPT],
  ['orchestrator.reflect', LESSONS_ARE_NOTES],
  ['surfaces.intake.sources.*.template', TEMPLATES_ARE_GONE],
  ['surfaces.intake.sources.*.document', TEMPLATES_ARE_GONE],
  ['surfaces.voice', VOICE_IS_GONE],
  ['threads.answers', MENTIONS_ANSWER],
  ['channels.*.answers', MENTIONS_ANSWER],
]

/**
 * Answers Tade used to take for a key it still reads, what each is read as
 * now, and what to say. A value is not a key, so it is not dropped — that
 * would quietly turn the person's choice into the default — but read as the
 * answer that is true of it now, and said, for the same reasons as above.
 */
const GONE_ANSWERS: readonly (readonly [
  pattern: string,
  answers: readonly string[],
  readAs: string,
  said: string,
])[] = [
  ['projects.*.sync', ['ff', 'merge'], 'origin', SYNC_IS_ORIGIN],
  ['orchestrator.harness', GONE_HARNESSES, 'durable', ONE_HARNESS],
  ['workers.routes.*.harness', GONE_HARNESSES, 'durable', ONE_HARNESS],
  ['accounts.*.harness', GONE_HARNESSES, 'durable', ONE_HARNESS],
  ['workspace.driver', ['tmux'], 'pty', LANES_ARE_TADES],
  ['workspace.fallback', ['tmux'], 'pty', LANES_ARE_TADES],
]

/**
 * Keys named after something gone, under maps keyed by it, and the key each is read as now —
 * `workers.accounts.claude-code` is `workers.accounts.durable`. Moved, never dropped, so the
 * account somebody chose stays chosen; where both are there, the one under the new name stands.
 * A harness's routes (`workers.routes.*.harnesses`) are per harness, and one for a harness that
 * is gone names models it never offered, so those are dropped and said.
 */
const GONE_NAMES: readonly (readonly [
  pattern: string,
  were: readonly string[],
  readAs: string,
  said: string,
])[] = [
  ['workers.accounts', ['claude-code'], 'durable', ONE_HARNESS],
  ['workers.default_names', ['claude-code'], 'durable', ONE_HARNESS],
  ['projects.*.accounts', ['claude-code'], 'durable', ONE_HARNESS],
]

/** Per-harness entries for a harness that is gone, dropped: what they say means nothing to Pi Durable. */
const GONE_PER_HARNESS = [
  'workers.routes.*.harnesses',
  'workers.accounts',
  'workers.default_names',
  'projects.*.accounts',
]

/**
 * Whether the first `path.length` segments of `pattern` accept `path`, `*`
 * standing for any one segment. A whole match is the same question asked with
 * a path as long as the pattern.
 */
function shaped(path: readonly string[], pattern: readonly string[]): boolean {
  return (
    path.length <= pattern.length &&
    path.every((part, at) => pattern[at] === '*' || pattern[at] === part)
  )
}

/**
 * Take the settings Tade no longer has out of what was parsed, read the
 * answers it no longer takes as what they mean now, and say which.
 *
 * Walks only the paths a rule could still reach, so nothing else in somebody's
 * whole setup is looked at, let alone changed.
 */
export function dropGone(raw: unknown): string[] {
  const rules = GONE.map(([pattern, said]) => ({ at: pattern.split('.'), said }))
  const answers = GONE_ANSWERS.map(([pattern, were, readAs, said]) => ({
    at: pattern.split('.'),
    were,
    readAs,
    said,
  }))
  const warnings: string[] = []
  renameGone(raw, warnings)
  foldGone(raw, warnings)
  const walk = (node: unknown, at: readonly string[]): void => {
    if (typeof node !== 'object' || node === null || Array.isArray(node)) return
    const fields = node as Record<string, unknown>
    for (const key of Object.keys(node)) {
      const here = [...at, key]
      const reached = rules.filter((rule) => shaped(here, rule.at))
      const whole = reached.find((rule) => rule.at.length === here.length)
      const value = fields[key]
      const answer = answers.find(
        (rule) =>
          rule.at.length === here.length &&
          shaped(here, rule.at) &&
          typeof value === 'string' &&
          rule.were.includes(value),
      )
      if (whole) {
        delete fields[key]
        warnings.push(`${here.join('.')} is ignored: ${whole.said}`)
      } else if (answer) {
        fields[key] = answer.readAs
        warnings.push(
          `${here.join('.')}: ${String(value)} is read as ${answer.readAs}: ${answer.said}`,
        )
      } else if (reached.length > 0 || answers.some((rule) => shaped(here, rule.at))) {
        walk(value, here)
      }
    }
  }
  walk(raw, [])
  return warnings
}

/** Every object `pattern` reaches in `raw`, `*` standing for any one key, with its dotted path. */
function reached(
  raw: unknown,
  pattern: readonly string[],
): { at: string; node: Record<string, unknown> }[] {
  let level: { at: string[]; node: unknown }[] = [{ at: [], node: raw }]
  for (const part of pattern) {
    const next: { at: string[]; node: unknown }[] = []
    for (const one of level) {
      if (typeof one.node !== 'object' || one.node === null || Array.isArray(one.node)) continue
      const fields = one.node as Record<string, unknown>
      for (const key of part === '*' ? Object.keys(fields) : [part]) {
        if (key in fields) next.push({ at: [...one.at, key], node: fields[key] })
      }
    }
    level = next
  }
  return level
    .filter((one) => typeof one.node === 'object' && one.node !== null && !Array.isArray(one.node))
    .map((one) => ({ at: one.at.join('.'), node: one.node as Record<string, unknown> }))
}

/**
 * Keys named after something gone read as what they are named now (`GONE_NAMES`), and per-harness
 * entries for a harness that is gone dropped (`GONE_PER_HARNESS`), each said.
 */
function renameGone(raw: unknown, warnings: string[]): void {
  for (const [pattern, were, readAs, said] of GONE_NAMES) {
    for (const { at, node } of reached(raw, pattern.split('.'))) {
      for (const was of were) {
        if (!(was in node)) continue
        const value = node[was]
        delete node[was]
        if (readAs in node) {
          warnings.push(`${at}.${was} is ignored: ${at}.${readAs} is there too. ${said}`)
        } else {
          node[readAs] = value
          warnings.push(`${at}.${was} is read as ${at}.${readAs}: ${said}`)
        }
      }
    }
  }
  for (const pattern of GONE_PER_HARNESS) {
    for (const { at, node } of reached(raw, pattern.split('.'))) {
      for (const was of GONE_HARNESSES) {
        if (!(was in node)) continue
        delete node[was]
        warnings.push(`${at}.${was} is ignored: ${ONE_HARNESS}`)
      }
    }
  }
}

/**
 * Quiet hours and the hourly budget, out of `surfaces.voice` into
 * `surfaces.web.attention`: the person's choice kept, and where both are
 * written the new one stands. What is left of `surfaces.voice` is dropped by
 * `GONE`, and said there.
 */
function foldVoiceAttention(raw: unknown, warnings: string[]): void {
  const voice = objectAt(raw, 'surfaces.voice')
  const old = voice?.attention
  if (!voice || typeof old !== 'object' || old === null || Array.isArray(old)) return
  delete voice.attention
  const surfaces = objectAt(raw, 'surfaces') as Record<string, unknown>
  // Nothing else in it, nothing else to say about it.
  if (Object.keys(voice).length === 0) delete surfaces.voice
  const web = (objectAt(raw, 'surfaces.web') ?? {}) as Record<string, unknown>
  if ('attention' in web) {
    warnings.push(
      'surfaces.voice.attention is ignored: surfaces.web.attention is there too, and quiet hours and the budget are the phone’s now',
    )
    return
  }
  surfaces.web = { ...web, attention: old }
  warnings.push(
    'surfaces.voice.attention is read as surfaces.web.attention: quiet hours and the budget are the phone’s now',
  )
}

/** The object at `at` in `raw`, or null where there is none. */
function objectAt(raw: unknown, at: string): Record<string, unknown> | null {
  const node = reached(raw, at.split('.'))[0]?.node
  return node ?? null
}

/**
 * Keys whose answer is now another key's, read into it and said: what the old
 * keys meant is kept, and the new key, where it is written too, stands.
 *
 * - `telemetry.driver`: gone, and `none` read as every switch under telemetry
 *   off, so it goes on sending nothing whatever the environment holds.
 * - `conversations.archive`, `keep_days`, `keep_gb`: read as
 *   `conversations.keep` — `delete` where nothing was archived, else the days
 *   and gigabytes, `keep` where both were nought.
 * - `surfaces.voice.attention`: read as `surfaces.web.attention`, the phone's.
 */
function foldGone(raw: unknown, warnings: string[]): void {
  foldVoiceAttention(raw, warnings)
  const telemetry = objectAt(raw, 'telemetry')
  if (telemetry && 'driver' in telemetry) {
    const driver = telemetry.driver
    delete telemetry.driver
    if (driver === 'none') {
      Object.assign(telemetry, { errors: false, logs: false, metrics: false, agents: false })
      telemetry.traces = 0
      warnings.push(
        `telemetry.driver: none is read as every switch under telemetry off: ${NO_REPORTER_TO_CHOOSE}`,
      )
    } else {
      warnings.push(`telemetry.driver is ignored: ${NO_REPORTER_TO_CHOOSE}`)
    }
  }
  const conversations = objectAt(raw, 'conversations')
  const old = ['archive', 'keep_days', 'keep_gb'].filter(
    (key) => conversations && key in conversations,
  )
  if (!conversations || old.length === 0) return
  const { archive, keep_days: days, keep_gb: gb } = conversations
  for (const key of old) delete conversations[key]
  const named = old.map((key) => `conversations.${key}`).join(', ')
  if ('keep' in conversations) {
    warnings.push(
      `${named} ${old.length > 1 ? 'are' : 'is'} ignored: conversations.keep is there too. ${CONVERSATIONS_KEPT}`,
    )
    return
  }
  const kept =
    archive === false
      ? 'delete'
      : conversationsKeptSaid({
          how: 'archive',
          days: typeof days === 'number' && days >= 0 ? Math.round(days) : 14,
          gb: typeof gb === 'number' && gb >= 0 ? gb : 10,
        })
  conversations.keep = kept
  warnings.push(
    `${named} ${old.length > 1 ? 'are' : 'is'} read as conversations.keep: ${kept}: ${CONVERSATIONS_KEPT}`,
  )
}
