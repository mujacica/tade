// The SandboxProvider port (Tade Server design §6.2): where an agent's work
// runs when it must not run as you.
//
// Local Tade sandboxes nothing and says so (`SERVER_RUNS_AS_YOU`). A server
// runs every agent in a sandbox from a provider that passes the conformance
// suite beside this file, so what a box is — what it can reach, whose files it
// can read, how much of the machine it may take — is one contract held the same
// way for every implementation, and an implementation that cannot keep part of
// it says which part and why (`capabilities.why`), never by being silent.
//
// **No key ever enters a box through this port.** The box's one way out is a
// Unix socket the node's egress proxy listens on (`egress`), and the proxy
// attaches credentials after a request has left the box (§7.3). The
// environment a spec names is placeholders and base URLs. The one credential a
// box is handed is the account's own, never Tade's: a subscription whose
// vendor's binary takes a long-lived token of its own (`SUBSCRIPTIONS`). That
// goes in `secrets`, which a provider holds in memory and hands to each process
// by a route that is neither a command line nor a file — never in `env`, which
// it writes down, and which a runtime may write down again (runsc's state).
//
// R2: nothing here is a runtime's word. It is `exec`, `terminal`, `pause` —
// never `runsc exec`, a bundle or a gofer.

import type { RequiredProgram } from '@tade/core/programs'

/** Whether a provider can make boxes here, and if not, which of the three ways it cannot. */
export type Availability =
  | { ok: true; detail?: string }
  | { ok: false; why: 'not installed' | 'failed' | 'timed out'; reason: string }

export interface SandboxCapabilities {
  /** What stands between the work and the machine. `none` is no sandbox at all, and is labelled so everywhere. */
  boundary: 'none' | 'namespaces' | 'userspace-kernel' | 'vm'
  /** What a box can be kept as and started from again. */
  snapshot: 'none' | 'filesystem' | 'memory'
  /** Whether a box can be stopped where it is and carried on. */
  pause: boolean
  /**
   * Whether a box that stopped — a crash, a reboot, a runtime that lost it —
   * or stopped answering can be started again where it is (`Sandbox.restart`),
   * keeping the folders it was shown. A node recovers its boxes by this, and
   * makes one again from those folders where it cannot.
   */
  restart: boolean
  /**
   * Whether a folder of the node's can be shown to a box live, at the same
   * path (`SandboxSpec.shared`) — what it writes there seen there at once, and
   * a Unix socket made there after the box reached from inside (`live`) — or
   * not at all (`none`), where a spec that asks for one is refused. A node
   * runs its agents' supervision through such folders, so it runs no agent on
   * a provider that cannot.
   */
  share: 'live' | 'none'
  /** Whether containers can run inside a box. */
  nested: 'none' | 'restricted' | 'full'
  /**
   * How a box reaches anything: only through the node's egress proxy, its one
   * way out (`node-proxy`), or through a provider's own network (`provider`).
   * A box that can reach the network another way is `boundary: 'none'`.
   */
  egress: 'node-proxy' | 'provider'
  /** Whether a box's CPU, memory and processes are capped as its spec asks. */
  limits: boolean
  billing: 'own-hardware' | 'provisioned' | 'active-cpu'
  /** For each capability this provider lacks or holds only in part, why — a sentence somebody can act on. */
  why: Partial<Record<Exclude<keyof SandboxCapabilities, 'why'>, string>>
}

/** A box's ceiling. Absent is the provider's default, never unlimited by accident. */
export interface SandboxLimits {
  /** Whole CPUs' worth of time, e.g. 2 for two cores. */
  cpus?: number
  memoryBytes?: number
  /** The most processes and threads at once. */
  pids?: number
}

export interface SandboxSpec {
  /** Unique among this provider's boxes: lower case, digits and dashes, at most 63. */
  id: string
  /** The task it works for (`project/name`), written beside it so a box is never anonymous. */
  task: string
  /**
   * The environment every process in the box starts with, and nothing else:
   * the node's own environment never leaks in. Placeholders and base URLs,
   * never a key — the egress proxy attaches those outside.
   */
  env: Readonly<Record<string, string>>
  /**
   * The box's one way out: a Unix socket on the host the node's egress proxy
   * listens on, reachable inside at `SandboxInfo.egress`. Null is no way out
   * at all.
   */
  egress: { socket: string } | null
  /**
   * Environment every process in the box is started with beside `env`, and
   * never written down: not in anything the provider keeps on this machine,
   * not in a runtime's own state, not on a command line any process here
   * runs. Held in memory by whoever holds the box, and handed to it again
   * when it is taken back (`SandboxProvider.reopen`). A program given a
   * terminal of this machine's (`ProgramOptions.terminal`) is not given it.
   */
  secrets?: Readonly<Record<string, string>>
  limits?: SandboxLimits
  /**
   * Folders of the node's the box sees at the same path, and nothing beside
   * them: what Tade's supervision of the work inside needs there — the
   * harness's channel and the files it is launched with, written by the node
   * and read back by it, and Tade's own code its hooks run, read-only. Never a
   * home and never a key: a folder shared here is one the node made for this
   * box. A provider with no boundary (`none`) sees them, and everything else,
   * anyway.
   */
  shared?: readonly SharedFolder[]
  /**
   * A snapshot of this provider's to make the box from (`Sandbox.snapshot`):
   * with `filesystem`, its home and workdir are the snapshot's; with `memory`,
   * what was running in it carries on. Thrown, in words, where there is no
   * such snapshot. Absent is a box made fresh.
   */
  from?: string
}

