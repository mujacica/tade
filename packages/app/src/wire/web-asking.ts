import type { Arm, Arming } from '@tade/core'
import type { SkillSaid, SkillsHere } from '@tade/harnesses-core'
import {
  type AskCall,
  chatRev,
  type Device,
  type From,
  type HandedFile,
  Moved,
  NotOffered,
  NotThere,
  type Outcome,
  OutOfScope,
  type StopCall,
  type ThreadSayCall,
  type WebAsking,
} from '@tade/web'
import { parseCommand } from '../commands.ts'
import type { AskedLine, Transcript } from '../transcript.ts'
import { skillFor } from './web-skills.ts'

// The window's end of talking: what a message actually does, and the arm it
// does it under.
//
// **Its own file, and the seam is the same one `web-acting.ts` has.** What the
// away view is handed is exactly this — two methods and `unlocked`, and
// nothing else on it. A `WebAsking` that was the whole `Away` subject would
// put the device file, the projectors and the streams one property access away
// from a route.
//
// ## The three things only the window can do, and this file owes all three
//
// 1. **Re-check the state at the moment of the act** — for a stop, the
//    revision the device echoed (`was`) against the conversation as it stands
//    *now*, because a stop assumes a turn is in flight. A message assumes
//    nothing, and is not refused for one: a harness delivers a prompt that
//    arrives mid-turn *into* that turn, which would put a device's words
//    inside somebody else's question and arm, so `askRemote` never sends one
//    mid-turn — it waits for that turn to be over and is a turn of its own
//    (the orchestrator's `askFrom`). Refusing it here too would only cost the
//    person a resend whenever a turn started or ended after their screen drew.
// 2. **Build the arm**, out of the device record read at the act and never out
//    of the session the request arrived on. A device revoked a second ago
//    must not be answered as though it were still paired — so the arm is
//    built here, against the list as it is now.
// 3. **Carry the provenance into the record.** The transcript line is marked
//    as the device's (`deviceSaid`) and the journal line is a `web_asked`.
//    A paired phone — every one is the person's own — also writes a `said`
//    line, and that is the window's (`askRemote`), never this file's.
//
// What this file deliberately does **not** do is decide what the turn may
// reach. That is two closed tables in `@tade/orchestrator` and a gate in front
// of every tool call; here the arm is only built and handed over. One place
// that decides, asked at every call, rather than a copy of the decision at the
// door.

/**
 * What a remote turn's "where are we" is answered with: that device's own
 * projection, which `Arming.seen` has the argument for.
 *
 * A device that has gone **throws** rather than answering an empty tree:
 * *that device is no longer paired* is a true sentence a model can act on, and
 * nought projects would read as a machine with no work on it.
 */
export function seenFrom(
  arm: Arm,
  paired: (device: string) => Device | undefined,
  snapshot: (device: Device) => unknown,
): Promise<unknown> {
  if (arm.how !== 'remote') throw new Error('only a narrowed turn from away is answered this way')
  const device = paired(arm.device)
  if (device === undefined) throw new Error('that device is no longer paired')
  return Promise.resolve(snapshot(device))
}

/**
 * What the `ToolHost` is handed so a call can be judged, built out of the
 * window's own three answers.
 *
 * **All three are functions, and that is the load-bearing part.** Every one of
 * these questions is asked *at the call* rather than when the socket was made:
 * a cached arm is the one that is still remote after the turn ended, and a
 * cached projection is the one that still answers for a phone somebody
 * disconnected. The socket outlives both.
 *
 * `refused` is written down whatever it was, like every refusal at the away
 * view's own door: a device whose turn asked for something it may not have is
 * exactly what a person reading back needs to see, and it is the case the
 * audit matters most in. Never awaited — a journal that will not take the line
 * is not a reason the refusal does not happen — and said in the window if it
 * would not go in.
 */
export function armingFor(deps: {
  arm: (id?: string) => Arm
  /** That device as the list has it **now**, or null where it is no longer paired. */
  paired: (device: string) => Paired | null
  seen: (arm: Arm) => Promise<unknown>
  log: (event: { type: 'web_did'; detail: Record<string, string> }) => Promise<unknown>
  note: (said: string) => void
}): Arming {
  return {
    arm: (id) => narrowed(deps.arm(id), deps.paired),
    seen: (arm) => deps.seen(arm),
    refused: (arm, method, why) => {
      if (arm.how !== 'remote') return
      void deps
        .log({
          type: 'web_did',
          detail: { device: arm.device, tool: method, state: 'refused', why },
        })
        .catch(() => {
          deps.note(`a refusal from ${arm.device} could not be written down`)
        })
    },
  }
}

