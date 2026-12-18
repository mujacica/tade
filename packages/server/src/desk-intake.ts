import type { SettingGroup } from '@tade/core'
import {
  INTAKE_SOURCE_TITLES,
  INTAKE_SOURCES,
  type IntakeGrantRead,
  type IntakeSource,
} from '@tade/core/intake'
import { type InboxAct, type InboxRow, inboxActs } from '@tade/core/intake-inbox'
import { startRefusal } from './grants.ts'
import type { People } from './home.ts'
import { calledIn, type Mode } from './people.ts'
import { type DeskSetting, deskGroups } from './settings.ts'

// Intake on the server's desk (the Server spike's §3.3, piece 3): every request
// from outside by state, what the server checks at the moment its work starts,
// a refusal with the one press that fixes it, and each source's grant.
//
// **The rows are the held Tade's, folded by core.** Intake is the owner's Tade's
// (`holdIntake`): its journal says what arrived and its task files what became
// of it, and `inboxFrom` folds the two exactly as the CLI and the window do. The
// desk adds only what the server alone knows — who uses it and on what grant —
// so a row here and `tade server intake` never disagree about where a request
// stands. Of the request's own words only its title comes, as the away view's
// does (`intakeTitles`): what a watch wrote down it found, outside text the
// page sets as text, so a request reads as itself rather than as `88`.
//
// **Every act goes through the same doors as the socket's** (`actOnIntake`):
// `whyNotAct` refuses there with the sentence the page greys the button with,
// and the grant is read again at the moment of acting. The page is never the
// guard; the role is checked here, on every request, whatever it offered.
//
// **A refusal's fix is a grant, never a retry.** A refused request is answered
// (`whyNotAct`: a new revision is a new request), so the press that fixes one
// changes the source's grant so the *next* request is taken in, and says that
// this one stays refused. A failure's fix is the retry, which is what it needs.

/** Each source's grant as the held Tade's config says it now. */
export type IntakeGrants = Partial<Record<IntakeSource, IntakeGrantRead>>

/** What the held Tade answers about its intake: the rows, each source's grant now, and their titles. */
export interface HeldInbox {
  rows: readonly InboxRow[]
  grants: IntakeGrants
  /**
   * `<source>:<externalId>` → the title a watch found for it (`watch_found`).
   * Outside text, and not on `InboxRow` on purpose: a request with none is missing here.
   */
  titles: Readonly<Record<string, string>>
}

/** One thing the server checks before a request's work starts: passed, failed, or not asked. */
export interface IntakeCheck {
  /** True passed, false refused, null not asked — never drawn as passed. */
  ok: boolean | null
  /** The server's own sentence. */
  said: string
  /** What decided it: a config path, `people.yaml`, `start-gate.ts`. */
  by: string
}

/** The one press that fixes a request that stopped, and what it will and will not do. */
export interface IntakeFix {
  /** What the press is called. */
  press: string
  /** A setting written by it, where the fix is a grant. */
  setting: { path: string; value: string } | null
  /** An act on the request, where the fix is one (a failure's retry). */
  act: InboxAct | null
  /** What happens after, in words: never a promise the rule does not keep. */
  after: string
}

/** A request as the desk is sent it. */
export interface DeskIntakeRow {
  item: string
  source: string
  /** What the source is called on screen. */
  title: string
  externalId: string
  /** What the source calls the request: outside text, `''` where no watch wrote one down. */
  name: string
  requester: string
  project: string
  grant: string
  template: { name: string; version: number } | null
  url: string
  mode: string | null
  state: InboxRow['state']
  because: string
  refusal: string | null
  attempts: number
  tries: number
  replies: number
  said: readonly string[]
  unsent: InboxRow['unsent']
  work: readonly { task: string; parked: boolean; started: boolean; finished: boolean }[]
  at: number
  /** Each act, and the sentence for one that cannot be done now. */
  acts: { act: InboxAct; off: string | null }[]
  /** May its work start, as the server will ask when it does. */
  checks: IntakeCheck[]
  /** The press that fixes it, where it stopped and one does. */
  fix: IntakeFix | null
}

/** One source's tab: its grant and the settings rows it is edited by. */
export interface DeskIntakeSource {
  source: IntakeSource
  title: string
  /** The grant as the held Tade reads it now; null where none is held. */
  grant: IntakeGrantRead | null
  settings: DeskSetting[]
}

