import { join } from 'node:path'
import { ProcessTerminal, type Terminal } from '@earendil-works/pi-tui'
import {
  type Arming,
  agentOfThread,
  closeBy,
  type Document,
  NEW_AGENT,
  TADE,
  type Unclosed,
} from '@tade/core'
import type { ExtensionWorkbench } from '@tade/extensions-core'
import { type FaceCapabilities, faceSkin, NOBODY_LOOKING, ON_THIS_MACHINE } from './faces.ts'
import { Grammar } from './grammar.ts'
import { Heart, type Said } from './heart.ts'
import { freeViewportKeys } from './keys.ts'
import { knownTasks } from './live.ts'
import { withoutHidden } from './machines.ts'
import { type AppState, addTurn, focusTask, setQuestion } from './model.ts'
import { FRAME_MS } from './pace.ts'
import { following, pointerSequence, pointerShapes, type Skin, skinFor } from './skin.ts'
import { BESIDE, THREADS_ACTIONS } from './view/threads.ts'
import { Router } from './wire/actions.ts'
import type { Agents } from './wire/agents.ts'
import { Awake, caffeineHold } from './wire/awake.ts'
import { Checks } from './wire/checks.ts'
import { Colours } from './wire/colours.ts'
import { Comments, sendRefused } from './wire/comments.ts'
import {
  type AppOptions,
  copySaying,
  copySpanSaying,
  copyText,
  type Subject,
  type Thinker,
  type Wiring,
  type WorkerImageFile,
} from './wire/context.ts'
import { Documents } from './wire/documents.ts'
import type { Earlier } from './wire/earlier.ts'
import { Extensions } from './wire/extensions.ts'
import { FaceScreen } from './wire/face-screen.ts'
import { Files } from './wire/files.ts'
import { FoundKept } from './wire/found-loud.ts'
import { frameOf } from './wire/frame.ts'
import { SaidTo, spokenLine, vocabulary } from './wire/grammar.ts'
import { Images } from './wire/images.ts'
import type { Intake } from './wire/intake.ts'
import type { InventoryTools } from './wire/inventory.ts'
import type { BackgroundTools } from './wire/jobs.ts'
import { Keyboard } from './wire/keyboard.ts'
import { Lag, stalled } from './wire/lag.ts'
import { Lanes, threadOfLane } from './wire/lanes.ts'
import { Looks, slowLook } from './wire/looks.ts'
import { Machine } from './wire/machine.ts'
import { Mentions } from './wire/mentions.ts'
import { Mouse } from './wire/mouse.ts'
import { NewThreads } from './wire/new-threads.ts'
import { newWhereFor } from './wire/new-where.ts'
import { Notes } from './wire/notes.ts'
import { inboxRing, Notices, notifies } from './wire/notify.ts'
import type { Orchestrator } from './wire/orchestrator.ts'
import type { Orchestrators } from './wire/orchestrators.ts'
import { Repaint, repaintScreen, type Screen, screenFor } from './wire/paint.ts'
import { Plans } from './wire/plans.ts'
import type { Projects, ProjectTools } from './wire/projects.ts'
import type { Queue, QueueTools } from './wire/queue.ts'
import { Routes } from './wire/routes.ts'
import type { Schedules, WatchTools } from './wire/schedules.ts'
import { Screens } from './wire/screens.ts'
import { Search } from './wire/search.ts'
import type { ServerTools } from './wire/server-tools.ts'
import type { Servers } from './wire/servers.ts'
import type { Settings, SettingTools } from './wire/settings.ts'
import { SetupRest } from './wire/setup-rest.ts'
import { SlashSkills, skillsAt } from './wire/slash-skills.ts'
import { Spend } from './wire/spend.ts'
import { talkWire } from './wire/talk-wire.ts'
import type { ThreadTools } from './wire/thread-talk.ts'
import { Todos } from './wire/todos.ts'
import { unseenTerminal } from './wire/unseen.ts'
import { Updates, type UpdateTools } from './wire/updates.ts'
import type { Away } from './wire/web.ts'
import { keptFiles } from './wire/web-files.ts'
import { Window } from './wire/window.ts'

// The window: every project down the side, the agent you are watching in the
// middle, the orchestrator along the bottom.
//
// This file only wires things together. What it should show is in `model.ts`,
// how it looks is in `view.ts`, and where the facts come from is in `live.ts`,
// so all three can be tested without a terminal.

// `Thinker`, `WorkerImageFile` and `AppOptions` live in `wire/context.ts` beside the
// `Wiring` every subject is handed first, re-exported so nothing outside has to know.
export type { AppOptions, Thinker, WorkerImageFile } from './wire/context.ts'

/** How long the window's own closes may take, of the second quitting has (`quitting.ts`). */
const STOP_MS = 300

/** A window nobody looks at (`tade serve`): what it would have drawn in the conversation goes to `said`. */
export interface Unseen {
  said(line: Said): void
}

