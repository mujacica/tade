import {
  type BoxRoute,
  noSubscription,
  providerOf,
  type Route,
  subscriptionOf,
  subscriptionSecret,
  type Wanting,
  wantingFor,
} from '@tade/egress'
import type { NodeHandler } from '@tade/protocol/client'
import { NODE_BODIES, type NodeVerb } from '@tade/protocol/node'
import { unpackExtras } from '@tade/protocol/packed'
import type { NodeAgent } from './node.ts'

// A node's end of `tade/1` (design §6.1): what it does when its master asks —
// start a box, launch an agent's harness in it, stop it, say what it holds,
// answer a tool call its agent's gate is holding, say something to its agent,
// sign its owner in to a
// subscription in a box of its own and keep the token —
// and its lanes carried to whoever opens one. The node dials out to the master
// as a device of kind `node` and says `node` in its hello (`LinkClient`'s
// `node` option); it never listens for anybody.
//
// Every body is read as its verb's (`NODE_BODIES`) before anything is done: a
// master is trusted to ask, not to be well formed.

/**
 * What a node says to an older server that asks it to answer what an agent put
 * up in its lane by its options (`answer`): no harness puts anything up so.
 */
export const ANSWER_RETIRED =
  'nothing is answered in a lane by its options: no harness puts anything up there to be answered so, so answer its agent with a message'

/** The name a person's subscription to a vendor is kept under on the node (`@tade/egress`). */
export { subscriptionSecret }

/**
 * The route a box on `person`'s subscription to `vendor` leaves by, refused
 * in words where the node holds none of theirs. Whatever the vendor, the
 * credential stays on the node, which attaches it outside the box.
 */
export function subscriptionRoute(
  vendor: string,
  person: string | null,
  secret: (name: string) => string | undefined,
): BoxRoute {
  subscriptionOf(vendor)
  const name = subscriptionSecret(person, vendor)
  if (!secret(name))
    throw new Error(
      `this node holds no subscription to ${vendor} for ${person ?? 'its owner'}: sign in to it from the server's setup, which keeps it on the node as ${name}`,
    )
  return { kind: 'subscription', vendor }
}

/** The routes a server may ask a box to leave by (`BoxStart.route` on the wire). */
export type AskedRoute = 'anthropic' | 'openrouter' | 'openai' | 'subscription'

/**
 * The route a box for `harness` and `person` leaves by when `asked` is the
 * route it was asked for: that one, where this node holds its credential; the
 * person's subscription to the same vendor in place of a key route with no
 * key, which is the same models on a plan rather than money; or what is
 * wanting, and what would mend it, where neither is held. The subscription
 * route itself is the first of the harness's vendors (`subscriptions`) the
 * person is signed in to here. **Never a key in place of a subscription**:
 * that spends money on work somebody chose to run on a plan, so it is
 * refused, saying the key is there and why it is not used.
 */
export function workingRoute(
  asked: AskedRoute,
  harness: { routes: readonly BoxRoute['kind'][]; subscriptions?: readonly string[] },
  person: string | null,
  secret: (name: string) => string | undefined,
  routes?: Readonly<Record<string, Route>>,
): { route: BoxRoute; instead: string | null } | { wanting: Wanting } {
  const who = person ?? 'its owner'
  const vendors = harness.routes.includes('subscription') ? (harness.subscriptions ?? []) : []
  const holds = (vendor: string) => secret(subscriptionSecret(person, vendor)) !== undefined
  if (asked === 'subscription') {
    // Asked of a harness that has none, `boxedHarness` refuses it first, in the harness's words.
    if (vendors.length === 0)
      throw new Error('a harness with no subscription cannot run on the subscription route')
    const held = vendors.find(holds)
    if (held) return { route: subscriptionRoute(held, person, secret), instead: null }
    const keyed = harness.routes.find(
      (kind): kind is 'anthropic' | 'openrouter' | 'openai' =>
        kind !== 'subscription' &&
        vendors.includes(providerOf(kind, routes) ?? '') &&
        wantingFor({ kind }, person, secret, routes) === null,
    )
    const named = vendors.join(' or ')
    return {
      wanting: {
        says: `the subscription route has no ${named} subscription for ${who} on this node`,
        fix: `sign ${who} in to their ${named} subscription on the server's setup${keyed ? `; this node's ${keyed} key is not used in its place, since a key spends money where ${who}'s plan was asked for` : ''}`,
      },
    }
  }
  const route: BoxRoute = { kind: asked }
  const wanting = wantingFor(route, person, secret, routes)
  if (!wanting) return { route, instead: null }
  const vendor = providerOf(asked, routes) ?? undefined
  const same = vendor !== undefined && vendors.includes(vendor)
  if (same && holds(vendor)) {
    return {
      route: subscriptionRoute(vendor, person, secret),
      instead: `${wanting.says}, so it runs on ${who}'s ${vendor} subscription, which this node holds`,
    }
  }
  return {
    wanting: {
      says: `${wanting.says}${same ? `, and it holds no ${vendor} subscription for ${who}` : ''}`,
      fix: `${wanting.fix}${same ? `, or ${noSubscription(vendor, vendor, person).fix}` : ''}`,
    },
  }
}

/**
 * A node's answers to its master. What it holds — a key, a subscription — is
 * the node's own (`NodeOptions.secret`), read where a call needs it, so the
 * route a start takes is chosen by the same reader the proxy attaches with.
 */
