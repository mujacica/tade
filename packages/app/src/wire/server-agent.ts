import { randomBytes } from 'node:crypto'
import type { TaskSize } from '@tade/core'
import { attachedFrom, attachedTo } from '@tade/workbench/attached'
import type { Frame } from '../frame.ts'
import { schedulesOf } from '../machine-there.ts'
import {
  elsewhereOf,
  type Machine,
  type MachineLink,
  type Machines,
  type Place,
  placeIn,
  type RemoteAgent,
  type RemoteProject,
  type RemoteScreen,
  withoutHidden,
} from '../machines.ts'
import { doneTasks, leaveLine, notice, type ScheduleView, showQueue } from '../model.ts'
import type { MenuItem } from '../panels/menu/state.ts'
import { closeDonePanel, confirmRemovePanel, promptPanel } from '../panels/small/state.ts'
import { QUEUE_SCOPES } from '../queue-view.ts'
import {
  type HistoryHeld,
  type HistoryPage,
  joined,
  olderQuery,
  pageOf,
  withNewest,
  withOlder,
} from '../server-history.ts'
import { notSentThere, type PlaceRead, type ServerTerminal } from '../servers.ts'
import { orchestratorTabOf } from '../talk-tab.ts'
import {
  paneOf,
  queuedOf,
  refOf,
  scheduleThere,
  there,
  thereItems,
  thereScheduleItems,
  type WaitingThere,
  waitingThere,
} from '../there.ts'
import {
  type Actions,
  flash,
  notify,
  type Prompts,
  type Subject,
  type Wiring,
  why,
} from './context.ts'
import type { ServerPress } from './server-acts.ts'
import { ServerTerminals } from './server-terminals.ts'
import { askStartSize } from './start-size.ts'

// An agent on a linked Tade Server, opened from this window: looked at, typed
// into, told something, and stopped, parked or started — every one of them
// that server's own verb, asked over `tade/1`.
//
// **Looking at one is its lane, as here.** An agent there opens on a terminal
// here, in a lane of this machine's, to its lane there — the command is `tade
// server attach` over `tade/1` (`serverTerminal`), kept and run again by
// `server-terminals.ts` — so its pane draws what its harness draws, through
// the same lane view as an agent here. Until that terminal runs, or where
// that server has no terminals (no node holds its lanes), where enter is the
// line that steers it, the pane draws its history there — the newest page of
// its own record (`serverHistory`, the `work` read), as a local agent's is —
// and only where that has nothing, the words said to it on the server's
// surfaces (`serverScreen`). It scrolls back as a local agent's does: the
// pages read are held together by their events' numbers
// (`server-history.ts`), the newest asked again every `HISTORY_EVERY_MS` and
// what an agent did past a page meanwhile read back so nothing is skipped,
// and the wheel at the top reads the page before (`remote-earlier`). The
// `tasks` stream never carries an agent's own words, so drawing it alone
// showed a working agent as having said nothing (25 Dec 2026). Drawing the conversation in place of its terminal showed an
// agent's opening as raw markdown with nothing after it (13 Dec 2026).
//
// **Everything else is a verb** (`ServerSource.act`): an agent's menu, a
// sentence steered to it, with the `was` the server last sent for that task
// and its `rev`, so a press against a screen that is out of date is that
// server saying so rather than doing the wrong thing. A note about its project
// is the away view's `note` verb (`serverNote`); a press about its queued work,
// schedules or checks is the away view's own verb (`retell`, `clock`, `timer`,
// `check`) with the `was` the server's look sent (`serverPress`); and what it
// sends nothing of — an agent's thinking or harness — is refused in words
// (`notSentThere`).

/** How often the history of the agent there in front is asked again while no terminal is it. */
export const HISTORY_EVERY_MS = 5_000

/** The most pages read back at once to meet what is held: past them, the newest starts again. */
const GAP_PAGES = 10

