import type { Health } from '@tade/core'
import { sameTarget, type Target } from '../../hits.ts'
import { blank, box, type Drawn, Row } from '../../ui.ts'
import type { PanelContext } from '../context.ts'
import { bodyRows, type Line, panelSize } from '../frame.ts'
import { askingCard, deviceLines, left, wrap } from './cards.ts'
import { AWAY_CONTROLS, type AwayPanel, awayPanel } from './state.ts'

// The AWAY VIEW panel: what is listening, who is asking to be let in, the
// code to scan, and every device that already is.
//
// Pure, like every panel drawing. Everything it says arrives on `ctx.away`,
// which the subject that owns the server fills in each frame.
//
// **Four things it must always say, and the order they are said in.** What is
// on, and who could reach it — before the code, because somebody about to
// hold a phone up to a screen has already decided and the moment to say
// *anybody on this wifi can read it* is before that. Then a device at the
// door, **above the code**: it is the one question on the panel, it has a
// minute, and drawn under twenty rows of code it was scrolled out of sight on
// any ordinary terminal. Then the code. Then every device there is, because
// seeing the whole list is the real mitigation against one having been minted
// by something on this machine (`DEVICES_AND_AGENTS`).
//
// **Options and values, and a clause where somebody is deciding.** Every
// paired device is the person's own, so a device's block is who it is, where
// it came from, its passkey and Sign out — nothing to tick. The whole
// sentences are each setting's `means`, the README and `add-away-surface`.
// What is listening is a status line in words, and the one sentence a person
// must not miss is one clause beside Disconnect everything.
//
// **Nothing cuts its own rows to fit.** The middle — the question, the code
// and the device list — is one scrolling region: a code drawn half and a
// device list ending in `+3 more` are the same bug, and on a short terminal
// what you do is scroll. The head (what is on) and the foot (the clause about
// this machine's agents, and Disconnect everything) are always drawn, because
// those two are the ones a person must not be able to miss.

/** Everything the panel draws, as the subject that owns the server has it. */
export interface AwayView {
  /** Whether a listener is up now — not what the config says. */
  listening: boolean
  /** `loopback` or `lan`, as the surface was turned on. */
  bind: 'loopback' | 'lan'
  /** What is bound, as `host:port`. Empty when nothing is. */
  bound: readonly string[]
  /**
   * The addresses a phone could actually reach, as `routesOf`'s rule allows:
   * never a link-local and never an internal one. Empty is `no network`, said
   * as that rather than drawn as a code nobody can reach.
   */
  reachable: readonly string[]
  /** What this machine is called in a sentence: `this Mac`, `this machine`. */
  machine: string
  /** This laptop's own door, with the port the listener actually bound. Null while off. */
  local: { url: string; loopback: string } | null
  /** The phone's HTTPS door and who must prove themselves there. Null while off. */
  remote: { url: string | null; said: string } | null
  /** The pairing URL the code carries, and how long it has left. */
  ticket: { url: string; secondsLeft: number } | null
  /** The code itself, as half-block rows. Empty where it could not be made. */
  code: readonly string[]
  /**
   * Somebody is waiting to be let in: what it calls itself, where it came
   * from in words (`whereFrom`), the address itself where that is worth
   * checking and empty where it is this machine, and the seconds it has left
   * of how many it was given.
   */
  asking: {
    label: string
    from: string
    address: string
    secondsLeft: number
    seconds: number
  } | null
  devices: readonly AwayDevice[]
  /** How many streams are open now. A count, and the liveness of the page. */
  streams: number
  /** Said under the status line when a LAN bind is on. `LAN_IS_PLAINTEXT_SHORT`. */
  lan: string
  /** Said under the status line when the public listener is up. `PUBLIC_IS_THE_INTERNET_SHORT`. */
  internet: string
  /**
   * The public name, where one is set and the away view is on: whether Caddy's
   * socket is up, and the lines under the status line — its certificate and
   * whether Tade is behind, or why nothing listens for Caddy. Loud ones first.
   */
  public: { name: string; up: boolean; lines: readonly Health[] } | null
  /**
   * The home network's door, where it is on (`surfaces.web.network`): its
   * `name:port`, whether it came up, and the plain-http page that serves the
   * certificate a phone installs once — or why it is not up. Absent is off.
   */
  network?: { at: string; up: boolean; ca: string | null; said: string } | null
  /**
   * The tailnet's door (`tailnet.ts`): its name and who that lets in, where
   * Tailscale serves the away view — or, with no name, why a phone is sent to
   * the home network's door instead. Absent is never asked.
   */
  tailnet?: { name: string | null; said: string } | null
  /**
   * Why no code is drawn where none can be: a plain `lan` bind pairs nothing
   * (`LAN_CANNOT_PAIR`), because a phone paired over plain http could never
   * log in. Absent where a code can be made.
   */
  cannotPair?: string
  /** Said always, beside Disconnect everything. `DEVICES_SEEN_BY_AGENTS`. */
  agents: string
  /** What could not be done, in Tade's own words. */
  problem: string | null
}

