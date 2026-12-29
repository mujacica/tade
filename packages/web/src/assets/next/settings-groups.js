// Settings is found by the five questions `@tade/core`'s `GROUPS` names, the
// same on every surface. The machine sends them as its page's `tabs`, each
// with its question, its state at a glance and how many of its rows are
// changed, so nothing here knows a group by name but its icon. What is not a
// setting — usage, automations, proposals, branches — is a screen of its own, in the drawer (`DRAWER_SCREENS`).
//
// Pure: a group the machine names that this file has no icon for is drawn
// with the plain one rather than lost (`test/desk-inbox.test.ts`).

/** Each group's icon, by its id in `GROUPS`; another is drawn with `more`. */
const ICONS = {
  agents: 'queue',
  'talking-to-tade': 'talk',
  'away-and-notifications': 'inbox',
  projects: 'folder',
  'project-groups': 'copy',
  'this-machine': 'settings',
  'tade-itself': 'more',
  server: 'lock',
}

/** The icon a group is drawn with. */
export const iconOf = (at) => ICONS[at] ?? 'more'

/**
 * The screens Settings' home links to under the groups: the machine's own,
 * each with doors a row of settings has not (pairing, signing in, turning on).
 */
// Accounts is a row of its own beside Groups and Projects (`settings-home.js`'s `PLACES`), so it is not listed here.
// Setup is the banner at the top of Settings' home (`settings-home.js`), so it is not listed here either.
export const MACHINE_SCREENS = ['devices', 'shares', 'extensions', 'updates']

/** A group's changed count, as its line says it: nothing where none is. */
export const changedSaid = (tab) => ((tab.n ?? 0) > 0 ? String(tab.n) : '')

/** Where a chip goes: one that is on goes back to the home, so a second press lets go. */
export const chipAt = (chip) => (chip.on ? '' : chip.at)

/** A chip in words: `Changed · 24`. */
export const chipSaid = (chip) => `${chip.words} · ${chip.n ?? 0}`
