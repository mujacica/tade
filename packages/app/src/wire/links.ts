import type { Addressed } from '@tade/core/pure'
import type { WebSharing } from '@tade/web'
import { type LinkAt, type LinkServer, linkAtOf, linkHere, linkThere, NO_LINK } from '../link-at.ts'
import { flash, notify, type Wiring } from './context.ts'
import { shareHere } from './web-shares.ts'

// The window's half of an address for everything (roam P1): Copy link on an
// agent's menu, a Search result (ctrl+k) and the Inbox card, the link the
// away view's page copies (`you.link`), and the links the orchestrator is
// handed in its tools' answers — every one through here, so they are one link.
// Where it goes is `link-at.ts`'s rule.

/** What a link needs of the rest of the window. */
export interface LinksDeps {
  /** The linked Tade Servers, as they are held (`Servers.linked`). */
  servers: () => readonly LinkServer[]
  /** Where this machine's away view answers, or null while it is off (`Away.address`). */
  away: () => string | null
  /** The terminal's clipboard; false where it could not be reached. */
  copy: (text: string) => Promise<boolean>
  /** Shares (`web-shares.ts`), where they are kept: Share makes a link through them. */
  sharing?: () => WebSharing | null
}

export class Links {
  private readonly wire: Wiring
  private readonly deps: LinksDeps

  constructor(wire: Wiring, deps: LinksDeps) {
    this.wire = wire
    this.deps = deps
  }

  /** Where links to work here go, or null where nothing would answer one. */
  at(): LinkAt | null {
    return linkAtOf(this.deps.servers(), this.deps.away())
  }

  /** The link to something here, or null. */
  here(of: Addressed): string | null {
    return linkHere(this.at(), of)
  }

  /** The link to something on the linked server of that name, or null. */
  there(server: string, of: Addressed): string | null {
    return linkThere(this.deps.servers(), server, of)
  }

  /**
   * Share: one press makes a link anybody can read `what` by, at this
   * machine's away view, and puts it on the clipboard — said with how long it
   * lasts, or the link itself where the clipboard could not be reached.
   */
  async share(what: { task: string; document: string | null; changes: boolean }): Promise<void> {
    const sharing = this.deps.sharing?.() ?? null
    const made =
      sharing === null
        ? { cannot: 'Shares are not kept here.' }
        : await shareHere(sharing, what, this.deps.away())
    if ('cannot' in made) notify(this.wire, made.cannot)
    else if (await this.deps.copy(made.link)) flash(this.wire, `copied a link · ${made.said}`)
    else notify(this.wire, `${made.link} · ${made.said}`)
    this.wire.draw()
  }

  /**
   * Put the link on the clipboard and say so, or say the link itself where
   * the clipboard could not be reached, or why there is none.
   */
  async copy(of: Addressed, server: string | null = null): Promise<void> {
    const link = server === null ? this.here(of) : this.there(server, of)
    if (link === null) {
      notify(this.wire, server === null ? NO_LINK : `${server} has no address here, so no link`)
      this.wire.draw()
      return
    }
    if (await this.deps.copy(link)) flash(this.wire, `copied ${link}`)
    else notify(this.wire, link)
    this.wire.draw()
  }
}
