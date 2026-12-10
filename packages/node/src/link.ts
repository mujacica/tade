import type { BoxRoute } from '@tade/egress'
import type { NodeHandler } from '@tade/protocol/client'
import { NODE_BODIES, type NodeVerb } from '@tade/protocol/node'
import { unpackExtras } from '@tade/protocol/packed'
import type { NodeAgent } from './node.ts'

// A node's end of `tade/1` (design §6.1): what it does when its master asks —
// start a box, launch an agent's harness in it, stop it, say what it holds,
// answer a tool call its agent's gate is holding, say something to its agent,
// answer what its agent has up in its lane, sign its owner in to a
// subscription in a box of its own and keep the token —
// and its lanes carried to whoever opens one. The node dials out to the master
// as a device of kind `node` and says `node` in its hello (`LinkClient`'s
// `node` option); it never listens for anybody.
//
// Every body is read as its verb's (`NODE_BODIES`) before anything is done: a
// master is trusted to ask, not to be well formed.

/** The credential a subscription box gets: its owner's own `claude setup-token` token, held by the node. */
export function subscriptionSecret(person: string | null): string {
  return person ? `subscription:${person}` : 'subscription'
}

export function nodeHandler(
  node: NodeAgent,
  secret: (name: string) => string | undefined,
): NodeHandler {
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
          let route: BoxRoute
          if (start.route === 'subscription') {
            const token = secret(subscriptionSecret(start.person))
            if (!token)
              throw new Error(
                `this node holds no subscription token for ${start.person ?? 'its owner'}: run claude setup-token and give it to the node as ${subscriptionSecret(start.person)}`,
              )
            route = { kind: 'subscription', token }
          } else route = { kind: start.route }
          await node.start({
            id: start.box,
            task: start.task,
            person: start.person,
            harness: start.harness,
            route,
            ...(start.git ? { git: start.git } : {}),
            ...(start.limits ? { limits: start.limits } : {}),
            ...(start.approvals ? { approvals: start.approvals } : {}),
            ...(start.repo ? { repo: start.repo } : {}),
            // The server's trace, gone on with where the box is made.
            ...(start.trace ? { trace: start.trace } : {}),
          })
          return {
            box: start.box,
            provider: node.provider.name,
            boundary: node.provider.capabilities.boundary,
            ...(node.workdirOf(start.box) ? { workdir: node.workdirOf(start.box) as string } : {}),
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
          const { lane, message } = NODE_BODIES.steer.parse(body)
          await node.steer(lane, message)
          return { lane }
        }
        case 'answer': {
          const { lane, id, picks, by } = NODE_BODIES.answer.parse(body)
          await node.answer(lane, id, picks, by)
          return { lane }
        }
        case 'sign-in': {
          const { harness, person } = NODE_BODIES['sign-in'].parse(body)
          return node.signIn(harness, person)
        }
        case 'sign-in-code': {
          const { id, code } = NODE_BODIES['sign-in-code'].parse(body)
          return node.signInCode(id, code)
        }
        case 'run':
          return node.run(NODE_BODIES.run.parse(body))
        case 'run-stop':
          return node.runStop(NODE_BODIES['run-stop'].parse(body))
      }
    },
    // Linked again: what it tells its server unasked — its lanes' agents, and their tool calls.
    linked: (up) => node.linked(up),
    attach: async (lane, mode, bytes, ended) => node.attach(lane, mode, bytes, ended),
  }
}
