// The link page for an account (`/link#t=…`, account-linking design §4.2): what a private
// Link-your-account or Connect button opens. Read only on that page, never on the desk's first
// visit (`desk.js` imports it when the fragment says so), so the desk's weight is unchanged.
//
// `/link` is also the device-code page (`/link#ABCD-EFGH`): the fragment tells them apart.
// `t=` is a button's secret, kept in the fragment so no access log has it; `done=` and
// `failed=` are where the server leads the browser back to after a service's sign-in.
//
// The Tade end is this browser's desk login (its passkey, `passkey`, in the same press); the service's end is the
// service's own sign-in, which the server checks names the account the button was for. Where
// the service will not confirm it (Slack's app without Sign in with Slack yet), the page says so
// in a sentence and links on the passkey and the person's press alone.

/** Whether a fragment is this page's rather than a device code's. */
export function isAccountLink(hash) {
  return /^#(t|done|failed)=/.test(hash)
}

/** Whom a button is about, as the platform named them, or `your account` for one's own sign-in. */
function whomOf(found) {
  return found.name
    ? `${found.name}${found.workspace ? ` in ${found.workspace}` : ''}`
    : 'your account'
}

/**
 * What the page says of a button (`/v1/link`'s answer): a title, the one press, and a line only
 * where the service cannot confirm it is them. Somebody a platform named is linked as them; a
 * person's own sign-in to a service (Connect GitHub, a tool server) is that service's, by its
 * label, never "your account to your account". Nothing else: the press is the explanation.
 */
export function linkWords(found, why = null) {
  const whom = whomOf(found)
  const named = found.kind === 'identity' && found.name !== null && found.name !== undefined
  return {
    title: named ? `Link ${whom}` : found.label,
    press: named ? 'Link my account' : found.label,
    why: found.confirms
      ? null
      : `${why ?? found.why ?? 'The service cannot confirm it is you yet'}. Link it only if ${whom} is you.`,
  }
}

/** What the page says after a press: one line, where to go next. */
export function doneWords(label, opts = {}) {
  return {
    title: opts.already ? 'Already linked' : 'Linked',
    line: opts.unconfirmed
      ? `${label}: linked on your passkey. Go back to where you asked.`
      : 'Go back to where you asked: it is answering now.',
  }
}

/**
 * The page. `d` is the desk's own: `h`, `show`, `post`, `held`, `sessionOf` and `passkey`, which
 * signs this browser in with its passkey. One press does all of it: the passkey where this browser
 * is not signed in, then the service's sign-in, which after the first time is a redirect with no
 * page of the service's in between (Sign in with Slack with `team=`).
 */
export async function accountLinkPage(d) {
  const { h, show } = d
  const asked = new URLSearchParams(location.hash.slice(1))
  const card = (...children) => show(h('div', { class: 'card center' }, ...children))
  if (asked.has('done')) {
    const words = doneWords(asked.get('done') ?? 'your account', {
      already: asked.has('already'),
      unconfirmed: asked.has('unconfirmed'),
    })
    return card(h('h2', {}, words.title), h('p', {}, words.line))
  }
  if (asked.has('failed'))
    return card(
      h('h2', {}, 'Nothing was linked'),
      h('p', { class: 'said', role: 'alert' }, asked.get('failed') ?? ''),
    )
  const secret = asked.get('t') ?? ''
  const why = asked.get('why')
  // The secret leaves the address bar and the history at once.
  history.replaceState(null, '', '/link')
  let found = null
  try {
    const res = await fetch(`/v1/link?t=${encodeURIComponent(secret)}`)
    if (res.status === 200) found = await res.json()
  } catch (error) {
    // Not reached is not run out: the button may still hold, so it is said, and kept in the address.
    location.hash = `t=${secret}`
    return card(
      h('h2', {}, 'The server could not be reached'),
      h(
        'p',
        { class: 'said', role: 'alert' },
        `${String(error?.message ?? error)}. Reload in a moment.`,
      ),
    )
  }
  if (found === null)
    return card(
      h('h2', {}, 'This button has run out'),
      h('p', {}, 'Ask again where you were for a new one.'),
    )
  const said = h('p', { class: 'said', role: 'alert' })
  const words = linkWords(found, why)
  const path = found.confirms ? '/v1/link/begin' : '/v1/link/confirm'
  const button = h('button', { class: 'primary' }, words.press)
  button.addEventListener('click', async () => {
    button.disabled = true
    said.textContent = ''
    try {
      let me = await d.held('get')
      let token = me ? await d.sessionOf(me) : null
      if (token === null) {
        // The Tade end, in the same press: this browser's passkey.
        await d.passkey()
        me = await d.held('get')
        token = me ? await d.sessionOf(me) : null
        if (token === null) throw new Error('That passkey did not sign you in.')
      }
      const done = await d.post(path, { t: secret }, token)
      if (done.status === 200 && done.json?.go) {
        location.href = done.json.go
        return
      }
      if (done.status === 201) {
        const linked = done.json.linked
        location.hash = `done=${encodeURIComponent(linked.label)}${linked.confirmed ? '' : '&unconfirmed=1'}${linked.already ? '&already=1' : ''}`
        return accountLinkPage(d)
      }
      throw new Error(done.json?.why ?? `The server answered ${done.status}.`)
    } catch (error) {
      said.textContent = error.message
      button.disabled = false
    }
  })
  return card(
    h('h2', {}, words.title),
    words.why === null ? null : h('p', { class: 'why' }, words.why),
    button,
    said,
  )
}