export class App {
  private readonly opts: AppOptions
  /** Opened with no screen, and where what it says goes instead; null for a window somebody sees. */
  private readonly unseen: Unseen | null
  private readonly terminal: Terminal
  private readonly tui: Screen
  /**
   * The part that runs with no screen — the beat, the queue, schedules and
   * watches, the orchestrator, the away view and its notifications,
   * and the settings, projects and agents they act through — which this window
   * is a face over (`heart.ts`). It holds the state, and the window reads and
   * writes it through `state` below.
   */
  private readonly heart: Heart
  /** The terminal lent to a form, and the conversation kept where you were reading it. */
  private readonly screens: Screens
  /** What the skin is read from: the process's environment and terminal unless given (`AppOptions.skinFrom`). */
  private readonly skinFrom: { env: NodeJS.ProcessEnv; tty: boolean }
  /**
   * What the window paints with: the designed palette until the terminal says
   * its colours, then the greys stepped from its ground (`skinFor`). Drawn into
   * every frame, so the frame that follows the answer is drawn whole in it —
   * every face's that declared no skin of its own too (`faceSkin`).
   */
  private skin: Skin
  /** The skin a face's frame is being painted in, while one is (`FaceScreenDeps.paint`). */
  private painting: Skin | null = null
  /** The same skin for the subjects handed one at start: always whichever it is now. */
  private readonly skinNow = following(() => this.skin)
  /**
   * What the line you type on is painted in: the face's whose frame it is drawn
   * into, and otherwise the window's — the one subject that paints into a frame.
   */
  private readonly lineSkin = following(() => this.painting ?? this.skin)
  private readonly pointerShapes = pointerShapes(process.env)
  /** When the lanes are looked at, one look at a time. */
  private readonly looks: Looks
  private timer: NodeJS.Timeout | null = null
  private readonly repaint = new Repaint()
  /** Whether the terminal shows a desktop notification for `OSC 777` (`notifies`). */
  private readonly notifies = notifies(process.env)
  /** One notification per wait, for an agent that starts wanting you while the window is behind. */
  private readonly notices = new Notices({
    away: () => this.repaint.away(),
    wanted: () => this.notifies && this.opts.config.surfaces.window.notify,
    // The Mac app paired here says it as a notification of its own: the terminal steps aside.
    macPosts: () => this.away?.macPosts() === true,
    write: (sequence) => {
      if (!this.stopped) this.terminal.write(sequence)
    },
  })
  /** What the automations found, for the desktop notice of a loud one (`found-loud.ts`). */
  private readonly found = new FoundKept()
  /** The terminal's own ground and text, once it has said them (`wire/colours.ts`). */
  private readonly colours = new Colours()
  private release: (() => void) | null = null
  private stopped = false
  private settle: (late: Unclosed[]) => void = () => {}
  private readonly closed: Promise<Unclosed[]>
  /** What every subject is handed: built once, over `this`, so each reads the state as it is now. */
  private readonly wire: Wiring
  /** Reading a note, copying it, taking it back. */
  private readonly notes: Notes
  /** Running a task's checks, reading what one printed, saying which run here. */
  private readonly checks: Checks
  /** The skills the `/` menu lists after the commands (`wire/slash-skills.ts`). */
  private readonly skills: SlashSkills
  private readonly mentions: Mentions
  /** What a line said to Tade is made of before the orchestrator hears it (`grammar.ts`). */
  private readonly said: SaidTo
  /** The away view: who may read Tade from off this machine, while this window is open. */
  private readonly away: Away
  /** Other machines' Tades this one is an owner of, linked while this window is open. */
  private readonly servers: Servers
  /** The anti-sleep hold, while Tade is open and no longer. */
  private readonly awake: Awake
  /** What the first run left out, offered once in the window. */
  private readonly setupRest: SetupRest
  /** Pictures, and the clipboard they usually arrive on. */
  private readonly images: Images
  /** The Settings page, and the one path a setting is written by. */
  private readonly settings: Settings
  /** Who the agents run as, and the terminal a command is watched in. */
  private readonly machine: Machine
  /** What Tade runs and whether it is current: the Updates page, the check, the chip, the run. */
  private readonly updates: Updates
  /** Where you were, how big it all is, and what the title says. */
  private readonly window: Window
  /** What `ctrl+k` finds, inside files and out, and where a result goes. */
  private readonly search: Search
  private readonly plans: Plans
  /** What is due, what a watch found, and what one run of either does. */
  private readonly schedules: Schedules
  /** Queued work: what is ready, what is held, and what starts it. */
  private readonly queue: Queue
  /** Where a keystroke goes, the line you type on, and what was said before. */
  private readonly keyboard: Keyboard
  /** What the pointer did, and what it landed on. */
  private readonly mouse: Mouse
  /** The two screens in front of you, the terminals they are, and what is typed into them. */
  private readonly lanes: Lanes
  /** The file you have open, the diff beside it, and the branch underneath. */
  private readonly files: Files
  private readonly comments: Comments
  /** Making an agent, opening one again, stopping it, taking it away. */
  private readonly agents: Agents
  /** What an agent runs on: its harness, its account, its model, how hard it thinks. */
  private readonly routes: Routes
  /** The thing you talk to: what it is told, what it answers, and the screen it borrows. */
  /** Every orchestrator (`wire/orchestrators.ts`): Tade's, and a company's where each has one. */
  private readonly orchestrators: Orchestrators
  /** The extensions, the servers brokered as extensions, and the page that says what each is for. */
  private readonly extensions: Extensions
  /** The folder you are looking in, and the projects Tade already knows. */
  private readonly projects: Projects
  /** Where an action, a menu, a panel and a command land. */
  private readonly router: Router
  /**
   * Every subject, in the order their answers are folded together.
   *
   * The order decides nothing today — no two of them answer for the same field — and it is written
   * down so that if two ever did, the answer would at least be the same one every time. `mouse` is
   * not in it: it answers no question the frame or the router asks, it only turns what happened on
   * the screen into one of them.
   */
  private readonly intake: Intake
  private readonly subjects: readonly Subject[]
  /** The faces attached to this window's heart over other terminals (`attach`), until each goes. */
  private readonly faces = new Set<FaceScreen>()

