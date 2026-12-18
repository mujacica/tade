import type { Unclosed } from '@tade/core'
import type { ServerTade, ServerTadeOptions } from './server-tade.ts'

// Every user's own Tade on a Tade Server (design §4.2: one orchestrator per
// user): the owner's, opened first and always, and on a team's server one
// more for every user using it — opened as somebody joins or is put back, and
// closed as somebody is taken off, made a stranger by the switch to personal,
// or the server stops. Closing one is closing a window: its agents carry on in
// their boxes, and opening it again picks its conversation back up.
//
// Changes are applied one at a time, in order, so a join and a take-off in
// quick succession never open and close the same Tade at once.

export interface ServerTadesOptions extends Omit<ServerTadeOptions, 'user'> {
  /** How one user's Tade is opened: `openServerTade`, unless a test says. */
  open?: (opts: ServerTadeOptions) => Promise<ServerTade>
}

export class ServerTades {
  private readonly opts: ServerTadesOptions
  private readonly held = new Map<string, ServerTade>()
  private changing: Promise<void> = Promise.resolve()
  private unlisten: () => void = () => {}
  private unheld: () => void = () => {}
  private closed = false

  private constructor(opts: ServerTadesOptions) {
    this.opts = opts
  }

  /**
   * Open the owner's Tade, which must open — the server's own work is held by
   * it — and then everybody else's that the mode says uses the server, each
   * of which is said and skipped where it will not open.
   */
  static async open(opts: ServerTadesOptions): Promise<ServerTades> {
    const tades = new ServerTades(opts)
    const owner = await tades.openOne(opts.server.owner)
    tades.held.set(owner.user, owner)
    await tades.follow()
    tades.unlisten = opts.server.team.onChange(() => {
      tades.changing = tades.changing
        .then(() => tades.follow())
        .catch((err: unknown) =>
          tades.say(`who uses the server changed, and their Tades did not follow: ${whyOf(err)}`),
        )
    })
    // The desk's Start it again, on People and You.
    tades.unheld = opts.server.holdTades((user) => tades.again(user))
    return tades
  }

  /** The owner's Tade. */
  get owner(): ServerTade {
    return this.held.get(this.opts.server.owner) as ServerTade
  }

  /** Whose Tades are open now. */
  users(): string[] {
    return [...this.held.keys()]
  }

  /** The Tade of a user, while it is open. */
  of(user: string): ServerTade | null {
    return this.held.get(user) ?? null
  }

  /**
   * Close one user's Tade and open it again — the desk's Start it again — in
   * turn with every other change. Never the owner's, which holds the server's
   * own work: that one starts again with the server. Thrown, in words, where
   * they do not use the server now or it would not open.
   */
  again(user: string): Promise<void> {
    if (user === this.opts.server.owner)
      return Promise.reject(
        new Error('the owner’s Tade is the server’s own: it starts again with the server'),
      )
    const done = this.changing.then(async () => {
      if (this.closed) throw new Error('the server is stopping')
      if (!this.opts.server.team.active().some((one) => one.id === user))
        throw new Error('they do not use the server now')
      const open = this.held.get(user)
      if (open) {
        this.held.delete(user)
        for (const left of await open.close().catch((err: unknown) => [{ name: user, error: err }]))
          this.say(
            `${user}’s Tade did not close cleanly: ${left.name}${left.error === undefined ? '' : `: ${whyOf(left.error)}`}`,
          )
      }
      this.held.set(user, await this.openOne(user))
    })
    // The asker hears a failure, and the server's log too; the changes after it go on.
    this.changing = done.catch((err: unknown) =>
      this.say(`${user}’s Tade did not start again: ${whyOf(err)}`),
    )
    return done
  }

  /** Wait for whatever changes are under way. */
  settled(): Promise<void> {
    return this.changing
  }

  private openOne(user: string): Promise<ServerTade> {
    const open =
      this.opts.open ??
      (async (opts: ServerTadeOptions) => (await import('./server-tade.ts')).openServerTade(opts))
    const { open: _open, ...rest } = this.opts
    return open({ ...rest, user })
  }

  private say(message: string): void {
    ;(this.opts.trouble ?? ((said: string) => process.stderr.write(`${said}\n`)))(message)
  }

  /** Open the Tades of those using the server now that are not open, and close those of who is not. */
  private async follow(): Promise<void> {
    if (this.closed) return
    const owner = this.opts.server.owner
    const using = new Set(this.opts.server.team.active().map((one) => one.id))
    for (const [user, tade] of this.held) {
      if (user === owner || using.has(user)) continue
      this.held.delete(user)
      for (const left of await tade.close().catch((err: unknown) => [{ name: user, error: err }]))
        this.say(
          `${user}’s Tade did not close cleanly: ${left.name}${left.error === undefined ? '' : `: ${whyOf(left.error)}`}`,
        )
    }
    for (const user of using) {
      if (this.held.has(user) || this.closed) continue
      try {
        this.held.set(user, await this.openOne(user))
      } catch (err) {
        this.say(`${user}’s Tade did not start: ${whyOf(err)}. What they say waits for it.`)
      }
    }
  }

  /** Close every Tade, the owner's last. What would not close, named. */
  async close(): Promise<Unclosed[]> {
    this.closed = true
    this.unlisten()
    this.unheld()
    await this.changing
    const left: Unclosed[] = []
    const owner = this.opts.server.owner
    for (const [user, tade] of this.held) {
      if (user === owner) continue
      left.push(...(await tade.close().catch((err: unknown) => [{ name: user, error: err }])))
    }
    const ownerTade = this.held.get(owner)
    this.held.clear()
    if (ownerTade)
      left.push(...(await ownerTade.close().catch((err: unknown) => [{ name: owner, error: err }])))
    return left
  }
}

function whyOf(err: unknown): string {
  if (err === undefined) return ''
  return err instanceof Error ? err.message : String(err)
}