/** What `GET /v1/intake` answers. */
export interface DeskIntake {
  /** Whether a Tade holds intake here, so acts can be done. */
  held: boolean
  /** Why there are no rows, in words; null where there are. */
  problem: string | null
  /** Whose Tade the work runs in, and so whose seat. */
  owner: { id: string; name: string | null }
  rows: DeskIntakeRow[]
  sources: DeskIntakeSource[]
  /** Whether the signed-in person may change a source's grant. */
  settings: boolean
}

/** Said where no Tade holds intake: the same words the socket says. */
export const NOT_HOLDING = 'no Tade is holding this server’s intake yet: try again in a moment'

/** A source's name, or the word itself where it is none Tade implements. */
const titleOf = (source: string): string =>
  INTAKE_SOURCES.includes(source as IntakeSource)
    ? INTAKE_SOURCE_TITLES[source as IntakeSource]
    : source

/** What the server checks before a request's work starts, in the order it asks. */
export function intakeChecks(
  row: InboxRow,
  grant: IntakeGrantRead | null,
  who: { people: People; mode: Mode; owner: string },
): IntakeCheck[] {
  const title = titleOf(row.source)
  const checks: IntakeCheck[] = []
  if (grant === null) {
    checks.push({
      ok: null,
      said: `${title}'s grant could not be read: no Tade holds this source`,
      by: `surfaces.intake.sources.${row.source}`,
    })
  } else {
    checks.push(
      grant.on
        ? { ok: true, said: 'Work from outside is accepted here', by: 'surfaces.intake.enabled' }
        : {
            ok: false,
            said: 'surfaces.intake.enabled is off: nothing would start',
            by: 'surfaces.intake.enabled',
          },
      grant.accept
        ? { ok: true, said: `${title} may make work here`, by: `${grant.path}.accept` }
        : {
            ok: false,
            said: `${grant.path}.accept is off: nothing would start`,
            by: `${grant.path}.accept`,
          },
      grant.projects.includes(row.project)
        ? {
            ok: true,
            said: `${title} may make work in ${row.project}`,
            by: `${grant.path}.projects`,
          }
        : {
            ok: false,
            said: `${grant.path}.projects no longer lists ${row.project}: nothing would start`,
            by: `${grant.path}.projects`,
          },
    )
  }
  // The box is made by the owner's Tade, which holds intake (`start-gate.ts`).
  const refused = startRefusal(who.people, who.mode, who.owner, row.project)
  checks.push(
    refused === null
      ? {
          ok: true,
          said: `${calledIn(who.people, who.owner)} may start work in ${row.project}`,
          by: 'people.yaml',
        }
      : { ok: false, said: refused, by: 'people.yaml' },
    {
      ok: null,
      said: 'Write access is not asked: the owner’s own Tade starts it',
      by: 'start-gate.ts',
    },
  )
  return checks
}

/** The one press that fixes a request that stopped, or null where none does. */
export function intakeFix(row: InboxRow, grant: IntakeGrantRead | null): IntakeFix | null {
  if (row.state === 'failure') {
    const off = inboxActs(row).find((one) => one.act === 'retry')?.off ?? null
    return off === null
      ? {
          press: 'Try it again',
          setting: null,
          act: 'retry',
          after: `${titleOf(row.source)} is asked for ${row.externalId} again, and nothing already made for it is made twice`,
        }
      : null
  }
  if (row.state !== 'refused' || grant === null) return null
  const title = titleOf(row.source)
  const stays = `${row.externalId} stays refused: a new revision of it is a new request`
  const add = (list: readonly string[], one: string) => [...list, one].join(' ')
  if (row.refusal === 'no_grant' && !grant.accept)
    return {
      press: `Let ${title} make work here`,
      setting: { path: `${grant.path}.accept`, value: 'true' },
      act: null,
      after: `${stays}, and ${title}'s next request is taken in`,
    }
  if (row.refusal === 'no_project' && !grant.projects.includes(row.project))
    return {
      press: `Let ${title} make work in ${row.project}`,
      setting: { path: `${grant.path}.projects`, value: add(grant.projects, row.project) },
      act: null,
      after: `${stays}, and the next one in ${row.project} is taken in`,
    }
  if (row.refusal === 'not_allowed' && !grant.from.includes(row.requester))
    return {
      press: `Let @${row.requester}’s requests count`,
      setting: { path: `${grant.path}.from`, value: add(grant.from, row.requester) },
      act: null,
      after: `${stays}, and @${row.requester}'s next request is taken in`,
    }
  return null
}