export interface AwayDevice {
  id: string
  /** The person's own words about their own phone. Drawn as text, never markup. */
  label: string
  /**
   * Where it paired from, in words (`whereFrom`): `this Mac`, `your network`,
   * `Tailscale`. Never the address — what another device is, from here, is a
   * name, a place and a date.
   */
  from: string
  /**
   * A machine link `tade web pair --owner` minted before machine links were
   * gone: listed, and answering nothing. Said on its row, first. Absent is
   * not one.
   */
  owner?: boolean
  pairedAt: number
  /**
   * When it last used its passkey, where it made one: whether it can still
   * act from a public name is the question about a phone gone missing. Absent
   * is none.
   */
  passkey?: number
  /**
   * When it made its passkey, where it made one. In the minutes after pairing
   * its session alone may make one (`passkeys.ts`), so a cookie copied in
   * those minutes becomes a phone with a passkey of its own: when it was made,
   * beside when the device paired, is how somebody tells theirs from that.
   */
  passkeyMade?: number
  /**
   * Why it reads and acts on nothing, where that is so: paired in the clear,
   * so its credential crossed a network (`Device.clear`), or paired on the
   * public name with no passkey made there (`proven`). Said on its row,
   * because a device like that looks like any other otherwise.
   */
  readsOnly?: 'in the clear' | 'no passkey'
  /** Whether it has a live stream open now. */
  live: boolean
}

/** How wide the box may be. Wide enough for a code and its quiet zone. */
const WIDEST = 74

export function away(panel: AwayPanel, ctx: PanelContext): Drawn {
  const { skin } = ctx
  const { width, inner, rows: room } = panelSize(ctx, { max: WIDEST })
  const row = () => new Row(inner, skin, ctx.pointer)
  const view = ctx.away
  if (view === null) {
    const said = 'The away view is not wired up here.'
    return box(
      'AWAY VIEW',
      [blank(inner), row().space().text(said, skin.hint).build()],
      width,
      skin,
      {
        corner: 'esc',
      },
    )
  }

  const head = headOf(view, ctx, inner, true)
  const foot = footOf(view, ctx, inner, panel.said)
  const middle = middleOf(panel, view, ctx, inner, true)
  const space = Math.max(1, room - head.length - foot.length)
  const drawn =
    middle.lines.length === 0
      ? { rows: [] as Line[] }
      : bodyRows(
          {
            lines: middle.lines,
            width: inner,
            room: Math.min(space, middle.lines.length),
            scroll: panel.scroll,
            chosen: middle.chosen,
          },
          ctx,
        )
  return box('AWAY VIEW', [...head, ...drawn.rows, ...foot], width, skin, { corner: 'esc' })
}

/**
 * The panel's body with no box and no scrolling of its own: what is on, a
 * device at the door, the code and its link, the devices, and the foot.
 *
 * For the Away page of Settings, which draws it under the switch that turned
 * the away view on — the same lines rather than a second drawing of them, so
 * the two can never say different things about one code. The page is its own
 * scrolling region; no device is chosen in it, because the keyboard there
 * walks the settings — and for the same reason the card draws no key caps.
 */
export function awayLines(view: AwayView, ctx: PanelContext, inner: number): Line[] {
  return [
    ...headOf(view, ctx, inner, false).slice(1),
    ...middleOf(awayPanel(), view, ctx, inner, false).lines,
    ...footOf(view, ctx, inner),
  ]
}

/**
 * What is on, and who could reach it, in words — with the port at the right.
 * Always drawn, and always first.
 *
 * Off, the panel offers the way to the switch (`away-settings`, the strip's
 * chip's own action) rather than a sentence saying where it is — and not on
 * the Settings page, which is where that switch already is.
 */