  private constructor(opts: AppOptions, unseen: Unseen | null) {
    this.opts = opts
    this.unseen = unseen
    this.skinFrom = opts.skinFrom ?? { env: process.env, tty: process.stdout.isTTY === true }
    this.skin = skinFor(this.skinFrom.env, this.skinFrom.tty)
    // The face's halves of everything the heart runs, each asked for when it
    // is needed: every subject named here is made below, after the heart.
    this.heart = new Heart(
      opts,
      {
        // Nobody looking is nothing in front of anybody, as a heart with no face.
        capabilities: unseen ? NOBODY_LOOKING : ON_THIS_MACHINE,
        draw: () => this.paint(),
        typed: () => this.looks.typed(),
        layout: () => this.window.layout(),
        due: () => this.looks.soonTick(),
        sawTasks: (tasks) => {
          // Focus can only be restored once there are panes to restore it to,
          // and only the first time: after that it is wherever you moved to.
          this.window.restoreFocus()
          void this.routes.learnHarnesses(tasks)
        },
        beat: (_tasks, moved) => {
          this.updates.beat()
          if (moved) this.draw() // a beat that found what the last did is not news
        },
        heard: (event) => this.news(event.urgency === 'blocking'),
        serversMoved: () => this.extensions.askAgain(),
        settings: {
          loadAccounts: () => void this.machine.loadAccountViews(),
          refreshModels: () => this.routes.refreshModels(),
          modelLevels: () => this.routes?.modelLevels() ?? {},
          lookAtWhatIsInstalled: () => void this.updates.lookAtWhatIsInstalled(),
          setupChanged: () => this.extensions.forgetSetup(),
          openSetup: (extension) => this.extensions.openSetup(extension),
          accountAction: (choice) => this.machine.accountAction(choice),
          updateAction: (choice) => this.updates.action(choice),
          openFile: (path) => this.files.openPlace({ path }),
          copy: (text) => this.toClipboard(text),
          holdSleep: () => this.awake.apply(),
        },
        agents: {
          prefill: (line) => this.keyboard.prefill(line),
          openChanges: (task) => this.files.openChanges(task),
          openPlace: (target) => this.files.openPlace(target),
          openLink: (url) => this.files.openLink(url),
          copyToClipboard: (text) => this.toClipboard(text),
          routes: () => this.routes,
          there: () => this.servers.there(),
        },
        projects: { rememberWindow: () => this.window.remember() },
        orchestrator: {
          anchored: (next) => this.screens.anchored(next),
          said: {
            ready: () => this.said.ready,
            awaiting: () => this.said.awaiting,
            handle: (said, files) => this.said.handle(said, files),
          },
          // `whose` too: a line that does not say whom it was said to is read by no orchestrator
          // where there are several, so its own person's words were refused as not theirs.
          remember: (said, at, whose) => this.keyboard.remember(said, at, whose),
          credentialProblem: (provider, runsAs) => this.machine.credentialProblem(provider, runsAs),
          machines: () => this.servers.machines(),
        },
        away: {
          copy: (text) => this.toClipboard(text),
          // A restart from the person's own phone ends what this window would.
          reloadStops: () => this.window.reloadStops(),
          reloadOwed: () => this.updates.facts().updates?.reload === true,
          // What the extensions keep in this window's foot, for the page's foot.
          foot: () => this.extensions?.strip() ?? [],
          // And what they keep down the side, as this window last asked them.
          lists: async () => this.extensions?.lists() ?? [],
          // The window itself, for a phone that draws its own copy of it.
          // What only a window has of the Desk's plain screens, asked when one is read.
          plain: {
            updates: {
              shown: () => this.updates.shown(),
              look: () => this.updates.lookAtWhatIsInstalled(),
              check: () => this.updates.askNow(),
              run: async (what) => this.updates.runNamed(what),
            },
            // A window with a screen answers through its Extensions subject.
            // An unseen one (`tade serve`) keeps the door it was handed as
            // AppOptions.plain, whose Connect answers a URL rather than opening
            // a browser nobody is sitting at.
            ...(unseen === null
              ? {
                  tools: {
                    shown: () => this.extensions.shownAway(),
                    turnOff: (kind, name, by) => this.extensions.turnOffAway(kind, name, by),
                    whole: (kind, name) => this.extensions.wholeAway(kind, name),
                    turnOn: (kind, name, by) => this.extensions.turnOnAway(kind, name, by),
                    remove: (name, was, by) => this.extensions.removeAway(name, was, by),
                    connect: async (name) => this.extensions.connectAway(name),
                  },
                }
              : {}),
            showChat: (id) => this.showTerminal(id),
          },
        },
        servers: { files: () => this.files },
      },
      // What the window would have drawn in the conversation, where nobody looks at it.
      unseen?.said ?? null,
    )
    this.wire = this.heart.wire
    this.looks = new Looks({
      look: () => this.look(),
      stopped: () => this.stopped,
      owe: () => this.tui.oweEcho(),
      slow: (startedAt) => slowLook(this.opts, this.state.panes.length, startedAt),
    })
    this.notes = new Notes(this.wire, {
      copy: (text) => copySaying(this.wire, text, (data) => this.terminal.write(data)),
    })
    // The heart's own, which the window draws and answers presses for.
    this.queue = this.heart.queue
    this.schedules = this.heart.schedules
    this.intake = this.heart.intake
    this.settings = this.heart.settings
    this.orchestrators = this.heart.orchestrators
    this.away = this.heart.away
    this.agents = this.heart.agents
    this.projects = this.heart.projects
    this.plans = new Plans(this.wire, { from: () => this.intake.factory().runFrom })
    // `o` on a document's card, and a press on a file of it, opens it as Documents does.
    this.heart.decisions.reads = (path) => this.files.openDocument(path)
    // A file said with words in a thread, pressed: as Documents opens one, a picture in its own app.
    this.heart.threads.opensFile = async (id) => {
      const path = await keptFiles(this.opts.home).path(id)
      if (path === null) throw new Error('That file is not kept here any more.')
      this.heart.decisions.reads?.(path)
    }
    this.search = new Search(this.wire, {
      settings: () => this.settings.rows(),
      copyLink: (of, server) => this.heart.links.copy(of, server),
      openFile: (path, line) => this.files.openFound(path, line),
      openFind: (id, query, index) => this.lanes.openFind(id, query, index),
      clicked: (target) => this.mouse.clicked(target),
      stopAgent: (task) => this.agents.stopAgent(task),
      openChanges: (task) => this.files.openChanges(task),
      openSettings: (category) => this.settings.open(category),
      showTerminal: (id) => this.lanes.showTerminal(id),
      quit: () => this.window.quit(),
      run: (action) => this.router.run(action),
      machines: () => this.servers.machines(),
      plans: () => this.plans.rows(),
      said: () => this.heart.saidReading,
      threads: () => this.heart.threads.shown(),
    })
    this.window = new Window(this.wire, {
      setTitle: (title) => this.terminal.setTitle(title),
      stop: () => this.stop(),
      turned: () => this.paint(),
      background: () => this.heart.background.endsWithTade(),
      machines: () => this.servers.machines(),
      waiting: () => this.heart.decisions.count(),
      waitingThere: (machines) => this.heart.decisions.countThere(machines),
      drafts: () => this.keyboard.drafts(),
    })
    this.machine = new Machine(this.wire, {
      reload: () => this.window.reload(),
      terminalSize: () => this.lanes.terminalSize(),
      showTerminal: (id) => this.lanes.showTerminal(id),
      onScreenWith: (flow) => this.screens.onScreenWith(flow),
      refreshModels: () => this.routes.refreshModels(),
      writeSetting: (path, value) => this.settings.write(path, value),
      useConfig: (config) => this.settings.use(config),
      restartOrchestrator: () => this.orchestrator.moveAccount(false),
    })
    this.updates = new Updates(this.wire, {
      reload: () => this.window.reload(),
      reloadNow: () => this.window.reloadNow(),
      reloadStops: () => this.window.reloadStops(),
      background: () => this.heart.background.endsWithTade(),
      arm: () => this.orchestrator.arm(),
      terminal: (name) => this.machine.watched(name),
      news: (said) => this.orchestrator.note(said),
      ownCode: () => ({
        changed: this.heart.ownCode.owed(),
        startedOn: this.heart.ownCode.startedOn(),
      }),
      ownNode: () => this.heart.ownNode.replaced(),
    })
    this.awake = new Awake(
      this.wire,
      { keep: (on) => this.settings.writeKey('agents.keep_awake', on || undefined, String(!on)) },
      opts.hold ?? caffeineHold(),
    )
    this.setupRest = new SetupRest(this.wire, {
      run: (action) => this.router.run(action),
      openSettings: (page) => this.settings.open(page),
    })
    this.images = new Images(this.wire, {
      soonTick: () => this.looks.soonTick(),
      answering: (id) => this.orchestrators.of(id).attached(),
    })
    this.servers = this.heart.servers
    this.said = new SaidTo(this.wire, {
      openTerminal: (name) => this.lanes.openTerminal(name),
      showTerminal: (id) => this.lanes.showTerminal(id),
      openFind: (id, query) => this.lanes.openFind(id, query),
    })
    // The `/` menu's skills: the orchestrator's for its line, an agent's for a line that goes to it.
    this.skills = new SlashSkills(this.wire, {
      at: (state) =>
        skillsAt(
          state,
          (where) =>
            where.startsWith('channel:')
              ? this.heart.whoseChannel(where)
              : this.heart.threads.whose(where),
          (thread) =>
            agentOfThread(thread, this.heart.threads.shown()?.fold.byKey.get(thread)?.agents),
        ),
      asks: async (at, said, typed) => {
        const channel = at.to === 'talk' ? (at.channel ?? null) : null
        if (at.thread === null && channel === null) return { at }
        const to = await this.heart.asksAsTyped(
          { thread: at.thread, channel },
          typed ?? { text: said, quoted: [] },
        )
        const [first] = to
        // A new agent has none of its own yet: the channel's orchestrator's are what it is given.
        if (first?.includes('/') && first !== NEW_AGENT)
          return { at: { to: 'agent', task: first, thread: at.thread }, to }
        const id = at.thread === null ? null : this.heart.threads.whose(at.thread)
        return {
          at: at.to === 'talk' || id === null ? at : { to: 'talk', id, thread: at.thread },
          to,
        }
      },
      read: (at, taken) =>
        at.to === 'agent'
          ? this.opts.client.agentSkills(at.task)
          : this.orchestrators.of(at.id).skills(taken),
      send: (at, said, skill, to) => {
        if (at.thread !== null)
          this.heart.sayInThreadWith(at.thread, said, { skill, ...(to ? { to } : {}) })
        else if (at.to === 'talk' && at.channel !== undefined)
          this.heart.sayInChannel(said, undefined, skill, to)
        else if (at.to === 'talk') this.orchestrators.of(at.id).sayWithSkill(said, skill)
      },
    })
    // The `@` picker's names: who can be asked where the line goes.
    this.mentions = new Mentions(this.wire, (at) => this.heart.askableAt(at))
    this.checks = new Checks(this.wire, {
      sections: () => this.extensions.lists(),
      callId: () => this.extensions.callId(),
      writeKey: (key, value, was) => this.settings.writeKey(key, value, was),
    })
    this.terminal = opts.terminal ?? (unseen ? unseenTerminal() : new ProcessTerminal())
    // Mouse reporting is on by default, which is what makes the window
    // clickable: events arrive at the component with coordinates local to it.
    // It asks for focus reports too, which `watch` reads; a resize is a look at once.
    this.repaint.watch(this.terminal, () => void this.looks.tick())
    this.tui = screenFor(this.terminal)
    this.screens = new Screens(this.wire, {
      terminal: this.terminal,
      suspend: () => this.tui.stop(),
      resume: () => this.tui.start(),
    })
    freeViewportKeys()
    this.keyboard = new Keyboard(this.wire, {
      tui: this.tui,
      size: () => this.room(),
      skin: this.lineSkin,
      stopped: () => this.stopped,
      stop: () => void this.stop(),
      panelInputs: () => this.router.panelInputs(),
      applyPanel: (outcome) => this.router.applyPanel(outcome),
      fromClipboard: (picture, type) => void this.images.paste(picture, type),
      askWhereImagesGo: (paths) => this.images.askWhere(paths),
      // The away view first, because its question has a sixty-second deadline
      // on it — opened on the device asking, never answering it unseen; with
      // nothing asking it hands the keys straight to the agents.
      decide: (allow, unseen) => void this.away.keyed(allow, unseen),
      offered: () => this.mouse.offered(),
      openSearch: () => this.search.open(),
      run: (action) => void this.router.run(action),
      interrupt: () => void (this.servers.interrupt() || this.front.interrupt()),
      quit: () => this.window.quit(),
      soonTick: () => this.looks.soonTick(),
      settle: () => this.mouse.settle(),
      reach: (area) => this.mouse.reach(area),
      toLane: (data, pasted) => this.lanes.toLane(data, pasted),
      litText: () => this.mouse.litText(),
      copy: (text) => copySpanSaying(this.wire, text, (data) => this.terminal.write(data)),
      act: (said, typed) => void this.router.act(said, typed),
      // What is typed in a channel's or a thread's own box is said there (`thread-talk.ts`).
      say: (said, typed) =>
        this.heart.sayInChannel(said, typed) || this.heart.sayInThread(said, typed)
          ? this.keyboard.recallable(said)
          : this.servers.say(said) || this.front.say(said),
      stopIn: (thread) => this.heart.stopTurnIn(thread),
      threads: () => this.heart.threads.shown() ?? undefined,
      skills: () => this.skills.shown(),
      mentioned: () => this.mentions.shown(),
    })
    this.lanes = new Lanes(this.wire, {
      size: () => this.room(),
      skin: this.skinNow,
      soonTick: () => this.looks.soonTick(),
      printed: () => this.looks.printed(),
      say: (said) => this.front.say(said),
      openThread: (thread) => this.router.run(`${THREADS_ACTIONS.thread}${thread}`),
    })
    this.extensions = new Extensions(this.wire, {
      size: () => this.faceRoom(),
      skin: this.skinNow,
      takeConfig: () => this.heart.takeConfig(),
      serverRemoval: (name) => this.settings.serverRemoval(name),
      removeServer: (name, was, by) =>
        this.settings.removeServer({ name, was, by, customOnly: true }),
      dateOf: (at) => this.window.dateOf(at),
      anchored: (next) => this.screens.anchored(next),
      openPlace: (target) => this.files.openPlace(target),
      openLink: (url) => this.files.openLink(url),
      reveal: (path, folder) => this.files.reveal(path, folder),
      watchCommand: (kind, line) => this.machine.watchCommand(kind, line),
      runWatched: (name, line) => this.machine.runWatched(name, line),
      news: (said) => this.orchestrator.note(said),
      watches: this.schedules,
      spoken: (text) => spokenLine(text),
    })
    this.routes = new Routes(this.wire, {
      size: () => this.room(),
      useConfig: (config) => this.settings.use(config),
      loadAccounts: () => this.machine.loadAccountViews(),
      chooseThinkerThinking: (level) => this.front.chooseThinking(level),
      thinkerModel: () => this.front.model(),
      credential: (provider) => this.machine.credential(provider),
      paidBy: (provider) => this.machine.paidBy(provider),
      accounts: () => this.machine.accounts,
      payRead: () => this.machine.payRead(),
      there: () => this.servers.there(),
    })
    this.files = new Files(this.wire, {
      size: () => this.faceRoom(),
      skin: this.skinNow,
      copy: (text) => copySaying(this.wire, text, (data) => this.terminal.write(data)),
      openSearch: (query) => this.search.open(query),
      onScreenWith: (flow) => this.screens.onScreenWith(flow),
      paneSize: () => this.lanes.paneSize(),
      applyPanel: (outcome) => this.router.applyPanel(outcome),
      selectedInFile: () => this.mouse.fileSelectionText(),
      copySelection: (text) => copySpanSaying(this.wire, text, (data) => this.terminal.write(data)),
      comment: (panel, choice) => this.comments.submit(panel, choice),
      linkTo: (task, name) => this.heart.links.here({ kind: 'document', task, name }),
      share: (task, document) => this.heart.links.share({ task, document, changes: false }),
      askedOn: (path) => this.heart.decisions.askedOn(path),
      answerOn: (asked, n) => this.heart.decisions.answerOn(asked, n),
    })
    this.comments = new Comments(this.wire, {
      shown: () => this.files.shown(),
      // Whoever's the change is answers it, in its own conversation.
      ask: (words, about, task) => {
        const id = this.orchestrators.idFor(task)
        this.orchestrators.show(id)
        return this.orchestrators.of(id).ask(words, about)
      },
      listening: (task) => this.orchestrators.about(task).started,
      remember: (words, task) =>
        this.keyboard.remember(
          words,
          undefined,
          this.orchestrators.whose(this.orchestrators.idFor(task)),
        ),
      // The door Send all on a page goes through, so both open a stopped agent alike.
      tell: (task, message) => this.agents.tellReopening(task, message, null),
      refused: (task) => sendRefused(this.wire, task),
      reopens: (task, verb) =>
        this.away
          .taskRows()
          .some(
            (row) =>
              row.id === task && row.can.some((one) => one.verb === verb && one.how === 'reopen'),
          ),
    })
    this.mouse = new Mouse(this.wire, {
      stopped: () => this.stopped,
      borrowed: () => this.screens.borrowed(),
      size: () => this.room(),
      write: (data) => this.terminal.write(data),
      pointerShapes: () => this.pointerShapes,
      remember: () => this.window.remember(),
      panelInputs: () => this.router.panelInputs(),
      applyPanel: (outcome) => this.router.applyPanel(outcome),
      openMenu: (subject, at) => this.router.openMenu(subject, at),
      run: (action, from) => void this.router.run(action, from),
      reslice: (area) => this.lanes.reslice(area),
      soonTick: () => this.looks.soonTick(),
      turnedInLane: (event) => this.lanes.turnedInLane(event),
      sideways: () => this.tui.turnedSideways(),
      selectTo: (line, x, extend, drag) => this.keyboard.selectTo(line, x, extend, drag),
      selectedOnLine: () => this.keyboard.selectedText(),
      clickedOn: (line, x, clicks) => this.keyboard.clickedOn(line, x, clicks),
      copySelection: (text) => copySpanSaying(this.wire, text, (data) => this.terminal.write(data)),
      resolvePath: (path) => this.files.resolvePath(path),
      openFile: (path, line) => this.files.openFile(path, line),
      openDocument: (path, line) => this.files.openDocument(path, line),
      openLink: (url) => void this.files.openLink(url),
      openChange: (task, path) => void this.files.openChange(task, path),
      openNote: (note) => this.notes.open(note),
      openAgent: () => void this.agents.openAgent(),
    })
    this.subjects = [
      this.window,
      this.lanes,
      this.keyboard,
      this.skills,
      this.mentions,
      this.files,
      this.agents,
      this.routes,
      this.checks,
      new Spend(this.wire),
      new Todos(this.wire),
      new Documents(this.wire, {
        read: (path) => this.files.openFile(path),
        show: (path) => void this.files.showInApp(path),
      }),
      this.plans,
      this.notes,
      this.schedules,
      this.queue,
      this.orchestrators,
      this.comments,
      this.extensions,
      this.search,
      this.settings,
      this.machine,
      this.updates,
      this.servers,
      newWhereFor(this.wire, {
        machines: () => this.servers.machines(),
        newHere: () => this.agents.newAgent(''),
        addThere: (machine, project, words) => this.servers.addOnServer(machine, project, words),
      }),
      this.projects,
      this.awake,
      this.setupRest,
      this.images,
      this.away,
      this.heart.decisions,
      this.heart.threads,
      this.heart.background,
      new NewThreads(this.wire, {
        threads: this.heart.threads,
        run: (action) => this.router.run(action),
        models: this.heart.threadModelDoors(),
      }),
      this.heart.links,
      this.heart.projectLinks,
    ]
    this.router = new Router(this.wire, {
      subjects: () => this.subjects,
      stop: () => this.stop(),
      openSettings: (category) => this.settings.open(category),
      onScreen: (name) => this.screens.onScreen(name),
      loadDiff: (task, path) => this.files.loadDiff(task, path),
      loadFileDiff: (path) => this.files.loadFileDiff(null, path),
      loadExtensionView: (panel) => this.extensions.refreshExtensionView(panel.extension, panel),
      searchOpened: () => this.search.opened(),
      lookAtWhatIsInstalled: () => void this.updates.lookAtWhatIsInstalled(),
      skills: () => this.skills.shown(),
      sendSkill: (said, typed) => this.skills.send(said, typed),
    })
    // An agent chosen from an orchestrator's `≡` opens its own menu there, as its row's would.
    this.orchestrators.todos = (id) => void this.router.run(`todos-of:${id}`)
    const documents = (of: string) => void this.router.run(`documents-of:${of}`)
    this.orchestrators.documents = documents
    this.projects.documents = documents
    this.orchestrators.agentMenu = (task) => {
      const at = this.wire.state.panel?.kind === 'menu' ? this.wire.state.panel.anchor : null
      this.router.openMenu(
        { kind: 'task', task },
        { x: (at?.col ?? 26) + 26, y: Math.max(0, (at?.row ?? 1) - 1) },
      )
    }
    this.heart.threads.run = (action) => this.router.run(action)
    this.heart.threads.beside = () => this.faceRoom().columns >= BESIDE
    this.closed = new Promise((resolve) => {
      this.settle = resolve
    })
  }

