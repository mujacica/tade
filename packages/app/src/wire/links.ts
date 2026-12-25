import type { Addressed } from '@tade/core/pure'
import { type SharePeople, sharesAnswer, type WebSharing } from '@tade/web'
import { type LinkAt, type LinkServer, linkAtOf, linkHere, linkThere, NO_LINK } from '../link-at.ts'
import { type MenuItem, menuPanel } from '../panels/menu/state.ts'
import { flash, type Menus, notify, type Subject, type Wiring } from './context.ts'
import { shareHere } from './web-shares.ts'

// The window's half of an address for everything (roam P1): Copy link on an
// agent's menu, a Search result (ctrl+k) and the Inbox card, the link the
// away view's page copies (`you.link`), and the links the orchestrator is
// handed in its tools' answers — every one through here, so they are one link.
// Where it goes is `link-at.ts`'s rule.
//
// **Share also hands what it made to somebody on the linked Tade Server**,
// where that server keeps this machine's shares and hands them to its people
// (`pickAtOf`): once the link is copied, a menu of that server's people,
// asked for then (`pick` over `tade/1`) and never kept past it. A pick is
// made by the server's own rules, as one on its desk, and shows in that
// person's Shared with you. With no such server, Share is the link alone.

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

export class Links implements Subject {
  private readonly wire: Wiring
  private readonly deps: LinksDeps
  /** The server's people for the share whose menu is open, as they were answered. */
  private offered: { share: string; there: SharePeople } | null = null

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
    if (sharing !== null && !('cannot' in made) && sharing.picksAt?.() != null)
      await this.offerPeople(sharing, made.id)
  }

  /** The linked server's people for a share just made, as a menu to hand it to one of them. */
  private async offerPeople(sharing: WebSharing, share: string): Promise<void> {
    const got = await sharesAnswer({ press: 'people', id: share, to: null }, '', sharing, '')
    if (got.there === null) {
      notify(this.wire, got.cannot)
      this.wire.draw()
      return
    }
    this.offered = { share, there: got.there }
    const title = `Share with somebody on ${got.there.server}`
    // Opened in place of the panel Share was pressed on — the file viewer —
    // which it puts back however it closes, where it was.
    const back = this.wire.state.panel ?? undefined
    const menu = { ...menuPanel({ kind: 'share-with', share }, title), back }
    this.wire.put({ ...this.wire.state, panel: menu })
    this.wire.draw()
  }

  menus(): Menus {
    return {
      'share-with': {
        title: () => `Share with somebody on ${this.offered?.there.server ?? 'the server'}`,
        items: (subject) =>
          this.offered?.share === subject.share ? peopleItems(this.offered.there) : [],
        choose: async (subject, item) => {
          const sharing = this.deps.sharing?.() ?? null
          this.offered = null
          if (sharing === null || !item.startsWith(PERSON)) return
          const to = item.slice(PERSON.length)
          const got = await sharesAnswer(
            { press: 'people', id: subject.share, to },
            '',
            sharing,
            '',
          )
          const said = got.there?.said ?? got.cannot ?? 'Nothing was said back.'
          const done = got.there?.given.some((one) => one.to === to) === true
          if (done) flash(this.wire, said)
          else notify(this.wire, said)
          this.wire.draw()
        },
      },
    }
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

/** A person's item in the menu: what is chosen, after this. */
const PERSON = 'person:'

/**
 * The server's people as the menu lists them: each who may be handed the
 * share, then each who has it already with until when, then how many more
 * the server did not name — never a person left out in silence.
 */
export function peopleItems(there: SharePeople): MenuItem[] {
  const given = new Map(there.given.map((one) => [one.to, one]))
  const items: MenuItem[] = there.people
    .filter((one) => !given.has(one.id))
    .map((one) => ({ id: `${PERSON}${one.id}`, label: one.name }))
  for (const one of there.given)
    items.push({
      id: `given:${one.to}`,
      label: one.name,
      off: `has it until ${one.until.slice(0, 10)}`,
    })
  if (there.more > 0)
    items.push({
      id: 'more',
      label: `${there.more} more on ${there.server}`,
      off: 'pick them on its desk',
    })
  if (items.length === 0)
    items.push({ id: 'nobody', label: 'Nobody else uses it', off: 'there is nobody to hand it to' })
  return items
}
