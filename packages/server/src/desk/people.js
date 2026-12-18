// The server desk's People and You, sorted out of what `GET /v1/people` and
// `GET /v1/me` answer (`desk-people.ts`): a line for each person in the list,
// what is linked and what could be, a seat, a Tade, a device and a project's
// reach, each in the words of a row.
//
// **Nothing here decides who may do what.** Which roles a press may set is the
// server's (`roles[].refused`), and so is whether a Tade may be started again
// or a device revoked (`locked`, `tade.again`); this only puts them in words.
//
// Pure: no DOM, no clock, no import (`test/desk-people-view.test.ts`).

/** What a role is called on its pill and its segment. */
export const ROLE_WORDS = { owner: 'Owner', admin: 'Admin', member: 'Member', viewer: 'Viewer' }

/** The platforms somebody may link, as their linked accounts are named (`<integration>:<id>`). */
export const PLATFORMS = [
  { id: 'slack', word: 'Slack' },
  { id: 'linear', word: 'Linear' },
  { id: 'github', word: 'GitHub' },
]

/** A platform's name, for an identity: `slack:T1:U2` is Slack. */
export function platformOf(identity) {
  const id = String(identity).split(':')[0]
  return PLATFORMS.find((one) => one.id === id)?.word ?? id
}

/** Who somebody is there: an identity without its platform. */
export const accountOf = (identity) => String(identity).split(':').slice(1).join(':')

/** Two letters for somebody's tile: their name's initials, or their id's letters and digits. */
export function initialsOf(person) {
  if (!person.name)
    return String(person.id)
      .replace(/[^A-Za-z0-9]/g, '')
      .slice(0, 3)
      .toUpperCase()
  const words = String(person.name).trim().split(/\s+/).filter(Boolean)
  const letters =
    words.length > 1 ? `${words[0][0]}${words[words.length - 1][0]}` : (words[0] ?? '?').slice(0, 2)
  return letters.toUpperCase()
}

/** Each platform, linked or not: what is linked to somebody, then those that could be. */
export function accountsOf(linked) {
  const rows = linked.map((identity) => ({
    platform: platformOf(identity),
    identity,
    account: accountOf(identity),
  }))
  for (const one of PLATFORMS)
    if (!linked.some((identity) => identity.startsWith(`${one.id}:`)))
      rows.push({ platform: one.word, identity: null, account: null })
  return rows
}

/** A person's line in the list: what is linked, their devices, their Tade. */
export function personLine(person) {
  const linked = [...new Set(person.linked.map(platformOf))]
  const devices = person.devices.filter((one) => !one.revoked).length
  return [
    linked.length > 0 ? linked.join(', ') : 'nothing linked',
    `${devices} ${devices === 1 ? 'device' : 'devices'}`,
    person.active ? (person.tade.running ? 'Tade running' : 'Tade not running') : null,
  ]
    .filter(Boolean)
    .join(' · ')
}

/** The filters over the list, each with how many it holds; a filter that holds nobody is left out but Everybody. */
export function filtersOf(users) {
  const off = users.filter((one) => !one.active)
  const by = (role) => users.filter((one) => one.active && one.role === role).length
  return [
    { key: 'all', word: 'Everybody', n: users.length },
    { key: 'admin', word: 'Admins', n: by('admin') },
    { key: 'member', word: 'Members', n: by('member') },
    { key: 'viewer', word: 'Viewers', n: by('viewer') },
    { key: 'off', word: 'Taken off', n: off.length },
  ].filter((one) => one.key === 'all' || one.n > 0)
}

/** Whether somebody is in a filter and matches what was typed. */
export function shown(person, filter, find) {
  const inFilter =
    filter === 'all'
      ? true
      : filter === 'off'
        ? !person.active
        : person.active && person.role === filter
  const words = String(find ?? '')
    .trim()
    .toLowerCase()
  if (!inFilter) return false
  if (words === '') return true
  return [person.name ?? '', person.id, person.role, ...person.linked].some((one) =>
    one.toLowerCase().includes(words),
  )
}

/** Why a role cannot be pressed, beside its segment: the first refusal of a role they do not have. */
export function roleNote(person) {
  return (
    person.roles.find((one) => one.refused !== null && one.role !== person.role)?.refused ?? null
  )
}

/** A seat in words: what is kept, and whose it is. */
export function seatLine(seat) {
  if (seat.unread !== null) return seat.unread
  return seat.kept.length > 0 ? `${seat.kept.join(', ')} · ${seat.said}` : seat.said
}

/** A Tade in words. */
export const tadeLine = (tade) => (tade.running ? 'Running' : 'Not running')

/** A device's line: what it is, when it was linked, and when a browser last logged in. */
export function deviceLine(device) {
  if (device.revoked) return `${device.kind} · revoked`
  return [
    device.kind,
    `linked ${device.linked.slice(0, 10)}`,
    device.login ? `logged in ${device.login.slice(0, 10)}` : null,
  ]
    .filter(Boolean)
    .join(' · ')
}

/**
 * One project's reach in words, with what decided it: a ✓ for start or read,
 * a – for none, the sentence, and its source as `people.yaml` says it.
 */
export function reachLine(reach) {
  const mark = reach.reaches === null ? '–' : '✓'
  const said =
    reach.reaches === 'start'
      ? `Start and steer your own work in ${reach.project}`
      : reach.reaches === 'read'
        ? `Read ${reach.project}`
        : `${reach.project} is restricted, and you are not named: ask an admin`
  const by =
    reach.locked !== null
      ? 'role'
      : reach.granted !== null
        ? `grant · ${reach.granted}`
        : reach.restricted
          ? 'grants'
          : 'role'
  return { mark, said, by }
}

/** The segment pressed for somebody on a project: their grant, `none` where a restricted project names them nowhere. */
export function reachPressed(reach) {
  if (reach.locked !== null) return null
  if (reach.granted !== null) return reach.granted
  return reach.restricted ? 'none' : null
}
