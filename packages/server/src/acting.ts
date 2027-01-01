import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { byOf } from '@tade/core'
import type { EventInput } from '@tade/core/event-input'
import type { TadeEvent } from '@tade/core/events'
import {
  makeOAuthStore,
  removeServer as removeMcpServer,
  type ServerRemovalPlan,
  ServerRemovalRefused,
} from '@tade/mcp-broker'
import type { Item, Outcome as WireOutcome } from '@tade/protocol/frames'
import {
  COMMIT_READS,
  DOCUMENT_READS,
  HUNK_READS,
  type ReadAsk,
  type Readed,
  TREE_READS,
  type Viewed,
} from '@tade/protocol/place'
import {
  AtMachine,
  boundTo,
  type ConnectCall,
  type DeleteCall,
  type From,
  Moved,
  NotOffered,
  NotThere,
  NotWhole,
  noFacts,
  type Outcome,
  OutOfScope,
  type ParkCall,
  Receipts,
  signedRev,
  TooMuch,
  targetOf,
  taskRev,
  Unsure,
  verbFor,
  type WebActing,
} from '@tade/web'
import { bodyPlace, HERE, NoSuchPlace, PLACE_ID, type PlaceSource } from '@tade/web/places'
import type { Verb } from '@tade/web/verbs'
import type { ThreadActing } from '@tade/web/verbs-threads'
import { changeOf, heldIn } from '@tade/workbench/config-changes'
import { NoTaskFile, ParkMovedOn, readTaskFile, setParked } from '@tade/workbench/tasks'
import { connectMcpSignIn, type McpSignIn, mcpSignIns } from './mcp-oauth.ts'

// Acts on the server (design §8.4): `act(verb, target, was, key)` is the away
// view's own vocabulary, read by its own closed table (`@tade/web`'s
// `verbFor`), bound to the device (`boundTo`) and kept once per key in its
// own receipts (`Receipts`, `web-acts.jsonl` in the server's home) — the
// pairing spike ran exactly this path unchanged (§2.3 #2).
//
// **Every verb is the user's own Tade's, while it holds the server**
// (`hold`, `@tade/cli`'s `server-tade.ts`): the away view's acting half over
// its agents, queue and checks, behind the receipts here. With
// none holding it, what the server holds itself is what it does: it keeps task
// files, so `park` is real, refused by `was` when the task moved on since the
// screen showed it; and it holds the door a tool server's browser sign-in
// begins through (`mcp-oauth.ts`, the one the desk's Setup row presses), so
// `connect` is real too, begun for the asking user. The owner can also delete
// a custom off server and its per-user grant through that door. Every other
// verb answers in a sentence rather than pretending.
// **No verb asks for a passkey of its own** (the two doors, as the away view's):
// a browser's session is its passkey login, local Tade's its device key, and
// the server checks every act by who the device is (`refuses`) whatever it says.

/**
 * What a verb answers while no Tade of the asker's holds the server: only
 * `park`, `connect` and the owner's `delete` are the server's own.
 */
export const NOT_ON_THE_SERVER_YET =
  'the server cannot do that yet: your Tade on it is not running, and until it is only park, connect and delete are done here'

/** What a read of the server's own agents' work answers while no Tade of the asker's holds it. */
export const NO_READS_YET =
  'your Tade on the server is not running, so nothing of its agents’ work can be read yet'

/** Why a server's held Tade answers none of these: each is somewhere else's to say. */
export const SERVER_KEEPS = {
  devices: 'this server lists your devices itself',
  shares: 'a share link is kept by the laptop that made it: read it there',
  roots: 'a Tade Server opens no project from a device: its owner adds one on its desk',
  'document share':
    'a share link is kept by the laptop that made it: share a document from a laptop’s own Tade',
  'link address': 'a Tade Server’s links open at its own address: copy that one',
} as const

/** A task's revision on the server: the away view's own rule, over what the server holds of it. */
export async function serverTaskRev(home: string, task: string): Promise<string | null> {
  const file = await readTaskFile(home, task)
  if (!file) return null
  return taskRev({ ...noFacts(), parked: file.parked === true })
}

