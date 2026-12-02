import { mkdirSync, readFileSync } from 'node:fs'
import { rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

// Which hub was given everything said here, and owns the conversation since
// (`machine.orchestrator`): one line in this home, written once the hub said
// it has it all and taken away as the switch is turned off.
//
// On disk, and beside the switch rather than in it, because the two are
// different facts: the switch is what the person asked for, and this is that
// it has happened — so a Tade opened with the switch on and nothing handed
// over yet starts its own orchestrator, and one opened after starts none, the
// hub reached or not. Read as it opens, before anything is drawn or started.

export const OWNER_FILE = 'hub-owner.json'

export class HubOwner {
  private readonly path: string
  private held: string | null

  constructor(home: string) {
    this.path = join(home, OWNER_FILE)
    this.held = read(this.path)
  }

  /** The hub that has everything said here, or null. */
  get hub(): string | null {
    return this.held
  }

  async is(hub: string, at: number): Promise<void> {
    mkdirSync(join(this.path, '..'), { recursive: true })
    const next = `${this.path}.next`
    await writeFile(next, `${JSON.stringify({ hub, at: new Date(at).toISOString() })}\n`, {
      mode: 0o600,
    })
    await rename(next, this.path)
    this.held = hub
  }

  async none(): Promise<void> {
    await rm(this.path, { force: true })
    this.held = null
  }
}

function read(path: string): string | null {
  let text: string
  try {
    text = readFileSync(path, 'utf8')
  } catch (err) {
    // Never given. Anything else is a file that is there and cannot be read,
    // and starting an orchestrator of its own over it would fork what the hub owns.
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw err
  }
  try {
    const one = JSON.parse(text) as { hub?: unknown } | null
    return typeof one?.hub === 'string' ? one.hub : null
  } catch (err) {
    // Not one this wrote: handed over again, which gives the hub only what it lacks.
    if (err instanceof SyntaxError) return null
    throw err
  }
}
