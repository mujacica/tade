// Settings, in a few sections rather than thirty-odd tabs: every group of
// settings the machine names (`Settings.rows`, its `tabs`) and every screen
// that is about the machine rather than the work, each in the section somebody
// would look for it in. What is not a setting — a new agent, queued work, the
// notes and chats, words in files — is where it belongs (a project, the
// conversation, Find) and is not listed here.
//
// Pure: a group the machine names that no section knows is put in `More`
// rather than lost, so a new group is never unreachable (`test/desk-settings.test.ts`).

/** The sections, in order: each one's setting groups and screens, by id. */
export const SECTIONS = [
  {
    key: 'setup',
    word: 'Set up',
    groups: [],
    screens: ['setup'],
  },
  {
    key: 'agents',
    word: 'Agents and models',
    groups: ['agents', 'models', 'task-bumps', 'orchestrator'],
    screens: ['accounts', 'templates', 'evaluations', 'finished'],
  },
  {
    key: 'work',
    word: 'Work, queue and checks',
    groups: ['queue', 'checks', 'projects', 'intake'],
    screens: ['schedules', 'proposals', 'branches', 'folders', 'intake'],
  },
  {
    key: 'reach',
    word: 'This page, devices and voice',
    groups: ['away', 'voice', 'window', 'shortcuts'],
    screens: ['devices'],
  },
  {
    key: 'tade',
    word: 'Tade itself',
    groups: ['credentials', 'extension-settings', 'telemetry', 'journal'],
    screens: ['updates', 'extensions', 'skills', 'usage'],
  },
]

/** What each group of settings holds, in a few words, for its row in the index. */
export const GROUP_SAYS = {
  agents: 'Where they work, what they commit and push, approvals',
  models: 'Which model new agents start on',
  'task-bumps': 'When running agents move up a size, and which detectors fired',
  orchestrator: 'The one you talk to: its model and account',
  queue: 'How many run at once, and when queued work starts',
  checks: 'Which checks run, and when',
  projects: 'Each project’s own answers',
  intake: 'Work that arrives from outside this machine',
  away: 'This page: pairing, the public name, notifications',
  voice: 'Speech to text, and how Tade talks back',
  window: 'How the window looks and behaves',
  shortcuts: 'The keys',
  credentials: 'The keys and tokens Tade holds for you',
  'extension-settings': 'What each extension reads',
  telemetry: 'Where Tade reports its own trouble',
  journal: 'What is kept, and for how long',
}

/** The screens that are not settings, and are found elsewhere. */
export const ELSEWHERE = ['start', 'queued', 'notes', 'chats', 'search']

/**
 * The index: each section with its links, settings groups first. `tabs` are the
 * machine's own (`{ at, words }`); `words` are the plain screens' names.
 */
export function settingsIndex(tabs, words) {
  const known = new Set(SECTIONS.flatMap((one) => one.groups))
  const group = (tab) => ({
    key: `g:${tab.at}`,
    kind: 'group',
    at: tab.at,
    name: tab.words,
    said: GROUP_SAYS[tab.at] ?? '',
  })
  const screen = (view) => ({
    key: `s:${view}`,
    kind: 'screen',
    view,
    name: words[view]?.name ?? view,
    said: words[view]?.said ?? '',
  })
  const sections = SECTIONS.map((one) => ({
    key: one.key,
    word: one.word,
    links: [
      ...one.groups.flatMap((id) => tabs.filter((tab) => tab.at === id).map(group)),
      ...one.screens.filter((view) => words[view] !== undefined).map(screen),
    ],
  }))
  const more = tabs.filter((tab) => !known.has(tab.at)).map(group)
  if (more.length > 0) sections.push({ key: 'more', word: 'More', links: more })
  return sections.filter((one) => one.links.length > 0)
}

/** The section a group of settings or a screen is in, by its id; null for none. */
export function sectionOf(id) {
  return SECTIONS.find((one) => one.groups.includes(id) || one.screens.includes(id)) ?? null
}

/** The section's name for a screen or group, or the empty string. */
export const sectionNamed = (id) => sectionOf(id)?.word ?? ''

/** The groups a section holds, as the machine named them: the tabs a group's page shows. */
export function siblingsOf(tabs, at) {
  const section = sectionOf(at)
  if (section === null)
    return tabs.filter((tab) => !SECTIONS.some((one) => one.groups.includes(tab.at)))
  return tabs.filter((tab) => section.groups.includes(tab.at))
}

/** Whether a screen or group matches what is typed: every word in its name or what it holds. */
export function linkMatches(link, typed) {
  const words = typed
    .toLowerCase()
    .split(/\s+/)
    .filter((one) => one !== '')
  const all = `${link.name} ${link.said}`.toLowerCase()
  return words.every((word) => all.includes(word))
}
