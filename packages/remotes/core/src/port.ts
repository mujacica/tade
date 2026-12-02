import type { RequiredProgram, Unsubscribe } from '@tade/core'
import type { Snapshot } from '@tade/web'

// The RemoteLink port: how this machine's Tade reaches another machine's Tade
// as one of its owner devices, and holds what that machine says about itself.
//
// **One Tade per machine, federated**. The other machine
// is a whole Tade with its own home, journal and agents; this one is a paired
// owner device of its away view, and what crosses is the away protocol — the
// projection as a snapshot and then deltas, the `(epoch, rev)` cursor, the
// verbs — carried over whatever this implementation is. Nothing here is a
// second protocol and nothing is merged; each machine's journal is kept on the
// others as a copy apart from their own (`@tade/workbench`'s `feeds.ts`), over
// the same owner requests.
//
// It is shaped like a `WorkspaceDriver` on purpose (`add-workspace-driver`):
// one object holds any number of links the way a driver holds any number of
// lanes, call sites never `new` one (the registry is `REMOTE_LINKS` in
// `@tade/workbench`), what it can do is declared (`capabilities`), and the
// conformance suite beside this file is what every implementation must pass.
//
// **Vocabulary rule (R2).** Nothing here says SSH, ControlMaster, a forward or
// a tunnel: those are `remotes/ssh`'s words, in its own file. A link is
// *paired*, *opened*, *held*, *beaten*, *woken* and *closed*; what it reaches
// is a *remote*, at an *address* in whatever form that implementation reads.
//
// **Nothing a frame draws waits on the network**. A link answers into a
// held value on its own schedule, every wait has a deadline, and a remote that
// is not answering is held with its last projection and its age — never as an
// empty world, because an empty one reads as "nothing is running" on a
// machine whose agents are working perfectly well.

/** The owner session a remote minted for this machine: what `tade web pair --owner` printed. */
export interface OwnerSession {
  /** The device this machine is there. */
  device: string
  /** `<device>.<secret>`: the cookie value. A credential. */
  cookie: string
  /** The token a request that changes something carries. */
  csrf: string
  /** The `Host` it is bound to there, exactly: `localhost:7654`. */
  host: string
}

/** One remote, as a link is told about it: a `remotes.<name>` block. */
export interface Remote {
  /** What it is called here: `vps`. */
  name: string
  /** Where it is, in the form this implementation reads: an SSH destination for `ssh`. */
  address: string
  /** The command that is Tade there, for the implementations that run one. */
  tade: string
  session: OwnerSession
}

/** What pairing is asked for: where, what to run there, and what to be called. */
export interface PairAt {
  address: string
  tade: string
  /** What this machine is called in that machine's device list. */
  label: string
  /**
   * The name this machine will keep the remote by (`remotes.<name>`), where
   * from now on it is to sign in there with a credential minted for this link
   * alone, which that machine can take back without touching any other. Absent,
   * it signs in however it reached the remote, as before.
   */
  ownCredentialFor?: string
}

/** What pairing came to: the session, and what this machine signs in there with from now on. */
export interface Paired extends OwnerSession {
  /**
   * For the person, in the link's own words: the credential it minted for this
   * link, where it is and how that machine takes it back — or why it has none
   * and signs in as before. Absent where none was asked for.
   */
  signsIn?: string
}

/** What an implementation can do. Call sites branch on these, never on `id`. */
export interface LinkCapabilities {
  /**
   * It can make this machine an owner of a remote by itself, and sign it out
   * again — it can run a command there. Without it, a remote is paired by hand
   * and `pair`/`unpair` throw `LinkError` with `unsupported`.
   */
  pairs: boolean
  /**
   * It can say whether this machine has met a remote before and what that
   * remote proves itself with, and write down on the person's word that it
   * trusts it (`identify`, `trust`). Without it there is nothing to show
   * before the first connection, and both throw `unsupported`.
   */
  identifies: boolean
  /**
   * It can open a terminal there that a person types into here (`terminal`):
   * what a harness's own sign-in runs in. Without it, `terminal` is null.
   */
  terminals: boolean
  /**
   * It can hand git here a way to fetch a repository there (`repository`),
   * over whatever reaches that machine: how this machine reads another's
   * branches into its own mirror. Without it,
   * `repository` is null and another machine's work is drawn but never read.
   */
  fetches: boolean
}

/**
 * How git here reaches a repository there: what `git fetch` is given as where
 * to fetch from, and what git is run with, besides this machine's own
 * environment, so that it goes by the link rather than by a way of its own.
 */
export interface RepositoryThere {
  url: string
  env: Readonly<Record<string, string>>
}