/** What looking at, typing into and acting on an agent on a server needs. */
export interface ServerAgentDeps {
  /** The machines as folded now: the linked servers. */
  machines(): Machines
  /**
   * An agent on a linked server as its pane draws it with no terminal here: its
   * history there as `read` (`agentScreen`), else the words said to it on that
   * server's surfaces. Null where it is no server.
   */
  serverScreen(machine: string, task: string, read: PlaceRead | null): RemoteScreen | null
  /**
   * Its history there (`ServerSource.read`'s `work`): the newest page, or the
   * page `query` asks for (`olderQuery`); what that server answered, never
   * thrown. Null where nothing here reads one.
   */
  serverHistory?(machine: string, task: string, query?: string): Promise<PlaceRead> | null
  /** One verb asked of a linked server (`server-acts.ts`): what it answered, or thrown with why. */
  serverAct(machine: string, verb: string, body: Record<string, unknown>): Promise<string>
  /**
   * A press about a linked server's queued work, schedules or checks
   * (`pressOnServer`), with the `was` its newest look sent: what it answered,
   * or thrown with why.
   */
  serverPress(machine: string, press: ServerPress): Promise<string>
  /** A note about a project on a linked server (`noteOnServer`): what it answered, or thrown with why. */
  serverNote(machine: string, project: string, words: string): Promise<string>
  /** How a lane on a linked server is a terminal here, or why not: null where it is no server. */
  serverTerminal(machine: string, lane: string): ServerTerminal | string | null
  /** Its address at that server's own, on the clipboard and said (`wire/links.ts`). */
  copyLink?(machine: string, task: string): Promise<void>
}

/**
 * What every subject that answers a press on a row hands a row of a server's
 * to (`there.ts`'s ids): the agent's, the queue's and the schedules' own
 * handlers ask `refOf` and come here, so a row there answers every control a
 * row here has — or says, in words, why one cannot cross.
 */
export interface ThereDoor {
  /** What its menu is called. */
  title(id: string): string
  /** Its menu: an agent's or queued work's, as here (`thereItems`). */
  taskItems(id: string): readonly MenuItem[]
  /** An item of that menu, or a control on its row (`queue-start`, `remove`…), carried there. */
  fromTaskMenu(id: string, item: string, size?: TaskSize): Promise<void>
  /**
   * Pressed: looked at, as an agent here is focused by a press. `toggle` is
   * false for an opener that has already moved the whole selection to it.
   */
  look(id: string, toggle?: boolean): void
  /** Its agents that want you, as the top row counts them: where `! N waiting` goes after those here. */
  waiting(): readonly WaitingThere[]
  /** Removed there, once asked: an error to put back in the panel, or null. */
  remove(id: string, checking?: (said: string) => void): Promise<string | null>
  /** Renamed there (`rename-agent`'s prompt). */
  rename(id: string, title: string): Promise<string>
  /** Told what to do when it starts, there (`queue-retell`'s prompt). */
  retell(id: string, prompt: string): Promise<string>
  /** A press about an agent there a server sends nothing of (`worker/thinking`…): refused, said in the strip. */
  pressThere(id: string, method: string, params: Record<string, unknown>): Promise<void>
  /** A schedule there, as this machine's views are, or null where it has gone. */
  schedule(id: string): ScheduleView | null
  /** Its menu. */
  scheduleItems(id: string): readonly MenuItem[]
  /** A change to it — open, run, pause, resume, rename, remove — carried there. */
  onSchedule(id: string, change: string): Promise<void>
  /** Renamed there (`rename-schedule`'s prompt). */
  renameSchedule(id: string, name: string): Promise<string>
}

/** The agent being looked at, with the server it is on, as the frame has them now. */
interface Looked {
  place: Place & { agent: string }
  machine: Machine
  agent: RemoteAgent | null
}

export class ServerAgents implements Subject, ThereDoor {
  private readonly wire: Wiring
  private readonly deps: ServerAgentDeps
  /** The terminals here that are lanes on a server. */
  private readonly terminals: ServerTerminals
  /** The agents there a terminal here is being opened to, by server and task, and where each goes once it runs. */
  private readonly opening = new Map<string, { put: (id: string) => void }>()
  /**
   * The history of the agent there in front, by server and task: the pages
   * read of it held together, or — where nothing was a page — what the last
   * read said, so the pane says why.
   */
  private history: { key: string; held: HistoryHeld | null; read: PlaceRead } | null = null
  /** What history was last asked for, and when. */
  private historyAsked: { key: string; at: number } | null = null
  private historyAsking = false
  /** An older page being read in, for that key. */
  private olderAsking: string | null = null

