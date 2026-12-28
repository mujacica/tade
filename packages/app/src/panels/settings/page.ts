import type { Setting, SettingGroup } from '@tade/core'
import {
  changedRows,
  GROUPS,
  groupShown,
  inGroups,
  machinePathOf,
  projectKeyOf,
  projectRowsOf,
  type SettingsGroupFilled,
  settingsSearched,
} from '@tade/core/pure'

// What a page of Settings is, as a list the keyboard walks: the settings of
// one of the five groups (settings redesign §4), its `Advanced · n` fold, and
// under a search the one more thing a search can offer — asking Tade. Pure:
// the panel's state and the groups in, the page's items out, so the drawing
// and the keys walk exactly the same list.

/** The accounts agents run as: a page of its own, under Models & money. */
export const ACCOUNTS = 'accounts'
/**
 * Keeping what Tade runs current: the programs it shells out to, and Tade
 * itself. A page of its own, under Tade itself, because none of it is a value
 * in a config file.
 */
export const UPDATES = 'updates'
/** The link row at the bottom of the side: what Tade reports, and the keys it holds. */
export const TADE_ITSELF = 'tade-itself'

/** Where a page that is not a group is found from. */
const UNDER: Readonly<Record<string, string>> = {
  [ACCOUNTS]: 'agents',
  [UPDATES]: TADE_ITSELF,
}

/**
 * The page somebody asked for: one of the groups, Accounts or Updates — or,
 * named by one of the groups it used to be (`voice`, `away`, `intake`), the
 * group that holds it now, so every door into Settings that names a page by
 * its old name still opens on that page's rows.
 */
export function pageOf(category: string): string {
  if (category in UNDER || GROUPS.some((group) => group.id === category)) return category
  // A group's name before the regrouping opens the group that holds its rows now.
  const was = groupShown(category)
  if (was) return was.id
  // Budgets were a page of their own, beside the models they pay for now.
  if (category === 'budgets') return 'agents'
  return GROUPS.find((group) => group.holds.includes(category))?.id ?? GROUPS[0]?.id ?? ''
}

/** The side's row a page is marked under: its own, or the group it is reached from. */
export function sideOf(category: string): string {
  return UNDER[category] ?? category
}

/**
 * The groups as pages, in order, with the link row last, and none left empty —
 * but Projects, which with none open is still a page, to say so.
 */
export function pagesOf(groups: readonly SettingGroup[]): SettingsGroupFilled[] {
  const pages = inGroups(groups)
  const projects = groups.find((one) => one.id === 'projects' && one.scoped !== undefined)
  const shown = GROUPS.find((one) => one.id === 'projects')
  if (!projects || !shown || pages.some((one) => one.id === 'projects')) return pages
  const at = pages.findIndex(
    (one) => GROUPS.indexOf(GROUPS.find((g) => g.id === one.id) ?? shown) > GROUPS.indexOf(shown),
  )
  const page = { ...shown, sections: [projects] }
  return at < 0 ? [...pages, page] : [...pages.slice(0, at), page, ...pages.slice(at)]
}

/**
 * How a page heads the groups it holds, and in what order, where a group's own
 * title would not say it there: the budgets are `Agents` where they were
 * built, and `Budgets` beside the models they pay for. Null is no heading —
 * the page's own title says it. A group nobody names here is headed by its title.
 */
const SECTIONS: Readonly<Record<string, readonly (readonly [string, string | null])[]>> = {
  agents: [
    ['agents', null],
    ['models', 'Models'],
    ['checks', 'Checks'],
    ['queue', 'Queue'],
    ['task-bumps', 'Task size bumps'],
  ],
  'talking-to-tade': [
    ['orchestrator', null],
    ['voice', 'Voice'],
  ],
  'away-and-notifications': [
    ['window', 'Notifications'],
    ['away', null],
    ['shares', 'Shares'],
  ],
  'this-machine': [
    ['agents', null],
    ['checks', null],
    ['window', null],
    ['journal', 'Disk & keeping'],
  ],
  'tade-itself': [
    ['telemetry', null],
    ['credentials', 'Keys and tokens'],
    ['extension-settings', 'Extensions'],
  ],
}

/** A page's sections in the order it draws them, each with the heading it is drawn under. */
function sectionsOf(
  page: SettingsGroupFilled,
): { section: SettingGroup; heading: string | null }[] {
  const named = SECTIONS[page.id] ?? []
  const order = (id: string) => {
    const at = named.findIndex(([one]) => one === id)
    return at < 0 ? named.length : at
  }
  return [...page.sections]
    .sort((a, b) => order(a.id) - order(b.id))
    .map((section, at) => {
      const said = named.find(([one]) => one === section.id)
      return { section, heading: said ? said[1] : at === 0 ? null : section.title }
    })
}

/** One page's rows and sections; null for a page that is not a group or has nothing. */
export function pageGroup(
  category: string,
  groups: readonly SettingGroup[],
): SettingsGroupFilled | null {
  return pagesOf(groups).find((one) => one.id === category) ?? null
}

