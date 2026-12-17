// The desk's pages about people (design §7.1, §7.2): taking an invitation up
// (`/join#i=…`), what a signed-in person sees of themselves (`/you`), and who
// uses the server, for whoever may change it (`/people`). Every change is an
// act of the signed-in session — its passkey login — and one that cannot be
// undone asks for one more press in the `confirm` sheet; what the server
// refuses is said in its own words. Handed the desk's own helpers (`desk.js`),
// so there is one way to post, confirm and sign in.

/**
 * `/join#i=…`: what the invitation is for, then a passkey made for the person
 * it takes up — only once that verifies does the server spend the invitation
 * and make them a user, and this browser is signed in as them.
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
      history.replaceState(null, '', '/you')
      return youPage(d)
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

/** A session for this browser's device, or the sign-in page that comes back here. */
async function signedIn(d, again) {
  const me = await d.held('get')
  const token = me ? await d.sessionOf(me) : null
  if (token === null) {
    await d.signInPage('Sign in to carry on.', again)
    return null
  }
  return token
}

async function read(path, token) {
  const response = await fetch(path, { headers: { authorization: `Bearer ${token}` } })
  return { status: response.status, json: await response.json() }
}

/**
 * `/you`: your role, the accounts linked to you, a link code to say back on
 * Slack, Linear or GitHub, and the links a platform's verified address
 * suggested, each yours to confirm.
 */
export async function youPage(d) {
  const { h, show, post, confirm } = d
  const token = await signedIn(d, () => youPage(d))
  if (token === null) return
  const me = await read('/v1/me', token)
  if (me.status !== 200) return d.signInPage('Sign in to carry on.', () => youPage(d))
  const said = h('p', { class: 'said', role: 'alert' })
  const fail = (error) => {
    said.textContent = error.message
  }
  const code = h('p', { class: 'code' })
  const take = h('button', {}, 'Take a link code')
  take.addEventListener('click', async () => {
    take.disabled = true
    const got = await post('/v1/me/link-code', {}, token)
    take.disabled = false
    if (got.status !== 200) return fail(new Error(got.json?.why ?? 'No code was given.'))
    code.textContent = `link ${got.json.code}`
  })
  const linked = me.json.linked.map((identity) => {
    const button = h('button', {}, 'Unlink')
    button.addEventListener('click', async () => {
      const sure = await confirm({
        title: `Unlink ${identity}?`,
        from: identity,
        to: 'Not linked',
        bullets: [
          'What you say there no longer reaches your Tade.',
          'To link it again, take a new link code here and say it there.',
        ],
        yes: 'Unlink it',
        no: 'Keep it',
      })
      if (!sure) return
      try {
        const done = await post('/v1/me/unlink', { identity }, token)
        if (done.status !== 200) throw new Error(done.json?.why ?? 'It was not unlinked.')
        return youPage(d)
      } catch (error) {
        fail(error)
      }
    })
    return h('li', {}, h('span', { class: 'mono' }, identity), ' ', button)
  })
  const offers = me.json.offers.map((offer) => {
    const answer = (yes) => async () => {
      const done = await post('/v1/me/offers/answer', { identity: offer.identity, yes }, token)
      if (done.status !== 200) return fail(new Error(done.json?.why ?? 'Not answered.'))
      return youPage(d)
    }
    return h(
      'li',
      {},
      `${offer.name ?? 'Somebody'} (`,
      h('span', { class: 'mono' }, offer.identity),
      ') has your address there. Is it you? ',
      h('button', { onclick: answer(true) }, 'Yes, link it'),
      ' ',
      h('button', { onclick: answer(false) }, 'No'),
    )
  })
  show(
    h(
      'div',
      { class: 'card' },
      h('h2', {}, me.json.name ?? me.json.user),
      h(
        'p',
        { class: 'why' },
        `${me.json.role} on a ${me.json.mode === 'team' ? 'team’s' : 'personal'} server`,
      ),
      h('h3', {}, 'Linked accounts'),
      linked.length > 0 ? h('ul', { class: 'list' }, linked) : h('p', {}, 'None yet.'),
      offers.length > 0 ? h('ul', { class: 'list' }, offers) : null,
      h(
        'p',
        {},
        'To link Slack or Linear, say the code to Tade there; on GitHub, comment /tade with it. It works once, for fifteen minutes.',
      ),
      take,
      code,
      me.json.may.manage || me.json.may.invite
        ? h('a', { href: '/people' }, 'Who uses this server')
        : null,
      h('a', { href: '/' }, 'Open the desk'),
      said,
    ),
  )
}

