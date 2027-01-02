import { AsyncLocalStorage } from 'node:async_hooks'
import { join } from 'node:path'
import {
  type Arming,
  type AsTyped,
  agentBack,
  agentOfThread,
  askedInInbox,
  channelConfigId,
  channelsNamed,
  type Document,
  keptFromCleanup,
  type LaneId,
  loadConfig,
  mayHearPlace,
  modelLabel,
  NEW_AGENT,
  orchestratorAbout,
  orchestratorName,
  orchestratorsOf,
  ownerGone,
  ownerGoneSays,
  perCompany,
  printable,
  TADE,
  type TadeEvent,
  type TalkIn,
  taskDir,
  threadAgentOf,
  titlesOf,
  whoAnswers,
  writtenFor,
} from '@tade/core'
import { keptTrouble } from '@tade/core/kept-code'
import { askedInThread } from '@tade/core/talk-words'
import { machineWatch } from '@tade/extension-resources'
import { type ExtensionWorkbench, gatedOf } from '@tade/extensions-core'
import type { SkillSaid } from '@tade/harnesses-core'
import type { WebSharing } from '@tade/web'
import {
  bringBackOldChat,
  freshThreadAgent,
  oldChats,
  stopThreadAgent as stopThreadAgentOp,
  threadAgentIn,
  threadAgentsKnown,
  threadKnowsOf,
} from '@tade/workbench'
import { actingAs } from '@tade/workbench/acting-as'
import { readThreadWords, ThreadWords } from '@tade/workbench/thread-words'
import { placeCollections } from './away-there.ts'
import {
  type FaceCapabilities,
  type FaceOwn,
  NOBODY_LOOKING,
  ownFrom,
  ownOf,
  seenBy,
  sharedFrom,
} from './faces.ts'
import { colourWith } from './highlight.ts'
import { handOffFiles } from './images.ts'
import { agentEnded, eventNews, stillUp } from './inbox.ts'
import type { LayoutPrefs } from './layout.ts'
import { pickAtOf, shareAtOf } from './link-at.ts'
import { Live } from './live.ts'
import { keptThere, withoutHidden } from './machines.ts'
import {
  type AppState,
  boxDraft,
  boxSettled,
  channelTypedInto,
  initialState,
  notice,
  onEvent,
  type TaskSnapshot,
  threadTypedInto,
  typedInto,
  withAttached,
  withoutFirst,
  withProjects,
  withTasks,
  withTerminals,
  withTranscript,
  wordsBack,
} from './model.ts'
import { aboutEvent } from './notices.ts'
import { talkingWith, talkOf } from './talks.ts'
import { type Entry, REPEAT_MS, tadeDid, timesSaid } from './transcript.ts'
import { THREADS_ACTIONS } from './view/threads.ts'
import { ModelLists } from './wire/account-models.ts'
import { AccountsHere } from './wire/accounts-here.ts'
import { agentMenuDoors } from './wire/agent-doors.ts'
import { Agents, type AgentsDeps } from './wire/agents.ts'
import { askableIn } from './wire/askable.ts'
import { Batches } from './wire/batches.ts'
import { CloseWhenDone } from './wire/close-when-done.ts'
import { sendRefused } from './wire/comments.ts'
import {
  type AppOptions,
  clockOf,
  configPathOf,
  notify,
  saidDetail,
  type Thinker,
  tilde,
  type Wiring,
  type WorkerImageFile,
  why,
  wiringFor,
} from './wire/context.ts'
import { Decisions } from './wire/decisions.ts'
import { DiskWatch } from './wire/disk.ts'
import { Faults } from './wire/faults.ts'
import { heldFindings } from './wire/findings.ts'
import { FollowCommit } from './wire/follow-commit.ts'
import { type Tellable, tellNow, tellOrKeep } from './wire/handed.ts'
import { requireHighlighter } from './wire/highlighter.ts'
import { type HereFigures, hereFiguresFor } from './wire/host-figures.ts'
import { Intake } from './wire/intake.ts'
import { Inventories, type InventoryTools } from './wire/inventory.ts'
import { BackgroundJobs, type BackgroundTools } from './wire/jobs.ts'
import { LimitedWire } from './wire/limited.ts'
import { Links } from './wire/links.ts'
import type { Orchestrator, OrchestratorDeps } from './wire/orchestrator.ts'
import { Orchestrators } from './wire/orchestrators.ts'
import { OverrunWire } from './wire/overrun.ts'
import { OwnCode } from './wire/own-code.ts'
import { nodeGoneSays, OwnNode } from './wire/own-node.ts'
import { OwnVersion } from './wire/own-version.ts'
import { hereName, placeSourceFor } from './wire/places.ts'
import { ProjectLinks } from './wire/project-links.ts'
import { type ProjectSync, projectSyncFor } from './wire/project-sync.ts'
import { Projects, type ProjectsDeps, type ProjectTools } from './wire/projects.ts'
import { ProjectsHere } from './wire/projects-here.ts'
import { Queue, type QueueTools } from './wire/queue.ts'
import { type SaidReading, saidThrough } from './wire/said.ts'
import { Schedules, type WatchTools } from './wire/schedules.ts'
import { withServerRemoval } from './wire/server-removal.ts'
import { type ServerTools, serverTools } from './wire/server-tools.ts'
import { type Servers, serversFor } from './wire/servers.ts'
import {
  type ConfigReload,
  Settings,
  type SettingsDeps,
  type SettingTools,
} from './wire/settings.ts'
import { Stalls } from './wire/stalls.ts'
import { SteersUnread } from './wire/steers-unread.ts'
import { Stucks } from './wire/stuck.ts'
import { AccountSwaps } from './wire/swaps.ts'
import { talkWire, wireAbout } from './wire/talk-wire.ts'
import { TaskRequests } from './wire/task-requests.ts'
import { ThreadArchive } from './wire/thread-archive.ts'
import { calledStateOf, doingNow, threadDoingOf, threadFigures } from './wire/thread-figures.ts'
import { threadFileWordsIn } from './wire/thread-file-words.ts'
import { ThreadModelChange } from './wire/thread-model-change.ts'
import { fileNamed, repliedNowOf, ThreadMore } from './wire/thread-more.ts'
import { ThreadReads } from './wire/thread-reads.ts'
import { commandSaid } from './wire/thread-say.ts'
import { type ThreadSkillsDeps, threadSkillFor, threadSkills } from './wire/thread-skills.ts'
import {
  type ThreadsWhose,
  ThreadTalk,
  type ThreadTools,
  threadTyping,
} from './wire/thread-talk.ts'
import {
  answeringNow,
  type LiveSources,
  liveInOf,
  liveInsOf,
  livesOf,
  marksOf,
  reactionFactsOf,
} from './wire/thread-updates.ts'
import { oldChatOfThread, Threads } from './wire/threads.ts'
import { TurnsEnded } from './wire/turns-ended.ts'
import { Undecided } from './wire/undecided.ts'
import {
  laneForUpdates,
  reloadCost,
  type ServerUpdating,
  Updates,
  type UpdateTools,
} from './wire/updates.ts'
import { AgentWaitsWire } from './wire/waits.ts'
import { Away, type AwayDeps } from './wire/web.ts'
import { talkingThrough, talkSkills } from './wire/web-asking.ts'
import { steeringFor } from './wire/web-beat.ts'
import { keptFiles, keptForThread } from './wire/web-files.ts'
import { knownHere } from './wire/web-lanes.ts'
import { revokeShare, shareStoreFor, sharesShown, sharingFor } from './wire/web-shares.ts'
import { reloadStopsOf } from './wire/window.ts'

// The part of the window that runs with no screen: the beat, and on it the
// queue, schedules and watches, and the full checks once a batch where a
// project batches them — and intake, only where this is a Tade Server's held
// Tade (`alone`, from `server-tade.ts`); the orchestrator, told what
// happened and deciding; the away view and the notifications it sends; and
// the subjects those act through — the one door a setting is written by,
// opening and closing a project, stopping and opening an agent again.
//
// `tade app` is this with a face over it (`App`), and `tade serve` is the same
// window opened unseen (`App.start`'s `unseen`), for a machine nobody sits at:
// the Desk reads and presses what only a window has (`plainWired`), so the face is
// there and declares nobody is looking. It is the same program holding the same
// lock, so every rule that says "while a window is open" is still literally
// true: a window may simply have no screen. Nothing here draws, reads a key or
// takes a terminal — `test/heart.test.ts` holds what it may reach to that — and
// everything that would have been drawn is still put in the state, which is
// where a face finds it and where `said` hears it when there is none.
//
// What a face adds is `Face`: a frame to ask for, the links' answers about
// other machines, its own halves of a beat, and the screen's half of each
// subject made here — a page to refresh, a sound to stop, a clipboard. None of
// it is needed for the work to go on, so a face that is not there answers
// every member with nothing (`screenless`), and the work goes on the same.
//
// That one is the machine's own face, which the heart is made with. Any number
// of others may come and go while it beats (`attach`): each with its own size,
// its own capabilities and its own place in the window — the project it stands
// in, the agent in front of it, its scrolling and its open panel — and every
// one drawing the same facts (`faces.ts` says which fields are which). While
// one of them is drawn or answered (`AttachedFace.as`), every subject reads the
// state as that face sees it and writes it back through that face, so a
// subject never has to know there is more than one.

/** The Settings page's half: what the accounts, models, sounds and clipboard of a screen answer. */
export type SettingsFace = Omit<SettingsDeps, 'tellThinking' | 'moveThinker' | 'away' | 'ask'>
/** An agent's menu and the line you type on: what a press in front of somebody reaches. */
export type AgentsFace = Omit<
  AgentsDeps,
  'useConfig' | 'changeQueue' | 'closesWhenDone' | 'copyLink'
>
/** Where the window was, written down as a project opens or closes. */
export type ProjectsFace = Pick<ProjectsDeps, 'rememberWindow'>
/** The conversation's screen: where it is scrolled, what is said aloud, the line it was typed on. */
export type OrchestratorFace = Omit<OrchestratorDeps, 'useConfig' | 'nobodyHere'>
/** The pairing link's `Copy`, which is a clipboard; a restart's two halves; the plain screens. */
export type AwayFace = Pick<
  AwayDeps,
  'copy' | 'reloadStops' | 'reloadOwed' | 'plain' | 'foot' | 'lists'
>

/**
 * What the linked servers borrow of a face: its browser, for a server's
 * passkey page. Absent with no screen, where they go on without it.
 */
export type ServersFace = NonNullable<Parameters<typeof serversFor>[1]>

/** What a face adds to the heart. */
export interface Face {
  /** What this face can do on its machine, declared by whoever made it (`faces.ts`). */
  readonly capabilities: FaceCapabilities
  /** Ask for a frame. */
  draw(): void
  /** Something was typed into a lane (`Outbox`). */
  typed(): void
  /** How the window is divided right now. */
  layout(): LayoutPrefs
  /** A reader found a look due: look soon. */
  due(): void
  /** A beat's tasks, taken into the state, before the queue and the schedules have them. */
  sawTasks(tasks: readonly TaskSnapshot[]): void
  /** The same beat after them, with whether it found anything the last did not. */
  beat(tasks: readonly TaskSnapshot[], moved: boolean): void
  /** A journal line, once the state has taken it in and the orchestrator has been told it. */
  heard(event: TadeEvent): void
  /**
   * A terminal turned an MCP server or an extension on or off, or changed one,
   * and the heart has taken the config again (`takeConfig`): what the face
   * shows of the extensions, asked again.
   */
  serversMoved(): void
  /** What the linked servers borrow of the face; absent with no screen. */
  servers?: ServersFace
  settings: SettingsFace
  agents: AgentsFace
  projects: ProjectsFace
  orchestrator: OrchestratorFace
  away: AwayFace
}

/** A face that comes to a heart already beating: what it is, and how it is asked for a frame. */
export interface FaceSpec {
  /** What it can do on its machine (`faces.ts`), declared and never sniffed. */
  readonly capabilities: FaceCapabilities
  /** Ask it for a frame: the heart has something new for every face. */
  draw(): void
  /** Where it starts looking; where the machine's own face is, holding nothing, unless given (`ownFrom`). */
  readonly own?: FaceOwn
  /**
   * How big it draws, where that is not this machine's terminal: a phone's
   * columns and rows. What a subject lays out to a size while this face is
   * served — a file's body, a diff's, the Extensions panel — is laid out to
   * this (`Heart.room`), so a phone's panel folds at the phone's width.
   */
  room?(): { columns: number; rows: number }
}

/** A face attached to a heart (`Heart.attach`): its own view of the one state, until it goes. */
export interface AttachedFace {
  /** What it can do on its machine. */
  readonly capabilities: FaceCapabilities
  /** The state as this face sees it: the heart's facts, and where it is looking. */
  readonly state: AppState
  /** Write as this face: its own fields stay with it, the rest is every face's. */
  put(next: AppState): void
  /**
   * Run `fn` as this face: every subject's `wire.state` is this face's view,
   * its `put` writes through this face, and `wire.face` is its capabilities.
   * Synchronous only, and that is the point — a frame is made in one go, and
   * anything that waits would come back to somebody else's view.
   */
  as<T>(fn: () => T): T
  /** Gone: never drawn or asked again. The machine's own face is not one of these, and never goes. */
  detach(): void
}

