// Settings is one list, the same on a desk, a phone and a Duo: search, a setup
// card only while something is not set up, the Changed and Safety chips, then
// every row in the same shape — an icon, a title, one line of where it stands —
// in titled groups. The machine sends its groups as its page's `tabs` (each with
// its plain line, `web-plain-settings.ts`'s `plainGlance`) and its own screens as
// `screens` (Extensions, Updates); Devices and Shares say theirs from the doors
// the page already has. Nothing here knows a group by name but its icon and
// which section it sits in.
//
// Pure: a group the machine names that this file has no icon or section for is
// drawn with the plain one, under Tade itself, rather than lost
// (`test/desk-inbox.test.ts`).

/** Each row's icon, by its group id in `GROUPS` or its screen's word; another is drawn with `more`. */
const ICONS = {
  agents: 'queue',
  'talking-to-tade': 'talk',
  'away-and-notifications': 'inbox',
  projects: 'folder',
  'project-groups': 'copy',
  'this-machine': 'settings',
  'tade-itself': 'more',
  server: 'lock',
  setup: 'check',
  groups: 'copy',
  links: 'folder',
  accounts: 'person',
  devices: 'forward',
  shares: 'file',
  extensions: 'extensions',
  updates: 'play',
  appearance: 'thought',
}

/** What a machine may say a list's row is of (`ExtensionIcon`), each a symbol of the sprite. */
const LISTED = [
  'check',
  'package',
  'eye',
  'thought',
  'diff',
  'alert',
  'usage',
  'globe',
  'inbox',
  'file',
  'forward',
  'terminal',
  'edit',
]

/** The icon of a row the machine lists: the puzzle piece for a word this page does not know. */
export const listIcon = (word) => (LISTED.includes(word) ? word : 'extensions')

/** The icon a row is drawn with. */
export const iconOf = (at) => ICONS[at] ?? 'more'

/**
 * The sections, in the order every surface draws them, and the rows each holds
 * by their key: a group of `GROUPS` by its id, a place by its view, a screen by
 * its word. The most consequential first — what agents may do — and Tade's own
 * business last. What a section holds that this machine did not send is not
 * drawn; a section left with nothing is not drawn either.
 */
export const SECTIONS = [
  { key: 'work', title: 'Agents and Tade', holds: ['agents', 'talking-to-tade'] },
  {
    key: 'reach',
    title: 'Away & notifications',
    holds: ['away-and-notifications', 'devices', 'shares'],
  },
  { key: 'projects', title: 'Projects & accounts', holds: ['links', 'groups', 'accounts'] },
  { key: 'machine', title: 'This machine', holds: ['this-machine', 'setup', 'server'] },
  {
    key: 'tade',
    title: 'Tade itself',
    holds: ['extensions', 'updates', 'appearance', 'tade-itself'],
  },
]

/** The section a row's key sits in; one no section names is Tade itself's. */
export const sectionOf = (key) =>
  (SECTIONS.find((one) => one.holds.includes(key)) ?? SECTIONS.at(-1)).key

/**
 * The screens Settings' home lists as rows of its own: the machine's, each with
 * doors a row of settings has not (pairing, signing in, turning on).
 */
// Accounts is a row of its own beside Groups and Projects (`settings-home.js`'s `PLACES`), so it is not listed here.
// Setup is a row under This machine, and a card over the list only while it needs you (`setupNeeds`).
export const MACHINE_SCREENS = ['devices', 'shares', 'extensions', 'updates']

/** A group's changed count, as its line says it: nothing where none is. */
export const changedSaid = (tab) => ((tab.n ?? 0) > 0 ? String(tab.n) : '')

/** Where a chip goes: one that is on goes back to the home, so a second press lets go. */
export const chipAt = (chip) => (chip.on ? '' : chip.at)

/** A chip in words: `Changed · 24`, and the word alone where it holds none — never a nought. */
export const chipSaid = (chip) => ((chip.n ?? 0) > 0 ? `${chip.words} · ${chip.n}` : chip.words)

/** `1 device`, `3 devices`. */
const many = (n, one) => `${n} ${n === 1 ? one : `${one}s`}`

/** Devices' line, from `/api/away`: how many may open this page and how many are here now; never nought. */
export function devicesSaid(away) {
  if (away === null || away === undefined) return ''
  const paired = (away.devices ?? []).filter((one) => one.owner !== true)
  if (paired.length === 0) return 'None paired yet'
  const live = paired.filter((one) => one.live).length
  return live === 0
    ? many(paired.length, 'device')
    : `${many(paired.length, 'device')} · ${live} here now`
}

/** Shares' line, from `/api/shares`: how many links are out, or that it is off. */
export function sharesSaid(shares) {
  if (shares === null || shares === undefined) return ''
  if (shares.enabled === false) return 'Off'
  const out = (shares.shares ?? []).length
  return out === 0 ? 'No links out' : `${many(out, 'link')} out`
}

/** Accounts' line, from `/api/accounts`: who is signed in, and one that needs you first. */
export function accountsSaid(answer) {
  const all = answer?.accounts
  if (!Array.isArray(all)) return ''
  const signed = all.filter((one) => one.signedIn)
  const trouble = signed.filter((one) => one.problem !== null).length
  if (signed.length === 0) return 'None signed in'
  return trouble > 0
    ? `${many(signed.length, 'account')} · ${trouble} ${trouble === 1 ? 'needs' : 'need'} you`
    : `${many(signed.length, 'account')} signed in`
}

/**
 * What is not set up on this machine, in words, or an empty list where nothing
 * is: the one rule for the setup card over Settings. It is drawn only while
 * this says something — never because a machine was once new — and says what.
 * `away` is `/api/away`'s answer, `accounts` `/api/accounts`', `places` the
 * rail's; each null where it was not read, and then says nothing about it.
 */
export function setupNeeds(away, accounts, places) {
  const needs = []
  // `problem` is what is wrong; `cannot` is only a press refused, never how the machine stands.
  if (away?.problem) needs.push(away.problem)
  else if (away?.listening === false) needs.push('Away is not running')
  for (const one of (places ?? []).filter(
    (place) => place.kind === 'server' && place.state === 'down',
  ))
    needs.push(`${one.name} is not answering`)
  const all = accounts?.accounts
  if (Array.isArray(all)) {
    const signed = all.filter((one) => one.signedIn)
    if (signed.length === 0) needs.push('No account is signed in for agents')
    else if (signed.every((one) => one.problem !== null))
      needs.push('No account can run agents now')
  }
  return needs
}
