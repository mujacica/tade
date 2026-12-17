import type { SettingGroup } from '@tade/core'
import { AUDIT_KINDS, type Audited, type AuditKind } from './audit.ts'
import type { Answered } from './desk-intake.ts'
import { erasable } from './erasure.ts'
import { OWNER, type People, type Role, USER_ID } from './home.ts'
import { type WhoReads, whoReadsWhat } from './knowledge-access.ts'
import { type Act, calledIn, type Mode } from './people.ts'
import { rowAt } from './settings.ts'

// Records on the server's desk (the Server spike's §3.4, piece 8): what
// `tade server audit | retention | export | erase` do, for whoever manages the
// server, in the page behind its passkey login.
//
// - **The audit is a reading of the one journal, a page at a time** — newest
//   first, through the index by type (`Server.auditPage`), filtered by the
//   kinds `AUDIT_KINDS` names — never a second record. Who did each is the
//   line's `actor`, put in a person's name here and nowhere else.
// - **The chain is its own read** (`/v1/records/chain`): walking every segment
//   costs what the journal weighs, so the audit never waits on it.
// - **Keeping is a setting** (`transcripts.keep_days`), read off the owner's
//   rows and written through the owner's Tade's one write — exactly as Settings
//   and Intake's Sources write — by whoever may change the server's settings.
// - **Export is a download**: everything of one person's (`exportFiles`)
//   handed back as one JSON file, asked by themselves or whoever may manage
//   people; nothing of it is left on the server.
// - **Erase is a press that cannot be undone**: the page asks in its `confirm`
//   sheet, and the server asks `erasable` whatever the page offered — a team's
//   server, somebody already taken off, never yourself or the owner.
// - **Who may read what is `knowledge-access.ts`'s rule** (`whoReadsWhat`),
//   said rather than asked: a repository is whose GitHub rights decide it,
//   never a request to the forge per page.

/** One line of the audit as the page draws it: the line, and who each id is. */
export interface DeskAudited extends Audited {
  /** Who did it, by name where people.yaml says one; the line's actor otherwise. */
  who: string
  /** Whom it was about, by name, where it was about somebody else; null otherwise. */
  whom: string | null
  /** Whether the signed-in person did it. */
  yours: boolean
}

/** Somebody Records may write out or erase. */
export interface RecordsPerson {
  id: string
  name: string | null
  role: Role
  /** Whether they are taken off. */
  off: boolean
  /** Why they may not be erased by the signed-in person, in the server's words; null where they may. */
  erase: string | null
}

/** Keeping, as the page draws it. */
export interface DeskKeeping {
  path: 'transcripts.keep_days'
  /** The days the setting says now; null where it could not be read. */
  days: number | null
  fallback: string
  /** Whether the signed-in person may change it now: the owner's Tade is running and their role changes settings. */
  write: boolean
  /** The newest sweep that let anything go; null where none has. */
  swept: { at: string; tasks: number; files: number; days: number } | null
  /** Why the setting could not be read, or cannot be written now; null where neither. */
  problem: string | null
}

/** What `GET /v1/records` answers. */
export interface DeskRecords {
  mode: Mode
  kind: AuditKind | null
  /** Newest first. */
  lines: DeskAudited[]
  /** The `before` to ask for the next, older page; null where there is none. */
  older: number | null
  keeping: DeskKeeping
  people: RecordsPerson[]
  /** Who may read what of the server's knowledge, everybody using it now. */
  reads: WhoReads[]
}

/** What the page's export hands the browser: every file, as text, or base64 where it is not. */
export interface RecordsExport {
  user: string
  lines: number
  files: number
  bundle: Record<string, { text: string } | { base64: string }>
}

/** What the desk hands the Records routes, per request. */
export interface RecordsRouteContext {
  user: string
  may: (act: Act) => boolean
  role: Role | null
  people: People
  mode: Mode
  /** The projects the owner's Tade has now; any a grant names are added to them. */
  projects: () => readonly string[]
  /** A page of the audit, newest first (`Server.auditPage`); null where the server keeps no journal here. */
  audit:
    | ((ask: {
        before?: number
        user?: string
        kind?: AuditKind
        limit: number
      }) => Promise<{ lines: Audited[]; older: number | null }>)
    | null
  /** The journal's chain walked again (`Server.verifyChain`). */
  verify: (() => Promise<{ segments: number; wrong: { segment: number; why: string }[] }>) | null
  /** The newest `retention_swept` line's detail and when; null where none. */
  swept: () => Promise<{ at: string; detail: Record<string, unknown> } | null>
  /** The owner's settings rows: their held Tade's, or the file's where it is not running. */
  groups: () => Promise<SettingGroup[]>
  /** The owner's held Tade's one write, or null where it is not running. */
  write: ((path: string, value: string) => Promise<string>) | null
  /** Everything of `user`'s, written out and read back (`Server.exportBundle`), as `by`. */
  exportUser: ((by: string, user: string) => Promise<RecordsExport>) | null
  /** `user` erased, as `by` (`Server.erase`). */
  erase: ((by: string, user: string) => Promise<Record<string, unknown>>) | null
}