/** One row as the desk is sent it. */
export function deskIntakeRow(
  row: InboxRow,
  grants: IntakeGrants,
  who: { people: People; mode: Mode; owner: string },
  name = '',
): DeskIntakeRow {
  const grant = grants[row.source as IntakeSource] ?? null
  return {
    item: row.item,
    source: row.source,
    title: titleOf(row.source),
    externalId: row.externalId,
    name,
    requester: row.requester,
    project: row.project,
    grant: row.grant,
    template: row.template,
    url: row.url,
    mode: row.mode,
    state: row.state,
    because: row.because,
    refusal: row.refusal ?? null,
    attempts: row.attempts,
    tries: row.tries,
    replies: row.replies,
    said: row.said,
    unsent: row.unsent,
    work: row.work.map((one) => ({
      task: one.task,
      parked: one.parked,
      started: one.started,
      finished: one.finished,
    })),
    at: row.at,
    acts: inboxActs(row),
    // What is asked at the moment of starting is about work that can still start.
    checks: row.state === 'refused' ? [] : intakeChecks(row, grant, who),
    fix: intakeFix(row, grant),
  }
}

/** Each source's tab: its grant, and the Intake settings rows scoped to it. */
export function deskIntakeSources(
  groups: readonly SettingGroup[],
  grants: IntakeGrants | null,
): DeskIntakeSource[] {
  const intake = deskGroups(groups.filter((group) => group.id === 'intake'))[0]
  return INTAKE_SOURCES.map((source) => ({
    source,
    title: INTAKE_SOURCE_TITLES[source],
    grant: grants?.[source] ?? null,
    // The surface's own switch has no scope, so it is on every source's tab.
    settings: (intake?.settings ?? []).filter((one) => one.scope === source || one.scope === null),
  }))
}

/** A setting the Sources tab may write: one of intake's own, and nothing else. */
export const isIntakeSetting = (path: unknown): path is string =>
  typeof path === 'string' && /^surfaces\.intake\.[a-z0-9_.-]+$/.test(path)

/** What a press on a request asks, checked: the act, the item, and the reason a refusal gives. */
export function intakeActAsked(
  body: Record<string, unknown> | null,
): { act: InboxAct; item: string; why: string | null } | string {
  const act = body?.act
  const item = body?.item
  if (act !== 'approve' && act !== 'start' && act !== 'refuse' && act !== 'retry')
    return 'an act on a request is approve, start, refuse or retry'
  if (typeof item !== 'string' || item.length === 0 || item.length > 400)
    return 'an act names the request it is about'
  const why = typeof body?.why === 'string' ? body.why.trim().slice(0, 2_000) : ''
  return { act, item, why: act === 'refuse' && why !== '' ? why : null }
}

// --- the routes, under the desk's session

/** The held Tade's intake, as the desk reaches it: the socket's three acts and a read. */
export interface IntakeHolder {
  read(): Promise<HeldInbox>
  approve(ask: { item: string; start: boolean }): Promise<Record<string, unknown>>
  refuse(ask: { item: string; why: string | null }): Promise<Record<string, unknown>>
  retry(ask: { item: string }): Promise<Record<string, unknown>>
}

/** What the desk hands the intake routes, per request. */
export interface IntakeRouteContext {
  /** The signed-in user. */
  user: string
  /** Whether they may act on requests (`manage`) and change a source's grant (`settings`). */
  may(act: 'manage' | 'settings'): boolean
  role: string | null
  people: People
  mode: Mode
  /** Whose Tade holds intake. */
  owner: string
  owned: { id: string; name: string | null }
  /** The Tade holding intake now, or null. */
  holder: IntakeHolder | null
  /** The owner's settings rows: their held Tade's, or the file's where it is not running. */
  groups(): Promise<SettingGroup[]>
  /** The owner's held Tade's one write, or null where it is not running. */
  write: ((path: string, value: string) => Promise<string>) | null
  /**
   * An answer written down as whoever pressed it (`intake_answered`), once the
   * held Tade has done it: its own lines say what became of the work and not
   * who decided. Null where nothing is written.
   */
  answered?: ((one: IntakeAnswered) => Promise<void>) | null
}

/** Who answered a request from outside, and how: what Records reads. */
export interface IntakeAnswered {
  by: string
  act: InboxAct
  item: string
  tasks: readonly string[]
}

/** A route's answer: its status and body. */
export interface Answered {
  status: number
  body: unknown
}

const refused = (status: number, why: string): Answered => ({ status, body: { why } })