/** A face attached to a heart, as the heart holds it. */
interface Guest {
  readonly capabilities: FaceCapabilities
  readonly draw: () => void
  readonly room: (() => { columns: number; rows: number }) | null
  own: FaceOwn
  /** The last view made for it, kept while neither half has moved (`Heart.seen`). */
  seen: { heart: AppState; own: FaceOwn; state: AppState } | null
}

/**
 * The face the work running now was started for (`Heart.as`): carried across
 * every await of what an attached face's act started, so a door that writes
 * after one writes as that face. Empty for everything the machine's own window
 * and the beat start, which is the machine's own face.
 */
const carried = new AsyncLocalStorage<Guest>()

/**
 * A line said in the conversation: what a face draws, and what is written
 * where there is none — Tade's own lines and its trouble, and the
 * conversation with the orchestrator, settled (`saidSince`).
 */
export type Said = Extract<Entry, { kind: 'tade' | 'problem' | 'said' | 'you' | 'tool' }>

/** What a face that is not there reads of the heart: its look, its state and its clock. */
export interface Beating {
  look(): void
  readonly state: AppState
  readonly wire: Pick<Wiring, 'now' | 'opts'>
}

/** How the words that went to an orchestrator that is not running begin, in the log. */
export const NOBODY_TO_TELL = 'for the orchestrator, which is not running:'

/**
 * What an orchestrator that came up is told, where what came for it while it
 * was starting is waiting and nothing draws: under the news it carries.
 */
export const WHILE_STARTING =
  'What is above came for you while you were starting. Nobody types here to bring it with their next words, so it is told now: act on it as you would have when it came.'

/**
 * Where there is no screen, what is told an orchestrator that is not running
 * — still starting, or never started — is said in the log as well.
 *
 * It is still kept as news where it was (`Orchestrator.note`), so one that
 * comes up hears it (`WHILE_STARTING`). Most of it the conversation has just
 * said in the same words, and that is not said twice, so what is left is what
 * was only ever for it: what a schedule asks, the work a watch parked for it to
 * decide — and that is what is `owed` it. Looked at once what made it has
 * finished, the same turn, because a schedule tells before it says.
 */
function nobodyToTell(
  heart: () => Beating,
  said: (line: Said) => void,
  owed: () => void,
): (text: string) => void {
  return (text) =>
    queueMicrotask(() => {
      const { state, wire } = heart()
      const at = wire.now()
      const was = state.transcript.heard[text]
      if (was !== undefined && at - was < REPEAT_MS) return
      owed()
      said({ kind: 'tade', text: `${NOBODY_TO_TELL} ${text}`, at })
    })
}

/**
 * The orchestrator as the heart tells it, written in the log too, where there
 * is one, while it is not running. Told then, it is kept as news rather than
 * let go, so that one coming up is told it.
 */
function toldOrSaid(orchestrator: Tellable, said: ((text: string) => void) | null): Tellable {
  return {
    get started() {
      return orchestrator.started
    },
    tell: async (text, facts) => {
      if (orchestrator.started) return orchestrator.tell(text, facts)
      const now = typeof text === 'string' ? text : text()
      if (now === null) return
      orchestrator.note(now, facts)
      said?.(now)
    },
    note: (text, facts) => {
      orchestrator.note(text, facts)
      if (!orchestrator.started) said?.(text)
    },
  }
}

/**
 * The answers of a face that is not there: nothing drawn, no other machine,
 * and the screen's half of every subject nothing — no page to refresh, no
 * sound to stop, no clipboard, no line to put words back on. What a press
 * would have reached is never reached, because nothing presses.
 */
export function screenless(heart: () => Beating): Face {
  const nothing = async () => {}
  return {
    capabilities: NOBODY_LOOKING,
    draw: () => {},
    typed: () => {},
    layout: () => ({}),
    // With no screen there is no look on a clock of its own: the heart looks
    // on its beat, and as soon as a reader asks.
    due: () => heart().look(),
    sawTasks: () => {},
    beat: () => heart().look(),
    heard: () => {},
    serversMoved: () => {},
    settings: {
      loadAccounts: () => {},
      refreshModels: nothing,
      lookAtWhatIsInstalled: () => {},
      setupChanged: () => {},
      openSetup: () => false,
      accountAction: nothing,
      updateAction: nothing,
      openFile: nothing,
      copy: async () => false,
      holdSleep: () => {},
    },
    agents: {
      prefill: () => {},
      openChanges: async () => false,
      openPlace: nothing,
      openLink: nothing,
      copyToClipboard: async () => false,
      routes: () => ({ offersFor: () => null, openModels: nothing, openAccount: nothing }),
      there: () => null,
    },
    projects: { rememberWindow: () => {} },
    orchestrator: {
      // Nothing scrolls back where nothing is drawn.
      anchored: (next) => next,
      said: { ready: () => false, awaiting: () => null, handle: async () => '' },
      // The person's own words that came another way — their own device, or
      // a line typed on another machine's tab — are a `said` line here as at
      // a keyboard, because that is what `namedBy` reads. With no screen there
      // is no history to keep beside it.
      remember: (said, at, whose) => {
        void heart()
          .wire.opts.client.log.append({
            type: 'said',
            task: null,
            detail: saidDetail(said, at, whose),
          })
          .catch((err: unknown) => {
            process.stderr.write(`the person's words could not be written down: ${String(err)}\n`)
          })
      },
      credentialProblem: () => null,
    },
    away: { copy: async () => false },
  }
}

/**
 * A line said, as a log writes it where there is no screen: its time, the
 * conversation's `✗` where it is trouble, who said it where it was not Tade,
 * and the text made printable — it may carry a ticket's title, a provider's
 * error or a device's words.
 */
export function saidLine(line: Said): string {
  const words = (() => {
    switch (line.kind) {
      case 'problem':
        return `✗ ${timesSaid(line)}`
      case 'said':
        return line.by === 'orchestrator' ? `orchestrator: ${line.text}` : line.text
      case 'you':
        return `${line.thread ? askedInThread(line.thread, line.from) : line.from}: ${line.text}`
      case 'tool': {
        const what = [line.tool, line.detail].filter(Boolean).join(' ')
        return `orchestrator ran ${what}: ${line.state === 'ok' ? 'done' : `failed${line.result ? ` — ${line.result}` : ''}`}`
      }
      default:
        return timesSaid(line)
    }
  })()
  return `${clockOf(line.at)} ${printable(words)}`
}

/** Whether a line is settled enough to be said: a reply that is still arriving, or a tool still running, is not yet. */
function settled(entry: Entry): entry is Said {
  switch (entry.kind) {
    case 'tade':
    case 'problem':
    case 'you':
      return true
    case 'said':
      return !entry.streaming
    case 'tool':
      return entry.state !== 'running'
    default:
      return false
  }
}

/** The lines in `now` that `was` did not have, oldest first: what was said since. */
export function saidSince(was: readonly Entry[], now: readonly Entry[]): Said[] {
  if (was === now) return []
  const before = new Set(was)
  // What was read back out of the record goes above what was there, and was
  // said long ago: only what came after the last line there is new.
  const last = was.at(-1)
  const from = last === undefined ? -1 : now.indexOf(last)
  // A tool call that answered in place, above a line that came after it — calls
  // run side by side settle in any order — was said too: otherwise it waits,
  // unsaid, for whatever line comes next, and a turn may have none.
  const running = new Set(
    was.flatMap((entry) => (entry.kind === 'tool' && entry.state === 'running' ? [entry.id] : [])),
  )
  // And a reply that came whole above a line said while it was being written.
  const writing = new Set(
    was.flatMap((entry) => (entry.kind === 'said' && entry.streaming ? [entry.at] : [])),
  )
  const answered = now
    .slice(0, from + 1)
    .filter(
      (entry): entry is Said =>
        ((entry.kind === 'tool' && running.has(entry.id)) ||
          (entry.kind === 'said' && entry.read !== true && writing.has(entry.at))) &&
        !before.has(entry) &&
        settled(entry),
    )
  return [
    ...answered,
    ...now.slice(from + 1).filter((entry): entry is Said => !before.has(entry) && settled(entry)),
  ]
}

export class Heart {
  /**
   * What the window resolves for threads' second shape on `tade/1`
   * (`thread-more.ts`): the config as it is now, what was told of each
   * thread, a model change applied between turns (`thread-model-change.ts`),
   * a channel's default written as settings, and a start told its words.
   */
  private threadMore(): ThreadMore {
    this.threadMoreNow ??= this.makeThreadMore()
    return this.threadMoreNow
  }

  /** The second shape's resolver, once made: what the reply notice reads a reply's words with. */
  private threadMoreNow: ThreadMore | null = null
  /** What is read of the window for how work made in a thread goes, from memory alone. */
  private liveSources(): LiveSources {
    return {
      client: this.wire.opts.client,
      tasks: this.wire.live?.tasks ?? null,
      queued: this.wire.live?.queued ?? [],
      worked: this.wire.live?.workedByTask() ?? null,
      left: (task) => this.background.doingOf(task),
    }
  }

  /** What a thread's model chip offers here, and a choice told from it (`ThreadModelChange`). */
  threadModelDoors(): {
    choices(): { models: readonly { value: string; label: string }[] }
    change(thread: string, model: string): Promise<string>
  } {
    const more = this.threadMore()
    return {
      choices: () => more.choices(),
      change: async (thread, model) => {
        const models = this.threadModels
        if (models === null) throw new Error('This window cannot change a thread’s model.')
        const done = await models.change(thread, { model, account: '', thinking: '' }, 'you')
        return done.said
      },
    }
  }

  private makeThreadMore(): ThreadMore {
    const client = this.wire.opts.client
    const files = keptFiles(this.wire.opts.home)
    this.threadModels = new ThreadModelChange({
      tell: (detail, by) => this.threads.told('thread_model', detail, by),
      standing: async (thread) => {
        const one = (await threadAgentsKnown(client)).get(thread as `topic:${string}`)
        if (one === undefined) return 'none'
        if (!one.running) return 'stopped'
        return client.turnOf(`${one.agent}/agent`) === 'running' ? 'running' : 'idle'
      },
      // Stopped and brought back on its conversation, which starts it on what its thread now says.
      restart: async (thread) => {
        await stopThreadAgentOp(client, thread)
        await threadAgentIn(client, thread, {})
        await this.wire.live?.refresh()
      },
      subscribe: (fn) => client.log.subscribe(fn, { types: ['turn_done'] }),
      agentOf: (thread) => threadAgentOf(thread),
      warn: (message) => {
        void client.log.append({ type: 'warning', detail: { message } })
      },
    })
    const models = this.threadModels
    return new ThreadMore({
      home: this.wire.opts.home,
      config: () => this.wire.opts.config,
      thinksAt: (harness) => client.capabilitiesOf(harness)?.thinkingLevels ?? [],
      // Every model the account says it has, not only the sizes and routes (`modelChoices`).
      accountModels: (account) => {
        const list = client.modelsOf(account)
        return list === null || list.readAt === null ? [] : list.models
      },
      told: (thread) => this.threads.placesTold()?.threads.get(thread),
      pending: (thread) => models.pending(thread),
      ownerOf: (channel) => {
        const { config } = this.wire.opts
        return perCompany(config) ? orchestratorAbout(config, channel, client.owners) : undefined
      },
      whose: (thread) => this.threads.whose(thread),
      channelMuted: (channel) =>
        this.threads.shown()?.area.channels.find((one) => one.key === channel)?.muted ?? false,
      changeModel: (thread, told, by) => models.change(thread, told, by),
      // Three settings, through the one path every setting is written by.
      channelModelSet: async (channel, told, by) => {
        const id = channelConfigId(channel)
        if (id === null) throw new Error(`${channel} is not a channel`)
        const said: string[] = []
        for (const key of ['model', 'account', 'thinking'] as const) {
          const path = `channels.${id}.${key}`
          const now = this.wire.opts.config.channels[id]?.[key] ?? ''
          if (now === told[key]) continue
          said.push(await this.settings.write(path, told[key], by))
        }
        return said.length === 0 ? 'it was so already' : said.join('; ')
      },
      fileOf: async (id) => {
        const path = await files.path(id)
        return path === null ? null : { ...fileNamed(path), path }
      },
      // A topic agent's state word, from the lanes and the calls in memory (`threadDoingOf`).
      doingOf: (thread) => threadDoingOf(client, thread.key, thread.waiting),
      // Who a thread called and how each stands: its lanes, and the window's last look at tasks.
      calledState: (task) => calledStateOf(client, this.wire.live?.tasks ?? null, task),
      // A card's live words: its title and doing as its row has them, its model as last heard.
      jobOf: (task) => {
        const looked = this.wire.live?.tasks.find((one) => one.task === task)
        const model = this.wire.live?.vitals(task)?.model ?? null
        return {
          title: looked?.title ?? null,
          doing: doingNow(client, `${task}/agent`),
          model: model === null ? null : modelLabel(model),
        }
      },
      // Its live message: how it stands, what it does and how long it has worked.
      liveIn: (task) => liveInOf(this.liveSources(), task),
      // What it knows (design §9.2): the journal, the notes it is told, its channel's summaries.
      knows: (thread) => threadKnowsOf(client, thread, client.memory.all()),
      // Start fresh: its conversation set aside whole, a new one told only the thread.
      fresh: async (thread, by) => {
        const done = await freshThreadAgent(client, thread, {
          why: 'the person started it fresh from its thread',
          by,
        })
        await this.wire.live?.refresh()
        return done.said
      },
    })
  }