/**
 * How a remote is known to this machine, before anything is sent to it: what
 * the person compares with what the machine itself says it is.
 */
export interface Identity {
  /**
   * `known`: met before, and what answers now is what was met. `new`: never
   * met — shown, and trusted only on the person's word. `changed`: met, and
   * what answers now is not what was met, which is a machine in between or a
   * machine rebuilt, and is never trusted here: only a person can say which.
   */
  state: 'known' | 'new' | 'changed'
  /** One line per proof it offered, as the person compares it: `ED25519 SHA256:…`. */
  fingerprints: readonly string[]
  /** What it is known by, and where that is written down, for saying so. */
  name: string
  where: string
  /** What to tell the person where it is `changed`, in this link's own words; empty otherwise. */
  said: string
}

/** What a remote's away view answered an owner's call: its status, and its body as read. */
export interface Answer {
  status: number
  /** The JSON it sent, or null where it sent none. */
  body: unknown
}

/** A remote's guided pages, served here (`RemoteLink.pages`). */
export interface PagesHere {
  /** Where a browser here opens them: `http://127.0.0.1:<port>/connect`. */
  readonly url: string
  /** Stop serving them, ending what is open. Safe twice. */
  close(): Promise<void>
}

/** A command to run here, in a terminal a person can see, that is a terminal there. */
export interface TerminalThere {
  command: string
  args: string[]
  /**
   * How it reaches there, in this link's own word — `ssh`, `mosh` — for
   * saying beside the terminal. Drawn, never branched on.
   */
  by?: string
  /**
   * The exit status by which this way says the connection there was lost —
   * ssh's own 255 — rather than the terminal ending there: a terminal that
   * ended by it is run again when the link comes back. Absent where this way
   * outlives a lost connection, or cannot tell one from an ending.
   */
  lost?: number
  /**
   * Where this way can wait on the far end without ever ending — on its own
   * words, while nothing gets through — how long it is given, and how its
   * screen says it is still waiting. Past `within`, one that ended or whose
   * rows `waiting` reads as still waiting did not get through, and the link is
   * told so (`attached`) before it is asked again.
   */
  proving?: { within: number; waiting: (rows: readonly string[]) => boolean }
}

/**
 * Why a link is not up, in the three answers a look that could not look has
 * (`problemWith`), because a machine is a thing that can fail to answer the
 * way a program can:
 *
 * - `missing`: what reaches it is not on this machine (no `ssh`), or what
 *   answers there is not Tade.
 * - `failed`: something answered and said no, or said why it could not — the
 *   sentence is the one to act on.
 * - `timed out`: nothing answered in time, which is a sleeping laptop or a
 *   dead network rather than a broken remote.
 */
export type LinkProblem = 'missing' | 'failed' | 'timed out'

/** How one link stands. */
export type LinkState =
  /** Opened and not yet dialled. */
  | { kind: 'idle' }
  /** A dial is under way: since when, and how many in a row have failed before it. */
  | { kind: 'dialling'; since: number; tries: number }
  /** The stream is open and has been heard from inside its deadline. */
  | { kind: 'live'; since: number }
  /** It is not up, and will be dialled again: why, since when, and how many tries have failed. */
  | { kind: 'down'; since: number; tries: number; problem: LinkProblem; said: string }
  /**
   * The remote said this machine's session is over — signed out there, run
   * out, never known — and dialling again cannot change that. Only pairing
   * again can, so nothing redials an ended link.
   */
  | { kind: 'ended'; since: number; said: string }

/** Where a client of the away stream got to: the remote's server lifetime, and how far. */
export interface LinkCursor {
  epoch: string
  rev: number
}

/**
 * What a link holds about one remote: the value a frame reads, and never waits
 * for.
 */