  constructor(wire: Wiring, deps: ServerAgentDeps) {
    this.wire = wire
    this.deps = deps
    this.terminals = new ServerTerminals(wire, { server: deps.serverTerminal })
  }

  facts(): Partial<Frame> {
    const looked = this.looked()
    if (looked === null) return {}
    const machine = looked.machine.name
    const task = looked.place.agent
    // Its history is asked only while no terminal here is drawn in its place.
    const place = looked.place
    if (place.lane === undefined && place.tab === undefined && looked.machine.link === 'live') {
      this.askHistory(machine, task)
    }
    const key = `${machine}\0${task}`
    const history = this.history?.key === key ? this.history : null
    const read = history === null ? null : (history.held?.read ?? history.read)
    const served = this.deps.serverScreen(machine, task, read)
    return served === null ? {} : { remoteScreen: served }
  }

  /**
   * Its history there asked for, one ask at a time: at once when another agent
   * is looked at, and again every `HISTORY_EVERY_MS` while the same one is.
   * A read that failed is kept as what it said, so the pane says why.
   */
  private askHistory(machine: string, task: string): void {
    const key = `${machine}\0${task}`
    const now = this.wire.now()
    if (this.historyAsking) return
    if (this.historyAsked?.key === key && now - this.historyAsked.at < HISTORY_EVERY_MS) return
    const asking = this.deps.serverHistory?.(machine, task) ?? null
    this.historyAsked = { key, at: now }
    if (asking === null) return
    this.historyAsking = true
    this.newest(machine, task, key, asking)
      .catch((err: unknown) => this.keep(key, null, { body: null, refused: why(err) }))
      .finally(() => {
        this.historyAsking = false
        this.wire.draw()
      })
  }

  /**
   * The newest page, put with what is held of that agent (`withNewest`): where
   * the agent did more than a page since, what is between is read back page
   * by page until the two meet — and past `GAP_PAGES`, the newest starts
   * again, never drawn as if it touched what is held.
   */
  private async newest(
    machine: string,
    task: string,
    key: string,
    asking: Promise<PlaceRead>,
  ): Promise<void> {
    const read = await asking
    let page = pageOf(read.body)
    // Not a page: what it said, unless a history is already held, which stands.
    if (page === null) return this.keep(key, null, read)
    for (let pages = 0; ; pages++) {
      const was = this.history?.key === key ? this.history.held : null
      const { held, gap } = withNewest(was, page)
      if (gap === null) return this.keep(key, held, read)
      const older = pages < GAP_PAGES ? await this.older(machine, task, page.record, gap) : null
      if (older === null) return this.keep(key, withNewest(null, page).held, read)
      page = joined(older, page)
    }
  }

  /** The page before `earlier` in `record`, or null where it was none. */
  private async older(
    machine: string,
    task: string,
    record: string,
    earlier: number,
  ): Promise<HistoryPage | null> {
    const asking = this.deps.serverHistory?.(machine, task, olderQuery(record, earlier)) ?? null
    if (asking === null) return null
    return pageOf((await asking).body)
  }

  /**
   * What a read came to, kept for its key: pages held, or what was said where
   * none was a page — which never takes the place of a history held of the
   * same agent, so a read that failed leaves what was read standing.
   */
  private keep(key: string, held: HistoryHeld | null, read: PlaceRead): void {
    const was = this.history?.key === key ? this.history : null
    if (held === null && was?.held) return
    this.history = { key, held, read }
  }

  /**
   * The wheel at the top of the history of the agent there in front: the page
   * before what is held read in above it (`withOlder`), one at a time, and
   * nothing where it is all held or a terminal here is drawn in its place.
   */
  private async earlier(): Promise<void> {
    const looked = this.looked()
    if (looked === null || looked.place.lane !== undefined || looked.place.tab !== undefined) return
    const machine = looked.machine.name
    const task = looked.place.agent
    const key = `${machine}\0${task}`
    const held = this.history?.key === key ? this.history.held : null
    if (held === null || held.earlier === null || this.olderAsking === key) return
    this.olderAsking = key
    try {
      const page = await this.older(machine, task, held.record, held.earlier)
      const now = this.history?.key === key ? this.history : null
      if (page === null || now?.held == null) return
      const more = withOlder(now.held, page)
      if (more !== now.held) this.history = { ...now, held: more }
    } catch (err) {
      notify(this.wire, `${task} on ${machine}: its older history was not read (${why(err)})`)
    } finally {
      if (this.olderAsking === key) this.olderAsking = null
      this.wire.draw()
    }
  }

