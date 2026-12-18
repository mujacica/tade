import { stripVTControlCharacters } from 'node:util'
import type { Sandbox, SandboxTerminal } from '@tade/sandboxes-core'
import type { SignInWay } from './harnesses.ts'

// Signing in to a subscription inside a box (design §10.2 step 5): the
// harness's vendor's own program (`SignInWay`), unmodified, on a terminal in
// a box of its own whose only way out is a tunnel to that vendor's hosts.
//
// **The token never leaves the node.** The program prints a link, which the
// server hands the person; they open it on their own device and are given a
// code, which comes back the same way and is typed into the program; the
// program prints a token, which the node keeps as its owner's subscription
// (`NodeOptions.keep`) and answers only *that* it kept one. A device
// sign-in (`codex login --device-auth`) goes the other way round: it prints a
// code the person enters on the page, nothing comes back, and once they have
// it writes its sign-in into a home the node made for it (`SignInHome`), and
// the node keeps that file. The box is gone as soon as it has, or has failed,
// or the person never came back.
//
// What the program says is a terminal's — colour, cursor moves, a frame drawn
// again — so it is read without them (`plain`), and a link is handed on only
// where it points at the vendor (`linkIn`): a program that printed somewhere
// else to sign in is not one a person is sent to.

/** The task a sign-in box is filed under: nobody's work. */
export const SIGN_IN_TASK = 'tade/sign-in'

/**
 * How long a sign-in's box has to be made and its way out started. With
 * `SIGN_IN_LINK_MS` after it, the node answers — a link, or why not — well
 * inside the server's wait for one (`SIGN_IN_ASK_MS`), so the person reads
 * the node's own words rather than that it did not answer.
 */
export const SIGN_IN_BOX_MS = 40_000
/** How long a sign-in that failed waits for its box to be taken down before it says why. */
export const SIGN_IN_DOWN_MS = 10_000
/** How long a sign-in's program has to print its link. */
export const SIGN_IN_LINK_MS = 60_000
/**
 * How long its program has to show it took the code — anything drawn after
 * Enter — before the node says it did not: a stall said in seconds, not at
 * the end of the token's wait.
 */
export const SIGN_IN_TAKEN_MS = 10_000
/** How long it has to print a token once it took the code. */
export const SIGN_IN_TOKEN_MS = 60_000
/**
 * The pause between a pasted code and its Enter. A terminal app tells a paste
 * from typing by how it arrives, and an Enter that arrives *in* a paste is
 * part of the paste: `claude setup-token` put a 94-character code and its
 * `\r` written at once into its field and never submitted it (measured in
 * a gVisor box on ipax, 2.1.337; a 50 ms pause was enough, a short code
 * needed none). A person pastes, then presses Enter.
 */
export const SIGN_IN_PASTE_GAP_MS = 250
/** How long a sign-in waits for its person to come back with the code, before its box is let go. */
export const SIGN_IN_HELD_MS = 10 * 60_000
/** The most of what it said that is kept to read: a link and a token are each far less. */
const SAID_MOST = 64 * 1024

