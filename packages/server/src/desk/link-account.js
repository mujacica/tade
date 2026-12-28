// The link page for an account (`/link#t=…`, account-linking design §4.2): what a private
// Link-your-account or Connect button opens. Read only on that page, never on the desk's first
// visit (`desk.js` imports it when the fragment says so), so the desk's weight is unchanged.
//
// `/link` is also the device-code page (`/link#ABCD-EFGH`): the fragment tells them apart.
// `t=` is a button's secret, kept in the fragment so no access log has it; `done=` and
// `failed=` are where the server leads the browser back to after a service's sign-in.
//
// The Tade end is this browser's desk login (its passkey, `signIn`); the service's end is the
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
 * What the page says of a button (`/v1/link`'s answer): somebody a platform named is linked as
 * them; a person's own sign-in to a service (Connect GitHub, a tool server) is that service's,
 * by its label, never "your account to your account".
 */
export function linkWords(found, why = null) {
  const whom = whomOf(found)
  const named = found.kind === 'identity' && found.name !== null && found.name !== undefined
  return {
    title: named ? `Link ${whom}` : found.label,
    body: named
      ? `This links ${whom} to your account on this Tade Server, and only that account. What it asked is answered as soon as it is linked.`
      : 'This connects only your own account. Whatever was waiting on it carries on once you have.',
    why: found.confirms
      ? null
      : `${why ?? found.why ?? 'The service cannot confirm it is you yet'}. Link it only if ${whom} is you.`,
  }
}

/**
 * The page. `d` is the desk's own: `h`, `show`, `post`, `held`, `sessionOf` and `signIn`, which
 * signs this browser in with its passkey and calls back.
 */
export async function accountLinkPage(d) {
  const { h, show } = d
  const asked = new URLSearchParams(location.hash.slice(1))
  const card = (...children) => show(h('div', { class: 'card center' }, ...children))
  if (asked.has('done')) {
    const label = asked.get('done') ?? 'your account'
    return card(
      h('h2', {}, asked.has('already') ? 'Already linked' : 'Linked'),
      h(
        'p',
        {},
        asked.has('unconfirmed')
          ? `${label}: linked on your passkey. The service did not confirm it was you.`
          : `${label}: done. Whatever was waiting on it carries on now — go back to where you asked.`,
      ),
      h('a', { href: '/' }, 'Open the desk'),
    )
  }
  if (asked.has('failed'))
    return card(
      h('h2', {}, 'Nothing was linked'),
      h('p', { class: 'said', role: 'alert' }, asked.get('failed') ?? ''),
      h('p', {}, 'Ask again where you were, and press the new button.'),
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
      h('p', { class: 'said', role: 'alert' }, String(error?.message ?? error)),
      h('p', {}, 'Reload this page in a moment: the button holds for ten minutes.'),
    )
  }
  if (found === null)
    return card(
      h('h2', {}, 'This button has run out'),
      h(
        'p',
        {},
        'It was used, or it is more than ten minutes old. Ask again where you were for a new one.',
      ),
    )
  const said = h('p', { class: 'said', role: 'alert' })
  const whom = whomOf(found)
  const me = await d.held('get')
  const token = me ? await d.sessionOf(me) : null
  if (token === null) {
    // The Tade end first: this browser signs in with its passkey, then comes back here.
    location.hash = `t=${secret}`
    return d.signIn(
      found.mode === 'personal'
        ? `Sign in to link ${whom}. This Tade Server is personal: only its owner can.`
        : `Sign in to link ${whom} to your account on this Tade Server. No account here yet? Press Request access beside the button in Slack, and an admin will send you a link to make one.`,
      () => accountLinkPage(d),
    )
  }
  const press = async (path) => {
    said.textContent = ''
    const done = await d.post(path, { t: secret }, token)
    if (done.status === 200 && done.json?.go) {
      location.href = done.json.go
      return
    }
    if (done.status === 201) {
      const label = done.json.linked.label
      location.hash = `done=${encodeURIComponent(label)}${done.json.linked.confirmed ? '' : '&unconfirmed=1'}`
      return accountLinkPage(d)
    }
    said.textContent = done.json?.why ?? `The server answered ${done.status}.`
  }
  const words = linkWords(found, why)
  const button = found.confirms
    ? h('button', { class: 'primary', onclick: () => void press('/v1/link/begin') }, found.label)
    : h('button', { class: 'primary', onclick: () => void press('/v1/link/confirm') }, 'Link it')
  return card(
    h('h2', {}, words.title),
    h('p', {}, words.body),
    words.why === null ? null : h('p', { class: 'why' }, words.why),
    button,
    said,
  )
}
