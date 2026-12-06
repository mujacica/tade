import { createHash } from 'node:crypto'
import {
  askOf,
  type CardOut,
  type EvaluationsOut,
  type PlainPage,
  type PlainRow,
  type PlainWanted,
  partOf,
  plainNone,
  plainPaged,
  pressOf,
  type RaceOut,
  rowOf,
} from '@tade/web'
import type { ChatInfo, ChatSessions } from '@tade/workbench'

// Four screens that are lists of what the window already holds: the chats, the
// folders a project can be opened from, the scorecards with the races, and the
// requests from outside. The last is to read alone: a request is approved at
// the machine and nowhere else.

const short = (said: string): string => createHash('sha256').update(said).digest('hex').slice(0, 16)

// ── chats ───────────────────────────────────────────────────────────────────

export interface ChatsShown {
  open: readonly ChatInfo[]
  /** Null while the harnesses are asked. */
  found: ChatSessions | null
  harnesses: readonly { id: string; title: string }[]
  where(path: string): string
  when(at: number): string
}

/** Which chats are open, in a word that moves when one opens or closes. */
export const chatsRev = (open: readonly Pick<ChatInfo, 'id'>[]): string =>
  `c${short(open.map((one) => one.id).join('\n'))}`

/** The projects there are, in a word that moves when one is opened. */
export const foldersRev = (projects: readonly string[]): string => `f${short(projects.join('\n'))}`

export const openChatKey = (one: Pick<ChatInfo, 'id'>): string => `open:${one.id}`
export const closedChatKey = (one: { task: string }): string => `closed:${one.task}`
/** Which of a harness's own conversations: made again from the list, never read out of what came. */
export const otherChatKey = (one: ChatSessions['others'][number]): string =>
  `other:${short(JSON.stringify([one.harness, one.account, one.cwd, one.session]))}`

export function chatsPage(shown: ChatsShown, wanted: PlainWanted): PlainPage {
  const { open, found } = shown
  const back = (key: string) =>
    pressOf('chat', 'Open it again', chatsRev(open), { typed: { change: 'bring', chat: key } })
  return {
    ...plainNone('chats', null),
    ...plainPaged(
      [
        partOf('open', 'Open now', {
          said: open.length === 0 ? 'None is open.' : '',
          presses: [
            pressOf('chat', 'New chat', chatsRev(open), {
              typed: { change: 'open' },
              asks: [
                askOf('chat', 'With', {
                  kind: 'pick',
                  value: shown.harnesses[0]?.id ?? '',
                  options: shown.harnesses.map((one) => ({
                    value: one.id,
                    words: one.title,
                    note: '',
                  })),
                }),
              ],
            }),
          ],
          rows: open.map((one) =>
            rowOf(openChatKey(one), one.name, {
              facts: [
                { name: 'Where', words: shown.where(one.cwd), tone: '' },
                { name: 'Opened', words: shown.when(one.openedAt), tone: '' },
              ],
              presses: [
                pressOf('chat', 'Close', chatsRev(open), {
                  typed: { change: 'close', chat: openChatKey(one) },
                  sure: 'Close it? Press again',
                }),
              ],
            }),
          ),
        }),
        partOf('closed', 'Closed', {
          said: found === null ? 'They could not be asked.' : found.problems.join(' '),
          rows: (found?.closed ?? []).map((one) =>
            rowOf(closedChatKey(one), one.name, {
              facts: [
                { name: 'Where', words: shown.where(one.cwd), tone: '' },
                ...(one.closedAt === null
                  ? []
                  : [{ name: 'Closed', words: shown.when(one.closedAt), tone: '' as const }]),
              ],
              long: one.first,
              presses: [back(closedChatKey(one))],
            }),
          ),
        }),
        partOf('others', 'Others on this machine', {
          rows: (found?.others ?? []).map((one) =>
            rowOf(otherChatKey(one), one.harness, {
              facts: [
                { name: 'Where', words: shown.where(one.cwd), tone: '' },
                { name: 'Last', words: shown.when(one.at), tone: '' },
              ],
              long: one.first,
              presses: [back(otherChatKey(one))],
            }),
          ),
        }),
      ],
      wanted.from,
    ),
  }
}

