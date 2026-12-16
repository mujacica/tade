import { randomBytes } from 'node:crypto'
import { printable } from '@tade/core'
import { inTime, type PlaceActed, provedOnServer, verbFor } from '@tade/web'
import type { Machines } from '../machines.ts'
import type { ServerSource, StandingHeld } from '../servers.ts'

// A press in this window carried to a linked Tade Server (`tade server link`,
// design §8.4): one of the away view's verbs, asked over `tade/1` by whatever
// speaks it for the window (`ServerSource.act`) — never a tool call, since a
// server's verbs are the only thing it takes from a device.
//
// **Its `was` is what the server last sent** (`ServerLine.now`, folded in
// `servers.ts`), and its one key makes asking twice safe: the server keeps
// what came of it by that key (`ServerActs`' receipts). **A verb that asks for
// the person's passkey on the very press** goes through `actPressedAt`: the
// server sets a ceremony for exactly this act, the page to press it on is said
// and opened here, and the act is answered once they pressed it there — this
// window holds no passkey and nothing here can answer a challenge.
//
// **"Nothing was done" is said only where nothing can have been asked**: a
// server that is not linked now. One that does not answer in time may have
// done it, and is said to.

/** How long an act is asked about before it is said not to be known: a passkey's press included. */
export const PRESS_MS = 120_000

export interface ServerActsDeps {
  /** Whatever speaks `tade/1` for the window. */
  source: ServerSource
  /** Said in the strip: where a passkey is pressed, while it waits. */
  say(said: string): void
  /** Open an address in this machine's browser, where it has one. */
  openLink?: (url: string) => Promise<void>
  /** How long an act may take, the press of a passkey included; `PRESS_MS` unless said. */
  within?: number
}

/** A fresh key for one press: what makes asking it twice one act. */
export function pressKey(): string {
  return randomBytes(12).toString('base64url')
}

/**
 * One verb asked of a linked server: what came of it, as the sentence to say,
 * or thrown with why — the server's own words, as text.
 */
export async function actOnServer(
  deps: ServerActsDeps,
  server: string,
  verb: string,
  body: Record<string, unknown>,
): Promise<string> {
  const held = deps.source.held().find((one) => one.name === server)
  if (held === undefined) throw new Error(`${server} is not a linked server here any more`)
  if (held.link !== 'live') {
    throw new Error(`${server} is not linked right now, so nothing was done there`)
  }
  const asks = verbFor(verb)
  const press =
    asks === null || !provedOnServer(asks)
      ? undefined
      : (at: string) => {
          const page = printable(at)
          deps.say(`${server} asks for your passkey for this ${verb}: press it at ${page}`)
          // Only an address a browser should open; anything else is only said.
          if (/^https?:\/\/[^\s]+$/.test(page)) {
            void deps.openLink?.(page).catch((err: unknown) => {
              const why = err instanceof Error ? err.message : String(err)
              deps.say(`${page} did not open here (${printable(why)}): open it yourself`)
            })
          }
        }
  const acted = await inTime(
    deps.source.act(server, verb, body, press),
    deps.within ?? PRESS_MS,
    null,
  )
  if (acted === null) {
    throw new Error(
      `${server} was asked and has not said what came of it: it may have been done there`,
    )
  }
  if (acted.refused !== null) throw new Error(`${server}: ${printable(acted.refused)}`)
  if (acted.outcome === null) throw new Error(`${server} did not say what came of it`)
  const said = printable(acted.outcome.said)
  if (!acted.outcome.did) throw new Error(`${server}: ${said || 'it was not done'}`)
  return `${server}: ${said || 'done'}`
}

/**
 * One verb carried to a linked server for a device on the away view's rail
 * (`wire/places.ts`), answered as a place answers (`PlaceActed`) rather than
 * as a sentence: done with the server's own `Outcome`; not done — refused in
 * its words, or never asked because it is not linked now; or not known.
 *
 * **No press is handed over**: a phone on this machine's door cannot be shown
 * a ceremony on the server's own desk, so a verb the server would hold for one
 * is answered by its deadline, as not known, rather than by a page opened here.
 */
export async function actThere(
  deps: Pick<ServerActsDeps, 'source' | 'within'>,
  server: string,
  verb: string,
  body: Record<string, unknown>,
): Promise<PlaceActed> {
  const held = deps.source.held().find((one) => one.name === server)
  if (held === undefined)
    return { kind: 'not', said: `${server} is not a linked server here any more` }
  if (held.link !== 'live') {
    return { kind: 'not', said: `${server} is not linked right now, so nothing was done there` }
  }
  let acted: Awaited<ReturnType<ServerActsDeps['source']['act']>> | null
  try {
    acted = await inTime(deps.source.act(server, verb, body), deps.within ?? PRESS_MS, null)
  } catch (err) {
    // `act` rejects only where nothing can have been asked.
    const why = err instanceof Error ? err.message : String(err)
    return { kind: 'not', said: `${server}: ${printable(why)}` }
  }
  if (acted === null) {
    return {
      kind: 'unsure',
      said: `${server} was asked and has not said what came of it: it may have been done there`,
    }
  }
  if (acted.refused !== null) return { kind: 'not', said: `${server}: ${printable(acted.refused)}` }
  if (acted.outcome === null) {
    return { kind: 'unsure', said: `${server} did not say what came of it` }
  }
  return {
    kind: 'did',
    outcome: {
      did: acted.outcome.did,
      rev: printable(acted.outcome.rev).slice(0, 64),
      said: `${server}: ${printable(acted.outcome.said) || (acted.outcome.did ? 'done' : 'nothing to do')}`,
    },
  }
}

