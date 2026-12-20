import { makeDeviceKey } from '../../packages/protocol/src/keys.ts'
import { SoftAuthenticator } from '../../packages/web/test/authenticator.ts'

// The wizard, driven through the desk's own API as a person's browser would:
// the setup link's secret makes the owner's passkey, the passkey signs a
// browser in, and the signed-in browser reads Setup (`GET /v1/setup`).
//
// The passkey is a software one (`SoftAuthenticator`): real keys, real
// signatures, so the server's WebAuthn checks run exactly as for a phone. It
// goes no further than reading Setup, because every step after the passkey
// needs an account somebody really has — a model key, a subscription, a
// GitHub App — and this test uses none (no real subscriptions or keys in a
// test). What it proves is that a fresh machine, from the one line, serves a
// desk somebody can become the owner of.

export interface Driven {
  /** The mode Setup reads. */
  mode: string
  /** Each row of Setup's board, and whether it works. */
  steps: { id: string; done: boolean }[]
}

interface Answer {
  status: number
  // biome-ignore lint/suspicious/noExplicitAny: a JSON answer, read field by field below
  json: any
}

/**
 * Become the owner of the server at `url` with the setup link's secret, and
 * read Setup. `origin` is the name the server serves at, which a passkey is
 * held to; `url` is where this process reaches it (a forwarded port).
 */
export async function becomeOwner(url: string, origin: string, secret: string): Promise<Driven> {
  const post = async (path: string, body: unknown, token?: string): Promise<Answer> => {
    const response = await fetch(new URL(path, url), {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    })
    return { status: response.status, json: await jsonOf(response) }
  }
  const expect = (what: string, answer: Answer, status: number) => {
    if (answer.status !== status)
      throw new Error(`${what} answered ${answer.status}: ${JSON.stringify(answer.json)}`)
  }
  const passkey = new SoftAuthenticator(-7)
  const asked = await post('/v1/owner/passkey/options', { setup: secret })
  expect('asking to make the owner’s passkey', asked, 200)
  const made = await post('/v1/owner/passkey', {
    setup: secret,
    ceremony: asked.json.ceremony,
    credential: passkey.make({
      challenge: asked.json.options.challenge,
      origin,
      rpId: asked.json.options.rp.id,
    }),
  })
  expect('making the owner’s passkey', made, 201)

  const signIn = await post('/v1/desk/passkey/options', {})
  expect('asking to sign in', signIn, 200)
  passkey.counter++
  const signed = await post('/v1/desk/passkey', {
    key: makeDeviceKey().publicKey,
    label: 'the cloud install test',
    ceremony: signIn.json.ceremony,
    assertion: passkey.prove({
      challenge: signIn.json.options.challenge,
      origin,
      rpId: signIn.json.options.rpId,
      counter: passkey.counter,
    }),
  })
  expect('signing in with it', signed, 201)

  const response = await fetch(new URL('/v1/setup', url), {
    headers: { authorization: `Bearer ${signed.json.token}` },
    signal: AbortSignal.timeout(30_000),
  })
  const setup: Answer = { status: response.status, json: await jsonOf(response) }
  expect('reading Setup', setup, 200)
  const steps = (setup.json?.wizard?.rows ?? []) as { id: string; done: boolean }[]
  return {
    mode: String(setup.json?.mode ?? ''),
    steps: steps.map((one) => ({ id: one.id, done: one.done })),
  }
}

async function jsonOf(response: Response): Promise<unknown> {
  const text = await response.text()
  try {
    return JSON.parse(text)
  } catch (cause) {
    if (!(cause instanceof SyntaxError)) throw cause
    return text.slice(0, 300)
  }
}

/** The secret in a setup link (`…/setup#k=<secret>`), or null. */
export function secretOf(link: string): string | null {
  return /#k=([^\s&]+)/.exec(link.trim())?.[1] ?? null
}
