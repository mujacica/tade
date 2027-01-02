import { threadAgentOf } from '@tade/core/pure'
import { type AppState, threadTypedInto } from './model.ts'
import { talkingTo } from './talk-tab.ts'

// The commands you can type, and what a typed line is.
//
// Its own file because it is its own subject: `model.ts` is what the window
// should *show*, and this is the small grammar of what you can ask it for —
// the list, whether each can be done now, how a line splits into a verb and
// what it is for, and whether a line is a command at all. It came out when
// `model.ts` reached the size a file is allowed to be, and the cut is where
// the subjects already differed rather than wherever the line fell.
//
// Pure, like `model.ts`: a state in, a list out.

export interface Action {
  name: string
  about: string
  /** False when it cannot be done right now, with `about` saying why. */
  ready: boolean
  /**
   * A skill of the conversation the line goes to (`wire/slash-skills.ts`):
   * sent with the words, as the web sends one, rather than carried out here.
   * Listed after the commands, so a letter or two still finds those first.
   */
  skill?: true
}

/**
 * The slash commands, and whether each one can be done at the moment.
 *
 * Listed rather than hidden when they cannot: a menu that changes shape as
 * you work is one you have to re-read every time, and "no agent is running
 * here" is more use than an option that silently is not there.
 */
export function actions(state: AppState): Action[] {
  const focused = state.panes.find((pane) => pane.task === state.focused)
  const running = state.panes.filter((pane) => pane.lane !== null)
  // Typed in a channel's or a thread's box, a command is this machine's whatever tab is below.
  const there = state.typingIn === null ? talkingTo(state) : null
  const open = threadTypedInto(state)
  const topic = open !== null && threadAgentOf(open) !== null ? open : null
  return [...windowActions(state, focused, running, there, topic), ...threadActions(state, topic)]
}

/**
 * The commands about the thread open in the Threads place (THREADS.md §3.3):
 * each the act its button is (`wire/threads.ts`), so a command and a press
 * write the one journal line, and none is ever a sentence for the model.
 * Listed after the window's own, so a letter or two still finds those first.
 */
function threadActions(state: AppState, topic: string | null): Action[] {
  const { place, thread } = state.threads
  const inPlace = state.side === 'threads'
  const onThread = inPlace && thread !== null
  const onEither = inPlace && (thread !== null || place !== null)
  const onTopic = topic !== null
  const noThread = 'open a thread in Threads first'
  const nothing = 'open a thread or a place in Threads first'
  return [
    {
      name: '/task',
      about: onThread ? 'a new agent whose thread is this one: /task what it should do' : noThread,
      ready: onThread,
    },
    {
      name: '/agent',
      about: onTopic
        ? 'start or bring back this topic’s agent: /agent what it should do'
        : 'open a topic in Threads first',
      ready: onTopic,
    },
    {
      name: '/link',
      about: onThread
        ? 'show this thread in a place, or link it: /link #releases · /link pr 612'
        : noThread,
      ready: onThread,
    },
    {
      name: '/move',
      about: onThread ? 'give this topic another home: /move #releases' : noThread,
      ready: onThread,
    },
    {
      name: '/summary',
      about: onThread ? 'ask the orchestrator to sum this thread up, beside its words' : noThread,
      ready: onThread,
    },
    {
      name: '/pin',
      about: onEither ? 'pin it to the top of Threads, or unpin it' : nothing,
      ready: onEither,
    },
    {
      name: '/mute',
      about: onEither ? 'mute it, or unmute it: its questions still reach the Inbox' : nothing,
      ready: onEither,
    },
    {
      name: '/notify',
      about: onThread
        ? 'when it tells you a reply came: /notify all · /notify asks · /notify off'
        : noThread,
      ready: onThread,
    },
    {
      name: '/fresh',
      about: onTopic
        ? 'start this topic’s agent over, told only the thread: its old conversation is kept'
        : 'open a topic in Threads first',
      ready: onTopic,
    },
    {
      name: '/rename',
      about: onEither ? 'name it: /rename what it is called' : nothing,
      ready: onEither,
    },
    {
      name: '/archive',
      about: onEither ? 'out of the list, still found by search' : nothing,
      ready: onEither,
    },
    {
      name: '/channel',
      about: 'a new channel, a place that is no project’s: /channel releases',
      ready: true,
    },
    // Only where there is somebody to give it to: with one orchestrator every channel is Tade's.
    ...(state.threads.owned
      ? [
          {
            name: '/owner',
            about: onEither
              ? 'whose this channel is, and so who answers in it: /owner northwind'
              : nothing,
            ready: onEither,
          },
        ]
      : []),
    {
      name: '/every',
      about: onEither
        ? 'an automation posting here: /every fri 16:00 summarise merged PRs'
        : nothing,
      ready: onEither,
    },
    {
      name: '/watch',
      about: onEither
        ? 'a watch telling you here what it finds: /watch sentry.new-errors'
        : nothing,
      ready: onEither,
    },
  ]
}