  private readonly opts: AppOptions
  private readonly face: Face
  private current: AppState = initialState()
  private looked: Live | null = null
  /** What hears every line Tade says, where nothing draws it; none under a face. */
  private readonly said: ((line: Said) => void) | null
  /** Something only for the orchestrator came while it was not running, and nothing draws. */
  private owed = false
  /** The faces attached besides the machine's own, in the order they came. */
  private readonly guests = new Set<Guest>()
  /** The face being drawn or answered now (`AttachedFace.as`); null is the machine's own. */
  private serving: Guest | null = null
  /** What every subject is handed: the face's as well as the heart's own. */
  readonly wire: Wiring
  /** Queued work: what is ready, what is held, and what starts it. */
  readonly queue: Queue
  /** What is due, what a watch found, and what one run of either does. */
  readonly schedules: Schedules
  /** What has been handed to this machine from outside, and what is due to be said back. */
  readonly intake: Intake
  /** The full checks once a batch on HEAD, where a project batches them. */
  readonly batches: Batches
  /** Work that has stopped moving, said once it is found (`stalls.ts`). */
  readonly stalls: Stalls
  /** Agents that ended a turn reaching nobody, told with their last words (`turn-ended.ts`). */
  readonly turnsEnded: TurnsEnded
  /**
   * Agents whose saved conversation cannot be resumed, started fresh once by themselves, and agents
   * Tade itself stopped at a cap, said with what lifts it (`wire/stuck.ts`).
   */
  readonly stucks: Stucks
  /** Plain steers still unread minutes after they were said, told once (`steers-unread.ts`). */
  private readonly steersUnread: SteersUnread
  /** Agents that wait instead of polling, woken when what they wait for happens (`tade_wait`). */
  readonly waits: AgentWaitsWire
  /** Agents a rate limit cut off, told to carry on once it has had time to lift. */
  private readonly limited: LimitedWire
  private readonly overruns: OverrunWire
  /**
   * What agents said and did, searched on the thread their records are read on (`wire/said.ts`):
   * `ctrl+k`, an agent's `tade_search_said` and the orchestrator's. Null with no such thread.
   */
  readonly saidReading: SaidReading | null
  /** Work moved off a plan running low, and back (`workers.swap`, `swaps.ts`). */
  readonly swaps: AccountSwaps
  /** Each account's own list of models, asked again daily (`wire/account-models.ts`). */
  readonly modelLists: ModelLists
  /** What agents that are done left on the disk, swept; and the disk, watched. */
  readonly disk: DiskWatch
  /** Tool calls the harness or Tade failed, put to the orchestrator once per kind. */
  readonly faults: Faults
  /** The tasks a terminal asked for while this holds the journal: `tade task create` beside it. */
  readonly taskRequests: TaskRequests
  /**
   * Settings › Accounts for this machine and every one it links to, for the
   * phone and another machine's window, and what a terminal beside this asked
   * of the accounts: `tade accounts add` beside `tade serve` (`accounts-here.ts`).
   */
  readonly accounts: AccountsHere
  readonly projectsHere: ProjectsHere
  /** A project's links on Settings › Projects in the window, through `projectsHere` (#95). */
  readonly projectLinks: ProjectLinks
  /** The one door a setting is written by, and the page a face draws for it. */
  readonly settings: Settings
  /** Opening, closing and naming projects. */
  readonly projects: Projects
  /** Making an agent, opening one again, stopping it, taking it away. */
  readonly agents: Agents
  /** Finished agents' lanes, closed by themselves where the setting says (`close_when_done`). */
  private readonly closing: CloseWhenDone
  /**
   * The ones you talk to: what each is told, what it answers, and whose turn it is. Tade's
   * alone, or a company's beside it (`wire/orchestrators.ts`).
   */
  readonly orchestrators: Orchestrators
  /** Who is told the orchestrator's turn moved (`onTurn`), and what they were last told. */
  private readonly turnListeners = new Set<(busy: boolean) => void>()
  private turnWas = false
  /** The away view and its notifications: who may read Tade from off this machine. */
  readonly away: Away
  /**
   * What waits on somebody (DECISIONS, `waitingItems`), held once a beat: the
   * side's list, this machine's tile on the rail, and what is handed to Tade.
   */
  readonly decisions: Decisions
  /**
   * The Threads place (`wire/threads.ts`): every thread, folded from the
   * journal and kept, and the told lines that say where threads live.
   */
  readonly threads: Threads
  readonly threadArchive: ThreadArchive
  /** A thread's model told and applied between turns (`thread-model-change.ts`), once tade/1 is wired. */
  threadModels: ThreadModelChange | null = null
  /** A line typed in a thread, and `tade_thread` (`wire/thread-talk.ts`). */
  readonly threadTalk: ThreadTalk
  /** What the orchestrator left running so its turn could end (`wire/jobs.ts`). */
  readonly background: BackgroundJobs
  /** What waits on each orchestrator, told it again until decided (`undecided.ts`). */
  private readonly undecided = new Map<string, Undecided>()
  /** Shares (`wire/web-shares.ts`): one store, read by the away view's reader's door and the Inbox. */
  readonly sharing: WebSharing
  /** Whether Tade's own checkout moved under it since it started, where it runs from one (`own-code.ts`). */
  readonly ownCode: OwnCode
  /** Reloads onto a commit of Tade's own, where whoever started it can (`follow-commit.ts`). */
  private readonly commits: FollowCommit | null
  /** Whether the Node Tade runs on is still on disk, or was upgraded under it (`own-node.ts`). */
  readonly ownNode = new OwnNode()
  /** Whether the version of Tade on disk moved past the one it started as (`own-version.ts`): the away view's restart bar. */
  readonly ownVersion = new OwnVersion()
  /** This machine's own figures, for the away view's projection (`host-figures.ts`). */
  readonly hereFigures: HereFigures
  /**
   * The Tade Servers this machine is linked to (`tade server link`), on the
   * heart's own beat so a machine with no screen — a `tade serve` Mac — still
   * reads them.
   */
  readonly servers: Servers
  /**
   * Where a link handed out here goes, and Copy link (roam P1): the linked
   * Server's address where there is one, else this machine's away view.
   */
  readonly links: Links
  /** Each project's branch kept in step with origin (`project-sync.ts`). */
  readonly sync: ProjectSync
  /** What this machine has, and what each of the person's others said it has (`inventory.ts`). */
  readonly inventory: Inventories
  /** What `tade_updates` and `tade_reload` are answered with where there is no screen; made when asked. */
  private updates: Updates | null = null

