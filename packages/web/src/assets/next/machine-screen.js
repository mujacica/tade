// One machine's overview, opened from its name in the sidebar: how it is, what
// waits on you there, its agents by what they are doing, its projects, the
// sign-ins it runs agents as, and its health. Read when it is first opened
// (`screens.js`); where things stand across every machine is `standing.js`.
//
// Filtering by machine is the Inbox's (its filter); this only ever opens.
// `machineView` is pure (`test/desk-inbox.test.ts`).

import { el, into, keyed, textIn } from '../dom.js'
import { shortClockOf, signInLabel } from '../figures.js'
import { machinesOf, storesDrawn } from '../machines.js'
import { rowsOf } from '../store.js'
import { projectsIn, sectionsOf } from './folds.js'
import { inboxGroupOf } from './inbox.js'
import { listOf } from './list.js'
import { HOME, machineNamed, pathOf, shellPlace, shellsThere } from './place.js'
import { factsIn, partOf } from './standing.js'
import { untilSaid } from './words.js'

const GB = 1024 ** 3

/** Bytes as a person reads them: `12 GB`, `512 MB`. */
export function bytesSaid(bytes) {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes)) return ''
  if (bytes >= GB) return `${(bytes / GB).toFixed(bytes >= 10 * GB ? 0 : 1)} GB`
  return `${Math.round(bytes / 1024 ** 2)} MB`
}

/** A machine's figures as facts: each one only where it said. */
export function healthOf(host) {
  if (host === null || host === undefined) return []
  const facts = []
  if (host.cpu !== null) facts.push({ name: 'Processors', words: `${Math.round(host.cpu)}% busy` })
  if (host.memory !== null) {
    const share = Math.round((host.memory.used / host.memory.total) * 100)
    facts.push({
      name: 'Memory',
      words: `${share}% used, ${bytesSaid(host.memory.total - host.memory.used)} free`,
      tight: share >= 90,
    })
  }
  if (host.disk !== null) {
    const share = Math.round(((host.disk.total - host.disk.free) / host.disk.total) * 100)
    facts.push({
      name: 'Disk',
      words: `${bytesSaid(host.disk.free)} free of ${bytesSaid(host.disk.total)}`,
      tight: share >= 90,
    })
  }
  if (host.tade !== null) {
    const n = host.tade.processes
    facts.push({
      name: 'Tade and its agents',
      words: `${n} ${n === 1 ? 'process' : 'processes'}, ${bytesSaid(host.tade.memory)}`,
    })
  }
  return facts
}

/** How a machine stands, in words: up, or since when it is not. */
function stateSaid(machine, row, live) {
  if (machine === '') return live ? 'Up, answering this page' : 'Not answering this page'
  if (row === undefined) return 'Not heard from'
  if (row.state === 'up') return 'Up'
  return `${row.state[0].toUpperCase()}${row.state.slice(1)} since ${shortClockOf(row.since)}`
}

/** The sign-ins a machine runs agents as, each with what is left or why it cannot say. */
export function signInsOf(store) {
  const plans = rowsOf(store, 'plans')
  return plans.map((row) => ({
    key: row.id,
    name: signInLabel(row, plans)
      .replace(/^claude-code/, 'Claude')
      .replace(/^codex/, 'Codex'),
    words:
      row.windows.length > 0
        ? row.windows.map((one) => `${one.label} ${Math.round(one.used)}%`).join(', ')
        : row.pays === 'per-token'
          ? 'Paid per token'
          : (row.cannotTell ?? 'Its limits were not read yet'),
    tight: row.windows.some((one) => one.used >= 90),
    why: row.windows
      .map((one) => (one.resetsAt === null ? '' : untilSaid(Date.parse(one.resetsAt), Date.now())))
      .find((one) => one !== ''),
  }))
}

/**
 * Everything the overview of one machine draws: `machine` is its name, this
 * machine's empty. Null where no such machine is known here.
 */
export function machineView(store, rows, machine, live) {
  const drawn = storesDrawn(store, machine)[0]
  const row = machinesOf(store).find((one) => one.name === machine)
  if (drawn === undefined && row === undefined) return null
  const mine = rows.filter((one) => one.machine === machine)
  const count = (group) => mine.filter((one) => one.group === group).length
  const waits = mine.filter((one) => {
    const group = inboxGroupOf(one)
    return group !== null && group !== 'running'
  }).length
  const up = machine === '' ? live : row?.state === 'up'
  return {
    machine,
    name: machine === '' ? 'This machine' : machine,
    up,
    said: stateSaid(machine, row, live),
    waits,
    working: count('work'),
    idle: count('idle'),
    queued: mine.filter((one) => one.queued !== null).length,
    red: mine.filter((one) => one.task?.checks?.state === 'fail').length,
    health: healthOf(machine === '' ? store.host : (row?.host ?? null)),
    signIns: drawn === undefined ? [] : signInsOf(drawn.store),
    projects: projectsIn(store, rows, [machine]),
    sections: sectionsOf(mine, { ...HOME, machines: [machine] }),
  }
}

