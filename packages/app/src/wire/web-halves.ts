import type { Config, Queued, TadeEvent } from '@tade/core'
import type {
  Device,
  ProjectIn,
  ServerOptions,
  Surface,
  TaskFacts,
  WebMenus,
  WebPushing,
} from '@tade/web'
import { NotOffered, surfaceOf } from '@tade/web'
import type { CardsActing } from '@tade/web/verbs-cards'
import type { ThreadActing } from '@tade/web/verbs-threads'
import type { Workbench } from '@tade/workbench'
import type { AgentMenuDoors } from './agent-doors.ts'
import { type ActingDeps, webActing } from './web-acting.ts'
import { agentActing } from './web-agent.ts'
import { annotateActing } from './web-annotate.ts'
import type { ThreadSaidFile } from './web-asking.ts'
import { type Talking, type TalkWith, talkSkills, webAsking } from './web-asking.ts'
import { steeringFor } from './web-beat.ts'
import { type DecideDeps, decideActing } from './web-decide.ts'
import { keptFiles } from './web-files.ts'
import { type FinishDeps, finishActing } from './web-finish.ts'
import { type Lifecycle, lifecycleActing, projectSeen } from './web-lifecycle.ts'
import type { PlainActing } from './web-plain-acts.ts'
import { type PressDoors, pressActing } from './web-presses.ts'
import { queueActing } from './web-queue.ts'
import { reviewActing } from './web-review.ts'
import { saveActing } from './web-save.ts'
import { withStartSizes } from './web-start-size.ts'

// The halves of the away view the window hands over, and the one rule they
// share.
//
// **Each is handed over only where its own setting says so, and absence is the
// enforcement.** With a setting off there is no interface and no route: a
// crafted call meets the same `404` as a path nobody built, rather than a `403`
// naming a setting — because an off capability is not a thing to probe. And
// each one's `unlocked()` is read again at every act and every turn, so turning a setting **off** takes authority away at the very next one,
// even while the listener is being built again with the new table
// (`web-follow.ts`) — which is also how turning one **on** gets its routes.
//
// **Its own file so the rule above is written once**, and so `web.ts`'s `open`
// reads as the listener coming up rather than as three nested conditionals.
// What each half does is `web-acting.ts`, `web-asking.ts` and `web-push.ts`;
// what is here is which of them exist.

/** What the three halves need of the window. Accessors, every one of them. */
export interface Halving {
  tade: Workbench
  home: string
  /** The window's own config, read **at** the act: a grant turned off a second ago counts. */
  config: () => Config
  /** The facts a task's row carried, out of the row itself (`factsOf`). */
  seen: (task: string) => TaskFacts | null
  /** Why comments may not open this task's stopped agent: another act's (`sendRefused`), or null. */
  refused: (task: string) => string | null
  /** The project rows the projection was built from: what a project verb's `was` is checked against. */
  projects: () => readonly ProjectIn[]
  /** The agents and projects subjects, for the lifecycle verbs. */
  lifecycle: Lifecycle
  queue: () => { items: readonly Queued[]; events: readonly TadeEvent[] }
  /** A start written with the work left out of the window's queue passes (`startAlone`). */
  startAlone: <T>(task: string, write: () => Promise<T>) => Promise<T>
  /** What finishing work needs: a tree's checks, the reviews, and the doors to both. */
  finish: FinishDeps
  /** The plain screens' presses: a setting, a note, a new agent and the like. */
  plain: PlainActing
  /** What the presses a device was missing go through (`web-presses.ts`). */
  presses: PressDoors
  /** The thread verbs (`thread-reads.ts`), where this window holds threads; absent, `not_offered`. */
  threads?: ThreadActing
  /** Settings' card presses (`card-reads.ts`), where the window holds its accounts and projects; absent, `not_offered`. */
  cards?: CardsActing
  /** An approval's Always allow from a device (`Decisions.alwaysAs`); absent, `not_offered`. */
  always?: ActingDeps['always']
  /** Whether a gate holds a task's finish now (`Live.holdsFinish`). */
  holdsFinish?: ActingDeps['holdsFinish']
  /** The documents as this window lists them, which a press on one is checked against. */
  documents?: DecideDeps['documents']
  /** Words a device said in a thread (`thread-reads.ts`): null once handed on, or why not. */
  threadSay?: (
    thread: string,
    text: string,
    key: string,
    device: string,
    files?: readonly ThreadSaidFile[],
    /** Whom a picker chose, by id: checked again as the words are taken. */
    to?: readonly string[],
  ) => Promise<string | null>
  talking: () => boolean
  /** The devices as they are **now**, so a grant narrowed a second ago counts. */
  devices: () => readonly Device[]
  conversation: () => { busy: boolean; whose: string }
  talk: Talking
  /** Another orchestrator's, by its id (`AwayDeps.talkWith`). */
  talkWith?: ((id: string) => TalkWith | null) | undefined
  /**
   * What a device may ask about being told, and the public key to subscribe
   * with.
   *
   * Handed in already built rather than made here, because the push half is a
   * thing the window *holds* — the subscriptions, the key, the last beat's
   * facts — and the other three are stateless adapters over the workbench.
   * `WebPush` in `web-push.ts` is it; what is here is which halves exist.
   */
  notifications: () => { half: WebPushing; key: () => string }
  now: () => number
}