/** How many lines a page of the audit holds unless asked: a screen and a half. */
export const AUDIT_PAGE = 60

const refused = (status: number, why: string): Answered => ({ status, body: { why } })

/** The kinds the page may ask for by name. */
const KINDS = Object.keys(AUDIT_KINDS) as AuditKind[]

/** What `GET /v1/records` asks, checked: a kind, a page's `before`, and somebody. */
export function recordsAsked(
  query: URLSearchParams,
): { kind: AuditKind | null; before: number | null; user: string | null; limit: number } | string {
  const kind = query.get('kind') ?? ''
  if (kind !== '' && kind !== 'all' && !KINDS.includes(kind as AuditKind))
    return `the audit is filtered by ${KINDS.join(', ')} or nothing`
  const before = query.get('before') ?? ''
  if (before !== '' && !/^[1-9]\d{0,15}$/.test(before))
    return 'a page of the audit begins before a line’s number'
  const user = query.get('user') ?? ''
  if (user !== '' && !USER_ID.test(user)) return 'say whom by their id, as u_2'
  const limit = Number(query.get('limit') ?? AUDIT_PAGE)
  return {
    kind: kind === '' || kind === 'all' ? null : (kind as AuditKind),
    before: before === '' ? null : Number(before),
    user: user === '' ? null : user,
    limit: Number.isInteger(limit) ? Math.min(Math.max(limit, 1), 500) : AUDIT_PAGE,
  }
}

/** Who an id on a line is, as the page says it: a person's name, the owner, or what the line says. */
const nameOn = (people: People, id: string): string => calledIn(people, id)

/** The audit's lines with who each id is. Pure. */
export function auditedFor(lines: readonly Audited[], people: People, user: string): DeskAudited[] {
  return lines.map((one) => {
    const about = one.for
    const whom = about !== null && about !== one.actor ? nameOn(people, about) : null
    // A line that begins with whom it is about by id (`u_2 on vrolta: …`) begins with their name.
    const named = about !== null && one.what.startsWith(`${about} `)
    return {
      ...one,
      what: named ? `${nameOn(people, about)}${one.what.slice(about.length)}` : one.what,
      who: nameOn(people, one.actor),
      whom,
      yours: one.actor === user,
    }
  })
}

/** Everybody Records lists, each with whether the signed-in person may erase them. Pure. */
export function recordsPeople(people: People, mode: Mode, by: string): RecordsPerson[] {
  return people.users.map((one) => {
    let erase: string | null = null
    try {
      erasable(people, mode, by, one.id)
    } catch (cause) {
      erase = cause instanceof Error ? cause.message : String(cause)
    }
    return {
      id: one.id,
      name: one.name ?? null,
      role: one.role,
      off: one.disabled !== undefined,
      erase,
    }
  })
}

/** Keeping as the owner's settings say it now. */
export async function keepingOf(ctx: RecordsRouteContext): Promise<DeskKeeping> {
  let days: number | null = null
  let problem: string | null = null
  let fallback = '90 days'
  try {
    const row = rowAt(await ctx.groups(), 'transcripts.keep_days')
    if (row === null) problem = 'this server’s settings have no transcripts.keep_days'
    else {
      fallback = row.fallback
      const read = Number(row.value)
      days = Number.isInteger(read) && read > 0 ? read : null
    }
  } catch (cause) {
    problem = `the setting could not be read: ${cause instanceof Error ? cause.message : String(cause)}`
  }
  const write = ctx.may('settings') && ctx.write !== null
  if (problem === null && ctx.may('settings') && ctx.write === null)
    problem =
      'the owner’s Tade on the server is not running, so this is read off config.yaml and cannot be changed until it is'
  const last = await ctx.swept()
  const n = (value: unknown) => (typeof value === 'number' ? value : 0)
  return {
    path: 'transcripts.keep_days',
    days,
    fallback,
    write,
    swept:
      last === null
        ? null
        : {
            at: last.at,
            tasks: n(last.detail.tasks),
            files: n(last.detail.files),
            days: n(last.detail.keep_days),
          },
    problem,
  }
}