/**
 * The server's own door for a tool server's browser sign-in (`mcp-oauth.ts`),
 * the one the desk's Setup row presses: each server that is on and signs in
 * through a browser as the asking user has it, and the address their browser
 * is sent to when one is begun. Absent where the server begins none, and
 * `connect` is then refused in words.
 */
export interface SignInDoor {
  rows(user: string): Promise<McpSignIn[]>
  begin(user: string, server: string): Promise<string>
  /** Remove a custom off server and this user's whole kept grant, if the door has one. */
  remove?(user: string, server: string, was: string): Promise<ServerRemovalPlan>
}

/**
 * The server's own door for a tool server's browser sign-in, made for whoever
 * holds the server's home: the desk's Setup row, the server's own acting while
 * no Tade holds it, and a held Tade's Away Tool servers page all begin through
 * it (`server.ts`, `server-tade.ts`), so one rule says where a callback comes
 * back to. `origin` is read at each begin, because the server may not be
 * listening yet — where it never has a public name, the begin is refused in
 * words.
 */
export function signInDoor(home: string, origin: () => string | null): SignInDoor {
  return {
    rows: (user) => mcpSignIns({ home, user }),
    remove: (user, server, was) =>
      removeMcpServer(
        {
          configPath: join(home, 'config.yaml'),
          file: { store: makeOAuthStore('file', { home }), user },
        },
        server,
        async () => {},
        { was, customOnly: true },
      ),
    begin: async (user, server) => {
      const now = origin()
      if (now === null)
        throw new NotOffered(
          'this server has no public name a sign-in can call back to: connect from the desk’s Setup',
        )
      return connectMcpSignIn({ home, origin: now, user, server })
    },
  }
}

class ServerActing {
  private readonly home: string
  private readonly append: (input: EventInput) => Promise<TadeEvent>
  private readonly user: string
  private readonly signIn: SignInDoor | null

  constructor(
    home: string,
    append: (input: EventInput) => Promise<TadeEvent>,
    user: string,
    signIn: SignInDoor | null = null,
  ) {
    this.home = home
    this.append = append
    this.user = user
    this.signIn = signIn
  }

  unlocked(): boolean {
    return true
  }

  /**
   * Begin a tool server's browser sign-in, where it is on and has none kept:
   * the same door the desk's Setup row presses, begun for the asking user,
   * whose browser is sent to the address it answers. Nothing of the sign-in
   * comes here; only that it began, or why not.
   */
  async connect(call: ConnectCall): Promise<Outcome> {
    const door = this.signIn
    if (door === null)
      throw new NotOffered('this server begins no browser sign-in: connect from the desk’s Setup')
    const one = (await door.rows(this.user)).find((each) => each.name === call.name)
    if (one === undefined)
      throw new NotThere(
        `there is no server called ${call.name} that is on and signs in through a browser`,
      )
    if (one.signedIn === null)
      throw new NotOffered(
        `your sign-in with ${one.title} could not be read: ${one.problem ?? 'no reason given'}`,
      )
    const now = signedRev(one.signedIn)
    if (now !== call.was) throw new Moved(`${call.name} has changed since`, now)
    if (one.signedIn) return { did: false, rev: now, said: 'It is connected already.' }
    const url = await door.begin(this.user, call.name)
    return {
      did: true,
      rev: now,
      said: `Open ${url} in a browser to finish signing in to ${one.title}`,
    }
  }

  /** The owner's removal of a custom off server, while no held Tade answers. */
  async delete(call: DeleteCall, from: From): Promise<Outcome> {
    const door = this.signIn
    if (door?.remove === undefined) {
      throw new NotOffered('this server has no door for removing a tool server')
    }
    const path = join(this.home, 'config.yaml')
    const before = heldIn(path)
    try {
      const done = await door.remove(this.user, call.name, call.was)
      for (const one of done.writes) {
        const change = changeOf(before, one.key, one.value, byOf(from), one.secret)
        if (change) {
          await this.append({ type: 'config_changed', actor: this.user, detail: { ...change } })
        }
      }
      return { did: true, rev: 'gone', said: done.said }
    } catch (error) {
      if (!(error instanceof ServerRemovalRefused)) throw error
      if (error.kind === 'moved') throw new Moved(error.message, error.rev)
      if (error.kind === 'gone') throw new NotThere(error.message)
      throw new NotOffered(error.message)
    }
  }

