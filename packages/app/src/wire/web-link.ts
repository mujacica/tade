import { type ConnectWhere, mintConnectTicket, type Tickets, ticketed } from '@tade/web'
import { openerForLink } from '../editor.ts'
import { AWAY_CONTROLS } from '../panels/away/state.ts'
import { CONNECT_CONTROLS } from '../panels/settings/connect.ts'
import { flash, type Wiring } from './context.ts'
import { launch } from './launch.ts'

// The pairing link's two buttons, `Open` and `Copy`, and a press on the link
// itself, which is `Open`: there on the AWAY VIEW panel and on the Away page
// of Settings alike, because both draw the same lines.
//
// **The link carries a ticket, and a ticket is a credential** — whoever
// presents it first is asked in. So it is read here from the one place it
// lives, the window's own ticket store, at the moment of the press: never out
// of a hit, a control's name or anything else drawn, and never said. What the
// flash says is the act and not the address, a failure is the panel's own
// `problem` in Tade's words, and nothing here journals, logs or tells the
// orchestrator anything at all.
//
// Opened the way the window opens every link — `openerForLink`, started by
// the window's `open` seam, detached in its own group (`launch`) — so a test
// is handed one that records the command rather than reaching a browser.
//
// And the guided pages that connect a source, from Settings › Intake: the
// same two buttons over an address that is no credential — the pages ask for
// none on this machine's own door — so the flash may say what it did.

/** Whether a control is one of the link's, for `carryLink`. */
export function isLink(control: string): boolean {
  return control === AWAY_CONTROLS.open || control === AWAY_CONTROLS.copy
}

/** Whether a control is the laptop's own localhost link, which holds no ticket. */
export function isLocalLink(control: string): boolean {
  return control === AWAY_CONTROLS.localOpen || control === AWAY_CONTROLS.localCopy
}

/** Open or copy the localhost address read from the listener at the press. */
export async function carryLocalLink(
  wire: Wiring,
  control: string,
  url: string | null | undefined,
  deps: { copy(text: string): Promise<boolean> },
): Promise<void> {
  if (url === null || url === undefined) throw new Error('Away is not listening on localhost now.')
  if (control === AWAY_CONTROLS.localOpen) {
    const opener = openerForLink(url)
    if (opener.kind === 'detached') await (wire.opts.open ?? launch)(opener)
    flash(wire, 'opened Away on this laptop')
    return
  }
  if (!(await deps.copy(url))) throw new Error('The localhost address could not be copied.')
  flash(wire, 'copied the localhost address')
}

/**
 * Open the link the panel draws now, or copy it. Throws a sentence for the
 * panel to say where none is outstanding — a code that ran out between the
 * frame and the press — or the clipboard would not take it.
 */
export async function carryLink(
  wire: Wiring,
  control: string,
  tickets: Pick<Tickets, 'outstanding'>,
  deps: { copy(text: string): Promise<boolean> },
): Promise<void> {
  await carryPairingLink(wire, control, tickets.outstanding(wire.now())[0]?.url, deps)
}

/**
 * Open a pairing link, or copy it: this machine's own, or the one another
 * machine wrote for its tab (`remote-away.ts`), read where it is held at the
 * press. Undefined is a code that ran out.
 */
export async function carryPairingLink(
  wire: Wiring,
  control: string,
  url: string | undefined,
  deps: { copy(text: string): Promise<boolean> },
): Promise<void> {
  if (url === undefined) throw new Error('That code has run out: press New code for another.')
  if (control === AWAY_CONTROLS.open) {
    const opener = openerForLink(url)
    if (opener.kind === 'detached') await (wire.opts.open ?? launch)(opener)
    flash(wire, 'opened the pairing link')
    return
  }
  if (!(await deps.copy(url))) throw new Error('The pairing link could not be copied.')
  flash(wire, 'copied the pairing link')
}

/** Whether a control is one of Settings › Intake's connect row, for `carryConnect`. */
export function isConnect(control: string): boolean {
  return control === CONNECT_CONTROLS.open || control === CONNECT_CONTROLS.copy
}

/**
 * Open the guided pages that connect a source, or copy where they are: read
 * at the press from the listener as it is then (`connectWhere`), never out of
 * what was drawn — and with a ticket minted at the press on the link
 * (`connect-tickets.ts`), which every press on the pages carries, so what is
 * drawn is the address and what is opened or copied is the way in. Throws a
 * sentence where nothing serves them any more, or the clipboard would not
 * take it.
 */
export async function carryConnect(
  wire: Wiring,
  control: string,
  where: ConnectWhere,
  deps: { copy(text: string): Promise<boolean> },
): Promise<void> {
  if (where.url === null) throw new Error(`The connect pages are not here: ${where.why}.`)
  const url = ticketed(where.url, (await mintConnectTicket(wire.opts.home, wire.now())).ticket)
  if (control === CONNECT_CONTROLS.open) {
    const opener = openerForLink(url)
    if (opener.kind === 'detached') await (wire.opts.open ?? launch)(opener)
    flash(wire, 'opened the connect pages')
    return
  }
  if (!(await deps.copy(url))) throw new Error('Where the connect pages are could not be copied.')
  flash(wire, 'copied where the connect pages are')
}