/** What a code a vendor's page gives a person may be: one line, no spaces. */
export const SIGN_IN_CODE = /^[A-Za-z0-9_#.~-]{1,1024}$/

/** What a terminal shows, as text: no escapes, and a carriage return a line's end. */
export function plain(text: string): string {
  return stripVTControlCharacters(text).replace(/\r\n?/g, '\n')
}

/** The first link in what it said that points at one of `hosts`; null where there is none yet. */
export function linkIn(said: string, hosts: readonly string[]): string | null {
  for (const one of plain(said).matchAll(/https:\/\/[^\s"'<>]+/g)) {
    if (!URL.canParse(one[0])) continue
    const url = new URL(one[0])
    const host = url.hostname.toLowerCase()
    if (hosts.some((at) => host === at || host.endsWith(`.${at}`))) return url.toString()
  }
  return null
}

/**
 * The one-time code a device sign-in printed for the person to enter at
 * `link`: the first thing shaped like `code` after the link, so nothing it
 * said before — its version, a banner — is taken for it. Null where there is
 * none yet.
 */
export function codeIn(said: string, link: string, code: RegExp): string | null {
  const text = plain(said)
  const at = text.indexOf(link)
  if (at < 0) return null
  return code.exec(text.slice(at + link.length))?.[0] ?? null
}

/**
 * `doing` within `ms`, or thrown in words naming `what` took longer — and
 * whatever it comes to after that, made or failed, handed to `late`, so
 * nothing it made is lost and no failure goes unsaid.
 */
export function within<T>(
  doing: Promise<T>,
  ms: number,
  what: string,
  late: (outcome: T | Error) => void,
): Promise<T> {
  return new Promise((resolve, reject) => {
    let over = false
    const timer = setTimeout(() => {
      over = true
      reject(new Error(`${what} took longer than ${Math.round(ms / 1000)}s`))
    }, ms)
    doing.then(
      (made) => {
        clearTimeout(timer)
        if (over) late(made)
        else resolve(made)
      },
      (cause: unknown) => {
        clearTimeout(timer)
        const failed = cause instanceof Error ? cause : new Error(String(cause))
        if (over) late(failed)
        else reject(failed)
      },
    )
  })
}

/**
 * What a terminal shows after `said`, as lines of text: the cursor followed
 * — moves, columns, erasing — so a full-screen program that draws with cursor
 * moves rather than spaces reads with its spaces, and a line redrawn in place
 * is read once. Lines with no letter or digit in them (a banner's art, a
 * box's border) are left out: what is kept is what it *says*.
 */
export function screenOf(said: string): string[] {
  let rows: string[][] = [[]]
  let row = 0
  let col = 0
  /** Where the screen's top is, for an absolute move: the last clear, or where reading began. */
  let top = 0
  const at = (r: number) => {
    while (rows.length <= r) rows.push([])
    return rows[r] as string[]
  }
  const put = (ch: string) => {
    const line = at(row)
    while (line.length < col) line.push(' ')
    line[col] = ch
    col += 1
  }
  const num = (text: string, fallback: number) => {
    const n = Number.parseInt(text, 10)
    return Number.isNaN(n) ? fallback : n
  }
  for (let i = 0; i < said.length; i++) {
    const ch = said[i] as string
    if (ch === '\x1b') {
      const next = said[i + 1]
      if (next === '[') {
        let j = i + 2
        while (j < said.length && !/[@-~]/.test(said[j] as string)) j++
        const params = said.slice(i + 2, j)
        const final = said[j]
        i = j
        if (params.startsWith('?') || params.startsWith('>') || params.startsWith('<')) continue
        const [first = '', second = ''] = params.split(';')
        const n = num(first, 1)
        if (final === 'A') row = Math.max(top, row - n)
        else if (final === 'B' || final === 'E') {
          row += n
          if (final === 'E') col = 0
        } else if (final === 'F') {
          row = Math.max(top, row - n)
          col = 0
        } else if (final === 'C') col += n
        else if (final === 'D') col = Math.max(0, col - n)
        else if (final === 'G') col = Math.max(0, n - 1)
        else if (final === 'H' || final === 'f') {
          row = top + Math.max(0, num(first, 1) - 1)
          col = Math.max(0, num(second, 1) - 1)
        } else if (final === 'K') {
          const line = at(row)
          const how = num(first, 0)
          if (how === 0) line.length = Math.min(line.length, col)
          else if (how === 1) for (let k = 0; k <= col && k < line.length; k++) line[k] = ' '
          else line.length = 0
        } else if (final === 'J') {
          const how = num(first, 0)
          if (how === 2 || how === 3) {
            rows = [[]]
            top = 0
            row = 0
          } else if (how === 0) {
            at(row).length = Math.min(at(row).length, col)
            rows.length = row + 1
          }
        }
        continue
      }
      if (next === ']') {
        // An operating system command: a title, a link's target — up to its end.
        const bell = said.indexOf('\x07', i + 2)
        const st = said.indexOf('\x1b\\', i + 2)
        const ends = [bell, st].filter((one) => one >= 0)
        i = ends.length === 0 ? said.length : Math.min(...ends) + (Math.min(...ends) === st ? 1 : 0)
        continue
      }
      i += 1
      continue
    }
    if (ch === '\r') col = 0
    else if (ch === '\n') {
      row += 1
      col = 0
    } else if (ch === '\b') col = Math.max(0, col - 1)
    else if (ch === '\t') col = (Math.floor(col / 8) + 1) * 8
    else if (ch >= ' ') put(ch)
  }
  return rows
    .map((line) => line.join('').trimEnd())
    .filter((line) => /[\p{L}\p{N}]/u.test(line))
    .map((line) => line.trim().replace(/ {3,}/g, '  '))
}

/**
 * The last of what it shows, for a person to read where it failed — as its
 * screen reads (`screenOf`), a line each, and any token in it taken out.
 */
export function tailOf(said: string, most = 600): string {
  const text = screenOf(said)
    .join('\n')
    .replace(/sk-ant-[A-Za-z0-9_-]+/g, '<token>')
    .trim()
  return text.length <= most ? text : `…${text.slice(-most)}`
}

/** What a program last showed, said after why it stopped: its screen's words, a line each. */
export function shown(said: string): string {
  const tail = tailOf(said)
  return tail === '' ? 'It showed nothing.' : `Its screen:\n${tail}`
}

/**
 * Where a sign-in is, as its node can tell it — each a real thing seen, never
 * a guess on a clock: `waiting` for its person, the code `typed`, its
 * program `checking` it (it drew something after Enter), a `token` it
 * printed or a sign-in it wrote, that `kept`.
 */
export type SignInStage = 'waiting' | 'typed' | 'checking' | 'token' | 'kept'

/** One sign-in going on: its box, its way out, and the program's terminal. */
export class SigningIn {
  readonly id: string
  readonly box: Sandbox
  readonly socket: string
  readonly way: SignInWay
  /** What is signed in to, as the desk names it: `claude`, `chatgpt`. */
  readonly account: string
  readonly person: string | null
  private said = ''
  /** Everything it ever said, counted: what it said is cut to its last `SAID_MOST`. */
  private heard = 0
  /** Whether it asked its terminal for bracketed paste, as it last said. */
  private bracketed = false
  private now: { stage: SignInStage; since: number; within: number | null } = {
    stage: 'waiting',
    since: Date.now(),
    within: null,
  }
  private exited: { code: number | null } | null = null
  private readonly terminal: SandboxTerminal
  private readonly waking = new Set<() => void>()

  constructor(opts: {
    id: string
    box: Sandbox
    socket: string
    way: SignInWay
    account: string
    person: string | null
    terminal: SandboxTerminal
  }) {
    this.id = opts.id
    this.box = opts.box
    this.socket = opts.socket
    this.way = opts.way
    this.account = opts.account
    this.person = opts.person
    this.terminal = opts.terminal
    this.terminal.onData((chunk) => {
      // A mode said across two chunks is read with the end of the one before.
      const seen = this.said.slice(-8) + chunk
      const on = seen.lastIndexOf('\x1b[?2004h')
      const off = seen.lastIndexOf('\x1b[?2004l')
      if (on !== off) this.bracketed = on > off
      this.heard += chunk.length
      this.said = (this.said + chunk).slice(-SAID_MOST)
      for (const wake of this.waking) wake()
    })
    this.terminal.onExit((code) => {
      this.exited = { code }
      for (const wake of this.waking) wake()
    })
  }

  /** How its program ended — its exit code, null where it was killed — or undefined while it runs. */
  get ended(): number | null | undefined {
    return this.exited === null ? undefined : this.exited.code
  }

  /** Where it is (`SignInStage`), how long it has been there, and how long that stage may last. */
  get stage(): { stage: SignInStage; ms: number; within: number | null } {
    return {
      stage: this.now.stage,
      ms: Math.max(0, Date.now() - this.now.since),
      within: this.now.within,
    }
  }

  /** It moved on to `stage`, which may last `within` ms where it has a deadline of its own. */
  moved(stage: SignInStage, within: number | null = null): void {
    this.now = { stage, since: Date.now(), within }
  }

  /** How much it has said so far, to tell later what it said after. */
  get count(): number {
    return this.heard
  }

  /** What it said after it had said `count` (`count`), as much of it as is kept. */
  since(count: number): string {
    const after = this.heard - count
    return after <= 0 ? '' : this.said.slice(-after)
  }

  /**
   * The code given to the program as a person gives it: pasted — inside
   * bracketed paste where it asked for that, as a terminal does — and then,
   * after a pause, Enter on its own (`SIGN_IN_PASTE_GAP_MS` says why).
   */
  async type(code: string, gap = SIGN_IN_PASTE_GAP_MS): Promise<void> {
    this.terminal.write(this.bracketed ? `\x1b[200~${code}\x1b[201~` : code)
    await new Promise((resolve) => setTimeout(resolve, gap))
    this.terminal.write('\r')
  }

  /**
   * What `find` finds in what it has said, once it has said it: thrown, in
   * words and with the last of what it said, where it ended first or said
   * nothing of the kind within `ms`.
   */
  until<T>(find: (said: string) => T | null, ms: number, what: string): Promise<T> {
    return new Promise((resolve, reject) => {
      const done = (end: () => void) => {
        clearTimeout(timer)
        this.waking.delete(look)
        end()
      }
      const look = () => {
        const found = find(this.said)
        if (found !== null) return done(() => resolve(found))
        if (this.exited !== null)
          return done(() =>
            reject(
              new Error(
                `${this.way.argv.join(' ')} ended (${this.exited?.code ?? 'killed'}) before ${what}. ${shown(this.said)}`,
              ),
            ),
          )
      }
      const timer = setTimeout(
        () =>
          done(() =>
            reject(
              new Error(
                `${this.way.argv.join(' ')} did not give ${what} within ${Math.round(ms / 1000)} seconds. ${shown(this.said)}`,
              ),
            ),
          ),
        ms,
      )
      this.waking.add(look)
      look()
    })
  }

  /** The end of what it showed, for a person to read beside why it stopped (`shown`). */
  get screen(): string {
    return shown(this.said)
  }

  /** Its terminal hung up, which ends the program. Safe twice. */
  close(): void {
    this.terminal.close()
  }
}