  /** Tade's own orchestrator: what is about Tade, the machine or everything is told to it. */
  private get orchestrator(): Orchestrator {
    return this.orchestrators.of(TADE)
  }

  /** The one whose conversation is in front, which what is typed goes to. */
  private get front(): Orchestrator {
    return this.orchestrators.front()
  }

  /** The state, which is the heart's: read and written through it, as every subject does. */
  private get state(): AppState {
    return this.heart.state
  }

  private set state(next: AppState) {
    this.heart.put(next)
  }

  /**
   * Open the window: on this terminal, or — `unseen` — on none at all, for a
   * machine nobody sits at (`tade serve`). Unseen, it is the same window
   * whole; it draws to a terminal that shows nothing (`unseenTerminal`), says nothing
   * out loud, and declares that nobody is looking (`NOBODY_LOOKING`).
   */
  static async start(opts: AppOptions, unseen: Unseen | null = null): Promise<App> {
    const app = new App(opts, unseen)
    await app.begin()
    return app
  }

  /**
   * Hand the window the orchestrator, once it has started.
   *
   * Said out loud in the strip rather than silently: until this happens, a sentence Tade's own
   * grammar does not recognise has nowhere to go, and knowing when that changed is the
   * difference between waiting and retyping.
   */
  attachThinker(thinker: Thinker, id?: string): void {
    this.heart.attachThinker(thinker, id)
  }