  constructor(opts: AppOptions, face: Face, said: ((line: Said) => void) | null = null) {
    // Code is coloured with the machine's highlight.js; `highlight.ts` asks for
    // it rather than importing it, so the same drawing runs in a browser.
    colourWith(requireHighlighter)
    this.opts = opts
    this.face = face
    this.said = said
    this.wire = wiringFor(opts, {
      state: () => {
        const guest = this.served()
        return guest ? this.seen(guest) : this.current
      },
      put: (next) => {
        const guest = this.served()
        if (guest) this.putAs(guest, next)
        else this.put(next)
      },
      live: () => this.looked,
      now: () => this.now(),
      layout: () => face.layout(),
      draw: () => this.draw(),
      typed: () => face.typed(),
      face: () => this.served()?.capabilities ?? face.capabilities,
    })
    this.settings = new Settings(this.wire, {
      ...face.settings,
      takeConfig: (mode) => this.takeConfig(mode),
      tellThinking: (level) => this.orchestrator.tellThinking(level),
      // A project's links under its name, with Change, Remove and Add, as away's page has them.
      links: () => this.projectLinks,
      // Settings › Threads draws a block of rows for each channel there is, archived ones too.
      channels: () => channelsNamed(this.threads?.shown()?.area),
      thinkers: () => this.configured(),
      moveThinker: (afterTurn) => this.orchestrator.moveAccount(afterTurn),
      away: () => this.away,
      // Settings › Shares' live links, made later in this constructor and read when drawn.
      shares: () => ({
        shown: () => sharesShown(this.sharing, this.wire.now()),
        revoke: (id) => revokeShare(this.sharing, id),
      }),
      // How Tade is set up is Tade's to say, whichever conversation is in front.
      ask: (said) => {
        this.orchestrators.show(TADE)
        this.orchestrator.say(said)
      },
    })
    this.orchestrators = new Orchestrators(
      this.wire,
      (id) => ({
        ...face.orchestrator,
        ...(id === TADE || opts.needThinker === undefined
          ? {}
          : { need: () => opts.needThinker?.(id) ?? Promise.resolve() }),
        remember: (said, at) => face.orchestrator.remember(said, at, this.orchestrators.whose(id)),
        useConfig: (config) => this.settings.use(config),
        nobodyHere: () => this.away.nobodyHere(),
        // News about a task ends with its link, so what the orchestrator says can carry it.
        linkOf: (task) => this.links.here({ kind: 'task', task }),
        // What the person handed from the Inbox goes with their words, and comes
        // back when the turn that heard them leaves it unsettled.
        sent: (said, device, keys) => this.decisions.handedWith(said, device, keys, id),
        turned: (over) => {
          this.decisions.turned(over, id)
          if (over) this.threadTalk.turnOver(id)
        },
        compacted: () => this.undecidedOf(id).compacted(),
        moved: () => {
          // A company's conversation, said over `tade/1` as its own (`away-talk-lines.ts`).
          if (id !== TADE) {
            this.away.talkMoved(id)
            return
          }
          this.away.talkMoved()
          this.turnMoved()
        },
      }),
      (one) =>
        toldOrSaid(
          one,
          said === null
            ? null
            : nobodyToTell(
                () => this,
                said,
                () => {
                  if (one.id === TADE) this.owed = true
                },
              ),
        ),
    )
    this.queue = new Queue(this.wire, {
      there: () => face.agents.there(),
      orchestrator: this.orchestrators.about,
      comingBack: () => this.agents.comingBack(),
      deviceName: (id) => this.away?.deviceName(id) ?? null,
      schedules: {
        views: () => this.schedules.views(),
        set: (req) => this.schedules.set(req),
        runNow: (id, asked) => this.schedules.runNow(id, asked),
      },
    })
    this.schedules = new Schedules(this.wire, {
      there: () => face.agents.there(),
      news: (words, about) => this.orchestrators.about(about).note(words),
      orchestrator: this.orchestrators.about,
      advanceQueue: () => void this.advanceQueue(),
      // Where a schedule posts, named as a person names a place (`#releases`, a project).
      placeOf: (named) => this.threadTalk.place(named),
      topicOf: (named) => this.threadTalk.topic(named),
    })
    this.intake = new Intake(this.wire)
    this.batches = new Batches(this.wire, this.orchestrators.about)
    this.stalls = new Stalls(this.wire, { comingBack: () => this.agents.comingBack() })
    this.turnsEnded = new TurnsEnded(this.wire, this.orchestrators.about)
    this.steersUnread = new SteersUnread({
      unread: (now) => this.wire.opts.client.steersUnread(now),
      tell: (task, text, { at, words }) =>
        tellOrKeep(
          wireAbout(this.wire, task),
          this.orchestrators.about(task),
          text,
          `${task} has a message unread`,
          { about: [{ kind: 'message', task, words, at }] },
        ),
    })
    this.stucks = new Stucks(this.wire, {
      orchestrator: this.orchestrators.about,
      of: (task) => this.wire.opts.client.stuckOf(task),
      startFresh: async (task, why) => {
        const cwd = this.wire.live?.worktreeOf(task)
        if (!cwd) throw new Error(`the window does not know where ${task} works`)
        await this.wire.opts.client.startFresh(
          { task, cwd, why, by: 'tade', pastLimit: true },
          'started',
        )
        await this.wire.live?.refresh()
      },
    })
    this.waits = new AgentWaitsWire(this.wire, (project) => this.gated()(project))
    // So whoever says a task is finished is told where a gate holds it (`done-once.ts`).
    opts.client.gated = (project: string) => this.gated()(project)
    this.limited = new LimitedWire(this.wire)
    this.overruns = new OverrunWire(this.wire, {
      orchestrator: this.orchestrators.about,
      stop: (task) => this.agents.stopExactly(task, 'you'),
    })
    this.saidReading = opts.said ?? saidThrough(this.wire, opts.work)
    // The workbench answers agents' tools and the orchestrator's: it searches through this.
    opts.client.useSaid?.(this.saidReading?.search ?? null)
    this.swaps = new AccountSwaps(this.wire, () => {
      for (const one of this.orchestrators.all()) one.followSwap()
    })
    this.modelLists = new ModelLists(this.wire, () => {
      void face.settings.refreshModels().then(() => this.draw())
    })
    this.disk = new DiskWatch(this.wire, this.orchestrators.about)
    this.faults = new Faults(this.wire, this.orchestrators.about)
    this.projects = new Projects(this.wire, {
      ...face.projects,
      useConfig: (loaded) => this.settings.use(loaded),
      changeSetting: (req) => this.settings.change(req),
      writeSetting: (path, value) => this.settings.write(path, value),
      openSettings: (page, find, project) => this.settings.open(page, find, project),
    })
    // Read at the press, by when the servers and the away view are both here.
    this.links = new Links(this.wire, {
      servers: () => this.servers.linked(),
      away: () => this.away.address(),
      copy: (text) => face.agents.copyToClipboard(text),
      sharing: () => this.sharing,
    })
    this.agents = new Agents(this.wire, {
      ...face.agents,
      copyLink: (task) => this.links.copy({ kind: 'task', task }),
      share: (task) => this.links.share({ task, document: null, changes: true }),
      useConfig: (config) => this.settings.use(config),
      changeQueue: (task, change) => this.queue.change(task, change),
      closesWhenDone: (task) => this.closing.owes(task),
      keptFromSweep: (task) => this.keptFromSweep(task),
      // The same workbench operations as `tade_thread agent` and `stop`.
      startThreadAgent: async (thread, req) => {
        const { agent, back, said } = await threadAgentIn(this.wire.opts.client, thread, req)
        return {
          agent: agent.task,
          harness: agent.harness,
          cwd: tilde(agent.cwd),
          back,
          ...(said ? { said } : {}),
        }
      },
      stopThreadAgent: (thread) => stopThreadAgentOp(this.wire.opts.client, thread),
    })
    // `tade serve` hands its extensions' window in at the start, the window later.
    if (opts.extensionWorkbench) this.useExtensionWorkbench(opts.extensionWorkbench)
    this.taskRequests = new TaskRequests(this.wire)
    this.projectsHere = new ProjectsHere(this.wire, {
      use: () => this.settings.use(this.wire.opts.client.config),
    })
    this.projectLinks = new ProjectLinks(this.wire, () => this.projectsHere)
    this.accounts = new AccountsHere(this.wire, {
      use: () => this.settings.use(this.wire.opts.client.config),
      reread: () => face.settings.loadAccounts(),
      moveThinker: () => this.orchestrator.moveAccount(true),
      setTade: (account, device) =>
        this.settings.write('orchestrator.account', account, `device ${device}`),
    })
    this.closing = new CloseWhenDone(this.wire, {
      orchestrator: this.orchestrators.about,
      close: (task) => this.agents.closeFinished(task),
      // Nobody is looking at anything where nothing draws, whatever is focused.
      looking: (task) => said === null && this.current.focused === task,
      held: (task) => this.heldOpen(task),
    })
    this.hereFigures = hereFiguresFor(this.wire, (said) => {
      notify(this.wire, said)
      this.wire.draw()
    })
    this.sync = projectSyncFor(this.wire, this.orchestrators.about)
    this.inventory = new Inventories(this.wire, {
      news: (words) => this.orchestrators.about().note(words),
    })
    this.ownCode = new OwnCode(this.opts.checkout ?? null)
    this.commits = this.followCommits()
    const shares = shareStoreFor({
      home: this.wire.opts.home,
      now: () => this.wire.now(),
      warn: (message) => this.wire.note(new Error(message)),
    })
    // A reader's comment, or a press on a link: whatever draws the Inbox and Shares draws again.
    shares.onChange(() => this.wire.draw())
    void shares.open().then(() => this.wire.draw())
    this.sharing = sharingFor(shares, {
      home: this.wire.opts.home,
      config: () => this.wire.opts.config,
      events: () => this.wire.live?.queueFacts().events ?? null,
      known: (task) => this.away.taskRevOf(task) !== null,
      steering: (task) => steeringFor(this.wire.opts.client, task),
      running: (task) => this.wire.opts.client.runs().some((run) => run.task === task),
      // The owner's Send to agent opens a stopped agent as their own Send does.
      tellReopening: (task, message, by) => this.agents.tellReopening(task, message, by),
      refused: (task) => sendRefused(this.wire, task),
      // A linked Tade Server that keeps this machine's shares is where a new link opens.
      at: () => shareAtOf(this.servers.linked()),
      // And whose people there a share may be handed to, over `tade/1` (`pick`).
      picksAt: () => pickAtOf(this.servers.linked()),
      people: (server, ask) => this.servers.serverPeople(server, ask),
    })
    this.decisions = new Decisions(this.wire, {
      sharing: this.sharing,
      rows: () => this.away.taskRows(),
      acting: () => this.away.serverActing(),
      revOf: (task) => this.away.taskRevOf(task),
      decideProposal: (req) => this.queue.tools().decide(req),
      decideLeftovers: (req) => this.queue.tools().leftovers(req),
      idFor: (about) => this.orchestrators.idFor(about),
      note: (text, id) => this.orchestrators.tellable(id).note(text),
      tell: (text, id, facts) => this.orchestrators.tellable(id).tell(text, facts),
      front: (id) => void this.orchestrators.show(id),
      say: (text, id) => this.orchestrators.of(id).hand(text),
      ask: (call, from) => this.away.serverAsking().ask(call, from),
      steer: async (task, message, opts) => {
        await this.wire.opts.client.steerAgent(task, message, opts)
      },
      // Read on the beat, by when the servers are here; less what is hidden here.
      machines: () => withoutHidden(this.servers.machines(), this.wire.state.there),
      there: () => face.agents.there(),
      // A question a linked server put, answered from here and recorded there as the person's.
      actThere: (machine, verb, body) => this.servers.placeAct(machine, verb, body),
      known: () => knownHere(this.wire, this.wire.opts.config),
      copyLink: (of) => this.links.copy(of),
      // An option's exact setting changes, pressed: the page's one write and the queue's watches.
      pressed: () => ({
        reaches: () => this.wire.opts.extensions?.reaches() ?? {},
        valueOf: (path) =>
          this.settings
            .reachable()
            .flatMap((group) => group.settings)
            .find((one) => one.path === path)?.value,
        write: (path, value, by, said) => this.settings.write(path, value, by, said),
        watching: (watch, project) => {
          const one = this.schedules.watching(watch, project)
          return one !== null && !one.paused
        },
        turnWatch: (watch, project, on, by, said) =>
          this.schedules.turnWatch(watch, project, on, by, said),
      }),
      // Where each Inbox row's card is in the threads: only one filed into a channel (`waitingPlaces`).
      threadLinks: () => {
        const shown = this.threads.shown()
        return shown === null ? null : { links: shown.links, byKey: shown.fold.byKey }
      },
    })
    this.threads = new Threads(this.wire, {
      waiting: () => this.decisions.waiting(),
      archiveWaiting: () => this.decisions.forThreads(),
      // `/task` in a thread: the start `+ New agent` is, said once however often it arrives.
      startTask: (req) => this.agents.startAsked(req),
      // `/summary` in a thread: the orchestrator asked, and it files the summary there.
      summarise: (thread) => this.threadTalk.summarise(thread),
      // `/agent` from a device: a topic's own agent started, or brought back, told what was said.
      startAgent: async (thread, prompt) => {
        const { agent, back } = await threadAgentIn(this.wire.opts.client, thread, { prompt })
        await this.wire.live?.refresh()
        return back
          ? `${agent.task} is back on its conversation.`
          : `${agent.task} is in this thread, with ${agent.harness}.`
      },
      // `/fresh`: its conversation set aside whole, a new one told only the thread (design §9.2).
      fresh: async (thread) => {
        const done = await freshThreadAgent(this.wire.opts.client, thread, {
          why: 'the person started it fresh from its thread',
          by: 'you',
        })
        await this.wire.live?.refresh()
        return done.said
      },
      // `/every` and `/watch`: a schedule posting where they were said, as the person.
      schedule: (req) => this.schedules.set(req),
      // The chats from before threads, under Older in #tade-here: read a page a turn, once.
      oldChats: () =>
        oldChats(this.wire.opts.client, {
          between: () => new Promise<void>((resolve) => setImmediate(resolve)),
        }),
      // A reply's words, kept in its thread's file by number: read for the thread drawn now.
      replies: threadFileWordsIn(this.wire.opts.home, this.wire),
      // A channel's own box: the thread its words begin, asked of whoever they mention.
      begin: async ({ channel, text, to, model, skill }) => {
        // What was attached in the box goes with it, kept as a device's files are.
        const back = this.takeAttached(channel)
        try {
          const asked = await this.threadTalk.start({
            channel,
            text,
            by: 'you',
            files: await keptForThread(this.wire.opts.home, back.attached),
            ...(to ? { to } : {}),
            ...(skill ? { skill } : {}),
            ...(model ? { model: { model, account: '', thinking: '' } } : {}),
          })
          return asked.thread
        } catch (err) {
          back.putBack()
          throw err
        }
      },
      retry: (thread) => this.threadTalk.retry(thread, null, 'you'),
      wordsIn: (thread) => readThreadWords(this.wire.opts.home, thread),
      beside: (thread) => ({
        jobs: new Map(
          thread.agents.flatMap((task) => {
            const job = this.threadMore().jobOf?.(task)
            return job === undefined ? [] : [[task, job] as const]
          }),
        ),
        live: livesOf(thread, liveInsOf(this.liveSources())),
      }),
      ahead: (to, line) => this.threadTalk.ahead(to, line),
      talks: () => this.talksNow(),
      marks: (threads, channel, open) =>
        marksOf(
          threads,
          channel,
          open,
          reactionFactsOf(liveInsOf(this.liveSources()), (ask) =>
            answeringNow(
              ask,
              (id, line) => this.threadTalk.answering(id, line),
              (task) => this.threadMore().calledState?.(task) ?? 'unknown',
            ),
          ),
        ),
      letGo: async (threads) => {
        const known = await threadAgentsKnown(this.wire.opts.client)
        for (const thread of threads)
          if (known.get(thread as `topic:${string}`)?.running)
            await stopThreadAgentOp(this.wire.opts.client, thread)
      },
      // What each topic and channel runs on and how each agent stands, for the chips and rows.
      figures: (fold, channels, draft) =>
        threadFigures(
          this.wire.opts.client,
          this.wire.opts.config,
          this.threadMore(),
          fold,
          channels,
          draft,
          this.wire.live?.tasks ?? null,
        ),
    })
    // Threads quiet past their days, archived by themselves on open and hourly (`thread-archive.ts`).
    this.threadArchive = new ThreadArchive({
      threads: this.threads,
      config: () => this.wire.opts.config,
      now: () => this.now(),
      trouble: (message) => {
        void this.wire.opts.client.log.append({ type: 'warning', detail: { message } })
      },
    })
    this.orchestrators.threadsAsked = (id) => this.threads.asked(id)
    this.orchestrators.threadWhose = () => {
      const thread = threadTypedInto(this.wire.state)
      if (thread !== null) return this.threads.whose(thread)
      const channel = channelTypedInto(this.wire.state)
      return channel === null ? undefined : this.whoseChannel(channel)
    }
    const threadIn = (thread: string): string => this.threads.whose(thread)
    const words = new ThreadWords(
      this.wire.opts.home,
      async (input) => {
        const event = await this.wire.opts.client.log.append(input)
        // At once, as `told` does: who said it is asked for before the subscription may bring it.
        this.threads.heard(event)
        return event
      },
      (thread) => this.orchestrators.whose(threadIn(thread)),
    )
    // The keys already said in threads, so a say sent twice is said once across a restart.
    void this.wire.opts.client
      .events({ types: ['said'] })
      .then((said) => words.remember(said))
      .catch((err: unknown) => this.wire.note(err))
    this.threadTalk = new ThreadTalk({
      threads: this.threads,
      words,
      log: this.wire.opts.client.log,
      tasks: () => (this.wire.live?.tasks ?? []).map((task) => task.task),
      askable: (at) => this.askableAt(at),
      asks: this.wire.opts.client.threadAsks,
      freely: (task, id) => this.wire.opts.client.freelyTold(task, id),
      since: (thread) =>
        perCompany(this.wire.opts.config) ? this.wire.opts.client.owners.since(thread) : null,
      filePath: (id) => keptFiles(this.wire.opts.home).path(id),
      busy: (id) => this.orchestrators.of(id).busy(),
      forPerson: (id) => this.orchestrators.of(id).forPerson(),
      lost: (err) => this.wire.note(err),
      projects: () => Object.keys(this.wire.opts.config.projects),
      steer: async (task, message, skill) => {
        const sent = await this.agents.tellReopening(task, message, null, skill, 'you')
        if (sent === 'told' || sent === 'reopened') return sent
        throw new Error(
          `${task} was not told: ${sent === 'untold' ? 'it was never started' : sent === 'nowhere' ? 'Tade does not know where it works' : 'it is being opened already'}`,
        )
      },
      ask: (message, above, thread, skill, files, began, asked) =>
        this.orchestrators
          .of(threadIn(thread))
          .askAlone(message, above, files, skill, began, asked),
      said: (text, thread, as) => this.orchestrators.of(as ?? threadIn(thread)).didInThread(text),
      whose: () => this.threadsWhose(),
      // A topic's own agent is the workbench's, by the topic (`threadAgentIn`).
      startAgent: async (thread, req) => {
        const { agent } = await threadAgentIn(this.wire.opts.client, thread, req)
        return { agent: agent.task, harness: agent.harness, cwd: tilde(agent.cwd) }
      },
      // Whether a topic's bare line is its agent's, and whether it must be brought back first.
      agentIn: async (thread) => {
        const one = (await threadAgentsKnown(this.wire.opts.client)).get(
          thread as `topic:${string}`,
        )
        return one === undefined ? null : one.running ? 'running' : 'stopped'
      },
      // A chat from before threads, typed to in its thread: back under its old id first.
      bringBackChat: async (task) => {
        const client = this.wire.opts.client
        if (client.lane(`${task}/agent` as never)?.alive) return null
        const back = await bringBackOldChat(client, task)
        await this.wire.live?.refresh()
        return { said: back.said, resumed: back.resumed }
      },
    })
    // Work an orchestrator makes while it answers in a thread is that thread's, by rule.
    this.wire.opts.client.heardIn = () => this.threadTalk.hearing(actingAs() ?? TADE)
    this.wire.opts.client.forPerson = () => this.orchestrators.of(actingAs() ?? TADE).forPerson()
    // Tade's alone: one that has anything kept from it is offered none (`host-scope.ts`).
    this.background = new BackgroundJobs({
      wire: this.wire,
      told: () => this.orchestrators.tellable(TADE),
      threadTalk: () => this.threadTalk,
      openThread: (thread) => this.threads.actions()[THREADS_ACTIONS.thread]?.(thread),
    })
    // The threads for a paired device: the Threads place's own fold and buttons (`thread-reads.ts`).
    const threadReads = new ThreadReads({
      threads: this.threads,
      waiting: () => this.decisions.waiting(),
      schedules: () =>
        this.wire.opts.client.schedules().map((one) => ({
          id: one.id,
          project: one.project,
          name: one.name,
          does: one.does.kind,
          ...(one.posts ? { posts: one.posts } : {}),
        })),
      known: () => knownHere(this.wire, this.wire.opts.config),
      agents: async () => {
        const known = await threadAgentsKnown(this.wire.opts.client)
        return new Map(
          [...known].map(([topic, one]) => [
            topic,
            {
              id: one.agent,
              running: one.running,
              // Alive is not working: an agent between turns waits, and is said to (`turnOf`).
              turning: this.wire.opts.client.turnOf(`${one.agent}/agent`) === 'running',
              harness: one.harness,
              cwd: tilde(one.cwd),
              since: null,
            },
          ]),
        )
      },
      words: (agent) => this.threads.wordsOf(agent),
      start: (req) => this.threadTalk.start(req),
      retry: (thread, line, by) => this.threadTalk.retry(thread, line, by),
      ahead: (id, line) => this.threadTalk.ahead(id, line),
      answering: (id, line) => this.threadTalk.answering(id, line),
      talks: () => this.talksNow(),
      askable: (at) => this.askableAt(at),
      startAgent: async (thread, prompt) => {
        const got = await threadAgentIn(this.wire.opts.client, thread, prompt ? { prompt } : {})
        await this.wire.live?.refresh()
        return { agent: got.agent.task, back: got.back }
      },
      stopAgent: async (thread) => {
        await stopThreadAgentOp(this.wire.opts.client, thread)
        await this.wire.live?.refresh()
      },
      stopAnswer: async (thread) => {
        const answering = this.answeringIn(thread)
        await answering?.interrupt()
        return answering !== null
      },
      now: () => this.now(),
      // Threads' second shape on tade/1 (`threadModels`): models, words from the files, search.
      more: this.threadMore(),
    })
    // Whose skills a thread's line may call: whoever it asks' (`thread-skills.ts`).
    const threadSkillsOf: ThreadSkillsDeps = {
      agent: (task) => this.wire.opts.client.agentSkills(task),
      agentIn: async (thread) =>
        agentOfThread(thread, (await this.threads.ready()).fold.byKey.get(thread)?.agents),
      asks: async (thread, text, to) =>
        whoAnswers({
          text,
          picked: to,
          known: await this.askableAt({ thread, channel: null }),
        }).to,
      talk: (thread) => talkSkills(this.orchestrators.of(threadIn(thread))),
    }
    // A page talks to Tade, whichever conversation this machine's window has in front.
    this.away = new Away(talkWire(this.wire, TADE), {
      threads: {
        reads: threadReads,
        acting: threadReads.acting(),
        threadOfTask: (task) => this.threads.threadOfTask(task),
        askedIn: (id, thread, seq) => this.threads.askedIn(id, thread, seq),
        secondShape: true,
        // A handed file is a picture only where a thread's line names it (`threadPictureSaid`).
        namesFile: (id) =>
          this.threads
            .shown()
            ?.fold.threads.some((one) =>
              one.lines.some((line) => line.files?.some((file) => file.id === id)),
            ) ?? false,
        // A reply in a thread that tells, for the push beat's `replied` (design §7.1).
        replied: () => {
          const shown = this.threads.shown()
          const more = this.threadMoreNow
          if (shown === null || more === null) return []
          const config = this.wire.opts.config
          const open = this.threads.drawn()
          return repliedNowOf(shown.fold.threads, {
            config,
            told: (thread) => this.threads.placesTold()?.threads.get(thread),
            channelMuted: (channel) =>
              shown.area.channels.find((one) => one.key === channel)?.muted ?? false,
            channelName: (channel) =>
              shown.area.channels.find((one) => one.key === channel)?.name ??
              channel.slice('channel:'.length),
            open: (thread) => thread === open,
            wordsAt: (thread, n) => more.words(thread)?.find((one) => one.n === n)?.text ?? null,
          })
        },
        // A device's words in a thread go where the person's typed there go (`ThreadTalk.typed`),
        // with the skill they call, looked up again here among whoever they reach's own.
        say: async (thread, text, key, device, files, to) => {
          try {
            // A thread's own command is carried out here, as the window's line carries it out
            // (`commandSaid`): `/owner northwind` gives its channel, never words for the model.
            const said = { thread, text, key, device, files: files?.length ?? 0 }
            if ((await commandSaid(this.threads, this.threadTalk, said)) !== null) return null
            const called = await threadSkillFor(thread, text, threadSkillsOf, to)
            if ('refused' in called) return called.refused
            // Answered as the words are written, never once they are answered: that may be an hour.
            await this.threadTalk.say(thread, text, {
              from: { device, key },
              ...(called.skill ? { skill: called.skill } : {}),
              files: (files ?? []).map((one) => ({ ...one, ...fileNamed(one.path) })),
              ...(to ? { to } : {}),
            })
            return null
          } catch (err) {
            return err instanceof Error ? err.message.slice(0, 300) : String(err).slice(0, 300)
          }
        },
        skills: (thread) => threadSkills(thread, threadSkillsOf),
      },
      sharing: this.sharing,
      host: () => this.hereFigures.now(),
      labels: () => this.inventory.labels(),
      // The machine rail (R1): this machine, then each Tade Server it is linked
      // to, as the window's machine tabs fold them; read on the beat, by when both are here.
      places: placeSourceFor('links', {
        // Counted by the one fold the page's Inbox and DECISIONS draw, so a
        // tile and the Inbox it opens never disagree.
        here: () => ({ name: hereName(), inbox: this.decisions.count() }),
        machines: () => this.servers.machines(),
        act: (machine, verb, body) => this.servers.placeAct(machine, verb, body),
        read: (machine, ask) =>
          this.wire.opts.linkedServers?.read?.(machine, ask) ??
          Promise.resolve({
            body: null,
            refused: 'this window reads no linked Tade Server’s work',
          }),
        peek: (machine, ask) => this.servers.serverPeek(machine, ask),
      }),
      // Another place, chosen on the rail: drawn as this machine is, from what it said.
      placeParts: (place) => {
        const held = this.wire.opts.linkedServers?.held().find((one) => one.name === place)
        return held === undefined ? null : placeCollections(held, this.now())
      },
      earlier: () => this.orchestrators.earlierOf().more(),
      // What the orchestrator left running and what ended lately, for the page and the glance.
      background: () => this.background.shown(),
      jobOpened: (id, ask, most) => this.background.jobs.opened(id, ask, most),
      theirs: () => this.orchestrators.earlierOf().said(),
      asked: () => this.orchestrators.earlierOf().asked(),
      said: () => this.saidReading,
      inbox: (known) => this.decisions.forAway(known),
      reloadOwed: () => this.facelessUpdates().facts().updates?.reload === true,
      // Where a link copied on a page goes, where that is a linked Server's.
      link: () => {
        const at = this.links.at()
        return at?.server == null ? null : { base: at.base, m: at.machine }
      },
      // The extensions' sections down the side, for a device and away's side: asked of the host,
      // which answers each from its own cache and clock; a window with a screen hands its own.
      // A host that throws is said where it is read (`page-reads.ts`), never drawn as none.
      lists: async () => {
        const host = this.wire.opts.extensions
        const tade = this.opts.extensionWorkbench
        return host && tade ? host.lists(tade) : []
      },
      ...face.away,
      plain: {
        // With no screen, the Desk's Updates page is this heart's own: an
        // update is typed into a lane the Desk's Shells shows and types into.
        updates: {
          shown: () => this.facelessUpdates().shown(),
          look: () => this.facelessUpdates().lookAtWhatIsInstalled(),
          check: () => this.facelessUpdates().askNow(),
          run: async (what) => this.facelessUpdates().runNamed(what),
        },
        // What a Tade with no screen answers on these pages itself, handed by
        // whoever started it (`AppOptions.plain`) — `tade serve`, and a Tade
        // Server's held Tade, whose Tool servers page begins a sign-in through
        // the server's own door. A window with a screen's face overrides it, as
        // it does the updates above.
        ...this.opts.plain,
        ...(this.opts.plain?.tools
          ? { tools: withServerRemoval(this.opts.plain.tools, this.settings) }
          : {}),
        ...face.away.plain,
        runNow: (id) => this.schedules.runNow(id, true),
      },
      decided: (allow) => this.agents.decide(allow),
      news: (words) => this.orchestrators.about().note(words),
      // The conversation, through the one subject that holds it: `Talking` is
      // five methods, so what a route can reach is that list and not `say`.
      talk: {
        ...talkingThrough(() => this.orchestrator),
        arm: (id) => this.orchestrators.of(id).arm(),
      },
      talks: () => this.orchestrators.listed(),
      talkWith: (id) => this.orchestrators.talkWith(id),
      // The factory floor, as the inbox subject already folds it: no page starts work.
      factory: () => this.intake.factory(),
      // The one door a setting is written by: the key nothing types, a carry, a connect page.
      settings: this.settings,
      // Stopping and closing from away, through the same doors a press goes through.
      lifecycle: {
        agents: () => this.agents,
        projects: () => this.projects,
        // The rest of an agent's menu, through the same calls its row's presses make.
        menus: () =>
          agentMenuDoors(this.wire, {
            removeExactly: (task, by, check) => this.agents.removeExactly(task, by, check),
            removePanel: (task) => this.agents.removePanel(task),
            removeQueuedExactly: (task) => this.queue.removeQueuedExactly(task),
          }),
      },
      doorbell: { wake: (id, item) => this.schedules.wake(id, item) },
      // A schedule made and proposed work decided from the person's own phone,
      // through the doors `tade_schedule` and `tade_proposal_decide` go through.
      presses: {
        schedule: (req) => this.schedules.set(req),
        decide: (req) => this.queue.tools().decide(req),
        // Answered from the Inbox as DECISIONS answers: whoever asked is told.
        question: (call, by) => this.decisions.answerAsked(call, by),
        later: (call, by) => this.decisions.laterAs(call, by),
        seen: (call, by) => this.decisions.seenAs(call, by),
        dismiss: (call, by) => this.decisions.dismissAs(call, by),
        hand: (call, from) => this.decisions.handAs(call, from),
        leftovers: (call, by) => this.decisions.leftoversAs(call, by),
        // A background job stopped from the page's foot or the phone.
        quit: (call, by) => this.background.quitAs(call, by),
      },
      // An approval's Always allow on a phone: the rule its card drew, as theirs.
      always: (call, by) => this.decisions.alwaysAs(call, by),
      // A sign-in made from the person's own phone's `/login`, once any turn is over.
      restartOrchestrator: () => this.orchestrator.moveAccount(true),
      // This machine's accounts, from the phone.
      accounts: this.accounts,
      projects: this.projectsHere,
    })
    // What a linked server found stuck is told the orchestrator here too.
    this.servers = serversFor(
      this.wire,
      {
        ...face.servers,
        copyLink: (server, task) => this.links.copy({ kind: 'task', task }, server),
      },
      (words) => this.orchestrators.about().note(words),
    )
  }

