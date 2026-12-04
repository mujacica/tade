// The few words and the one address of a project's work that the list needs before
// any of its screens is opened: the rest is `trees.js`, read with the first of them.

import { momentSaid } from './work.js'

export const capital = (said) => (said === '' ? '' : said[0].toUpperCase() + said.slice(1))
export const many = (n, one, more = `${one}s`) => `${n} ${n === 1 ? one : more}`
export const joined = (list) => list.filter((one) => one !== '').join(', ')

/** What is asked of a project, whichever of its trees is open. */
const OF_PROJECT = new Set(['reviews', 'review', 'patch'])

/** Where one thing is asked for: this machine's route, or another's through this one. */
export function treePath(tree, kind, asked = {}) {
  const path =
    tree.on === '' ? `/api/tree/${kind}` : `/api/there/tree/${encodeURIComponent(tree.on)}/${kind}`
  const query = new URLSearchParams({ project: tree.project })
  if (tree.of !== '' && !OF_PROJECT.has(kind)) query.set('task', tree.of)
  for (const [name, said] of Object.entries(asked)) if (said !== '') query.set(name, String(said))
  return `${path}?${query}`
}

const REVIEW_CHECKS = {
  passed: 'checks green',
  failed: 'checks red',
  running: 'checks running',
  none: 'no checks',
}
const REVIEW_ASKED = {
  approved: 'approved',
  'changes requested': 'changes asked for',
  'review required': 'not approved yet',
  none: 'not approved yet',
}

/** A review's own line. */
export function reviewSaid(one, now) {
  return joined([
    `${capital(one.state)} by ${one.author}`,
    REVIEW_CHECKS[one.checks] ?? `checks ${one.checks}`,
    REVIEW_ASKED[one.decision] ?? one.decision,
    one.conflicts ? 'has conflicts' : '',
    one.updated === '' ? '' : momentSaid(one.updated, now),
  ])
}
