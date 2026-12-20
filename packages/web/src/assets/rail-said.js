// GENERATED from @tade/core's rail-said.ts by packages/web/scripts/rail-said.ts:
// change that file and run the script, never this one, and read that one: its
// types and comments are taken off so a browser can import it, and it is laid
// out by the formatter.

export const railText = (line) => line.parts.map((one) => one.text).join(line.sep)

export const RAIL_MOST = 3

export const MACHINE_SHOWN = ['running', 'waiting', 'failing', 'queued']

export const MACHINE_FIRST = ['waiting', 'failing', 'running', 'queued']

const MACHINE_WORDS = {
  running: ['running', 'run'],
  waiting: ['waiting', 'wait'],
  failing: ['failing', 'fail'],
  queued: ['queued', 'queue'],
  done: ['done', 'done'],
}

export const MACHINE_IDLE = 'idle'
export const MACHINE_DONE = 'all done'

export const noMachineCounts = () => ({
  running: 0,
  waiting: 0,
  failing: 0,
  queued: 0,
  done: 0,
  resting: 0,
})

export function machineCounts(agents) {
  const tally = {}
  let stalled = 0
  for (const agent of agents) {
    if (agent.mark === null) continue
    tally[agent.mark] = (tally[agent.mark] ?? 0) + 1
    if (agent.mark === 'working' && agent.stalled === true) stalled += 1
  }
  return machineCountsOf(tally, stalled)
}

export function machineCountsOf(tally, stalled = 0) {
  const working = tally.working ?? 0
  const still = Math.min(stalled, working)
  return {
    running: working - still,
    waiting: tally['needs-you'] ?? 0,
    failing: (tally.failed ?? 0) + still,
    queued: tally.queued ?? 0,
    done: tally.done ?? 0,
    resting: (tally.idle ?? 0) + (tally.parked ?? 0),
  }
}

export function machineParts(counts, room = Number.POSITIVE_INFINITY) {
  const said = MACHINE_FIRST.filter((key) => counts[key] > 0).map((key) => ({
    key,
    n: counts[key],
    words: MACHINE_WORDS[key],
  }))
  if (said.length > 0) return fitted(said, room, (key) => MACHINE_SHOWN.indexOf(key))
  if (counts.done > 0 && counts.resting === 0)
    return { parts: [{ key: 'done', text: MACHINE_DONE }], sep: '' }
  return { parts: [{ key: null, text: MACHINE_IDLE }], sep: '' }
}

const INBOX_ORDER = ['asks', 'decide', 'proposed', 'red', 'stuck', 'tade']

const INBOX_WORDS = {
  asks: ['question', 'questions', 'ask'],
  decide: ['document', 'documents', 'doc'],
  proposed: ['proposal', 'proposals', 'prop'],
  red: ['red check', 'red checks', 'red'],
  stuck: ['stuck', 'stuck', 'stuck'],
  tade: ['with Tade', 'with Tade', 'Tade'],
  later: ['later', 'later', 'later'],
}

export const INBOX_CLEAR = 'clear'

export function inboxCounts(items) {
  const counts = {
    asks: 0,
    decide: 0,
    proposed: 0,
    red: 0,
    stuck: 0,
    tade: 0,
    later: 0,
  }
  for (const item of items) {
    const group =
      item.owner === 'orchestrator' ? 'tade' : item.owner === 'later' ? 'later' : item.group
    if (group in counts) counts[group] += 1
  }
  return counts
}

export function inboxParts(counts, room = Number.POSITIVE_INFINITY) {
  const said = INBOX_ORDER.filter((key) => counts[key] > 0).map((key) => {
    const [one, many, short] = INBOX_WORDS[key]
    return { key, n: counts[key], words: [counts[key] === 1 ? one : many, short] }
  })
  if (said.length === 0) return { parts: [{ key: null, text: INBOX_CLEAR }], sep: '' }
  const line = fitted(said, room, (key) => INBOX_ORDER.indexOf(key))
  const yours = said.filter((one) => one.key !== 'tade')
  if (line.parts.length < Math.min(said.length, RAIL_MOST) && yours.length > 1) {
    const n = yours.reduce((sum, one) => sum + one.n, 0)
    const text = `${n} need you`
    if (text.length <= room) return { parts: [{ key: 'asks', text }], sep: '' }
  }
  return line
}

function fitted(said, room, order) {
  let last = { parts: [], sep: '' }
  for (let keep = Math.min(said.length, RAIL_MOST); keep >= 1; keep--) {
    const kept = said.slice(0, keep)
    for (let short = 0; short <= keep; short++) {
      const parts = kept
        .map((one, at) => ({ one, word: at >= keep - short ? 1 : 0 }))
        .sort((a, b) => order(a.one.key) - order(b.one.key))
        .map(({ one, word }) => ({ key: one.key, text: `${one.n} ${one.words[word]}` }))
      const line = { parts, sep: ' · ' }
      last = line
      if (railText(line).length <= room) return line
    }
  }
  return last
}