  async park(call: ParkCall, from: From): Promise<Outcome> {
    const rev = await serverTaskRev(this.home, call.task)
    if (rev === null)
      return { did: false, rev: 'gone', said: 'there is no such task on the server' }
    if (rev !== call.was)
      return { did: false, rev, said: 'the task moved on since your screen showed it' }
    try {
      const done = await setParked(this.home, call.task, call.parked, !call.parked)
      const after = taskRev({ ...noFacts(), parked: done.parked })
      await this.append({
        type: 'web_did',
        actor: this.user,
        for: this.user,
        task: call.task,
        detail: {
          verb: 'park',
          by: from.how === 'remote' ? `device ${from.device}` : 'you',
          parked: done.parked,
          rev: after,
          state: 'did',
        },
      })
      return { did: true, rev: after, said: call.parked ? 'parked' : 'picked back up' }
    } catch (cause) {
      if (cause instanceof ParkMovedOn)
        return {
          did: false,
          rev: taskRev({ ...noFacts(), parked: cause.parked }),
          said: cause.message,
        }
      if (cause instanceof NoTaskFile) return { did: false, rev: 'gone', said: cause.message }
      throw cause
    }
  }
}

/** Every verb the table has, each refused in words but `park` and `connect`. */
function actingFor(acting: ServerActing): WebActing {
  return new Proxy(acting as unknown as WebActing, {
    get(target, name, receiver) {
      const own = Reflect.get(target, name, receiver)
      if (own !== undefined) return typeof own === 'function' ? own.bind(target) : own
      return async (): Promise<Outcome> => ({ did: false, rev: '', said: NOT_ON_THE_SERVER_YET })
    },
  })
}

/**
 * Where a task and its project stand as the user's own Tade sees them now —
 * `taskRev` and `projectRev` over the rows its acting half compares a `was`
 * with — or null where it has no row for one.
 */
export interface Standing {
  task(task: string): string | null
  project(project: string): string | null
}

export interface Acted {
  outcome: WireOutcome | null
  again: boolean
  refused: string | null
}

type ActAsker = {
  user: string
  device: string
  /** Set only at the link backend, which receives a device with an authenticated session. */
  paired?: true
}

/** The acts of one server: read, bound, kept once per key, and run. */
export class ServerActs {
  private readonly home: string
  private readonly append: (input: EventInput) => Promise<TadeEvent>
  private readonly receipts: Receipts
  private readonly clock: () => number
  private readonly signIn: SignInDoor | null

  private constructor(
    home: string,
    append: (input: EventInput) => Promise<TadeEvent>,
    receipts: Receipts,
    clock: () => number,
    signIn: SignInDoor | null,
  ) {
    this.home = home
    this.append = append
    this.receipts = receipts
    this.clock = clock
    this.signIn = signIn
  }

