// Settings › Set up on this laptop (`server-setup-simple.md` §5): the same
// board a Tade Server's Setup is, drawn by the same row (`setup-row.js`) —
// a mark, one line, one press — in four groups:
//
// - **This machine**: where this page is reached, and the phones paired.
// - **Servers**: each linked Tade Server, and *Link a Server*, which opens that
//   server's approval page with the code already in it.
// - **Models**: each signed-in account and key, with what pays and how full
//   its plan's window is; the routes are the Models settings.
// - **Apps**: the server's connections live on the server, said so, with a way
//   to it: a laptop never holds a second Slack app.
//
// Made out of answers there already are — `/api/away`, `/api/accounts`, the
// rail's places — into the plain screen's shape, so it is drawn as every
// other Settings screen is. Pure: no DOM, no clock.

import { SETUP_MARK, SETUP_STATE, setupState } from '../setup-row.js'

const part = (key, title, over = {}) => ({
  key,
  title,
  said: '',
  blocks: [],
  rows: [],
  presses: [],
  ...over,
})
const press = (words, post, over = {}) => ({
  verb: '',
  about: '',
  was: '',
  typed: {},
  asks: [],
  sure: '',
  off: '',
  words,
  post,
  ...over,
})

/** The tone a state's line is said in on this page (`plain.css`'s `is-…`). */
const LINE_TONE = { done: 'good', todo: '', failed: 'bad', locked: '' }

/**
 * One board row: its mark and its state's word before its name, its one line
 * in its tone, and its one press where there is one.
 */
function boardRow(key, name, known, over = {}) {
  const state = setupState(known)
  return {
    key,
    name: `${SETUP_MARK[state]} ${name}`,
    said: known.failed ?? known.locked ?? known.said ?? SETUP_STATE[state],
    tone: LINE_TONE[state],
    facts: [],
    long: '',
    url: '',
    to: null,
    file: null,
    presses: [],
    state,
    ...over,
  }
}

const AWAY = '/api/away'

/**
 * The board. `away` is `/api/away`'s answer, `accounts` is `/api/accounts`'
 * (or null where it could not be asked), `places` the rail's places.
 */
export function setupBoard(away, accounts, places) {
  const call = (words, body, over) => press(words, { path: AWAY, body }, over)
  const remote = away?.remote ?? null
  const local = away?.local ?? null
  const phones = (away?.devices ?? []).filter((one) => one.owner !== true)
  const servers = (places ?? []).filter((one) => one.kind === 'server')
  const signed = (accounts?.accounts ?? []).filter((one) => one.signedIn)
  return {
    page: 'setup',
    at: '',
    tabs: [],
    by: [],
    said: '',
    next: null,
    why: null,
    parts: [
      part('machine', 'This machine', {
        rows: [
          boardRow('reached', 'Reached at', {
            done: local !== null || (remote?.url ?? null) !== null,
            said: remote?.url ?? local?.url ?? null,
            locked: away?.cannot ?? null,
          }),
          boardRow(
            'phones',
            'Phones paired',
            {
              done: phones.length > 0,
              said:
                phones.length === 0
                  ? 'None yet: pair one from Devices'
                  : `${phones.length} ${phones.length === 1 ? 'device' : 'devices'}`,
            },
            { to: { page: 'devices', at: '' } },
          ),
        ],
      }),
      part('servers', 'Servers', {
        said: 'A Tade Server this laptop is linked to: its agents, its Inbox and its Setup, from here.',
        rows: [
          ...servers.map((one) =>
            boardRow(`server:${one.id}`, one.name, {
              done: one.state === 'live',
              failed: one.state === 'down' ? (one.said ?? 'Not reached now') : null,
              said: one.state === 'live' ? 'linked' : (one.said ?? 'linking'),
            }),
          ),
          ...(away?.linking
            ? [
                boardRow(
                  'linking',
                  `Linking to ${away.linking.server}`,
                  {
                    done: false,
                    said: `Approve it there with your passkey: code ${away.linking.code}`,
                  },
                  {
                    // Opens that server's desk with the code already in it (`/link#CODE`).
                    url: away.linking.approve,
                  },
                ),
              ]
            : []),
        ],
        presses: [
          call(
            'Link a Server',
            { press: 'link' },
            {
              asks: [
                {
                  name: 'url',
                  label: 'Its https address',
                  kind: 'line',
                  value: '',
                  options: [],
                  empty: false,
                },
              ],
            },
          ),
        ],
      }),
      part('models', 'Models', {
        said:
          accounts === null
            ? 'The accounts could not be asked.'
            : 'Which model each kind of work runs on is the Models settings.',
        rows: [
          ...signed.map((one) =>
            boardRow(
              `account:${one.harness}:${one.name ?? ''}`,
              one.name ?? one.ownName ?? `${one.title}, its own sign-in`,
              {
                done: one.problem === null,
                failed: one.problem,
                said: [
                  one.kind === 'subscription' ? (one.plan ?? 'a plan') : 'pay per use, on the key',
                  ...one.windows.map((window) => `${window.label} ${window.used}%`),
                ].join(' · '),
              },
              { to: { page: 'accounts', at: '' } },
            ),
          ),
          ...(signed.length === 0 && accounts !== null
            ? [
                boardRow(
                  'accounts',
                  'No account signed in',
                  { done: false, said: 'Sign in under Accounts' },
                  { to: { page: 'accounts', at: '' } },
                ),
              ]
            : []),
        ],
        presses: [
          { ...press('Choose who uses which', null), to: { page: 'settings', at: 'models' } },
        ],
      }),
      part('apps', 'Apps', {
        said:
          servers.length === 0
            ? 'Slack, Linear and Jira are a Tade Server’s: link one to connect them there.'
            : 'Slack, Linear and Jira are the Server’s, connected on its Setup: this laptop never holds a second app.',
        rows: servers.map((one) =>
          boardRow(`apps:${one.id}`, `On ${one.name}`, {
            done: one.state === 'live',
            said: 'Manage its connections on its Setup',
          }),
        ),
      }),
    ],
  }
}
