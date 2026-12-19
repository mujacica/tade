// Two plain screens whose answers come from doors there already were: the
// accounts agents run as, and the devices that may open this page. Each answer
// is put into the same shape the machine sends for the others, and a press
// here names its own door (`post`) instead of a verb.

import { momentsIn } from '../figures.js'

const part = (key, title, over = {}) => ({ key, title, said: '', rows: [], presses: [], ...over })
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
  const harnesses = [...new Map(all.map((one) => [one.harness, one])).values()]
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
                        { value: 'api-key', words: 'An API key', note: '' },
                      ],
                    }),
                  ],
                },
              ),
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
  const name = one.name ?? one.ownName ?? 'Its own sign-in'
  return row(`${one.harness}:${one.name ?? ''}`, name, {
    said: one.problem !== null ? 'Not working' : one.signedIn ? 'Signed in' : 'Not signed in',
    tone: one.problem !== null ? 'bad' : one.signedIn ? '' : 'warn',
    facts: [
      ...(one.who === null ? [] : [fact('As', one.who)]),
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
            call('Remove', { do: 'remove', account: one.name }, { sure: 'Remove it? Press again' }),
          ]),
    ],
  })
}

const AWAY = '/api/away'

/** `away` is the machine's answer, `mine` this device's id, `told` the notification standing. */
export function devicesPage(away, mine, told, now) {
  const call = (words, body, over) => press(words, { path: AWAY, body }, over)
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
      part('reach', 'Reached at', {
        said: away.listening ? '' : 'Nothing listens now.',
        rows: [
          ...away.reachable.map((one) => row(`at:${one}`, one)),
          ...(away.public === null
            ? []
            : [
                row('public', away.public.name, {
                  said: away.public.up ? 'Up' : 'Not up',
                  tone: away.public.up ? '' : 'bad',
                  facts: away.public.lines.map((one) => fact('', one.said, one.loud ? 'bad' : '')),
                }),
              ]),
        ],
      }),
      part('pair', 'Pair a device', {
        said: away.cannot ?? '',
        rows: [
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
          ...(away.code === null
            ? away.codes.map((one) =>
                row(`code:${one.device}`, 'A code waits to be used', {
                  said: `${Math.ceil(one.secondsLeft / 60)} min left`,
                }),
              )
            : [
                row('code', 'Open this link on the other device', {
                  said: `${Math.ceil(away.code.secondsLeft / 60)} min left`,
                  long: away.code.url,
                }),
              ]),
        ],
        presses: [call('Make a pairing link', { press: 'code' })],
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

/** What ends with a reload, in words. */
export const reloadSaid = (stops) =>
  stops === 1
    ? 'Nothing is done yet. 1 terminal would stop.'
    : `Nothing is done yet. ${stops} terminals would stop.`

/**
 * Starting Tade again: what it does to the work, said before the press, and a
 * second press on the number that would stop, where any would. The one place a
 * device restarts Tade; the restart bar leads here (`shell-bars.js`).
 */
export const reloadPart = (stops) =>
  part('reload', 'Restart Tade', {
    said:
      stops === 0
        ? 'It starts again on the code on disk now, and this page reconnects by itself. Agents keep working, and any that run inside the window itself are named before anything stops.'
        : `It starts again on the code on disk now, and this page reconnects by itself. ${stops === 1 ? '1 terminal runs' : `${stops} terminals run`} inside the window itself: ${stops === 1 ? 'it stops and reopens' : 'they stop and reopen'} where ${stops === 1 ? 'it was' : 'they were'}.`,
    presses: [
      press(
        stops === 0 ? 'Restart' : `Restart and stop ${stops}`,
        { does: 'reload' },
        { sure: stops === 0 ? 'Restart? Press again' : `Stop ${stops} and restart? Press again` },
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
