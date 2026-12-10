// A GitHub App being made from the desk (wizard step 4): the word the server
// minted for GitHub to carry back, and what came of exchanging GitHub's code.
//
// Kept in the server's home, not in memory, and remembered past the exchange,
// so nothing between the press and the answer can lose an App GitHub made:
//
// - **A restart** finds the word again: it is in `github-making.json`, `0600`.
// - **A repeat of the same return** — a reload of `/setup/github/made`, the
//   page asked again after signing in, a second POST racing the first — gets
//   the first one's answer: one still exchanging is waited on, one that was
//   made is answered as made. GitHub's code is exchanged once, never twice.
// - **A failed exchange keeps the word**, so it is said as GitHub's failure
//   and can be tried again, rather than read the next time as a word nobody
//   sent.
//
// A word GitHub never carried back lives ten minutes from the press; one that
// made an App lives ten minutes from the making, to answer a reload with. Eight
// at most are kept. Nothing in the file is a credential — the code is spent
// once exchanged, and the App's key goes to the config, never here.

import { chmodSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** How long a GitHub App's making may take, from the press to GitHub sending the browser back. */
export const MAKING_MS = 10 * 60_000

/** The file in the server's home the makings are kept in. */
export const MAKING_FILE = 'github-making.json'

/** The most makings kept: a press minted past this pushes out the oldest. */
const MAKINGS_KEPT = 8

/** What making an App answers the desk with. */
export interface AppMade {
  name: string
  install: string
}

/** How the return came out: made, or why not, in words for the page. */
export type MakingAnswer =
  | { ok: true; made: AppMade }
  | { ok: false; status: 404 | 409 | 502; why: string }

interface Making {
  until: number
  /** GitHub's code, once a return brought one: the only one this word is exchanged for. */
  code?: string
  /** What the exchange made, once it did. */
  made?: AppMade
}

export class GithubMakings {
  private readonly path: string
  private readonly clock: () => number
  /** Exchanges under way, by word: a second return waits on the first. */
  private readonly exchanging = new Map<string, Promise<MakingAnswer>>()

  constructor(home: string, clock: () => number) {
    this.path = join(home, MAKING_FILE)
    this.clock = clock
  }

  /** A new word for GitHub to carry back. */
  mint(state: string): void {
    const kept = this.read()
    const order = Object.keys(kept)
    while (order.length >= MAKINGS_KEPT) delete kept[order.shift() as string]
    kept[state] = { until: this.clock() + MAKING_MS }
    this.write(kept)
  }

  /**
   * GitHub's return with `code` under `state`: exchanged by `exchange` the
   * first time, the same answer every time after. `exchange` throws a sentence
   * for the page where GitHub did not make it.
   */
  finish(
    state: string,
    code: string,
    exchange: (code: string) => Promise<AppMade>,
  ): Promise<MakingAnswer> {
    // Everything up to `exchanging.set` is synchronous, so two returns at once
    // cannot both find nothing under way and both exchange.
    const under = this.exchanging.get(state)
    const kept = this.read()
    const making = kept[state]
    if (making === undefined) {
      return Promise.resolve({
        ok: false,
        status: 404,
        why: 'this server sent GitHub no such word, or it was more than ten minutes ago',
      })
    }
    if (making.code !== undefined && making.code !== code) {
      return Promise.resolve({
        ok: false,
        status: 409,
        why: making.made
          ? `${making.made.name} was made with this already`
          : 'GitHub sent another code with this word before',
      })
    }
    if (making.made) return Promise.resolve({ ok: true, made: making.made })
    if (under) return under
    this.write({ ...kept, [state]: { ...making, code } })
    const answer = exchange(code).then(
      (made): MakingAnswer => {
        const now = this.read()
        now[state] = { until: this.clock() + MAKING_MS, code, made }
        this.write(now)
        return { ok: true, made }
      },
      (err: unknown): MakingAnswer => ({
        ok: false,
        status: 502,
        why: err instanceof Error ? err.message : String(err),
      }),
    )
    this.exchanging.set(state, answer)
    void answer.finally(() => this.exchanging.delete(state))
    return answer
  }

  /** The makings still live; none where there is no file. Throws where it cannot be read. */
  private read(): Record<string, Making> {
    let text: string
    try {
      text = readFileSync(this.path, 'utf8')
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return {}
      throw err
    }
    let read: unknown
    try {
      read = JSON.parse(text)
    } catch (cause) {
      // Written whole and renamed over, so never torn: one that cannot be read
      // is said, never read as nothing being made — which is the mistake this
      // file is here to stop.
      throw new Error(`${this.path} is not what the desk wrote: ${(cause as Error).message}`)
    }
    const now = this.clock()
    const live: Record<string, Making> = {}
    if (read === null || typeof read !== 'object') return live
    for (const [state, one] of Object.entries(read as Record<string, Partial<Making>>)) {
      if (typeof one?.until !== 'number' || now >= one.until) continue
      live[state] = {
        until: one.until,
        ...(typeof one.code === 'string' ? { code: one.code } : {}),
        ...(typeof one.made?.name === 'string' && typeof one.made.install === 'string'
          ? { made: { name: one.made.name, install: one.made.install } }
          : {}),
      }
    }
    return live
  }

  /** Written whole beside and renamed over, `0600` before a byte goes in. */
  private write(kept: Record<string, Making>): void {
    const beside = `${this.path}.new`
    writeFileSync(beside, '', { mode: 0o600 })
    chmodSync(beside, 0o600)
    writeFileSync(beside, `${JSON.stringify(kept, null, 2)}\n`)
    renameSync(beside, this.path)
  }
}