/**
 * What the away view is allowed to know of the conversation.
 *
 * The orchestrator subject has all five, so the window passes it straight in —
 * but it is declared here, narrowly, for the reason `ActingDoors` is declared
 * rather than taking the workbench: a parameter typed as that subject would
 * put `say`, which is the one function that writes a `said` line, one property
 * access away from a route.
 */
export interface Talking {
  /** How far the turn in flight reaches, or `LOCAL` between turns: Tade's, or of the one with this id. */
  arm(id?: string): Arm
  /** Whether a turn is in flight. */
  busy(): boolean
  /** Whose turn is in flight, as `byOf` writes it. Empty for none. */
  whose(): string
  /** Hand a device's words over under an arm. Throws with what to say. */
  askRemote(
    said: string,
    arm: Arm,
    files?: readonly string[],
    skill?: SkillSaid,
    material?: string | null,
  ): Promise<void>
  /** The skills it may be asked for by name, but for `taken`, which are commands. */
  skills?(taken: Iterable<string>): Promise<SkillsHere>
  /** Stop the turn in flight. False where the harness cannot. */
  stopTurn(): Promise<boolean>
  /** A device's words, in the conversation, marked as theirs. */
  remoteSaid(text: string, device: string, sent?: Sent): void
  /**
   * The person's own words from their own phone: a `said` line, as what they
   * type here is.
   */
  theirSaid(text: string): void
  /** Inbox items handed over with the person's words from their own device (`inbox_handed`). */
  handed?(
    said: string,
    device: string,
    keys: readonly string[],
  ): string | boolean | { already: string } | null | undefined
  /**
   * A bare yes or no that could be for a waiting command or for the
   * orchestrator: written down and answered with how to answer each, and
   * handed to neither. Null where it goes on to the orchestrator.
   */
  heldBack?(text: string, device: string, sent?: Sent): Promise<string | null>
}

/** One orchestrator's conversation as a page reads it and talks in it (`Orchestrators.talkWith`). */
export interface TalkWith {
  talk: Talking
  transcript(): Transcript
  earlier(): Promise<boolean>
  theirs(): Promise<ReadonlySet<string>>
  asked(): Promise<readonly AskedLine[]>
}

/**
 * The conversation, through whoever holds it once there is one.
 *
 * **Lazily, because the subjects are built in an order and this one is built
 * first.** `Away` is constructed before the orchestrator subject — the window
 * opens without waiting for a model in another process — so a direct
 * reference here would be read before it was assigned. Six one-line
 * delegations rather than five lambdas at the call site, so `app.ts` stays
 * wiring and the reason is written down once.
 */
export function talkingThrough(held: () => Talking): Talking {
  return {
    arm: () => held().arm(),
    busy: () => held().busy(),
    whose: () => held().whose(),
    askRemote: (said, arm, files, skill, material) =>
      held().askRemote(said, arm, files, skill, material),
    skills: async (taken) => (await held().skills?.(taken)) ?? { skills: [], why: null },
    stopTurn: () => held().stopTurn(),
    remoteSaid: (text, device, sent) => held().remoteSaid(text, device, sent),
    theirSaid: (text) => held().theirSaid(text),
    handed: (said, device, keys) => held().handed?.(said, device, keys),
    heldBack: async (text, device, sent) => (await held().heldBack?.(text, device, sent)) ?? null,
  }
}

/** What went with a device's words: the key it was pressed with, and the files it came with. */
export interface Sent {
  key?: string
  images?: readonly string[]
}

/** One device as the record has it now. */
export interface Paired {
  /** Whether it is a machine link from before they were gone, which answers nothing. Absent is not. */
  owner?: boolean
}