export interface Held {
  /** The remote's name here. */
  remote: string
  link: LinkState
  /**
   * The remote's projection as last applied, or null before the first.
   *
   * **Kept when the link goes down**, which is the whole of "as of 14:02": a
   * remote that stopped answering is drawn from what it last said, with its
   * age, never as nothing.
   */
  projection: Snapshot | null
  /**
   * When the projection was last known to be current, in **this** machine's
   * clock: the last frame or heartbeat. Null before the first. The remote's
   * own `fresh.at` is its clock, which is a different machine's.
   */
  heardAt: number | null
  /** What the next dial resumes from. Null starts over with a snapshot. */
  cursor: LinkCursor | null
  /**
   * Why the person's presence was last not taken there, or null where it was
   * or nothing needed carrying. A remote that cannot tell you are at this
   * keyboard buzzes your phone while you watch the same thing here, so that is
   * said rather than left to be noticed.
   */
  presence: string | null
  /**
   * What the remote said as its stream last ended, or null where it said
   * nothing: `closed`, its Tade was closing (the `closing` notice). Kept
   * through the redials that follow, because a machine whose Tade closed is
   * still closed while nothing answers, and cleared once it is live again —
   * which is what tells a machine that closed from one lost without a word.
   */
  bye: 'closed' | null
  /**
   * Why what is held could not be kept on this machine's disk, or null where
   * it was or nothing needed keeping. What is kept is what a window opened
   * while the remote is down draws `as of` (`machineDir`), so a copy that is
   * not being written is said rather than found out after a restart.
   */
  kept: string | null
  /**
   * When, in this machine's clock, the remote last said its outbox holds
   * something for this machine (an `outbox` frame), or null for never: what
   * has the acts here collected at once rather than on the next beat.
   */
  outboxAt: number | null
  /**
   * Since when its stream has said nothing though the connection to it is up
   * and something there still takes one: a Tade too busy to answer, which is
   * not one that went (`Follower.look`). Null while it is heard from. What is
   * held is drawn as of then, and the link is not let go of.
   */
  busy: number | null
}

/** Every way an implementation refuses, with a sentence somebody can act on. */
export class LinkError extends Error {
  readonly problem: LinkProblem | 'unsupported'
  /**
   * Whether what was asked may have reached the remote: false only where
   * nothing can have — no connection was made. Whoever asked for an act says
   * "nothing was done" on false and on nothing else.
   */
  readonly sent: boolean
  constructor(problem: LinkProblem | 'unsupported', message: string, sent = true) {
    super(message)
    this.name = 'LinkError'
    this.problem = problem
    this.sent = sent
  }
}

/** How one request over a held link is asked. */
export interface AskHow {
  /** How long it may take, end to end, the waiting for a link to come back included. */
  within?: number
  /**
   * It is safe to ask twice — a read, or an act carrying a key of its own — so
   * a connection that drops under it, or a link that is being brought back, is
   * waited out and it is asked again within its time. A read is, by itself.
   */
  again?: boolean
}

/**
 * The port. One object for any number of remotes of one kind.
 *
 * Everything that waits does so in the background and answers into `held`;
 * `beat`, `wake` and `present` return at once, because the window calls them
 * on the thread that draws.
 */
