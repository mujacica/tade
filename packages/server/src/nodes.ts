import { createHash } from 'node:crypto'
import type { Launch, RouteKind } from '@tade/protocol/node'
import type { Asker, NodeSession, TerminalSide } from '@tade/protocol/serve'
import type { Lanes } from './link.ts'

// The nodes a server holds (design §6.1): each a device of the server's that
// dialled out over `tade/1`, said `node` and was welcomed as one. The master
// runs no agent code; it asks a node to start a box, launch a task's harness
// in it and stop it, and carries the lanes the node keeps to whoever opens one
// — local Tade's `t` on a server agent, the desk's terminal.
//
// **Where a lane is, is asked, never remembered**: the node holding it says so
// (`boxes`), so a master that restarted, or a node that reconnected, needs no
// table of its own to be right.
//
// Phase 1 has one node, the master's own machine's. Choosing among several by
// load and lease is the router's, which is phase 5's (§11); until then an
// agent starts on the node linked first, and that is said where it is decided.

/** Why a lane cannot be opened where no node is linked. */
export const NO_NODE =
  'no node is linked to this server yet, so no agent runs here: link one with tade node link'

/** How long a look at where a lane is may take, per node. */
const WHERE_MS = 5_000

/** A task's agent lane, as every surface names it. */
export const agentLane = (task: string) => `${task}/agent`

/** A box's id for a task: readable, and never the same for two tasks. */
export function boxFor(task: string): string {
  const slug = task
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50)
  const hash = createHash('sha256').update(task).digest('hex').slice(0, 8)
  return `${slug || 'task'}-${hash}`
}

export interface AgentStart {
  task: string
  /** Whose the task is; null for the owner. */
  person: string | null
  harness: string
  route: RouteKind
  prompt?: string
  model?: string
  git?: Record<string, string>
  cols?: number
  rows?: number
  /** Whether its tool calls are held for a person; `bypass` unless said. */
  approvals?: 'bypass' | 'policy'
}

export class Nodes implements Lanes {
  private readonly held = new Map<string, NodeSession>()

  /** A node welcomed: held until its socket ends. */
  join(_asker: Asker, session: NodeSession): () => void {
    this.held.set(session.device, session)
    return () => {
      if (this.held.get(session.device) === session) this.held.delete(session.device)
    }
  }

  /** The node a device is, while it is linked; null where it is not. */
  of(device: string): NodeSession | null {
    return this.held.get(device) ?? null
  }

  /** The devices of the nodes linked now. */
  get linked(): string[] {
    return [...this.held.keys()]
  }

  private first(): NodeSession {
    const [session] = this.held.values()
    if (!session) throw new Error(NO_NODE)
    return session
  }

  /**
   * A task's agent started: its box made on a node, its harness launched on
   * the lane `<task>/agent`. A box whose harness would not launch is stopped
   * again, so nothing is left running that nobody asked for.
   */
  async start(agent: AgentStart): Promise<{ node: string; box: string; lane: string }> {
    const node = this.first()
    const box = boxFor(agent.task)
    await node.ask('start', {
      box,
      task: agent.task,
      person: agent.person,
      harness: agent.harness,
      route: agent.route,
      ...(agent.git ? { git: agent.git } : {}),
      ...(agent.approvals ? { approvals: agent.approvals } : {}),
    })
    const launch: Launch = {
      box,
      lane: agentLane(agent.task),
      ...(agent.prompt ? { prompt: agent.prompt } : {}),
      ...(agent.model ? { model: agent.model } : {}),
      cols: agent.cols ?? 120,
      rows: agent.rows ?? 40,
    }
    try {
      const { lane } = await node.ask('launch', launch)
      return { node: node.device, box, lane }
    } catch (cause) {
      await node.ask('stop', { box }).catch((left: Error) => {
        ;(cause as Error).message += ` (and its box could not be stopped: ${left.message})`
      })
      throw cause
    }
  }

  /** A task's agent stopped and its box gone, on whichever node holds it. */
  async stop(task: string): Promise<boolean> {
    const node = await this.holding(task)
    if (!node) return false
    await node.ask('stop', { box: boxFor(task) })
    return true
  }

  /**
   * A tool call a task's agent is held at, answered on whichever node holds
   * it: its gate runs there, beside the box, and its request is the one its
   * `permission_request` line named. Throws where no node holds the task, or
   * the call is not held there.
   */
  async decide(
    task: string,
    request: string,
    decision: { allow: boolean; reason?: string; said?: string },
  ): Promise<void> {
    const node = await this.holding(task)
    if (!node) throw new Error(`no node holds ${task}'s agent`)
    await node.ask('decide', { lane: agentLane(task), request, ...decision })
  }

  /** The node holding a task's box, as the nodes say; null where none does. */
  private async holding(task: string): Promise<NodeSession | null> {
    const box = boxFor(task)
    for (const node of this.held.values()) {
      const { boxes } = await node.ask('boxes', {}, WHERE_MS)
      if (boxes.some((one) => one.box === box)) return node
    }
    return null
  }

  async open(
    lane: string,
    mode: 'watch' | 'take',
    bytes: (data: Uint8Array) => void,
    ended: (why: string) => void,
  ): Promise<TerminalSide | string> {
    if (this.held.size === 0) return NO_NODE
    const missed: string[] = []
    for (const node of this.held.values()) {
      const listed = await node.ask('boxes', {}, WHERE_MS).catch((cause: Error) => {
        missed.push(`${node.device}: ${cause.message}`)
        return null
      })
      if (!listed?.boxes.some((box) => box.lanes.some((one) => one.lane === lane))) continue
      return node.attach(lane, mode, bytes, ended)
    }
    // A node that could not say is not a node that has none.
    return missed.length > 0
      ? `no node said it holds ${lane}, and ${missed.length} could not say (${missed.join('; ')})`
      : `no node holds a lane ${lane}`
  }
}