  static async open(opts: {
    home: string
    /**
     * One user's rail (`hub.ts`'s `hub` source): this server, then their own
     * linked local Tades, where a verb naming one is relayed down.
     */
    places?: (user: string) => PlaceSource | null
    /** Read at every act: an erasure begins a new epoch while this is open. */
    epoch: string | (() => string)
    append: (input: EventInput) => Promise<TadeEvent>
    tell: (said: string) => void
    clock?: () => number
    /**
     * Why this user may not act now — taken off, a viewer, no start grant on
     * the task's project (`grants.ts`'s `actRefusal`) — in words; null where
     * they may. Asked at every act, before its key is kept, from who the
     * device is the server's own record of, never from what it says.
     */
    refuses?: (user: string, task: string | null) => string | null
    /** Whether this user is the server's owner, read at every owner-only act. */
    owner?: (user: string) => boolean
    /** Whether this user may read a project now (`grants.ts`'s `mayRead`), asked at every read of a document. */
    sees?: (user: string, project: string) => boolean
    /**
     * The server's own door for a tool server's browser sign-in
     * (`mcp-oauth.ts`), the one the desk's Setup row presses. While no Tade of
     * the asker's holds the server, `connect` runs on it; every other verb but
     * `park` is still refused in words.
     */
    signIn?: SignInDoor
  }): Promise<ServerActs> {
    const receipts = new Receipts({ home: opts.home, epoch: opts.epoch, tell: opts.tell })
    await receipts.open()
    const acts = new ServerActs(
      opts.home,
      opts.append,
      receipts,
      opts.clock ?? Date.now,
      opts.signIn ?? null,
    )
    if (opts.refuses) acts.refuses = opts.refuses
    if (opts.owner) acts.owner = opts.owner
    if (opts.sees) acts.sees = opts.sees
    if (opts.places) acts.places = opts.places
    return acts
  }

  /** The receipts every act here is kept once per key in: its agents' terminals' acts too (`shells.ts`). */
  get kept(): Receipts {
    return this.receipts
  }

  private places: ((user: string) => PlaceSource | null) | null = null
  private owner: (user: string) => boolean = () => false
  /** Nobody reads a document of a project while nothing says they may. */
  private sees: (user: string, project: string) => boolean = () => false

  /**
   * A verb for one of this user's own linked local Tades (`hub.ts`): who may
   * act is asked here, as of any act, and the key is claimed here bound to the
   * place — then it is **relayed, never run**: that Tade runs it by its own
   * verb table, `was` check and receipts. Done is its outcome; a refusal is a
   * `did: false` in its words; one that may have been done there leaves the
   * key standing as not known, and is never relayed again by itself.
   */
  private async carryThere(
    asker: ActAsker,
    verb: Verb,
    place: string,
    body: unknown,
  ): Promise<Acted> {
    const read = verb.read(body)
    if (!read.ok) return { outcome: null, again: false, refused: 'malformed' }
    const asked = read.asked
    const ownerOnly = verb.ownerOnly === true
    const ownerRefused = this.ownerRefusal(verb, asker.user)
    if (ownerRefused !== null) return { outcome: null, again: false, refused: ownerRefused }
    if (ownerOnly && asker.paired !== true) {
      return {
        outcome: null,
        again: false,
        refused: `only a proven owner device may ${asked.verb === 'reload' ? 'reload Tade' : `${asked.verb} a tool server`}`,
      }
    }
    // The person may act at all; that Tade's projects are its own, never this server's grants.
    const refused = this.refuses(asker.user, null)
    if (refused !== null) return { outcome: null, again: false, refused }
    const places = this.places?.(asker.user) ?? null
    const listed =
      places !== null &&
      PLACE_ID.test(place) &&
      places.places().some((one) => one.id === place && one.id !== HERE)
    if (places === null || !listed)
      return { outcome: null, again: false, refused: 'there is no such place on your rail' }
    const bound = `${place}\n${boundTo(asker.device, asked)}`
    const claimed = await this.receipts.claim({
      key: asked.key,
      bound,
      device: asker.device,
      verb: asked.verb,
      task: targetOf(asked),
      now: this.clock(),
    })
    if (claimed.kind === 'again') return { outcome: claimed.outcome, again: true, refused: null }
    if (claimed.kind === 'running')
      return { outcome: await claimed.outcome, again: true, refused: null }
    if (claimed.kind === 'reused')
      return { outcome: null, again: false, refused: 'that key was used for a different act' }
    if (claimed.kind === 'unsure')
      return {
        outcome: null,
        again: false,
        refused:
          'that act was relayed before and nothing says how it ended; look before asking again',
      }
    let outcome: Outcome
    try {
      outcome = await this.receipts.while(asked.key, async () => {
        const acted = await places.act(place, asked.verb, body as Record<string, unknown>, {
          how: 'remote',
          device: asker.device,
          ...(ownerOnly ? { owner: true } : {}),
        })
        if (acted.kind === 'did') return acted.outcome
        if (acted.kind === 'not') return { did: false, rev: '', said: acted.said }
        throw new Unsure(acted.said)
      })
    } catch (error) {
      // Relayed and not answered: it may have been done there, and the key stands as not known.
      if (error instanceof Unsure || error instanceof NoSuchPlace)
        return { outcome: null, again: false, refused: error.message.slice(0, 300) }
      throw error
    }
    await this.receipts.came(asked.key, bound, outcome, this.clock())
    return { outcome, again: false, refused: null }
  }

