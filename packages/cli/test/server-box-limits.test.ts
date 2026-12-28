import { writeFileSync } from 'node:fs'
import { type AddressInfo, createServer } from 'node:net'
import { join } from 'node:path'
import type { TaskId } from '@tade/core'
import { NodeAgent, nodeHandler, openProvider } from '@tade/node'
import type { BoxStart, NodeVerb } from '@tade/protocol/node'
import type { NodeSession } from '@tade/protocol/serve'
import { Server } from '@tade/server'
import { afterEach, expect, it, vi } from 'vitest'
import { mkrepo, tmp } from '../../../test/fixtures/mkrepo.ts'
import {
  STAND_IN,
  startStandIn,
  writeStandInModels,
} from '../../../test/fixtures/stand-in-model.ts'
import { ROUTES } from '../../egress/src/index.ts'
import { openServerTade } from '../src/server-tade.ts'

// The server's `boxes.limits`, from its config file through the node's own
// start handler to `SandboxProvider.create`. The server, node, box and relay
// are real; only the agent's launch is scripted, so no model or agent is needed.

const closing: Array<() => Promise<unknown>> = []
afterEach(async () => {
  for (const close of closing.splice(0).reverse()) await close().catch(() => {})
})

async function until(what: string, check: () => boolean, ms = 30_000): Promise<void> {
  const end = Date.now() + ms
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
}

function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const s = createServer()
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address() as AddressInfo
      s.close(() => resolve(port))
    })
  })
}

it('hands the server’s CPU and memory setting to the box’s provider', async () => {
  const repo = mkrepo()
  repo.commit('first')
  const home = tmp('tade-server-box-limits-')
  const standIn = await startStandIn()
  closing.push(() => standIn.close())
  const piDir = tmp('tade-server-box-limits-pi-')
  writeStandInModels(piDir, standIn.url)
  vi.stubEnv('PI_CODING_AGENT_DIR', piDir)
  closing.push(async () => vi.unstubAllEnvs())
  writeFileSync(
    join(home, 'config.yaml'),
    [
      'projects:',
      '  tade:',
      `    root: ${repo.root}`,
      'orchestrator:',
      `  model: ${STAND_IN.provider}/${STAND_IN.model}`,
      // ipax's setting: four CPUs and 8 GiB for every new agent box.
      'boxes:',
      '  limits: { cpus: 4, memory: 8 }',
      'workers:',
      '  routes:',
      '    default:',
      '      harness: durable',
      '      provider: anthropic',
      '',
    ].join('\n'),
  )
  const server = await Server.open({
    home,
    socket: false,
    journal: { batch: { events: 64, ms: 1 } },
    link: { port: 0 },
  })
  closing.push(() => server.close())
  const made: Array<BoxStart['limits']> = []
  const node = await NodeAgent.open({
    // Short: the node's channel sockets have a small path budget.
    home: tmp('tade-n-'),
    name: 'ipax',
    provider: (root) => {
      const provider = openProvider('none', { root })
      const create = provider.create.bind(provider)
      provider.create = async (spec) => {
        made.push(spec.limits)
        return create(spec)
      }
      return provider
    },
    secret: (name) => (name === 'anthropic' ? 'sk-ant-api03-FAKE-server-box-limits' : undefined),
    routes: ROUTES,
    relayPort: await freePort(),
  })
  closing.push(async () => {
    for (const one of node.held()) await node.stop(one.box)
    await node.close()
  })
  const tade = await openServerTade({ server, trouble: () => {} })
  closing.push(() => tade.close())
  await until('the orchestrator up', () => tade.heart.orchestrator.started)

  const handler = nodeHandler(node)
  const session: NodeSession = {
    device: 'd_ipax',
    ask: (async (verb: string, body: Record<string, unknown>) => {
      if (verb === 'launch') return { lane: String(body.lane) }
      return handler.ask(verb as NodeVerb, body)
    }) as NodeSession['ask'],
    attach: async () => 'not here',
    reach: async () => 'not here',
  }
  server.nodes.join({} as never, session)

  const created = await tade.client.createTask({
    project: 'tade',
    slug: 'limits',
    intent: 'check the box limits',
  })
  await tade.client.startAgent({
    task: created.id as TaskId,
    cwd: repo.root,
    prompt: 'check the box limits',
  })

  expect(made).toEqual([{ cpus: 4, memoryBytes: 8 * 1024 ** 3 }])
}, 120_000)