/** Whether the panel is on the page that holds `section` (`away`, `intake`), unsearched and unfiltered. */
export function onSection(
  panel: { category: string; search: string; changed?: boolean; detail?: string | null },
  section: string,
): boolean {
  if (panel.search !== '' || panel.changed === true || (panel.detail ?? null) !== null) return false
  return panel.category === pageOf(section)
}

/** One thing on a page the keyboard can be on. */
export type PageItem =
  | {
      kind: 'setting'
      setting: Setting
      /** The section it starts, drawn above it; null where it carries on the one above. */
      heading: string | null
    }
  | {
      /** `Advanced · n`: the rows nobody needs to read past, folded. */
      kind: 'fold'
      count: number
      open: boolean
      /** A few of their names, said beside it while it is shut. */
      names: string
    }
  /** Under a search, found or not: the orchestrator reads every setting and says which. */
  | { kind: 'ask'; none: boolean }
  /** A page of its own reached from this one: Accounts from Models & money, Updates from Tade itself. */
  | { kind: 'link'; to: string; title: string }

/** What a page needs of the panel to say what is on it. */
export interface PageAsk {
  category: string
  search: string
  scope: string
  changed: boolean
  advanced: boolean
  detail: string | null
}

/**
 * Everything on the page as it stands, in the order it is drawn and walked:
 * one setting's detail, what a search found, every changed row, or a group's
 * page — its everyday rows, then its fold, then what the fold holds.
 */
export function pageItems(panel: PageAsk, groups: readonly SettingGroup[]): PageItem[] {
  const plain = (setting: Setting): PageItem => ({ kind: 'setting', setting, heading: null })
  if (panel.detail !== null) return detailRows(panel.detail, groups).map(plain)
  if (panel.search.trim() !== '') {
    // Ranked, best first, and a setting in two groups once (`settingsSearched`).
    const found = settingsSearched(groups, panel.search).map(({ setting }) => plain(setting))
    return [...found, { kind: 'ask', none: found.length === 0 }]
  }
  if (panel.changed) return changedRows(pagesOf(groups)).map(plain)
  if (panel.category === ACCOUNTS || panel.category === UPDATES) return []
  const links = LINKS.filter((one) => UNDER[one.to] === panel.category)
  const page = pageGroup(panel.category, groups)
  if (!page) return links
  const scope = scopeOfPage(panel.scope, page)
  const everyday: PageItem[] = []
  const folded: PageItem[] = []
  let lastEveryday: string | null = null
  let lastFolded: string | null = null
  for (const { section, heading } of sectionsOf(page)) {
    const rows = section.settings.filter(
      (one) => one.scope === undefined || scope === null || one.scope === scope,
    )
    for (const setting of rows) {
      // A heading where the kind of row changes, said once, and never twice
      // in a row for two groups drawn under one (`null`).
      if (setting.advanced) {
        const said = heading ?? page.title
        folded.push({ kind: 'setting', setting, heading: said === lastFolded ? null : said })
        lastFolded = said
      } else {
        const said = heading === lastEveryday ? null : heading
        everyday.push({ kind: 'setting', setting, heading: said })
        if (heading !== null) lastEveryday = heading
      }
    }
  }
  if (folded.length === 0) return [...links, ...everyday]
  const names = folded
    .slice(0, 4)
    .map((one) => (one.kind === 'setting' ? one.setting.title.toLowerCase() : ''))
    .join(', ')
  const fold: PageItem = {
    kind: 'fold',
    count: folded.length,
    open: panel.advanced,
    names: folded.length > 4 ? `${names}…` : names,
  }
  return [...links, ...everyday, fold, ...(panel.advanced ? folded : [])]
}

/** The pages reached from a group's page, at its top. */
const LINKS: readonly { kind: 'link'; to: string; title: string }[] = [
  { kind: 'link', to: ACCOUNTS, title: 'Accounts' },
  { kind: 'link', to: UPDATES, title: 'Updates' },
]

/** The settings of a page, without its fold or its offer: what a write or a copy looks a row up in. */
export function pageSettings(panel: PageAsk, groups: readonly SettingGroup[]): Setting[] {
  return pageItems(panel, groups).flatMap((one) => (one.kind === 'setting' ? [one.setting] : []))
}

/** The scope a page with a selector is on, or null for a page with none. */
function scopeOfPage(chosen: string, page: SettingsGroupFilled): string | null {
  const scopes = page.sections.find((one) => one.scoped)?.scoped?.scopes
  if (!scopes) return null
  return scopes.some((one) => one.id === chosen) ? chosen : (scopes[0]?.id ?? null)
}

/**
 * One setting's detail: the setting, and — for one a project can answer for
 * itself — every project's own answer under the machine's, so the override is
 * drawn beside the value it overrides rather than on a second page of its own.
 */
export function detailRows(path: string, groups: readonly SettingGroup[]): Setting[] {
  const all = groups.flatMap((group) => group.settings)
  const setting = all.find((one) => one.path === path)
  if (!setting) return []
  const machine = machinePathOf(setting) ?? setting.path
  if (projectKeyOf(machine) === null) return [setting]
  const base = all.find((one) => one.path === machine)
  return [...(base ? [base] : []), ...projectRowsOf(machine, groups)]
}
