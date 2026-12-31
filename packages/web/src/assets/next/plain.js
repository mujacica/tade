// The plain screens' own rules, with nothing of the page in them: which there
// are, where each is asked for, and what a press sends (`plain.ts`).

/** Every plain screen, by its word in the address, with what Find says of it. */
export const PLAIN_WORDS = {
  settings: { name: 'Settings', said: 'Every setting, and a search over them' },
  setup: {
    name: 'Set up',
    said: 'This machine, its Servers, its models and apps: what works, and what is next',
  },
  usage: {
    name: 'Usage and money',
    said: 'What the agents used, what it cost and the plan limits',
  },
  start: { name: 'New agent', said: 'Start one in a project, in your own words' },
  queued: { name: 'Queued work', said: 'What each piece is told and waits for, to change' },
  search: { name: 'Search in files', said: 'Words in a project’s files' },
  groups: {
    name: 'Groups',
    said: 'Projects that belong together, their accounts and their own Tade',
  },
  links: {
    name: 'Projects',
    said: 'Which accounts each project runs on, and adding or removing one',
  },
  accounts: {
    name: 'Accounts',
    said: 'Who agents and Tade run as, and what each has left or spent',
  },
  devices: { name: 'Devices', said: 'What may open this page, pairing and notifications' },
  shares: { name: 'Shares', said: 'The links you handed out: read-only or not, and revoke' },
  notes: { name: 'Notes', said: 'What you told Tade to remember' },
  extensions: {
    name: 'Extensions',
    said: 'Extensions and tool servers: what is on, and what needs you',
  },
  updates: { name: 'Updates', said: 'What Tade runs, and what is newer' },
  chats: { name: 'Chats', said: 'Other chats: open, closed, and brought back' },
  folders: { name: 'Open or close a project', said: 'A folder on this machine, as a project' },
  intake: { name: 'Requests from outside', said: 'To read: they are approved at the server' },
  finished: { name: 'Finished agents', said: 'Close every one that has finished' },
}

export const PLAIN_VIEWS = Object.keys(PLAIN_WORDS)

/** Where one is read. */
export function plainPath(page, { at = '', find = '', from = '0' } = {}) {
  const query = new URLSearchParams()
  if (at !== '') query.set('at', at)
  if (find !== '') query.set('find', find)
  if (from !== '0') query.set('from', from)
  const said = query.toString()
  return `/api/plain/${page}${said === '' ? '' : `?${said}`}`
}

/** What one press sends: its verb's own fields, with what was filled in. */
export function bodyOf(press, filled, key, rev) {
  const said = { ...press.typed, ...filled, was: press.was, key, rev }
  return press.about === '' ? { ...said, machine: 'here' } : { ...said, project: press.about }
}

/** What is filled in, and what is still missing, by the fields' own names. */
export function filledIn(asks, values) {
  const filled = {}
  const missing = []
  for (const ask of asks) {
    const value = values[ask.name] ?? ask.value
    if (!ask.empty && value.trim() === '') missing.push(ask.label)
    filled[ask.name] = value
  }
  return { filled, missing }
}

/**
 * Why there is nothing, in words: which page, where its machine has no door for it,
 * so the line says what could not be read rather than standing alone.
 */
export function plainWhy(why, page = '') {
  const name = PLAIN_WORDS[page]?.name.toLowerCase() ?? 'this'
  if (why === 'off') return `This machine’s Tade does not offer ${name} to this page.`
  if (why === 'early') return 'It is still being read. Try again in a moment.'
  if (why === 'trouble') return 'It could not be read.'
  return why
}
