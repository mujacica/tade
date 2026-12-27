// Two plain screens whose answers come from doors there already were: the
// accounts agents run as, and the devices that may open this page. Each answer
// is put into the same shape the machine sends for the others, and a press
// here names its own door (`post`) instead of a verb.

import { momentsIn } from '../figures.js'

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

export function accountsPage(answer) {
  const call = (words, body, over) => press(words, { path: ACCOUNTS, body }, over)
  const all = answer.accounts ?? []
  const off = answer.own === false
  const found = [...new Map(all.map((one) => [one.harness, one])).values()]
  // With the own sign-in off and none added, there is still what adds one.
  const none = { harness: 'durable', title: 'Accounts', canAdd: true, why: null }
  const harnesses = found.length === 0 && off ? [none] : found
  return page('accounts', {
    said:
      answer.accounts === null ? (answer.said ?? 'Its harnesses could not be asked.') : answer.keys,
    parts: harnesses.map((harness) =>
      part(harness.harness, harness.title, {
        said: harness.canAdd ? '' : (harness.why ?? ''),
        presses: harness.canAdd
          ? [
              call(
                'Add an account',
                { do: 'add', harness: harness.harness },
                {
                  asks: [
                    ask('name', 'Its name'),
                    ask('kind', 'Signed in by', 'pick', {
                      value: 'subscription',
                      options: [
                        { value: 'subscription', words: 'A plan', note: '' },
                        // An API key's agents run on the own sign-in.
                        ...(off ? [] : [{ value: 'api-key', words: 'An API key', note: '' }]),
                      ],
                    }),
                    ask('folder', 'A Claude Code folder you have, like ~/.claude-work', 'line', {
                      empty: true,
                    }),
                  ],
                },
              ),
              ...(off ? [call('Use your own sign-in', { do: 'own', on: true })] : []),
            ]
          : [],
        rows: all
          .filter((one) => one.harness === harness.harness)
          .map((one) => accountRow(one, call)),
      }),
    ),
  })
}

function accountRow(one, call) {
  const name = one.name ?? one.ownName ?? 'Default'
  return row(`${one.harness}:${one.name ?? ''}`, name, {
    said: one.problem !== null ? 'Not working' : one.signedIn ? 'Signed in' : 'Not signed in',
    tone: one.problem !== null ? 'bad' : one.signedIn ? '' : 'warn',
    facts: [
      ...(one.who === null ? [] : [fact('As', one.who)]),
      ...(one.folder ? [fact('Folder', one.folder)] : []),
      ...(one.plan === null ? [] : [fact('Plan', one.plan)]),
      ...(one.problem === null ? [] : [fact('Problem', one.problem, 'bad')]),
      ...(one.windows.length === 0 ? [fact('Used', 'not known')] : []),
      ...one.windows.map((each) =>
        fact(each.label, `${Math.round(each.used)}% used`, each.used >= 90 ? 'bad' : ''),
      ),
      fact('Agents now', String(one.agents)),
      ...(one.projects.length === 0 ? [] : [fact('Projects', one.projects.join(', '))]),
      ...(one.forNewAgents ? [fact('New agents', 'use this one')] : []),
      ...(one.install === null ? [] : [fact('To install it', one.install)]),
    ],
    presses: [
      ...(one.forNewAgents
        ? []
        : [call('Use it for new agents', { do: 'use', harness: one.harness, account: one.name })]),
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
                  ask('folder', 'A signed-in Claude Code folder, like ~/.claude-work'),
                  ...(one.ownName ? [] : [ask('name', 'What to call the account')]),
                ],
              },
            ),
            call('Turn off', { do: 'own', on: false }, { sure: 'Turn it off? Press again' }),
          ]
        : []),
      ...(one.name !== null && one.kind === 'subscription'
        ? [
            call(
              'Change its folder',
              { do: 'folder', account: one.name },
              {
                asks: [
                  ask(
                    'folder',
                    'A Claude Code folder you have; empty for the one Tade makes',
                    'line',
                    {
                      value: one.folder ?? '',
                      empty: true,
                    },
                  ),
                ],
              },
            ),
          ]
        : []),
      ...(one.name !== null && one.kind === 'api-key'
        ? [
            call(
              'Set its key',
              { do: 'key', account: one.name },
              { asks: [ask('key', 'The key', 'secret')] },
            ),
          ]
        : []),
      ...(one.signedIn
        ? [
            call(
              'Sign out',
              { do: 'sign-out', harness: one.harness, account: one.name },
              {
                sure: 'Sign it out? Press again',
              },
            ),
          ]
        : []),
      ...(one.name === null
        ? []
        : [
            call(
              'Remove',
              { do: 'remove', account: one.name },
              {
                sure: one.folder
                  ? `Remove it? ${one.folder} stays, signed in. Press again`
                  : 'Remove it? Press again',
              },
            ),
          ]),
    ],
  })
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
        call('Revoke', { press: 'revoke', id: one.id }, { sure: 'Revoke it? Press again' }),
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