/** `GET /v1/records`: a page of the audit, Keeping, and who may be written out or erased. */
export async function recordsRead(
  ctx: RecordsRouteContext,
  query: URLSearchParams,
): Promise<Answered> {
  if (!ctx.may('manage'))
    return refused(403, `a ${ctx.role ?? 'person'} does not read the server’s records`)
  const asked = recordsAsked(query)
  if (typeof asked === 'string') return refused(400, asked)
  const page =
    ctx.audit === null
      ? { lines: [], older: null }
      : await ctx.audit({
          ...(asked.before !== null ? { before: asked.before } : {}),
          ...(asked.user !== null ? { user: asked.user } : {}),
          ...(asked.kind !== null ? { kind: asked.kind } : {}),
          limit: asked.limit,
        })
  return {
    status: 200,
    body: {
      mode: ctx.mode,
      kind: asked.kind,
      lines: auditedFor(page.lines, ctx.people, ctx.user),
      older: page.older,
      keeping: await keepingOf(ctx),
      people: recordsPeople(ctx.people, ctx.mode, ctx.user),
      reads: whoReadsWhat({
        people: ctx.people,
        mode: ctx.mode,
        owner: ctx.people.users.find((one) => one.role === 'owner')?.id ?? OWNER.id,
        projects: [...ctx.projects(), ...Object.keys(ctx.people.grants?.projects ?? {})],
      }),
    } satisfies DeskRecords,
  }
}

/** `GET /v1/records/chain`: whether every segment still says what was written, walked now. */
export async function chainRead(ctx: RecordsRouteContext): Promise<Answered> {
  if (!ctx.may('manage'))
    return refused(403, `a ${ctx.role ?? 'person'} does not read the server’s records`)
  if (ctx.verify === null) return refused(404, 'this server keeps no journal here')
  try {
    const walked = await ctx.verify()
    return { status: 200, body: { intact: walked.wrong.length === 0, ...walked } }
  } catch (cause) {
    // A walk that could not finish is no answer either way, and is said as neither.
    return refused(
      500,
      `the chain could not be walked: ${cause instanceof Error ? cause.message : String(cause)}`,
    )
  }
}

/** `POST /v1/records/keep`: how long a finished task's words are kept, through the owner's one write. */
export async function keepWrite(
  ctx: RecordsRouteContext,
  body: Record<string, unknown> | null,
): Promise<Answered> {
  if (!ctx.may('settings'))
    return refused(403, `a ${ctx.role ?? 'person'} may not change how long the server keeps words`)
  const days = body?.days
  if (typeof days !== 'number' || !Number.isInteger(days) || days < 1 || days > 36_500)
    return refused(400, 'say how many days, a whole number from 1')
  if (ctx.write === null)
    return refused(
      409,
      'the owner’s Tade on the server is not running, so nothing can be changed until it is',
    )
  try {
    const told = await ctx.write('transcripts.keep_days', String(days))
    return { status: 200, body: { days, told } }
  } catch (cause) {
    // The one write's own sentence (`parseSetting`), never one written here.
    return refused(422, cause instanceof Error ? cause.message : String(cause))
  }
}

/** Whom a body names, checked. */
const whomOf = (body: Record<string, unknown> | null): string | null =>
  typeof body?.user === 'string' && USER_ID.test(body.user) ? body.user : null

/**
 * `POST /v1/records/export`: everything of one person's, as one file. Asked by
 * themselves, whatever their role, or by whoever may manage people; the server
 * says who may (`Server.exportUser`).
 */
export async function exportWrite(
  ctx: RecordsRouteContext,
  body: Record<string, unknown> | null,
): Promise<Answered> {
  const user = whomOf(body)
  if (user === null) return refused(400, 'say whom by their id, as u_2')
  if (ctx.role === null) return refused(403, 'you do not use this server now')
  if (user !== ctx.user && !ctx.may('manage'))
    return refused(403, `a ${ctx.role} writes out only their own`)
  if (ctx.exportUser === null) return refused(404, 'this server writes nobody out from here')
  try {
    return { status: 200, body: await ctx.exportUser(ctx.user, user) }
  } catch (cause) {
    return refused(409, cause instanceof Error ? cause.message : String(cause))
  }
}

/**
 * `POST /v1/records/erase`: somebody already taken off, forgotten, as whoever
 * pressed. `erasable` is the server's rule, asked again by the erase itself.
 */
export async function eraseWrite(
  ctx: RecordsRouteContext,
  body: Record<string, unknown> | null,
): Promise<Answered> {
  if (!ctx.may('manage')) return refused(403, `a ${ctx.role ?? 'person'} may not erase anybody`)
  const user = whomOf(body)
  if (user === null) return refused(400, 'say whom by their id, as u_2')
  if (ctx.erase === null) return refused(404, 'this server erases nobody from here')
  const name = calledIn(ctx.people, user)
  try {
    const done = await ctx.erase(ctx.user, user)
    const n = (value: unknown) => (typeof value === 'number' ? value : 0)
    return {
      status: 200,
      body: {
        erased: user,
        said: `${name} is erased: ${n(done.blanked)} journal lines and ${n(done.messages)} messages blanked, ${n(done.devices)} devices signed out; the chain is kept`,
        ...done,
      },
    }
  } catch (cause) {
    // `erasable`'s own sentence: take them off first, never the owner, never yourself.
    return refused(409, cause instanceof Error ? cause.message : String(cause))
  }
}