  /**
   * The heart with no face: it looks on its own beat, and every line it says
   * goes to `said` — a service's log, where a window would have drawn it.
   */
  static async alone(opts: AppOptions, said: (line: Said) => void): Promise<Heart> {
    // Read only once the beat has begun, by when `heart` is this one.
    const heart: Heart = new Heart(
      opts,
      screenless(() => heart),
      said,
    )
    await heart.begin()
    return heart
  }

  /** Tade's own, and the only one where there is one for every project. */
  get orchestrator(): Orchestrator {
    return this.orchestrators.of(TADE)
  }

  /** What waits on one orchestrator, said to it again. */
  private undecidedOf(id: string): Undecided {
    const found = this.undecided.get(id)
    if (found) return found
    const made = new Undecided(this.wire, {
      // Never `waiting()`: that folds the away view's rows, built for nobody (`forOrchestrator`).
      waiting: () =>
        this.decisions.forOrchestrator().filter((one) => this.decisions.whose(one) === id),
      orchestrator: () => this.orchestrators.tellable(id),
      busy: () => this.orchestrators.of(id).busy(),
    })
    this.undecided.set(id, made)
    return made
  }

  /** The config moved: which orchestrators there are, and what each hears of, moves with it. */
  private configured(): void {
    this.orchestrators.configured()
    void this.opts.thinkersConfigured?.().catch((err: unknown) => this.wire.note(err))
  }

