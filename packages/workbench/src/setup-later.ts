import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

// Whether the window still owes somebody the rest of setting up.
//
// The first run asks for programs, a project and a model and nothing else, so
// what it left out is said once, quietly, when an agent is working. Written
// down rather than derived: nothing else records "this machine was set up by
// the short first run" or "I was shown the rest and put it away". A home with
// no such file is one set up before this existed, which is offered nothing.

/** `owed`: say it once an agent works. `away`: put away for good. Null: never owed. */
export type SetupLater = 'owed' | 'away' | null

/** One word in a file of its own, in Tade's home. */
const fileIn = (home: string): string => join(home, 'setup-later')

const codeOf = (err: unknown): string | undefined => (err as NodeJS.ErrnoException).code

/** How it stands. Throws where the file is there and cannot be read. */
export function setupLater(home: string): SetupLater {
  try {
    const said = readFileSync(fileIn(home), 'utf8').trim()
    return said === 'owed' || said === 'away' ? said : null
  } catch (err) {
    if (codeOf(err) === 'ENOENT') return null
    throw err
  }
}

/** Owe it, unless it was ever owed here: what was put away is never owed again. */
export function oweSetup(home: string): void {
  mkdirSync(home, { recursive: true })
  try {
    writeFileSync(fileIn(home), 'owed\n', { mode: 0o600, flag: 'wx' })
  } catch (err) {
    if (codeOf(err) !== 'EEXIST') throw err
  }
}

/** Put it away for good. */
export function putSetupAway(home: string): void {
  mkdirSync(home, { recursive: true })
  writeFileSync(fileIn(home), 'away\n', { mode: 0o600 })
}