  /**
   * The person's own words for the orchestrator of one of their own linked
   * local Tades (`hub.ts`'s `tell`): who may act is asked as of any act, the
   * key is claimed here bound to the place and the words — so the same key
   * with other words is refused, and the same words sent again are answered
   * out of the record rather than said twice — and then they are **relayed,
   * never answered here**: that Tade hands them over as theirs, under its own
   * receipts. One relayed and not answered leaves the key standing as not
   * known, and is never relayed again by itself.
   */
  async tellThere(
    asker: { user: string; device: string },
    place: string,
    text: string,
    key: string,
  ): Promise<Acted> {
    const refused = this.refuses(asker.user, null)
    if (refused !== null) return { outcome: null, again: false, refused }
    const places = this.places?.(asker.user) ?? null
    const listed =
      places !== null &&
      PLACE_ID.test(place) &&
      places.places().some((one) => one.id === place && one.id !== HERE)
    if (places === null || !listed)
      return { outcome: null, again: false, refused: 'there is no such place on your rail' }
    const tell = places.tell?.bind(places)
    if (places.capabilities.tells !== true || tell === undefined)
      return {
        outcome: null,
        again: false,
        refused: places.capabilities.why.tells ?? 'nothing said here is carried to another machine',
      }
    // The words are what the key is bound to, by digest: never written down here.
    const words = createHash('sha256').update(text).digest('hex')
    const bound = `${place}\ntell\n${asker.device}\n${words}`
    const claimed = await this.receipts.claim({
      key,
      bound,
      device: asker.device,
      verb: 'tell',
      task: '',
      now: this.clock(),
    })
    if (claimed.kind === 'again') return { outcome: claimed.outcome, again: true, refused: null }
    if (claimed.kind === 'running')
      return { outcome: await claimed.outcome, again: true, refused: null }
    if (claimed.kind === 'reused')
      return { outcome: null, again: false, refused: 'that key was used for other words' }
    if (claimed.kind === 'unsure')
      return {
        outcome: null,
        again: false,
        refused:
          'those words were relayed before and nothing says whether they arrived; look before saying them again',
      }
    let outcome: Outcome
    try {
      outcome = await this.receipts.while(key, async () => {
        const told = await tell(place, text, key, { how: 'remote', device: asker.device })
        if (told.kind === 'did') return told.outcome
        if (told.kind === 'not') return { did: false, rev: '', said: told.said }
        throw new Unsure(told.said)
      })
    } catch (error) {
      if (error instanceof Unsure || error instanceof NoSuchPlace)
        return { outcome: null, again: false, refused: error.message.slice(0, 300) }
      throw error
    }
    await this.receipts.came(key, bound, outcome, this.clock())
    return { outcome, again: false, refused: null }
  }

  /**
   * A look at one agent of one of this user's own linked local Tades
   * (`hub.ts`'s `view`): a read, so no key is claimed and nothing is kept —
   * the place must be on **their own** rail, which lists nobody else's
   * laptop, and what comes back is that Tade's own answer, cleaned there,
   * or why there is none in its words.
   */
  async viewThere(
    asker: { user: string; device: string },
    place: string,
    task: string,
    seen: string | null,
  ): Promise<Viewed> {
    const places = this.places?.(asker.user) ?? null
    const listed =
      places !== null &&
      PLACE_ID.test(place) &&
      places.places().some((one) => one.id === place && one.id !== HERE)
    if (places === null || !listed)
      return { agent: null, refused: 'there is no such place on your rail' }
    const view = places.view?.bind(places)
    if (places.capabilities.views !== true || view === undefined)
      return {
        agent: null,
        refused: places.capabilities.why.views ?? 'no agent of another machine is shown here',
      }
    try {
      const viewed = await view(place, task, seen, { how: 'remote', device: asker.device })
      return viewed.kind === 'seen'
        ? { agent: viewed.view, refused: null }
        : { agent: null, refused: viewed.said.slice(0, 300) || 'not said' }
    } catch (error) {
      if (error instanceof NoSuchPlace)
        return { agent: null, refused: 'there is no such place on your rail' }
      throw error
    }
  }

