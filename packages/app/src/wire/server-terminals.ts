import { mkdir, readFile, rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { type LaneId, printable, runtimeDir, scriptShell } from '@tade/core'
import { ATTACHED, type AttachedInfo, attachedFrom, nextAttached } from '@tade/workbench/attached'
import type { LaneRecord } from '@tade/workbench/registry'
import type { MachineLink } from '../machines.ts'
import { showTerminal } from '../model.ts'
import type { ServerTerminal } from '../servers.ts'
import { orchestratorTabOf } from '../talk-tab.ts'
import { flash, notify, type Wiring, why } from './context.ts'

// A terminal here that is a lane on a linked Tade Server, and kept that way:
// opened on enter, and run again when its server is linked again.
//
// **Opened** by asking whatever speaks `tade/1` for the command that takes
// that lane's keyboard (`tade server attach`, `ServerSource.terminal`), run in
// a lane `remotes/<server>/<n>` of this machine's (`workbench/src/attached.ts`,
// whose prefix old registries still carry) inside a small `sh` (`HOLD`): the
// command runs as it was handed over, and where it ends with a failure the tab
// stays with what it said until enter closes it.
//
// **Run again when the server is linked again — and only what lost its link.**
// `HOLD` writes how the terminal ended beside the home's other runtime files
// (`endedAt`): `lost` where it ended by the exit the command says is its link
// dropping (`ServerTerminal.lost`), and the status otherwise. When a server is
// linked again after it was not — or for the first time in this window, which
// finds what a window closed on — every terminal to it whose wrapper says
// `lost` is asked for again and run again in the same lane, so the same tab, at
// its old size. Nothing else is: one the person closed is no lane any more, one
// that ended there ended with its own status, and one whose lane that server no
// longer has is said and left. The file and not the lane's screen, because a
// screen is anything the far end drew.

/** What opening and keeping terminals to a server needs. */
export interface ServerTerminalDeps {
  /**
   * How a lane on a linked Tade Server is a terminal here (`tade server
   * attach`, over `tade/1`), or why not; null where the machine is no server.
   */
  server(machine: string, lane: string): ServerTerminal | string | null
}

/** A terminal on a server, as it answered, or why there is none. */
type There =
  | { terminal: ServerTerminal & { by: string } }
  /** `answered`: that server said so, rather than not being reached to ask. */
  | { why: string; answered: boolean }

export class ServerTerminals {
  private readonly wire: Wiring
  private readonly deps: ServerTerminalDeps
  /** Whether each linked server was last seen linked, so its coming back is told from any other change. */
  private readonly serverLive = new Map<string, boolean>()
  /** Servers whose lost terminals are being run again now. */
  private readonly reopening = new Set<string>()

  constructor(wire: Wiring, deps: ServerTerminalDeps) {
    this.wire = wire
    this.deps = deps
  }

  /**
   * A new terminal to `task` on `machine`, put where `put` says once it runs —
   * in front of the lower pane, unless asked for somewhere else (the pane, for
   * the agent there in front: `ServerAgents.attach`).
   */
  async open(
    machine: string,
    task: string,
    put: (id: string) => void = (id) => this.front(id),
  ): Promise<void> {
    const got = this.there(machine, task)
    if ('why' in got) return this.say(got.why)
    const client = this.wire.opts.client
    const id = nextAttached(machine, client.lanes())
    try {
      await this.run(id, machine, task, got.terminal, '')
    } catch (err) {
      return this.say(`a terminal to ${machine} could not start here: ${why(err)}`)
    }
    put(id)
    flash(this.wire, `${task} on ${machine}, over ${got.terminal.by}`)
    this.wire.draw()
  }

  /**
   * A terminal in front of the lower pane, with the keyboard in it and the
   * window's room to read it: an agent's own screen is a whole screen, which
   * the pane's third of the window cuts to its last few rows. The pane's own
   * control puts it back.
   */
  front(id: string): void {
    this.wire.live?.tabsNow()
    this.wire.put({ ...showTerminal(this.wire.state, id), bottomMode: 'max' })
    this.wire.draw()
  }

  /**
   * How a linked server's link stands moved: linked again after it was not —
   * or for the first time in this window — runs again every terminal to it
   * that lost its link.
   */
  serverMoved(name: string, link: MachineLink): void {
    const live = link === 'live'
    if (this.serverLive.get(name) === live) return
    this.serverLive.set(name, live)
    if (live) void this.reopen(name)
  }

  /** The server's command for a task's agent — or, for `task/lane`, that lane of the task's. */
  private there(machine: string, task: string): There {
    const server = this.deps.server(machine, laneOn(task))
    if (server === null) {
      return { why: `${machine} is not a linked server here any more`, answered: false }
    }
    if (typeof server === 'string') return { why: `${machine}: ${server}`, answered: true }
    return { terminal: { ...server, by: 'tade/1' } }
  }

  /**
   * Run a terminal there in lane `id`, at the size and in the tab's place of
   * the lane `was` where it takes the place of one: what `said` is printed
   * first, and how it ends is written down (`HOLD`, `endedAt`).
   */
  private async run(
    id: string,
    machine: string,
    task: string,
    terminal: ServerTerminal,
    said: string,
    was?: LaneRecord | null,
  ): Promise<void> {
    const ended = endedAt(this.wire.opts.home, id)
    await mkdir(dirname(ended), { recursive: true, mode: 0o700 })
    // A lane of the same name before this one may have left its word behind.
    await rm(ended, { force: true })
    await this.wire.opts.client.spawn({
      id: id as LaneId,
      task: `${ATTACHED}/${machine}`,
      kind: 'terminal',
      cwd: homedir(),
      command: scriptShell(),
      args: [
        '-c',
        HOLD,
        'tade',
        ended,
        terminal.lost === undefined ? '' : String(terminal.lost),
        machine,
        said,
        terminal.command,
        ...terminal.args,
      ],
      title: task,
      ...(was?.spec.cols ? { cols: was.spec.cols } : {}),
      ...(was?.spec.rows ? { rows: was.spec.rows } : {}),
      // The driver gives this run a start of its own, and the tabs are in the
      // order they were opened: without the old one's it would move along the
      // row, past every tab opened after it.
      ...(was ? { openedAt: was.openedAt ?? was.startedAt } : {}),
    })
  }

  /**
   * Another terminal in the lane one was in: the same tab, where it was along
   * the row and at the size the lane last had, so the window tells it nothing
   * new — and in front again if the gap between the two took it away from there.
   *
   * Only the gap: the window giving the front to the orchestrator while the
   * lane was gone looks the same as somebody pressing its tab, so it is put
   * back only where nothing was pressed meanwhile (`presses`). A choice made
   * in the gap is the person's, and stays.
   */
  private async replace(
    one: { id: string; machine: string; task: string },
    terminal: ServerTerminal,
    said: string,
  ): Promise<void> {
    const client = this.wire.opts.client
    const was = client.lane(one.id as LaneId)
    const before = this.wire.state
    if (was?.alive) await client.closeLane(one.id as LaneId)
    await this.run(one.id, one.machine, one.task, terminal, said, was)
    this.wire.live?.tabsNow()
    const now = this.wire.state
    if (
      before.bottom === one.id &&
      now.bottom === orchestratorTabOf(now.machine) &&
      now.presses === before.presses
    ) {
      this.wire.put({ ...now, bottom: one.id, keyboard: before.keyboard })
    }
  }

  /** Every terminal to `machine` that lost its link, run again, oldest first. */
  private async reopen(machine: string): Promise<void> {
    if (this.reopening.has(machine)) return
    this.reopening.add(machine)
    try {
      const home = this.wire.opts.home
      const mine = attachedFrom(this.wire.opts.client.lanes()).filter(
        (one) => one.machine === machine,
      )
      for (const one of mine) {
        let ended: Ended
        try {
          ended = await endedOf(home, one.id)
        } catch (err) {
          this.say(`whether ${nameOf(one)} on ${machine} lost its link: ${why(err)}`)
          continue
        }
        if (ended === 'lost') await this.again(machine, one)
      }
    } finally {
      this.reopening.delete(machine)
    }
  }

  /** One terminal that lost its link, run again where its lane is still there. */
  private async again(machine: string, one: AttachedInfo): Promise<void> {
    const name = nameOf(one)
    const got = this.there(machine, one.task)
    if ('why' in got) {
      // That server has no lane for it — its agent stopped there — so the tab
      // stays with how it ended, and is not asked about again.
      if (got.answered) await rm(endedAt(this.wire.opts.home, one.id), { force: true })
      return this.say(`${name} on ${machine} was not opened again: ${got.why}`)
    }
    const by = got.terminal.by
    try {
      await this.replace(one, got.terminal, `[connected to ${machine} again, over ${by}]`)
    } catch (err) {
      return this.say(`${name} on ${machine} could not be opened again here: ${why(err)}`)
    }
    flash(this.wire, `${name} on ${machine}: connected again, over ${by}`)
    this.wire.draw()
  }

  private say(said: string): void {
    notify(this.wire, said)
    this.wire.draw()
  }
}

/**
 * What a terminal there is run inside, as `sh -c HOLD tade <ended> <lost>
 * <machine> <said> <command> <args…>`: what was handed over runs as it was
 * handed over (`"$@"`, never through a shell's reading of it), after the line
 * `said` where there is one. Where it ends with a failure the terminal stays
 * with what it printed and says so until enter is pressed — a lane gone is a
 * tab gone, and a tab that vanished says nothing — and how it ended is written
 * to `<ended>`: `lost` for the command's own exit for a link that went, its
 * status otherwise. One that ends cleanly, let go there, closes as it ends.
 */
export const HOLD =
  'ended=$1 lost=$2 machine=$3 said=$4; shift 4; rm -f "$ended"; ' +
  '[ -n "$said" ] && printf \'%s\\r\\n\' "$said"; ' +
  '"$@"; status=$?; [ "$status" -eq 0 ] && exit 0; ' +
  'if [ "$status" = "$lost" ]; then echo lost > "$ended"; ' +
  'printf \'\\r\\n[the connection to %s dropped: it opens again when the link is back, or enter closes it]\' "$machine"; ' +
  'else echo "$status" > "$ended"; ' +
  'printf \'\\r\\n[it ended (%s): press enter to close]\' "$status"; fi; ' +
  'read -r _; rm -f "$ended"; exit "$status"'

/** How a terminal there ended, as its wrapper wrote it: its link lost, a status, or not yet. */
type Ended = 'lost' | number | null

/** Where the wrapper of the terminal in lane `id` writes how it ended. */
export function endedAt(home: string, id: string): string {
  return join(runtimeDir(home), 'attached', id.replaceAll('/', '-'))
}

/** What the wrapper wrote of how a terminal ended, or null while it has not. */
export async function endedOf(home: string, id: string): Promise<Ended> {
  let said: string
  try {
    said = (await readFile(endedAt(home, id), 'utf8')).trim()
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw err
  }
  if (said === 'lost') return 'lost'
  return /^\d+$/.test(said) ? Number(said) : null
}

/** A terminal's agent by the name it has there, as its tab calls it. */
function nameOf(one: { task: string }): string {
  return printable(one.task.slice(one.task.indexOf('/') + 1))
}

/** A task's agent lane on a server, or the lane named where it is one already (`<task>/<lane>`). */
function laneOn(task: string): string {
  return task.split('/').length >= 3 ? task : `${task}/agent`
}
