// The desk's people (the Server spike's §3.2 and §3.4, design §7.1, §7.2):
// taking an invitation up (`/join#i=…`), and in the frame **People** — who uses
// the server, for an owner or admin — and **You** — what you may do here, the
// accounts your requests come from, your seat, your Tade and your devices.
//
// What is drawn is `GET /v1/people` and `GET /v1/me` (`desk-people.ts`), put in
// words by `people.js`. **Every sentence about who may change what is the
// server's**: a role segment it would refuse carries the rule's own words, and
// a refused press is said as the server said it. The server checks every press
// whatever the page offered.
//
// **A change is a press.** The page is behind its door's passkey login, so a
// role, a grant or Start it again asks for nothing more; taking somebody off,
// revoking a device, unlinking an account and taking an invitation back get
// the confirm sheet. Read when opened and after every press, never on a clock.

import {
  accountsOf,
  deviceLine,
  filtersOf,
  initialsOf,
  PLATFORMS,
  personLine,
  ROLE_WORDS,
  reachLine,
  reachPressed,
  roleNote,
  seatLine,
  shown,
  tadeLine,
} from '/desk/people.js'
import { exportFile } from '/desk/records.js'
import { save } from '/desk/records-view.js'
import { signInFlow, toldOf } from '/desk/sign-in-view.js'

/** Put children in an element, leaving out what is not there. */
const fill = (element, ...children) =>
  element.replaceChildren(
    ...children.flat().filter((one) => one !== null && one !== undefined && one !== false),
  )

/** A press on one of the desk's routes, as the signed-in session: what the server said, or why not. */
async function pressed(authed, path, body) {
  const done = await authed.post(path, body)
  if (done.status >= 300) throw new Error(done.json?.why ?? `the server answered ${done.status}`)
  return done.json
}

/** A kv row: its name, what it is now, and a control on the right. */
function kv(h, name, now, ...control) {
  return h(
    'div',
    { class: 'kv person-kv' },
    h('div', {}, h('div', { class: 'name' }, name), now ? h('div', { class: 'val' }, now) : null),
    control.length > 0 ? h('div', { class: 'ctl' }, ...control) : null,
  )
}

/** A segment of choices, the one pressed lit, the refused ones struck out with the server's words. */
function segment(h, label, options, pressedKey, onPress, { disabled = false } = {}) {
  return h(
    'div',
    { class: 'seg', role: 'group', 'aria-label': label },
    ...options.map((one) =>
      h(
        'button',
        {
          type: 'button',
          'aria-pressed': String(pressedKey === one.key),
          'data-key': one.key,
          class: one.refused && one.key !== pressedKey ? 'x-out' : null,
          title: one.refused ?? null,
          disabled: disabled || (one.refused !== null && one.key !== pressedKey),
          onclick: () => (pressedKey === one.key ? undefined : onPress(one.key)),
        },
        one.word,
      ),
    ),
  )
}

/** Somebody's tile: their initials. */
const tile = (h, person) => h('span', { class: 'av', 'aria-hidden': 'true' }, initialsOf(person))

/** The words a confirm sheet names somebody by. */
const nameOf = (person) => person.name ?? person.id

/**
 * The People screen, for an owner or admin. `authed` is the desk's own HTTP
 * routes with the session (`read` answers the status and body, so a refusal is
 * said); `confirm` is the sheet for what cannot be undone.
 */
