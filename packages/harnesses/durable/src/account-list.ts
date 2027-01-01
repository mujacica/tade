import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { AccountModels, neverRead } from '@tade/core/account-models'
import { renameSync } from '@tade/core/rename'

// One account's list of models where it is kept (`AccountModels`): read by the window's adapter,
// the orchestrator's and every agent's process, each of which may run beside the one that asked.
//
// Read synchronously, off a file of a few kilobytes and only when it changed: a launch line is
// made without waiting, and Pi asks a provider for its models on every lookup.

/** How long a look at the file stands before it is looked at again. */
const LOOK_MS = 1_000

export class AccountList {
  private readonly file: string | null
  private readonly account: string | null
  private readonly onWarning: (message: string) => void
  private held: AccountModels
  private stamp: string | null = null
  private lookedAt = Number.NEGATIVE_INFINITY

  /** `file` null keeps the list in this process alone. */
  constructor(
    file: string | null,
    account: string | null,
    onWarning: (message: string) => void = () => {},
  ) {
    this.file = file
    this.account = account
    this.onWarning = onWarning
    this.held = neverRead(account)
  }

  /** The list as it is kept now; one nobody read is `neverRead`. */
  now(fresh = false): AccountModels {
    if (this.file === null) return this.held
    const at = performance.now()
    if (!fresh && at - this.lookedAt < LOOK_MS) return this.held
    this.lookedAt = at
    try {
      const { mtimeMs, size, ino } = statSync(this.file)
      const stamp = `${mtimeMs} ${size} ${ino}`
      if (stamp === this.stamp) return this.held
      this.stamp = stamp
      this.held = { ...AccountModels.parse(JSON.parse(readFileSync(this.file, 'utf8'))) }
    } catch (err) {
      this.held = neverRead(this.account)
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') this.stamp = null
      // Said once for each file that would not read: the next ask writes it whole.
      else this.onWarning(`could not read the models kept in ${this.file}: ${String(err)}`)
    }
    return this.held
  }

  /** Keep a list, whole or not at all: other processes read it as it is written. */
  keep(list: AccountModels): void {
    this.held = list
    if (this.file === null) return
    mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 })
    const partial = `${this.file}.${process.pid}.${randomBytes(3).toString('hex')}`
    writeFileSync(partial, `${JSON.stringify(list, null, 2)}\n`, { mode: 0o600 })
    renameSync(partial, this.file)
    this.lookedAt = Number.NEGATIVE_INFINITY
  }
}
