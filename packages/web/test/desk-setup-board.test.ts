import { describe, expect, it } from 'vitest'
import { setupBoard } from '../src/assets/next/setup-board.js'
import { SETUP_MARK, setupPress, setupState } from '../src/assets/setup-row.js'

// Settings › Set up on this laptop (`next/setup-board.js`): the board a Tade
// Server's Setup is, made of answers there already are, its rows drawn by the
// same marks (`setup-row.js`) the server's desk draws with.

const AWAY = {
  local: { url: 'http://localhost:7417', loopback: 'http://127.0.0.1:7417' },
  remote: { url: 'https://mac.local:7418', said: 'Listening on the home network' },
  devices: [
    { id: 'dev_1', label: 'iPhone', owner: false },
    { id: 'dev_2', label: 'old link', owner: true },
  ],
  linking: null,
  cannot: null,
}
const ACCOUNTS = {
  accounts: [
    {
      harness: 'durable',
      title: 'Pi Durable',
      name: 'work',
      ownName: null,
      kind: 'subscription',
      signedIn: true,
      plan: 'Claude Max',
      problem: null,
      windows: [{ label: '5h', minutes: 300, used: 34 }],
    },
    {
      harness: 'durable',
      title: 'Pi Durable',
      name: 'key',
      ownName: null,
      kind: 'api-key',
      signedIn: true,
      plan: null,
      problem: 'the key was refused',
      windows: [],
    },
  ],
}
const PLACES = [
  { id: 'here', name: 'MacBook', kind: 'this', state: 'live', said: null },
  { id: 'dev_ipax', name: 'ipax', kind: 'server', state: 'live', said: null },
  {
    id: 'dev_box',
    name: 'build-box',
    kind: 'server',
    state: 'down',
    said: 'Not heard since 09:41',
  },
]

const rowsOf = (board: ReturnType<typeof setupBoard>, key: string) =>
  board.parts.find((one) => one.key === key)?.rows ?? []

describe('the shared row', () => {
  it('is stopped before done, a lock before nothing yet, with one press for each', () => {
    expect(setupState({ done: true, failed: 'it broke' })).toBe('failed')
    expect(setupState({ done: true })).toBe('done')
    expect(setupState({ done: false, locked: 'needs a name' })).toBe('locked')
    expect(setupState({ done: false })).toBe('todo')
    expect([
      setupPress('failed'),
      setupPress('done'),
      setupPress('locked'),
      setupPress('todo', true),
    ]).toEqual(['Fix', 'Change', null, 'Connect'])
    expect(SETUP_MARK).toEqual({ done: '✓', todo: '○', failed: '!', locked: '–' })
  })
})

describe('the laptop’s board', () => {
  it('has This machine, Servers, Models and Apps, each row a mark and one line', () => {
    const board = setupBoard(AWAY, ACCOUNTS, PLACES)
    expect(board.parts.map((one) => one.title)).toEqual([
      'This machine',
      'Servers',
      'Models',
      'Apps',
    ])
    expect(rowsOf(board, 'machine').map((one) => [one.name, one.said])).toEqual([
      ['✓ Reached at', 'https://mac.local:7418'],
      // An old machine link is not a phone.
      ['✓ Phones paired', '1 device'],
    ])
    expect(rowsOf(board, 'servers').map((one) => [one.name, one.said, one.tone])).toEqual([
      ['✓ ipax', 'linked', 'good'],
      ['! build-box', 'Not heard since 09:41', 'bad'],
    ])
    expect(rowsOf(board, 'models').map((one) => [one.name, one.said])).toEqual([
      ['✓ work', 'Claude Max · 5h 34%'],
      ['! key', 'the key was refused'],
    ])
    // A laptop never holds a second Slack app: the Server's connections are said as the Server's.
    expect(board.parts.find((one) => one.key === 'apps')?.said).toContain('the Server’s')
  })

  it('links a Server by its address, and opens its approval page with the code already in it', () => {
    const asked = setupBoard(AWAY, ACCOUNTS, PLACES)
    const link = asked.parts.find((one) => one.key === 'servers')?.presses[0]
    expect(link).toMatchObject({
      words: 'Link a Server',
      post: { path: '/api/away', body: { press: 'link' } },
    })
    const linking = setupBoard(
      {
        ...AWAY,
        linking: {
          server: 'ipax',
          approve: 'https://ipax.example/link#BCDF-GHJK',
          code: 'BCDF-GHJK',
          fingerprint: 'x',
          minutes: 10,
        },
      },
      ACCOUNTS,
      PLACES,
    )
    const row = rowsOf(linking, 'servers').find((one) => one.key === 'linking')
    expect(row).toMatchObject({
      url: 'https://ipax.example/link#BCDF-GHJK',
      name: '○ Linking to ipax',
    })
  })

  it('says the accounts could not be asked, rather than that there are none', () => {
    const board = setupBoard(AWAY, null, [])
    expect(board.parts.find((one) => one.key === 'models')?.said).toBe(
      'The accounts could not be asked.',
    )
    expect(rowsOf(board, 'models')).toEqual([])
  })
})
