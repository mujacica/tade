import { createHash } from 'node:crypto'
import type { StartCondition, Wait } from '@tade/core'
import {
  askOf,
  type PlainPage,
  type PlainWanted,
  partOf,
  plainNone,
  plainPaged,
  pressOf,
  rowOf,
} from '@tade/web'
import type { ScheduleView } from '../model.ts'
import { plannedSizeLabel, type StartSizeChoice } from '../start-size.ts'
import type { AgentBranch } from './web-agent-branch.ts'
import { hushPress, newSchedulePart } from './web-plain-presses.ts'
import { pushRev, troubleOf } from './web-presses.ts'
import { sizeField } from './web-size-field.ts'

// The work of a project that is not an agent's: what is queued, its schedules
// and watches, the branches of agents with folders of their own, and words
// found in its files. Each page is one function of plain values; reading them
// is `web-plain.ts`'s.

const revOf = (kind: string, of: unknown): string =>
  `${kind}${createHash('sha256').update(JSON.stringify(of)).digest('hex').slice(0, 14)}`

/** Every project as a tab, with all of them first where a page may show that. */
const tabsOf = (projects: readonly string[], at: string, all: boolean) => [
  ...(all ? [{ at: '', words: 'All', on: at === '' }] : []),
  ...projects.map((one) => ({ at: one, words: one, on: one === at })),
]

const openIn = (projects: readonly string[], at: string): string =>
  projects.includes(at) ? at : ''

// --- queued work ----------------------------------------------------------------

export interface QueuedShown {
  task: string
  project: string
  parked: boolean
  start: StartCondition
  planned?: string
}

export const queuedRev = (start: StartCondition): string =>
  revOf('w', [start.prompt, start.after, start.touches])