  /**
   * Write down the model the orchestrator ended up on when none was chosen, so it stays on it.
   * Otherwise the harness's default decides every start: whatever an agent last switched to.
   */
  keepThinkerModel(model: { provider?: string; id: string }, id?: string): void {
    this.heart.keepThinkerModel(model, id)
  }

  /**
   * The orchestrator switched its own model, because it was asked to: kept for
   * the next start and shown on its tab, without restarting what it is doing.
   */
  thinkerMovedTo(model: { provider: string; id: string }, said = ''): void {
    this.heart.thinkerMovedTo(model, said)
  }

  /**
   * The orchestrator could not be started, said where you would have waited for it — not
   * swallowed, which left a window that never answered anything and gave no reason.
   */
  thinkerFailed(reason: string, id?: string): void {
    this.heart.thinkerFailed(reason, id)
  }

  /** One of them goes on in another conversation (`Heart.thinkerApart`). */
  thinkerApart(id: string): void {
    this.heart.thinkerApart(id)
  }

  /** What extensions may ask of this window, once it exists to be asked. */
  useExtensionWorkbench(workbench: ExtensionWorkbench): void {
    this.heart.useExtensionWorkbench(workbench)
  }

  /**
   * Put a terminal in front, once the window knows about it. For whoever opened it elsewhere.
   * An agent in a thread is not one: it is read in Threads, and nothing takes you there unasked.
   */
  async showTerminal(id: string): Promise<void> {
    if (threadOfLane(id) === null) return this.lanes.showTerminal(id)
  }

