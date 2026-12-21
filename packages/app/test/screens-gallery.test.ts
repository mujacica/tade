import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'

const SCRIPT = fileURLToPath(new URL('../scripts/screens.ts', import.meta.url))

it('draws the gallery on the goldens’ UTC clock in another local zone', () => {
  const out = join(tmp('tade-screen-gallery-'), 'screens.html')
  execFileSync(process.execPath, [SCRIPT, out], {
    env: { ...process.env, TZ: 'Europe/Berlin' },
    stdio: 'pipe',
  })
  const gallery = readFileSync(out, 'utf8')
  const names = ['an-agent-on-an-account', 'an-agent-that-finished']
  const status = (name: string): string | undefined =>
    new RegExp(`<section class="([^"]+)"><h2>${name} `).exec(gallery)?.[1]
  expect(names.map(status)).toEqual(['unchanged', 'unchanged'])
})