export function peopleScreen({ h, icon, authed, confirm }) {
  let data = null
  let problem = null
  /** Who is open in the pane: a user's id, or `invite`. */
  let chosen = null
  let picked = false
  let filter = 'all'
  let find = ''
  /** What the last press came to, drawn in the pane until it is read again. */
  let told = ''
  /** An invitation's link, shown once. */
  let link = null
  const list = h('section', { class: 'list' })
  const pane = h('div', { class: 'pane' })
  const element = h('div', { class: 'split people' }, list, pane)
  const search = h('input', {
    class: 'find',
    type: 'search',
    placeholder: 'Find a person',
    'aria-label': 'Find a person',
    autocomplete: 'off',
    spellcheck: 'false',
  })
  search.addEventListener('input', () => {
    find = search.value
    drawList()
  })

  async function read() {
    try {
      const got = await authed.read('/v1/people')
      if (got.status !== 200)
        throw new Error(got.json?.why ?? 'Who uses the server could not be read.')
      data = got.json
      problem = null
    } catch (error) {
      problem = error.message
    }
    draw()
  }

  /** A press, with what it came to said in the pane; then everything is read again. */
  async function press(path, body, sure) {
    if (sure && !(await confirm(sure))) return
    told = 'Asking the server…'
    link = null
    draw()
    try {
      const done = await pressed(authed, path, body)
      told = done?.said ?? 'Done.'
      if (done?.url) link = { url: done.url, until: done.until }
    } catch (error) {
      told = error.message
    }
    await read()
  }

  const back = () => {
    picked = false
    draw()
  }

  function personRow(person) {
    return h(
      'div',
      {
        class: 'row person',
        'data-user': person.id,
        'aria-current': person.id === chosen ? 'true' : null,
        onclick: () => {
          chosen = person.id
          picked = true
          told = ''
          link = null
          draw()
        },
      },
      h('span', { class: 'g' }, tile(h, person)),
      h('button', { class: 'title', type: 'button' }, nameOf(person)),
      h('span', { class: 'age' }, person.you ? 'you' : ''),
      h('span', { class: 'line' }, personLine(person)),
      h(
        'span',
        { class: 'meta' },
        h(
          'span',
          { class: `pill ${person.role === 'viewer' ? 'idle' : 'here'}` },
          ROLE_WORDS[person.role],
        ),
        person.disabled ? h('span', { class: 'pill fail' }, 'taken off') : null,
        person.asked ? h('span', { class: 'pill quiet' }, 'asked to link') : null,
      ),
    )
  }

  function drawList() {
    const users = data?.users ?? []
    const rows = users.filter((one) => shown(one, filter, find))
    const using = rows.filter((one) => one.active)
    const off = rows.filter((one) => !one.active)
    const waiting = data?.waiting ?? []
    fill(
      list,
      h(
        'div',
        { class: 'list-head' },
        h('h1', {}, 'People'),
        h('span', { class: 'sub' }, data ? `${users.length} · ${data.mode}` : ''),
        h('span', { class: 'grow' }),
        (data?.invites ?? []).length > 0
          ? h(
              'button',
              {
                class: 'primary small',
                type: 'button',
                'data-act': 'invite',
                onclick: () => {
                  chosen = 'invite'
                  picked = true
                  told = ''
                  link = null
                  draw()
                },
              },
              'Invite',
            )
          : null,
      ),
      problem ? h('p', { class: 'said is-error', role: 'alert' }, problem) : null,
      data === null && problem === null
        ? h('p', { class: 'loading', role: 'status' }, 'Reading who uses the server…')
        : null,
      data?.mode === 'personal'
        ? h(
            'p',
            { class: 'note' },
            'This server is personal: tade server mode team lets others in.',
          )
        : null,
      h('div', { class: 'list-find' }, search),
      h(
        'div',
        { class: 'chips' },
        ...filtersOf(users).map((one) =>
          h(
            'button',
            {
              type: 'button',
              class: `chip${filter === one.key ? ' on' : ''}`,
              'aria-pressed': String(filter === one.key),
              'data-filter': one.key,
              onclick: () => {
                filter = one.key
                drawList()
              },
            },
            one.word,
            h('span', { class: 'n' }, String(one.n)),
          ),
        ),
      ),
      h('div', { class: 'group' }, 'Using it', h('span', { class: 'n' }, String(using.length))),
      ...using.map(personRow),
      off.length > 0
        ? h('div', { class: 'group' }, 'Taken off', h('span', { class: 'n' }, String(off.length)))
        : null,
      ...off.map(personRow),
      waiting.length > 0
        ? h('div', { class: 'group' }, 'Invited', h('span', { class: 'n' }, String(waiting.length)))
        : null,
      ...waiting.map((one) =>
        h(
          'div',
          { class: 'row flat', 'data-invite': one.id },
          h('span', { class: 'g t-idle', 'aria-hidden': 'true' }, '◌'),
          h('span', { class: 'title' }, one.name ?? 'Somebody'),
          h('span', { class: 'age' }, `until ${one.until.slice(0, 10)}`),
          h('span', { class: 'line' }, `As ${ROLE_WORDS[one.role].toLowerCase()} · not taken up`),
          h(
            'span',
            { class: 'acts' },
            h(
              'button',
              {
                type: 'button',
                class: 'quiet small',
                onclick: () =>
                  press(
                    '/v1/people/withdraw',
                    { invite: one.id },
                    {
                      title: 'Take this invitation back?',
                      from: `${one.name ?? 'Somebody'} · ${one.role}`,
                      to: 'Taken back',
                      bullets: [
                        'Its link stops working at once.',
                        'To let them in, invite them anew.',
                      ],
                      yes: 'Take it back',
                      no: 'Leave it',
                    },
                  ),
              },
              'Take back',
            ),
          ),
        ),
      ),
    )
  }

  const head = (...rest) =>
    h(
      'div',
      { class: 'pane-head' },
      h(
        'button',
        { class: 'icon back', type: 'button', 'aria-label': 'Back', onclick: back },
        icon('back'),
      ),
      ...rest,
    )

  const toldLine = () => h('p', { class: 'said', role: 'status' }, told)

  function invitePane() {
    const roles = data?.invites ?? []
    let role = roles.includes('member') ? 'member' : roles[0]
    const name = h('input', {
      type: 'text',
      placeholder: 'Who it is for',
      'aria-label': 'Who it is for',
      autocomplete: 'off',
    })
    const seg = h('div')
    const drawSeg = () =>
      fill(
        seg,
        segment(
          h,
          'Their role',
          roles.map((one) => ({ key: one, word: ROLE_WORDS[one], refused: null })),
          role,
          (next) => {
            role = next
            drawSeg()
          },
        ),
      )
    drawSeg()
    const form = h(
      'form',
      { class: 'set' },
      name,
      seg,
      h('button', { class: 'primary small', type: 'submit' }, 'Make the link'),
    )
    form.addEventListener('submit', (event) => {
      event.preventDefault()
      void press('/v1/people/invite', {
        role,
        ...(name.value.trim() ? { name: name.value.trim() } : {}),
      })
    })
    return [
      head(h('h2', {}, 'Invite somebody')),
      h(
        'div',
        { class: 'pane-body', 'data-pane': 'invite' },
        toldLine(),
        link
          ? h(
              'div',
              { class: 'ask-card quiet', 'data-link': '' },
              h('div', { class: 'k' }, 'Send them this link'),
              h('pre', {}, link.url),
              h(
                'div',
                { class: 'why' },
                `It works once, until ${link.until.slice(0, 16).replace('T', ' ')}.`,
              ),
            )
          : null,
        h(
          'p',
          { class: 'muted' },
          'They make a passkey at the link, and their own Tade starts here.',
        ),
        form,
      ),
    ]
  }

  function personPane(person) {
    const off = !person.active
    const takeOff =
      person.locked === null
        ? off
          ? h(
              'button',
              {
                type: 'button',
                class: 'quiet small',
                'data-act': 'enable',
                onclick: () => press('/v1/people/enable', { user: person.id }),
              },
              'Put back',
            )
          : h(
              'button',
              {
                type: 'button',
                class: 'danger small',
                'data-act': 'disable',
                onclick: () =>
                  press(
                    '/v1/people/disable',
                    { user: person.id },
                    {
                      title: `Take ${nameOf(person)} off?`,
                      from: `${nameOf(person)} · ${person.role}`,
                      to: 'Taken off',
                      note: 'their records are kept',
                      bullets: [
                        'Nothing they say runs from now on, and their sessions sign in nowhere.',
                        'Their own Tade on the server closes.',
                        'Put them back here at any time.',
                      ],
                      yes: 'Take them off',
                      no: 'Keep them',
                    },
                  ),
              },
              'Take off',
            )
        : null
    const roleSeg =
      person.role === 'owner'
        ? h('span', { class: 'lock' }, 'the owner is nobody’s to change')
        : segment(
            h,
            `${nameOf(person)}’s role`,
            person.roles.map((one) => ({
              key: one.role,
              word: ROLE_WORDS[one.role],
              refused: one.refused,
            })),
            person.role,
            (role) => press('/v1/people/role', { user: person.id, role }),
            { disabled: off },
          )
    const note = person.role === 'owner' ? null : roleNote(person)
    const accounts = accountsOf(person.linked).map((one) =>
      kv(
        h,
        one.platform,
        one.identity ? one.account : person.asked ? 'Not linked · asked to link' : 'Not linked',
        one.identity
          ? person.locked === null
            ? h(
                'button',
                {
                  type: 'button',
                  class: 'bare small',
                  onclick: () =>
                    press(
                      '/v1/people/unlink',
                      { user: person.id, identity: one.identity },
                      {
                        title: `Unlink ${one.identity}?`,
                        from: one.identity,
                        to: 'Not linked',
                        bullets: [
                          `What it says no longer reaches ${nameOf(person)}’s Tade.`,
                          'To link it again, they take a link code on their You.',
                        ],
                        yes: 'Unlink it',
                        no: 'Keep it',
                      },
                    ),
                },
                'Unlink',
              )
            : null
          : person.locked === null && !off && !person.you
            ? h(
                'button',
                {
                  type: 'button',
                  class: 'quiet small',
                  'data-act': 'link-ask',
                  disabled: person.asked,
                  onclick: () => press('/v1/people/link-ask', { user: person.id }),
                },
                person.asked ? 'Asked' : 'Send a link code',
              )
            : null,
      ),
    )
    const reach = person.reach.map((one) => {
      const pressedLevel = reachPressed(one)
      return kv(
        h,
        one.project,
        one.locked ??
          (one.restricted
            ? one.granted
              ? 'restricted · named'
              : 'restricted · not named'
            : 'open · by role'),
        one.locked !== null
          ? h('span', { class: 'lock' }, `by role · ${one.reaches ?? 'nothing'}`)
          : segment(
              h,
              `${nameOf(person)} on ${one.project}`,
              ['none', 'read', 'start'].map((level) => ({
                key: level,
                word: { none: 'None', read: 'Read', start: 'Start' }[level],
                refused: one.levels.includes(level) ? null : `a ${person.role} only reads`,
              })),
              pressedLevel,
              (level) =>
                press('/v1/grants/grant', { project: one.project, user: person.id, level }),
              { disabled: off },
            ),
      )
    })
    const devices = person.devices.map((one) =>
      kv(
        h,
        one.label,
        deviceLine(one),
        one.revoked || person.locked !== null
          ? null
          : h(
              'button',
              {
                type: 'button',
                class: 'danger small',
                onclick: () =>
                  press(
                    '/v1/people/revoke',
                    { user: person.id, device: one.id },
                    {
                      title: `Revoke ${one.label}?`,
                      from: `${one.label} · ${one.kind}`,
                      to: 'Revoked',
                      note: `${nameOf(person)}’s, and it can no longer reach this server`,
                      bullets: [
                        'It stops reading and carrying on their conversations at once.',
                        'To use it again, they link it anew.',
                      ],
                      yes: 'Revoke it',
                      no: 'Keep it',
                    },
                  ),
              },
              'Revoke',
            ),
      ),
    )
    return [
      head(
        tile(h, person),
        h('h2', {}, nameOf(person)),
        h(
          'span',
          { class: `pill ${person.role === 'viewer' ? 'idle' : 'here'}` },
          ROLE_WORDS[person.role],
        ),
        person.you ? h('span', { class: 'pill quiet' }, 'you') : null,
        h('span', { class: 'grow' }),
        takeOff,
      ),
      h(
        'div',
        { class: 'pane-body', 'data-user': person.id },
        toldLine(),
        off && person.disabled
          ? h('p', { class: 'note' }, `Taken off ${person.disabled.at.slice(0, 10)}.`)
          : null,
        h('div', { class: 'sec-h' }, 'Role'),
        kv(h, 'What they are here', note, roleSeg),
        h('div', { class: 'sec-h' }, 'Linked accounts'),
        ...accounts,
        h('div', { class: 'sec-h' }, 'Their model and their Tade'),
        kv(h, 'Seat', seatLine(person.seat)),
        kv(
          h,
          'Their Tade',
          tadeLine(person.tade),
          person.tade.again === null
            ? h(
                'button',
                {
                  type: 'button',
                  class: 'quiet small',
                  'data-act': 'tade',
                  onclick: () => press('/v1/people/tade', { user: person.id }),
                },
                'Start it again',
              )
            : h('span', { class: 'lock' }, person.tade.again),
        ),
        reach.length > 0
          ? h(
              'div',
              { class: 'sec-h' },
              'Grants',
              h('span', { class: 'n' }, 'a grant narrows a role, never widens it'),
            )
          : null,
        ...reach,
        h('div', { class: 'sec-h' }, 'Devices', h('span', { class: 'n' }, String(devices.length))),
        devices.length > 0 ? devices : h('p', { class: 'muted' }, 'None linked.'),
        person.locked !== null && !person.you ? h('p', { class: 'muted' }, person.locked) : null,
      ),
    ]
  }

  function drawPane() {
    const users = data?.users ?? []
    if (chosen === 'invite' && (data?.invites ?? []).length > 0) return fill(pane, invitePane())
    const person = users.find((one) => one.id === chosen) ?? users[0] ?? null
    if (person === null) {
      picked = false
      return fill(pane, h('div', { class: 'pane-empty' }, 'Choose a person.'))
    }
    chosen = person.id
    fill(pane, personPane(person))
  }

  function draw() {
    element.classList.toggle('picked', picked)
    drawList()
    drawPane()
  }

  return {
    open() {
      picked = false
      told = ''
      link = null
      draw()
      void read()
      return element
    },
  }
}