/** A box kept to be started from again (`Sandbox.snapshot`, `snapshot.ts`). */
export interface SnapshotInfo {
  /** Its name, as a box's is (`SANDBOX_ID`). */
  id: string
  provider: string
  kind: 'filesystem' | 'memory'
  /** The box it was taken of, and that box's task. */
  box: string
  task: string
  /** When it was taken, as an ISO time. */
  created: string
  /** What it takes on this machine; null where that cannot be said. */
  bytes: number | null
}

/** A folder of the node's a box sees at the same path (`SandboxSpec.shared`). */
export interface SharedFolder {
  /** Absolute, and the same inside the box as outside. */
  path: string
  /** Whether the box may write into it; read-only unless said. */
  writable?: boolean
}

export interface SandboxInfo {
  id: string
  task: string
  provider: string
  state: 'running' | 'paused' | 'stopped'
  /** Where work goes inside the box: writable, empty at first, the box's own. */
  workdir: string
  /** The user work runs as inside the box, which always has a passwd entry and a writable home. */
  user: { name: string; uid: number; home: string }
  /** Where the egress socket is inside the box, or null where it has none. */
  egress: string | null
  /** When it was made, as an ISO time. */
  created: string
}

export interface ExecOptions {
  /** Inside the box; its workdir unless said. */
  cwd?: string
  /** Added to the box's own environment for this process. */
  env?: Readonly<Record<string, string>>
  /** Bytes for its standard input, which is then closed. Empty unless said. */
  stdin?: Uint8Array | string
  /** Killed past this, and answered as timed out. */
  timeoutMs?: number
}

export interface Executed {
  /** Its exit code; null where it was killed by a signal or ran out of time. */
  code: number | null
  stdout: string
  stderr: string
  timedOut: boolean
}

export interface TerminalOptions {
  cols: number
  rows: number
  cwd?: string
  env?: Readonly<Record<string, string>>
}

/** A process inside the box on a terminal of its own, which the node draws or carries. */
export interface SandboxTerminal {
  write(bytes: Uint8Array | string): void
  resize(cols: number, rows: number): void
  onData(listener: (chunk: string) => void): void
  onExit(listener: (code: number | null) => void): void
  /** Its terminal closed, as a window closing does: the process is hung up. Safe twice. */
  close(): void
}

export interface ProgramOptions {
  /** Inside the box; its workdir unless said. */
  cwd?: string
  /** Added to the box's own environment for this process. */
  env?: Readonly<Record<string, string>>
  /**
   * It will be started on a terminal of this machine's — a person's, or one
   * the node opens — and is to be given that terminal inside, so a program
   * that draws a screen can draw one there. Such a line is typed, printed and
   * run as a shell line, its environment on it, so it is given the box's
   * environment and never its secrets (`SandboxSpec.secrets`).
   */
  terminal?: boolean
}

/**
 * How a process on this machine runs a program inside a box: what to start,
 * with what arguments, in what environment and folder — all of this machine's.
 * Whatever holds that process holds the program's streams: pipes for a client
 * that stays and is asked many times, a person's terminal for one they type
 * into. Ending that process ends what it ran in the box.
 */
export interface BoxProgram {
  command: string
  args: string[]
  /**
   * The whole environment it is started with here. Never this machine's own:
   * nothing of it may reach the box. It may carry the box's secrets
   * (`SandboxSpec.secrets`), so whoever starts it hands it over as an
   * environment and never writes it on a command line.
   */
  env: Record<string, string>
  /** Where it is started here. */
  cwd: string
}

