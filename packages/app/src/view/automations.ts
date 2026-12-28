import { automationsIn, HERE, printable } from '@tade/core/pure'
import type { Frame } from '../frame.ts'
import type { Hit, Target } from '../hits.ts'
import type { AppState, ScheduleView } from '../model.ts'
import type { Skin } from '../skin.ts'
import { blank, type Drawn, type Pointer, Row, stack } from '../ui.ts'
import { paged } from './rows.ts'
import { scheduleMark } from './schedule.ts'
import { clockOf, shortened } from './text.ts'

// The Automations tab of a section, a channel or a thread head (THREADS.md
// §3.7, §8 row 2.1): the schedules that post there, nothing new stored.
//
// Which schedules is `@tade/core`'s `automationsIn` — a section's every
// schedule of its project and those posting into it, a channel's those whose
// `posts.place` it is, a thread's those posting into it and the one a run or a
// finding thread came from — so the window, the away view and a phone list the
// same ones. Each row's buttons are the AUTOMATIONS list's own actions
// (`schedule-pause:` and the rest), so a press here and there is one act.
//
// Pure, like every region: no `node:` import, no clock read (the frame's `now`).

/** What the tab's controls press, beside the schedules' own actions. */
export const AUTOMATIONS_ACTIONS = {
  /** The Threads place's `a`, and its chip: the open place's or thread's Automations, or back. */
  toggle: 'threads-automations',
  /** Followed by the place or thread it posts into: ask when and what, as `/every` does. */
  every: 'threads-every:',
  /** Followed by the place or thread it posts into: ask which watch, as `/watch` does. */
  watch: 'threads-watch:',
} as const

/** What the tab is about: the thread open, else the place open, else nothing. */
export function automationsWhere(state: Pick<AppState, 'threads'>): string | null {
  return state.threads.thread ?? state.threads.place
}

/** The schedules the tab lists for what is open, as the frame has them. */
export function automationsShown(
  state: Pick<AppState, 'threads'>,
  frame: Pick<Frame, 'schedules'>,
): readonly ScheduleView[] {
  const where = automationsWhere(state)
  return where === null ? [] : automationsIn(where, frame.schedules ?? [])
}

/** The chip that opens a place's or a thread's Automations, with how many there are. */
export function automationsLabel(count: number): string {
  return count > 0 ? `Automations ${count}` : 'Automations'
}

/** Where a schedule's runs land, in a few words: what the row says under its name. */
export function postsWords(one: Pick<ScheduleView, 'posts' | 'project'>): string {
  const posts = one.posts
  const place = (key: string | undefined) =>
    key === undefined
      ? null
      : key.startsWith('channel:')
        ? `#${key.slice('channel:'.length)}`
        : key.slice('project:'.length)
  // Nobody's (`here`) has no default thread: it posts in #tade-here (`runLanding`).
  if (posts === undefined)
    return one.project === HERE
      ? 'posts in #tade-here'
      : `posts in ${one.project}, as it always has`
  const where = place(posts.place)
  if (posts.thread === 'new') return `a thread each run${where ? ` in ${where}` : ''}`
  if (posts.thread) return `posts in ${posts.thread}`
  return `posts in ${where ?? one.project}`
}

/** The groups the tab draws, in order: what looks, what runs on a clock, what is paused. */
function groupsOf(all: readonly ScheduleView[]): [string, ScheduleView[]][] {
  const live = all.filter((one) => !one.paused)
  return (
    [
      ['WATCHES', live.filter((one) => one.kind === 'watch')],
      ['ON A CLOCK', live.filter((one) => one.kind !== 'watch')],
      ['PAUSED', all.filter((one) => one.paused)],
    ] as [string, ScheduleView[]][]
  ).filter(([, ones]) => ones.length > 0)
}