  /**
   * One read of one of this user's own linked local Tades (`hub.ts`'s
   * `read`): a read, so no key is claimed and nothing is kept — the place
   * must be on **their own** rail — and what comes back is the JSON that
   * Tade's own route answers, made and cleaned there, or why not in words.
   */
  async readThere(
    asker: { user: string; device: string },
    place: string,
    ask: ReadAsk,
  ): Promise<Readed> {
    // The server's own place: its agents' work, read by the asker's own Tade
    // holding it, as its away view's own route answers a paired phone — what a
    // linked laptop pages an agent here with, older history and all.
    if (place === HERE) {
      const reads = this.readsHere.get(asker.user)
      if (reads === undefined) return { body: null, refused: NO_READS_YET }
      // A document, a task's commits or a file's diff are read only in a project this person may
      // read now (`grants.ts`), asked at every read: their Tade reads every project of the server's.
      if (
        DOCUMENT_READS.includes(ask.name) ||
        COMMIT_READS.includes(ask.name) ||
        HUNK_READS.includes(ask.name) ||
        TREE_READS.includes(ask.name) ||
        ask.name === 'comments' ||
        ask.name === 'document download' ||
        ask.name === 'gate looks' ||
        ask.name === 'gate picture' ||
        (ask.name === 'skills' && ask.task !== 'here')
      ) {
        const project = ask.task.split('/')[0] ?? ''
        if (!this.sees(asker.user, project))
          return { body: null, refused: `there is no project called ${project} you may read here` }
      }
      // The extensions' sections narrowed to a project are that project's: one this person may read.
      if (ask.name === 'lists') {
        const project = new URLSearchParams(ask.query).get('project')
        if (project !== null && !this.sees(asker.user, project))
          return { body: null, refused: `there is no project called ${project} you may read here` }
      }
      // The devices are the server's to list, never its held Tade's (`Server.devicesSaid`); shares
      // and roots stay on the laptop that made them, and a held Tade shows no path.
      if (
        ask.name === 'devices' ||
        ask.name === 'shares' ||
        ask.name === 'roots' ||
        ask.name === 'document share' ||
        ask.name === 'link address'
      )
        return { body: null, refused: SERVER_KEEPS[ask.name] }
      return reads(ask, asker.device)
    }
    const places = this.places?.(asker.user) ?? null
    const listed =
      places !== null &&
      PLACE_ID.test(place) &&
      places.places().some((one) => one.id === place && one.id !== HERE)
    if (places === null || !listed)
      return { body: null, refused: 'there is no such place on your rail' }
    const read = places.read?.bind(places)
    if (places.capabilities.reads !== true || read === undefined)
      return {
        body: null,
        refused: places.capabilities.why.reads ?? 'no agent of another machine is read here',
      }
    try {
      const readed = await read(place, ask, { how: 'remote', device: asker.device })
      return readed.kind === 'read'
        ? { body: readed.body, refused: null }
        : { body: null, refused: readed.said.slice(0, 300) || 'not said' }
    } catch (error) {
      if (error instanceof NoSuchPlace)
        return { body: null, refused: 'there is no such place on your rail' }
      throw error
    }
  }

  private refuses: (user: string, task: string | null) => string | null = () => null

  private ownerRefusal(verb: Verb, user: string): string | null {
    if (verb.ownerOnly !== true || this.owner(user)) return null
    return verb.name === 'reload'
      ? 'only the owner may reload Tade from Away'
      : `only the owner may ${verb.name} a tool server from Away`
  }

