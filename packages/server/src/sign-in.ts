import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { readLinked } from '@tade/protocol/linked'
import { type NodeAnswer, SIGN_IN_ASK_MS } from '@tade/protocol/node'
import type { NodeSession } from '@tade/protocol/serve'
import type { NodeAsk } from './lending.ts'

// The owner's subscription, signed in to inside a box on this machine's node
// (design §10.2 step 5): the desk's half. The node runs the vendor's own
// program in a box of its own and keeps the token it prints
// (`NodeAgent.signIn`); the server only hands the owner the link it printed
// and carries the code back — or, for a device sign-in (`codex login
// --device-auth`), hands on the code to enter on that page as well, and says
// when the owner has. **The token never reaches the server or the
// desk**: the node answers with the name it kept it under, and the step's fold
// reads that the node's `keys.env` has it.
//
// A sign-in is the owner's act, approved with their passkey when it begins
// (`setup models`), and finished by the same signed-in owner with a handle the
// server minted: good once, for ten minutes, so a code never reaches a box
// somebody else began.

/** How long a begun sign-in waits for its code: the node lets its box go at the same time. */
const HELD_MS = 10 * 60_000

/** How long the desk's question of where a sign-in is waits on the node: it asks again each second. */
const STATE_ASK_MS = 5_000

/** What a sign-in asks of a node. */
export type SignInAsk = <V extends 'sign-in' | 'sign-in-code' | 'sign-in-state'>(
  verb: V,
  body: unknown,
  ms?: number,
) => Promise<NodeAnswer<V>>

/**
 * How recent a refused session must be to say the node is running and refused: it dials again
 * at least every 30 s (`LinkClient`'s backoff), so four of those.
 */
const REFUSED_LATELY_MS = 2 * 60_000

/**
 * This machine's node, while it is linked: the one whose home the server was
 * told (`TADE_NODE_HOME`), found among the linked by the device it linked as.
 * Where there is none, why, in words the owner can act on: not told where it
 * is, not linked, running and refused its sessions, or not running —
 * "start tade-node" said to a node that was running and refused sent the owner
 * to restart something that was never down.
 */
export async function localNode(
  nodeHome: string | null,
  of: (device: string) => NodeSession | null,
  refusedAt: (device: string) => number | null = () => null,
  now: () => number = Date.now,
): Promise<NodeAsk | string> {
  if (nodeHome === null)
    return 'this server was not told where the node on this machine lives (TADE_NODE_HOME), so there is no box to sign in from'
  const linked = await readLinked(join(nodeHome, 'master'))
  if (linked === null)
    return `the node on this machine is not linked to this server, so there is no box to sign in from: link it with tade node link --local <server-home> --home ${nodeHome}, start tade-node, then try again`
  const session = of(linked.device)
  if (session) return (verb, body, ms) => session.ask(verb, body, ms)
  const refused = refusedAt(linked.device)
  if (refused !== null && now() - refused < REFUSED_LATELY_MS)
    return `the node on this machine is running, but this server refuses its sessions (bad_signature: the key or the origin it signs with is not this server's), so there is no box to sign in from: link it again — move ${join(nodeHome, 'master', 'device.json')} aside, run tade node link --local <server-home> --home ${nodeHome}, restart tade-node — then try again`
  return 'the node on this machine is linked but not connected to this server now, so there is no box to sign in from: start tade-node (its log says why it is not connecting: journalctl --user -u tade-node), then try again'
}

/** Why there is no node to ask, where whoever found none did not say. */
const NO_NODE =
  'the node on this machine is not connected to this server now, so there is no box to sign in from'

export class SignIns {
  private readonly node: () => Promise<SignInAsk | string | null>
  private readonly clock: () => number
  private readonly held = new Map<string, { box: string; user: string; until: number }>()
  /** Sign-ins whose code is being finished, by their spent handle: what the desk asks the stage of. */
  private readonly finishing = new Map<string, { box: string; user: string }>()

  /** `node`: this machine's node, or why there is none (`localNode`). */
  constructor(opts: { node: () => Promise<SignInAsk | string | null>; clock?: () => number }) {
    this.node = opts.node
    this.clock = opts.clock ?? Date.now
  }

  /**
   * A sign-in begun on this machine's node: the link for the person to open,
   * the one-time code to enter there for a device sign-in, and the handle to
   * finish it with. `person` is whose seat it is: null for the owner's, kept
   * as `subscription`; a team member's own, kept as `subscription:<id>` and
   * used only for work they asked for (design §7.1, §7.3).
   */
  async begin(
    user: string,
    harness: string,
    person: string | null = null,
  ): Promise<{ handle: string; link: string; code?: string }> {
    const node = await this.node()
    if (typeof node !== 'function') throw new Error(node ?? NO_NODE)
    const begun = await node('sign-in', { harness, person }, SIGN_IN_ASK_MS)
    this.forget()
    const handle = randomBytes(18).toString('base64url')
    this.held.set(handle, { box: begun.id, user, until: this.clock() + HELD_MS })
    return { handle, link: begun.link, ...(begun.code ? { code: begun.code } : {}) }
  }

  /**
   * The code the owner was given, carried to their sign-in — or, for a device
   * sign-in, none, once they say they entered its code on the vendor's page:
   * the name the node kept what it signed in to under.
   */
  async code(user: string, handle: string, code?: string): Promise<{ kept: string }> {
    const held = this.held.get(handle)
    // Burned before anything is asked: a replay and a race both find nothing.
    this.held.delete(handle)
    if (!held || held.user !== user || this.clock() >= held.until)
      throw new Error('nothing is signing in by that: begin again')
    this.finishing.set(handle, { box: held.box, user })
    try {
      const node = await this.node()
      if (typeof node !== 'function')
        throw new Error(`${node ?? NO_NODE}; the sign-in begun on it went with it`)
      // As long as a begin: a device sign-in's program is waited for to finish.
      return await node('sign-in-code', { id: held.box, ...(code ? { code } : {}) }, SIGN_IN_ASK_MS)
    } finally {
      this.finishing.delete(handle)
    }
  }

  /**
   * Where a sign-in whose code is being finished is, as its node sees it
   * (`sign-in-state`): asked by the desk while it waits, so the owner reads
   * each stage as it happens. Only while it is finishing, and only by whoever
   * began it.
   */
  async state(user: string, handle: string): Promise<NodeAnswer<'sign-in-state'>> {
    const finishing = this.finishing.get(handle)
    if (!finishing || finishing.user !== user) throw new Error('nothing is finishing by that')
    const node = await this.node()
    if (typeof node !== 'function') throw new Error(node ?? NO_NODE)
    return node('sign-in-state', { id: finishing.box }, STATE_ASK_MS)
  }

  private forget(): void {
    const now = this.clock()
    for (const [handle, one] of this.held) if (now >= one.until) this.held.delete(handle)
    while (this.held.size >= 4) this.held.delete(this.held.keys().next().value as string)
  }
}