  /** How a linked server's link stands moved: a terminal to it that lost its link may be run again. */
  serverMoved(name: string, link: MachineLink): void {
    this.terminals.serverMoved(name, link)
  }

  actions(): Actions {
    return {
      // A row of an agent there, pressed: looked at, as a row here is focused,
      // and opened where its lane runs, as a row here is opened by a click.
      'remote-look:': (task) => this.look(task),
      // A tab of an agent there's pane: its own lane, or another of its lanes.
      'remote-lane:': (said) => {
        const [task = '', lane = ''] = said.split('\0')
        return this.lane(task, lane)
      },
      // Its ACTIONS tab: its checkout's checks, as the server's look said them.
      'remote-actions:': (task) => this.actionsTab(task),
      'remote-attach': () => this.attach(),
      // The wheel at the top of its history there: the page before, read in.
      'remote-earlier': () => this.earlier(),
    }
  }

  /**
   * What the side and the pane's controls do while you stand in a project
   * there: the same controls as here, done to that project on that server — a
   * new agent, a note, the finished ones closed, how much of the queue is
   * shown — and what a server has no way to do said rather than done here.
   */
  elsewhere(): Actions {
    const place = elsewhereOf(this.wire.state)
    if (place === null) return {}
    const { machine, project } = place
    return {
      'new-agent-where': () => {
        this.wire.put({
          ...this.wire.state,
          panel: {
            ...promptPanel('new-there', `New agent on ${machine} in ${project}`, 'For'),
            target: `${machine}\0${project}`,
          },
        })
        this.wire.draw()
      },
      'add-note': () => {
        this.wire.put({
          ...this.wire.state,
          panel: {
            ...promptPanel('note-there', 'New note', `NOTE ABOUT ${project.toUpperCase()}`),
            target: `${machine}\0${project}`,
          },
        })
        this.wire.draw()
      },
      // Never this machine's own shell, in its own project, for a press made there.
      'new-shell': () =>
        this.say(`${machine} opens no shell here: open one of its agents' terminals with enter`),
      'close-done': () => {
        const found = placeIn(this.deps.machines(), place)
        const projected = found?.project
        const panes = projected
          ? projected.agents.map((agent) =>
              agent.queued ? queuedOf(agent, projected) : paneOf(agent, projected),
            )
          : []
        const done = doneTasks({ ...this.wire.state, panes: [...panes], project })
        this.wire.put(
          done.length === 0
            ? notice(
                this.wire.state,
                `no agent in ${project} on ${machine} has finished yet`,
                this.wire.now(),
              )
            : {
                ...this.wire.state,
                panel: closeDonePanel(done.map((pane) => there(machine, pane.task))),
              },
        )
        this.wire.draw()
      },
      // How much of its queue is shown is this window's to remember, for the project there.
      'queue-scope:': (name) => {
        const scope = QUEUE_SCOPES.find((one) => one === name)
        const state = this.wire.state
        if (scope) {
          const shown = showQueue({ ...state, project }, { scope })
          this.wire.put({ ...shown, project: state.project })
        }
        this.wire.draw()
      },
      // Its ACTIONS tab's Run checks: the server's own `check`, as its look said them.
      'checks-run:': (id) => this.checksThere(id),
    }
  }

  prompts(): Prompts {
    return {
      'note-there': async (panel, text) => {
        const [machine = '', project = ''] = (panel.target ?? '').split('\0')
        if (text === '') throw new Error('say what to note')
        const said = await this.deps.serverNote(machine, project, text)
        this.wire.put({ ...this.wire.state, panel: null })
        flash(this.wire, said)
        this.wire.draw()
      },
      // A sentence for an agent on a linked server: its `steer`, asked there.
      'steer-there': async (panel, text) => {
        const [machine = '', task = ''] = (panel.target ?? '').split('\0')
        if (text.trim() === '') throw new Error(`say something to ${task}`)
        const said = await this.carryTo(there(machine, task), 'steer', { said: text })
        this.wire.put({ ...this.wire.state, panel: null })
        flash(this.wire, said)
        this.wire.draw()
      },
    }
  }

