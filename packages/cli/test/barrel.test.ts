import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { describe, expect, it } from 'vitest'

// The commands that only read a file or two never load `@tade/core`'s barrel.
//
// The barrel is every module of the domain — 140 files, and through them the
// disk, the clock and `child_process` — and it was the floor under every
// command: `tade notes` loaded 264 modules where the three files of core it
// uses and zod come to 123, and the barrel was about 0.3 s of the 0.55 s of
// CPU it took. These import core by file (`@tade/core/memory`), and each file
// on their path does too, so one `from '@tade/core'` anywhere on it brings the
// whole of it back — which is what this asks the real binary about, by the
// modules Node loaded, rather than reading imports by hand.

const bin = fileURLToPath(new URL('../src/bin.ts', import.meta.url))
const BARREL = fileURLToPath(new URL('../../core/src/index.ts', import.meta.url))

/** A hook that says, as Node exits, every file it loaded. */
const RECORD = `data:text/javascript,${encodeURIComponent(`
import { registerHooks } from 'node:module'
const loaded = new Set()
registerHooks({ load(url, context, next) { loaded.add(url); return next(url, context) } })
process.on('exit', () => process.stderr.write('\\nLOADED ' + JSON.stringify([...loaded]) + '\\n'))
`)}`

async function loadedBy(args: readonly string[]): Promise<string[]> {
  const { stderr } = await promisify(execFile)(
    process.execPath,
    ['--import', RECORD, bin, ...args],
    { timeout: 120_000 },
  )
  const line = stderr.split('\n').find((l) => l.startsWith('LOADED '))
  if (line === undefined) throw new Error(`no record of what loaded:\n${stderr}`)
  return (JSON.parse(line.slice('LOADED '.length)) as string[])
    .filter((url) => url.startsWith('file:'))
    .map((url) => fileURLToPath(url))
}

describe('the commands that read a file or two', () => {
  it.each([['notes'], ['summary'], ['schedules'], ['config'], ['usage']])(
    '`tade %s --help` loads core by file, never its barrel',
    async (command) => {
      const loaded = await loadedBy([command, '--help'])
      // The record is real: the command's own module is in it.
      expect(loaded.some((file) => file.endsWith(`commands/${command}.ts`))).toBe(true)
      expect(loaded).not.toContain(BARREL)
    },
  )
})