export function nodeHandler(node: NodeAgent): NodeHandler {
  return {
    ask: async (verb: NodeVerb, body: unknown) => {
      const read = NODE_BODIES[verb].safeParse(body)
      if (!read.success)
        throw new Error(
          `that is not a ${verb}: ${read.error.issues[0]?.message ?? 'its body is wrong'}`,
        )
      switch (verb) {
        case 'start': {
          const start = NODE_BODIES.start.parse(body)
          // The route that has a credential, or refused in words before any box is made.
          const route = node.routeFor(start)
          await node.start({
            id: start.box,
            task: start.task,
            person: start.person,
            harness: start.harness,
            route,
            ...(start.git ? { git: start.git } : {}),
            ...(start.limits ? { limits: start.limits } : {}),
            ...(start.approvals ? { approvals: start.approvals } : {}),
            ...(start.allow ? { allow: start.allow } : {}),
            ...(start.repo ? { repo: start.repo } : {}),
            ...(start.budgetUsd !== undefined ? { budgetUsd: start.budgetUsd } : {}),
            ...(start.capMinutes !== undefined ? { capMinutes: start.capMinutes } : {}),
            ...(start.calls !== undefined ? { calls: start.calls } : {}),
            ...(start.environment ? { environment: start.environment } : {}),
            // The server's trace, gone on with where the box is made.
            ...(start.trace ? { trace: start.trace } : {}),
          })
          return {
            box: start.box,
            provider: node.provider.name,
            boundary: node.provider.capabilities.boundary,
            ...(node.workdirOf(start.box) ? { workdir: node.workdirOf(start.box) as string } : {}),
            ...(start.environment && node.madeFrom(start.box)
              ? { from: node.madeFrom(start.box) as 'environment' | 'plain' }
              : {}),
          }
        }
        case 'launch': {
          const { extras, ...launch } = NODE_BODIES.launch.parse(body)
          const lane = await node.launch({
            ...launch,
            ...(extras ? { extras: unpackExtras(extras) } : {}),
          })
          return { lane: lane.name }
        }
        case 'stop': {
          const { box } = NODE_BODIES.stop.parse(body)
          await node.stop(box)
          return { box }
        }
        case 'boxes':
          return { boxes: node.held() }
        case 'decide': {
          const { lane, request, allow, reason, said } = NODE_BODIES.decide.parse(body)
          await node.decide(lane, request, {
            allow,
            ...(reason === undefined ? {} : { reason }),
            ...(said === undefined ? {} : { said }),
          })
          return { lane, request }
        }
        case 'steer': {
          const { lane, message, now } = NODE_BODIES.steer.parse(body)
          await node.steer(lane, message, now ? { now: true } : {})
          return { lane }
        }
        case 'hurry': {
          const { lane } = NODE_BODIES.hurry.parse(body)
          await node.hurry(lane)
          return { lane }
        }
        case 'pause': {
          const { lane } = NODE_BODIES.pause.parse(body)
          await node.pause(lane)
          return { lane }
        }
        case 'answer':
          // An older server's: no harness puts anything up in a lane to be answered by its options.
          throw new Error(ANSWER_RETIRED)
        case 'sign-in': {
          const { account, person } = NODE_BODIES['sign-in'].parse(body)
          return node.signIn(account, person)
        }
        case 'sign-in-code': {
          const { id, code } = NODE_BODIES['sign-in-code'].parse(body)
          return node.signInCode(id, code)
        }
        case 'sign-in-state':
          return node.signInState(NODE_BODIES['sign-in-state'].parse(body).id)
        case 'run':
          return node.run(NODE_BODIES.run.parse(body))
        case 'run-stop':
          return node.runStop(NODE_BODIES['run-stop'].parse(body))
        case 'lend':
          return node.lend(NODE_BODIES.lend.parse(body))
        case 'allow': {
          const { box, allow } = NODE_BODIES.allow.parse(body)
          await node.allow(box, allow)
          return { box }
        }
        case 'budget': {
          const { box, budgetUsd } = NODE_BODIES.budget.parse(body)
          await node.budget(box, budgetUsd)
          return { box, budgetUsd }
        }
        case 'calls': {
          const { box, calls } = NODE_BODIES.calls.parse(body)
          await node.calls(box, calls)
          return { box, calls }
        }
        case 'prepare':
          return node.environments.prepare(NODE_BODIES.prepare.parse(body))
        case 'environments':
          return { environments: await node.environments.held() }
        case 'forget-environment': {
          const { environment } = NODE_BODIES['forget-environment'].parse(body)
          await node.environments.forget(environment)
          return { environment }
        }
        case 'carry':
          return node.pieces.carry(NODE_BODIES.carry.parse(body))
        case 'has':
          return { has: await node.pieces.has(NODE_BODIES.has.parse(body).shas) }
        case 'drain': {
          const { draining } = NODE_BODIES.drain.parse(body)
          await node.drain(draining)
          return { draining }
        }
        case 'ledger':
          node.ledger(NODE_BODIES.ledger.parse(body))
          return {}
        case 'limits':
          return node.limits(NODE_BODIES.limits.parse(body))
        case 'bundle':
          return node.bundle(NODE_BODIES.bundle.parse(body))
        case 'mirror':
          return { tips: await node.mirror(NODE_BODIES.mirror.parse(body).from) }
        case 'seed':
          return node.seed(NODE_BODIES.seed.parse(body))
        case 'take':
          return node.take(NODE_BODIES.take.parse(body))
        case 'work':
          return node.work(NODE_BODIES.work.parse(body))
        default:
          // A verb the protocol has and this node does not do yet is refused in words, never answered empty.
          throw new Error(`this node does not do ${verb} yet`)
      }
    },
    // Linked again: what it tells its server unasked — its lanes' agents, and their tool calls.
    linked: (up) => node.linked(up),
    attach: async (lane, mode, bytes, ended) => node.attach(lane, mode, bytes, ended),
    // A port inside one of its boxes, for a preview (`reach.ts`).
    reach: async (box, port, bytes, ended) => node.reach(box, port, bytes, ended),
  }
}