/**
 * The roles somebody's row offers to move them to: each of admin, member and
 * viewer but the one they have, and nothing for the owner. Who may make or
 * unmake an admin (only the owner) is the server's to refuse, in its words.
 */
export function roleChanges(role) {
  if (role === 'owner') return []
  return ['admin', 'member', 'viewer']
    .filter((one) => one !== role)
    .map((one) => ({ role: one, label: one === 'admin' ? 'Make an admin' : `Make a ${one}` }))
}

/**
 * `/people`: who uses the server and the invitations waiting, for an owner
 * or admin, with invite, role, take off and put back. Taking an invitation
 * back cannot be undone, so it asks once more in the confirm sheet.
 */
export async function peoplePage(d) {
  const { h, show, post, confirm } = d
  const token = await signedIn(d, () => peoplePage(d))
  if (token === null) return
  const people = await read('/v1/people', token)
  const said = h('p', { class: 'said', role: 'alert' })
  if (people.status !== 200)
    return show(
      h(
        'div',
        { class: 'card center' },
        h('h2', {}, 'Who uses this server'),
        h('p', { class: 'said' }, people.json?.why ?? 'This is not yours to see.'),
        h('a', { href: '/you' }, 'Back'),
      ),
    )
  const act = (path, body, sure) => async () => {
    said.textContent = ''
    if (sure && !(await confirm(sure))) return
    try {
      const done = await post(path, body, token)
      if (done.status >= 300) throw new Error(done.json?.why ?? 'That was not done.')
      if (done.json?.url) {
        said.textContent = `Send this link, which works once until ${done.json.until}: ${done.json.url}`
        return
      }
      return peoplePage(d)
    } catch (error) {
      said.textContent = error.message
    }
  }
  const rows = people.json.users.map((one) =>
    h(
      'li',
      {},
      h('span', { class: 'what' }, `${one.name ?? one.id} · ${one.role}`),
      one.disabled ? ' — taken off' : one.active ? '' : ' — not using it while personal',
      one.role === 'owner'
        ? null
        : [
            ...roleChanges(one.role).flatMap((change) => [
              ' ',
              h(
                'button',
                { onclick: act('/v1/people/role', { user: one.id, role: change.role }) },
                change.label,
              ),
            ]),
            ' ',
            one.disabled
              ? h('button', { onclick: act('/v1/people/enable', { user: one.id }) }, 'Put back')
              : h('button', { onclick: act('/v1/people/disable', { user: one.id }) }, 'Take off'),
          ],
    ),
  )
  const invites = people.json.invites.map((one) =>
    h(
      'li',
      {},
      `${one.name ?? 'Somebody'} invited as ${one.role}, until ${one.until} `,
      h(
        'button',
        {
          onclick: act(
            '/v1/people/withdraw',
            { invite: one.id },
            {
              title: 'Take this invitation back?',
              from: `${one.name ?? 'Somebody'} · ${one.role}`,
              to: 'Taken back',
              bullets: ['Its link stops working at once.', 'To let them in, invite them anew.'],
              yes: 'Take it back',
              no: 'Leave it',
            },
          ),
        },
        'Take back',
      ),
    ),
  )
  const role = h(
    'select',
    { 'aria-label': 'Their role' },
    h('option', { value: 'member' }, 'member'),
    h('option', { value: 'viewer' }, 'viewer'),
    h('option', { value: 'admin' }, 'admin'),
  )
  const name = h('input', {
    type: 'text',
    placeholder: 'Who it is for',
    'aria-label': 'Who it is for',
  })
  const invite = h('button', { class: 'primary' }, 'Invite')
  invite.addEventListener('click', () =>
    act('/v1/people/invite', {
      role: role.value,
      ...(name.value.trim() ? { name: name.value.trim() } : {}),
    })(),
  )
  show(
    h(
      'div',
      { class: 'card' },
      h('h2', {}, 'Who uses this server'),
      people.json.mode === 'team'
        ? null
        : h(
            'p',
            { class: 'why' },
            'This server is personal: tade server mode team lets others in.',
          ),
      h('ul', { class: 'list' }, rows),
      invites.length > 0 ? h('ul', { class: 'list' }, invites) : null,
      h('h3', {}, 'Invite somebody'),
      name,
      role,
      invite,
      said,
      h('a', { href: '/you' }, 'Back'),
    ),
  )
}