// ── folders ─────────────────────────────────────────────────────────────────

export interface ProjectShown {
  name: string
  /** Its revision, which a press on the whole of it is made against. */
  rev: string
  /** Whether it can be closed here now. */
  closes: boolean
  /** What it is shown as, and that setting's revision: it can be renamed. */
  title?: { value: string; was: string }
}

/**
 * Every open project, with the press that starts an agent in it; one alone
 * where it is named. A project that is closed here takes no agent, so it is not
 * a row — but it is named, with the way to open it, rather than missing
 * without a word (`closed`: the projects known here that are not open).
 */
export function startPage(
  projects: readonly ProjectShown[],
  wanted: PlainWanted,
  closed: readonly string[] = [],
): PlainPage {
  const named = projects.filter((one) => one.name === wanted.at)
  const shown = named.length > 0 ? named : projects
  const opening =
    named.length > 0 || closed.length === 0
      ? []
      : [
          partOf('closed', '', {
            said: `${closedSaid(closed)} closed here, so ${closed.length === 1 ? 'it takes' : 'they take'} no agent until ${closed.length === 1 ? 'it is' : 'they are'} opened.`,
            presses: [
              pressOf('folders', 'Open a project', '', { to: { page: 'folders', at: '' } }),
            ],
          }),
        ]
  return {
    ...plainNone('start', null),
    at: named.length > 0 ? wanted.at : '',
    ...plainPaged(
      [
        partOf('projects', 'In which project', {
          said: shown.length === 0 ? 'No project is open here.' : '',
          rows: shown.map((one) =>
            rowOf(one.name, one.name, {
              presses: [
                pressOf('agent', 'New agent', one.rev, {
                  about: one.name,
                  asks: [askOf('words', 'What it is to do', { kind: 'text', empty: true })],
                }),
              ],
            }),
          ),
        }),
        ...opening,
      ],
      wanted.from,
    ),
  }
}

/** The closed projects by name, the first few and how many more. */
function closedSaid(closed: readonly string[]): string {
  const named = closed.slice(0, 3).join(', ')
  const more = closed.length - 3
  if (closed.length === 1) return `${named} is`
  return more > 0 ? `${named} and ${more} more are` : `${named} are`
}

export interface FoldersShown {
  /** The projects that are open, each with its close. */
  open: readonly ProjectShown[]
  /** The projects there are, as `foldersRev` says it. */
  rev: string
  recent: readonly { name: string; path: string; open: boolean }[]
  /** The folder being looked in, as it is written here, or null where there is none there. */
  dir: string | null
  up: string | null
  folders: readonly { name: string; path: string; repo: boolean }[]
}