/** One schedule: its mark, name and when; what it does and where it posts; its buttons. */
function automationRows(
  one: ScheduleView,
  width: number,
  skin: Skin,
  pointer: Pointer,
  clock: (at: number) => string,
): { text: string; hits: Hit[] }[] {
  const menu: Target = { kind: 'menu', subject: { kind: 'schedule', id: one.id } }
  const mark = scheduleMark(one, skin)
  const next = one.next[0]
  const when = one.paused ? 'paused' : next === undefined ? 'done' : `next ${clock(next)}`
  const head = new Row(width, skin, pointer).space(2)
  head.text(mark.glyph, mark.tone, menu).space()
  head.text(
    shortened(printable(one.name), Math.max(6, width - head.used - 26)),
    one.paused ? skin.faded : skin.you,
    menu,
  )
  head.space(2).text(shortened(one.when, Math.max(4, width - head.used - 2)), skin.hint, menu)
  const under = new Row(width, skin, pointer).space(4)
  under.text(
    shortened(`${one.does} · ${postsWords(one)}`, Math.max(4, width - 6)),
    skin.where,
    menu,
  )
  const doors = new Row(width, skin, pointer).space(4)
  doors
    .chip(one.paused ? 'Resume' : 'Pause', {
      kind: 'action',
      name: `schedule-${one.paused ? 'resume' : 'pause'}:${one.id}`,
    })
    .space()
  if (!one.paused) doors.chip('Run now', { kind: 'action', name: `schedule-run:${one.id}` }).space()
  doors.text(when, skin.hint)
  return [head.build(), under.build(), doors.build(), blank(width)]
}

/**
 * The Automations tab in the Threads place's pane, or null where nothing is
 * open for it to be about: its head — what it is the automations of, and the
 * way back to the threads — then each group, then how to make one here.
 */
export function renderAutomations(
  state: AppState,
  frame: Frame,
  width: number,
  height: number,
  skin: Skin,
  pointer: Pointer,
  title: string,
): Drawn | null {
  const where = automationsWhere(state)
  if (where === null) return null
  const all = automationsShown(state, frame)
  const clock = clockOf(frame)
  const lay = (w: number): { text: string; hits: Hit[] }[] => {
    const rows: { text: string; hits: Hit[] }[] = [blank(w)]
    const head = new Row(w, skin, pointer).space(2)
    head.text(shortened(printable(title), Math.max(6, Math.floor(w / 2))), skin.you).space(2)
    head.chip(state.threads.thread === null ? 'Threads' : 'Thread', {
      kind: 'action',
      name: AUTOMATIONS_ACTIONS.toggle,
    })
    head
      .space()
      .chip(
        automationsLabel(all.length),
        { kind: 'action', name: AUTOMATIONS_ACTIONS.toggle },
        'primary',
      )
    rows.push(head.build(), { text: skin.chrome('─'.repeat(w)), hits: [] })
    if (all.length === 0) {
      rows.push(
        blank(w),
        new Row(w, skin, pointer).space(2).text('Nothing posts here yet.', skin.hint).build(),
      )
    }
    for (const [label, ones] of groupsOf(all)) {
      rows.push(
        blank(w),
        new Row(w, skin, pointer)
          .space()
          .text(label, skin.label)
          .space()
          .text(String(ones.length), skin.hint)
          .build(),
        blank(w),
      )
      for (const one of ones) rows.push(...automationRows(one, w, skin, pointer, clock))
    }
    const make = new Row(w, skin, pointer).space(2)
    make.chip('Every…', { kind: 'action', name: `${AUTOMATIONS_ACTIONS.every}${where}` }).space()
    make.chip('Watch…', { kind: 'action', name: `${AUTOMATIONS_ACTIONS.watch}${where}` }).space(2)
    make.text('or /every fri 16:00 what to do · /watch a watch', skin.hint)
    rows.push(blank(w), make.build())
    return rows
  }
  const rows = paged(lay, height, width, 'page', state, skin)
  while (rows.length < height) rows.push(blank(width))
  return stack(rows.slice(0, height))
}
