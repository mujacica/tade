import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { IntegrationUnreachable } from '@tade/integrations-core'
import { until } from '@tade/integrations-core/conformance'
import { ScriptedIntegration } from '@tade/integrations-scripted'
import { makeDeviceKey } from '@tade/protocol/keys'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { SoftAuthenticator } from '../../web/test/authenticator.ts'
import { Server } from '../src/server.ts'

// What somebody nobody linked asked the owner's Tade is put to the owner on
// the desk as well as in their DM on the platform: listed for them alone, and
// answered from there as their press there is — whichever comes first decides
// it, once. Against the scripted platform and a real server's desk routes.

const open: Array<{ close(): Promise<unknown> }> = []
afterEach(async () => {
  for (const one of open.splice(0).reverse()) await one.close()
})

// biome-ignore lint/suspicious/noExplicitAny: a JSON answer, read field by field as the test reads it
type Answer = { status: number; json: any }

/** The owner, with their passkey, at the desk of a server listening on loopback. */
async function deskOf() {
  const home = tmp('tade-desk-proposals-')
  const s = await Server.open({
    home,
    socket: false,
    journal: { batch: { events: 64, ms: 1 } },
    link: { port: 0 },
  })
  open.push(s)
  const url = `http://127.0.0.1:${s.port}`
  const passkey = new SoftAuthenticator(-7)
  const post = async (path: string, body: unknown, token?: string): Promise<Answer> => {
    const response = await fetch(new URL(path, url), {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body),
    })
    return { status: response.status, json: await response.json().catch(() => null) }
  }
  // biome-ignore lint/suspicious/noExplicitAny: the options a challenge came with
  const ceremony = (options: any) => ({
    challenge: options.challenge as string,
    origin: url,
    rpId: (options.rp?.id ?? options.rpId) as string,
  })
  const setup = /#k=(.+)$/.exec(readFileSync(join(home, 'setup-url'), 'utf8').trim())![1]
  const create = await post('/v1/owner/passkey/options', { setup })
  await post('/v1/owner/passkey', {
    setup,
    ceremony: create.json.ceremony,
    credential: passkey.make(ceremony(create.json.options)),
  })
  const asked = await post('/v1/desk/passkey/options', {})
  passkey.counter++
  const signed = await post('/v1/desk/passkey', {
    ceremony: asked.json.ceremony,
    assertion: passkey.prove({ ...ceremony(asked.json.options), counter: passkey.counter }),
    key: makeDeviceKey().publicKey,
    label: 'a browser',
  })
  expect(signed.status).toBe(201)
  const token = signed.json.token as string
  const waiting = async (as: string | null = token): Promise<Answer> => {
    const response = await fetch(`${url}/v1/proposals`, {
      headers: as ? { authorization: `Bearer ${as}` } : {},
    })
    return { status: response.status, json: await response.json() }
  }
  // The platform has its DM as soon as it is sent, and the desk lists it once
  // its line is written, a beat later: waited on, never read straight after.
  const listed = () =>
    until('the proposal on the desk', async () => {
      const now = await waiting()
      return now.json.length > 0 ? now : null
    })
  const answer = (id: string, yes: boolean, as: string | null = token) =>
    post('/v1/proposals/answer', { id, yes }, as ?? undefined)
  await s.linkIdentity('u_1', 'scripted:P1')
  const platform = new ScriptedIntegration()
  await s.surfaces.add(platform)
  return { s, platform, waiting, listed, answer }
}

