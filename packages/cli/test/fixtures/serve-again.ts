import { appendFileSync, readFileSync } from 'node:fs'
import { retryUntilUp } from '../../src/serve-again.ts'

// A reloaded start that throws, then will not load once, then comes up: run by
// `serve-again.test.ts`.
//
//   node serve-again.ts <log>

const [log = '', asked] = process.argv.slice(2)
const say = (line: string) => appendFileSync(log, `${line}\n`)

if (asked === '--starts') {
  say(`asked ${process.env.TADE_SERVE_TRY === undefined ? 'untold' : 'told'}`)
  process.exit(readFileSync(log, 'utf8').split('asked').length > 2 ? 0 : 1)
}
const starting = retryUntilUp()
// As the home's lock is let go of.
process.on('exit', () => say('let go'))
const { failed, why } = starting?.tried ?? { failed: -1, why: '' }
if (failed === 0) {
  say(`start ${process.pid} ${failed} ${why}`)
  throw new Error('boom')
}
say(`up ${process.pid} ${failed} ${why}`)
starting?.settled()
setInterval(() => {}, 1_000)