  /** The state as it is: what a face draws, and what the work writes. */
  get state(): AppState {
    return this.current
  }

  /** The only writer, for the face as for the work; what was said goes to `said`, if anything hears. */
  put(next: AppState): void {
    const was = this.current
    // Where you stand on another machine is kept in its view, whichever door moved it.
    this.current = boxSettled(this.following(was, keptThere(next)))
    if (!this.said) return
    for (const id of new Set([TADE, next.talking, ...Object.keys(next.talks)]))
      for (const line of saidSince(
        talkOf(was, id).transcript.entries,
        talkOf(this.current, id).transcript.entries,
      ))
        this.said(line)
  }

  /** Opening a project puts whoever's it is in front, and an open line goes with the one left. */
  private following(was: AppState, next: AppState): AppState {
    // With no screen nobody opens a project, and what reads the state reads Tade's.
    if (this.said !== null || !perCompany(this.opts.config) || next.project === was.project)
      return next
    if (next.talking !== was.talking) return next
    const id = this.orchestrators.idFor(next.project)
    if (id === next.talking) return next
    this.orchestrators.lookedAt(id)
    return talkingWith(next, id)
  }

  /** The world as last looked at, or null before the beat has started. */
  get live(): Live | null {
    return this.looked
  }

  /**
   * Ask every face for a frame: the machine's own, and each attached one. A
   * face that has nothing new to draw draws nothing (pi-tui writes only the
   * rows that changed), so this costs a face what it shows and no more.
   */
  draw(): void {
    // Asked for outside any face an act carried (`carried`): a frame is
    // scheduled now and made later, and one made inside a phone's act would be
    // made — and drawn on the machine's own screen — as that phone sees it.
    carried.exit(() => {
      this.face.draw()
      for (const guest of this.guests) guest.draw()
    })
  }

  /**
   * A face comes to the heart while it beats: a second window, a phone. It
   * draws the same facts as every other face, at its own size and from its
   * own place in the window, and does on its machine only what it declares.
   * Nothing is read, looked at or started for it: what it costs is its frames.
   */
  attach(spec: FaceSpec): AttachedFace {
    const guest: Guest = {
      capabilities: spec.capabilities,
      draw: () => spec.draw(),
      room: spec.room
        ? () => (spec.room as () => { columns: number; rows: number }).call(spec)
        : null,
      own: spec.own ?? ownFrom(this.current),
      seen: null,
    }
    this.guests.add(guest)
    const seen = () => this.seen(guest)
    return {
      capabilities: spec.capabilities,
      get state() {
        return seen()
      },
      put: (next) => this.putAs(guest, next),
      as: (fn) => this.as(guest, fn),
      detach: () => {
        this.guests.delete(guest)
      },
    }
  }

  /**
   * How big the face being served draws, where it said (`FaceSpec.room`);
   * null for the machine's own face, which is its terminal's size.
   */
  room(): { columns: number; rows: number } | null {
    return this.served()?.room?.() ?? null
  }

  /** How many faces are attached besides the machine's own. */
  get faces(): number {
    return this.guests.size
  }

  /** The state as one attached face sees it, made again only where either half moved. */
  private seen(guest: Guest): AppState {
    const kept = guest.seen
    if (kept && kept.heart === this.current && kept.own === guest.own) return kept.state
    const state = seenBy(this.current, guest.own)
    guest.seen = { heart: this.current, own: guest.own, state }
    return state
  }

  /** A write as an attached face: where it looks stays its own, and the facts are every face's. */
  private putAs(guest: Guest, next: AppState): void {
    const taken = boxSettled(this.following(this.seen(guest), keptThere(next)))
    guest.own = ownOf(taken)
    this.put(sharedFrom(taken, this.current))
  }

  /**
   * Serve one attached face for the length of `fn`, and whichever was served
   * before after it — and for whatever `fn` started that is still going after
   * it returns. A phone's act (§10 T3) runs a door that awaits — a press held
   * while its action answers, a panel a menu opens once its choice is made —
   * and what that door writes after its await is still that phone's: carried
   * with the work it started (`carried`), never left to land on whichever face
   * happens to be served by then. A face that has gone by the time it lands
   * writes as nobody's but the machine's own.
   */
  private as<T>(guest: Guest, fn: () => T): T {
    if (!this.guests.has(guest)) throw new Error('that face has gone from this heart')
    const was = this.serving
    this.serving = guest
    try {
      return carried.run(guest, fn)
    } finally {
      this.serving = was
    }
  }

  /**
   * Run `fn` as the machine's own face, whatever face is served or carried
   * now: the machine's own window's frame, which may be made in a turn some
   * phone's act scheduled, and must never be made as that phone sees it.
   */
  asOwn<T>(fn: () => T): T {
    const was = this.serving
    this.serving = null
    try {
      return carried.exit(fn)
    } finally {
      this.serving = was
    }
  }

  /** The face being served: the one `as` is serving now, or the one the work running now was started for. */
  private served(): Guest | null {
    if (this.serving) return this.serving
    const carriedFor = carried.getStore()
    return carriedFor && this.guests.has(carriedFor) ? carriedFor : null
  }

  /**
   * Start the beat: every project in the state, then the status look on its
   * clock, each of its answers taken in and handed to the work and the face;
   * then the agents that were working when Tade closed opened again, and the
   * away view listening where a person turned it on.
   */
  async begin(): Promise<Live> {
    const face = this.face
    // Every project, before any of them has a task: an empty one is still a
    // tab you can be standing in when you start work.
    const config = this.opts.config
    this.put(withProjects(this.current, Object.keys(config.projects), titlesOf(config)))
    this.settings.sayHeld(config)
    if (this.opts.startTrouble) this.wire.note(new Error(this.opts.startTrouble))
    const codeTrouble = keptTrouble()
    if (codeTrouble !== null) this.wire.note(codeTrouble)
    // What the window before left running: carried on, or said lost.
    void this.background.jobs.open().catch((err: unknown) => this.wire.note(err))
    // What was asked in a thread and not answered before the window closed: said where it was asked.
    void this.unansweredSaid().catch((err: unknown) => this.wire.note(err))
    // What Tade's own checkout is as it starts, before an agent can commit to it.
    void this.ownCode.begin()
    void this.ownVersion.begin()
    // Who each sign-in is, once, where the away view reads its plans: the
    // mark that says one subscription is one plan (`identityOf`). Asked again
    // whenever somebody looks at the accounts.
    if (config.surfaces.web.enabled) {
      void this.wire.opts.client.accounts().catch((err: unknown) => {
        this.orchestrators.about().note(`Who each sign-in is could not be asked: ${why(err)}`)
      })
    }
    const live = await Live.start({
      client: this.opts.client,
      config: this.opts.config,
      home: this.opts.home,
      tadeHome: this.opts.home,
      ...(this.opts.cwd ? { cwd: this.opts.cwd } : {}),
      ...(this.opts.now ? { now: this.opts.now } : {}),
      ...(this.opts.beatMs ? { pollMs: this.opts.beatMs } : {}),
      openedAt: this.wire.openedAt,
      status: this.opts.status,
      ...(this.opts.keyReadings ? { keyReadings: this.opts.keyReadings } : {}),
      // The look's one sample is what Tade is using, too: no `ps` of the watch's own.
      onProcesses: ({ at, rows }) => machineWatch.offer(at, rows),
      // Which projects' finished tasks wait on a gate's word, as what is on says now.
      gated: (project) => this.gated()(project),
      onTasks: (tasks, moved) => {
        this.put(withTasks(this.current, tasks))
        // Every other face takes the beat as well: a focus on an agent that has
        // gone moves for it as it does here, by the same rule.
        for (const guest of this.guests)
          guest.own = ownOf(withTasks(seenBy(this.current, guest.own), tasks))
        const orchestrators = this.orchestrators.all()
        for (const one of orchestrators) one.noteTasks(tasks)
        face.sawTasks(tasks)
        void this.queue.recordRulesMet()
        void this.closing.beat()
        // A server's boxed agents taken back up once a node can be asked, each once.
        this.agents.reopenBoxes()
        void this.schedules.runDue().then(() => this.advanceQueue())
        void this.batches.beat()
        this.stalls.beat(this.now())
        this.turnsEnded.beat(this.now())
        this.stucks.beat()
        this.steersUnread.beat(this.now())
        this.waits.beat(this.now())
        this.background.beat()
        this.limited.beat(this.now())
        this.overruns.beat(this.now())
        this.swaps.beat(this.now())
        this.modelLists.beat(this.now())
        this.disk.beat()
        this.threadArchive.beat()
        this.faults.beat(this.now())
        for (const one of orchestrators) this.undecidedOf(one.id).beat(this.now())
        void this.sync.beat()
        this.inventory.beat()
        this.away.beat()
        // Once a minute at most, and never again once owed: the strip and
        // `tade_updates` read it from here. Not the away bar: agents commit
        // to Tade's own checkout all the time, and a bar up all the time is
        // one nobody reads.
        this.ownCode.beat(this.now(), () => this.draw())
        this.commits?.beat(this.now())
        // Once a minute at most: a new version of Tade on disk, once each,
        // is what the away view's restart bar says (`own-version.ts`).
        this.ownVersion.beat(this.now(), (version) => {
          this.away.restart(version)
          this.draw()
        })
        // Every 30 s at most, and never again once gone: the chip and
        // `tade_updates` read it from here, and the orchestrator is told once.
        this.ownNode.beat(this.now(), (gone) => {
          this.orchestrator.note(nodeGoneSays(gone))
          this.draw()
        })
        void this.foldConfig()
        void this.taskRequests.beat()
        this.accounts.beat()
        this.servers.beat()
        face.beat(tasks, moved)
      },
      onEvent: (event) => {
        this.put(onEvent(this.current, event, this.now()))
        this.heard(event)
        // A finish is told once its gate has let go of it (`onFinished`).
        if (event.type !== 'task_done') {
          this.tell(event)
          this.threads.heard(event)
        }
        face.heard(event)
      },
      onFinished: (said, at) => {
        this.tell(said)
        this.threads.heard(at)
      },
      onWarning: (message) => {
        this.put(notice(this.current, message, this.now()))
        this.draw()
      },
      onChange: () => this.draw(),
      onDue: () => face.due(),
      // An agent that started without a branch has changed something, so its work needs one.
      onWork: (task) => void this.agents.nameAgent(task),
      onTerminals: (terminals) => {
        this.put(withTerminals(this.current, terminals))
        this.draw()
      },
    })
    this.looked = live
    void live.looked.then(() => this.agents.reopenLost())
    // Every task stuck as the window opens was acted on by whoever was there: not healed again.
    void live.looked.then(() => {
      for (const task of this.wire.opts.client.stucks().keys()) this.stucks.seen(task)
    })
    // Only where a person turned it on: off, nothing is constructed and no socket exists.
    await this.away.open()
    return live
  }

  /** A journal line, folded into everything that watches agents. */
  private heard(event: TadeEvent): void {
    this.turnsEnded.heard(event)
    this.background.heard(event)
    this.stucks.heard(event)
    this.waits.heard(event)
    this.limited.heard(event)
    this.overruns.heard(event)
    this.faults.heard(event)
  }