/**
 * The commands a line typed in one thread may be, from a device (`Threads.commandFrom`), in the
 * words the window's own list says them: what the page's `/` lists after a thread's skills. Only
 * those that can be done in that thread — `/agent` and `/fresh` in a topic, `/owner` where there
 * are several orchestrators — so the list never offers what would be refused.
 */
export function threadCommandsFor(
  thread: string,
  owned: boolean,
): { word: string; about: string }[] {
  const state = {
    side: 'threads',
    threads: { place: null, thread, owned },
  } as unknown as AppState
  const topic = threadAgentOf(thread) !== null ? thread : null
  return threadActions(state, topic)
    .filter((one) => one.ready)
    .map((one) => ({ word: one.name.slice(1), about: one.about }))
}

const DAY_WORDS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const

/**
 * What `/every` and its button were told (THREADS.md §3.3): when — a length
 * (`30m`, `2h`, `1d`), or `day`, `weekday`, `month` or days of the week
 * (`fri`, `mon,thu`), then times of day (`09:00`, `9:00,17:30`) — then what
 * the orchestrator is asked each time. Null where either is missing, so the
 * line says how it goes rather than guessing a rule.
 */
export function everyOf(text: string): {
  when: { every: string; times?: string[]; on?: string[] }
  what: string
} | null {
  const words = text.trim().split(/\s+/).filter(Boolean)
  const first = (words[0] ?? '').toLowerCase()
  let when: { every: string; times?: string[]; on?: string[] }
  if (/^\d+\s*(m|min|h|d)$/.test(first)) when = { every: first }
  else if (first === 'day' || first === 'weekday' || first === 'month') when = { every: first }
  else {
    const days = first.split(',').map((one) => one.slice(0, 3))
    if (days.length === 0 || !days.every((one) => (DAY_WORDS as readonly string[]).includes(one)))
      return null
    when = { every: 'week', on: days }
  }
  let rest = words.slice(1)
  const times = (rest[0] ?? '').split(',').filter((one) => /^\d{1,2}:\d{2}$/.test(one))
  if (times.length > 0 && !/^\d+\s*(m|min|h|d)$/.test(first)) {
    when = { ...when, times: times.map((one) => one.padStart(5, '0')) }
    rest = rest.slice(1)
  }
  const what = rest.join(' ').trim()
  return what === '' ? null : { when, what }
}

/** What a schedule made from a line is called: its first few words, as far as a name goes. */
export function automationName(what: string): string {
  const words = what.trim().split(/\s+/).slice(0, 6).join(' ')
  const name = words.length > 48 ? `${words.slice(0, 47).trimEnd()}…` : words
  return name.charAt(0).toUpperCase() + name.slice(1)
}

function windowActions(
  state: AppState,
  focused: AppState['panes'][number] | undefined,
  running: AppState['panes'],
  there: string | null,
  topic: string | null,
): Action[] {
  return [
    {
      name: '/new',
      about: focused
        ? `a new agent beside ${focused.name}: /new what it should do`
        : 'a new agent: /new what it should do',
      ready: true,
    },
    {
      name: '/stop',
      about:
        topic !== null
          ? 'stop this topic’s agent; the thread and its conversation stay'
          : running.length > 0
            ? 'stop an agent, keeping its work'
            : 'nothing is running',
      ready: topic !== null || running.length > 0,
    },
    {
      name: '/open',
      about: state.panes.length > 0 ? 'go to an agent: /open name' : 'no agents yet',
      ready: state.panes.length > 0,
    },
    { name: '/project', about: 'add a git repository Tade can work in', ready: true },
    { name: '/settings', about: 'see and change what Tade has been told', ready: true },
    { name: '/setup', about: 'what the first run did not ask about', ready: true },
    {
      // The orchestrator's harness runs headless, where its own commands never
      // arrive: this is its sign-in, here (`Machine.logIn`). A linked server's
      // orchestrator is signed in on the server, never over `tade/1`.
      name: '/login',
      about:
        there === null
          ? "sign the orchestrator in: its harness's own sign-in, in a terminal here"
          : `${there}'s orchestrator is signed in on ${there}`,
      ready: there === null,
    },
    { name: '/away', about: 'pair a phone, and see which devices are let in', ready: true },
    {
      name: '/plans',
      about: 'every plan, what wants you in each and how far along it is: /plans name for one',
      ready: true,
    },
    {
      name: '/threads',
      about: 'one conversation per subject, in your channels, every project’s — /threads #releases',
      ready: true,
    },
    {
      name: '/todos',
      about: 'everything that was asked for and how far it got; space confirms one',
      ready: true,
    },
    {
      name: '/documents',
      about: 'what the agents of this project wrote: plans, audits, research',
      ready: true,
    },
    {
      name: '/decisions',
      about: 'what waits on you — questions, approvals, documents, proposals — and who answered',
      ready: true,
    },
    { name: '/help', about: 'what the keys do', ready: true },
    { name: '/quit', about: 'close the window; agents carry on if they can', ready: true },
  ]
}