export function foldersPage(shown: FoldersShown, wanted: PlainWanted): PlainPage {
  const openAt = (path: string, name: string) =>
    pressOf('open', 'Open as a project', shown.rev, {
      typed: { path, create: false },
      asks: [askOf('name', 'Its name here', { value: name, empty: true })],
    })
  return {
    ...plainNone('folders', null),
    at: wanted.at,
    ...plainPaged(
      [
        partOf('open', 'Open now', {
          said: shown.open.length === 0 ? 'None.' : '',
          rows: shown.open.map((one) =>
            rowOf(`open:${one.name}`, one.name, {
              said: one.title?.value ?? '',
              presses: [
                ...(one.title === undefined
                  ? []
                  : [
                      pressOf('set', 'Rename', one.title.was, {
                        typed: { setting: `projects.${one.name}.title` },
                        asks: [
                          askOf('value', 'What to call it', {
                            value: one.title.value,
                            empty: true,
                          }),
                        ],
                      }),
                    ]),
                ...(one.closes
                  ? [
                      pressOf('close', 'Close', one.rev, {
                        about: one.name,
                        typed: { confirm: true },
                        sure: 'Close it? Press again',
                      }),
                    ]
                  : []),
              ],
            }),
          ),
        }),
        partOf('recent', 'Recent', {
          rows: shown.recent.map((one) =>
            rowOf(`recent:${one.path}`, one.name, {
              said: one.open ? 'Open' : '',
              tone: one.open ? 'quiet' : '',
              facts: [{ name: 'Where', words: one.path, tone: '' }],
              presses: one.open ? [] : [openAt(one.path, one.name)],
            }),
          ),
        }),
        partOf('here', shown.dir ?? 'Folders', {
          said:
            shown.dir === null
              ? 'There is no folder there.'
              : shown.folders.length === 0
                ? 'No folders in it.'
                : '',
          presses: [
            pressOf('open', 'Make a new folder', shown.rev, {
              typed: { create: true },
              asks: [
                askOf('path', 'Where', { value: shown.dir === null ? wanted.at : `${shown.dir}/` }),
                askOf('name', 'Its name here', { empty: true }),
              ],
            }),
          ],
          rows: [
            ...(shown.up === null
              ? []
              : [rowOf('up', 'One folder up', { to: { page: 'folders', at: shown.up } })]),
            ...shown.folders.map((one) =>
              rowOf(`in:${one.path}`, one.name, {
                said: one.repo ? 'Git' : '',
                to: { page: 'folders' as const, at: one.path },
                presses: [openAt(one.path, one.name)],
              }),
            ),
          ],
        }),
      ],
      wanted.from,
    ),
  }
}

// ── evaluations and races ───────────────────────────────────────────────────

const BY: readonly { id: keyof EvaluationsOut['by']; words: string }[] = [
  { id: 'harness', words: 'Harness' },
  { id: 'model', words: 'Model' },
  { id: 'persona', words: 'Persona' },
  { id: 'template', words: 'Template' },
]

export function evaluationsPage(out: EvaluationsOut, wanted: PlainWanted): PlainPage {
  const tabs = ['races', 'cards', 'judge']
  const at = wanted.at.split('/')[0] ?? ''
  const on = tabs.includes(at) ? at : 'races'
  const by = BY.find((one) => one.id === wanted.at.split('/')[1])?.id ?? 'harness'
  const page = {
    ...plainNone('evaluations', null),
    at: on === 'cards' ? `cards/${by}` : on,
    tabs: [
      { at: 'races', words: 'Races', on: on === 'races' },
      { at: 'cards', words: 'What lands work', on: on === 'cards' },
      { at: 'judge', words: 'The automatic review', on: on === 'judge' },
    ],
    by:
      on === 'cards'
        ? BY.map((one) => ({ at: `cards/${one.id}`, words: one.words, on: one.id === by }))
        : [],
  }
  if (on === 'races') {
    return {
      ...page,
      ...plainPaged(
        out.races.length === 0
          ? [
              partOf('none', '', {
                said: out.read
                  ? 'No race has been run.'
                  : 'Tade has not finished reading its record, so it cannot say yet. Look again in a minute.',
              }),
            ]
          : out.races.map((one) => racePart(one)),
        wanted.from,
      ),
    }
  }
  if (!out.read) return { ...page, why: 'early' }
  if (on === 'cards') {
    return {
      ...page,
      ...plainPaged(
        [
          partOf('total', 'All of it', { rows: out.total === null ? [] : [cardRow(out.total)] }),
          partOf('by', 'Each', {
            said: out.by[by].length === 0 ? 'Nothing yet.' : '',
            rows: out.by[by].map((one) => cardRow(one)),
          }),
        ],
        wanted.from,
      ),
    }
  }
  const judge = out.calibration
  return {
    ...page,
    ...plainPaged(
      [
        judge === null
          ? partOf('none', '', { said: 'Nothing reads changes here.' })
          : partOf('questions', judge.said, {
              rows: judge.questions.map((one) =>
                rowOf(one.question, one.question, {
                  said: one.worth,
                  tone: one.tone === 'costs' ? 'warn' : '',
                  facts: [
                    { name: 'Raised', words: `${one.fired}`, tone: '' },
                    { name: 'Not judged yet', words: `${one.open}`, tone: '' },
                    { name: 'Right', words: one.said, tone: '' },
                  ],
                }),
              ),
            }),
      ],
      wanted.from,
    ),
  }
}

