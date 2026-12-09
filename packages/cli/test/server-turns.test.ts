import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { LinkClient } from '@tade/protocol/client'
import { type ConversationId, turnOf } from '@tade/protocol/frames'
import { makeDeviceKey, signWith } from '@tade/protocol/keys'
import { Server } from '@tade/server'
import type { BoxedAgents } from '@tade/workbench/boxed'
import { afterEach, expect, it, vi } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import {
  STAND_IN,
  type StandIn,
  startStandIn,
  writeStandInModels,
} from '../../../test/fixtures/stand-in-model.ts'
import { openServerTade, type ServerTade } from '../src/server-tade.ts'

// Escape on a server's tab, end to end: the server's own Tade — pi on the
// stand-in model, with none of its own tools — on a turn that goes on until
// it is stopped (`ponder`), the turn said on the person's conversation as it
// begins and as it ends, and local Tade stopping exactly that turn over
// `tade/1`. Stopping is not ending: the next thing said is answered in the same
// conversation. Real: the server, its journal, `tade/1`, a linked device, the
// server's Tade and its orchestrator; nothing but the model is a stand-in.

const closing: Array<() => Promise<unknown>> = []
afterEach(async () => {
  for (const close of closing.splice(0).reverse()) await close().catch(() => {})
})

async function until(what: string, check: () => boolean, ms = 60_000) {
  const end = Date.now() + ms
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
}

it('says the server orchestrator’s turn on the conversation, and local Tade stops exactly that turn', async () => {
  const home = tmp('tade-server-turns-')
  const standIn: StandIn = await startStandIn()
  closing.push(() => standIn.close())
  const piDir = tmp('tade-server-turns-pi-')
  writeStandInModels(piDir, standIn.url)
  vi.stubEnv('PI_CODING_AGENT_DIR', piDir)
  closing.push(async () => vi.unstubAllEnvs())
  writeFileSync(
    join(home, 'config.yaml'),
    ['orchestrator:', `  model: ${STAND_IN.provider}/${STAND_IN.model}`, ''].join('\n'),
  )
  const server = await Server.open({
    home,
    socket: false,
    journal: { batch: { events: 64, ms: 1 } },
    link: { port: 0 },
  })
  closing.push(() => server.close())
  const boxes: BoxedAgents = {
    start: async () => {
      throw new Error('no agent is started here')
    },
    stop: async () => true,
  }
  const tade: ServerTade = await openServerTade({ server, agents: boxes, trouble: () => {} })
  closing.push(() => tade.close())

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

  const conversation = 'orchestrator:u_1' as ConversationId
  const turns: { seq: number; busy: boolean; why: unknown }[] = []
  const replies: string[] = []
  local.subscribe(`conversation/${conversation}`, null, {
    item: (item) => {
      const turn = turnOf(item)
      if (turn) turns.push({ seq: item.seq, busy: turn.busy, why: item.detail.why })
      if (item.message?.role === 'tade' && item.message.text) replies.push(item.message.text)
    },
  })

  await local.say(conversation, 'ponder')
  await until('the turn begun', () => turns.some((one) => one.busy))
  // Stopped once the model has the request, as a person's Escape on a turn drawn
  // thinking is: a stop that reaches pi before it has asked stops nothing yet.
  await until('the model asked', () => standIn.asked.orchestrator >= 1)
  const began = turns.find((one) => one.busy)!
  expect(tade.heart.orchestrator.busy()).toBe(true)
  // A turn that is not that one is not stopped by a press made on it.
  await expect(local.interrupt(conversation, began.seq + 1_000)).rejects.toThrow(/another/)
  await local.interrupt(conversation, began.seq)
  await until('the turn ended', () => turns.at(-1)?.busy === false)
  expect(tade.heart.orchestrator.busy()).toBe(false)
  await expect(local.interrupt(conversation, began.seq)).rejects.toThrow(/nothing is in flight/)

  // The conversation carries on: the next thing said is a turn of its own, answered.
  await local.say(conversation, 'what now?')
  await until('the next answer', () => replies.includes('Noted.'))
  await until('its turn over', () => turns.length >= 4 && turns.at(-1)?.busy === false)
  expect(turns.map((one) => one.busy)).toEqual([true, false, true, false])
})

it('ends in words a turn its Tade closed on, so no device draws one nobody is on', async () => {
  const home = tmp('tade-server-turns-')
  const open = () => Server.open({ home, socket: false, journal: { batch: { events: 64, ms: 1 } } })
  let server = await open()
  const held = server.turns.hold('u_1', async () => true)
  held.moved(true)
  // The server stops mid-turn: nothing ended it.
  await new Promise((resolve) => setTimeout(resolve, 50))
  await server.close()
  server = await open()
  closing.push(() => server.close())
  expect(server.turns.inFlight('orchestrator:u_1' as ConversationId)).not.toBeNull()
  const again = server.turns.hold('u_1', async () => true)
  expect(server.turns.inFlight('orchestrator:u_1' as ConversationId)).toBeNull()
  again.moved(true)
  await again.release()
  const lines = await server.journal.read({ types: ['orchestrator_turn'] })
  expect(lines.map((one) => [one.detail.busy, one.detail.why ?? null])).toEqual([
    [true, null],
    [false, 'the server started again'],
    [true, null],
    [false, 'your Tade on the server closed'],
  ])
})
