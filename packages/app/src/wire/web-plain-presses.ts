import type { ProposalStanding } from '@tade/core'
import {
  askOf,
  type PlainPage,
  type PlainPart,
  type PlainPress,
  type PlainWanted,
  partOf,
  plainNone,
  plainPaged,
  pressOf,
  rowOf,
} from '@tade/web'
import type { ScheduleView } from '../model.ts'
import {
  actionRev,
  finishedRev,
  hushRev,
  proposalRev,
  schedulesRev,
  serversRev,
  skillRev,
  troubleOf,
} from './web-presses.ts'

// The pages and presses of what a device was missing (`web-presses.ts`):
// three screens of their own — proposed work, finished agents and the lessons
// Tade proposed for itself — and the presses added to three that were there:
// a new schedule and a hush on Schedules, a tool server written down and an
// extension's actions on Extensions, and a push on Branches.
//
// Pure: what the window holds in, a page out.

/** Proposed work: each one standing, with its four decisions. */
export function proposalsPage(
  standing: readonly ProposalStanding[],
  wanted: PlainWanted,
): PlainPage {
  const settled = wanted.at === 'settled'
  const shown = standing
    .filter((one) => (one.settled !== null) === settled)
    .sort((a, b) => (b.proposal.at ?? 0) - (a.proposal.at ?? 0))
  return {
    ...plainNone('proposals', null),
    at: settled ? 'settled' : '',
    tabs: [
      { at: '', words: 'To decide', on: !settled },
      { at: 'settled', words: 'Settled', on: settled },
    ],
    ...plainPaged(
      [
        partOf('proposals', '', {
          said: shown.length === 0 ? 'There are none.' : '',
          rows: shown.map((one) => proposalRow(one)),
        }),
      ],
      wanted.from,
    ),
  }
}

function proposalRow(one: ProposalStanding) {
  const { task } = one.proposal
  const was = proposalRev(one)
  const because = askOf('because', 'Why, in a sentence', { kind: 'text' })
  const press = (decision: string, words: string, over: Partial<PlainPress> = {}) =>
    pressOf('proposal', words, was, {
      about: task.slice(0, task.indexOf('/')),
      typed: { task, decision, on: '', message: '' },
      asks: [because],
      ...over,
    })
  return rowOf(task, one.proposal.title, {
    said: one.settled ?? (one.proposal.schedule === null ? 'Proposed' : 'From a schedule'),
    tone: one.settled === null ? 'warn' : 'quiet',
    facts: [
      { name: 'Task', words: task, tone: '' },
      ...(one.proposal.schedule === null
        ? []
        : [{ name: 'Made by', words: one.proposal.schedule, tone: '' as const }]),
      ...(one.proposal.from === undefined
        ? []
        : [{ name: 'Left by', words: one.proposal.from, tone: '' as const }]),
      ...(one.proposal.where === undefined
        ? []
        : [{ name: 'Where', words: one.proposal.where, tone: '' as const }]),
    ],
    long: one.proposal.links.join('\n'),
    presses:
      one.settled !== null
        ? []
        : [
            press('start', 'Start it'),
            press('after', 'Wait on…', {
              typed: { task, decision: 'after', message: '' },
              asks: [askOf('on', 'The task it waits on', { value: '' }), because],
            }),
            press('steer', 'Hand to an agent…', {
              typed: { task, decision: 'steer' },
              asks: [
                askOf('on', 'The task whose agent takes it', { value: '' }),
                askOf('message', 'What it is told', { kind: 'text' }),
                because,
              ],
            }),
            press('leave', 'Leave it', { sure: '' }),
          ],
  })
}

/** The agents that have finished, and the one press that closes every one. */
export function finishedPage(
  tasks: readonly string[],
  unread: readonly string[],
  wanted: PlainWanted,
): PlainPage {
  const was = finishedRev(tasks)
  const close = pressOf('finished', `Close all ${tasks.length}`, was, {
    typed: { confirm: true },
    sure:
      unread.length === 0
        ? `Close all ${tasks.length}, their worktrees and branches with them? Press again`
        : `${unread.length} left a document nobody has read. Close all ${tasks.length}? Press again`,
    off: tasks.length === 0 ? 'No agent here has finished.' : '',
  })
  return {
    ...plainNone('finished', null),
    ...plainPaged(
      [
        partOf('finished', '', {
          said: tasks.length === 0 ? 'No agent here has finished.' : '',
          presses: [close],
          rows: tasks.map((task) =>
            rowOf(task, task.slice(task.indexOf('/') + 1), {
              said: unread.includes(task) ? 'A document nobody has read' : 'Finished',
              tone: unread.includes(task) ? 'warn' : 'quiet',
              facts: [{ name: 'Project', words: task.slice(0, task.indexOf('/')), tone: '' }],
            }),
          ),
        }),
      ],
      wanted.from,
    ),
  }
}