const cardRow = (one: CardOut): PlainRow =>
  rowOf(one.key, one.label, {
    tone: one.named ? '' : 'quiet',
    facts: [
      { name: 'Tasks', words: `${one.tasks}`, tone: '' },
      { name: 'Finished', words: one.done.said, tone: '' },
      { name: 'Landed', words: one.landed.said, tone: '' },
      { name: 'Green at the first push', words: one.firstPushGreen.said, tone: '' },
      {
        name: 'Red runs here',
        words: one.redsHere === null ? 'nothing ran here' : `${one.redsHere}`,
        tone: '',
      },
      {
        name: 'Findings',
        words:
          one.findings === null
            ? 'nothing reads here'
            : `${one.findings.fired} on ${one.findings.on}, ${one.findings.wrong} wrong, ${one.findings.open} not judged`,
        tone: '',
      },
    ],
  })

export const raceRev = (one: {
  won: { task: string } | null
  racers: readonly { task: string; closed: boolean }[]
}): string =>
  // In no order: the page places them with what they cost, and a press without.
  `r${short([one.won?.task ?? '', ...one.racers.map((each) => `${each.task} ${each.closed}`).sort()].join('\n'))}`

function racePart(one: RaceOut) {
  return partOf(`race:${one.project}/${one.name}`, `${one.name} in ${one.project}`, {
    said: [
      one.won === null
        ? `${one.finished} of ${one.racers.length} finished.`
        : `Picked: ${one.won.task}.`,
      one.spent ?? '',
    ]
      .filter((each) => each !== '')
      .join(' '),
    rows: [
      ...(one.said === null ? [] : [rowOf('asked', 'What each was asked', { long: one.said })]),
      ...one.racers.map((racer) =>
        rowOf(racer.task, racer.runsOn, {
          said: racer.won ? 'Picked' : `${racer.place}`,
          tone: racer.won ? 'good' : '',
          facts: [
            { name: 'Task', words: racer.task, tone: '' },
            ...racer.says.map((said, n) => ({
              name: n === 0 ? 'State' : '',
              words: said,
              tone: '' as const,
            })),
            ...(racer.usd === null ? [] : [{ name: 'Cost', words: racer.usd, tone: '' as const }]),
          ],
          presses:
            one.won !== null || racer.closed
              ? []
              : [
                  pressOf('pick', 'Pick this one', raceRev(one), {
                    about: one.project,
                    typed: { task: racer.task },
                    sure: 'Pick it and stop the others? Press again',
                  }),
                ],
        }),
      ),
    ],
  })
}

// ── requests from outside ───────────────────────────────────────────────────

/** What the factory holds, as the projection sends it to a device already. */
export interface IntakeShown {
  intake: readonly {
    item: string
    source: string
    externalId: string
    project: string
    state: string
    because: string
    mode: string | null
    moved: boolean
    unsent: readonly { saying: string; problem: string | null }[]
    tasks: readonly string[]
    /** Its own words, where they may be read. */
    title: string
  }[]
  sources: readonly {
    source: string
    state: string
    because: string
    projects: readonly string[]
    trouble: string | null
    every: string | null
    lookedAt: string | null
  }[]
  runs: readonly {
    run: string
    projects: readonly string[]
    finished: number
    total: number
    checks: string
    usd: number | null
    from: { item: string } | null
    steps: readonly {
      task: string
      name: string
      state: string
      finished: boolean
      checks: string
      waits: readonly { task: string }[]
    }[]
  }[]
}

const STATE_TONE: Readonly<Record<string, 'bad' | 'warn' | ''>> = {
  failure: 'bad',
  held: 'warn',
  proposed: 'warn',
}

