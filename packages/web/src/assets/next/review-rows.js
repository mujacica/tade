// The reviews that wait for the person and are no task's here, as rows of the
// list: opened on the screen for reviews. Read once in a while, and only while
// somebody looks; a task's own review is its own row already.

import { HOME, treePlace } from './place.js'
import { reviewSaid, treePath } from './tree-words.js'
import { hostsOf } from './work.js'

/** How often they are asked for. The machine answers out of a list it keeps itself. */
export const REVIEWS_MS = 120_000

export function reviewRows(ctx) {
  /** What each project said last, by machine and project. */
  const held = new Map()

  async function read(host, mine) {
    mine.reading = true
    const tree = { project: host.project, of: '', on: host.machine }
    const answer = await ctx.ask('GET', treePath(tree, 'reviews'))
    mine.reading = false
    const body = answer.status === 200 ? answer.body : null
    if (body === null || body.why !== null) return
    mine.reviews = body.reviews.filter((one) => one.waitingOnYou)
    mine.tree = tree
    ctx.paint()
  }

  return {
    /** Ask again where it is time to. One that is not answering keeps what it said. */
    due(now) {
      if (globalThis.document?.visibilityState === 'hidden') return
      const hosts = hostsOf(ctx.store(), HOME).filter((one) => one.up)
      const keys = new Set(hosts.map((one) => one.key))
      for (const key of [...held.keys()]) if (!keys.has(key)) held.delete(key)
      for (const host of hosts) {
        const mine = held.get(host.key) ?? { at: null, reading: false, reviews: [], tree: null }
        held.set(host.key, mine)
        if (mine.reading || (mine.at !== null && now - mine.at < REVIEWS_MS)) continue
        mine.at = now
        void read(host, mine)
      }
    },
    /** A row for each that is no task's among `rows`. */
    rows(rows) {
      const tasks = new Set(
        rows.filter((one) => one.kind === 'task').map((one) => `${one.machine} ${one.id}`),
      )
      // Two machines that have the project have the same reviews: one row, this machine's first.
      const seen = new Set()
      const said = [...held.values()].filter((one) => one.tree !== null)
      said.sort((a, b) => Number(a.tree.on !== '') - Number(b.tree.on !== ''))
      for (const { reviews, tree } of said)
        for (const one of reviews) if (tasks.has(`${tree.on} ${one.task}`)) seen.add(one.url)
      const first = (one) => {
        if (one.url === '') return true
        if (seen.has(one.url)) return false
        seen.add(one.url)
        return true
      }
      return said.flatMap(({ reviews, tree }) =>
        reviews
          .filter((one) => !tasks.has(`${tree.on} ${one.task}`) && first(one))
          .map((one) => ({
            kind: 'review',
            key: `review ${tree.on} ${tree.project} ${one.number}`,
            id: `review:${tree.project}:${one.number}`,
            machine: tree.on,
            up: true,
            project: tree.project,
            name: `${one.said} ${one.title}`,
            group: 'review',
            task: null,
            queued: null,
            at: Number.isNaN(Date.parse(one.updated)) ? null : Date.parse(one.updated),
            what: `Review it: ${reviewSaid({ ...one, updated: '' }, 0)}`,
            tree: treePlace(HOME, tree, 'reviews', `${one.number}`),
          })),
      )
    },
  }
}
