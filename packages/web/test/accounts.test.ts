import { afterEach, describe, expect, it } from 'vitest'
import type { AccountAway, AccountsAnswer, AccountsCall, WebAccounts } from '../src/accounts.ts'
import { CSRF_HEADER } from '../src/request.ts'
import { MACHINE } from '../src/routes.ts'
import { ask, closeAll, pair, type Running, start } from './harness.ts'

// Settings › Accounts, asked from the person's own phone (`accounts.ts`): a
// paired phone's, a look or one of six presses and nothing else, each handed
// to the window's half parsed and as the device's.

afterEach(closeAll)

const ONE: AccountAway = {
  harness: 'durable',
  title: 'Pi Durable',
  name: null,
  ownName: null,
  kind: 'subscription',
  endpoint: null,
  model: null,
  provider: 'Claude',
  everyProject: false,
  company: null,
  carries: 'every project',
  forTade: true,
  folder: null,
  canAdd: true,
  why: null,
  signedIn: true,
  who: 'me@example.com',
  plan: 'Max',
  problem: null,
  windows: [{ label: '5h', minutes: 300, used: 42 }],
  agents: 1,
  forNewAgents: true,
  projects: [],
  canSignIn: true,
  install: null,
}

const ANSWER: AccountsAnswer = {
  accounts: [ONE],
  own: true,
  ownName: null,
  tade: {
    account: null,
    offers: [{ account: null, words: 'your own sign-in', off: '' }],
    next: [],
  },
  machine: [],
  providers: [{ id: 'anthropic', title: 'Claude', pays: ['subscription', 'api-key'] }],
  said: null,
  trouble: false,
  keys: 'An agent runs as you, whichever sign-in it is on.',
}

/** A window half recording every call, as it was handed over. */
function half(): WebAccounts & { calls: unknown[][] } {
  const calls: unknown[][] = []
  return {
    calls,
    carry: async (call: AccountsCall, device: string) => {
      calls.push(['carry', call, device])
      return ANSWER
    },
  }
}

function post(one: Running, device: Awaited<ReturnType<typeof pair>>, path: string, body: unknown) {
  return ask(one, path, {
    method: 'POST',
    headers: {
      origin: one.origin,
      cookie: device.cookie,
      'content-type': 'application/json',
      [CSRF_HEADER]: device.csrf,
    },
    body: JSON.stringify(body),
  })
}

/** A paired phone: every one is the person's own. */
function theirs(one: Running) {
  return pair(one, { label: 'mine' })
}

describe('a machine’s accounts, asked from the person’s own phone', () => {
  it('hands each look and press to the window parsed, as the device’s, and answers what it says', async () => {
    const accounts = half()
    const one = await start({}, { owned: { accounts } })
    const phone = await theirs(one)
    const calls = [
      { do: 'look' },
      { do: 'use', harness: 'durable', account: null },
      { do: 'sign-out', harness: 'durable', account: 'work' },
      { do: 'add', harness: 'durable', name: 'work', kind: 'subscription' },
      {
        do: 'add',
        harness: 'durable',
        name: 'home',
        kind: 'subscription',
        folder: '~/.claude-home',
      },
      { do: 'folder', account: 'work', folder: '' },
      { do: 'move-own', folder: '~/.claude-home' },
      { do: 'own', on: false },
      { do: 'remove', account: 'work' },
      { do: 'name', harness: 'durable', name: '' },
      { do: 'key', account: 'ci', key: 'sk-test' },
    ]
    for (const body of calls) {
      const said = await post(one, phone, '/api/accounts', body)
      expect(said.status, said.text).toBe(200)
      expect(JSON.parse(said.text)).toEqual(ANSWER)
    }
    expect(accounts.calls).toEqual(calls.map((call) => ['carry', call, phone.device]))
  })

  it('takes nothing else, and is the 404 of a path nobody wired', async () => {
    const accounts = half()
    const one = await start({}, { owned: { accounts } })
    const mine = await theirs(one)
    for (const body of [
      {},
      { do: 'look', extra: 1 },
      { do: 'run', command: 'sh' },
      { do: 'use', harness: 'durable' },
      { do: 'add', harness: 'durable', name: 'work', kind: 'token' },
      { do: 'add', harness: 'durable', name: '', kind: 'subscription' },
      { do: 'remove', account: 'x'.repeat(65) },
      { do: 'own' },
      { do: 'folder', account: 'work', folder: 'x'.repeat(1025) },
      { do: 'key', account: 'ci', key: 'k'.repeat(4097) },
      { machine: 'ipax', do: 'look' },
      { machine: '', do: 'look' },
    ]) {
      expect((await post(one, mine, '/api/accounts', body)).status, JSON.stringify(body)).toBe(400)
    }
    expect(accounts.calls).toEqual([])
    const none = await start()
    const nobody = await theirs(none)
    expect((await post(none, nobody, '/api/accounts', { do: 'look' })).status).toBe(404)
    expect(MACHINE.find((route) => route.name === 'accounts')).toMatchObject({
      method: 'POST',
      here: true,
      mutates: true,
    })
    expect(MACHINE.find((route) => route.name === 'accounts sign-in')).toBeUndefined()
  })
})
