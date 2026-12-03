import {
  type Entry,
  FOLDED,
  sameDrawing,
  type ThereLine,
  TRANSCRIPT_MAX,
  type Transcript,
  thereEntry,
} from './transcript.ts'

// The conversation as it is drawn on a machine whose hub owns it
// (`machine.orchestrator`): the hub's own lines, as its projection carries
// them, and nothing of it kept here.
//
// Not `withThere`, which puts another machine's turns into a conversation this
// machine holds too: here there is none, so the hub's lines are the whole of
// it — what it read back out of its record and what it folded in from another
// machine included — and a line it moved or took back is gone here as well.
//
// What is this machine's own stays where it is: what Tade here says, and the
// person's words that the hub has not drawn yet, each with the key it went
// under. The hub's line with that key takes its place, so what was typed is on
// the screen from the moment it was typed, once.

/**
 * The hub's newest lines as they are now, put into what is drawn. Returns the
 * same transcript where nothing moved. `own` is this machine's device there.
 *
 * Pure.
 */
export function withHub(
  transcript: Transcript,
  machine: string,
  lines: readonly ThereLine[],
  own: string | null,
): Transcript {
  const now = new Map<string, Entry>()
  const keyed = new Map<string, string>()
  let oldest = Number.POSITIVE_INFINITY
  for (const line of lines) {
    if (line.at === null) continue
    oldest = Math.min(oldest, line.at)
    if (!FOLDED.has(line.kind)) continue
    const made = thereEntry(line, line.at, machine, own)
    now.set(
      line.id,
      made.kind === 'you'
        ? {
            ...made,
            ...(line.key ? { key: line.key } : {}),
            ...(line.waits ? { waits: true as const } : {}),
          }
        : made,
    )
    if (line.kind === 'asked' && line.key) keyed.set(line.key, line.id)
  }
  let moved = false
  const placed = new Set<string>()
  const entries: Entry[] = []
  const take = (entry: Entry, id: string) => {
    const made = now.get(id)
    if (made === undefined || placed.has(id)) return
    placed.add(id)
    // A picture of it is this machine's to draw, and whose phone said it is
    // known only here: the hub knows this machine as one device.
    const drawn: Entry =
      made.kind === 'you' && entry.kind === 'you'
        ? {
            ...made,
            images: entry.images,
            from: entry.from,
            ...(entry.key === undefined ? {} : { key: entry.key }),
          }
        : made
    if (sameDrawing(entry, drawn) && entry.there?.line === id) {
      entries.push(entry)
      return
    }
    moved = true
    entries.push(drawn)
  }
  for (const entry of transcript.entries) {
    if (entry.there?.machine === machine) {
      const begun = entry.kind === 'you' && entry.key ? keyed.get(entry.key) : undefined
      if (now.has(entry.there.line)) take(entry, entry.there.line)
      // The same message, at the moment its turn began: one line, in its new place.
      else if (begun !== undefined) {
        if (placed.has(begun)) moved = true
        else take(entry, begun)
      }
      // It moved, or was taken back: gone where the hub's lines reach that far.
      else if (entry.at >= oldest) moved = true
      else entries.push(entry)
      continue
    }
    const id = entry.kind === 'you' && entry.key ? keyed.get(entry.key) : undefined
    if (id === undefined) entries.push(entry)
    else if (placed.has(id)) moved = true
    else take(entry, id)
  }
  for (const [id, made] of now) {
    if (placed.has(id)) continue
    placed.add(id)
    entries.push(made)
    moved = true
  }
  if (!moved) return transcript
  return kept(transcript, inOrder(entries))
}

/** An older page of it, put above what is drawn. */
export function withHubEarlier(
  transcript: Transcript,
  machine: string,
  lines: readonly ThereLine[],
  own: string | null,
  more: boolean,
): Transcript {
  const here = new Set(
    transcript.entries.flatMap((entry) =>
      entry.there?.machine === machine ? [entry.there.line] : [],
    ),
  )
  const older = lines.flatMap((line) =>
    line.at === null || here.has(line.id) || !FOLDED.has(line.kind)
      ? []
      : [thereEntry(line, line.at, machine, own)],
  )
  return {
    ...transcript,
    entries: inOrder([...older, ...transcript.entries]),
    earlier: more ? { cursor: HUB_EARLIER, asking: false } : null,
  }
}

/** What says there is more on the hub, above what is drawn here. */
export const HUB_EARLIER = 'hub'

/** The oldest of the hub's lines that is drawn, which a page before is asked by. */
export function oldestHubLine(transcript: Transcript, machine: string): string | null {
  return transcript.entries.find((entry) => entry.there?.machine === machine)?.there?.line ?? null
}

function inOrder(entries: readonly Entry[]): Entry[] {
  return entries
    .map((entry, at) => ({ entry, at }))
    .sort((one, other) => one.entry.at - other.entry.at || one.at - other.at)
    .map((one) => one.entry)
}

function kept(transcript: Transcript, entries: Entry[]): Transcript {
  const room = Math.max(TRANSCRIPT_MAX, transcript.entries.length)
  if (entries.length <= room) return { ...transcript, entries }
  return {
    ...transcript,
    entries: entries.slice(-room),
    earlier: { cursor: HUB_EARLIER, asking: false },
  }
}
