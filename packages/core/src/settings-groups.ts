import type { Setting, SettingGroup } from './settings.ts'

// The five groups Settings is found by, defined once, so the window, the away
// view, a server's desk and `tade config` all group the same rows the same way.
//
// Each group is named by the question a person has rather than by a subsystem
// (`settings-redesign.md` §4): three months of the journal had 148 of 168
// machine-wide rows never changed, and the twenty that were changed were
// looked for as "what may agents do", "what do they run on", "how do I hear
// about it" — never as "Queue" or "Journal". Today's groups (`settingsOf`'s
// ids, one per `settings-*.ts` file) are the sections inside them, so this is
// a map over what `settingsOf` builds and never a second list of rows.
//
// Pure: no `node:` import, because the away view's page reads it in a browser.

/** Where a setting is found: one of the five, the link row at the bottom, or a server's own. */
export type SettingsGroupId =
  | 'agents'
  | 'talking-to-tade'
  | 'away-and-notifications'
  | 'projects'
  | 'project-groups'
  | 'this-machine'
  | 'tade-itself'
  | 'server'

export interface SettingsGroupShown {
  id: SettingsGroupId
  title: string
  /** The question it answers, in a person's words: what its page is for. */
  question: string
  /** Today's groups it holds, by `SettingGroup.id`, in the order it draws them. */
  holds: readonly string[]
  /** Drawn as a link at the bottom rather than as a group of its own: Tade's own business. */
  link?: true
  /** Drawn only on a Tade Server or its held Tade (`settingsOf`'s `boxed`). */
  serverOnly?: true
  /**
   * Reached from its own card page rather than listed among Settings' groups:
   * Projects and the groups several share, rows of Settings' home of their own
   * (`settings-home.js`'s `PLACES`, `project-cards.js`).
   */
  menu?: true
}

/**
 * The groups, in the order every surface draws them: Agents · Talking to Tade
 * · Away & notifications · This machine · Tade itself, as the person settled
 * (28 Dec), with Groups, Projects and Accounts as Settings' own card pages. What each used to be
 * called is in `WAS`, so an older link still opens its rows.
 */
export const GROUPS: readonly SettingsGroupShown[] = [
  {
    id: 'agents',
    title: 'Agents',
    question:
      'what agents may do without you, what they run on and what they may spend; every project follows these unless its own page says otherwise',
    holds: ['agents', 'checks', 'queue', 'models', 'threads', 'task-bumps'],
  },
  {
    id: 'talking-to-tade',
    title: 'Talking to Tade',
    question: 'the one you talk to: what it runs on, how you talk to it, and what it learns',
    holds: ['orchestrator'],
  },
  {
    id: 'away-and-notifications',
    title: 'Away & notifications',
    question: 'how Tade reaches you when you are not at this window',
    holds: ['away', 'shares'],
  },
  {
    id: 'projects',
    title: 'Projects',
    question: 'what is different about this project?',
    holds: ['projects'],
    menu: true,
  },
  {
    id: 'project-groups',
    title: 'Project groups',
    question: 'what do several projects share?',
    holds: ['project-groups'],
    menu: true,
  },
  {
    id: 'this-machine',
    title: 'This machine',
    question: 'what is true of this computer?',
    holds: ['window', 'journal', 'shortcuts'],
  },
  {
    id: 'tade-itself',
    title: 'Tade itself',
    question: 'what Tade reports, and the keys and extensions it holds',
    holds: ['telemetry', 'credentials', 'extension-settings', 'opened'],
    link: true,
  },
  {
    id: 'server',
    title: 'Server',
    question: 'what a Tade Server lets its boxes and its intake do',
    holds: ['intake'],
    serverOnly: true,
  },
]

/** What a group was called before the regrouping (28 Dec), and the group that holds its rows now. */
export const WAS: Readonly<Record<string, SettingsGroupId>> = {
  'how-agents-work': 'agents',
  'models-and-money': 'agents',
  'reaching-you': 'away-and-notifications',
}

/** A group by its id now or the one it had before (`WAS`); undefined for neither. */
export function groupShown(id: string): SettingsGroupShown | undefined {
  const now = WAS[id] ?? id
  return GROUPS.find((one) => one.id === now)
}

/**
 * The rows that live somewhere other than the group their file builds: the
 * machine's own facts out of Agents and Checks, the budgets beside the models
 * they pay for, the window's notifications beside the away view's, and a
 * server's rows in its own group. By path, or a path's start followed by a dot.
 */
