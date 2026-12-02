import { afterEach, describe, expect, it } from 'vitest'
import type { HubWordsAsk } from '../src/hub-words.ts'
import { mintOwner } from '../src/owner.ts'
import { CSRF_HEADER } from '../src/request.ts'
import { OWNED } from '../src/routes.ts'
import { ask, closeAll, type Running, start } from './harness.ts'

// What is said on a machine whose conversation this one owns, handed to it
// here: the route reads an owner's body, checks it as text and hands it to the
// window. What the window does with it is `@tade/app`'s `hub-words.ts`.

afterEach(closeAll)

const WORDS = {
  kind: 'words',
  key: 'a-key-of-its-own',
  what: 'said',
  text: 'look at the zebra',
  above: 'You are looking at app.',
  ago: 12,
  typed: true,
  files: [],
}

async function machine() {
  const handed: { body: HubWordsAsk; device: string }[] = []
  const one = await start(
    {},
    {
      owned: {
        hubWords: async (body, device) => {
          handed.push({ body, device: device.id })
          return { taken: true, said: '', again: false }
        },
      },
    },
  )
  return { one, handed }
}

async function asOwner(one: Running, body: unknown) {
  const port = Number(one.host.split(':')[1])
  const made = await mintOwner(one.home, { port, label: 'mac', from: '' }, Date.now())
  const answer = await ask(one, '/api/hub/words', {
    method: 'POST',
    headers: {
      host: made.host,
      origin: `http://${made.host}`,
      cookie: `tade_away=${made.cookie}`,
      'content-type': 'application/json',
      [CSRF_HEADER]: made.csrf,
    },
    body: JSON.stringify(body),
  })
  return { ...answer, device: made.device }
}

describe('words for the machine that owns the conversation', () => {
  it('hands an owner’s words to the window, with who sent them', async () => {
    const { one, handed } = await machine()
    const said = await asOwner(one, WORDS)
    expect(said.status, said.text).toBe(200)
    expect(JSON.parse(said.text)).toEqual({ taken: true, said: '', again: false })
    expect(handed).toEqual([{ body: WORDS, device: said.device }])
    expect((await asOwner(one, { kind: 'standing', on: true })).status).toBe(200)
  })

  it('carries a long message whole, and refuses a body that is not one', async () => {
    const { one, handed } = await machine()
    const long = 'é'.repeat(150_000)
    expect((await asOwner(one, { ...WORDS, text: long })).status).toBe(200)
    expect(handed[0]?.body).toMatchObject({ text: long })
    for (const body of [
      { ...WORDS, text: '  ' },
      { ...WORDS, key: 'a/b' },
      { ...WORDS, what: 'ordered' },
      { ...WORDS, files: ['../../etc/passwd'] },
      { ...WORDS, ago: -1 },
      { ...WORDS, arm: 'local' },
      { kind: 'standing' },
      null,
    ]) {
      expect((await asOwner(one, body)).status, JSON.stringify(body)).toBe(400)
    }
    expect(handed).toHaveLength(1)
  })

  it('is the 404 of a path nobody wired, and answers only at this machine’s own door', async () => {
    expect((await asOwner(await start(), WORDS)).status).toBe(404)
    expect(OWNED.find((route) => route.name === 'hub words')).toMatchObject({ here: true })
  })
})