/**
 * The You screen, for everybody signed in: what you may do here and why, where
 * your requests may come from with a link code to take, your seat, your Tade,
 * and your devices on this server, this browser among them.
 */
export function youScreen({ h, icon, authed, confirm, device, here, go }) {
  let me = null
  let devices = []
  let problem = null
  let told = ''
  /** The link code taken, shown until the screen is read again. */
  let code = null
  /** Which subscription's sign-in is opened under its row; null while none is. */
  let signingTo = null
  /** A sign-in to your own subscription: the same steps, code and countdown as Setup's Models step. */
  const signing = signInFlow({ h, post: authed.post, draw: () => draw(), ended: () => read() })
  const body = h('div', { class: 'pane-body', 'data-pane': 'you' })
  const title = h('div', { class: 'pane-head' })
  const element = h('div', { class: 'pane solo you' }, title, body)

  async function read() {
    try {
      const [got, owned] = await Promise.all([authed.read('/v1/me'), authed.read('/v1/devices')])
      if (got.status !== 200) throw new Error(got.json?.why ?? 'You could not be read.')
      me = got.json
      devices = owned.status === 200 ? owned.json : []
      problem = null
    } catch (error) {
      problem = error.message
    }
    draw()
  }

  async function press(path, payload, sure) {
    if (sure && !(await confirm(sure))) return
    told = 'Asking the server…'
    draw()
    try {
      const done = await pressed(authed, path, payload)
      told = done?.said ?? 'Done.'
      if (done?.code) {
        code = done
        told = ''
      }
    } catch (error) {
      told = error.message
    }
    await read()
  }

  function mayRows() {
    if (me.role === 'owner' || me.role === 'admin' || me.mode !== 'team')
      return [
        {
          mark: '✓',
          said:
            me.mode !== 'team'
              ? 'Everything: this server is personal, and yours'
              : `Every project, and who uses the server: you are ${me.role === 'owner' ? 'its owner' : 'an admin'}`,
          by: 'role',
        },
      ]
    const rows = me.reach.map(reachLine)
    if (me.role === 'viewer')
      rows.push({ mark: '–', said: 'A viewer reads, and starts nothing', by: 'role' })
    rows.push({
      mark: '–',
      said: 'Somebody else’s agent is theirs: ask through your own Tade',
      by: 'steer rule',
    })
    return rows
  }

  function draw() {
    fill(
      title,
      h(
        'button',
        { class: 'icon back', type: 'button', 'aria-label': 'Back', onclick: () => go('inbox') },
        icon('back'),
      ),
      me ? tile(h, { name: me.name, id: me.user }) : null,
      h('h2', {}, me ? `${me.name ?? me.user} on ${here}` : 'You'),
      me ? h('span', { class: 'pill here' }, ROLE_WORDS[me.role] ?? me.role) : null,
    )
    if (me === null) {
      fill(
        body,
        problem
          ? h('p', { class: 'said is-error', role: 'alert' }, problem)
          : h('p', { class: 'loading', role: 'status' }, 'Reading you…'),
      )
      return
    }
    // An account a Connect button can sign them in to (`connect.ts`): one press, nothing to say back.
    const connectable = (one) =>
      (me.connect ?? []).find((id) => one.platform === PLATFORMS.find((p) => p.id === id)?.word)
    const accounts = accountsOf(me.linked).map((one) =>
      kv(
        h,
        one.platform,
        one.identity ? one.account : 'Not linked',
        !one.identity && connectable(one)
          ? h(
              'button',
              {
                type: 'button',
                class: 'quiet small',
                'data-act': 'connect',
                onclick: async () => {
                  const done = await authed.post('/v1/me/connect', { provider: connectable(one) })
                  if (done.status === 200) location.href = done.json.go
                },
              },
              `Connect ${one.platform}`,
            )
          : one.identity
            ? h(
                'button',
                {
                  type: 'button',
                  class: 'bare small',
                  onclick: () =>
                    press(
                      '/v1/me/unlink',
                      { identity: one.identity },
                      {
                        title: `Unlink ${one.identity}?`,
                        from: one.identity,
                        to: 'Not linked',
                        bullets: [
                          'What you say there no longer reaches your Tade.',
                          'To link it again, take a new link code here and say it there.',
                        ],
                        yes: 'Unlink it',
                        no: 'Keep it',
                      },
                    ),
                },
                'Unlink',
              )
            : null,
      ),
    )
    const offers = me.offers.map((offer) =>
      kv(
        h,
        `${offer.name ?? 'Somebody'} · ${offer.identity}`,
        'has your address there. Is it you?',
        h(
          'button',
          {
            type: 'button',
            class: 'quiet small',
            onclick: () => press('/v1/me/offers/answer', { identity: offer.identity, yes: true }),
          },
          'Yes, link it',
        ),
        h(
          'button',
          {
            type: 'button',
            class: 'bare small',
            onclick: () => press('/v1/me/offers/answer', { identity: offer.identity, yes: false }),
          },
          'No',
        ),
      ),
    )
    const mine = devices.map((one) =>
      kv(
        h,
        one.id === device ? `${one.label} · this browser` : one.label,
        deviceLine({ ...one, login: null }),
        one.revoked
          ? null
          : h(
              'button',
              {
                type: 'button',
                class: 'danger small',
                onclick: () =>
                  press(
                    `/v1/devices/${one.id}/revoke`,
                    {},
                    {
                      title: `Revoke ${one.label}?`,
                      from: `${one.label} · ${one.kind}`,
                      to: 'Revoked',
                      note: 'it can no longer reach this server',
                      bullets: [
                        'It stops reading and carrying on your conversations at once.',
                        `To use it again, link it anew with tade server link ${location.origin}.`,
                      ],
                      yes: 'Revoke it',
                      no: 'Keep it',
                    },
                  ),
              },
              'Revoke',
            ),
      ),
    )
    fill(
      body,
      h('p', { class: 'said', role: 'status' }, told),
      problem ? h('p', { class: 'said is-error', role: 'alert' }, problem) : null,
      h('div', { class: 'sec-h' }, 'What you may do here'),
      h(
        'div',
        { class: 'checks' },
        ...mayRows().map((one) =>
          h(
            'div',
            { 'data-ok': String(one.mark === '✓') },
            h(
              'span',
              { class: `m t-${one.mark === '✓' ? 'done' : 'idle'}`, 'aria-hidden': 'true' },
              one.mark,
            ),
            h('span', { class: 'say' }, one.said),
            h('span', { class: 'src' }, one.by),
          ),
        ),
      ),
      me.asked.length > 0
        ? h(
            'div',
            { class: 'ask-card', 'data-asked': '' },
            h('div', { class: 'k' }, 'Asked to link'),
            h(
              'div',
              { class: 'why' },
              `${me.asked.map((one) => one.by).join(', ')} asked you to link an account: take a link code below and say it there.`,
            ),
          )
        : null,
      h('div', { class: 'sec-h' }, 'Where your requests may come from'),
      ...accounts,
      ...offers,
      kv(
        h,
        'A link code',
        code
          ? `link ${code.code} · works once, until ${new Date(code.until).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
          : 'Say it to Tade on Slack or Linear. It works once, for fifteen minutes. GitHub is linked by Connect GitHub above.',
        h(
          'button',
          {
            type: 'button',
            class: 'quiet small',
            'data-act': 'link-code',
            onclick: () => press('/v1/me/link-code', {}),
          },
          code ? 'Take another' : 'Take a link code',
        ),
      ),
      code ? h('pre', { class: 'code', 'data-code': '' }, `link ${code.code}`) : null,
      h('div', { class: 'sec-h' }, 'Your model and your Tade'),
      kv(
        h,
        'Seat',
        seatLine(me.seat),
        // The owner's key is the server's own, kept in Setup; anybody else keeps theirs here, below.
        me.role === 'owner' && me.may.settings
          ? h(
              'button',
              {
                type: 'button',
                class: 'quiet small',
                onclick: () => go('setup', 'models'),
              },
              'Change',
            )
          : null,
      ),
      ...ownSignIns(),
      ownKey(),
      kv(
        h,
        'Your Tade',
        tadeLine(me.tade),
        me.tade.again === null
          ? h(
              'button',
              {
                type: 'button',
                class: 'quiet small',
                'data-act': 'tade',
                onclick: () => press('/v1/people/tade', { user: me.user }),
              },
              'Start it again',
            )
          : null,
      ),
      h('div', { class: 'sec-h' }, `Your devices on ${here}`),
      h(
        'p',
        { class: 'muted' },
        'To link another, run ',
        h('code', {}, `tade server link ${location.origin}`),
        ' on it, then approve the code it shows.',
      ),
      ...mine,
      me.may.manage || me.may.invite
        ? h('p', { class: 'muted' }, 'Everybody else’s devices, roles and seats are under People.')
        : null,
      h('div', { class: 'sec-h' }, 'Your records'),
      kv(
        h,
        'Everything that is yours',
        'As one file: your entry, every journal line by or about you, your own folder and your tasks’ files. Nothing of it is kept on the server.',
        h(
          'button',
          {
            type: 'button',
            class: 'quiet small',
            'data-act': 'export-mine',
            onclick: () => void exportMine(),
          },
          'Export my records',
        ),
      ),
    )
  }

  /**
   * Your own subscriptions, signed in to in a safe box on the server's node
   * (`signInFlow`, as Setup's Models step does it): offered where the server
   * says you may sign in (`me.signIns`, `ownSignIns`) — yours alone, or the
   * server's own where you are its owner — and refused again by it whatever
   * is offered here.
   */
  function ownSignIns() {
    if (!Array.isArray(me.signIns)) return []
    return me.signIns.flatMap((one) => {
      const opened = signingTo === one.account
      const phase = signing.phaseOf(one.account)
      const now = one.kept
        ? me.role === 'owner'
          ? 'Signed in: the server’s own'
          : 'Signed in: yours, used only for work you ask for'
        : 'Not signed in. Sign in once, in a safe box on this server.'
      const row = kv(
        h,
        `${one.title} subscription`,
        now,
        opened && phase !== 'done'
          ? h(
              'button',
              {
                type: 'button',
                class: 'bare small',
                'data-act': 'sign-in-close',
                onclick: () => {
                  signing.reset()
                  signingTo = null
                  draw()
                },
              },
              'Close',
            )
          : h(
              'button',
              {
                type: 'button',
                class: 'quiet small',
                'data-act': `sign-in-${one.account}`,
                onclick: () => {
                  signing.reset()
                  signingTo = one.account
                  draw()
                },
              },
              one.kept ? 'Sign in again' : 'Sign in',
            ),
      )
      if (!opened) return [row]
      const told = signing.answer
      return [
        row,
        h(
          'div',
          { class: 'sign-in-here' },
          phase === 'done' ? null : signing.steps(one.account),
          told && !told.busy ? toldOf(h, told) : null,
        ),
      ]
    })
  }

  /**
   * Your own key, kept on the server's node as yours and used only for work
   * you ask for (`POST /v1/setup/models` with `mine`): offered where the
   * server says you may keep one (`me.keys`), and refused again by it
   * whatever is offered here.
   */
  function ownKey() {
    if (!Array.isArray(me.keys) || me.keys.length === 0) return null
    const route = h(
      'select',
      { 'aria-label': 'Which key' },
      ...me.keys.map((one) => h('option', { value: one.route }, one.title)),
    )
    const value = h('input', {
      type: 'password',
      autocomplete: 'off',
      spellcheck: 'false',
      placeholder: 'Paste it here',
      'aria-label': 'Your key',
    })
    return h(
      'div',
      { class: 'kv setting', 'data-own-key': '' },
      h('div', { class: 'name' }, h('span', {}, 'Your own key')),
      h(
        'p',
        { class: 'reason' },
        'Kept on the server’s node as yours, and used only for work you ask for. A Claude subscription token is what claude setup-token prints on your own machine.',
      ),
      h(
        'div',
        { class: 'set' },
        route,
        value,
        h(
          'button',
          {
            type: 'button',
            class: 'quiet small',
            'data-act': 'own-key',
            onclick: () => void keepKey(route.value, value.value),
          },
          'Keep it',
        ),
        me.seat.kept.length > 0
          ? h(
              'button',
              {
                type: 'button',
                class: 'bare small',
                'data-act': 'forget-key',
                onclick: () => void keepKey(route.value, ''),
              },
              'Forget this one',
            )
          : null,
      ),
    )
  }

  /** Your key kept, or forgotten where `value` is empty: what the server said, or why not. */
  async function keepKey(route, value) {
    told = value.trim() === '' ? 'Forgetting it…' : 'Trying it…'
    draw()
    try {
      const done = await pressed(authed, '/v1/setup/models', { route, value, mine: true })
      told = done?.kept
        ? `Kept as yours${done.tried ? ': it answered when it was tried' : ''}.`
        : 'Forgotten: your work uses the server’s keys again.'
    } catch (error) {
      told = error.message
    }
    await read()
  }

  /** Everything of yours written out by the server and handed to the browser as one file. */
  async function exportMine() {
    told = 'Writing your records out…'
    draw()
    try {
      const done = await pressed(authed, '/v1/records/export', { user: me.user })
      const file = exportFile(done, Date.now())
      save(file.name, file.text)
      told = `${file.name}: ${done.lines} journal lines and ${done.files} files.`
    } catch (error) {
      told = error.message
    }
    draw()
  }

  return {
    open() {
      told = ''
      code = null
      draw()
      void read()
      return element
    },
  }
}

/**
 * `/join#i=…`: what the invitation is for, then a passkey made for the person
 * it takes up — only once that verifies does the server spend the invitation
 * and make them a user, and this browser is signed in as them, on You.
 */
export async function joinPage(d) {
  const { h, show, post, makeKey, held, browserLabel, creationIn, refusedBy, answerOf } = d
  const secret = new URLSearchParams(location.hash.slice(1)).get('i')
  history.replaceState(null, '', '/join')
  const card = (...children) => show(h('div', { class: 'card center' }, ...children))
  if (!secret)
    return card(
      h('h2', {}, 'Join this Tade Server'),
      h(
        'p',
        { class: 'said' },
        'This page needs the invitation link you were sent, with its secret.',
      ),
    )
  const looked = await post('/v1/join/look', { invite: secret })
  if (looked.status !== 200)
    return card(
      h('h2', {}, 'Join this Tade Server'),
      h('p', { class: 'said' }, 'This invitation has lapsed, was used, or is not this server’s.'),
    )
  const name = h('input', {
    type: 'text',
    value: looked.json.name ?? '',
    'aria-label': 'Your name',
    placeholder: 'Your name',
  })
  const said = h('p', { class: 'said', role: 'alert' })
  const button = h('button', { class: 'primary' }, 'Make my passkey and join')
  button.addEventListener('click', async () => {
    button.disabled = true
    said.textContent = ''
    try {
      const asked = await post('/v1/join/passkey/options', { invite: secret })
      if (asked.status !== 200) throw new Error(asked.json?.why ?? 'This invitation was not taken.')
      const key = await makeKey()
      let made
      try {
        made = await navigator.credentials.create({ publicKey: creationIn(asked.json.options) })
      } catch (error) {
        throw new Error(refusedBy(error))
      }
      const done = await post('/v1/join/passkey', {
        invite: secret,
        ceremony: asked.json.ceremony,
        credential: answerOf(made, 'create'),
        key: key.publicKey,
        label: browserLabel(),
        ...(name.value.trim() ? { name: name.value.trim() } : {}),
      })
      if (done.status !== 201) throw new Error(done.json?.why ?? 'You were not taken up.')
      await held('put', {
        device: done.json.device,
        user: done.json.user,
        algorithm: key.algorithm,
        privateKey: key.privateKey,
      })
      history.replaceState(null, '', '/?v=me')
      return d.desk('me')
    } catch (error) {
      said.textContent = error.message
      button.disabled = false
    }
  })
  card(
    h('p', { class: 'step-n' }, 'An invitation'),
    h('h2', {}, `Join as a ${looked.json.role}`),
    h(
      'p',
      { class: 'why' },
      'Your passkey signs you in here, and you get a Tade of your own. This link works once.',
    ),
    name,
    button,
    said,
  )
}