  /** Each user's own Tade's reads of its own agents' work, while it holds the server (`holdReads`). */
  private readonly readsHere = new Map<string, (ask: ReadAsk, by: string) => Promise<Readed>>()

  /**
   * A user's Tade answers reads of its own agents' work (`read` naming this
   * place): its away view's own halves (`readHere`), the same a laptop's away
   * view answers for itself. The function handed back lets go.
   */
  holdReads(user: string, reads: (ask: ReadAsk, by: string) => Promise<Readed>): () => void {
    this.readsHere.set(user, reads)
    return () => {
      if (this.readsHere.get(user) === reads) this.readsHere.delete(user)
    }
  }

  /** Each user's own Tade's threads, while it holds the server (`holdThreads`). */
  private readonly threadsHeld = new Map<string, ThreadsHeld>()

  /**
   * A user's Tade takes words said in a thread that is no task's
   * (`thread:topic:…`), as its own window's Threads place does: the server
   * keeps no threads of its own. The function handed back lets go.
   */
  holdThreads(user: string, threads: ThreadsHeld): () => void {
    this.threadsHeld.set(user, threads)
    return () => {
      if (this.threadsHeld.get(user) === threads) this.threadsHeld.delete(user)
    }
  }

  /** Words in a thread that is no task's, said to the user's own Tade, or why not. */
  threadSay(
    asker: { user: string; device: string },
    thread: string,
    text: string,
    key: string,
    to?: readonly string[],
  ): Promise<{ seq: number; again: boolean } | string> {
    const held = this.threadsHeld.get(asker.user)
    if (held === undefined) return Promise.resolve(NO_THREADS_YET)
    return held.say(thread, text, key, asker.device, to)
  }

  /** Each user's own Tade's verbs, and where its tasks stand, while it holds the server (`hold`). */
  private readonly held = new Map<string, { acting: WebActing; standing: Standing | null }>()

  /**
   * A user's Tade is up: their acts are its verbs from now on, until the way
   * back is called (it closed). Design §4.5: buttons and keys are verbs, not
   * messages, and never reach the orchestrator. `standing` is what the lines
   * sent to their devices say a task stands at (`nowOf`), so a device has a
   * `was` to act with.
   */
  hold(user: string, acting: WebActing, standing?: Standing): () => void {
    const one = { acting, standing: standing ?? null }
    this.held.set(user, one)
    return () => {
      if (this.held.get(user) === one) this.held.delete(user)
    }
  }

  /**
   * Where a line's task stands for this user now (`Item.now`): the revisions
   * their own Tade compares a `was` with, as the line is sent. Absent on a
   * line about no task, and while no Tade of theirs holds the server — whose
   * own `park` a device then acts on with what an act's answer says.
   */
  nowOf(user: string, task: string | null): Item['now'] {
    const standing = this.held.get(user)?.standing
    if (task === null || !standing) return undefined
    const project = task.slice(0, Math.max(0, task.indexOf('/')))
    return {
      task: bounded(standing.task(task)),
      project: project === '' ? null : bounded(standing.project(project)),
    }
  }

  /**
   * A project's revision as this user's own Tade has it — the `was` an `add`
   * compares — or null where none of theirs holds the server or it has no
   * such project.
   */
  projectRev(user: string, project: string): string | null {
    return this.held.get(user)?.standing?.project(project) ?? null
  }

