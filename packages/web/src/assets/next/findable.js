// Everything there is to find (⌘K, `over.js`): each row and what its head or its
// Inbox press would do, this machine's own acts, every screen and every
// project's, and with more than one place on the rail, every machine's.

import { headActs, press, sureOf } from './acts.js'
import { machinesIn, projectsIn, sorted } from './folds.js'
import { themeActions } from './frame.js'
import { needCount } from './inbox.js'
import { rowPress } from './inbox-press.js'
import { confirmAct, confirmsOn } from './make.js'
import { HOME, MACHINE, shellPlace, TREE_VIEWS, TREE_WORDS, treePlace } from './place.js'
import { PLAIN_VIEWS, PLAIN_WORDS } from './plain.js'
import { actsThere, HERE, placesIn, pressThere, railShown, whereOn } from './rail.js'
import { hostsOf } from './work.js'
import { standingOn } from './work-acts.js'

/** What each kind of row is called in Find. */
const KINDS = {
  task: 'Agent',
  queue: 'Queue',
  ask: 'Request',
  doc: 'Document',
  review: 'Review',
  asked: 'Question',
  persona: 'Persona',
}

/** What each of a project's own screens has, for Find. */
const TREE_SAYS = {
  changes: 'What is changed and not committed',
  commits: 'Each commit and what it changed',
  checks: 'How they stand, each whole log, running them, and the automatic review',
  reviews: 'What is out for review, with its conversations',
  files: 'Every file of it',
}

/**
 * The acts of this machine that are a screen's own rather than a row's: each a
 * line in ⌘K that opens where it is pressed. Nothing in it is refused (the
 * 16 Dec rule): a device past the door is the terminal.
 */
const MACHINE_ACTS = [
  ['start', 'Start a new agent', 'In a project, in your own words'],
  [
    'extensions',
    'Turn on an extension or a tool server',
    'Or off, or write one down, or run its action',
  ],
  ['schedules', 'Make a schedule or a watch', 'Run one now, rename, pause or remove it'],
  ['proposals', 'Decide proposed work', 'Start it, make it wait, hand it on or leave it'],
  ['finished', 'Close every finished agent', 'Their worktrees and branches go with them'],
  ['skills', 'Let a lesson count, or turn it down', 'What Tade proposed to learn'],
  ['notes', 'Remember a note', 'Or change one, or forget it'],
  ['settings', 'Change a setting', 'Any of them, from here'],
  ['accounts', 'Add, use or sign out an account', 'Who agents run as'],
  ['devices', 'Pair a device or link a Tade Server', 'Or let one in, or sign one out'],
  ['updates', 'Update Tade', 'Or restart it'],
  ['branches', 'Switch, make, pull or push a branch', 'What a project’s folder is on'],
  ['queued', 'Retell queued work, or what it waits for', 'Every piece in the queue'],
]

const NOTHING = { task: null }

/**
 * ⌘K's items, for `ctx.findable`: `opened` is the row open now and `chosen` the
 * place on the rail, both read at each opening, never kept.
 */