/** The lessons Tade proposed for itself, each whole, to let count or turn down. */
export function skillsPage(
  proposed: readonly { name: string; text: string }[],
  wanted: PlainWanted,
): PlainPage {
  return {
    ...plainNone('skills', null),
    ...plainPaged(
      [
        partOf('skills', '', {
          said: proposed.length === 0 ? 'Nothing is proposed.' : '',
          rows: proposed.map((one) => {
            const was = skillRev(one.text)
            return rowOf(one.name, one.name, {
              said: 'Proposed',
              tone: 'warn',
              long: one.text,
              presses: [
                pressOf('skill', 'Let it count', was, {
                  typed: { name: one.name, change: 'activate' },
                  sure: 'It is in the prompt from the next start. Press again',
                }),
                pressOf('skill', 'Turn it down', was, {
                  typed: { name: one.name, change: 'reject' },
                }),
              ],
            })
          }),
        }),
      ],
      wanted.from,
    ),
  }
}

/** Schedules: a new one in the project shown, where one is. */
export function newSchedulePart(
  schedules: readonly ScheduleView[],
  project: string,
  projects: readonly string[],
): PlainPart {
  const one = project !== '' ? project : projects.length === 1 ? (projects[0] ?? '') : ''
  return partOf('new', '', {
    presses: [
      pressOf('schedule', 'New automation', schedulesRev(schedules, one), {
        about: one,
        off: one === '' ? 'Choose a project above first.' : '',
        asks: [
          askOf('name', 'What it is called'),
          askOf('does', 'Each time it', {
            kind: 'pick',
            value: 'agent',
            options: [
              { value: 'agent', words: 'starts an agent', note: 'told what you write below' },
              { value: 'ask', words: 'asks Tade', note: 'what you write below' },
              {
                value: 'watch',
                words: 'looks with a watch',
                note: 'its name below, like sentry.new-errors',
              },
            ],
          }),
          askOf('words', 'What it is told, asked, or which watch', { kind: 'text' }),
          askOf('when', 'When: 30m, day 09:00, week 09:00 mon, or cron …', { value: 'day 09:00' }),
        ],
      }),
    ],
  })
}

/** A watch's trouble on its row, hushed until it fails another way. */
export function hushPress(one: ScheduleView, hushed: boolean): PlainPress[] {
  const problem = troubleOf(one)
  if (problem === null || hushed) return []
  return [
    pressOf('hush', 'Hush', hushRev(one.id, problem), {
      about: one.project,
      typed: { clock: one.id },
    }),
  ]
}

/** Extensions › Tool servers: one of your own written down, off until it is turned on. */
export function newServerPart(servers: readonly string[]): PlainPart {
  return partOf('new', '', {
    presses: [
      pressOf('server', 'Add a tool server', serversRev(servers), {
        asks: [
          askOf('name', 'Its name, like linear'),
          askOf('transport', 'Reached', {
            kind: 'pick',
            value: 'stdio',
            options: [
              { value: 'stdio', words: 'a program here', note: 'its command and arguments' },
              { value: 'http', words: 'an address', note: 'over HTTP' },
              { value: 'sse', words: 'an address', note: 'over server-sent events' },
            ],
          }),
          askOf('command', 'Its command, for a program', { empty: true }),
          askOf('args', 'Its arguments, split at spaces', { empty: true }),
          askOf('url', 'Its address, for http or sse', { empty: true }),
          askOf('about', 'What it is for, in a line', { empty: true }),
        ],
      }),
    ],
  })
}

/** Extensions: what each one offers to run, as its buttons in the window do. */
export function actionsPart(
  actions: readonly { extension: string; id: string; title: string; project: boolean }[],
  projects: readonly string[],
): PlainPart {
  return partOf('actions', 'What they offer to run', {
    said: actions.length === 0 ? 'None offers anything.' : '',
    rows: actions.map((one) =>
      rowOf(`${one.extension}:${one.id}`, one.title, {
        said: one.extension,
        tone: 'quiet',
        presses: [
          pressOf('run', 'Run it', actionRev(one), {
            typed: {
              extension: one.extension,
              action: one.id,
              ...(one.project ? {} : { project: '' }),
            },
            ...(one.project
              ? {
                  asks: [
                    askOf('project', 'On', {
                      kind: 'pick',
                      value: projects[0] ?? '',
                      options: projects.map((name) => ({ value: name, words: name, note: '' })),
                    }),
                  ],
                }
              : {}),
          }),
        ],
      }),
    ),
  })
}