  async act(asker: ActAsker, name: string, body: unknown): Promise<Acted> {
    const verb = verbFor(name)
    if (verb === null) return { outcome: null, again: false, refused: `there is no verb ${name}` }
    // Which place on the person's rail it is for (`hub.ts`): never part of what is asked.
    const { place, rest } = bodyPlace(body)
    if (place !== HERE) return this.carryThere(asker, verb, place, rest)
    const read = verb.read(rest)
    if (!read.ok) return { outcome: null, again: false, refused: 'malformed' }
    const asked = read.asked
    const ownerRefused = this.ownerRefusal(verb, asker.user)
    if (ownerRefused !== null) return { outcome: null, again: false, refused: ownerRefused }
    const refused = this.refuses(asker.user, targetOf(asked) || null)
    if (refused !== null) return { outcome: null, again: false, refused }
    const bound = boundTo(asker.device, asked)
    const claimed = await this.receipts.claim({
      key: asked.key,
      bound,
      device: asker.device,
      verb: asked.verb,
      task: asked.task,
      now: this.clock(),
    })
    if (claimed.kind === 'again') return { outcome: claimed.outcome, again: true, refused: null }
    if (claimed.kind === 'running')
      return { outcome: await claimed.outcome, again: true, refused: null }
    if (claimed.kind === 'reused')
      return { outcome: null, again: false, refused: 'that key was used for a different act' }
    if (claimed.kind === 'unsure')
      return {
        outcome: null,
        again: false,
        refused:
          'that act began before the server stopped, and nothing says how it ended; look before asking again',
      }
    // The user's own Tade, where one holds the server: every verb, run by the
    // window's own acting half over its agents, queue and checks. Until one
    // does, what the server itself holds (`park`, and a sign-in begun through
    // its own door), and the rest said in words.
    const base =
      this.held.get(asker.user)?.acting ??
      actingFor(new ServerActing(this.home, this.append, asker.user, this.signIn))
    // A thread verb its acting half has not, its Tade's threads have (`holdThreads`).
    const threads = this.threadsHeld.get(asker.user)?.acting
    const acting = threads === undefined ? base : withThreads(base, threads)
    let outcome: Outcome
    try {
      outcome = await this.receipts.while(asked.key, () =>
        asked.run(acting, { how: 'remote', device: asker.device }),
      )
    } catch (error) {
      // A screen that moved on, or a thing that is not there, is an answer —
      // kept by its key like any other — as the away view's own route says it
      // (`acted.ts`). What the window could not do is said in its words; and
      // anything else leaves the key standing with nothing after it, so a
      // repeat is `unsure` rather than a second attempt.
      if (error instanceof Moved || error instanceof NotThere) {
        outcome = {
          did: false,
          rev: error instanceof Moved ? error.rev : 'gone',
          said: error.message,
        }
      } else if (SAID.some((kind) => error instanceof kind)) {
        return { outcome: null, again: false, refused: (error as Error).message.slice(0, 300) }
      } else throw error
    }
    await this.receipts.came(asked.key, bound, outcome, this.clock())
    return { outcome, again: false, refused: null }
  }
}

/** What the acting half refuses in words: said to the device as its reason, never as a fault. */
const SAID = [NotOffered, TooMuch, AtMachine, OutOfScope, NotWhole, Unsure]

/** A revision as a line may carry one (`Item.now`): one the protocol would refuse is none. */
function bounded(rev: string | null): string | null {
  return rev === null || rev === '' || rev.length > 64 ? null : rev
}

/**
 * What a user's Tade lends the server of its threads (`holdThreads`): the
 * words said in a thread that is no task's, and the thread verbs where its
 * acting half (`hold`) has none of its own.
 */
export interface ThreadsHeld {
  acting?: ThreadActing
  /** Words a device said in a thread that is no task's, as the person's, once per key; `to`, whom it asks. */
  say(
    thread: string,
    text: string,
    key: string,
    device: string,
    to?: readonly string[],
  ): Promise<{ seq: number; again: boolean } | string>
}

/** Why a thread that is no task's takes no words yet: no Tade of the person's holds the server. */
export const NO_THREADS_YET = 'your Tade on this server is not running, and it keeps your threads'

/**
 * An acting half whose thread verbs are its user's Tade's threads' (`holdThreads`):
 * the server's own stand-in refuses every verb it has not, so the lent ones go first.
 */
function withThreads(acting: WebActing, threads: ThreadActing): WebActing {
  return new Proxy(acting, {
    get(target, name, receiver) {
      if (
        name === 'thread' ||
        name === 'channel' ||
        name === 'threadagent' ||
        name === 'catchup' ||
        name === 'channelanswers'
      ) {
        const lent = threads[name]
        if (lent !== undefined) return lent.bind(threads)
      }
      return Reflect.get(target, name, receiver)
    },
  })
}