  /** Put an agent in front of you: one an extension just started, say. */
  showTask(task: string): void {
    void this.heart.live?.refresh().then(() => {
      this.state = focusTask(this.state, task)
      this.draw()
    })
  }

  /**
   * Another face over the heart this window beats: the window drawn again on
   * `terminal`, at its size and from its own place in the window, sharing every
   * fact with this one and doing on its machine only what `capabilities` says.
   * This window keeps drawing as it was. Keys typed there go nowhere yet.
   * Painted in `skin`, its terminal's, where whoever made it declared one, and
   * otherwise in this window's, whichever that is by the frame (`faceSkin`).
   */
  attach(
    terminal: Terminal,
    face: { capabilities: FaceCapabilities; skin?: Skin },
  ): { readonly face: FaceScreen['face']; draw(): void; detach(): void } {
    if (this.stopped) throw new Error('the window has closed, so there is no heart to attach to')
    const screen = new FaceScreen({
      attach: (spec) => this.heart.attach(spec),
      subjects: () => this.subjects,
      terminal,
      skin: () => faceSkin(face.skin, this.skin),
      paint: (skin, fn) => {
        const was = this.painting
        this.painting = skin
        try {
          return fn()
        } finally {
          this.painting = was
        }
      },
      capabilities: face.capabilities,
    })
    const first = !this.looked()
    this.faces.add(screen)
    if (first) this.looks.soonTick()
    return {
      face: screen.face,
      draw: () => screen.draw(),
      detach: () => {
        this.faces.delete(screen)
        screen.stop()
      },
    }
  }