/** `GET /v1/intake`: every request, its checks and its fix, and each source's grant. */
export async function intakeRead(ctx: IntakeRouteContext): Promise<Answered> {
  if (!ctx.may('manage'))
    return refused(403, `a ${ctx.role ?? 'person'} does not see what came in from outside`)
  const who = { people: ctx.people, mode: ctx.mode, owner: ctx.owner }
  let inbox: HeldInbox | null = null
  let problem: string | null = null
  if (ctx.holder === null) problem = NOT_HOLDING
  else {
    try {
      inbox = await ctx.holder.read()
    } catch (cause) {
      problem = `what came in could not be read: ${cause instanceof Error ? cause.message : String(cause)}`
    }
  }
  // A config that would not be read is said, never drawn as a server with no sources.
  let groups: SettingGroup[] = []
  try {
    groups = await ctx.groups()
  } catch (cause) {
    const why = `the sources' grants could not be read: ${cause instanceof Error ? cause.message : String(cause)}`
    problem = problem === null ? why : `${problem}; ${why}`
  }
  return {
    status: 200,
    body: {
      held: ctx.holder !== null,
      problem,
      // Called as Records and Grants call them: a nameless owner is `owner`, never `u_1`.
      owner: { id: ctx.owned.id, name: calledIn(ctx.people, ctx.owned.id) },
      rows: (inbox?.rows ?? []).map((row) =>
        deskIntakeRow(row, inbox?.grants ?? {}, who, inbox?.titles[row.item] ?? ''),
      ),
      sources: deskIntakeSources(groups, inbox?.grants ?? null),
      settings: ctx.may('settings') && ctx.write !== null,
    } satisfies DeskIntake,
  }
}

/** `POST /v1/intake/act`: approve, start, refuse or retry one request, through the held Tade. */
export async function intakeAct(
  ctx: IntakeRouteContext,
  body: Record<string, unknown> | null,
): Promise<Answered> {
  if (!ctx.may('manage'))
    return refused(403, `a ${ctx.role ?? 'person'} may not answer a request from outside`)
  const asked = intakeActAsked(body)
  if (typeof asked === 'string') return refused(400, asked)
  const holder = ctx.holder
  if (holder === null) return refused(409, NOT_HOLDING)
  let done: Record<string, unknown>
  try {
    done =
      asked.act === 'approve' || asked.act === 'start'
        ? await holder.approve({ item: asked.item, start: asked.act === 'start' })
        : asked.act === 'refuse'
          ? await holder.refuse({ item: asked.item, why: asked.why })
          : await holder.retry({ item: asked.item })
  } catch (cause) {
    // The held Tade's own sentence (`whyNotAct`, the grant read again), never one written here.
    return refused(409, cause instanceof Error ? cause.message : String(cause))
  }
  // Done, so it is answered either way: a line the journal would not take is said beside it.
  let unrecorded: string | null = null
  try {
    await ctx.answered?.({
      by: ctx.user,
      act: asked.act,
      item: asked.item,
      tasks: Array.isArray(done.tasks) ? done.tasks.map(String) : [],
    })
  } catch (cause) {
    unrecorded = `it was done, but who pressed it is not in the records: ${cause instanceof Error ? cause.message : String(cause)}`
  }
  return {
    status: 200,
    body: {
      act: asked.act,
      item: asked.item,
      ...done,
      ...(unrecorded !== null ? { unrecorded } : {}),
    },
  }
}

/** `POST /v1/intake/sources`: one of a source's grant settings, through the owner's Tade's one write. */
export async function intakeSourceWrite(
  ctx: IntakeRouteContext,
  body: Record<string, unknown> | null,
): Promise<Answered> {
  if (!ctx.may('settings'))
    return refused(403, `a ${ctx.role ?? 'person'} may not change what is taken in from outside`)
  if (!isIntakeSetting(body?.path) || typeof body.value !== 'string')
    return refused(400, 'a source’s grant is changed by its path and the value it is to have')
  if (ctx.write === null)
    return refused(
      409,
      'the owner’s Tade on the server is not running, so a grant can be read here and not changed',
    )
  const path = body.path
  const groups = await ctx.groups()
  const row = groups
    .filter((group) => group.id === 'intake')
    .some((group) => group.settings.some((one) => one.path === path))
  if (!row) return refused(404, `${path} is no grant this server's intake has`)
  try {
    return { status: 200, body: { path, told: await ctx.write(path, body.value) } }
  } catch (cause) {
    return refused(422, cause instanceof Error ? cause.message : String(cause))
  }
}