  // ── The door every row of a server's comes through ──────────────────────

  waiting(): readonly WaitingThere[] {
    // Less what is hidden here, as the top row draws them (`Servers.facts`).
    return waitingThere(withoutHidden(this.deps.machines(), this.wire.state.there))
  }

  title(id: string): string {
    const found = this.found(id)
    return found?.agent ? (found.agent.title ?? found.agent.name) : refOf(id).id
  }

  taskItems(id: string): readonly MenuItem[] {
    const found = this.found(id)
    if (found?.agent == null || found.project === null) return []
    return thereItems(found.agent, found.project, found.machine)
  }

  look(id: string, toggle = true): void {
    const place = elsewhereOf(this.wire.state)
    const task = refOf(id).id
    if (place === null || task === '') return
    // Pressed again, it is let go of: the project there as it was, which is the
    // only other thing that pane draws. An opener from elsewhere has already
    // selected the agent, and says `toggle: false` so it is not let go at once.
    const agent = toggle && place.agent === task ? undefined : task
    // A terminal here already that is it: its lane, live, in the pane.
    const open = agent ? attachedTo(this.wire.opts.client.lanes(), place.machine, agent) : null
    this.wire.put({
      ...this.wire.state,
      schedule: null,
      paneScroll: 0,
      elsewhere: {
        ...withoutAgent(place),
        ...(agent ? { agent } : {}),
        ...(open ? { lane: open.id } : {}),
      },
    })
    if (open !== null) {
      this.inPane(open.id)
      return
    }
    this.wire.draw()
    // And its lane opened, as a local agent's pane is its lane: what it draws,
    // live, not what was said to it. Its conversation is drawn only until the
    // terminal runs, or where that server has no terminal for it.
    if (agent === undefined) return
    const how = this.deps.serverTerminal(place.machine, `${agent}/agent`)
    if (how !== null && typeof how !== 'string') {
      void this.openThere(place.machine, agent, (id) => this.inPane(id, { keyboard: false }))
    }
  }

  /**
   * Its ACTIONS tab pressed: shown in the pane, as here (`viewActions`), kept
   * under its id carried to that server.
   */
  private actionsTab(id: string): void {
    const place = elsewhereOf(this.wire.state)
    const { machine, id: task } = refOf(id)
    if (place === null || place.machine !== machine || place.agent !== task) return
    const state = this.wire.state
    this.wire.put({
      ...state,
      paneTab: { ...state.paneTab, [id]: 'actions' },
      actionsScroll: 0,
    })
    this.wire.draw()
  }

  /**
   * A tab of the agent there's pane pressed: its own lane brought back in
   * front — opened where it is not yet — or another of its lanes, a terminal
   * here to that lane there, put in the pane under its tab (`Place.tab`), as a
   * press on a shell's tab here shows it there.
   */
  private async lane(id: string, lane: string): Promise<void> {
    const place = elsewhereOf(this.wire.state)
    const { machine, id: task } = refOf(id)
    if (place === null || machine === null || place.machine !== machine) return
    if (place.agent !== task) return this.look(id)
    const state = this.wire.state
    const { [id]: _actions, ...paneTab } = state.paneTab
    if (!lane.startsWith(`${task}/`)) {
      this.wire.put({ ...state, paneTab, elsewhere: withoutTab(place) })
      this.wire.draw()
      return
    }
    this.wire.put({ ...state, paneTab })
    const open = attachedTo(this.wire.opts.client.lanes(), machine, lane)
    if (open !== null) return this.inTab(task, lane, open.id)
    await this.openThere(machine, lane, (opened) => this.inTab(task, lane, opened))
  }

  /**
   * A terminal here that is another lane of the agent there in front, put in
   * the pane under that lane's tab — only while that agent is still in front.
   */
  private inTab(task: string, lane: string, id: string): void {
    const place = elsewhereOf(this.wire.state)
    if (place?.agent !== task) return
    this.wire.live?.tabsNow()
    const state = this.wire.state
    this.wire.put({
      ...leaveLine(state),
      elsewhere: { ...place, tab: { there: lane, lane: id } },
      keyboard: 'pane',
      paneScroll: 0,
      ...(state.bottom === id ? { bottom: orchestratorTabOf(state.machine) } : {}),
    })
    this.wire.draw()
  }