/** Which halves this surface hands over, and nothing about what they do. */
export function halvesFor(surface: Surface, deps: Halving): Partial<ServerOptions> {
  return {
    // **Never following its files while it runs.** Watching the checkout 27
    // agents edit read the shell again — and packed every asset again — at
    // every quiet moment, and told every page to reload, which pinned the
    // window at 80–400% CPU (22 Dec). The pages are read at `listen`, so a
    // reload of Tade is what brings a new Away, and nothing else does.
    liveReload: false,
    // **Handed over only where the setting says so**, so with acting off
    // there is no `WebActing` and no acting route — a crafted call meets the
    // same `404` as a path nobody built. `unlocked()` is read again at every
    // act, which is what makes turning the setting off take effect now
    // rather than at the next restart.
    ...(surface.acting ? { acting: actingFor(deps) } : {}),
    // **Whatever acting says**: the menu's items that are the page's own —
    // open its screen, copy its branch — ask nothing of the machine, and the
    // rest are left out for a device that may not ask them (`menuFor`).
    ...startMenus(deps),
    // **Handed over only where the setting says so**, like acting and for
    // the same reason: with talking off there is no `WebAsking` and no
    // asking route, so a crafted call is the `404` of a path nobody built.
    // `unlocked()` is read again at every turn.
    ...(surface.talking
      ? {
          asking: webAsking({
            talking: () => deps.talking(),
            // The list as it is **now**, so a grant narrowed or a phone
            // disconnected a second ago means something before the next
            // restart.
            devices: () => deps.devices(),
            seen: () => deps.conversation(),
            ask: (said, arm, files, skill, material) =>
              deps.talk.askRemote(said, arm, files, skill, material),
            skills: () => talkSkills(deps.talk),
            stop: () => deps.talk.stopTurn(),
            said: (text, device, sent) => deps.talk.remoteSaid(text, device, sent),
            files: keptFiles(deps.home),
            theirs: (text) => deps.talk.theirSaid(text),
            handed: (said, device, keys) => deps.talk.handed?.(said, device, keys),
            heldBack: async (text, device, sent) =>
              (await deps.talk.heldBack?.(text, device, sent)) ?? null,
            ...(deps.threadSay === undefined ? {} : { threadSay: deps.threadSay }),
            now: () => deps.now(),
            to: (id) => deps.talkWith?.(id)?.talk ?? null,
          }),
        }
      : {}),
    // **Handed over only where the setting says so**, like the other two.
    // The asymmetry is smaller here and is said that way in the setting's own
    // words: the route table waits for a restart as usual, but what *sends* a
    // notification reads the setting on every beat — so turning it off stops
    // delivery within a beat whether or not the route is still there.
    //
    // `vapid` goes with it and never without it: a page told a public key by a
    // listener with no notifying half would draw a control with no route
    // behind it.
    ...(surface.pushing
      ? (() => {
          const notifications = deps.notifications()
          return { pushing: notifications.half, vapid: notifications.key }
        })()
      : {}),
  }
}

