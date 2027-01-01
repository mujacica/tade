// How a background job's run and its end are said, in the list (`jobs-sheet.js`) and opened (`job-open.js`).

import { duration } from '../figures.js'

/** A run against its limit: `6m of 30m`, `6m` with none, `ran 3m` once it ended. */
export function runSaid(job, now) {
  const at = Date.parse(job.at)
  const until = job.endedAt === undefined ? now : Date.parse(job.endedAt)
  const took = Number.isNaN(at) ? '' : duration(Math.max(0, until - at))
  if (job.endedAt !== undefined) return took === '' ? '' : `ran ${took}`
  return typeof job.limit === 'number' ? `${took} of ${duration(job.limit * 1000)}` : took
}

/** How one ended, and its tone: `ok · exit 0`, `failed · exit 2`, `stopped · why`. */
export function endSaid(job) {
  if (job.how === 'finished') {
    const ok = job.said === 'exit 0'
    return { said: `${ok ? 'ok' : 'failed'} · ${job.said}`, tone: ok ? 'ok' : 'fail' }
  }
  return { said: job.said.replace(/^(stopped|lost): /, '$1 · '), tone: 'need' }
}
