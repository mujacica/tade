import { z } from 'zod'
import type { Answered } from './desk-intake.ts'
import type { EnvironmentState } from './environments.ts'
import { mayRead } from './grants.ts'
import type { People, Role } from './home.ts'
import type { FleetBox, FleetNode, LostNode } from './nodes.ts'
import type { Act, Mode } from './people.ts'
import { DrainAsk } from './socket.ts'

// Boxes & nodes on the server's desk (the Server spike's §3.3, piece 7): the
// fleet as the server holds it now — each node's last report, whether it is
// lost or drained, the boxes on it with whose task each is and the lost node
// it moved from — each project's environment, and Drain as a route.
//
// **A reading, never a tally**: every figure is the node's last report
// (`Nodes.fleetNow`) or the journal's fold (spent, environments), read when
// the page asks; nothing here is kept between asks.
//
// **A member sees the fleet and their own boxes**: the nodes are the server's
// capacity, which anybody who may start work is placed on, but another
// person's box is theirs — counted, never named — and so is where another
// person's box on a lost node went. What the month cost and Drain are for
// whoever manages the server. A viewer starts nothing, so is placed nowhere,
// and is refused the read.
//
// **Drain is a press, written as whoever pressed** (`Nodes.drain`'s `by`): it
// is undone by the same press, so it asks for nothing more than the session.
//
// **Build again is the owner's or an admin's**: a failed environment is built
// again only when its keys change, so whoever manages the server may start it
// now (`Environments.again`), and anybody else is refused in the rule's words.

/** A box as the page draws it: whose task it is, by name, and what its agent is doing. */
export interface DeskBox {
  box: string
  task: string
  project: string
  working: boolean
  /** Whose task it is; null where no Tade on the server says. */
  whose: { id: string; name: string | null } | null
  /** Whether it is the signed-in person's own. */
  yours: boolean
  doing: FleetBox['doing']
  movedFrom: string | null
}

/** A node as the page draws it. */
export interface DeskNode extends Omit<FleetNode, 'boxes' | 'lost' | 'environments'> {
  /** How many boxes it holds, whoever's they are. */
  held: number
  /** How many of them an agent is working in. */
  working: number
  /** The boxes the signed-in person may see on it: every one for whoever manages the server, their own for anybody else. */
  boxes: DeskBox[]
  /** How many boxes it holds that are not shown. */
  others: number
  /** While it is lost, where each box it held went that the person may see; null while it is not. */
  lost: LostNode['boxes'] | null
  /** How many of the boxes it held while lost are not shown. */
  lostOthers: number
}

/** A project's environment as the page draws it. */
export interface DeskEnvironment {
  project: string
  state: EnvironmentState['state']
  /** Where its last build stopped, where it failed. */
  where: string | null
  /** When it was built, or failed (ISO); null where neither. */
  at: string | null
  /** Blueprints waiting for an Apply. */
  proposals: number
  /** The nodes that hold its environment now, where it is ready. */
  on: string[]
}

/** A project's environment as it is read, before the nodes holding it are found: the hash they hold it by, where it is ready. */
export type EnvironmentNow = Omit<DeskEnvironment, 'on'> & { environment: string | null }

export interface DeskFleet {
  /** Whether the signed-in person manages the server: Drain, the month's spend and everybody's boxes. */
  manage: boolean
  /** Lost nodes first, then the rest by name. */
  nodes: DeskNode[]
  environments: DeskEnvironment[]
}

export interface NodesRouteContext {
  user: string
  may: (act: Act) => boolean
  role: Role | null
  people: People
  mode: Mode
  /** The owner's id: whose a task the owner's Tade claims is. */
  owner: string
  /** The fleet now (`Nodes.fleetNow`); null where the server holds no nodes. */
  fleet: (() => Promise<readonly FleetNode[]>) | null
  /** A project's environment now (`Environments.stateOf`); null where the server keeps none. */
  environment: ((project: string) => Promise<EnvironmentState>) | null
  /** The owner's Tade's projects. */
  projects: () => readonly string[]
  /** A node drained or taken back into use, as `by` (`Nodes.drain`); null where the server holds no nodes. */
  drain: ((node: string, draining: boolean, by: string) => Promise<void>) | null
  /** A project's failed environment built again now, as `by` (`Environments.again`); null where the server keeps none. */
  rebuild: ((project: string, by: string) => Promise<void>) | null
}