/**
 * The acting half: the verbs about a task's work, about its lifecycle, and about
 * the queue it is in, as one `WebActing` over the same doors.
 *
 * Several functions rather than one because the lifecycle's re-checks lean on the
 * first check every verb makes (`onTask`), and putting both in one file would
 * make it the size of a conversation. What the server is handed is one object
 * with a method per verb, which is the guarantee: nothing else is on it.
 */
function actingFor(deps: Halving): ServerOptions['acting'] {
  const doors: ActingDeps = {
    tade: deps.tade,
    acting: () => surfaceOf(deps.config().surfaces.web).acting,
    // **The facts the row carried, out of the row itself.** What a
    // verb's `was` is compared against is built by `factsOf` from
    // the same projected task the device tapped, so a mismatch is
    // the world having moved and never two spellings of a
    // revision.
    seen: (task) => deps.seen(task),
    steering: (task) => steeringFor(deps.tade, task),
    skills: (task) => deps.tade.agentSkills(task),
    queue: deps.queue,
    startAlone: deps.startAlone,
    // The window's own config, read at the act: a grant somebody
    // turned off a second ago has to mean something before the next
    // restart.
    config: () => deps.config(),
    now: () => deps.now(),
    // **The same rows the device tapped**, so a project verb's `was` is
    // compared against the value its row carried and never a fresh reading.
    lifecycle: {
      agents: () => deps.lifecycle.agents(),
      projects: () => deps.lifecycle.projects(),
      seenProject: (name) => projectSeen(deps.projects(), name),
    },
    ...(deps.always ? { always: deps.always } : {}),
    ...(deps.holdsFinish ? { holdsFinish: deps.holdsFinish } : {}),
  }
  return {
    ...webActing(doors),
    ...lifecycleActing(doors),
    ...agentActing({ ...doors, menus: () => menusOf(deps.lifecycle) }),
    ...queueActing({ ...doors, work: deps.tade }),
    ...decideActing({ ...doors, work: deps.tade, documents: deps.documents }),
    ...finishActing(deps.finish),
    // A file edited on a page, written over the same trees the page read it from.
    ...saveActing(deps.finish),
    // Comments on a change's lines, said with the hunks read out of those trees again.
    ...reviewActing({ ...doors, held: deps.finish.held, refused: deps.refused }),
    // Comments on a document's passages, to the task the journal says wrote it.
    ...annotateActing({
      ...doors,
      work: deps.tade,
      documents: deps.documents,
      refused: deps.refused,
    }),
    ...deps.plain,
    ...pressActing({ ...doors, presses: deps.presses }),
    // The Threads place's own buttons, pressed on a device (`thread-reads.ts`).
    ...(deps.threads ?? {}),
    // Settings' Accounts, Projects and Groups, pressed on a device (`card-reads.ts`).
    ...(deps.cards ?? {}),
  }
}

/** The window's doors for an agent's menu, or a refusal where it was wired without them. */
function menusOf(lifecycle: Lifecycle): AgentMenuDoors {
  const menus = lifecycle.menus?.()
  if (menus === undefined)
    throw new NotOffered('this window does not offer an agent’s menu from away')
  return menus
}

/**
 * One agent's menu for a device (`agent-menu.ts`), where the window has the
 * doors for it — the window's own list, built when it is asked.
 */
function startMenus(deps: Halving): { menus?: WebMenus } {
  const menus = menusFor(deps.lifecycle)
  return menus === undefined ? {} : { menus: withStartSizes(menus, deps) }
}

export function menusFor(lifecycle: Lifecycle): WebMenus | undefined {
  if (lifecycle.menus === undefined) return undefined
  return { menu: (task) => menusOf(lifecycle).menu(task) }
}