export function queuedPage(
  queued: readonly QueuedShown[],
  projects: readonly string[],
  wanted: PlainWanted,
): PlainPage {
  const at = openIn(projects, wanted.at)
  const shown = queued.filter((one) => at === '' || one.project === at)
  return {
    ...plainNone('queued', null),
    at,
    tabs: tabsOf(projects, at, true),
    ...plainPaged(
      [
        partOf('queued', '', {
          said: shown.length === 0 ? 'Nothing is queued.' : '',
          rows: shown.map((one) => {
            const was = queuedRev(one.start)
            return rowOf(one.task, one.task, {
              said: one.parked ? 'Parked' : 'Queued',
              tone: 'quiet',
              facts: [
                ...(one.planned
                  ? [{ name: 'Planned route', words: one.planned, tone: '' as const }]
                  : []),
                ...(one.start.after.length === 0
                  ? [{ name: 'Waits for', words: 'nothing', tone: '' as const }]
                  : one.start.after.map((wait) => ({
                      name: 'Waits for',
                      words: [
                        wait.task,
                        ...(wait.approved ? ['and your approval of its document'] : []),
                        ...(wait.why === '' ? [] : [`(${wait.why})`]),
                      ].join(' '),
                      tone: '' as const,
                    }))),
              ],
              long: one.start.prompt,
              presses: [
                pressOf('retell', 'Change what it is told', was, {
                  about: one.project,
                  typed: { task: one.task, change: 'told' },
                  asks: [
                    askOf('words', 'What its agent is told', {
                      kind: 'text',
                      value: one.start.prompt,
                    }),
                  ],
                }),
                pressOf('retell', 'Change what it waits for', was, {
                  about: one.project,
                  typed: { task: one.task, change: 'waits' },
                  asks: [
                    askOf('words', 'Tasks it waits for, one on each line', {
                      kind: 'text',
                      value: one.start.after.map((wait) => wait.task).join('\n'),
                      empty: true,
                    }),
                  ],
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

/** The waits a person typed, keeping the reason and the approval each one had. */
export function waitsTyped(words: string, had: readonly Wait[], project: string): Wait[] {
  const names = words
    .split(/[\n,]/)
    .map((line) => line.trim())
    .filter((line) => line !== '')
    .map((name) => (name.includes('/') ? name : `${project}/${name}`))
  return [...new Set(names)].map(
    (task) => had.find((one) => one.task === task) ?? { task, why: 'asked for on the Desk' },
  )
}

// --- schedules ------------------------------------------------------------------

export const timerRev = (one: Pick<ScheduleView, 'id' | 'name' | 'paused' | 'size'>): string =>
  revOf('t', [one.id, one.name, one.paused, one.size])

export function schedulesPage(
  schedules: readonly ScheduleView[],
  projects: readonly string[],
  wanted: PlainWanted,
  when: (at: number) => string,
  hushed: (one: ScheduleView) => boolean = () => false,
  sizes?: (one: ScheduleView) => readonly StartSizeChoice[],
): PlainPage {
  const at = openIn(projects, wanted.at)
  const shown = schedules.filter((one) => at === '' || one.project === at)
  return {
    ...plainNone('schedules', null),
    at,
    tabs: tabsOf(projects, at, true),
    ...plainPaged(
      [
        newSchedulePart(schedules, at, projects),
        partOf('schedules', '', {
          said: shown.length === 0 ? 'There are none.' : '',
          rows: shown.map((one) =>
            scheduleRow(one, when, hushed(one), one.size === undefined ? undefined : sizes?.(one)),
          ),
        }),
      ],
      wanted.from,
    ),
  }
}

function scheduleRow(
  one: ScheduleView,
  when: (at: number) => string,
  hushed: boolean,
  sizes?: readonly StartSizeChoice[],
) {
  const trouble = troubleOf(one)
  const was = timerRev(one)
  const last = one.runs[0]
  const next = one.next[0]
  const press = (change: string, words: string, over = {}) =>
    pressOf('timer', words, was, {
      about: one.project,
      typed: { clock: one.id, change, name: '' },
      ...over,
    })
  return rowOf(one.id, one.name, {
    said: one.paused ? 'Paused' : one.kind === 'watch' ? 'Watch' : 'Schedule',
    tone: one.paused ? 'warn' : 'quiet',
    facts: [
      { name: 'Project', words: one.project, tone: '' },
      { name: 'When', words: one.when, tone: '' },
      {
        name: 'Next',
        words: one.paused
          ? 'not while it is paused'
          : next === undefined
            ? 'none left'
            : when(next),
        tone: '',
      },
      {
        name: 'Last',
        words:
          last === undefined ? 'not yet' : `${when(last.due)}${last.ran ? '' : ', did not run'}`,
        tone: '',
      },
      { name: 'Does', words: one.does, tone: '' },
      ...(one.size === undefined
        ? []
        : [{ name: 'Size', words: plannedSizeLabel(one.size), tone: '' as const }]),
      ...(one.model ? [{ name: 'Model', words: one.model, tone: '' as const }] : []),
      ...(trouble === null || hushed
        ? []
        : [{ name: 'Cannot look', words: trouble, tone: 'warn' as const }]),
    ],
    long: one.prompt === '' ? one.said : one.prompt,
    presses: [
      ...hushPress(one, hushed),
      press('run', 'Run it now', { sure: 'Run it now? Press again' }),
      ...(sizes === undefined
        ? []
        : [press('size', 'Change size', { asks: [sizeField(sizes, one.size ?? 'medium')] })]),
      // What a watch finds reaches a phone, or only its thread's count (`setLoud`).
      ...(one.watch === undefined
        ? []
        : [
            one.watch.loud
              ? press('quiet', 'Make quiet', { sure: 'Only count what it finds? Press again' })
              : press('loud', 'Make loud', { sure: 'Push what it finds? Press again' }),
          ]),
      press('rename', 'Rename', {
        typed: { clock: one.id, change: 'rename' },
        asks: [askOf('name', 'Its name', { value: one.name })],
      }),
      press('remove', 'Remove', { sure: 'Remove it? Press again' }),
    ],
  })
}

// --- agent branches -------------------------------------------------------------

export const branchRev = (shown: Pick<AgentBranch, 'branch' | 'head'>): string =>
  revOf('b', [shown.branch, shown.head])

export function branchesPage(
  projects: readonly string[],
  at: string,
  wanted: PlainWanted,
  agents: readonly AgentBranch[] = [],
): PlainPage {
  const shown = openIn(projects, at)
  const page = { ...plainNone('branches', null), at: shown, tabs: tabsOf(projects, shown, false) }
  if (shown === '') return { ...page, said: 'No project is open.' }
  const here = { about: shown }
  return {
    ...page,
    said: agents.length === 0 ? 'No agent has a folder of its own.' : '',
    ...plainPaged(
      agents.length === 0
        ? []
        : [
            partOf('agents', 'Agents with a folder of their own', {
              rows: agents.map((one) =>
                rowOf(`a:${one.task}`, one.title, {
                  said: one.branch === '' ? 'No branch' : one.branch,
                  presses: [
                    pressOf('branch', 'Rename its branch', branchRev(one), {
                      ...here,
                      typed: { change: 'rename', task: one.task },
                      asks: [askOf('branch', 'Its new name', { value: one.branch })],
                      off: one.off,
                    }),
                    // Its own branch to its remote, never forced (`web-presses.ts`).
                    pressOf('push', 'Push it', pushRev(one.head), {
                      ...here,
                      typed: { task: one.task, confirm: true },
                      sure: `Push ${one.branch}? Press again`,
                      off: one.branch === '' ? 'It is on no branch.' : '',
                    }),
                  ],
                }),
              ),
            }),
          ],
      wanted.from,
    ),
  }
}

// --- words in files -------------------------------------------------------------

export interface Found {
  path: string
  lines: { line: number; text: string }[]
}

/** How many files one search reads, and how big each may be. */
export const SEARCH_FILES = 40
export const SEARCH_BYTES = 256 * 1024
/** How many lines of one file are shown. */
export const SEARCH_LINES = 5

export function searchPage(
  projects: readonly string[],
  at: string,
  found: { files: readonly Found[]; more: boolean } | null,
  wanted: PlainWanted,
): PlainPage {
  const page = { ...plainNone('search', null), at, tabs: tabsOf(projects, at, false) }
  if (projects.length === 0) return { ...page, said: 'No project is open.' }
  if (wanted.find.trim() === '') {
    return { ...page, said: 'Type what to look for. Files over 256 KB are not searched.' }
  }
  if (found === null) return { ...page, why: 'Its files could not be searched.' }
  return {
    ...page,
    said: [
      ...(found.more ? [`Only the first ${SEARCH_FILES} files are shown.`] : []),
      'Files over 256 KB are not searched.',
    ].join(' '),
    ...plainPaged(
      [
        partOf('found', '', {
          said: found.files.length === 0 ? 'Nothing found.' : '',
          rows: found.files.map((one) =>
            rowOf(one.path, one.path, {
              file: { project: at, path: one.path },
              long: one.lines.map((each) => `${each.line}: ${each.text}`).join('\n'),
            }),
          ),
        }),
      ],
      wanted.from,
    ),
  }
}

/** The lines of one file's cleaned words that say it: never matched in anything cleaned out. */
export function linesSaying(cleaned: string, find: string): Found['lines'] {
  const want = find.toLowerCase()
  const out: Found['lines'] = []
  for (const [n, text] of cleaned.split('\n').entries()) {
    if (!text.toLowerCase().includes(want)) continue
    out.push({ line: n + 1, text })
    if (out.length === SEARCH_LINES) break
  }
  return out
}
