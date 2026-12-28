// The server desk's Settings, in words: what a row is now, what its choices
// are called, what a page's summary card and its list line say, and who may
// change a row. Pure, with no import, so the page (`settings-view.js`), Intake's
// Sources (`intake-view.js`) and a test read the same functions.
//
// The rows are `/v1/settings`' (`settings.ts`): `groups` as `settingsOf` builds
// them and `pages` as every surface groups them (`GROUPS`), each a heading's
// paths into `groups`.

/** What a row is now, in words: its value, or that nothing is set and what that means. */
export function nowSaid(row) {
  if (row.secret) return row.set ? 'set' : 'not set'
  if (row.value !== '') return row.value
  return row.fallback === '' ? 'not set' : `not set — ${row.fallback}`
}

/** What a switch is called on and off. */
const flagSaid = (row, value) =>
  value === 'true' ? (row.type.words?.on ?? 'on') : (row.type.words?.off ?? 'off')

/** What a row is now in a list, short: its value, or what happens with none set. */
export function valueSaid(row) {
  if (row.secret) return row.set ? 'set' : 'not set'
  // A fallback is written for a person, and may go on: its first clause is what it is.
  const now = row.value !== '' ? row.value : row.fallback.split(/[,;(]| — /)[0].trim()
  if (now === '') return 'not set'
  if (row.type.kind === 'flag') return flagSaid(row, now)
  if (row.type.kind === 'number' && row.value !== '' && row.type.unit)
    return `${now} ${row.type.unit}`
  return now
}

/** The choices a row is offered from, `''` meaning unset; null for a row that is typed. */
export function choicesOf(row) {
  if (row.secret) return null
  if (row.type.kind === 'choice') {
    const options = [...row.type.options]
    return options.includes('') ? options : ['', ...options]
  }
  if (row.type.kind === 'flag') return ['', 'true', 'false']
  return null
}

/** What a choice is called in its list. */
export function choiceSaid(row, option) {
  if (option === '' && row.answered) return `as ${row.answered.under} says (${row.fallback})`
  if (option === '') return row.fallback === '' ? 'unset' : `unset (${row.fallback})`
  if (row.type.kind === 'flag') return flagSaid(row, option)
  const about = row.type.about?.[option]
  return about?.label ?? option
}

/** Every row by its path, and the group it was built in. */
export function rowsByPath(groups) {
  const by = new Map()
  for (const group of groups ?? [])
    for (const row of group.settings) if (!by.has(row.path)) by.set(row.path, { group, row })
  return by
}

/**
 * One page with its rows filled in: each heading's everyday rows and its
 * Advanced ones apart, and the safety rows the summary card states.
 */
export function pageRows(page, by) {
  const sections = page.sections.map((section) => {
    const rows = section.paths.map((path) => by.get(path)?.row).filter(Boolean)
    return {
      ...section,
      rows: rows.filter((row) => !row.advanced),
      folded: rows.filter((row) => row.advanced),
    }
  })
  const all = sections.flatMap((section) => [...section.rows, ...section.folded])
  return {
    sections: sections.filter((section) => section.rows.length > 0),
    advanced: sections.flatMap((section) => section.folded),
    all,
    changed: all.filter((row) => row.changed),
    safety: all.filter((row) => row.safety),
  }
}

/**
 * The summary card's lines: every safety row, then what is changed, at most
 * `most`. A safety row is never cut for a changed one: what guards agents and
 * what leaves the server is seen without searching (settings redesign §3).
 */
export function summaryOf(filled, most = 4) {
  const lines = [...filled.safety]
  for (const row of filled.changed) if (!lines.includes(row)) lines.push(row)
  const kept =
    lines.length <= most ? lines : [...filled.safety, ...lines.slice(filled.safety.length)]
  return kept.slice(0, Math.max(most, filled.safety.length))
}

/** A page's line in the list: a few of its card's rows as `title value`. */
export function lineOf(filled) {
  const rows = summaryOf(filled, 3).slice(0, 3)
  if (rows.length === 0) return `${filled.all.length} setting${filled.all.length === 1 ? '' : 's'}`
  return rows.map((row) => `${row.title.toLowerCase()} ${valueSaid(row)}`).join(' · ')
}

/** What a reach is called on a row's detail, and in its pill. */
export const REACH_WORDS = {
  open: { pill: 'Tade may change it', said: 'Tade may change it when asked' },
  asked: {
    pill: 'Your words',
    said: 'Tade may change it only on your own words naming it',
  },
  never: { pill: 'Never Tade', said: 'Never Tade, whoever asks' },
}

/** Who may change a row, in a sentence: the desk's people first, then the orchestrator's reach. */
export function whoMaySaid(row) {
  const words = REACH_WORDS[row.reach?.reach] ?? REACH_WORDS.asked
  const because = row.reach?.because ? `: ${row.reach.because}` : ''
  return `Whoever may change the server’s settings, signed in with a passkey. ${words.said}${because}.`
}

/** One change from a row's history, in words. */
export function changeSaid(change) {
  const who = change.actor ? `${change.by} (${change.actor})` : change.by
  const what = `${change.was || 'not set'} → ${change.now || 'not set'}`
  const said = change.said ? ` — “${change.said}”` : ''
  return `${change.at.slice(0, 16).replace('T', ' ')} · ${who} · ${what}${said}`
}

/**
 * The desk's own pages a search can find beside the rows: a list of people,
 * grants or requests is a page, not a row. Each `view` is the sidebar's.
 */
export const DESK_PAGES = [
  {
    view: 'intake',
    title: 'Intake',
    means: 'requests from outside, and each source’s grant',
    words: 'intake requests outside source sources github linear issue grant accept',
  },
  {
    view: 'grants',
    title: 'Grants',
    means: 'who may read or start work in each project, and each channel',
    words: 'grants grant who may project projects channel channels access start read permission',
  },
  {
    view: 'people',
    title: 'People',
    means: 'who uses the server, their role, and inviting somebody',
    words:
      'people person persons user users invite invites role roles member owner admin viewer team',
  },
  {
    view: 'nodes',
    title: 'Boxes & nodes',
    means: 'the nodes, and what runs in each box now',
    words: 'boxes box nodes node fleet drain environment environments machine',
  },
]

/** The desk's pages a search's words find: every one with a word of `stems` in it. */
export function pagesFound(stems, pages = DESK_PAGES) {
  if (stems.length === 0) return []
  return pages.filter((page) => {
    const text = `${page.title} ${page.means} ${page.words}`.toLowerCase()
    return stems.some((stem) => text.includes(stem))
  })
}
