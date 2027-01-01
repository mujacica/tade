import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

// Node's own rename is refused on Windows while anybody has the file open, so
// whatever Tade writes whole goes through `@tade/core/rename`, which waits.

const ROOT = fileURLToPath(new URL('..', import.meta.url))

/** What calls Node's own: the one rename, and what runs on a Tade Server's Linux alone. */
const OWN = [
  /^packages\/core\/src\/rename\.ts$/,
  /^packages\/(server|node|sandboxes)\//,
  // Depends on nothing of Tade's, so it has no `@tade/core` to ask: Node's own is what it falls back
  // to where its caller handed it no other (`Renaming`), and what runs here hands it this one.
  /^packages\/protocol\/src\/linked\.ts$/,
]

it('is the only rename in what runs on a person’s machine', () => {
  const files = execFileSync('git', ['ls-files', '-z', 'packages'], { cwd: ROOT, encoding: 'utf8' })
    .split('\0')
    .filter((path) => /\/src\/.*\.ts$/.test(path) && !OWN.some((one) => one.test(path)))
  expect(files.length).toBeGreaterThan(1_000)
  const around = files.filter((path) =>
    /import \{[^}]*\brename(Sync)?\b[^}]*\} from 'node:fs(\/promises)?'/.test(
      readFileSync(join(ROOT, path), 'utf8'),
    ),
  )
  expect(around).toEqual([])
})

it('is handed to what cannot ask for it, wherever that is called on a person’s machine', () => {
  const calls = execFileSync(
    'git',
    ['grep', '-hE', '-A14', 'await keepLinked\\(|new StreamCopy\\(', '--', 'packages/cli/src'],
    { cwd: ROOT, encoding: 'utf8' },
  )
  const made = calls.match(/await keepLinked\(|new StreamCopy\(/g) ?? []
  expect(made.length).toBeGreaterThan(5)
  expect(calls.match(/\{ rename \},?\s*\)/g)).toHaveLength(made.length)
})