/** What Build again is asked with: the project whose environment failed. */
export const BuildAsk = z.object({ project: z.string().min(1) }).strict()

/** Who may build an environment again, as the rule says it to anybody it refuses. */
export function rebuildRefusal(ctx: Pick<NodesRouteContext, 'may' | 'role'>): string | null {
  if (ctx.role === null) return 'you do not use this server now'
  if (ctx.may('manage')) return null
  return `a ${ctx.role} may not build an environment again: that is the owner’s or an admin’s`
}

const refused = (status: number, why: string): Answered => ({ status, body: { why } })

/** Why somebody may not read Boxes & nodes, in words; null where they may. */
export function fleetRefusal(ctx: Pick<NodesRouteContext, 'may' | 'role'>): string | null {
  if (ctx.role === null) return 'you do not use this server now'
  if (ctx.may('manage') || ctx.may('start')) return null
  return 'a viewer starts no work, so no box of theirs is placed on a node: Boxes & nodes is for whoever may start work here'
}

/**
 * The fleet as one person may see it: every box for whoever manages the
 * server, their own for anybody else, and the rest counted. Pure: `fleet` and
 * `environments` are read by the caller.
 */
export function fleetOf(
  fleet: readonly FleetNode[],
  environments: readonly EnvironmentNow[],
  ctx: Pick<NodesRouteContext, 'user' | 'people' | 'owner'> & { manage: boolean },
): DeskFleet {
  const names = new Map(ctx.people.users.map((one) => [one.id, one.name ?? null]))
  const whoseOf = (box: FleetBox): DeskBox['whose'] => {
    if (!box.claimed) return null
    const id = box.person ?? ctx.owner
    return { id, name: names.get(id) ?? null }
  }
  // A lost node's box carries a task, not a claim: it is whoever's the same task is on a live node, or the owner's in personal mode.
  const whoseTask = new Map<string, string | null>()
  for (const node of fleet)
    for (const box of node.boxes) if (box.claimed) whoseTask.set(box.task, whoseOf(box)?.id ?? null)
  const sees = (id: string | null | undefined) => ctx.manage || id === ctx.user
  const nodes = fleet.map((node): DeskNode => {
    const all = node.boxes.map((box) => {
      const whose = whoseOf(box)
      return {
        box: box.box,
        task: box.task,
        project: box.task.split('/')[0] ?? '',
        working: box.working,
        whose,
        yours: whose?.id === ctx.user,
        doing: box.doing,
        movedFrom: box.movedFrom,
      }
    })
    const boxes = all.filter((box) => sees(box.whose?.id))
    const lost = node.lost?.filter((box) => sees(whoseTask.get(box.task))) ?? null
    const { boxes: _boxes, lost: _lost, environments: _environments, spent, ...rest } = node
    return {
      ...rest,
      // The month's money is the server's, so its manager's to read.
      spent: ctx.manage ? spent : null,
      held: node.boxes.length,
      working: node.boxes.filter((box) => box.working).length,
      boxes,
      others: all.length - boxes.length,
      lost,
      lostOthers: (node.lost?.length ?? 0) - (lost?.length ?? 0),
    }
  })
  nodes.sort((a, b) =>
    (a.lostAt === null) === (b.lostAt === null)
      ? a.name.localeCompare(b.name)
      : a.lostAt === null
        ? 1
        : -1,
  )
  return {
    manage: ctx.manage,
    nodes,
    environments: environments.map(({ environment, ...one }) => ({
      ...one,
      // Where it is ready, the nodes whose report says they hold it: a lost one holds nothing anybody can use.
      on:
        environment === null
          ? []
          : fleet
              .filter((node) => node.lostAt === null && node.environments.includes(environment))
              .map((node) => node.name),
    })),
  }
}