  /**
   * Run checks on its ACTIONS tab: the server's own `check` for the project,
   * with the `was` its look sent — said at once, since a suite takes minutes,
   * and again with what it came to.
   */
  private async checksThere(id: string): Promise<void> {
    const { machine, id: task } = refOf(id)
    if (machine === null) return
    const project = task.split('/')[0] ?? task
    flash(this.wire, `running ${project}'s checks on ${machine}`)
    this.wire.draw()
    try {
      flash(this.wire, await this.deps.serverPress(machine, { kind: 'checks', project }))
    } catch (err) {
      notify(this.wire, why(err))
    }
    this.wire.draw()
  }

  async fromTaskMenu(id: string, item: string, size?: TaskSize): Promise<void> {
    const found = this.found(id)
    if (found?.agent == null) return this.say(`${refOf(id).id} is not there any more`)
    const { machine, agent } = found
    // The same menu, so an item that cannot be done is off and never pressed;
    // a control on the row is checked here against the same rule.
    const off = this.taskItems(id).find((one) => one.id === item)?.off
    if (off) return this.say(`${agent.title ?? agent.name}: ${off}`)
    const name = agent.title ?? agent.name
    switch (item) {
      case 'open':
        if (elsewhereOf(this.wire.state)?.agent !== agent.id) this.look(id)
        return
      case 'start':
      case 'queue-start': {
        const offer = agent.startSizes
        if (size === undefined && offer !== undefined) {
          askStartSize(this.wire, { for: 'agent', id }, offer.choices, offer.current)
          return
        }
        if (size !== undefined && !offer?.choices.some((one) => one.size === size)) {
          return this.say(`${name} on ${machine.name} no longer offers that start`)
        }
        return this.on(id, agent.queued ? 'queue' : 'start', {
          ...(agent.queued ? { change: 'start' } : {}),
          ...(size === undefined ? {} : { size }),
        })
      }
      case 'stop':
        return this.on(id, 'stop', { confirm: true })
      // `tade/1`'s own: `start` in a new conversation, and `budget` past the call cap.
      case 'fresh':
        return this.on(id, 'start', { fresh: true })
      case 'calls':
        return this.on(id, 'budget', { calls: true })
      case 'mark-done':
        return this.on(id, 'done', { confirm: true })
      case 'park':
        return this.on(id, 'park', { parked: !(agent.parked || agent.mark === 'parked') })
      case 'rename':
        return this.prompt(
          promptPanel('rename-agent', `Rename ${name} on ${machine.name}`, 'NAME', name),
          id,
        )
      case 'remove':
      case 'queue-remove':
        this.wire.put({ ...this.wire.state, panel: confirmRemovePanel(id) })
        this.wire.draw()
        return
      case 'copy-link':
        return this.deps.copyLink?.(machine.name, refOf(id).id)
      case 'queue-retell':
        return this.prompt(
          // Its words where that server said them, to be changed rather than typed again.
          promptPanel(
            'queue-retell',
            `What ${name} is told on ${machine.name}`,
            'PROMPT',
            agent.told?.words ?? '',
          ),
          id,
        )
      default:
        if (item.startsWith('queue-')) return this.on(id, 'queue', { change: item.slice(6) })
        return this.say(`${name} on ${machine.name}: ${item} is not something done from here`)
    }
  }

  async remove(id: string): Promise<string | null> {
    try {
      flash(this.wire, await this.carryTo(id, 'remove', { confirm: true }))
      this.wire.draw()
      return null
    } catch (err) {
      return why(err)
    }
  }

  rename(id: string, title: string): Promise<string> {
    return this.carryTo(id, 'rename', { title })
  }

  retell(id: string, prompt: string): Promise<string> {
    const { machine, id: task } = refOf(id)
    return this.deps.serverPress(machine ?? '', { kind: 'retell', task, words: prompt })
  }

  schedule(id: string): ScheduleView | null {
    const { machine } = refOf(id)
    const found = this.deps.machines().remotes.find((one) => one.name === machine)
    if (!found) return null
    const all = schedulesOf(found.detail).map((one) => scheduleThere(one, found.name))
    return all.find((one) => one.id === id) ?? null
  }

