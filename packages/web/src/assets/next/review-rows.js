// The reviews that wait for the person and are no task's here, as rows of the
// list: opened on the screen for reviews. Read once in a while, and only while
// somebody looks; a task's own review is its own row already.

import { HOME, machineOf, treePlace } from './place.js'
import { reviewSaid, treePath } from './tree-words.js'
import { hostsOf } from './work.js'

/** How often they are asked for. The machine answers out of a list it keeps itself. */
export const REVIEWS_MS = 120_000

export function reviewRows(ctx) {
  /** What each project said last, by project. */
  const held = new Map()

  async function read(host, mine) {
    mine.reading = true
    const tree = { project: host.project, of: '' }
    const answer = await ctx.ask('GET', treePath(tree, 'reviews'))
    mine.reading = false
    const body = answer.status === 200 ? answer.body : null
    if (body === null || body.why !== null) return
    mine.reviews = body.reviews.filter((one) => one.waitingOnYou)
    mine.tree = tree
    ctx.paint()
  }

  return {
    /** Ask again where it is time to. One that could not be read keeps what it said. */
    due(now) {
      if (globalThis.document?.visibilityState === 'hidden') return
      const on = machineOf(ctx)
      const hosts = hostsOf(ctx.store(), HOME)
      const keys = new Set(hosts.map((one) => `${on} ${one.key}`))
      for (const key of [...held.keys()]) if (!keys.has(key)) held.delete(key)
      for (const host of hosts) {
        const key = `${on} ${host.key}`
        const mine = held.get(key) ?? { on, at: null, reading: false, reviews: [], tree: null }
        held.set(key, mine)
        if (mine.reading || (mine.at !== null && now - mine.at < REVIEWS_MS)) continue
        mine.at = now
        void read(host, mine)
      }
    },
    /** A row for each that is no task's among `rows`. */
    rows(rows) {
      const tasks = new Set(rows.filter((one) => one.kind === 'task').map((one) => one.id))
      // A review read under two projects is one row.
      const seen = new Set()
      const said = [...held.values()].filter(
        (one) => one.tree !== null && one.on === machineOf(ctx),
      )
      for (const { reviews } of said)
        for (const one of reviews) if (tasks.has(one.task)) seen.add(one.url)
      const first = (one) => {
        if (one.url === '') return true
        if (seen.has(one.url)) return false
        seen.add(one.url)
        return true
      }
      return said.flatMap(({ reviews, tree }) =>
        reviews
          .filter((one) => !tasks.has(one.task) && first(one))
          .map((one) => ({
            kind: 'review',
            key: `review ${tree.project} ${one.number}`,
            id: `review:${tree.project}:${one.number}`,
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
