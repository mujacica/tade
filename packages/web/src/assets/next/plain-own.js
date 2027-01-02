// Two plain screens whose answers come from doors there already were: the
// accounts agents run as, and the devices that may open this page. Each answer
// is put into the same shape the machine sends for the others, and a press
// here names its own door (`post`) instead of a verb.

import { momentsIn } from '../figures.js'
import { marksOf } from './account-marks.js'

const part = (key, title, over = {}) => ({
  key,
  title,
  said: '',
  blocks: [],
  rows: [],
  presses: [],
  ...over,
})
const row = (key, name, over = {}) => ({
  key,
  name,
  said: '',
  tone: '',
  facts: [],
  long: '',
  url: '',
  to: null,
  file: null,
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
const ask = (name, label, kind = 'line', over = {}) => ({
  name,
  label,
  kind,
  value: '',
  options: [],
  empty: false,
  ...over,
})
const page = (name, over) => ({
  page: name,
  at: '',
  tabs: [],
  by: [],
  said: '',
  parts: [],
  next: null,
  why: null,
  ...over,
})
const fact = (name, words, tone = '') => ({ name, words, tone })

const ACCOUNTS = '/api/accounts'

/** What asks for the machine's accounts. */
export const ACCOUNTS_ASKED = { do: 'look' }

/** A folder the person has; left empty, the one Tade makes. */
const folderAsk = (value = '', empty = true) =>
  ask('folder', 'Its folder (a Claude Code folder you already keep, like ~/.claude-work)', 'line', {
    value,
    empty,
  })

/** An account on a server of the person's own: `core/src/endpoint.ts`'s `ENDPOINT`. */
const CUSTOM = 'endpoint'

const endpointAsk = (value = '') =>
  ask('endpoint', 'Its address, up to what comes before /chat/completions', 'line', { value })
const headersAsk = () =>
  ask('headers', 'Headers sent with every request, one a line, as Name: value', 'text', {
    empty: true,
  })
const modelAsk = (value = '') =>
  ask('model', 'The model it runs where nothing names one; empty for its only one', 'line', {
    value,
    empty: true,
  })

/** Why a key account carries no project yet: `account-cards.ts`'s `KEY_CANNOT_CARRY`. */
const KEY_CANNOT_CARRY =
  'Can’t carry project work yet: an agent on a key runs on your own sign-in today.'

/**
 * Settings › Accounts, its own place in the menu: who Tade runs as, then one
 * card per account showing only what that account can tell — a plan's
 * windows, a key's spend — with its one main act as a button and the rest
 * behind its name; then what this machine pays with that is no account yet.
 * Every sentence about which projects an account may carry is the machine's,
 * worked out from the separation rules (`carriesSaid`), never written here.
 */
export function accountsPage(answer) {
  const call = (words, body, over) => press(words, { path: ACCOUNTS, body }, over)
  const all = answer.accounts ?? []
  const off = answer.own === false
  const harness = all[0]?.harness ?? 'durable'
  const canAdd = all.length === 0 || all.some((one) => one.canAdd)
  const providers = answer.providers ?? []
  // Nothing could be asked: said, and nothing drawn as though it had been.
  if (answer.accounts === null)
    return page('accounts', { said: answer.said ?? 'Its harnesses could not be asked.', parts: [] })
  return page('accounts', {
    said:
      answer.accounts === null
        ? (answer.said ?? 'Its harnesses could not be asked.')
        : 'Who your agents and Tade run as, the models each has, and what each has left or has spent.',
    parts: [
      tadePart(answer, call),
      part('add', '', {
        said: answer.ownUsed ?? '',
        presses: [
          ...(canAdd ? [addPress(harness, providers, off, call)] : []),
          ...(all.length > 0 ? [call('Refresh models', { do: 'models' })] : []),
        ],
      }),
      ...all.map((one) => accountPart(one, call, marksOf(all.map(accountName)))),
      ...(off ? [ownPart(answer, call)] : []),
      ...machineParts(answer),
      part('keys', '', { said: answer.keys ?? '' }),
    ],
  })
}

/** "Tade runs as": only accounts allowed to see every project, the rest named with why not. */
function tadePart(answer, call) {
  const tade = answer.tade ?? { account: null, offers: [] }
  const now = tade.offers.find((one) => one.account === tade.account)
  const others = tade.offers.filter((one) => one.account !== tade.account)
  const may = others.filter((one) => one.off === '')
  const next = tade.next ?? []
  // With the own sign-in off, nobody's account is not it: Tade was not started.
  const runs = now?.words ?? (answer.own === false ? 'no account yet' : 'your own sign-in')
  return part('tade', 'Tade runs as', {
    said: 'Only accounts allowed to see every project: Tade’s conversation has every project in it. Changing it asks first.',
    rows: [
      row('tade-now', runs, {
        said: 'now',
        facts: [
          ...(others.length === 0
            ? []
            : [
                fact(
                  'When its plan is full',
                  next.length === 0 ? 'it stays there' : `it goes on as ${next.join(', then ')}`,
                ),
              ]),
          ...others.filter((one) => one.off !== '').map((one) => fact(one.words, one.off, 'quiet')),
        ],
        presses:
          may.length === 0
            ? []
            : [
                call(
                  'When its plan is full',
                  { do: 'tade-next' },
                  {
                    asks: [
                      ask('account', 'Go on as', 'pick', {
                        value: '',
                        options: [
                          { value: '', words: 'Stay there', note: 'It waits for room.' },
                          ...may.map((one) => ({
                            value: one.account ?? 'default',
                            words: one.words,
                            note: 'And back once there is room.',
                          })),
                        ],
                      }),
                    ],
                  },
                ),
                call(
                  'Move Tade',
                  { do: 'tade' },
                  {
                    asks: [
                      ask('account', 'To', 'pick', {
                        value: may[0].account ?? '',
                        options: may.map((one) => ({
                          value: one.account ?? '',
                          words: one.words,
                          note: 'Tade starts again there, its conversation with it, once its turn is over.',
                        })),
                      }),
                    ],
                  },
                ),
              ],
      }),
    ],
  })
}

/** The providers that may be paid for one way, by their ids. */
const providersPaying = (providers, kind) =>
  providers.filter((one) => one.pays.includes(kind)).map((one) => one.id)

/** Add an account: the provider first, then how it pays, then only what that kind needs. */
function addPress(harness, providers, off, call) {
  return call(
    'Add an account',
    { do: 'add', harness },
    {
      main: true,
      asks: [
        ask('provider', 'Provider', 'pick', {
          value: 'anthropic',
          options: providers.map((one) => ({
            value: one.id,
            words: one.title,
            note:
              one.id === 'anthropic'
                ? 'A plan you sign in to, with your CLAUDE.md, skills and plugins in its folder; or an API key.'
                : one.id === CUSTOM
                  ? 'Any OpenAI-compatible server: its address, and the headers and key it wants.'
                  : `An API key. ${KEY_CANNOT_CARRY}`,
          })),
        }),
        // Only the kinds the provider chosen above has (`when`).
        ask('kind', 'Pays by', 'pick', {
          value: 'subscription',
          options: [
            {
              value: 'subscription',
              words: 'A plan',
              note: '',
              when: { ask: 'provider', is: providersPaying(providers, 'subscription') },
            },
            {
              value: CUSTOM,
              words: 'Its own key or headers',
              note: '',
              when: { ask: 'provider', is: providersPaying(providers, CUSTOM) },
            },
            // A key account's agents run on the own sign-in, so with it off a Claude key is not
            // offered: it would carry nothing. Another provider's says it carries nothing yet.
            ...(providersPaying(providers, 'api-key').filter((id) => !off || id !== 'anthropic')
              .length === 0
              ? []
              : [
                  {
                    value: 'api-key',
                    words: 'An API key',
                    note: 'Set the key on its card once it is added.',
                    when: {
                      ask: 'provider',
                      is: providersPaying(providers, 'api-key').filter(
                        (id) => !off || id !== 'anthropic',
                      ),
                    },
                  },
                ]),
          ],
        }),
        ask('name', 'Its name'),
        // A folder, and what it says about CLAUDE.md, only for a Claude plan.
        { ...folderAsk(), when: { ask: 'kind', is: ['subscription'] } },
        ...[
          endpointAsk(),
          ask('key', 'Its API key, if it wants one', 'secret', { empty: true }),
          headersAsk(),
          modelAsk(),
        ].map((one) => ({ ...one, when: { ask: 'provider', is: [CUSTOM] } })),
      ],
    },
  )
}

/** An account as every page names it. */
const accountName = (one) => one.name ?? one.ownName ?? 'Claude Code on this machine'

/** One account's card: what it can tell, its main act, and the rest in its menu. */
function accountPart(one, call, coloured) {
  const key = one.kind === 'api-key'
  const custom = one.kind === CUSTOM
  const name = accountName(one)
  const state =
    one.problem !== null
      ? 'Not working'
      : custom
        ? 'Ready'
        : key
          ? one.signedIn
            ? 'Has a key'
            : 'No key yet'
          : one.signedIn
            ? 'Signed in'
            : 'Signed out'
  const marks = [
    `${one.provider}${key ? ' · API key' : one.plan ? ` · ${one.plan}` : ''}`,
    state,
    ...(one.forTade ? ['Tade'] : []),
    ...(one.everyProject ? ['Sees every project'] : []),
    ...(one.company ? [`${one.company}’s`] : []),
  ]
  // Its one main act: a key to set or change. A plan signs in on the machine
  // (`tade accounts login`), which a page cannot run, so it has none here.
  const main = key
    ? [
        call(
          one.signedIn ? 'Change key' : 'Set its key',
          { do: 'key', account: one.name },
          { asks: [ask('key', `${one.provider} key`, 'secret')], main: true },
        ),
      ]
    : custom
      ? [
          call(
            'Change',
            { do: 'endpoint', account: one.name },
            {
              asks: [endpointAsk(one.endpoint ?? ''), modelAsk(one.model ?? '')],
              main: true,
            },
          ),
        ]
      : []
  return part(`account:${one.harness}:${one.name ?? ''}`, name, {
    mark: coloured.get(name),
    marks,
    half: true,
    said: key ? KEY_CANNOT_CARRY : '',
    rows: [
      row(`facts:${one.name ?? ''}`, '', {
        facts: [
          ...(custom
            ? [fact('At', one.endpoint ?? '')]
            : one.who === null
              ? []
              : [fact('As', one.who)]),
          ...(one.folder ? [fact('Folder', one.folder)] : []),
          ...(one.problem === null ? [] : [fact('Problem', one.problem, 'bad')]),
          ...(!key && !one.signedIn && one.canSignIn && one.name !== null
            ? [fact('To sign in', `tade accounts sign-in ${one.name}, on the machine`, 'warn')]
            : []),
          ...(key
            ? [
                fact(
                  'Spent',
                  one.spent
                    ? `${one.spent} (Tade’s own count; billed per token)`
                    : 'nothing counted yet',
                ),
              ]
            : custom
              ? []
              : one.windows.length === 0
                ? [fact('Used', 'not reported yet', 'quiet')]
                : one.windows.map((each) =>
                    fact(
                      each.label,
                      `${Math.round(each.used)}% used`,
                      each.used >= 90 ? 'bad' : '',
                    ),
                  )),
          fact('Projects', one.carries),
          ...(one.agents > 0 ? [fact('Agents now', String(one.agents))] : []),
          ...(one.models ? [fact('Models', one.models)] : []),
          ...(one.install === null ? [] : [fact('To install it', one.install)]),
        ],
        presses: [...main, ...menuOf(one, call).map((each) => ({ ...each, menu: true }))],
      }),
    ],
  })
}

/** What is done to an account less often: rename, change folder, sign out, remove. */
function menuOf(one, call) {
  const key = one.kind !== 'subscription'
  return [
    ...(one.kind === CUSTOM
      ? [
          call(
            'Set its key',
            { do: 'key', account: one.name },
            { asks: [ask('key', 'Its API key; empty takes it away', 'secret', { empty: true })] },
          ),
          call(
            'Set its headers',
            { do: 'headers', account: one.name },
            {
              asks: [
                {
                  ...headersAsk(),
                  label: 'Headers, one a line, as Name: value, in place of the ones it has',
                },
              ],
            },
          ),
        ]
      : []),
    ...(one.name === null
      ? [
          call(
            'Rename',
            { do: 'name', harness: one.harness },
            {
              asks: [
                ask('name', 'What to call it', 'line', { value: one.ownName ?? '', empty: true }),
              ],
            },
          ),
          call(
            'Move to a folder',
            { do: 'move-own' },
            {
              asks: [
                folderAsk('', false),
                ...(one.ownName ? [] : [ask('name', 'What to call it')]),
              ],
            },
          ),
          call('Turn off', { do: 'own', on: false }),
        ]
      : []),
    ...(one.name !== null
      ? [
          call(
            'Rename',
            { do: 'rename', account: one.name },
            { asks: [ask('name', 'Its new name', 'line', { value: one.name })] },
          ),
        ]
      : []),
    ...(one.name !== null && !key
      ? [
          call(
            'Change folder',
            { do: 'folder', account: one.name },
            { asks: [folderAsk(one.folder ?? '')] },
          ),
        ]
      : []),
    ...(one.signedIn && !key
      ? [call('Sign out', { do: 'sign-out', harness: one.harness, account: one.name })]
      : []),
    ...(one.name === null
      ? []
      : [
          call(
            'Remove',
            { do: 'remove', account: one.name },
            {
              sure: `Remove it? ${one.folder ? `${one.folder} stays, signed in. ` : ''}Press again`,
            },
          ),
        ]),
  ]
}

/** Claude Code's own ~/.claude sign-in, turned off: always a card, with the way back. */
function ownPart(answer, call) {
  return part('own', 'Claude Code on this machine', {
    marks: ['Claude', 'Off'],
    half: true,
    said: '~/.claude is not used while this is off: nothing runs as it, and its name is shown nowhere else.',
    presses: [call('Use it again', { do: 'own', on: true })],
    rows: answer.ownName ? [row('own-name', '', { facts: [fact('Called', answer.ownName)] })] : [],
  })
}

/** What this machine pays with that is no account: read only, and no project can link it yet. */
function machineParts(answer) {
  const keys = answer.machine ?? []
  if (keys.length === 0) return []
  return [
    part('machine', 'On this machine', {
      said: 'Keys this machine has that are no account. No project can link them yet.',
      rows: keys.map((one) =>
        row(`machine:${one.provider}`, one.provider, {
          said: 'API key',
          tone: 'quiet',
          facts: [fact('From', one.where)],
        }),
      ),
    }),
  ]
}

const AWAY = '/api/away'

/** `away` is the machine's answer, `mine` this device's id, `told` the notification standing. */
export function devicesPage(away, mine, told, now) {
  const call = (words, body, over) => press(words, { path: AWAY, body }, over)
  const local = away.local ?? null
  const remote = away.remote ?? null
  const laptopCode = laptopCodeOf(away.code?.url)
  const pairingRows =
    away.code === null
      ? away.codes.map((one) =>
          row(`code:${one.device}`, 'A code waits to be used', {
            said: `${Math.ceil(one.secondsLeft / 60)} min left`,
          }),
        )
      : [
          row(
            'code',
            laptopCode
              ? 'Optional pairing link for this laptop'
              : 'Pairing link for the other device',
            {
              said: `${Math.ceil(away.code.secondsLeft / 60)} min left`,
              long: away.code.url,
              presses: [press('Copy pairing link', { does: 'copy', text: away.code.url })],
            },
          ),
        ]
  const qrBlock = (name) =>
    away.code?.qr === undefined
      ? []
      : [{ name, words: away.code.qr.join('\n'), code: true, qr: true }]
  return page('devices', {
    said: away.problem ?? '',
    parts: [
      part('this', 'This device', {
        rows: [
          row('told', 'Notifications', {
            said: told.on ? 'On' : 'Off',
            long: told.said,
            presses: told.can
              ? [
                  press(told.on ? 'Turn them off' : 'Turn them on', { does: 'notify' }),
                  ...(told.on ? [press('Show a test', { does: 'notify-test' })] : []),
                ]
              : [],
          }),
        ],
        presses: [
          press('Sign out this device', { does: 'sign-out' }, { sure: 'Sign out? Press again' }),
        ],
      }),
      part('laptop', 'This laptop', {
        half: true,
        said:
          local === null
            ? 'Nothing listens on localhost now.'
            : 'No pairing or passkey needed here.',
        blocks: laptopCode ? qrBlock('Scan this optional pairing QR on this laptop') : [],
        rows: [
          ...(local === null
            ? []
            : [
                row('localhost', local.url, {
                  long: `Also ${local.loopback}`,
                  facts: [fact('Access', 'Open directly in a browser on this laptop', 'good')],
                  presses: [
                    press('Copy localhost address', {
                      does: 'copy',
                      text: local.url,
                    }),
                  ],
                }),
              ]),
          ...(laptopCode ? pairingRows : []),
        ],
        presses:
          remote === null || remote.url === null
            ? [
                call(away.code === null ? 'Show optional pairing QR' : 'Make a new pairing link', {
                  press: 'code',
                }),
              ]
            : [],
      }),
      part('phone', 'Phone & other devices', {
        half: true,
        said:
          away.cannot ??
          (remote === null
            ? 'Nothing listens now.'
            : remote.url === null
              ? `Not set up — ${remote.said}`
              : remote.said),
        blocks: laptopCode ? [] : qrBlock('Scan this QR code with the phone'),
        rows: [
          ...(remote?.url === null || remote === null
            ? []
            : [
                row('https', remote.url, {
                  url: remote.url,
                  facts: [fact('Access', 'Pairing and a passkey are required', 'warn')],
                  presses: [press('Copy HTTPS address', { does: 'copy', text: remote.url })],
                }),
              ]),
          ...(away.public === null
            ? []
            : [
                row('public', away.public.name, {
                  said: away.public.up ? 'Up' : 'Not up',
                  tone: away.public.up ? '' : 'bad',
                  facts: away.public.lines.map((one) => fact('', one.said, one.loud ? 'bad' : '')),
                }),
              ]),
          // A device at the door with this machine's own code: let in or turned away here.
          ...(away.asking === null || away.asking === undefined
            ? []
            : [
                row('asking', `${away.asking.label || 'A device'} asks to pair`, {
                  said: 'Waiting for you',
                  tone: 'warn',
                  facts: [fact('From', away.asking.from)],
                  presses: [
                    call(
                      'Let it in',
                      { press: 'allow', at: away.asking.at, allow: true },
                      { sure: 'It will do anything you can. Let it in? Press again' },
                    ),
                    call('Turn it away', { press: 'allow', at: away.asking.at, allow: false }),
                  ],
                }),
              ]),
          ...(laptopCode ? [] : pairingRows),
        ],
        presses:
          remote === null || remote.url === null
            ? []
            : [
                call(away.code === null ? 'Show QR and pairing code' : 'Make a new pairing link', {
                  press: 'code',
                }),
              ],
      }),
      // This machine linked to a Tade Server, approved at that server's desk with
      // your passkey, as `tade server link` does.
      part('link', 'Link a Tade Server', {
        rows:
          away.linking === null || away.linking === undefined
            ? []
            : [
                row('linking', `Approve it at ${away.linking.server}’s desk`, {
                  said: `code ${away.linking.code}`,
                  facts: [
                    fact('Code', away.linking.code),
                    fact('Key', away.linking.fingerprint),
                    fact('Good for', `${away.linking.minutes} min`),
                  ],
                  long: away.linking.approve,
                }),
              ],
        presses: [call('Link one', { press: 'link' }, { asks: [ask('url', 'Its https address')] })],
      }),
      part('devices', 'Devices', {
        said: away.devices.length === 0 ? 'None is paired.' : '',
        rows: away.devices.map((one) =>
          row(one.id, one.label, {
            said: one.id === mine ? 'This one' : one.live ? 'Open now' : '',
            facts: [
              fact('From', one.from),
              fact('Paired', whenSaid(one.pairedAt, now)),
              ...(one.readsOnly === undefined ? [] : [fact('Reads only', one.readsOnly, 'warn')]),
              ...(one.owner === true
                ? [fact('Is', 'an old machine link, which does nothing')]
                : []),
            ],
            presses:
              one.id === mine
                ? []
                : [
                    call(
                      'Sign it out',
                      { press: 'revoke', device: one.id },
                      {
                        sure: 'Sign it out? Press again',
                      },
                    ),
                  ],
          }),
        ),
        presses: [
          call(
            'Sign out every device',
            { press: 'revoke all' },
            {
              sure: 'Sign out every device, this one too? Press again',
            },
          ),
        ],
      }),
    ],
  })
}

/** Whether a pairing link belongs on this laptop, rather than on a phone's card. */
function laptopCodeOf(url) {
  if (typeof url !== 'string') return false
  try {
    const at = new URL(url)
    return at.protocol === 'http:' && (at.hostname === 'localhost' || at.hostname === '127.0.0.1')
  } catch (err) {
    if (err instanceof TypeError) return false
    throw err
  }
}

/** Where notifications stand on this device, in words. */
export const toldOf = (state, { ON, OFF, PUSH_SAID }) => ({
  on: state === ON,
  can: state === ON || state === OFF,
  said:
    state === ON || state === OFF ? '' : sentenceOf(PUSH_SAID[state] ?? 'This machine sends none.'),
})

/** Words said on a line of their own, as a sentence: its capital and its stop. */
const sentenceOf = (words) => {
  const whole = `${words[0]?.toUpperCase() ?? ''}${words.slice(1)}`
  return /[.?!]$/.test(whole) ? whole : `${whole}.`
}

const DAY = 86_400_000
const whenSaid = (at, now) => {
  const days = Math.floor((now - at) / DAY)
  return days <= 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`
}

/** The window panel's warning, in the page's own copy (`core/reload.ts`). */
export const reloadWarning = (stops) =>
  stops === 0
    ? 'Agents keep working, and the conversation carries on.'
    : `${stops === 1 ? '1 terminal is' : `${stops} terminals are`} open in this window. Reloading closes them. Agents keep working.`

/**
 * Reload Tade: the warning before the press, then one confirmation tap on the
 * count the machine answered. The first press only asks; `armed` says the
 * warning is now the confirmation's own words. The reload bar offers the same
 * warning and confirmation directly.
 */
export const reloadPart = (stops, armed = false) =>
  part('reload', 'Reload Tade', {
    // Nought before the first answer means *not looked*, not *nothing closes*.
    said:
      !armed && stops === 0
        ? 'Reload Tade on the code on disk now. Agents keep working; any terminals that would close are named before you confirm.'
        : reloadWarning(stops),
    presses: [
      press(
        'Reload',
        { does: 'reload' },
        {
          verb: 'reload',
          was: String(stops),
          typed: { stops, confirm: armed },
          sure: armed ? `${reloadWarning(stops)} Reload? Press again` : '',
        },
      ),
    ],
  })

/**
 * One part of a plain screen with the moments in its words said for this
 * device (`momentsIn`): only words that are read, never what a press sends back.
 */
export function partInLocalTime(part, now) {
  const say = (words) => momentsIn(words, now)
  return {
    ...part,
    title: say(part.title),
    said: say(part.said),
    rows: part.rows.map((row) => ({
      ...row,
      said: say(row.said),
      long: say(row.long),
      facts: row.facts.map((one) => ({ ...one, words: say(one.words) })),
    })),
    ...(part.blocks === undefined
      ? {}
      : { blocks: part.blocks.map((one) => ({ ...one, words: say(one.words) })) }),
  }
}

const SHARES = '/api/shares'

/** Until when, in days and in words: `6 days left`, `under a day left`. */
export function leftSaid(until, now) {
  const left = Date.parse(until) - now
  if (!(left > 0)) return 'expired'
  const days = Math.floor(left / 86_400_000)
  return days < 1 ? 'under a day left' : `${days} day${days === 1 ? '' : 's'} left`
}

/**
 * Settings › Shares: every live link this machine handed out, newest first,
 * with read-only one toggle and a revoke each (`/api/shares`). A reader's
 * comments are the Inbox's; here they are only counted.
 */
export function sharesPage(answer, now) {
  const call = (words, body, over) => press(words, { path: SHARES, body }, over)
  const rows = [...answer.shares].reverse().map((one) =>
    row(`share:${one.id}`, one.title, {
      said: leftSaid(one.until, now),
      long: `${one.task.slice(one.task.indexOf('/') + 1)} in ${one.project}`,
      facts: [
        fact('Readers', one.comments ? 'read and comment' : 'read only'),
        ...(one.waiting.length === 0
          ? []
          : [fact('Waiting in your Inbox', `${one.waiting.length}`, 'warn')]),
      ],
      presses: [
        call(one.comments ? 'Make it read-only' : 'Let readers comment', {
          press: 'set',
          id: one.id,
          comments: !one.comments,
        }),
        call('Revoke', { press: 'revoke', id: one.id }),
      ],
    }),
  )
  return page('shares', {
    said: answer.enabled
      ? `${answer.shares.length} of ${answer.most} live. A new link lasts ${answer.days} day${answer.days === 1 ? '' : 's'}; anyone with one reads what it opens until it expires or you revoke it.`
      : 'Share links are off in Settings › Shares: no link opens anything now.',
    parts: [
      part('live', 'Live links', {
        said:
          rows.length === 0 ? 'Nothing is shared. Share on a document or a change makes one.' : '',
        rows,
      }),
    ],
  })
}
