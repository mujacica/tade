import { spawnSync } from 'node:child_process'
import { tadeHome } from '@tade/core'
import { missing } from '../src/machine.ts'

// Everything a film is made with, installed with no window: each press the
// Video page would offer here, in its order, run as it would run it. For a
// machine that is nobody's, like the one `.github/workflows/films.yml` has.

const ctx = { home: tadeHome(), env: process.env, settings: {} }
for (let before = ''; ; ) {
  const [next] = missing(ctx)
  if (!next) break
  if (!next.install) throw new Error(`${next.what}: ${next.cannot}`)
  if (next.what === before) throw new Error(`${next.what} was installed, and is still not found`)
  before = next.what
  process.stdout.write(`\n${next.install.title}: ${next.install.command}\n`)
  const ran = spawnSync(next.install.command, { shell: true, stdio: 'inherit' })
  if (ran.error) throw ran.error
  if (ran.status !== 0)
    throw new Error(`${next.install.title} ended with ${ran.status ?? ran.signal}`)
}
process.stdout.write('\nEverything a film is made with is here.\n')
