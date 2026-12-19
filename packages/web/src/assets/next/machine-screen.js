// The machine's overview, opened from its name in the sidebar: how it is, what
// waits on you there, its agents by what they are doing, its projects, the
// sign-ins it runs agents as, and its health. Read when it is first opened
// (`screens.js`). With nothing open, the pane is `empty.js`'s.
//
// `machineView` is pure (`test/desk-inbox.test.ts`).

import { el, into, keyed, textIn } from '../dom.js'
import { signInLabel } from '../figures.js'
import { rowsOf } from '../store.js'
import { factsIn, partOf } from './empty.js'
import { projectsIn, sectionsOf, shareSaid } from './folds.js'
import { inboxGroupOf } from './inbox.js'
import { listOf } from './list.js'
import { HOME, pathOf, shellPlace } from './place.js'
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

/** The sign-ins a machine runs agents as, each with what is left or why it cannot say. */
export function signInsOf(store) {
  const plans = rowsOf(store, 'plans')
  return plans.map((row) => ({
    key: row.id,
    name: signInLabel(row, plans)
      .replace(/^claude-code/, 'Claude')
      .replace(/^codex/, 'Codex'),
    // A remembered share is at least what it was; a window that started over is said as that.
    words:
      row.windows.length > 0 || (row.reset ?? []).length > 0
        ? [
            ...row.windows.map((one) => `${one.label} ${shareSaid(row, Math.round(one.used))}`),
            ...(row.reset ?? []).map((one) => `${one.label} reset`),
          ].join(', ')
        : row.pays === 'per-token'
          ? 'Paid per token'
          : (row.cannotTell ?? 'Its limits were not read yet'),
    tight: row.windows.some((one) => one.used >= 90),
    why: row.windows
      .map((one) => (one.resetsAt === null ? '' : untilSaid(Date.parse(one.resetsAt), Date.now())))
      .find((one) => one !== ''),
  }))
}

/** Everything the overview of the machine draws. */
export function machineView(store, rows, live) {
  const count = (group) => rows.filter((one) => one.group === group).length
  const waits = rows.filter((one) => {
    const group = inboxGroupOf(one)
    return group !== null && group !== 'running'
  }).length
  return {
    name: 'This machine',
    up: live,
    said: live ? 'Up, answering this page' : 'Not answering this page',
    waits,
    working: count('work'),
    idle: count('idle'),
    queued: rows.filter((one) => one.queued !== null).length,
    red: rows.filter((one) => one.task?.checks?.state === 'fail').length,
    health: healthOf(store.host),
    signIns: signInsOf(store),
    projects: projectsIn(store, rows),
    sections: sectionsOf(rows, HOME),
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
  const terminals = el('a', { class: 'btn', text: 'Shells' })
  const settings = el('a', {
    class: 'btn',
    text: 'Settings',
    attrs: { href: pathOf({ ...HOME, view: 'settings' }) },
  })
  into(shell.acts, inbox, terminals, settings)
  const said = el('p', { class: 'quiet machine-said' })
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
  into(shell.col, said, work.node, projects.node, signIns.node, health.node)
  inbox.setAttribute('href', pathOf(HOME))
  terminals.setAttribute('href', pathOf(shellPlace(null)))

  return {
    node: shell.node,
    title: shell.title,
    close() {},
    update({ store, rows, now }) {
      const view = machineView(store, rows, ctx.live?.() ?? true)
      textIn(shell.title, view.name)
      textIn(said, `${view.said}. ${figuresSaid(view)}.`)
      textIn(inbox, view.waits === 0 ? 'Inbox here' : `Inbox here: ${view.waits}`)
      list.update({
        sections: view.sections,
        place: HOME,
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