export const ROW_HOMES: Readonly<Record<string, SettingsGroupId>> = {
  'agents.keep_awake': 'this-machine',
  'agents.give_way': 'this-machine',
  'machine.name': 'this-machine',
  budget: 'agents',
  'checks.parallel': 'this-machine',
  'checks.suites': 'this-machine',
  'surfaces.window.notify': 'away-and-notifications',
  'surfaces.window.inbox_attention': 'away-and-notifications',
  'transcripts.keep_days': 'server',
  boxes: 'server',
}

/** Where a row of `group` is found among `GROUPS`; a group nobody placed is Tade's own. */
export function homeOf(
  group: Pick<SettingGroup, 'id'>,
  setting: Pick<Setting, 'path'>,
): SettingsGroupId {
  const parts = setting.path.split('.')
  for (let at = parts.length; at > 0; at--) {
    const home = ROW_HOMES[parts.slice(0, at).join('.')]
    if (home) return home
  }
  return GROUPS.find((one) => one.holds.includes(group.id))?.id ?? 'tade-itself'
}

/** The modifiers a number is held with to go to an agent or a project. */
export const NUMBER_MODIFIERS = ['ctrl', 'alt', 'ctrl+shift', 'ctrl+alt', 'off'] as const

/**
 * Whether a group is drawn as a page of Settings. The window's keys are not
 * (`SettingGroup.keysSheet`): they are changed on the keys sheet, F1, where
 * keys are looked for, and found there by every search.
 */
export function isAPage(group: Pick<SettingGroup, 'keysSheet'>): boolean {
  return group.keysSheet !== true
}

/**
 * One title for each setting a project can answer for itself, which the
 * machine's row and every project's row both use: the same question was
 * "What agents push" on one page and "What is pushed" on the next, and
 * "When one is red" beside "When a check is red". By the machine's path.
 */
export const SHARED_TITLES = {
  'agents.workspace': 'Where agents work',
  'agents.push': 'What agents push',
  'agents.close_when_done': 'Close agents when done',
  'agents.report_after_hours': 'Tell me when work runs past',
  'agents.pause_after_hours': 'Pause work that runs past',
  'agents.follow_up_depth': 'Follow-ups before asking me',
  'agents.no_attribution': 'No attribution',
  'budget.usd_per_day': 'Budget a day',
  'budget.tokens_per_day': 'Tokens a day',
  'checks.before': 'Checks needed before',
  'checks.on_red': 'When a check is red',
  'checks.full': 'Full run',
  'checks.ci': 'Show what CI says',
  'checks.only': 'Only these checks',
  'checks.parallel': 'Checks at once',
} as const

/**
 * Whether `path` is one of `patterns`: each a dotted path whose `*` is any one
 * part, and which also takes every path below it (`boxes` is `boxes.allow`).
 */
function among(patterns: readonly string[], path: string): boolean {
  const parts = path.split('.')
  return patterns.some((pattern) => {
    const want = pattern.split('.')
    return want.length <= parts.length && want.every((one, at) => one === '*' || one === parts[at])
  })
}

/**
 * Behind each group's `Advanced` fold: rows nobody changed in three months
 * whose default is right for nearly everybody (`settings-redesign.md` §2).
 * Never a reason to leave a row out of search.
 */
export const ADVANCED: readonly string[] = [
  'agents.compact_tokens',
  'agents.give_way',
  'agents.unattended_turns',
  'workers.routes.*.fallback',
  'workers.sizes.*.provider',
  'workers.sizes.*.account',
  'workers.swap.at',
  'workers.swap.back',
  ...[
    'repeated_failure',
    'repeats',
    'window_minutes',
    'failed_correction',
    'same_check',
    'check_failures',
    'jev_circles',
    'jev_confirmed',
    'no_progress',
    'still_turns',
    'over_time',
    'median_multiple',
    'median_samples',
    'median_min_minutes',
  ].map((key) => `workers.bump.${key}`),
  'orchestrator.compact_at',
  'orchestrator.background.most',
  'orchestrator.background.limit_minutes',
  'queue.hold_scheduled',
  'checks.full',
  'checks.parallel',
  'checks.ci',
  'surfaces.window.sidebar_width',
  'surfaces.window.strip_height',
  'surfaces.window.check_updates',
  'surfaces.window.reload_on_commit',
  'surfaces.web.port',
  'surfaces.web.trusted_hosts',
  'surfaces.web.push_key',
  'surfaces.web.apns_key',
  'surfaces.web.apns_key_id',
  'surfaces.web.apns_team_id',
  'surfaces.web.apns_topic',
  'projects.*.prepare.deadline_minutes',
  'projects.*.checks.full',
  'projects.*.checks.ci',
  'projects.*.checks.parallel',
  'groups.*.prepare.deadline_minutes',
  'groups.*.checks.full',
  'groups.*.checks.ci',
  'groups.*.checks.parallel',
  'journal.max_mb',
  'notes.keep_days',
  'disk.keep_days',
  'disk.keep_saved',
  'drivers.pty.scrollback',
  'telemetry.traces',
]