export function findableOf(ctx, { opened, chosen, pane, screens, talk }) {
  /** What can be done to one row from ⌘K: its head's acts, the final ones confirmed. */
  function rowActs(open) {
    return headActs(open, ctx.session()).map((one) => {
      const run = () =>
        void press(ctx, open, one.verb, one.typed).then((came) => ctx.announce(came.said))
      return {
        key: `act:${one.verb}:${one.word}`,
        name: `${one.word}: ${open.name}`,
        said: open.project,
        where: open.project,
        group: 'Do',
        does: one.sure
          ? () => confirmAct(one.word, run, { sure: sureOf(one.verb, one.word, open.task) })
          : run,
      }
    })
  }

  /** Each Inbox row's answers, by name: what it would be answered with on its row. */
  function answerActs(now) {
    const out = []
    for (const row of ctx.rows()) {
      if (needCount([row]) === 0) continue
      const one = rowPress(ctx, row, () => pane.type(), now)
      if (one === null) continue
      const each = one.choices ?? [{ word: one.word, does: one.does }]
      for (const choice of each) {
        out.push({
          key: `answer:${row.key}:${choice.word}`,
          name: `${choice.word}: ${row.name}`,
          said: row.what,
          where: row.project,
          group: 'Do',
          does: choice.does,
        })
      }
    }
    return out
  }

  /**
   * ⌘K on the rail: the chosen machine's acts, or with `every` every machine's,
   * each saying which machine it is on. A confirm names the machine it acts on,
   * whichever is chosen. With one place, this machine's as it always was.
   */
  function findableOn(every) {
    const places = placesIn(ctx.store().places)
    if (!railShown(places)) return findable()
    const named = (id) => places.find((one) => one.id === id)?.name ?? ''
    /** Run on a machine: its confirm says that machine, and then the chosen one again. */
    const on = (id, does) => () => {
      confirmsOn(named(id))
      try {
        does()
      } finally {
        confirmsOn(named(chosen()))
      }
    }
    const there = actsThere(places, chosen(), every).map((one) => {
      const run = () =>
        void pressThere(
          ctx,
          placesIn(ctx.store().places).find((place) => place.id === one.place),
          one.task,
          one.verb,
        ).then((said) => ctx.announce(said))
      return {
        ...one,
        does: on(one.place, one.sure ? () => confirmAct(one.word, run) : run),
      }
    })
    if (!every) return chosen() === HERE ? findable() : [...there, ...themeActions()]
    const mine = findable().map((one) =>
      one.group === 'Colours' || one.words !== undefined
        ? one
        : { ...one, where: whereOn(named(HERE), one.where), does: on(HERE, one.does) },
    )
    return [...mine, ...there]
  }

  function findable() {
    const open = opened()
    const acts = open === null ? [] : rowActs(open)
    return [
      ...acts,
      ...answerActs(Date.now()),
      ...MACHINE_ACTS.map(([view, name, said]) => ({
        key: `do:${view}`,
        name,
        said,
        where: PLAIN_WORDS[view]?.name ?? '',
        group: 'Do',
        does: () => ctx.go({ ...HOME, view }, 'push'),
      })),
      ...[...ctx.rows()].sort(sorted).map((row) => ({
        key: `row:${row.key}`,
        id: row.id,
        name: row.name,
        said: `${row.project}, ${row.what}`,
        where: row.project,
        group: KINDS[row.kind],
        does: () =>
          ctx.go(
            row.tree === undefined ? { ...HOME, task: row.id } : { ...HOME, ...row.tree },
            'push',
          ),
      })),
      ...hostsOf(ctx.store(), HOME)
        .filter((host) => standingOn(host, 'queues', ctx.session()).kind === 'yes')
        .map((host) => {
          const paused = host.desk.queue.paused !== null
          return {
            key: `queue:${host.key}`,
            name: `${paused ? 'Resume' : 'Pause'} ${host.project}’s queue`,
            said: paused ? `Paused by ${host.desk.queue.paused.by}` : '',
            where: host.project,
            group: 'Do',
            does: () =>
              void screens
                .turn(host, paused ? 'resume' : 'pause')
                .then((came) => ctx.announce(came.said)),
          }
        }),
      ...projectsIn(ctx.store(), ctx.rows()).map((one) => ({
        key: `open:${one.name}`,
        name: one.name,
        said: 'Its queue, its agents, its schedules, its checks',
        where: '',
        group: 'Project',
        does: () =>
          ctx.go({ ...ctx.place(), view: 'project', project: one.name, ...NOTHING }, 'push'),
      })),
      ...hostsOf(ctx.store(), HOME).flatMap((host) =>
        TREE_VIEWS.map((view) => ({
          key: `tree:${view}:${host.key}`,
          name: `${TREE_WORDS[view]} of ${host.project}`,
          said: TREE_SAYS[view],
          where: host.project,
          group: 'Project',
          does: () => ctx.go(treePlace(HOME, { project: host.project, of: '' }, view), 'push'),
        })),
      ),
      ...projectsIn(ctx.store(), ctx.rows()).map((one) => ({
        key: `project:${one.name}`,
        name: `Inbox: only ${one.name}`,
        said: 'Show only this project in the Inbox',
        where: '',
        group: 'Do',
        does: () => ctx.go({ ...HOME, projects: [one.name] }, 'push'),
      })),
      ...machinesIn(ctx.rows(), ctx.live()).map((one) => ({
        key: 'machine:here',
        name: one.name,
        said: `Its overview, ${one.said}`,
        where: one.said,
        group: 'Machine',
        does: () => ctx.go(MACHINE, 'push'),
      })),
      {
        key: 'go:you',
        name: 'Inbox',
        said: 'What needs you: questions, approvals, documents, red checks',
        group: 'Screen',
        does: () => ctx.screen('you'),
      },
      {
        key: 'go:projects',
        name: 'Projects',
        said: 'Each project, what needs you in it and its queue',
        group: 'Screen',
        does: () => ctx.screen('projects'),
      },
      {
        key: 'go:docs',
        name: 'Documents',
        said: 'What agents wrote for you, and what was decided',
        group: 'Screen',
        does: () => ctx.screen('docs'),
      },
      {
        key: 'go:tade',
        name: 'Tade',
        said: 'The conversation with Tade',
        group: 'Screen',
        does: () => ctx.screen('tade'),
      },
      {
        key: 'go:terminals',
        name: 'Shells',
        said: 'Open a terminal on this machine and type in it',
        group: 'Screen',
        does: () => ctx.go({ ...HOME, view: 'terminals' }, 'push'),
      },
      ...hostsOf(ctx.store(), HOME).map((host) => ({
        key: `terminals:${host.key}`,
        name: `Shells of ${host.project}`,
        said: 'Open a shell in it',
        group: 'Project',
        does: () => ctx.go(shellPlace(host.project), 'push'),
      })),
      ...PLAIN_VIEWS.map((view) => ({
        key: `go:${view}`,
        name: PLAIN_WORDS[view].name,
        said: PLAIN_WORDS[view].said,
        where: view === 'settings' ? '' : 'Settings',
        group: 'Screen',
        does: () => ctx.go({ ...HOME, view }, 'push'),
      })),
      {
        key: 'go:all',
        name: 'Show every project',
        said: '',
        group: 'Do',
        does: () => ctx.filter({ projects: [] }),
      },
      ...themeActions(),
      ...talk.findable((id) => {
        ctx.screen('tade')
        // Once it is drawn where it is now.
        requestAnimationFrame(() => requestAnimationFrame(() => talk.reveal(id)))
      }),
    ]
  }

  return findableOn
}