/**
 * A typed command line: the word, and whatever was said after it.
 *
 * Most commands take the rest of the line as what they are for — `/new fix
 * the double charge` is a whole piece of work, said in one go — so the two are split
 * once, here, rather than by each caller guessing.
 */
export function parseCommand(typed: string): { name: string; rest: string } {
  const line = typed.trim()
  const space = line.search(/\s/)
  if (space < 0) return { name: line, rest: '' }
  return { name: line.slice(0, space), rest: line.slice(space + 1).trim() }
}

/**
 * The actions matching what has been typed after the slash: the commands,
 * then `skills` — those of the conversation the line goes to.
 */
export function matchActions(
  state: AppState,
  typed: string,
  skills: readonly Action[] = [],
): Action[] {
  // Only the first word chooses the command: the words after it are what the
  // command is *for*, and they must not narrow the list to nothing while you
  // are still typing them.
  const want = parseCommand(typed).name.replace(/^\//, '').toLowerCase()
  const all = [...actions(state), ...skills]
  if (want === '') return all
  return all.filter((action) => action.name.slice(1).toLowerCase().startsWith(want))
}

/**
 * What a typed line carries out: the action named exactly, or the first
 * command its word begins. A skill only ever by its whole word, since one
 * sent by a slip of the keys is words to a model that cannot be taken back.
 */
export function chosenAction(
  state: AppState,
  typed: string,
  skills: readonly Action[] = [],
): Action | undefined {
  const name = parseCommand(typed).name.toLowerCase()
  const found = matchActions(state, typed, skills)
  return found.find((one) => one.name.toLowerCase() === name) ?? found.find((one) => !one.skill)
}

/**
 * What a command nobody has could have been: the ones a slip or two away
 * from it (`/pinn`, `/mvoe`), nearest first, at most three — so a line that
 * runs nothing says what would have, rather than only that nothing did.
 */
export function couldHaveBeen(
  state: AppState,
  typed: string,
  skills: readonly Action[] = [],
): string[] {
  const want = parseCommand(typed).name.replace(/^\//, '').toLowerCase()
  if (want === '') return []
  return [...actions(state), ...skills.filter((one) => one.ready)]
    .map((action) => ({
      name: action.name,
      far: distance(want, action.name.slice(1).toLowerCase()),
    }))
    .filter((one) => one.far <= Math.min(2, Math.max(1, want.length - 2)))
    .sort((a, b) => a.far - b.far)
    .slice(0, 3)
    .map((one) => one.name)
}

/** How many letters put in, taken out, changed or swapped turn one word into the other. */
function distance(a: string, b: string): number {
  const rows: number[][] = Array.from({ length: a.length + 1 }, (_, i) =>
    Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)),
  )
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const row = rows[i] as number[]
      const above = rows[i - 1] as number[]
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      let best = Math.min(
        (above[j] as number) + 1,
        (row[j - 1] as number) + 1,
        (above[j - 1] as number) + cost,
      )
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        best = Math.min(best, ((rows[i - 2] as number[])[j - 2] as number) + 1)
      row[j] = best
    }
  }
  return (rows[a.length] as number[])[b.length] as number
}

/** Whether what is typed is a command rather than something to say. */
export function isAction(typed: string | null): boolean {
  return typed?.startsWith('/') === true
}
