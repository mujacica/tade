import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { LinkClient } from '@tade/protocol/client'
import { makeDeviceKey, signWith } from '@tade/protocol/keys'
import { Server } from '@tade/server'
import type { BoxedAgents } from '@tade/workbench/boxed'
import { readTaskFile } from '@tade/workbench/tasks'
import { afterEach, expect, it, onTestFailed, vi } from 'vitest'
import { mkrepo, tmp } from '../../../test/fixtures/mkrepo.ts'
import {
  STAND_IN,
  type StandIn,
  startStandIn,
  writeStandInModels,
} from '../../../test/fixtures/stand-in-model.ts'
import { openServerTade, type ServerTade } from '../src/server-tade.ts'

// Amir's requirement, in his words: "I still want to be able to run stuff like
// this on ipax in the future as well, plan then schedule and execute everything
// from my local tade." So the proof is this build's own shape: a plan of 27
// agents in 8 phases, made by the server's orchestrator when local Tade asks for
// it over `tade/1`, held until it is told go, started a phase at a time, and
// watched from local Tade — the same tools as today (`tade_queue_change`,
// `tade_plan`), the same queue and the same waits, run by the server's own Tade.
//
// Real: the server, its journal, `tade/1`, a linked local device, the server's
// Tade (`openServerTade`) and its orchestrator — pi, with none of its own tools
// — on the stand-in model. Scripted: the boxes the agents run in, on a node
// (`BoxedAgents`), which only have to be started and say they are done — the
// lines a node's supervision writes and pushes, `run_started` and `task_done`.
// An agent really started in a box on a node is `server-boxes.test.ts`'s.

const PHASES = [3, 4, 4, 3, 4, 3, 3, 3]
const PROJECT = 'tade'

const closing: Array<() => Promise<unknown>> = []
afterEach(async () => {
  for (const close of closing.splice(0).reverse()) await close().catch(() => {})
})

/**
 * Waits told by what local Tade hears rather than asked of the clock: each is
 * looked at again when a reply or a task's line arrives, and the test's own
 * timeout is the only ceiling. A deadline of their own was a second clock: the
 * orchestrator's first reply, a pi started on the stand-in, took longer than
 * its thirty seconds on a machine running suites beside it, while nothing was
 * wrong. Which wait was still open is said if the test fails.
 */
function heard() {
  const looks = new Set<() => void>()
  let waiting: string | null = null
  onTestFailed(() => {
    if (waiting) console.error(`server-plan was still waiting for ${waiting}`)
  })
  return {
    told: () => {
      for (const look of looks) look()
    },
    until: (what: string, check: () => boolean) =>
      new Promise<void>((resolve) => {
        waiting = what
        const look = () => {
          if (!check()) return
          looks.delete(look)
          waiting = null
          resolve()
        }
        looks.add(look)
        look()
      }),
  }
}