export interface RemoteLink {
  /** The implementation's name, as the registry has it. */
  readonly id: string
  readonly capabilities: LinkCapabilities
  /** What it needs of this machine (`set-up-the-machine`). */
  readonly programs: readonly RequiredProgram[]
  /**
   * Make this machine an owner of the Tade at `address`: run its pairing there
   * and hand back the session it printed. Throws `LinkError`.
   */
  pair(at: PairAt): Promise<Paired>
  /** Sign this machine out there: the remote forgets the device. Throws `LinkError`. */
  unpair(remote: Remote): Promise<void>
  /**
   * How the remote at `address` is known here, and what it offers to prove
   * itself with. Asks nobody anything and changes nothing. Throws `LinkError`
   * (`unsupported` without `identifies`).
   */
  identify(address: string): Promise<Identity>
  /**
   * Write down that this machine trusts the remote at `address` — on the
   * person's word, and only for exactly the proofs they were shown: a remote
   * that offers anything else by now is refused, and so is one already
   * `changed`. Answers how it is known afterwards. Throws `LinkError`.
   */
  trust(address: string, fingerprints: readonly string[]): Promise<Identity>
  /**
   * One owner's request to the remote's away view, sent as this machine's
   * session, with a deadline: the status and the JSON it answered. Reaches it
   * by itself — no link need be open, and one that is open is not disturbed.
   * Throws `LinkError` where it could not be reached; any answer is returned.
   */
  call(remote: Remote, path: string, body: unknown): Promise<Answer>
  /**
   * That machine's guided pages that connect a source (`/connect`), served on
   * this machine's loopback for a browser here until closed (`pages.ts`):
   * what a source's own page shows the person is pasted into that machine's
   * own page, and the link ends in nothing a browser opens. Only those pages
   * pass, a stream each, so no link need be held. Throws `LinkError` where
   * nothing could listen here; a far end that does not answer is said to the
   * browser, request by request.
   */
  pages(remote: Remote): Promise<PagesHere>
  /**
   * What to run here for a terminal there running Tade with these words —
   * `tade accounts sign-in claude-code` — or null without `terminals`. The
   * words are Tade's own, each one a word a remote shell reads as itself.
   */
  terminal(remote: Remote, words: readonly string[]): TerminalThere | null
  /**
   * What to run here for a terminal there running `line`: that machine's own
   * answer for showing one of its agents as a pane (`/api/attach`), handed
   * back to it — or null without `terminals`. It waits, because an
   * implementation may ask the remote now and then how else it can be reached.
   * Throws `LinkError` for a line it would not hand a remote shell.
   */
  attach(remote: Remote, line: string): Promise<TerminalThere | null>
  /**
   * What came of a terminal `attach` handed back with `proving`: whether it
   * got through to the remote by that way. A way that did not is remembered
   * for that remote, and `attach` answers another until a later try of it
   * works — how much later is the implementation's to say. Throws only where
   * it could not write that down, which leaves the way to be tried again.
   */
  attached(remote: Remote, by: string, through: boolean): Promise<void>
  /**
   * How git here fetches the repository at `root` there — that machine's own
   * path for one of its projects, as its owner answer gave it — or null
   * without `fetches`. Rides the connection a window holds where there is one,
   * and reaches it by itself where none is. Asks nobody anything. Throws
   * `LinkError` for a root it would not hand that machine.
   */
  repository(remote: Remote, root: string): RepositoryThere | null
  /**
   * One owner's request over the link held for this remote, while it is live:
   * what a window reads and asks again and again while somebody looks — an
   * agent's screen, a verb — so over the connection that is already up and
   * never one of its own. A read (`GET`) where `body` is absent. Throws
   * `LinkError` where the link is not live, so a remote that is down is asked
   * nothing until it is back, and where the request could not be made; any
   * answer is returned. Asked `again`, a link lost a moment ago is waited for
   * within the request's own time rather than refused.
   */
  request(name: string, path: string, body?: unknown, how?: AskHow): Promise<Answer>
  /**
   * Hold a link to this remote from now on, dialling it on the next beat.
   * Opening one already held with another spec closes the old one first.
   */
  open(remote: Remote): void
  /** Stop holding it, and let go of whatever reaches it. Safe twice. */
  close(name: string): Promise<void>
  /** What is held for one remote, or null for one not opened. */
  held(name: string): Held | null
  /** The remotes held, in the order they were opened. */
  names(): readonly string[]
  /** Called with a remote's name whenever what is held for it changed. */
  watch(listener: (name: string) => void): Unsubscribe
  /**
   * The window's beat: dial what is due, look at a stream that has gone quiet
   * past its deadline — read again where the remote answers, kept as `busy`
   * where it does not and its connection is up, given up on where that has
   * gone — and carry the person's presence. Returns at once.
   */
  beat(now: number): void
  /**
   * The machine was away — a lid closed — so whatever is open may be dead
   * without having said so: let go of it and dial again at once, rather than
   * waiting out a timeout. Holds every projection meanwhile. `went` is when it
   * went away, in this machine's clock, where that is known: each remote is
   * told it once the link is back, so its record says this machine slept
   * rather than that it was lost.
   */
  wake(now: number, went?: number): void
  /**
   * This machine's Tade is closing: say goodbye to every remote whose link is
   * live, so each records it `closed` rather than lost. Each is given a short
   * deadline and nothing is waited on past it; never throws. Not `shutdown`,
   * which lets go of the links for any reason.
   */
  goodbye(): Promise<void>
  /**
   * The person last pressed a key here at this moment, in this machine's
   * clock, or null for never. Carried to each remote on a beat, as an age.
   */
  present(at: number | null): void
  /** Close every link. Safe twice. */
  shutdown(): Promise<void>
}

/** How an implementation is made: for a home, with a clock a test may move. */
export type MakeRemoteLink = (options: LinkOptions) => RemoteLink

export interface LinkOptions {
  /** The home this machine's Tade is, for the runtime files a link keeps. */
  home: string
  /** The clock frames are timed by. `Date.now` unless a test moves it. */
  now?: () => number
  /**
   * This machine's own figures (`@tade/web`'s `Host`), asked each time it says
   * to a remote that it is up (`/api/seen`), so the person's phone looking at
   * that machine sees this one's processors, memory and disk too. Null, or
   * absent, sends none.
   */
  figures?: () => unknown
  /**
   * What this machine is called, said with its word that it is up, so the
   * remote stops calling it by the label it paired with. Absent is
   * `machineLabel()`, asked at every word.
   */
  name?: () => string
  /**
   * What of a remote's projection is written down here (`kept.ts`), for one
   * whose conversation this machine keeps no copy of. The whole of it unless given.
   */
  keeps?: (
    name: string,
    projection: NonNullable<Held['projection']>,
  ) => NonNullable<Held['projection']>
}