describe('the desk, where somebody else asked the owner’s Tade for something', () => {
  it('lists what is waiting on the owner with their words, and their yes there is their turn on the thread it was asked in', async () => {
    const { s, platform, waiting, listed, answer } = await deskOf()
    expect((await waiting(null)).status).toBe(401)
    expect((await waiting()).json).toEqual([])

    const at = platform.direct('please fix the refund test', 'P2')
    const receipt = await until('the proposal in the owner’s DM', () => platform.told.at(-1))
    const desk = await listed()
    expect(desk.status).toBe(200)
    expect(desk.json).toEqual([
      {
        id: expect.any(String),
        kind: 'request',
        workspace: null,
        integration: 'scripted',
        name: 'Somebody else',
        author: 'P2',
        words: 'please fix the refund test',
      },
    ])

    const id = desk.json[0].id as string
    expect((await answer(id, true, null)).status).toBe(401)
    expect(await answer(id, true)).toEqual({ status: 200, json: { answered: id } })
    await until('the asker told it was taken on', () => platform.shown(at)[0]?.edits === 1)
    const [said] = await until('the owner’s turn', async () => {
      const lines = await s.journal.read({ types: ['said'] })
      return lines.length > 0 ? lines : null
    })
    await s.surfaces.settled()
    expect(said).toMatchObject({
      actor: 'u_1',
      detail: { conversation: 'orchestrator:u_1', surface: `scripted:${at.place}/${at.thread}` },
    })
    expect(String(said?.detail.text)).toContain('> please fix the refund test')
    // The DM it was put to them in says so, and has nothing left to press.
    expect(platform.shown(receipt.at)[0]).toMatchObject({ edits: 1, buttons: [] })
    expect(platform.shown(receipt.at)[0]?.text).toContain('you said yes')
    expect(platform.shown(at)[0]?.text).toContain('the owner said yes')

    // Decided once: gone from the desk, and answering again starts nothing.
    expect((await waiting()).json).toEqual([])
    const again = await answer(id, false)
    expect(again.status).toBe(409)
    expect(again.json.why).toContain('nothing by that id is waiting on you')
    expect(await s.journal.read({ types: ['said'] })).toHaveLength(1)
  })

  it('declined there, starts nothing and says so to both on the platform', async () => {
    const { s, platform, listed, answer } = await deskOf()
    const at = platform.direct('deploy everything', 'P2')
    const receipt = await until('the proposal', () => platform.told.at(-1))
    const [one] = (await listed()).json
    expect((await answer(one.id, false)).status).toBe(200)
    await until('declined where it was asked', () => platform.shown(at)[0]?.edits === 1)
    await s.surfaces.settled()
    expect(platform.shown(receipt.at)[0]?.text).toContain('you declined: nothing was started')
    expect(await s.journal.read({ types: ['said'] })).toEqual([])
  })

  it('answers at once and starts the turn while the owner’s DM is still being tried again', async () => {
    const { s, platform, waiting, answer } = await deskOf()
    const at = platform.direct('please fix the refund test', 'P2')
    const receipt = await until('the proposal', () => platform.told.at(-1))
    await until('the asker told', () => platform.shown(at)[0])
    await s.surfaces.settled()
    const [one] = (await waiting()).json
    // The edit of the owner's DM is refused, so it waits `RETRY_MS[0]` before it is tried again.
    platform.refuseNext('internal_error')
    expect(await answer(one.id, true)).toEqual({ status: 200, json: { answered: one.id } })
    expect(platform.shown(receipt.at)[0]?.edits).toBe(0)
    const [said] = await until('the owner’s turn', async () => {
      const lines = await s.journal.read({ types: ['said'] })
      return lines.length > 0 ? lines : null
    })
    expect(String(said?.detail.text)).toContain('> please fix the refund test')
    const warned = await until('the retry said', async () => {
      const lines = await s.journal.read({ types: ['warning'] })
      const found = lines.find((line) =>
        String(line.detail.message).includes('did not take what the owner decided'),
      )
      return found ? String(found.detail.message) : null
    })
    expect(warned).toContain('trying again in')
    expect(platform.shown(receipt.at)[0]?.edits).toBe(0)
  })

  it('takes off the desk what the owner pressed on the platform, and lists nothing to anybody but the owner', async () => {
    const { s, platform, waiting, listed } = await deskOf()
    platform.direct('please fix the refund test', 'P2')
    const receipt = await until('the proposal', () => platform.told.at(-1))
    expect((await listed()).json).toHaveLength(1)
    expect(s.surfaces.waiting('u_2')).toEqual([])
    expect(await s.surfaces.answer('u_2', (await waiting()).json[0].id, true)).toContain(
      'only the owner',
    )
    const [yes = ''] = platform.messages(receipt.at)[0]!.buttons.map((one) => one.value)
    platform.press(receipt, yes, 'P1')
    await until('taken on', () => platform.shown(receipt.at)[0]?.edits === 1)
    expect((await waiting()).json).toEqual([])
  })

  it('still lists one put to the owner before the server last started, without the words Tade never wrote down', async () => {
    const home = tmp('tade-desk-proposals-')
    const opened = () =>
      Server.open({ home, socket: false, journal: { batch: { events: 64, ms: 1 } } })
    const first = await opened()
    await first.linkIdentity('u_1', 'scripted:P1')
    const platform = new ScriptedIntegration()
    await first.surfaces.add(platform)
    platform.direct('please fix the refund test', 'P2')
    await until('the proposal', () => platform.told.at(-1))
    await first.surfaces.settled()
    await first.close()
    const again = await opened()
    open.push(again)
    await again.surfaces.add(platform)
    expect(again.surfaces.waiting('u_1')).toEqual([
      {
        id: expect.any(String),
        kind: 'request',
        workspace: null,
        integration: 'scripted',
        name: null,
        author: null,
        words: null,
      },
    ])
  })

  it('keeps on the desk a held proposal whose platform could not be read at a start, reads nothing again at the next, and answers it there', async () => {
    const home = tmp('tade-desk-proposals-')
    const opened = async () => {
      const s = await Server.open({
        home,
        socket: false,
        journal: { batch: { events: 64, ms: 1 } },
      })
      open.push(s)
      return s
    }
    const heldLines = async (s: Server) => s.journal.read({ types: ['surface_held'] })
    const platform = new ScriptedIntegration()
    // A platform that cannot say anything to one person alone, so the proposal is said where it was asked.
    Object.assign(platform, {
      capabilities: {
        ...platform.capabilities,
        tell: false,
        why: { ...platform.capabilities.why, tell: 'this test says so' },
      },
    })
    const heard = platform.heard.bind(platform)
    let unreachable = 0
    platform.heard = async (at, external) => {
      if (unreachable > 0) {
        unreachable--
        platform.calls.push('heard')
        throw new IntegrationUnreachable('scripted', 'this test says so')
      }
      return heard(at, external)
    }
    const heardCalls = () => platform.calls.filter((one) => one === 'heard').length

    // Refused before the server stopped: held, to be put to the owner when it starts again.
    const first = await opened()
    await first.linkIdentity('u_1', 'scripted:P1')
    await first.surfaces.add(platform)
    platform.refuseNext('internal_error')
    const at = platform.direct('please fix the refund test', 'P2')
    await until('held', async () => (await heldLines(first)).length === 1)
    await first.close()

    // It starts again while the platform cannot be read: let go there, kept on the desk.
    unreachable = 1
    const second = await opened()
    await second.surfaces.add(platform)
    await until('let go for the desk', async () => (await heldLines(second)).length === 2)
    await second.surfaces.settled()
    expect((await heldLines(second))[1]?.detail).toMatchObject({ gave_up: true, desk: true })
    expect(platform.shown(at)).toEqual([])
    const kept = [
      {
        id: `ev-${at.thread}`,
        kind: 'request',
        workspace: null,
        integration: 'scripted',
        name: null,
        author: null,
        words: null,
      },
    ]
    expect(second.surfaces.waiting('u_1')).toEqual(kept)
    const warned = (await second.journal.read({ types: ['warning'] })).map((one) =>
      String(one.detail.message),
    )
    expect(warned.join('\n')).toContain('waits on the owner on the desk alone')
    await second.close()

    // Another start asks the platform nothing, and the desk still has it.
    const read = heardCalls()
    const third = await opened()
    await third.surfaces.add(platform)
    await third.surfaces.settled()
    expect(heardCalls()).toBe(read)
    expect(third.surfaces.waiting('u_1')).toEqual(kept)

    // Taken on while the platform still cannot be read: nothing starts, and it waits.
    unreachable = 1
    expect(await third.surfaces.answer('u_1', `ev-${at.thread}`, true)).toContain(
      'Nothing was started: scripted could not be asked',
    )
    expect(third.surfaces.waiting('u_1')).toEqual(kept)
    // Taken on once it can: the owner's turn on the thread it was asked in, with their words read again.
    expect(await third.surfaces.answer('u_1', `ev-${at.thread}`, true)).toBeNull()
    const [said] = await until('the owner’s turn', async () => {
      const lines = await third.journal.read({ types: ['said'] })
      return lines.length > 0 ? lines : null
    })
    expect(said?.detail.surface).toBe(`scripted:${at.place}/${at.thread}`)
    expect(String(said?.detail.text)).toContain('> please fix the refund test')
    expect(third.surfaces.waiting('u_1')).toEqual([])
    await third.surfaces.settled()
    await third.close()

    // Answered, it is offered at no start again.
    const fourth = await opened()
    await fourth.surfaces.add(platform)
    await fourth.surfaces.settled()
    expect(fourth.surfaces.waiting('u_1')).toEqual([])
    expect(heardCalls()).toBe(read + 2)
  })

  it('declines on the desk a proposal kept there, saying nothing on the platform it was never put on', async () => {
    const home = tmp('tade-desk-proposals-')
    const opened = async () => {
      const s = await Server.open({
        home,
        socket: false,
        journal: { batch: { events: 64, ms: 1 } },
      })
      open.push(s)
      return s
    }
    const platform = new ScriptedIntegration()
    Object.assign(platform, {
      capabilities: { ...platform.capabilities, reread: true, tell: false },
    })
    const first = await opened()
    await first.linkIdentity('u_1', 'scripted:P1')
    await first.surfaces.add(platform)
    platform.refuseNext('internal_error')
    const at = platform.direct('deploy everything', 'P2')
    await until(
      'held',
      async () => (await first.journal.read({ types: ['surface_held'] })).length === 1,
    )
    await first.close()
    platform.heard = async () => {
      throw new IntegrationUnreachable('scripted', 'this test says so')
    }
    const second = await opened()
    await second.surfaces.add(platform)
    await until('kept on the desk', () => second.surfaces.waiting('u_1').length === 1)
    expect(await second.surfaces.answer('u_1', `ev-${at.thread}`, false)).toBeNull()
    await second.surfaces.settled()
    expect(second.surfaces.waiting('u_1')).toEqual([])
    expect(platform.shown(at)).toEqual([])
    expect(await second.journal.read({ types: ['said'] })).toEqual([])
    await second.close()
    const third = await opened()
    await third.surfaces.add(platform)
    await third.surfaces.settled()
    expect(third.surfaces.waiting('u_1')).toEqual([])
  })

  it('refuses a malformed answer in words', async () => {
    const { answer, waiting } = await deskOf()
    expect((await waiting()).status).toBe(200)
    const wrong = await answer('', 'yes' as unknown as boolean)
    expect(wrong.status).toBe(400)
  })
})