/**
 * The lease's arm, re-checked against the device list **now**.
 *
 * **The revocation case, and the reason the lease alone is not enough.** The
 * arm is taken when the words are handed over and held until the turn ends —
 * so a device disconnected while a turn of its is in flight would otherwise
 * keep whatever it had when it started. One turn is seconds, which is exactly
 * long enough for somebody who has just realised they lost a phone to press
 * Disconnect and have it mean nothing.
 *
 * So: it can only ever **take away**. A device that is gone keeps its id — the
 * audit needs it — in a narrowed arm that reaches nothing but a read its own
 * projection refuses (`seen` throws for it). An owner turn keeps the keyboard's reach only while
 * the record is still a phone's, never an old machine link's.
 */
export function narrowed(arm: Arm, paired: (device: string) => Paired | null): Arm {
  if (arm.how === 'local') return arm
  const held = paired(arm.device)
  const nothing: Arm = { how: 'remote', device: arm.device }
  if (held === null || arm.how === 'remote') return nothing
  return stillOwner(held) ? arm : nothing
}

/** Whether the record still gives an owner turn the keyboard's reach: a phone's, never an old machine link's. */
function stillOwner(held: Paired): boolean {
  return held.owner !== true
}

/**
 * What `/login` typed on the away view's line is answered with, where the
 * page did not carry it out itself.
 *
 * On a paired phone the page opens the orchestrator's sign-in there
 * (`POST /api/orchestrator/sign-in`, `@tade/web`'s `signing-in.ts`, run by
 * `web-sign-in.ts`) and never sends the line. A page that sent it anyway — one
 * older than that, or another machine's link — reaches this, and is told
 * where it is done rather than starting a turn of the model's.
 */
export const LOG_IN_IS_HERE =
  "Signing the orchestrator in from away is done on your phone's own page: /login there opens its sign-in. At the machine, type /login on Tade's own line, or run `tade accounts sign-in --orchestrator` in a shell on it."

/** What a thread's commands are answered with in Tade's box: they are typed in the thread they are about. */
export const THREADS_ARE_HERE =
  'A thread’s commands are typed in the thread they are about: open Threads, open it, and type it in its box.'

/**
 * What each of the window's slash commands (`actions`) is answered with when
 * it is typed on the away view's line: where that is done from a device.
 *
 * **Every one of them is the window's, never a sentence.** At the machine a
 * line that starts with one is carried out and never reaches the model; handed
 * to the orchestrator from away it was a model asked to open a screen it does
 * not have. So each is answered here, and none starts a turn — `/new` and
 * `/stop` included, because what the window does with them is not what a model
 * reads into them, and a device's words are never an agent's instruction
 * except through a turn under its arm (`START`'s argument in `@tade/web`).
 * `test/wire/away-asking.test.ts` fails when a command is added without one.
 */
export const FROM_AWAY: Readonly<Record<string, string>> = {
  '/new':
    'A new agent from here is asked of Tade in words: say what it should do, and where, without the /new.',
  '/stop': 'To stop an agent from here, open it and choose Stop in its menu.',
  '/open': 'Tap an agent in the list here and it opens.',
  '/project':
    'A repository is added from here under Find, Open or close a project. At the machine, type /project on Tade’s own line.',
  '/settings': 'Settings are here: open Find and choose Settings.',
  '/setup': 'The rest of setting up is in Settings here: open Find and choose Settings.',
  '/login': LOG_IN_IS_HERE,
  '/away':
    'The devices let in are here: open Find and choose Devices. A new one is paired from there too.',
  '/plans': 'Plans are here: open Find and choose Requests from outside. They are its Runs tab.',
  '/todos':
    'The to-do list is here: To-do beside this orchestrator’s agents, and in each project’s side.',
  '/documents':
    'The documents are here: Documents beside this orchestrator’s agents, and in each project’s side.',
  '/decisions':
    'What waits on you is the Inbox here, every machine’s: its first tile, with one item in front to answer.',
  '/threads': THREADS_ARE_HERE,
  '/task': THREADS_ARE_HERE,
  '/agent': THREADS_ARE_HERE,
  '/link': THREADS_ARE_HERE,
  '/move': THREADS_ARE_HERE,
  '/summary': THREADS_ARE_HERE,
  '/pin': THREADS_ARE_HERE,
  '/mute': THREADS_ARE_HERE,
  '/notify': THREADS_ARE_HERE,
  '/fresh': THREADS_ARE_HERE,
  '/rename': THREADS_ARE_HERE,
  '/archive': THREADS_ARE_HERE,
  '/channel': THREADS_ARE_HERE,
  '/owner': THREADS_ARE_HERE,
  '/every': THREADS_ARE_HERE,
  '/watch': THREADS_ARE_HERE,
  '/help': 'Everything this page can do is in Find. Its keys are the machine’s own window’s only.',
  '/quit':
    "Closing the window is done at the machine: type /quit on Tade's own line there. Agents carry on if they can.",
}

