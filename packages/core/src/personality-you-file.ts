import { readFileSync } from 'node:fs'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { TadeEvent } from './events.ts'
import {
  distilYou,
  isProfile,
  type SaidLine,
  YouProfile,
  type YouShort,
} from './personality-you.ts'
import { rename } from './rename.ts'

// Where the "you" profile is kept, and when it is counted again.
//
// One file in the home, never in a project and never in the journal: the
// profile is derived, so deleting it loses nothing, and it is the person's to
// read in full — plain JSON at `youProfilePath`, named on the Settings row.
//
// **When it is counted** is the whole of what this file decides. The profile
// is part of the orchestrator's instructions, and a change to those reads its
// conversation again whole (`told.ts`), so it is never recounted as the person
// talks: once when learning is first on, and then only when the orchestrator
// goes on in a fresh conversation (`fresh.ts`, at most weekly), which reads
// everything again anyway. While there is not enough to sound like anybody,
// the count is kept instead and recounted at every start — it changes nothing
// the orchestrator is told, so it costs nothing.
//
// **Turning learning off deletes it**, at the next start or the next look at
// what the orchestrator would be told — whichever is first.

/**
 * Where it is kept: the home's one person's at `you.json`, and on a Tade
 * Server, where every user's Tade shares one home, each other user's in a file
 * of their own — one profile is one person, never a fold of everybody who
 * talks to the server.
 */
export function youProfilePath(home: string, person?: string | null): string {
  return join(home, 'personality', person ? `you-${safeName(person)}.json` : 'you.json')
}

/** Whose Tade on a Tade Server: its user, and whether they are its owner. */
export interface YouPerson {
  user: string
  owner: boolean
}

/**
 * The `said` lines a profile is counted from: on a server, the one user's
 * alone — the owner's Tade reads the whole journal, everybody's words in it —
 * and a line with nobody named is one a laptop wrote before, the owner's.
 * Without a person, every line: a home with one person in it.
 */
export function saidLinesOf(
  events: readonly TadeEvent[],
  person?: YouPerson | null,
): readonly SaidLine[] {
  return events.flatMap((event) =>
    event.type === 'said' &&
    (!person || event.for === person.user || (person.owner && event.for == null)) &&
    typeof event.detail?.text === 'string'
      ? [{ text: event.detail.text, at: event.ts }]
      : [],
  )
}

/** A server's user ids are already `u_…`; anything else cannot climb out of the folder. */
function safeName(person: string): string {
  return encodeURIComponent(person).replaceAll('.', '%2E')
}

/** What is kept: a profile, how far from one, or nothing (never learned, or unreadable). */
export type YouKept = YouProfile | YouShort | null

/**
 * The profile, read synchronously for whoever composes what the orchestrator
 * is told. A file that is not a profile is no profile: it sounds like vanilla
 * rather than like a half-read person.
 */
export function readYouProfile(home: string, person?: string | null): YouProfile | null {
  let text: string
  try {
    text = readFileSync(youProfilePath(home, person), 'utf8')
  } catch (err) {
    // Not there is never learned, or learning turned off; anything else is
    // a home Tade cannot read, which every other read of it will say too.
    if (isMissing(err)) return null
    throw err
  }
  const parsed = YouProfile.safeParse(jsonOf(text))
  return parsed.success ? parsed.data : null
}

/**
 * Not JSON is no profile, never a throw: `keepYou` writes it whole and runs
 * first at every start, so a torn one is counted again before it is read.
 */
function jsonOf(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch (err) {
    if (err instanceof SyntaxError) return null
    throw err
  }
}

function isMissing(err: unknown): boolean {
  return (err as NodeJS.ErrnoException | null)?.code === 'ENOENT'
}

async function readKept(path: string): Promise<YouKept> {
  let text: string
  try {
    text = await readFile(path, 'utf8')
  } catch (err) {
    if (isMissing(err)) return null
    throw err
  }
  const raw = jsonOf(text)
  const profile = YouProfile.safeParse(raw)
  if (profile.success) return profile.data
  return isShort(raw) ? raw : null
}

function isShort(raw: unknown): raw is YouShort {
  const short = (raw as { short?: { lines?: unknown; days?: unknown } } | null)?.short
  return typeof short?.lines === 'number' && typeof short.days === 'number'
}

export interface KeepYou {
  home: string
  /**
   * Whose profile, on a Tade Server: a user other than its owner. None is the
   * home's one person. `said` must answer that person's lines alone.
   */
  person?: string | null
  /** `orchestrator.learn_you`: the person's own switch. */
  learn: boolean
  /** Whether the orchestrator is going on fresh, which is when a profile is counted again. */
  fresh: boolean
  /** What the person said, read only when it is needed. */
  said: () => Promise<readonly SaidLine[]>
  now: number
}

/**
 * Count, keep or forget the profile, as the rules above say, and answer with
 * what is kept now. Deleting is never refused: a failure to remove the file
 * throws, because a person who turned learning off has to be told it is still
 * there rather than have it quietly kept.
 */
export async function keepYou(opts: KeepYou): Promise<YouKept> {
  const path = youProfilePath(opts.home, opts.person)
  if (!opts.learn) {
    await rm(path, { force: true })
    return null
  }
  const kept = await readKept(path)
  if (kept && isProfile(kept) && !opts.fresh) return kept
  const counted = distilYou(await opts.said(), opts.now)
  // A recount that has fallen below the threshold keeps the profile it had:
  // a quiet month is not a reason to stop sounding like somebody.
  if (!isProfile(counted) && kept && isProfile(kept)) return kept
  await mkdir(join(opts.home, 'personality'), { recursive: true })
  // Whole or not at all: a reader halfway through a write reads no profile.
  const partial = `${path}.${process.pid}.partial`
  await writeFile(partial, `${JSON.stringify(counted, null, 2)}\n`, { mode: 0o600 })
  await rename(partial, path)
  return counted
}