function headOf(view: AwayView, ctx: PanelContext, inner: number, panel: boolean): Line[] {
  const { skin } = ctx
  const row = () => new Row(inner, skin, ctx.pointer)
  const lines: Line[] = [blank(inner)]
  const settings: Target = { kind: 'action', name: 'away-settings' }
  const status = { said: state(view), tone: tone(view, skin) }
  if (!view.listening) {
    const go = (r: Row) => r.button('Settings › Away view', settings).space()
    lines.push(
      ...(panel ? withControl(row, inner, status, go, settings) : said(row, inner, status)),
    )
  } else {
    // The port at the right where both fit, and under it where they do not:
    // the addresses behind it are what the link below already says.
    const port = portOf(view.bound)
    const one = status.said.length + 2 + port.length + 2 <= inner
    const line = row().space().text(status.said, status.tone)
    if (port === '' || one) lines.push(line.right((r) => r.text(port, skin.hint).space()).build())
    else lines.push(line.build(), ...said(row, inner, { said: port, tone: skin.hint }))
  }
  if (view.bind === 'lan' && view.listening) {
    // Above the code, because the moment to say this is before somebody holds
    // a phone up to the screen. One clause: the whole of it, with the way out,
    // is the bind setting's own `means`.
    lines.push(...said(row, inner, { said: `▲ ${view.lan}`, tone: skin.waiting }))
  }
  if (view.public !== null) {
    // The internet, said the way a LAN is and for the same reason; then what
    // the health look found, a loud line red and first, because a certificate
    // running out on a box nobody is looking at is the one nobody may miss.
    const where = view.public.up
      ? `● ${view.public.name}: ${view.internet}`
      : `○ ${view.public.name}`
    lines.push(
      ...said(row, inner, { said: where, tone: view.public.up ? skin.waiting : skin.hint }),
    )
    for (const one of view.public.lines) {
      const tone = one.loud ? skin.bad : skin.hint
      lines.push(...said(row, inner, { said: `${one.loud ? '▲' : ' '} ${one.said}`, tone }))
    }
  }
  lines.push(blank(inner))
  return lines
}

/** The question, the code and the devices: the part that scrolls. */
function middleOf(
  panel: AwayPanel,
  view: AwayView,
  ctx: PanelContext,
  inner: number,
  keys: boolean,
): { lines: Line[]; chosen: { from: number; to: number } | null } {
  const { skin } = ctx
  const row = () => new Row(inner, skin, ctx.pointer)
  const lines: Line[] = []
  if (view.asking !== null) lines.push(...askingCard(view.asking, ctx, inner, keys), blank(inner))
  // Off, there is nothing to reach and the status line has said so; the
  // devices still follow, because the list is the mitigation either way.
  if (view.listening) lines.push(...addressesOf(view, ctx, inner), blank(inner))

  const live = view.devices.filter((one) => one.live).length
  const count =
    view.devices.length === 0
      ? ''
      : `${view.devices.length} paired${live === 0 ? '' : ` · ${live} connected`}`
  lines.push(row().space().text('DEVICES', skin.label).space(2).text(count, skin.hint).build())
  if (view.devices.length === 0) {
    lines.push(row().space().text('No device has been paired.', skin.hint).build())
    return { lines, chosen: null }
  }
  const starts: number[] = []
  for (const [at, device] of view.devices.entries()) {
    lines.push(blank(inner))
    starts.push(lines.length)
    const chosen = panel.moved && at === panel.chosen
    lines.push(...deviceLines(device, chosen, ctx, inner))
  }
  // Where the chosen device is in the whole region, so scrolling follows it:
  // an offset anchored in the rows it was drawn on would move when the code
  // did. Null until somebody moved the keyboard into the list — see `moved` —
  // and once the wheel has let go of it (`following`).
  if (!panel.following) return { lines, chosen: null }
  const which = Math.min(panel.chosen, view.devices.length - 1)
  const from = starts[which] ?? lines.length - 1
  const to = (starts[which + 1] ?? lines.length + 1) - 2
  return { lines, chosen: { from, to } }
}