  scheduleItems(id: string): readonly MenuItem[] {
    const one = this.schedule(id)
    const machine = this.deps.machines().remotes.find((each) => each.name === refOf(id).machine)
    if (!one || !machine) return []
    const said = schedulesOf(machine.detail).find((each) => there(machine.name, each.id) === id)
    return thereScheduleItems(one, machine, said?.loud)
  }

  async onSchedule(id: string, change: string): Promise<void> {
    const one = this.schedule(id)
    const { machine, id: schedule } = refOf(id)
    if (one === null || machine === null) return this.say(`${schedule} is not there any more`)
    if (change === 'open') {
      const place = elsewhereOf(this.wire.state)
      this.wire.put({
        ...this.wire.state,
        schedule: id,
        ...(place ? { elsewhere: withoutAgent(place) } : {}),
      })
      this.wire.draw()
      return
    }
    const off = this.scheduleItems(id).find((item) => item.id === `schedule-${change}`)?.off
    if (off) return this.say(`${one.name}: ${off}`)
    if (change === 'rename') {
      return this.prompt(
        promptPanel('rename-schedule', `Rename ${one.name} on ${machine}`, 'NAME', one.name),
        id,
      )
    }
    // Run now is the queue's `start` of a schedule there, as it is here.
    const asked = change === 'start' ? 'run' : change
    if (
      asked !== 'pause' &&
      asked !== 'resume' &&
      asked !== 'run' &&
      asked !== 'remove' &&
      asked !== 'loud' &&
      asked !== 'quiet'
    ) {
      return this.say(`${one.name} on ${machine}: ${change} is not something done from here`)
    }
    try {
      flash(
        this.wire,
        await this.deps.serverPress(machine, { kind: 'schedule', schedule, change: asked }),
      )
    } catch (err) {
      notify(this.wire, why(err))
    }
    this.wire.draw()
  }

  renameSchedule(id: string, name: string): Promise<string> {
    const { machine, id: schedule } = refOf(id)
    return this.deps.serverPress(machine ?? '', {
      kind: 'schedule',
      schedule,
      change: 'rename',
      name,
    })
  }

  async pressThere(id: string, method: string): Promise<void> {
    const { machine } = refOf(id)
    notify(this.wire, `${machine ?? 'that server'}: ${notSentThere(sentOf(method))}`)
    this.wire.draw()
  }

  /** The server, its project and the agent an id there names, as the frame has them now. */
  private found(id: string): {
    machine: Machine
    project: RemoteProject | null
    agent: RemoteAgent | null
  } | null {
    const { machine: name, id: task } = refOf(id)
    const machine = this.deps.machines().remotes.find((one) => one.name === name)
    if (!machine) return null
    for (const project of machine.projects) {
      const agent = project.agents.find((one) => one.id === task)
      if (agent) return { machine, project, agent }
    }
    return { machine, project: null, agent: null }
  }

  /** One verb on an agent there, said in the strip however it went. */
  private async on(id: string, verb: string, extra: Record<string, unknown>): Promise<void> {
    try {
      flash(this.wire, await this.carryTo(id, verb, extra))
    } catch (err) {
      notify(this.wire, why(err))
    }
    this.wire.draw()
  }

  /** A one-line panel about something there: its id is the panel's target. */
  private prompt(panel: ReturnType<typeof promptPanel>, id: string): void {
    this.wire.put({ ...this.wire.state, panel: { ...panel, target: id } })
    this.wire.draw()
  }

  /** What is being looked at, or null: an agent on a server, as the frame has it now. */
  private looked(): Looked | null {
    const place = elsewhereOf(this.wire.state)
    if (place?.agent === undefined) return null
    const found = placeIn(this.deps.machines(), place)
    if (found === null) return null
    const agent = found.project?.agents.find((one) => one.id === place.agent) ?? null
    return { place: { ...place, agent: place.agent }, machine: found.machine, agent }
  }

  /**
   * Enter: a terminal here that is the agent there, in the pane. The one
   * already open to it is put there; otherwise one is opened
   * (`server-terminals.ts`) and put there once it runs. Where that server has
   * no terminals, what you would type is its `steer`.
   */
  private async attach(typed?: string): Promise<void> {
    const looked = this.looked()
    if (looked === null) return
    const machine = looked.machine.name
    const task = looked.place.agent
    const how = this.deps.serverTerminal(machine, `${task}/agent`)
    if (how === null || typeof how === 'string') return this.steerPrompt(machine, task, typed)
    const open = attachedTo(this.wire.opts.client.lanes(), machine, task)
    if (open !== null) return this.inPane(open.id)
    // One on its way — opened by looking at it — is put in front with the keyboard once it runs.
    await this.openThere(machine, task, (id) => this.inPane(id))
  }