  /**
   * A journal line, told the orchestrator: a document handed over, or what an
   * agent left, now (or kept as news where it cannot be: `tellNow`); anything
   * else as news; and an agent that is gone, however it went, rather than
   * discovered by the orchestrator steering something that is not there.
   *
   * The news is kept for it and not written in the log where it is not
   * running: it is the journal's own line said again, and the journal is
   * already the record of it. A document or what an agent left is only ever
   * for the orchestrator, so that is said.
   */
  private tell(event: TadeEvent): void {
    const id = this.whoseEvent(event)
    const told = this.orchestrators.tellable(id)
    const wire = perCompany(this.opts.config) ? talkWire(this.wire, id) : this.wire
    const heard = this.closing.heard(event) || tellNow(wire, told, event)
    const news = heard ? null : eventNews(event, () => knownHere(this.wire, this.wire.opts.config))
    if (news) this.orchestrators.of(id).note(news, aboutEvent(event))
    // Gone only where its lane is: an agent whose lane is alive again — reopened before this line
    // was heard, as roam-search was 24s after its close on ipax — is not told gone (`stillUp`).
    const ended = agentEnded(event)
    if (ended && !stillUp(this.wire.opts.client, ended.task))
      for (const one of this.orchestrators.all()) one.noteEnded(ended)
    // Up again — a run, or a box started or come back to — and so not gone (`agentBack`).
    if (agentBack(event) && event.task)
      for (const one of this.orchestrators.all()) one.noteStarted(event.task)
  }

  /** Whom a journal line is for: whoever's its task or project is, else whoever it was written by. */
  private whoseEvent(event: TadeEvent): string {
    const { project } = event.detail
    const about = event.task ?? (typeof project === 'string' ? project : null)
    if (about !== null) return this.orchestrators.idFor(about)
    const by = writtenFor(event)
    return by !== null && orchestratorsOf(this.opts.config).includes(by) ? by : TADE
  }

  /**
   * Read the config again and let everything that holds one take it, the
   * extensions with it: what turning a server or an extension on or off is
   * taken by, from the Extensions page's own switch (`reloadExtensions`) and
   * from a terminal's, on the beat (`serversMoved`). Off is at once, and so is
   * the end of a server's session; the orchestrator is started again where
   * what it can call changed. Nothing that was not loaded is loaded.
   */
  async takeConfig(mode: ConfigReload = 'ordinary'): Promise<void> {
    const host = this.wire.opts.extensions
    const removal = mode !== 'ordinary'
    // Ordinary reloads keep their original fire-and-forget session shutdown.
    // Removal's first phase awaits it while credentials are still present;
    // its second takes the final config without ending sessions again. With
    // no host an ordinary reload had nothing to reload before.
    if (!host && !removal) return
    const offered = () =>
      host
        ?.specs('orchestrator')
        .map((one) => one.name)
        .join() ?? ''
    const before = offered()
    const loaded = await loadConfig(configPathOf(this.wire.opts))
    if (!loaded.ok) throw new Error(loaded.issues[0]?.message ?? 'the config would not load')
    this.settings.use(loaded.config, !removal, loaded.exists)
    if (removal) host?.useServers(loaded.config.mcp.servers)
    await host?.reconfigure(loaded.config.extensions)
    if (mode === 'remove-sessions') {
      await this.wire.opts.endServers?.(loaded.config.mcp.servers)
    }
    if (offered() !== before) void this.wire.opts.restartThinker?.()
  }

  /**
   * A terminal turned an MCP server or an extension on or off, or changed one,
   * while this held the journal (`Settings.taken`): taken as the page's own
   * switch takes it, then the face's page asked again. One turned on connects
   * the next time Tade starts, which is the rule and never a hot reload. A
   * window is somebody's to look at; where nothing draws, the log is the only
   * place that is said.
   */
  private async serversMoved(): Promise<void> {
    const was = this.wire.opts.config.mcp.servers
    await this.takeConfig()
    this.face.serversMoved()
    if (this.said === null) return
    const connected = new Set(
      (this.wire.opts.extensions?.list() ?? [])
        .filter((one) => one.state !== 'off')
        .map((one) => one.name),
    )
    for (const [name, server] of Object.entries(this.wire.opts.config.mcp.servers)) {
      if (server?.enabled !== true || was[name]?.enabled === true) continue
      if (connected.has(`mcp-${name}`)) continue
      this.put(
        withTranscript(
          this.current,
          tadeDid(
            this.current.transcript,
            `${name} was turned on from a terminal — it connects the next time Tade starts`,
            this.now(),
          ),
        ),
      )
    }
  }

  /** The heart's part of a look: the inbox folded where the journal grew, and what a reader found due. */
  /**
   * What a terminal changed in the config, folded into the journal: on every
   * beat, and awaited before every carry (`Carries`), which waits out a fold
   * already under way and then makes its own.
   */
  foldConfig(fresh = false): Promise<void> {
    return this.settings.fold(() => this.serversMoved(), fresh)
  }

  look(): void {
    this.overruns.awake(this.now())
    this.intake.look()
    void this.looked?.lookAgain()
  }

  /** Start whatever queued work is ready, and say what is held. */
  advanceQueue(): Promise<string[]> {
    return this.queue.advance()
  }

  /** What the orchestrator's queue tools do, answered here. */
  queueTools(): QueueTools {
    return this.queue.tools()
  }

  /** What the orchestrator's watch tools do, answered here. */
  watchTools(): WatchTools {
    return this.schedules.tools()
  }

  /** The answer `gatedOf` gave, and when: asked per line folded, so worked out at most once a second. */
  private gatedAt: { at: number; of: (project: string) => string | null } | null = null

  /** Which gate holds each project's finished tasks, as the watches and schedules on now say. */
  private gated(): (project: string) => string | null {
    // Agents in boxes are never looked at here (`look`), so none of theirs waits on a look.
    if (this.wire.opts.client.boxes) return () => null
    const now = this.now()
    if (this.gatedAt && now - this.gatedAt.at < 1_000) return this.gatedAt.of
    const of = gatedOf(
      this.wire.opts.extensions?.watches() ?? [],
      this.wire.opts.client.schedules(),
    )
    this.gatedAt = { at: now, of }
    return of
  }

  /** Every document tasks produced, as the Inbox lists them. */
  documents(): Promise<readonly Document[] | null> {
    return this.decisions.documents()
  }

  /** Put away a stopped agent's Inbox item the person handed to this orchestrator. */
  dismissHanded(task: string, because: string, id: string): Promise<string> {
    return this.decisions.dismissHanded(task, because, id)
  }

  /**
   * Remove a batch of agents through the same hidden, parallel path as the
   * window: `tade_run_cleanup`, a sweep by state, so a task something is still
   * open for is kept and its answer says why (`keptFromCleanup`).
   */
  async removeAgents(tasks: readonly string[]): Promise<readonly (string | null)[]> {
    const kept = new Map(
      tasks.flatMap((task) => {
        const why = this.keptFromSweep(task)
        return why ? [[task, `kept: ${why}`] as const] : []
      }),
    )
    const going = tasks.filter((task) => !kept.has(task))
    const answers =
      going.length > 0
        ? await this.agents.removeAll(going, { by: 'orchestrator', why: 'tade_run_cleanup' })
        : []
    const went = new Map(going.map((task, i) => [task, answers[i] ?? null]))
    return tasks.map((task) => kept.get(task) ?? went.get(task) ?? null)
  }

  /** Why a sweep of finished or idle agents keeps this one, or null: what is open for it here. */
  keptFromSweep(task: string): string | null {
    return keptFromCleanup(task, {
      inbox: this.decisions.waiting(),
      gated: this.wire.live?.queueFacts().gated ?? new Set(),
      findings: heldFindings(this.wire) ?? [],
    })
  }

  /**
   * What an agent that has gone quiet is still waiting on or running, or null:
   * what keeps `close_idle_hours` from closing it. The Inbox's own folds, never
   * the away view's rows, which a beat must not build.
   */
  private heldOpen(task: string): string | null {
    const { client } = this.wire.opts
    const run = `${task}/agent`
    if (client.pendingApprovals(task).length > 0) return 'an approval'
    if (client.upInLaneOf(run) !== null) return 'a question in its lane'
    if ((client.backgroundOf(run)?.length ?? 0) > 0) return 'something it left running'
    // Stopped before it finished, it would put what comes after it on hold (`readyToStart`).
    const { live } = this.wire
    const waited = live?.queued.some((one) => one.start.after.some((dep) => dep.task === task))
    if (waited && !live?.queueFacts().finished.has(task)) return 'queued work that comes after it'
    const items = [...this.decisions.forThreads(), ...this.decisions.forOrchestrator()]
    return askedInInbox(task, items) ? 'an answer' : null
  }

  /** What the orchestrator's settings and project tools do, answered here. */
  configTools(): SettingTools & ProjectTools {
    return {
      ...this.settings.tools(),
      ...this.projects.tools(),
      syncProject: (req) => this.sync.now(req),
    }
  }

  /** What the `ToolHost` asks at every call. `Away.arming` has the argument. */
  awayTools(): Arming {
    return this.away.arming()
  }

  /** What the orchestrator's `tade_machines` and `tade_env_move` do, answered here. */
  inventoryTools(): InventoryTools {
    return this.inventory.tools()
  }

  /**
   * A line typed in a channel, or on a new thread's empty page: the thread it begins, asked of
   * whoever it mentions, and true. False where the line is no channel's, or it is a command — the
   * window's own act, never the words a thread begins with — but for one that calls `skill`, whose
   * line says whom it asks (`to`).
   */
  sayInChannel(said: string, typed?: AsTyped, skill?: SkillSaid, to?: readonly string[]): boolean {
    const { channel } = typedInto(this.wire.state)
    if (channel === null || (said.trim() === '' && !this.attachedIn(channel))) return false
    if (said.trimStart().startsWith('/') && skill === undefined) return false
    // What refused it is said where the person is looking, and its words are put back on the line:
    // going quiet looks like thinking.
    const at = { thread: null, channel }
    void (typed && to === undefined ? this.asksAsTyped(at, typed) : Promise.resolve(to))
      .then((asks) => this.threads.sendDraft(said, skill, asks, channel))
      .catch((err: unknown) => this.notSaid(channel, said, err))
    return true
  }

  /**
   * A line typed while a thread is open in the Threads place: that thread's
   * (`thread-talk.ts`), and true. False for anything else, which goes on as
   * it always did — a command, or no thread open.
   */
  sayInThread(said: string, typed?: AsTyped): boolean {
    const box = typedInto(this.wire.state).thread
    // Files alone are said too: what is attached in its box goes as it is.
    const bare = said.trim() === '' && box !== null && this.attachedIn(box)
    const thread = bare ? box : threadTyping(this.wire.state, said)
    if (thread === null) return false
    this.sayInThreadWith(thread, said, { ...(typed ? { typed } : {}) })
    return true
  }

  private attachedIn(box: string): boolean {
    return boxDraft(this.wire.state, box).attached.length > 0
  }

  /**
   * Stop who is at work in a thread, as escape in its box does, and whether anybody was: the
   * orchestrator answering there, or the turn its agent is on — stopped as escape in that agent's
   * own lane stops it, so the agent and its conversation stay.
   */
  stopTurnIn(thread: string): boolean {
    const answering = this.answeringIn(thread)
    if (answering !== null) {
      void answering.interrupt()
      return true
    }
    const { client } = this.wire.opts
    const agents = this.threads.shown()?.fold.byKey.get(thread)?.agents
    const agent = agentOfThread(thread, agents)
    const lane = `${agent}/agent` as LaneId
    if (agent === null || client.turnOf(lane) !== 'running') return false
    void client.write(lane, '\x1b').then(
      () => notify(this.wire, 'stopped: the agent and its conversation stay'),
      (err: unknown) => notify(this.wire, err instanceof Error ? err.message : String(err)),
    )
    return true
  }

  /** The orchestrator answering in a thread now, or null: one on it from its main conversation is not. */
  private answeringIn(thread: string): Orchestrator | null {
    const one = this.threadTalk.atWork().get(thread)
    return one === undefined || one.seq === null ? null : this.orchestrators.of(one.who)
  }

  /** What is attached in a channel's or a thread's box, taken out of it to be sent, and how it goes back. */
  private takeAttached(box: string): { attached: readonly string[]; putBack(): void } {
    const { attached } = boxDraft(this.wire.state, box)
    if (attached.length > 0) this.wire.put(withAttached(this.wire.state, box, []))
    return {
      attached,
      putBack: () => {
        if (attached.length > 0 && boxDraft(this.wire.state, box).attached.length === 0)
          this.wire.put(withAttached(this.wire.state, box, attached))
      },
    }
  }

  /** What was refused, said where the person is looking, its words back in the box they were written in. */
  private notSaid(box: string, said: string, err: unknown): void {
    this.wire.put(wordsBack(this.wire.state, box, said))
    notify(this.wire, `Not sent: ${err instanceof Error ? err.message : String(err)}`)
    this.wire.draw()
  }

  /**
   * Whom a line asks as it was typed, by id: an `@` in what was pasted asks nobody, which only
   * the line it was pasted on knows. Throws why it cannot be sent.
   */
  async asksAsTyped(
    at: { thread: string | null; channel: string | null },
    typed: AsTyped,
  ): Promise<string[]> {
    const going = whoAnswers({ ...typed, known: await this.askableAt(at) })
    if (going.refused !== null) throw new Error(going.refused)
    return going.to
  }