/**
 * The window's answer to a line from away that is one of its commands, as the
 * window's line would read it (`parseCommand`), or null for anything else —
 * a sentence about a command, a path, or a slash word that is not one of them,
 * all of which are still Tade's to answer.
 */
export function answeredHere(said: string): string | null {
  return FROM_AWAY[parseCommand(said).name.toLowerCase()] ?? null
}

/** The orchestrator's skills. A command of the window's is never one, whatever a skill is called. */
export async function talkSkills(talk: Pick<Talking, 'skills'>): Promise<SkillsHere> {
  const taken = Object.keys(FROM_AWAY).map((name) => name.slice(1))
  return (await talk.skills?.(taken)) ?? { skills: [], why: null }
}

/** What talking needs of the window: a few doors, and no path among them. */
export interface AskingDeps {
  /** Whether the setting is on, read **at the turn** and never cached. */
  talking: () => boolean
  /** The devices as they are now, so a device revoked a second ago means something. */
  devices: () => readonly Device[]
  /**
   * The conversation as it stands: the fact its revision is made of.
   *
   * The same fact `talkIn` builds the projected revision from, through the
   * same function — so what a device echoes back and what is compared here
   * cannot be two spellings of one value.
   */
  seen: () => { busy: boolean }
  /**
   * Hand the words to the orchestrator under this arm.
   *
   * Throws rather than answering a reason, because a tool fails by throwing
   * and because the reasons are not interchangeable: a harness that cannot be
   * narrowed is `NotOffered`, an orchestrator that is not running is a throw
   * with its own words, and a turn that started is nothing at all.
   */
  ask: (
    said: string,
    arm: Arm,
    files: readonly string[],
    skill?: SkillSaid,
    material?: string | null,
  ) => Promise<void>
  /** The skills a message may call by name (`talkSkills`). Absent, a message is only words. */
  skills?: () => Promise<SkillsHere>
  /**
   * Stop the turn in flight, if its harness can. `false` where it cannot,
   * which is a `not_offered` and not a silent nothing.
   */
  stop: () => Promise<boolean>
  /** Write the message down: the transcript line, marked as the device's. */
  said: (text: string, device: string, sent: Sent) => void
  /** Inbox items handed over with the person's own words (`Talking.handed`). */
  handed?: (
    said: string,
    device: string,
    keys: readonly string[],
  ) => string | boolean | { already: string } | null | undefined
  /** What a device handed over (`web-files.ts`): kept, and its path by the id it was given. */
  files?: {
    keep(name: string, bytes: Buffer): Promise<string>
    path(id: string): Promise<string | null>
  }
  /**
   * Write the person's own words down as theirs: a `said` line, which is what
   * `namedBy` reads. Called only for an owner arm that is `theirs`.
   */
  theirs: (text: string) => void
  /** `Talking.heldBack`: what a yes that fits two things is answered with, or null. */
  heldBack?: (text: string, device: string, sent: Sent) => Promise<string | null>
  /**
   * Words in a thread, taken as the Threads place takes the person's
   * (`thread-reads.ts`'s `say`): null once handed on, or why not. Absent, a
   * thread's words are `not_offered`.
   */
  threadSay?: (
    thread: string,
    text: string,
    key: string,
    device: string,
    files?: readonly ThreadSaidFile[],
    /** Whom a picker chose, by id: checked again as the words are taken. */
    to?: readonly string[],
  ) => Promise<string | null>
  now: () => number
  /** The same of another orchestrator, by its id (`talks.ts`); null where there is none such. */
  to?: (id: string) => Talking | null
}

/** A file handed over for words in a thread: its id, and where it is kept here. */
export interface ThreadSaidFile {
  id: string
  path: string
}