  /**
   * A terminal here to the agent there, put where `put` says once it runs.
   * One on its way is that one: a second press, or enter after a press, while
   * it is asked for or starts, opens no second terminal; enter on one on its
   * way gives it the keyboard when it runs.
   */
  private async openThere(machine: string, task: string, put: (id: string) => void): Promise<void> {
    const key = `${machine}\0${task}`
    const going = this.opening.get(key)
    if (going !== undefined) {
      going.put = put
      return
    }
    const one = { put }
    this.opening.set(key, one)
    try {
      await this.terminals.open(machine, task, (id) => one.put(id))
    } finally {
      this.opening.delete(key)
    }
  }

  /** The line that steers an agent on a linked server, open with what was to be typed. */
  private steerPrompt(machine: string, task: string, typed = ''): void {
    this.wire.put({
      ...this.wire.state,
      panel: {
        ...promptPanel('steer-there', `Tell ${task} on ${machine}`, 'Say', typed),
        target: `${machine}\0${task}`,
      },
    })
    this.wire.draw()
  }

  /**
   * A terminal here that is the agent there in front, put in the pane with the
   * keyboard in it — and out of the lower pane's front, since one lane is drawn
   * in one place (`laneThere`). Only while that agent is still the one in
   * front: a terminal that took a while to open does not move a window that
   * went somewhere else meanwhile.
   */
  private inPane(id: string, opts: { keyboard: boolean } = { keyboard: true }): void {
    const looked = this.looked()
    const lane = attachedFrom(this.wire.opts.client.lanes()).find((one) => one.id === id)
    if (looked === null || lane?.machine !== looked.machine.name) return
    if (lane.task !== looked.place.agent) return
    this.wire.live?.tabsNow()
    const state = this.wire.state
    this.wire.put({
      ...(opts.keyboard ? leaveLine(state) : state),
      elsewhere: { ...withoutTab(looked.place), lane: id },
      ...(opts.keyboard ? { keyboard: 'pane' as const } : {}),
      paneScroll: 0,
      ...(state.bottom === id ? { bottom: orchestratorTabOf(state.machine) } : {}),
    })
    this.wire.draw()
  }

  /**
   * One verb carried to the server an agent named by the id its row carries
   * (`there.ts`) is on, with the `was` it last sent: what it answered, in its
   * words as text; throws with the sentence where it did not.
   */
  private async carryTo(id: string, verb: string, extra: Record<string, unknown>): Promise<string> {
    const found = this.found(id)
    const { machine: name, id: task } = refOf(id)
    if (found === null) {
      throw new Error(`${name ?? 'that server'} is not a linked server here any more`)
    }
    const machine = found.machine.name
    const agent = found.agent
    if (agent === null) throw new Error(`${task} is not on ${machine} any more`)
    const off = agent.cannot.find((one) => one.verb === verb)?.why
    if (off !== undefined) throw new Error(off)
    if (agent.rev === null || found.machine.rev === null) {
      throw new Error(`${machine} has not said enough about ${agent.name} to act on it yet`)
    }
    return this.deps.serverAct(machine, verb, {
      task: agent.id,
      was: agent.rev,
      key: randomBytes(12).toString('base64url'),
      rev: found.machine.rev,
      ...extra,
    })
  }

  private say(said: string): void {
    notify(this.wire, said)
    this.wire.draw()
  }
}

/** What a press a server sends nothing of is about, as its refusal names it. */
function sentOf(method: string): string {
  if (method === 'worker/thinking') return 'agents’ thinking levels'
  return 'own state for that press'
}

/** The agent there with its own lane in front, and no other of its lanes. */
function withoutTab(place: Place): Place {
  const { tab: _tab, ...rest } = place
  return rest
}

/** The project there, with no agent in front and so no lane of one. */
function withoutAgent(place: Place): Place {
  return { machine: place.machine, project: place.project }
}
