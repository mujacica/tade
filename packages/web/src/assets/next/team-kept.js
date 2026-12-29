// What the boxes beside a conversation keep on this device (`team-screen.js`), under one key: how
// long a finished agent stays, and when each was first seen finished, so a reload brings none back.

import { LEAVE, LEAVES } from './team.js'

const TEAM_KEY = 'tade.next.team'

/** When one was seen is of no more use after this long: it has gone by its own age (`leavesAt`). */
const KEPT_MS = 96 * 3_600_000

/** What a kept value reads as; what is not one is where it starts. */
export function teamKeptIn(text) {
  let read = null
  try {
    read = JSON.parse(text ?? '')
  } catch (err) {
    if (!(err instanceof SyntaxError)) throw err
  }
  const seen = new Map(
    Object.entries(read?.seen ?? {}).filter(([, at]) => typeof at === 'number' && at > 0),
  )
  return { minutes: LEAVES.includes(read?.minutes) ? read.minutes : LEAVE, seen }
}

export function teamKept() {
  try {
    return teamKeptIn(globalThis.localStorage?.getItem(TEAM_KEY))
  } catch {
    // A private window keeps nothing.
    return teamKeptIn(null)
  }
}

/** Keep it. Where the browser will not, it holds until the page closes. */
export function keepTeam({ minutes, seen }, now) {
  for (const [key, at] of seen) if (now - at > KEPT_MS) seen.delete(key)
  try {
    const text = JSON.stringify({ minutes, seen: Object.fromEntries(seen) })
    globalThis.localStorage?.setItem(TEAM_KEY, text)
  } catch {
    // Not kept.
  }
}