/** What an ask reaches: the conversation of the orchestrator it names, or Tade's. */
function reached(deps: AskingDeps, to: string | undefined): AskingDeps {
  if (to === undefined) return deps
  const talk = deps.to?.(to) ?? null
  if (talk === null) throw new NotThere('that orchestrator is not here any more')
  return {
    ...deps,
    seen: () => ({ busy: talk.busy() }),
    ask: (said, arm, files, skill, material) => talk.askRemote(said, arm, files, skill, material),
    // Its own, never Tade's: what it may be asked for by name is of the projects it hears of.
    skills: () => talkSkills(talk),
    stop: () => talk.stopTurn(),
    said: (text, device, sent) => talk.remoteSaid(text, device, sent),
    theirs: (text) => talk.theirSaid(text),
    handed: (said, device, keys) => talk.handed?.(said, device, keys),
    heldBack: async (text, device, sent) => (await talk.heldBack?.(text, device, sent)) ?? null,
  }
}

/**
 * The two methods, and nothing else reachable.
 *
 * `unlocked` is read at every turn: the route table was built when the
 * listener came up, so turning the setting **off** has to mean something
 * before it is built again (`web-follow.ts`), which is also when on applies.
 */
export function webAsking(whole: AskingDeps): WebAsking {
  return {
    unlocked: () => whole.talking(),

    async ask(call: AskCall, from: From): Promise<Outcome> {
      const deps = reached(whole, call.to)
      const arm = armOf(deps, from)
      // The window's commands are the window's, never a sentence
      // (`FROM_AWAY`). Answered here, after the arm (a device revoked a second
      // ago is still refused) and before anything is written or handed over,
      // so no turn starts.
      const windows = answeredHere(call.said)
      if (windows !== null) {
        return { did: false, rev: chatRev({ busy: deps.seen().busy }), said: windows }
      }
      // **`was` is not compared.** A turn that started or ended since the
      // screen drew is no reason to refuse: the words wait for a turn in
      // flight to be over and are a turn of their own (`askFrom`), never
      // steered into it, so the revision a message was typed against assumes
      // nothing a message needs.
      // Every file it names has to be here still, before anything is written:
      // a message sent without the picture it is about is a different message.
      const files: string[] = []
      for (const id of call.files ?? []) {
        const path = (await deps.files?.path(id)) ?? null
        if (path === null) throw new NotThere('a file that came with it is not here')
        files.push(path)
      }
      // The skill it calls goes with it, or nothing does: read before anything is written.
      const called = await skillFor(call.said, deps.skills)
      if ('refused' in called) {
        return { did: false, rev: chatRev({ busy: deps.seen().busy }), said: called.refused }
      }
      // A hand already claimed by this window is not a second line or turn.
      // Ask before writing the device's line, so a double press leaves no
      // duplicate in the conversation either. Accepted hands return Tade's
      // material separately, never as words attributed to the person.
      let material: string | null = null
      if (
        arm.how === 'owner' &&
        arm.theirs === true &&
        call.inbox !== undefined &&
        call.inbox.length > 0
      ) {
        const handed = deps.handed?.(call.said, arm.device, call.inbox)
        if (handed === false || handed === null) {
          return {
            did: false,
            rev: chatRev({ busy: deps.seen().busy }),
            said: 'That Inbox item is already with Tade.',
          }
        }
        if (typeof handed === 'object') {
          return { did: false, rev: chatRev({ busy: deps.seen().busy }), said: handed.already }
        }
        if (typeof handed === 'string') material = handed
      }
      // A bare yes while a command waits and the orchestrator has spoken is for
      // neither, whichever page it was typed on: the person is told how to
      // answer each. Only their own words, and only words — one with a file is
      // plainly for the orchestrator.
      if (arm.how === 'owner' && arm.theirs === true && files.length === 0) {
        const both = await deps.heldBack?.(call.said, arm.device, {
          ...(call.key === undefined ? {} : { key: call.key }),
          images: [],
        })
        if (both) return { did: true, rev: chatRev({ busy: deps.seen().busy }), said: both }
      }
      // Written down *before* the words are handed over, so a line nobody can
      // see is not the first thing a person reads about a turn Tade is already
      // on. It is the device's line and never the person's: `deviceSaid` is a
      // different function from `youSaid` for exactly that reason.
      deps.said(call.said, from.how === 'remote' ? from.device : '', {
        ...(call.key === undefined ? {} : { key: call.key }),
        images: files,
      })
      // **The person's own device is them**, so what they typed is a `said`
      // line, written before the turn so a setting it names is named by the
      // time a tool asks.
      if (arm.how === 'owner' && arm.theirs === true) {
        deps.theirs(call.said)
      }
      await deps.ask(call.said, arm, files, called.skill, material)
      const after = deps.seen()
      return { did: true, rev: chatRev({ busy: after.busy }), said: 'Tade is answering' }
    },

    async thread(call: ThreadSayCall, from: From): Promise<Outcome> {
      const deps = whole
      // Asked of the list now, and never a machine link, as a message's arm is.
      const device = armOf(deps, from).how === 'owner' ? pairedNow(deps, from).id : ''
      if (deps.threadSay === undefined) throw new NotOffered('this machine shows no threads')
      // Every file it names has to be here still, before anything is written, as a message's.
      const files: ThreadSaidFile[] = []
      for (const id of call.files ?? []) {
        const path = (await deps.files?.path(id)) ?? null
        if (path === null) throw new NotThere('a file that came with it is not here')
        files.push({ id, path })
      }
      // Words alone are said as words alone: files, and whom they ask, go only where there are some.
      const words = [call.thread, call.said, call.key, device] as const
      const given = files.length > 0 ? files : undefined
      const refused = call.to
        ? await deps.threadSay(...words, given, call.to)
        : given
          ? await deps.threadSay(...words, given)
          : await deps.threadSay(...words)
      if (refused !== null) return { did: false, rev: 'thread', said: refused }
      return { did: true, rev: 'thread', said: 'said in the thread' }
    },

    async keep(file: HandedFile, from: From): Promise<string> {
      const deps = whole
      // The device is asked of the list as it is for words: one signed out a
      // second ago leaves nothing here.
      pairedNow(deps, from)
      if (deps.files === undefined) throw new NotThere('nothing here keeps a file')
      return deps.files.keep(file.name, file.bytes)
    },

    async stop(call: StopCall, from: From): Promise<Outcome> {
      const deps = reached(whole, call.to)
      // The device is asked of the list for the same reason it is on `ask`: a
      // device that has been revoked stops nothing.
      pairedNow(deps, from)
      const seen = deps.seen()
      const was = chatRev({ busy: seen.busy })
      if (call.was !== was) throw new Moved('the conversation moved on', was)
      // **Nothing in flight is `NotThere` rather than a quiet success.** A
      // button that says it stopped something when there was nothing to stop
      // is a button nobody can trust the next time.
      if (!seen.busy) throw new NotThere('nothing is in flight to stop')
      const stopped = await deps.stop()
      if (!stopped) {
        throw new NotOffered('this harness cannot stop a turn once it has started')
      }
      const after = deps.seen()
      return { did: true, rev: chatRev({ busy: after.busy }), said: 'stopped it' }
    },
  }
}