export interface Sandbox {
  readonly info: SandboxInfo
  /** Run a program to its end. Never throws for the program failing; only for the box being unable to run it. */
  exec(argv: readonly string[], options?: ExecOptions): Promise<Executed>
  terminal(argv: readonly string[], options: TerminalOptions): SandboxTerminal
  /**
   * The line that runs a program in the box from this machine (`BoxProgram`),
   * for whoever has to hold its streams itself: what `exec` and `terminal`
   * do for a program that ends, or one the node draws, as a line a process
   * here can be started with. Starts nothing.
   */
  program(argv: readonly string[], options?: ProgramOptions): BoxProgram
  /** A file in the box, by its path inside. Throws where there is none. */
  read(path: string): Promise<Uint8Array>
  /** A file put in the box, its folders made; it belongs to the box's user. */
  write(path: string, bytes: Uint8Array | string, mode?: number): Promise<void>
  /** Throws, with the provider's `why`, where `capabilities.pause` is false. */
  pause(): Promise<void>
  resume(): Promise<void>
  /**
   * Started again where it is, whatever state it was found in: whatever ran in
   * it ends, and it runs again from its own spec with the folders it was shown
   * (`SandboxSpec.shared`) as they are; what was only in its memory is gone.
   * Its `info.state` is `running` after. Throws, with the provider's `why`,
   * where `capabilities.restart` is false, and in words where it could not be
   * started — the node then makes it again (`NodeAgent`'s recovery).
   */
  restart(): Promise<void>
  /**
   * The box kept as `id`, to make others from (`SandboxSpec.from`), as
   * `capabilities.snapshot` says: its home and workdir, or the whole of it,
   * what is running included. Never a folder it was shown (`shared`). The box
   * carries on after. Throws, with the provider's `why`, where
   * `capabilities.snapshot` is `none`, and where there is already one by that id.
   */
  snapshot(id: string): Promise<SnapshotInfo>
  /** Gone, with everything in it. Safe to call twice. */
  destroy(): Promise<void>
  /**
   * Every process in the box started under `mark` (`execStoppable`'s
   * `TADE_LINE=<mark>`), and everything they started, killed — from outside
   * the box, by the provider's own means. Optional: where a provider has none,
   * `execStoppable` finds them from inside with `/proc` or `ps`. One whose box
   * cannot run `ps` (a setuid program refused, as macOS's Seatbelt refuses
   * every one) and has no `/proc` gives one. Rejects, in words, where some
   * could not be killed.
   */
  stopMarked?(mark: string): Promise<void>
}

export interface SandboxProvider {
  /** Its registry name: `gvisor`, `none`. */
  readonly name: string
  readonly capabilities: SandboxCapabilities
  /**
   * The programs this provider runs on the machine (runsc), and how to ask
   * each its version, declared as every port declares them
   * (`WorkspaceDriver.programs`). One that runs nothing says nothing.
   */
  readonly programs?: readonly RequiredProgram[]
  probe(): Promise<Availability>
  create(spec: SandboxSpec): Promise<Sandbox>
  /** Every box this provider holds, whoever made it: a node started again finds its boxes. */
  list(): Promise<SandboxInfo[]>
  /**
   * A box by its id, from any instance of this provider on this machine; null
   * where there is none. `secrets` are its spec's (`SandboxSpec.secrets`),
   * which nothing kept of it holds: a box taken back without them runs its
   * programs without them.
   */
  reopen(id: string, secrets?: Readonly<Record<string, string>>): Promise<Sandbox | null>
  /** Every snapshot this provider keeps on this machine, the oldest first; none where it keeps none. */
  snapshots(): Promise<SnapshotInfo[]>
  /** A snapshot gone; one that is not there is left so. Boxes made from it are not touched. */
  forget(snapshot: string): Promise<void>
}

/** What a box may be called. */
export const SANDBOX_ID = /^[a-z0-9][a-z0-9-]{0,62}$/

/** Thrown for what a provider declared it cannot do, with its own reason. */
export class Unsupported extends Error {
  constructor(provider: string, what: string, why: string | undefined) {
    super(`${provider} cannot ${what}: ${why ?? 'it declares it does not'}`)
    this.name = 'Unsupported'
  }
}

/**
 * A spec's id checked, and its environment checked for what looks like a key.
 * Not a guarantee — a key need not look like one — but the one mistake a
 * caller makes by habit (passing `process.env`, or a real key where a
 * placeholder belongs) is refused here rather than carried into a box.
 */
export function checkSpec(spec: SandboxSpec): void {
  if (!SANDBOX_ID.test(spec.id)) {
    throw new Error(`a box may be called lower case letters, digits and dashes, not "${spec.id}"`)
  }
  if (spec.from !== undefined && !SANDBOX_ID.test(spec.from)) {
    throw new Error(`there is no snapshot called "${spec.from}": a snapshot is named as a box is`)
  }
  // A secret is held apart, never in the open, and is no way in for a key either.
  for (const key of Object.keys(spec.secrets ?? {})) {
    if (key in spec.env) throw new Error(`${key} is given a box both as a secret and in the open`)
  }
  for (const [key, value] of [...Object.entries(spec.env), ...Object.entries(spec.secrets ?? {})]) {
    if (LOOKS_LIKE_A_KEY.test(value)) {
      throw new Error(
        `${key} looks like a real credential; a box is given a placeholder and the egress proxy attaches the key outside it`,
      )
    }
  }
  for (const one of spec.shared ?? []) {
    // The same path inside as out, so it has to be one: whole, and going nowhere above itself.
    if (!one.path.startsWith('/') || one.path.split('/').includes('..') || one.path === '/') {
      throw new Error(`a box can be shown a folder by its whole path, not "${one.path}"`)
    }
  }
}

/** The shapes of the keys Tade knows to hold: Anthropic, OpenRouter, OpenAI, GitHub. */
const LOOKS_LIKE_A_KEY =
  /(sk-ant-(api|admin)\d\d-|sk-or-v1-[0-9a-f]{16}|sk-(proj|svcacct)-[A-Za-z0-9_-]{20}|gh[pousr]_[A-Za-z0-9]{30}|github_pat_[A-Za-z0-9_]{30})/