/** A line of figures: only what is not nought, said with what it counts. */
const figuresSaid = (view) =>
  [
    view.waits === 0 ? '' : `${view.waits} ${view.waits === 1 ? 'needs' : 'need'} you`,
    view.working === 0 ? '' : `${view.working} working`,
    view.idle === 0 ? '' : `${view.idle} idle`,
    view.queued === 0 ? '' : `${view.queued} queued`,
    view.red === 0 ? '' : `${view.red} with red checks`,
  ]
    .filter((one) => one !== '')
    .join(' · ') || 'Nothing running'

export function machineScreen(ctx, shell) {
  const inbox = el('a', { class: 'btn' })
  const terminals = el('a', { class: 'btn', text: 'Terminals' })
  const settings = el('a', {
    class: 'btn',
    text: 'Settings',
    attrs: { href: pathOf({ ...HOME, view: 'settings' }) },
  })
  into(shell.acts, inbox, terminals, settings)
  const said = el('p', { class: 'quiet machine-said' })
  const none = el('p', { class: 'empty' })
  const work = partOf('Agents')
  const list = listOf(ctx)
  list.node.classList.add('in-work')
  work.body.append(list.node)
  const projects = partOf('Projects')
  const projectList = el('ul', { class: 'machine-links' })
  projects.body.append(projectList)
  const signIns = partOf('Sign-ins')
  const signInList = el('dl', { class: 'machine-facts' })
  signIns.body.append(signInList)
  const health = partOf('Health')
  const healthList = el('dl', { class: 'machine-facts' })
  health.body.append(healthList)
  into(shell.col, said, none, work.node, projects.node, signIns.node, health.node)
  let was = null

  return {
    node: shell.node,
    title: shell.title,
    close() {},
    update({ store, rows, place, now }) {
      const machine = place.on
      const view = machineView(store, rows, machine, ctx.live?.() ?? true)
      if (was !== machine) {
        was = machine
        shell.scroll.scrollTop = 0
      }
      textIn(shell.title, view?.name ?? machineNamed(machine))
      none.hidden = view !== null
      textIn(
        none,
        store.had ? `${machineNamed(machine)} is not known here.` : 'Asking the machine…',
      )
      for (const part of [work, projects, signIns, health]) part.node.hidden = view === null
      if (view === null) return
      textIn(said, `${view.said}. ${figuresSaid(view)}.`)
      textIn(inbox, view.waits === 0 ? 'Inbox here' : `Inbox here: ${view.waits}`)
      inbox.setAttribute('href', pathOf({ ...HOME, machines: [machine] }))
      // A shell is typed into on its own machine's Desk (`shellsThere`).
      terminals.setAttribute(
        'href',
        pathOf(machine === '' ? shellPlace(null) : shellsThere(machine)),
      )
      settings.hidden = machine !== ''
      list.update({
        sections: view.sections,
        place: { ...HOME, machines: [machine] },
        open: null,
        now,
        none: 'No agent and nothing queued here.',
      })
      keyed(
        projectList,
        view.projects,
        (one) => one.name,
        () => into(el('li'), el('a', { class: 'machine-link' })),
        (item, one) => {
          const link = item.firstChild
          const parts = [
            one.need === 0 ? '' : `${one.need} ${one.need === 1 ? 'needs' : 'need'} you`,
            one.work === 0 ? '' : `${one.work} working`,
            one.queue === 0 ? '' : `${one.queue} queued`,
          ].filter((part) => part !== '')
          textIn(link, parts.length === 0 ? one.name : `${one.name} · ${parts.join(' · ')}`)
          link.setAttribute('href', pathOf({ ...HOME, view: 'project', project: one.name }))
        },
      )
      projects.node.hidden = view.projects.length === 0
      factsIn(signInList, view.signIns)
      signIns.node.hidden = view.signIns.length === 0
      factsIn(healthList, view.health)
      health.node.hidden = view.health.length === 0
    },
  }
}