/**
 * Approving a request from outside is the machine's own act (`LOCAL_ONLY_ACTS`), so the
 * page's press asks Tade for it in words, which the person's own message may.
 */
function approveByTade(one: IntakeShown['intake'][number]) {
  const title = one.title === '' ? one.externalId : one.title
  return pressOf('intake', 'Approve', '', {
    off: 'A request from outside is approved at the machine',
    tade: `approve the request from outside ${one.item} (“${title}”, from ${one.source} ${one.externalId})`,
  })
}

export function intakePage(shown: IntakeShown, wanted: PlainWanted): PlainPage {
  const tabs = ['requests', 'sources', 'runs']
  const on = tabs.includes(wanted.at) ? wanted.at : 'requests'
  const part =
    on === 'sources'
      ? partOf('sources', '', {
          said: shown.sources.length === 0 ? 'There are none.' : '',
          rows: shown.sources.map((one) =>
            rowOf(one.source, one.source, {
              said: one.state,
              tone: one.trouble === null ? '' : 'bad',
              facts: [
                { name: 'Why', words: one.because, tone: '' },
                ...(one.trouble === null
                  ? []
                  : [{ name: 'Trouble', words: one.trouble, tone: 'bad' as const }]),
                { name: 'Projects', words: one.projects.join(', ') || 'none', tone: '' },
                { name: 'Looks', words: one.every ?? 'nothing looks', tone: '' },
                { name: 'Last look', words: one.lookedAt ?? 'never', tone: '' },
              ],
            }),
          ),
        })
      : on === 'runs'
        ? partOf('runs', '', {
            said: shown.runs.length === 0 ? 'There are none.' : '',
            rows: shown.runs.map((one) =>
              rowOf(one.run, one.run, {
                said: `${one.finished} of ${one.total} finished`,
                tone: one.checks === 'fail' ? 'bad' : '',
                facts: [
                  { name: 'Projects', words: one.projects.join(', '), tone: '' },
                  {
                    name: 'Checks',
                    words: one.checks === 'unknown' ? 'not known' : one.checks,
                    tone: '',
                  },
                  ...one.steps.map((step) => ({
                    name: step.name,
                    words: `${step.state}, checks ${step.checks === 'unknown' ? 'not known' : step.checks}${
                      step.waits.length === 0
                        ? ''
                        : `, waits on ${step.waits.map((each) => each.task).join(', ')}`
                    }`,
                    tone: '' as const,
                  })),
                ],
              }),
            ),
          })
        : partOf('requests', '', {
            said: shown.intake.length === 0 ? 'There are none.' : '',
            rows: shown.intake.map((one) =>
              rowOf(one.item, one.title === '' ? one.externalId : one.title, {
                said: one.state,
                tone: STATE_TONE[one.state] ?? '',
                presses: one.state === 'proposed' ? [approveByTade(one)] : [],
                facts: [
                  { name: 'From', words: `${one.source} ${one.externalId}`, tone: '' },
                  { name: 'Project', words: one.project, tone: '' },
                  { name: 'Why', words: one.because, tone: '' },
                  ...(one.moved
                    ? [
                        {
                          name: 'Changed',
                          words: 'It changed after its work was made',
                          tone: 'warn' as const,
                        },
                      ]
                    : []),
                  ...one.unsent.map((each) => ({
                    name: 'Not sent',
                    words: each.problem === null ? each.saying : `${each.saying}: ${each.problem}`,
                    tone: 'bad' as const,
                  })),
                  ...(one.tasks.length === 0
                    ? []
                    : [{ name: 'Work', words: one.tasks.join(', '), tone: '' as const }]),
                ],
              }),
            ),
          })
  return {
    ...plainNone('intake', null),
    at: on,
    tabs: [
      { at: 'requests', words: 'Requests', on: on === 'requests' },
      { at: 'sources', words: 'Sources', on: on === 'sources' },
      { at: 'runs', words: 'Runs', on: on === 'runs' },
    ],
    ...plainPaged([part], wanted.from),
  }
}