  /** Resolves when the window has been closed, with what it gave up waiting for or could not close. */
  wait(): Promise<Unclosed[]> {
    return this.closed
  }

  /** Whether the window is closing or closed, however that began. */
  get closing(): boolean {
    return this.stopped
  }

  /** What goes with the prompt of an agent the orchestrator starts: what you attached (`Images`). */
  handOff(task: string, id?: string): Promise<{ note: string; images: WorkerImageFile[] }> {
    return this.images.handOff(task, id)
  }

  async stop(): Promise<void> {
    if (this.stopped) return
    this.stopped = true
    if (this.timer) clearInterval(this.timer)
    this.window.stopTurning()
    this.looks.stop()
    this.mouse.letGo()
    this.lanes.stopWatching()
    this.images.stop()
    // The machine goes back to sleeping as it did, here rather than anywhere
    // later: the hold is Tade's for exactly as long as Tade is open.
    this.awake.release()
    this.window.remember()
    for (const face of this.faces) face.stop()
    this.faces.clear()
    this.release?.()
    if (this.pointerShapes) this.terminal.write(pointerSequence('default'))
    this.tui.stop()
    // Leave the terminal as it was found. The alternate screen is restored by the TUI, but whatever
    // was painted before it goes back is a half-window stranded in your scrollback.
    this.terminal.clearScreen()
    // Side by side, by one moment: a listener or a look that never answers is
    // named on the way out, never what keeps the prompt from coming back.
    const late = await closeBy(
      [
        // The away view, the status look and the links: the heart's, named as the window named them.
        ...this.heart.closes(),
      ],
      Date.now() + STOP_MS,
    )
    this.settle(late)
  }

  private async begin(): Promise<void> {
    this.window.restoreView()
    this.setupRest.recall()
    // Read once, in the background: nothing waits on the catalog but the list.
    void this.machine.loadAccounts()
    // What the last window found about updates, so the strip says it at once.
    void this.updates.recall()
    // The beat, and everything the heart runs on it: the projects, then the
    // status look on its clock, each answer handed to this face as well; the
    // agents that were working opened again, and the away view where it is on.
    // A local as well as the heart's: what the surface below closes over is never a maybe.
    const live = await this.heart.begin()
    this.extensions.readLinkers()
    this.extensions.watchExtensions()
    // Whatever the config says about sleep, made true of the machine.
    this.awake.apply()

    this.said.use(
      new Grammar({
        tade: this.opts.client,
        vocabulary: async () => vocabulary(live.tasks),
        status: async (scope) => this.orchestrators.spokenTo().describe(scope),
        worktreeOf: async (task) => live.worktreeOf(task),
        show: async (task) => this.orchestrators.spokenTo().show(task),
        openSettings: async () => this.settings.open(),
        brief: () => this.orchestrators.spokenTo().brief(),
        extension: (said) => this.extensions.heardByExtension(said),
        tasks: async () => knownTasks(live.tasks),
        history: async () => live.history,
        ask: (text, files) => this.orchestrators.spokenTo().ask(text, null, files),
        spoke: () => this.orchestrators.spokenTo().spoke(),
        terminals: this.said.terminals(),
        ...(this.opts.now ? { now: this.opts.now } : {}),
        // The agent you are typing at is who "it" is.
        focusedTask: () => ({ task: this.state.focused, lastInputAt: this.state.lastInputAt }),
        onTurn: (turn) => {
          const one = this.orchestrators.spokenTo()
          const wire = talkWire(this.wire, one.id)
          wire.put(setQuestion(addTurn(wire.state, turn, one.busy()), this.said.awaiting))
          this.draw()
        },
      }),
    )

    this.tui.addChild(
      this.mouse.component(
        // As this window's own face, always: pi-tui makes a frame a turn after
        // it was asked for, which may be a turn a phone's act started (`asOwn`).
        (width) =>
          this.heart.asOwn(() => {
            const frame = frameOf(
              this.subjects,
              { width, height: Math.max(6, this.terminal.rows), skin: this.skin },
              this.state.panel,
            )
            // The spinner's own clock, wound by what this frame shows turning.
            this.window.drew(frame)
            return { state: this.state, frame }
          }),
        () => this.now(),
      ),
    )
    this.release = this.tui.addInputListener((data) => this.keyboard.onInput(data))
    this.opts.takingScreen?.()
    this.tui.start()
    // Asked once the screen is reading input, which is where the answer comes
    // back; never waited on. Nobody's terminal is behind an unseen window.
    if (this.unseen === null)
      this.colours.ask(this.tui, (colours) => {
        this.skin = skinFor(this.skinFrom.env, this.skinFrom.tty, colours)
        this.draw()
      })
    void Promise.all([this.keyboard.load(), this.orchestrators.earlierOf().load()])
    const every = this.opts.frameMs ?? FRAME_MS
    // The beat timed against itself: a loop held up is said, whatever held it (`wire/lag.ts`).
    const lag = new Lag((stall) => stalled(this.opts, stall), every)
    this.timer = setInterval(() => {
      lag.beat(Date.now())
      void this.looks.tick()
    }, every)
    this.timer.unref?.()
    await this.looks.tick()
  }