/**
 * Words put in a project's queue on a linked server (`add`) — the `+` there:
 * an agent is started on them by that server's queue, by its own rule. The
 * sentence it answered, or thrown with why.
 */
export function addOnServer(
  deps: ServerActsDeps,
  machines: Machines,
  server: string,
  project: string,
  words: string,
): Promise<string> {
  const machine = machines.remotes.find((one) => one.name === server)
  const there = machine?.projects.find((one) => one.name === project)
  if (machine === undefined || there === undefined) {
    return Promise.reject(new Error(`${project} is not on ${server} any more`))
  }
  const off = there.cannot.find((one) => one.verb === 'add')?.why
  if (off !== undefined) return Promise.reject(new Error(off))
  if (there.rev === null || machine.rev === null) {
    return Promise.reject(new Error(`${server} has not said enough about ${project} yet`))
  }
  return actOnServer(deps, server, 'add', {
    project,
    was: there.rev,
    key: pressKey(),
    rev: machine.rev,
    words,
  })
}

/**
 * A note about a project on a linked server — the window's `New note` there:
 * the away view's `note` verb (`add`), which the person's own Tade there
 * keeps in its notes, as one typed at its window. An added note expects
 * nothing (`was: 'new'`, the Desk's own). The sentence it answered, or thrown
 * with why.
 */
export function noteOnServer(
  deps: ServerActsDeps,
  machines: Machines,
  server: string,
  project: string,
  words: string,
): Promise<string> {
  const machine = machines.remotes.find((one) => one.name === server)
  if (machine === undefined || !machine.projects.some((one) => one.name === project)) {
    return Promise.reject(new Error(`${project} is not on ${server} any more`))
  }
  if (machine.rev === null) {
    return Promise.reject(new Error(`${server} has not said enough about ${project} yet`))
  }
  return actOnServer(deps, server, 'note', {
    machine: 'here',
    was: 'new',
    key: pressKey(),
    rev: machine.rev,
    change: 'add',
    note: '',
    words,
    scope: project,
  })
}

/**
 * A press about what a server says of a project past its tasks (its `look`):
 * queued work retold, a schedule paused, turned back on, run, renamed or
 * removed, a project's checks run.
 */
export type ServerPress =
  | { kind: 'retell'; task: string; words: string }
  | {
      kind: 'schedule'
      schedule: string
      change: 'pause' | 'resume' | 'run' | 'rename' | 'remove'
      name?: string
    }
  | { kind: 'checks'; project: string }

/**
 * One of those presses, carried as the away view's own verb — `retell`,
 * `clock`, `timer`, `check` — with the `was` the server's newest look said,
 * so a press against a screen that has moved on is the server saying so. The
 * sentence it answered, or thrown with why: where the server has not said
 * where the thing stands, that, in words.
 */
export function pressOnServer(
  deps: ServerActsDeps,
  server: string,
  press: ServerPress,
): Promise<string> {
  const held = deps.source.held().find((one) => one.name === server)
  if (held === undefined) {
    return Promise.reject(new Error(`${server} is not a linked server here any more`))
  }
  const rev = held.lines.at(-1)?.seq
  if (rev === undefined) {
    return Promise.reject(new Error(`${server} has not said enough about its projects yet`))
  }
  const standing = held.standing ?? new Map<string, StandingHeld>()
  const base = { key: pressKey(), rev }
  if (press.kind === 'retell') {
    const project = press.task.slice(0, Math.max(0, press.task.indexOf('/')))
    const one = standing.get(project)?.queued.find((each) => each.task === press.task)
    if (one === undefined)
      return Promise.reject(
        new Error(
          `${server} has not said that ${press.task} is queued there: its newest look does not name it`,
        ),
      )
    return actOnServer(deps, server, 'retell', {
      ...base,
      project,
      was: one.rev,
      task: press.task,
      change: 'told',
      words: press.words,
    })
  }
  if (press.kind === 'schedule') {
    for (const [project, one] of standing) {
      const schedule = one.schedules.find((each) => each.id === press.schedule)
      if (schedule === undefined) continue
      const turned = press.change === 'pause' || press.change === 'resume'
      return turned
        ? actOnServer(deps, server, 'clock', {
            ...base,
            project,
            was: schedule.clock,
            clock: schedule.id,
            change: press.change,
          })
        : actOnServer(deps, server, 'timer', {
            ...base,
            project,
            was: schedule.timer,
            clock: schedule.id,
            change: press.change,
            name: press.change === 'rename' ? (press.name ?? '') : '',
          })
    }
    return Promise.reject(
      new Error(
        `${server} has not said it has a schedule ${press.schedule}: its newest look does not name it`,
      ),
    )
  }
  const one = standing.get(press.project)
  if (one?.checks == null) {
    return Promise.reject(
      new Error(
        one?.checksSaid
          ? `${server}: ${printable(one.checksSaid)}`
          : `${server} has not said how ${press.project}’s checks stand yet`,
      ),
    )
  }
  return actOnServer(deps, server, 'check', {
    ...base,
    project: press.project,
    was: one.checks.rev,
    task: '',
  })
}