  /** The threads an orchestrator is on now, and what it does there (`ThreadTalk.atWork`). */
  private talksNow(): ReadonlyMap<string, TalkIn> {
    const out = new Map<string, TalkIn>()
    for (const [thread, one] of this.threadTalk.atWork())
      out.set(thread, { ...one, doing: this.orchestrators.of(one.who).doing() })
    return out
  }

  /** Whose a channel is, by the orchestrator's id. */
  whoseChannel(channel: string): string {
    return orchestratorAbout(this.wire.opts.config, channel, this.wire.opts.client.owners)
  }

  /** Who can be asked in a thread, or in a new one of a channel (`askable.ts`). */
  async askableAt(at: { thread: string | null; channel: string | null }) {
    const { config, client } = this.wire.opts
    const tasks = this.wire.live?.tasks ?? null
    const one = at.thread === null ? undefined : this.threads.shown()?.fold.byKey.get(at.thread)
    const own = at.thread === null ? null : threadAgentOf(at.thread)
    const chat = at.thread === null ? null : oldChatOfThread(at.thread)
    const known = own === null ? null : await threadAgentsKnown(client)
    const there = known?.has(at.thread as `topic:${string}`) === true
    return askableIn({
      config,
      owner:
        at.thread !== null
          ? this.threads.whose(at.thread)
          : orchestratorAbout(config, at.channel, client.owners),
      agents: (tasks ?? [])
        // One that never started has nobody to ask yet: it is queued work, not an agent.
        .filter((task) => task.lane || task.finished || one?.agents.includes(task.task))
        .filter(({ task }) => task !== chat)
        .map(({ task }) => ({ task, state: calledStateOf(client, tasks, task) })),
      own:
        own !== null
          ? { id: own, state: there ? calledStateOf(client, tasks, own) : null }
          : at.thread === null
            ? { id: NEW_AGENT, state: null }
            : chat === null
              ? null
              : // One from before threads is brought back by what is said to it, whether it runs or not.
                {
                  id: chat,
                  state: client.lane(`${chat}/agent` as never)?.alive ? 'idle' : 'stopped',
                },
      inThread: new Set([...(one?.agents ?? []), ...(one?.answered ?? [])]),
      whose: client.owners,
    })
  }

  /**
   * What an orchestrator was asked in a thread and never answered, because Tade closed first: said
   * there, where it can be asked again. Never asked again by itself, hours after it was meant.
   */
  private async unansweredSaid(): Promise<void> {
    const fold = await this.threads.readyUnseen()
    for (const thread of fold.threads)
      for (const ask of thread.asks) {
        if (ask.failed !== undefined || ask.to.includes('/')) continue
        if (this.threadTalk.waits(ask.to, ask.seq)) continue
        const says = `Tade closed before ${orchestratorName(this.wire.opts.config, ask.to)} answered.`
        await this.threads.told(
          'thread_trouble',
          { thread: thread.key, why: 'Tade closed first', says, from: ask.to, answers: ask.seq },
          'tade',
        )
      }
  }

  /** Whose each thread and channel is, for `ThreadTalk`; null where there is one orchestrator. */
  private threadsWhose(): ThreadsWhose | null {
    const { config, client } = this.wire.opts
    if (!perCompany(config)) return null
    return {
      of: (thread) => {
        const id = this.threads.whose(thread)
        return { id, name: orchestratorName(config, id) }
      },
      ofPlace: (place) => orchestratorAbout(config, place, client.owners),
      nobody: (thread) => {
        const id = this.threads.whose(thread)
        return ownerGone(config, id === TADE ? null : id) ? ownerGoneSays(config, id) : null
      },
      hears: (id, thread) => this.threads.hears(id, thread),
      hearsPlace: (id, place) => mayHearPlace(config, id, place, client.owners),
    }
  }

  /** A line in `thread`, with the skill it calls where it calls one (`slash-skills.ts`). */
  sayInThreadWith(
    thread: string,
    said: string,
    how: { typed?: AsTyped; skill?: SkillSaid; to?: readonly string[] } = {},
  ): void {
    // What was attached in its box goes with it (`Images.attach`), kept as a device's files are.
    const back = this.takeAttached(thread)
    // Answered: read from its newest line again, where what was said is.
    if (this.wire.state.threads.thread === thread) this.wire.put(withoutFirst(this.wire.state))
    this.orchestrators
      .of(this.threads.whose(thread))
      .sayInThread(thread, said, async (key, line) => {
        try {
          const { typed, skill } = how
          const to =
            how.to ?? (typed ? await this.asksAsTyped({ thread, channel: null }, typed) : undefined)
          const files = await keptForThread(this.wire.opts.home, back.attached)
          return await this.threadTalk.typed(key, line, undefined, skill, files, to)
        } catch (err) {
          // Never lost: what was attached goes back in the box with the words.
          back.putBack()
          this.notSaid(thread, said, err)
          throw err
        }
      })
  }

  /**
   * What goes with the prompt of an agent an orchestrator starts while answering: the files
   * attached to what it answers, copied into the task's own folder. The heart's, so a Tade with
   * no window hands on what a phone or a server's person attached as a window does.
   */
  handOff(task: string, id?: string): Promise<{ note: string; images: WorkerImageFile[] }> {
    return handOffFiles(
      this.orchestrators.of(id).attached(),
      join(taskDir(this.wire.opts.home, task), 'attachments'),
    )
  }

  /** What the orchestrator's `tade_thread` does, through the Threads place's own doors (`thread-talk.ts`). */
  threadTools(): ThreadTools {
    return this.threadTalk.tools()
  }

  /** What the orchestrator's `tade_background` does (`wire/jobs.ts`). */
  backgroundTools(): BackgroundTools {
    return this.background.tools()
  }

  /** What the orchestrator's linked-server tools do, over the window's own link (`server-tools.ts`). */
  serverTools(): ServerTools {
    return serverTools({
      source: this.wire.opts.linkedServers,
      log: this.wire.opts.client.log,
      now: () => this.wire.now(),
    })
  }

  /**
   * What the orchestrator's update and reload tools do with no screen (`tade
   * serve`): what is installed and current is read, and Tade is started again
   * by whatever keeps it (`AppOptions.reloadWindow`, systemd's restart under
   * the unit Tade wrote). A window answers them itself (`App.updateTools`).
   */
  updateTools(): UpdateTools {
    return this.facelessUpdates().tools()
  }

  /** What reloads onto a new commit; null where nobody handed over how. */
  private followCommits(): FollowCommit | null {
    const { checkout, followCommits } = this.opts
    if (!checkout || !followCommits) return null
    return new FollowCommit({
      root: checkout,
      ready: () => followCommits.ready(),
      go: () => followCommits.go(),
      startedOn: () => this.ownCode.startedOn(),
      on: () => this.wire.opts.config.surfaces.window.reload_on_commit,
      busy: () => this.orchestrators.all().some((one) => one.busy()),
      cost: () => reloadCost(reloadStopsOf(this.wire), this.background.endsWithTade()),
      say: (text) => {
        this.put(withTranscript(this.current, tadeDid(this.current.transcript, text, this.now())))
        this.draw()
      },
      trouble: (err) => {
        this.wire.note(err)
        this.draw()
      },
    })
  }

  /** The server this Tade runs in, where it updates itself (`holdServerUpdates`); null elsewhere. */
  private serverUpdating: ServerUpdating | null = null

  /**
   * A Tade Server's held Tade hands over the server's own updating
   * (`server-tade.ts`): `tade_updates_run` and `tade_reload` then update and
   * restart the server rather than being refused for want of a screen.
   * Answers the way to let go.
   */
  holdServerUpdates(updating: ServerUpdating): () => void {
    this.serverUpdating = updating
    return () => {
      if (this.serverUpdating === updating) this.serverUpdating = null
    }
  }

  /** Updates with no screen: what is installed and current, and a run a phone asked for. */
  private facelessUpdates(): Updates {
    this.updates ??= new Updates(this.wire, {
      faceless: true,
      // Only ever where nothing would stop, or the person's phone asked:
      // `Updates` refuses every other reload with no screen.
      reload: () => {
        this.wire.opts
          .reloadWindow?.()
          .catch((err: unknown) =>
            this.wire.note(new Error(`Starting Tade again failed: ${why(err)}`)),
          )
      },
      reloadStops: () => reloadStopsOf(this.wire),
      background: () => this.background.endsWithTade(),
      arm: () => this.orchestrator.arm(),
      // A lane of its own, opened by the workbench in the first project: with
      // no screen nothing is put in front, and the phone that asked follows it
      // on the Desk's Shells, where it is typed into like any other.
      terminal: (name) => laneForUpdates(this.wire, name),
      news: (said) => this.orchestrator.note(said),
      ownCode: () => ({ changed: this.ownCode.owed(), startedOn: this.ownCode.startedOn() }),
      ownNode: () => this.ownNode.replaced(),
      server: () => this.serverUpdating,
    })
    return this.updates
  }

  /**
   * Hand the heart the orchestrator, once it has started — said, because
   * until then a sentence Tade's own grammar does not recognise has nowhere to go.
   */
  attachThinker(thinker: Thinker, id: string = TADE): void {
    this.orchestrators.of(id).attach(thinker)
    // Where nothing draws, nobody will say the next thing that would carry
    // what came for it while it was starting: that is told now, once. A window
    // has somebody at it, and what waits goes with their next words.
    if (!this.owed || id !== TADE) return
    this.owed = false
    tellOrKeep(
      this.wire,
      this.orchestrators.about(),
      WHILE_STARTING,
      'what came while it was starting',
    )
  }

  /** One of them goes on in another conversation: what was on screen of the one before goes. */
  thinkerApart(id: string): void {
    this.orchestrators.apart(id)
  }

  /** Write down the model the orchestrator ended up on when none was chosen, so it stays on it. */
  keepThinkerModel(model: { provider?: string; id: string }, id: string = TADE): void {
    this.orchestrators.of(id).keepModel(model)
  }

  /** The orchestrator switched its own model, because it was asked to: kept for the next start. */
  thinkerMovedTo(model: { provider: string; id: string }, said = ''): void {
    this.orchestrator.movedTo(model, said)
  }

  /** The orchestrator could not be started, said where somebody would have waited for it. */
  thinkerFailed(reason: string, id: string = TADE): void {
    this.orchestrators.of(id).failed(reason)
  }

  /**
   * What extensions may ask of this window: a lane `lost` only if it is coming
   * back (`Agents.forExtensions`), and this machine's Tade copied as a device
   * reads it (`Away.frozen`), which only the window's Away can say.
   */
  useExtensionWorkbench(workbench: ExtensionWorkbench): void {
    this.opts.extensionWorkbench = {
      ...this.agents.forExtensions(workbench),
      startJob: (task, ask) => this.background.forExtensions().startJob(task, ask),
      stopJob: (task) => this.background.forExtensions().stopJob(task),
      frozen: async () => {
        const copy = this.away.frozen()
        if (copy === null) throw new Error('tade/1 is not open on this machine’s Away')
        return copy
      },
    }
  }

  /** What stopping closes, each named, for whoever says on the way out what did not close. */
  closes(): { name: string; close: () => Promise<void> }[] {
    return [
      // The orchestrator's background jobs end with Tade and are said to have (`job_stopped`).
      { name: 'the background jobs', close: () => this.background.jobs.close() },
      { name: 'the away view', close: () => this.away.stop() },
      { name: 'the status look', close: async () => this.looked?.stop() },
      { name: 'the linked servers', close: () => this.servers.stop() },
      { name: 'the watches still looking', close: () => this.schedules.stop() },
      // The looks a watch counted and did not write (`quietLook`), so a
      // closed window's count of them is what it was open.
      { name: 'the quiet looks', close: () => this.writeQuietLooks() },
    ]
  }

  /** Each watch's looks not written yet, as one line apiece: the newest, carrying the rest. */
  private async writeQuietLooks(): Promise<void> {
    for (const { schedule, look } of this.wire.live?.unwritten() ?? []) {
      await this.wire.opts.client.watchChecked(schedule, look)
    }
  }

  /** Stop listening, and stop the beat. The agents are the workbench's, and go on. */
  /**
   * Told each time the orchestrator begins a turn or its turn ends, whoever
   * began it — what a Tade Server says on the person's conversation
   * (`@tade/server`'s `turns.ts`). Returns the way to stop being told.
   */
  onTurn(listener: (busy: boolean) => void): () => void {
    this.turnListeners.add(listener)
    return () => this.turnListeners.delete(listener)
  }

  /** The conversation moved: where its turn now stands, told only where that changed. */
  private turnMoved(): void {
    const busy = this.orchestrator.busy()
    if (busy === this.turnWas) return
    this.turnWas = busy
    for (const listener of this.turnListeners) listener(busy)
  }

  async stop(): Promise<void> {
    await Promise.all(this.closes().map((one) => one.close()))
  }

  private now(): number {
    return this.opts.now?.() ?? Date.now()
  }
}