/** The two ways in: this laptop without a login, and phones through HTTPS with one. */
function addressesOf(view: AwayView, ctx: PanelContext, inner: number): Line[] {
  const { skin } = ctx
  const row = () => new Row(inner, skin, ctx.pointer)
  const remote = view.remote
  const lines: Line[] = [row().space().text('THIS LAPTOP', skin.label).build()]
  if (view.local === null) {
    lines.push(...said(row, inner, { said: 'Nothing is listening on localhost.', tone: skin.hint }))
  } else {
    lines.push(
      ...linkLines(view.local.url, ctx, inner, AWAY_CONTROLS.localOpen, AWAY_CONTROLS.localCopy),
      ...said(row, inner, {
        said: `No pairing or passkey needed on ${view.machine}.`,
        tone: skin.done,
      }),
      ...said(row, inner, { said: `Also ${view.local.loopback}`, tone: skin.hint }),
    )
  }
  // With no HTTPS door there is still the old, optional pairing on this laptop.
  // It stays on the laptop's card, never drawn as a phone's localhost address.
  if (
    (remote === null || remote.url === null) &&
    view.ticket?.url.startsWith('http://localhost:')
  ) {
    lines.push(blank(inner), ...pairingOf(view, ctx, inner, 'OPTIONAL PAIRING ON THIS LAPTOP'))
  }
  lines.push(blank(inner), row().space().text('PHONE & OTHER DEVICES', skin.label).build())
  if (remote === null || remote.url === null) {
    lines.push(
      ...said(row, inner, {
        said: `Not set up — ${remote?.said ?? 'nothing is listening'}`,
        tone: skin.waiting,
      }),
    )
    return lines
  }
  lines.push(
    ...said(row, inner, { said: remote.url, tone: skin.link }),
    ...said(row, inner, { said: remote.said, tone: skin.hint }),
    ...pairingOf(view, ctx, inner),
  )
  return lines
}

/** A heading with New code at its right, then the code, its link and how to use them. */
function pairingOf(
  view: AwayView,
  ctx: PanelContext,
  inner: number,
  title = 'PAIR A DEVICE',
): Line[] {
  const { skin } = ctx
  const row = () => new Row(inner, skin, ctx.pointer)
  const code: Target = { kind: 'control', id: AWAY_CONTROLS.code }
  const heading = row().space().text(title, skin.label)
  if (view.bind === 'lan' && view.reachable.length === 0) {
    // `routesOf` says there is no way off this machine. A code for an address
    // nobody can reach is worse than saying so.
    return [
      heading.build(),
      row().space().text('No network: nothing could reach this machine.', skin.bad).build(),
    ]
  }
  if (view.cannotPair !== undefined && view.ticket === null) {
    return [heading.build(), ...said(row, inner, { said: view.cannotPair, tone: skin.waiting })]
  }
  const lines: Line[] = [heading.right((r) => r.chip('New code', code).space()).build()]
  // No row between the heading and the code: the code carries its own quiet
  // zone, and a row of ours on top of it is three empty rows.
  if (view.ticket === null) return lines
  // **A code that does not fit is not drawn.** `fitTo` would cut every row of
  // it to the panel's width, and a cut QR is one that scans as nothing while
  // looking exactly like one that works — the single worst thing this panel
  // could draw. Said instead, with the address, which is the half a narrow
  // window can still carry.
  const widest = Math.max(0, ...view.code.map((line) => line.length))
  if (view.code.length === 0 || widest + 2 > inner) {
    const narrow = 'This window is too narrow to draw the code — widen it.'
    lines.push(...said(row, inner, { said: narrow, tone: skin.waiting }))
  } else {
    for (const line of view.code) lines.push(row().space(2).text(line, skin.you).build())
  }
  lines.push(blank(inner), ...linkLines(view.ticket.url, ctx, inner))
  // How to use it, in what is true of this address: a phone can only follow a
  // code to a name it can reach, and `localhost` on a phone is the phone — what
  // to name instead is the Trusted hostnames row's to say.
  const phone = view.bind === 'lan' || view.ticket.url.startsWith('https://')
  const how = phone
    ? 'Scan it with a phone’s camera, or open the link'
    : `Open the link on ${view.machine}`
  lines.push(
    ...said(row, inner, { said: `${how} · ${left(view.ticket.secondsLeft)}`, tone: skin.hint }),
  )
  // **The home network's https is trusted once per phone**, so the code's
  // https link opens only after that: where to go first, over plain http.
  const ca = view.network?.up === true ? view.network.ca : null
  if (ca !== null && view.ticket.url.startsWith(`https://${view.network?.at}/`)) {
    lines.push(
      ...said(row, inner, {
        said: `First time on a phone? Trust this machine: ${ca}`,
        tone: skin.hint,
      }),
    )
  }
  return lines
}

/**
 * The address the code carries, with `Open` and `Copy` at the right of the
 * line it ends on, or on a line of their own under it where they do not fit.
 *
 * Over as many lines as it takes. An address is the one thing on this panel
 * somebody may have to read out or type, so a cut one is no address at all —
 * and unlike a sentence it cannot be broken on a space.
 *
 * **The address is `Open` too**: a press on it is that control, carried out
 * by the subject holding the ticket, so the address itself is never in a hit.
 * It is a link in the terminal's own sense as well (`hyperlink`), for a
 * terminal that offers its own open and copy on one.
 */
