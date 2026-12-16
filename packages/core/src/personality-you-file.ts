import { readFileSync } from 'node:fs'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  distilYou,
  isProfile,
  type SaidLine,
  YouProfile,
  type YouShort,
} from './personality-you.ts'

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

/** Where it is kept. */
export function youProfilePath(home: string): string {
  return join(home, 'personality', 'you.json')
}

/** What is kept: a profile, how far from one, or nothing (never learned, or unreadable). */
export type YouKept = YouProfile | YouShort | null

/**
 * The profile, read synchronously for whoever composes what the orchestrator
 * is told. A file that is not a profile is no profile: it sounds like vanilla
 * rather than like a half-read person.
 */
export function readYouProfile(home: string): YouProfile | null {
  let text: string
  try {
    text = readFileSync(youProfilePath(home), 'utf8')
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

async function readKept(home: string): Promise<YouKept> {
  let text: string
  try {
    text = await readFile(youProfilePath(home), 'utf8')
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
  const path = youProfilePath(opts.home)
  if (!opts.learn) {
    await rm(path, { force: true })
    return null
  }
  const kept = await readKept(opts.home)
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
