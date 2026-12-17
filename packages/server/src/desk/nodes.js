// The server desk's Boxes & nodes, put in words out of what `GET /v1/nodes`
// answers (`desk-nodes.ts`): a node's state and line, its provider, its
// figures, a box's line, a project's environment, and the fleet in a line.
//
// **Nothing here decides anything.** Whose a box is, whether a node is lost,
// where a lost node's boxes went and what the month cost are the server's;
// this only says them. A figure the server could not say is said as not
// known, never as nought.
//
// Pure: no DOM, no clock, no import (`test/desk-nodes.test.ts`).

/** How long ago, in a few characters: `4 s`, `6 min`, `2 h`, `3 d`. */
export function agoSaid(ms) {
  const s = Math.max(0, Math.round(ms / 1000))
  if (s < 60) return `${s} s`
  if (s < 3600) return `${Math.floor(s / 60)} min`
  if (s < 86400) return `${Math.floor(s / 3600)} h`
  return `${Math.floor(s / 86400)} d`
}

/** Bytes as people read them: `9.2 GB`, `512 MB`. */
export function bytesSaid(n) {
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let at = 0
  let v = n
  while (v >= 1024 && at < units.length - 1) {
    v /= 1024
    at++
  }
  return `${v >= 100 || at === 0 ? Math.round(v) : v.toFixed(1)} ${units[at]}`
}

/** `1 box`, `3 boxes`. */
export const counted = (n, one, many) => `${n} ${n === 1 ? one : many}`

/** What a node is now: lost, not linked, draining or up — its glyph, its tone and its word. */
export function nodeState(node) {
  if (node.lostAt !== null) return { glyph: '✗', tone: 'fail', word: 'Lost' }
  if (!node.linked) return { glyph: '○', tone: 'idle', word: 'Not linked' }
  if (node.draining) return { glyph: '◐', tone: 'work', word: 'Draining' }
  return { glyph: '●', tone: 'done', word: 'Up' }
}

const BILLING_WORDS = {
  'own-hardware': 'own hardware',
  provisioned: 'provisioned',
  'active-cpu': 'billed by the CPU',
}

/** How a node is paid for and what walls its boxes have: `own hardware · namespaces`. */
export const providerSaid = (node) =>
  `${BILLING_WORDS[node.provider.billing] ?? node.provider.billing} · ${node.provider.boundary}`

/** A live node's line: its boxes of its room, its load of its CPUs, and whether it is the server's own machine. */
export function nodeLine(node) {
  const parts = [
    `${node.held} of ${counted(node.maxBoxes, 'box', 'boxes')}`,
    `load ${node.load.toFixed(1)} of ${counted(node.cpus, 'CPU', 'CPUs')}`,
  ]
  if (node.local === true) parts.push('this server’s own machine')
  if (node.draining) parts.push('takes no new box')
  return parts.join(' · ')
}

/** How much of a node's CPUs its load takes, from 0 to 1, for its bar. */
export const loadShare = (node) => (node.cpus > 0 ? Math.min(1, node.load / node.cpus) : 0)

/**
 * A node's box slots, one a box it may hold: `w` where an agent works in one,
 * `i` where a box is idle, empty where there is room. Null where it may hold
 * too many to draw one each, and its figure says it alone.
 */
export function slotsOf(node) {
  if (node.maxBoxes > 32) return null
  const idle = Math.max(0, node.held - node.working)
  return Array.from({ length: Math.max(node.maxBoxes, node.held) }, (_, at) =>
    at < node.working ? 'w' : at < node.working + idle ? 'i' : '',
  )
}

/** What a node's boxes spent this month: `≥` where some of it could not be priced; null where it is not the reader's to see. */
export function spentSaid(spent) {
  if (spent === null || spent === undefined) return null
  const usd = `$${spent.usd.toFixed(2)}`
  return spent.unpriced > 0
    ? `≥ ${usd} this month, ${counted(spent.unpriced, 'call', 'calls')} not priced`
    : `${usd} this month`
}

/** Whose a box is, in a word or two: `yours`, `Mia’s`, or that nobody’s Tade says. */
export function whoseSaid(box) {
  if (box.yours) return 'yours'
  if (box.whose === null) return 'no Tade here claims it'
  return `${box.whose.name ?? box.whose.id}’s`
}

/** What a box's agent is doing, as its node last told it. */
export function doingSaid(box) {
  const doing = box.doing
  if (doing === null) return box.working ? 'working' : 'idle'
  if (doing.wants) return 'wants a person'
  if (doing.turn === 'running') return doing.last ?? 'working'
  if (doing.turn === 'idle') return 'idle'
  return 'cannot tell'
}

/** A box's line: its project, whose it is, what it is doing, and the lost node it moved from. */
export function boxLine(box) {
  const parts = [box.project, whoseSaid(box), doingSaid(box)]
  if (box.movedFrom !== null) parts.push(`moved here from ${box.movedFrom}`)
  return parts.join(' · ')
}

/** A box's glyph and tone: wanting a person, working, or idle. */
export function boxMark(box) {
  if (box.doing?.wants) return { glyph: '!', tone: 'need' }
  if (box.doing ? box.doing.turn === 'running' : box.working) return { glyph: '⠿', tone: 'work' }
  return { glyph: '○', tone: 'idle' }
}

/** `3 blueprints waiting for Apply`. */
const waitingSaid = (n) => `${counted(n, 'blueprint', 'blueprints')} waiting for Apply`

/** A project's environment: its glyph, its tone, its word and its line. */
export function environmentSaid(one) {
  const waiting =
    one.proposals > 0 && one.state !== 'proposed' ? ` · ${waitingSaid(one.proposals)}` : ''
  switch (one.state) {
    case 'ready':
      return {
        glyph: '●',
        tone: 'done',
        word: 'Ready',
        line: `${one.on.length > 0 ? `Ready on ${one.on.join(', ')}` : 'Ready, on no node up now'}${waiting}`,
      }
    case 'building':
      return { glyph: '⠿', tone: 'work', word: 'Building', line: `Building${waiting}` }
    case 'failed':
      return {
        glyph: '✗',
        tone: 'fail',
        word: 'Failed',
        line: `Failed at ${one.where ?? 'a step'}${waiting}`,
      }
    case 'unbuilt':
      return {
        glyph: '○',
        tone: 'idle',
        word: 'Not built',
        line: `Applied, not built yet${waiting}`,
      }
    case 'proposed':
      return { glyph: '◆', tone: 'need', word: 'Waiting', line: waitingSaid(one.proposals) }
    default:
      return { glyph: '○', tone: 'idle', word: 'None', line: 'No blueprint: its boxes start plain' }
  }
}

/** The fleet in a line: boxes held of the room on nodes up now, and how many nodes are lost. */
export function fleetLine(fleet) {
  const up = fleet.nodes.filter((node) => node.lostAt === null)
  const held = up.reduce((sum, node) => sum + node.held, 0)
  const room = up.reduce((sum, node) => sum + node.maxBoxes, 0)
  const lost = fleet.nodes.length - up.length
  const parts = [`${held} of ${counted(room, 'box', 'boxes')}`]
  if (lost > 0) parts.push(`${lost} lost`)
  return parts.join(' · ')
}

/** How many nodes are lost now: the sidebar's mark. */
export const lostCount = (fleet) => fleet.nodes.filter((node) => node.lostAt !== null).length
