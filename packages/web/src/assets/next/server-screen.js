// A Tade Server's own screens, drawn in Away where a server serves it at its own
// address (Amir, 23 Dec: Away replaces the desk at `/`): Setup, People and You,
// Boxes and nodes, Records, Grants, Intake and the server's Settings. Their
// code is the server's — its desk's views, the same file the desk drew them
// with — read only when one is first opened, from the server that serves this
// page (`/desk/away-screens.js`), so a laptop's first visit never pays for them
// and a laptop's Away, which has none, says so in a sentence.

import { classOn, el, into, textIn } from '../dom.js'
import { button } from './make.js'
import { HOME } from './place.js'

/** Which of them, by their word in the address (`?v=server&at=`). */
export const SERVER_SCREENS = {
  setup: 'Set up the server',
  people: 'People',
  you: 'You',
  nodes: 'Boxes and nodes',
  records: 'Records',
  grants: 'Grants',
  intake: 'Requests from outside',
  settings: 'Server settings',
}

/** What a machine that serves no server screens answers, in words. */
export const NO_SERVER_HERE =
  'This screen is a Tade Server’s, and this machine is not one: open it at the server’s own address.'

/**
 * Where the server serves them: its own module, not one of this page's files,
 * so it is never in the first visit nor in a laptop's Away at all.
 */
const SCREENS_AT = '/desk/away-screens.js'

/** The one at an address's `at`, or Setup. Setup's may name a step after it: `setup/project`. */
export const serverAt = (at) => {
  const [word] = String(at ?? '').split('/')
  return Object.hasOwn(SERVER_SCREENS, word) ? word : 'setup'
}

/** The step of Setup an address names, or null. */
const stepAt = (at) => (serverAt(at) === 'setup' ? (String(at ?? '').split('/')[1] ?? null) : null)

/** Setup's project step, where a repository is fetched from GitHub and opened. */
export const PROJECT_STEP = 'setup/project'

export function serverScreen(ctx, shell) {
  const said = el('p', { class: 'quiet', attrs: { role: 'status' } })
  const again = button('Try again', { does: () => void load() })
  const box = el('div', { class: 'server-box' })
  into(shell.col, said, again, box)
  again.hidden = true
  let mounted = null
  let at = null
  let loading = null

  async function load() {
    if (loading !== null) return loading
    again.hidden = true
    textIn(said, 'Opening…')
    classOn(said, 'ld', true)
    loading = import(SCREENS_AT)
      .then((module) => {
        // Only what its screens need of the page: where to go, and who this is.
        const asked = { go: ctx.go, session: ctx.session, home: () => HOME }
        mounted = module.mountServer({ ctx: asked, into: box })
        classOn(said, 'ld', false)
        textIn(said, '')
        said.hidden = true
        again.hidden = true
        if (at !== null) mounted.open(serverAt(at), stepAt(at))
      })
      .catch((err) => {
        classOn(said, 'ld', false)
        textIn(said, NO_SERVER_HERE)
        said.title = err instanceof Error ? err.message : String(err)
        again.hidden = false
      })
      .finally(() => {
        loading = null
      })
    return loading
  }

  return {
    node: shell.node,
    title: shell.title,
    update(view) {
      const next = serverAt(view.place.at)
      textIn(shell.title, SERVER_SCREENS[next])
      if (view.place.at === at) return
      at = view.place.at
      if (mounted === null) void load()
      else mounted.open(next, stepAt(at))
    },
    close() {
      at = null
    },
  }
}