/**
 * The arm this turn runs under, built from the device record **now**.
 *
 * Not from the session the request arrived on, and that is the whole point: a
 * person who disconnected a phone thirty seconds ago meant it. A device that
 * is no longer in the list is `OutOfScope`, which is the honest answer and not
 * a `404`.
 *
 * A **local** `from` cannot reach here: the local path is `say`, which never
 * goes through a `WebAsking` at all. It is refused rather than quietly turned
 * into `LOCAL`, because the one thing that must never happen is a remote
 * request running as the keyboard without a device behind it.
 */
function armOf(deps: AskingDeps, from: From): Arm {
  const device = pairedNow(deps, from)
  // A machine link from before they were gone answers nothing: its session is
  // no session (`@tade/web`'s `sessionOf`), and this says so again rather than
  // giving it a reach.
  if (device.owner) throw new OutOfScope('machine links are gone: this device answers nothing')
  // **Every paired phone is the person's own**, from any door the guard let it
  // through — a public name only with a passkey proved: its reach is the
  // keyboard's and its words are theirs (`Arm`'s owner variant).
  return { how: 'owner', device: device.id, theirs: true }
}

/** The device a message came from, as the list has it now, or `OutOfScope`. */
function pairedNow(deps: AskingDeps, from: From): Device {
  if (from.how !== 'remote') {
    throw new OutOfScope('a message from away is never the person at the machine')
  }
  const device = deps.devices().find((one) => one.id === from.device && one.revoked === null)
  if (device === undefined) throw new OutOfScope('that device is not paired')
  return device
}
