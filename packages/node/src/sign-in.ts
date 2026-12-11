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
/** How long it has to print a token once the code is typed. */
export const SIGN_IN_TOKEN_MS = 60_000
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

/** The last of what it said, for a person to read where it failed — any token in it taken out. */
export function tailOf(said: string, most = 400): string {
  const text = plain(said)
    .replace(/sk-ant-[A-Za-z0-9_-]+/g, '<token>')
    .replace(/\s+/g, ' ')
    .trim()
  return text.length <= most ? text : `…${text.slice(-most)}`
}

/** One sign-in going on: its box, its way out, and the program's terminal. */
export class SigningIn {
  readonly id: string
  readonly box: Sandbox
  readonly socket: string
  readonly way: SignInWay
  readonly harness: string
  readonly person: string | null
  private said = ''
  private exited: { code: number | null } | null = null
  private readonly terminal: SandboxTerminal
  private readonly waking = new Set<() => void>()

  constructor(opts: {
    id: string
    box: Sandbox
    socket: string
    way: SignInWay
    harness: string
    person: string | null
    terminal: SandboxTerminal
  }) {
    this.id = opts.id
    this.box = opts.box
    this.socket = opts.socket
    this.way = opts.way
    this.harness = opts.harness
    this.person = opts.person
    this.terminal = opts.terminal
    this.terminal.onData((chunk) => {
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

  /** The code typed into the program, as a person at its terminal would. */
  type(code: string): void {
    this.terminal.write(`${code}\r`)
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
                `${this.way.argv.join(' ')} ended (${this.exited?.code ?? 'killed'}) before ${what}: ${tailOf(this.said) || 'it said nothing'}`,
              ),
            ),
          )
      }
      const timer = setTimeout(
        () =>
          done(() =>
            reject(
              new Error(
                `${this.way.argv.join(' ')} did not give ${what} within ${Math.round(ms / 1000)} seconds: ${tailOf(this.said) || 'it said nothing'}`,
              ),
            ),
          ),
        ms,
      )
      this.waking.add(look)
      look()
    })
  }

  /** Its terminal hung up, which ends the program. Safe twice. */
  close(): void {
    this.terminal.close()
  }
}