/** Each project the person may read, with its environment now; one that cannot be looked at says it failed, and why. */
async function environmentsFor(ctx: NodesRouteContext, manage: boolean): Promise<EnvironmentNow[]> {
  const look = ctx.environment
  if (look === null) return []
  const out: EnvironmentNow[] = []
  const projects = [...new Set(ctx.projects())].sort()
  for (const project of projects) {
    if (!manage && !mayRead(ctx.people, ctx.mode, ctx.user, project)) continue
    try {
      const now = await look(project)
      out.push({
        project,
        state: now.state,
        where: now.state === 'failed' ? now.where : null,
        at: now.state === 'failed' || now.state === 'ready' ? now.at : null,
        proposals: 'proposals' in now ? now.proposals : 0,
        environment: now.state === 'ready' ? now.environment : null,
      })
    } catch (cause) {
      out.push({
        project,
        state: 'failed',
        where: `looking at it (${cause instanceof Error ? cause.message : String(cause)})`,
        at: null,
        proposals: 0,
        environment: null,
      })
    }
  }
  return out
}

/** `GET /v1/nodes`: the fleet and the environments, as the signed-in person may see them. */
export async function fleetRead(ctx: NodesRouteContext): Promise<Answered> {
  const why = fleetRefusal(ctx)
  if (why !== null) return refused(403, why)
  const manage = ctx.may('manage')
  const fleet = ctx.fleet === null ? [] : await ctx.fleet()
  return {
    status: 200,
    body: fleetOf(fleet, await environmentsFor(ctx, manage), { ...ctx, manage }),
  }
}

/**
 * `POST /v1/nodes/build`: a project's failed environment built again now,
 * for the owner or an admin whatever the page offered; started, not waited
 * for, so the answer is that it began and the state says how it went.
 */
export async function rebuildWrite(ctx: NodesRouteContext, body: unknown): Promise<Answered> {
  const why = rebuildRefusal(ctx)
  if (why !== null) return refused(403, why)
  if (ctx.rebuild === null) return refused(404, 'this server keeps no environments')
  const asked = BuildAsk.safeParse(body)
  if (!asked.success) return refused(400, 'say which project’s environment, by its name')
  const { project } = asked.data
  if (!ctx.projects().includes(project))
    return refused(404, `there is no project called ${project}`)
  try {
    await ctx.rebuild(project, ctx.user)
  } catch (cause) {
    return refused(409, cause instanceof Error ? cause.message : String(cause))
  }
  return {
    status: 200,
    body: {
      project,
      said: `${project}’s environment is building again: Read again says how it went`,
    },
  }
}

/**
 * `POST /v1/nodes/drain`: a node drained, or taken back into use, as whoever
 * pressed — for whoever manages the server, whatever the page offered. The
 * body is read by the socket's own schema (`DrainAsk`).
 */
export async function drainWrite(ctx: NodesRouteContext, body: unknown): Promise<Answered> {
  if (!ctx.may('manage')) return refused(403, 'draining a node is for whoever manages the server')
  if (ctx.drain === null) return refused(404, 'this server holds no nodes')
  const asked = DrainAsk.safeParse(body)
  if (!asked.success) return refused(400, 'say which node, by its name, and whether it drains')
  const { node, draining } = asked.data
  try {
    await ctx.drain(node, draining, ctx.user)
  } catch (cause) {
    return refused(409, cause instanceof Error ? cause.message : String(cause))
  }
  return {
    status: 200,
    body: {
      node,
      draining,
      said: draining
        ? `${node} is draining: no new box goes on it, and the boxes on it carry on working`
        : `${node} takes new boxes again`,
    },
  }
}