/**
 * Never hidden, even folded: what agents may do without asking, what they may
 * spend, and what leaves the machine. Each is a line on its group's summary
 * card, so its state is seen without searching for it (§3).
 */
export const SAFETY: readonly string[] = [
  'approvals.mode',
  'agents.push',
  'agents.unattended_turns',
  'checks.before',
  'checks.on_red',
  'budget',
  'projects.*.push',
  'projects.*.checks.before',
  'projects.*.checks.on_red',
  'projects.*.budget',
  'groups.*.push',
  'groups.*.checks.before',
  'groups.*.checks.on_red',
  'groups.*.budget',
  'surfaces.web.bind',
  'surfaces.web.network',
  'surfaces.web.public',
  'surfaces.web.passkey_hours',
  'surfaces.web.trusted_hosts',
  'surfaces.search.context',
  'orchestrator.learn_you',
  'telemetry.dsn',
  // A server's: what every box may reach, what its people may spend, and
  // whether somebody else's words make work there — its card's own lines.
  'boxes.allow',
  'boxes.budgets',
  'surfaces.intake.enabled',
]

/**
 * Read only by a Tade Server, so drawn only on one (`drawnHere`): its boxes,
 * its intake and how long it keeps transcripts. `mcp.server_held` is not
 * here: a linked laptop reads it too, as the end that takes what is lent.
 */
export const SERVER_ONLY: readonly string[] = ['boxes', 'surfaces.intake', 'transcripts.keep_days']

/** Every row marked `advanced`, `safety` and `serverOnly` as the tables above say. */
export function marked(groups: SettingGroup[]): SettingGroup[] {
  return groups.map((group) => ({
    ...group,
    settings: group.settings.map((setting) => {
      const advanced = among(ADVANCED, setting.path)
      const safety = among(SAFETY, setting.path)
      const serverOnly = among(SERVER_ONLY, setting.path)
      return {
        ...setting,
        ...(advanced ? { advanced } : {}),
        ...(safety ? { safety } : {}),
        ...(serverOnly ? { serverOnly } : {}),
      }
    }),
  }))
}

/**
 * The rows this Tade draws: all of them on a Tade Server or its held Tade,
 * and everywhere else none that only a server reads. A group that held only
 * a server's rows goes with them; one that was empty already — Projects, with
 * none open — stays, to say so.
 */
export function drawnHere(groups: readonly SettingGroup[], server: boolean): SettingGroup[] {
  if (server) return [...groups]
  return groups.flatMap((group) => {
    const settings = group.settings.filter((one) => !one.serverOnly)
    return settings.length === 0 && group.settings.length > 0 ? [] : [{ ...group, settings }]
  })
}

/** One of `GROUPS` with the rows it holds, today's groups as its sections. */
export interface SettingsGroupFilled extends SettingsGroupShown {
  /** Today's groups, each with only the rows that live here, and none left empty. */
  sections: SettingGroup[]
}

/**
 * What `settingsOf` built, regrouped as `GROUPS` says: every row of a page
 * (`isAPage`) exactly once, in its home, under the group it was built in. A
 * group with nothing in it is left out, so a laptop draws no Server.
 */
export function inGroups(groups: readonly SettingGroup[]): SettingsGroupFilled[] {
  return GROUPS.map((shown) => {
    const sections: SettingGroup[] = []
    const add = (group: SettingGroup, settings: Setting[]) => {
      if (settings.length === 0 || !isAPage(group)) return
      const already = sections.find((one) => one.id === group.id)
      if (already) already.settings.push(...settings)
      else sections.push({ ...group, settings })
    }
    // Its own groups first, in its order; then rows moved in from elsewhere.
    for (const id of shown.holds)
      for (const group of groups.filter((one) => one.id === id))
        add(
          group,
          group.settings.filter((row) => homeOf(group, row) === shown.id),
        )
    for (const group of groups.filter((one) => !shown.holds.includes(one.id)))
      add(
        group,
        group.settings.filter((row) => homeOf(group, row) === shown.id),
      )
    return { ...shown, sections }
  }).filter((one) => one.sections.length > 0)
}