it('plans 27 agents in 8 phases on the server from local Tade, holds them, and lets them go a phase at a time', async () => {
  const repo = mkrepo()
  repo.commit('first')
  const home = tmp('tade-server-plan-')
  const standIn: StandIn = await startStandIn()
  closing.push(() => standIn.close())
  const piDir = tmp('tade-server-plan-pi-')
  writeStandInModels(piDir, standIn.url)
  // Where pi finds its models, for every pi this process asks — the orchestrator's
  // and the look at what it offers — as a service's environment would say it.
  vi.stubEnv('PI_CODING_AGENT_DIR', piDir)
  closing.push(async () => vi.unstubAllEnvs())
  writeFileSync(
    join(home, 'config.yaml'),
    [
      'projects:',
      `  ${PROJECT}:`,
      `    root: ${repo.root}`,
      'orchestrator:',
      `  model: ${STAND_IN.provider}/${STAND_IN.model}`,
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

  // A box per agent on a node, as the node's own lines say: started, and done when the test says.
  const boxes: BoxedAgents = {
    start: async (agent) => {
      await server.append({
        type: 'run_started',
        task: agent.task,
        actor: `agent:${agent.task}`,
        detail: { harness: agent.harness },
      })
      return { node: 'scripted', box: agent.task.replace('/', '-'), lane: `${agent.task}/agent` }
    },
    stop: async () => true,
  }
  const tade: ServerTade = await openServerTade({ server, agents: boxes, trouble: () => {} })
  closing.push(() => tade.close())

  // Local Tade, linked as the person would approve it at the desk.
  const key = makeDeviceKey()
  const device = await server.linked!.enrol(server.owner, {
    key: key.publicKey,
    label: 'the laptop',
    kind: 'local',
  })
  const local = new LinkClient({
    url: `http://127.0.0.1:${server.port}`,
    device: device.id,
    sign: (text) => signWith(key.privateKey, text),
  })
  closing.push(() => local.close())
  local.connect()
  await local.ready()

  // What local Tade watches: Tade's replies, and every task's lines.
  const { told, until } = heard()
  const replies: string[] = []
  local.subscribe('conversation/orchestrator:u_1', null, {
    item: (item) => {
      if (item.message?.role === 'tade' && item.message.text) replies.push(item.message.text)
      told()
    },
  })
  const started = new Set<string>()
  const finished = new Set<string>()
  local.subscribe('tasks', null, {
    item: (item) => {
      if (item.type === 'run_started' && item.task) started.add(item.task)
      if (item.type === 'task_done' && item.task) finished.add(item.task)
      told()
    },
  })
  const say = async (words: string) => {
    const before = replies.length
    await local.say('orchestrator:u_1', words)
    await until(`a reply to "${words}"`, () => replies.length > before)
    return replies.at(-1) ?? ''
  }

  // The plan: every agent of a phase waits on every agent of the one before, with why.
  const phases = PHASES.map((size, p) =>
    Array.from({ length: size }, (_, i) => `p${p + 1}-${String.fromCharCode(97 + i)}`),
  )
  const plan = {
    project: PROJECT,
    said: 'plan the server build',
    effort: 'server-build',
    context: 'The Tade Server design, revision 3.',
    agents: phases.flatMap((names, p) =>
      names.map((name) => ({
        name,
        said: `phase ${p + 1}: ${name}`,
        prompt: `Build ${name} of phase ${p + 1}.`,
        done: 'said',
        ...(p > 0
          ? { after: phases[p - 1]!.map((agent) => ({ agent, why: `phase ${p} comes first` })) }
          : {}),
      })),
    ),
  }
  const planFile = join(tmp('tade-server-plan-file-'), 'plan.json')
  writeFileSync(planFile, JSON.stringify(plan))

  // Held, then planned: nothing starts until it is told go.
  await say(`hold ${PROJECT}`)
  await say(`plan from ${planFile}`)
  const ids = phases.map((names) => names.map((name) => `${PROJECT}/${name}`))
  for (const id of ids.flat()) {
    const file = await readTaskFile(home, id)
    expect(file?.effort, `${id}: ${replies.join(' // ')}`).toBe('server-build')
  }
  expect(started.size).toBe(0)

  for (const [p, phase] of ids.entries()) {
    // What the queue says before this phase is let go: everything left, still waiting.
    const queued = await tade.heart.queueTools().describe()
    for (const id of phase) expect(queued).toContain(id.split('/')[1])
    expect([...started].filter((id) => !ids.slice(0, p).flat().includes(id))).toEqual([])

    await say(`go ${phase.join(' ')}`)
    await until(`phase ${p + 1} to start`, () => phase.every((id) => started.has(id)))
    // Only this phase: the next waits on it, and on the word go.
    expect(
      [...started].filter(
        (id) =>
          !ids
            .slice(0, p + 1)
            .flat()
            .includes(id),
      ),
    ).toEqual([])

    for (const id of phase)
      await server.append({
        type: 'task_done',
        task: id,
        actor: `agent:${id}`,
        detail: { by: 'agent', summary: `${id} built` },
      })
    await until(`phase ${p + 1} to finish`, () => phase.every((id) => finished.has(id)))
  }
  expect(started.size).toBe(27)
  expect(finished.size).toBe(27)
  // One conversation: every word it said went to the device that asked.
  expect(replies.length).toBeGreaterThanOrEqual(2 + PHASES.length)
}, 600_000)
