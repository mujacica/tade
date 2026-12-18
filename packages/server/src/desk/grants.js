// The server desk's Grants, sorted out of what `GET /v1/grants` answers
// (`desk-grants.ts`): a line for each project and channel in the list, a note
// beside each person on a project, and a channel's projects as a person types
// them.
//
// **Nothing here decides who may do what.** Each person carries the server's
// `reaches` (`levelIn`) and what a press may set them to (`levels`); a project
// says whether it is restricted and what that means. This only puts those in
// the words of a row, and reads a list somebody typed.
//
// Pure: no DOM, no clock, no import (`test/desk-grants.test.ts`).

/** What a level is called on its segment. */
export const LEVEL_WORDS = { none: 'None', read: 'Read', start: 'Start' }

/** The people a project names, of those using the server now. */
export const namedOn = (project) => project.people.filter((one) => one.granted !== null)

/** A project's line in the list: restricted or open, and to how many. */
export function projectLine(project) {
  if (!project.restricted) return 'Open: everybody, by their role'
  const named = namedOn(project).length
  const parts = [
    'Restricted',
    named === 0 ? 'only the owner and admins' : `${named} ${named === 1 ? 'person' : 'people'}`,
  ]
  if (project.channels.length > 0)
    parts.push(
      `${project.channels.length} ${project.channels.length === 1 ? 'channel' : 'channels'}`,
    )
  return parts.join(' · ')
}

/** A channel's line in the list: the projects work begun there may go in. */
export const channelLine = (channel) =>
  channel.projects.length > 0
    ? `Starts work in ${channel.projects.join(', ')}`
    : 'Starts work in no project'

/** The segment pressed for a person: their grant, `none` where a restricted project names them nowhere, and none pressed where they reach by role. */
export function pressedOf(person, project) {
  if (person.locked !== null) return null
  if (person.granted !== null) return person.granted
  return project.restricted ? 'none' : null
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** The day a moment the server wrote fell on, as `2 Dec` (UTC, so every reader says the same day); the moment itself where it is none. */
export function daySaid(at) {
  const when = new Date(at)
  if (Number.isNaN(when.getTime())) return String(at ?? '')
  return `${when.getUTCDate()} ${MONTHS[when.getUTCMonth()]}`
}

/** A who-and-when (`GrantSince`) as `2 Dec · by you`. */
export const whenSaid = (since) => `${daySaid(since.at)} · by ${since.yours ? 'you' : since.who}`

/** When a grant came to be and who made it so: `since 2 Dec · by you`. */
export const sinceSaid = (since) => `since ${whenSaid(since)}`

/** The note beside a person on a project: how they reach it, in a few words. */
export function personNote(person, project) {
  if (person.locked !== null) return person.locked
  const reaches = person.reaches === null ? 'nothing' : person.reaches
  if (!person.levels.includes('start') && person.granted !== null)
    return `a ${person.role} only reads`
  if (person.granted !== null && person.since) return sinceSaid(person.since)
  if (person.granted !== null) return `named · ${reaches}`
  return project.restricted ? 'not named' : `by role · ${reaches}`
}

/**
 * A channel's projects as a person typed them — names split on commas and
 * spaces, each once, in the order typed. The server checks each name; this
 * only splits.
 */
export const projectsTyped = (text) => [
  ...new Set(
    String(text ?? '')
      .split(/[\s,]+/)
      .filter(Boolean),
  ),
]

/** Who somebody is in a few words: their name, `owner` for an owner people.yaml names not, or their id. */
export const calledOf = (person) => person.name ?? (person.role === 'owner' ? 'owner' : person.id)

/** A person's name as a picker says it: their name and role, or their id. */
export const whoSaid = (person) =>
  person.name
    ? `${person.name} · ${person.role} (${person.id})`
    : person.role === 'owner'
      ? `owner (${person.id})`
      : `${person.id} · ${person.role}`

/** The address Could … start here? reads, for a person, a project and a channel or none. */
export function couldPath(user, project, channel) {
  const query = new URLSearchParams({ user, project })
  const where = String(channel ?? '').trim()
  if (where !== '') query.set('channel', where)
  return `/v1/grants/could?${query}`
}