function linkLines(
  url: string,
  ctx: PanelContext,
  inner: number,
  openId: string = AWAY_CONTROLS.open,
  copyId: string = AWAY_CONTROLS.copy,
): Line[] {
  const { skin } = ctx
  const open: Target = { kind: 'control', id: openId }
  const copy: Target = { kind: 'control', id: copyId }
  const buttons = (r: Row) => r.chip('Open', open).space().chip('Copy', copy).space()
  const look = (part: string) => skin.hyperlink(url, skin.link(part))
  const line = (part: string) => new Row(inner, skin, ctx.pointer).space().text(part, look, open)
  const parts = chunks(url, inner - 2)
  const last = parts.pop() ?? ''
  const lines = parts.map((part) => line(part).build())
  const beside = line(last).right(buttons).build()
  if (beside.hits.some((hit) => sameTarget(hit.target, copy))) return [...lines, beside]
  return [...lines, line(last).build(), new Row(inner, skin, ctx.pointer).right(buttons).build()]
}

/**
 * The foot, which is never scrolled: anything that went wrong, and the clause
 * about this machine's agents beside Disconnect everything — the two things a
 * person must not be able to scroll past.
 *
 * **Disconnect everything is destructive and not what the panel is for**, so
 * it is grey until the pointer is on it and red then (`harm`), the clause
 * beside it saying why it is there at all.
 */
function footOf(
  view: AwayView,
  ctx: PanelContext,
  inner: number,
  why: string | null = null,
): Line[] {
  const { skin } = ctx
  const row = () => new Row(inner, skin, ctx.pointer)
  const lines: Line[] = [blank(inner)]
  if (view.problem !== null) {
    lines.push(row().space().text(`▲ ${view.problem}`, skin.bad).build())
  }
  // Why a key did nothing, here rather than over the card: the foot is never
  // scrolled, and the card is exactly what was out of view.
  for (const part of why === null ? [] : wrap(`▲ ${why}`, inner - 3)) {
    lines.push(row().space().text(part, skin.waiting).build())
  }
  const all: Target = { kind: 'control', id: AWAY_CONTROLS.all }
  lines.push(
    ...withControl(
      row,
      inner,
      { said: view.agents, tone: skin.hint },
      (r) => r.button('Disconnect everything', all, 'harm').space(),
      all,
    ),
  )
  return lines
}

/**
 * A line with its control pinned at the right, or the control on a line of
 * its own under it where the two do not fit: `Row` drops a right-hand group
 * that does not fit whole, and **a control is never what gets cut**.
 */
function withControl(
  row: () => Row,
  inner: number,
  text: Said,
  control: (r: Row) => Row,
  target: Target,
): Line[] {
  const one = row().space().text(text.said, text.tone).right(control).build()
  const drawn = one.hits.some((hit) => sameTarget(hit.target, target))
  return drawn ? [one] : [...said(row, inner, text), row().right(control).build()]
}

/** Words in one tone, as many lines as they take: wrapped, never cut. */
interface Said {
  said: string
  tone: (text: string) => string
}

function said(row: () => Row, inner: number, text: Said): Line[] {
  return wrap(text.said, inner - 3).map((part) => row().space().text(part, text.tone).build())
}

/** The one line that says what is on, and who could reach it. */
function state(view: AwayView): string {
  if (!view.listening) return '○ Off — nothing is listening'
  if (view.bind === 'lan') return '● On — anyone on your network can reach it'
  if (view.tailnet?.name != null) return `● On — ${view.machine} and your tailnet reach it`
  if (view.network?.up === true) return `● On — ${view.machine} and your home network reach it`
  // Its public name is said on the line under this one, with who that lets in.
  if (view.public?.up === true) return `● On — ${view.machine} and its public name reach it`
  return `● On — only ${view.machine} can reach it`
}

function tone(view: AwayView, skin: PanelContext['skin']): (text: string) => string {
  if (!view.listening) return skin.hint
  return view.bind === 'lan' ? skin.waiting : skin.done
}

/** The port, or ports, out of what is bound: `127.0.0.1:7654` and `[::1]:7654` are one port. */
function portOf(bound: readonly string[]): string {
  const ports = [...new Set(bound.map((one) => one.slice(one.lastIndexOf(':') + 1)))]
  if (ports.length === 0) return ''
  return `${ports.length === 1 ? 'port' : 'ports'} ${ports.join(', ')}`
}

/** A value with no spaces in it, as lines that fit: an address. */
function chunks(said: string, width: number): string[] {
  const most = Math.max(8, width)
  const out: string[] = []
  for (let at = 0; at < said.length; at += most) out.push(said.slice(at, at + most))
  return out.length === 0 ? [said] : out
}