  /** Read the lanes in front and draw what changed: what `Looks` runs, one at a time. */
  private async look(): Promise<void> {
    if (this.stopped) return
    this.agents.beats()
    this.agents.reopenStopped()
    this.extensions.askExtensions()
    this.images.look()
    this.heart.look()
    // Nothing can wipe a screen nobody has, so an unseen one is owed no repaint (`paint`).
    if (
      !this.stopped &&
      !this.screens.borrowed() &&
      this.looked() &&
      this.repaint.dueAt(this.now())
    )
      repaintScreen(this.tui, this.terminal)
    const at = await this.lanes.fitPane()
    this.window.titleHere()
    this.notices.look(
      this.state.panes,
      withoutHidden(this.servers.machines(), this.state.there).remotes,
      this.found.of({ live: this.heart.live, schedules: () => this.opts.client.schedules() }),
    )
    this.attend()
    // Side by side, and drawn once: neither screen waits behind the other's read.
    const [paneScreen, terminal] = this.looked()
      ? await Promise.all([this.lanes.readPane(at), this.lanes.captureTerminal()])
      : [false, false]
    // News: a lane drew something new, or a spinner turned.
    if (
      paneScreen ||
      terminal ||
      this.window.turned() ||
      this.heart.decisions.pulseMoved(this.now())
    )
      this.draw()
  }

  /**
   * The Inbox's call for your eye, once a look (`inboxAttention`): a pulse on
   * its tile, drawn from the frame, and — for what just arrived, the level at
   * `full` and the window behind something — a notification or the bell
   * (`inboxRing`). A window nobody sits at calls nobody.
   */
  private attend(): void {
    if (this.stopped || this.unseen !== null) return
    const window = this.opts.config.surfaces.window
    const away = this.repaint.away()
    const ring = this.heart.decisions.attend(
      this.state.side === 'decisions' && !away,
      window.inbox_attention,
    )
    for (const sequence of inboxRing(ring, {
      away,
      notifies: this.notifies && window.notify,
      macPosts: this.away.macPosts(),
    }))
      this.terminal.write(sequence)
  }

  /**
   * Whether anybody is looking at what this window reads. Nobody is at an unseen
   * one until another terminal draws it: read all the same, the agent
   * in front was programs run every second, for a frame nobody sees.
   */
  private looked(): boolean {
    return this.unseen === null || this.faces.size > 0
  }

  /** Start whatever queued work is ready, and say what is held. */
  advanceQueue(): Promise<string[]> {
    return this.heart.advanceQueue()
  }

  /** What the orchestrator's queue tools do, answered from this window. */
  queueTools(): QueueTools {
    return this.heart.queueTools()
  }

  /** What the orchestrator's settings and project tools do, from this window. */
  configTools(): SettingTools & ProjectTools {
    return this.heart.configTools()
  }

  /** What the orchestrator's watch tools do, answered from this window. */
  watchTools(): WatchTools {
    return this.heart.watchTools()
  }

  /** Every document tasks produced, as the Inbox lists them. */
  documents(): Promise<readonly Document[] | null> {
    return this.heart.documents()
  }

  /** Put away a stopped agent's Inbox item the person handed to this orchestrator. */
  dismissHanded(task: string, because: string, id: string): Promise<string> {
    return this.heart.dismissHanded(task, because, id)
  }

  /** Remove a batch of agents through the same hidden, parallel path as the window. */
  removeAgents(tasks: readonly string[]): Promise<readonly (string | null)[]> {
    return this.heart.removeAgents(tasks)
  }

  /**
   * What the orchestrator's update and reload tools do, from this window —
   * or, unseen, as a heart with no face answers them (`Heart.updateTools`):
   * nobody is there to watch an update run or to see what a reload would stop.
   */
  updateTools(): UpdateTools {
    return this.unseen ? this.heart.updateTools() : this.updates.tools()
  }

  /**
   * What the app that started this Tade may ask of it (`tade serve --parent`):
   * where it answers, to be let in by its key, and the orchestrator's sign-in.
   */
  forParent(): Pick<Away, 'whereHere' | 'letInParent' | 'signInParent'> {
    return this.away
  }

  /** What the `ToolHost` asks at every call. `Away.arming` has the argument. */
  awayTools(): Arming {
    return this.heart.awayTools()
  }

  /** What the orchestrator's `tade_machines` and `tade_env_move` do. */
  inventoryTools(): InventoryTools {
    return this.heart.inventoryTools()
  }

  /** What the orchestrator's `tade_thread` does. */
  threadTools(): ThreadTools {
    return this.heart.threadTools()
  }

  /** What the orchestrator's `tade_background` does. */
  backgroundTools(): BackgroundTools {
    return this.heart.backgroundTools()
  }

  /** What the orchestrator's linked-server tools do. */
  serverTools(): ServerTools {
    return this.heart.serverTools()
  }

  /** Ask every face for a frame: this window's, and each attached one (`Heart.draw`). */
  private draw(): void {
    this.heart.draw()
  }

  /**
   * Ask this window's own terminal for a frame — never an unseen one's while
   * nobody looks (`looked`). Its frame goes nowhere, and making one lays out the
   * whole window: the conversation alone, wrapped again every frame, was most
   * of what a resting `tade serve` spent. With a face attached it draws again,
   * because its frame is what winds the spinner's clock (`Window.drew`).
   */
  private paint(): void {
    if (!this.stopped && !this.screens.borrowed() && this.looked()) this.tui.requestRender()
  }

  /** A frame for news on this window's own terminal (`requestNews`), held to the same rule as `paint`. */
  private news(blocking = false): void {
    if (this.looked()) this.tui.requestNews(blocking)
  }

  /** How big the terminal is, which is how big everything drawn in it may be. */
  private room(): { columns: number; rows: number } {
    return { columns: this.terminal.columns, rows: this.terminal.rows }
  }

  /**
   * How big the face being served draws: a phone's size while one is served
   * (`Heart.room`), this terminal's otherwise. What a subject lays out to a
   * size inside a frame — a file's body, a diff's, the Extensions panel — is
   * asked this, so a phone's panel folds at the phone's width.
   */
  private faceRoom(): { columns: number; rows: number } {
    return this.heart.room() ?? this.room()
  }

  private now(): number {
    return this.opts.now?.() ?? Date.now()
  }

  /**
   * Put text on the clipboard without saying so — for the copies that say it
   * themselves (a setting, a task's branch, an away link) — through the same
   * `clipboard.write` the said ones use, so a suite never reaches pbcopy.
   */
  private toClipboard(text: string): Promise<boolean> {
    return (this.opts.clipboard?.write ?? copyText)(text, (data) => this.terminal.write(data))
  }
}
