// Server › Setup › First project: what the server's agents work on. With
// GitHub connected, the repositories its App was given, searched as somebody
// types, each with the one press that has the server fetch and open it
// (`project-fetch.ts`). Without, what connecting would give. Either way a
// folder already on the server, or an empty project.
//
// **A fetch goes on without the page**: it is the server's, asked after every
// two seconds while Setup is open, and read again whenever it is opened. One
// that failed says why in a sentence, git's own words under Details, and
// offers Try again — asking for another name where the name was the trouble.
//
// Its parts are kept and filled in place, never made again, so what somebody
// is typing keeps its place while a list or a fetch changes beside it.
// Refusals are said as the server said them: a repository's own name is in
// them, which `explain` could read as something else.

const AT = '/v1/setup/project/'
const TYPED_MS = 250
const STATE_MS = 2_000
/** Reading every repository of a large organisation, or making a project: longer than most. */
const SLOW_MS = 60_000

/** What a repository weighs, for a person choosing: nothing where GitHub did not say or it is empty. */
export function weighs(kilobytes) {
  if (!kilobytes || kilobytes < 0) return ''
  if (kilobytes < 1024) return `${kilobytes} KB`
  const mb = kilobytes / 1024
  return mb < 1024 ? `${Math.round(mb)} MB` : `${(mb / 1024).toFixed(1)} GB`
}

/** The line under the list: how much of it is shown, or why there is none. */
export function listSaid({ shown, of, complete }, find) {
  if (of === 0)
    return find.trim() === ''
      ? 'The GitHub App was not given any repositories yet.'
      : 'No repository the GitHub App may read has that in its name.'
  if (shown.length < of) return `The first ${shown.length} of ${of}. Search to find the others.`
  return complete ? '' : 'GitHub has more than could be read here. Some may be missing.'
}

/**
 * The step. `h` makes an element; `button`, `acts` and `away` are Setup's own;
 * `post(path, body, ms)` posts as the signed-in session and answers
 * `{ status, json }`; `to(step)` opens another step; `changed()` has Setup
 * read the server again.
 */
export function projectStep({ h, button, acts, away, post, to, changed }) {
  let find = ''
  let connected = false
  let install = null
  let asked = 0
  let typing = null
  let watching = null
  /** Whether how the fetches stand was asked since Setup was opened. */
  let read = false
  let fetches = []
  /** Why the last look at them failed, in words; null once one came back. */
  let unread = null
  let found = null
  let listWhy = null
  /** What was typed as another name for a repository whose own was taken, by the repository. */
  const names = new Map()
  /** What each other press came to: `{ busy }`, `{ ok }` or `{ why }`. */
  const came = { folder: null, empty: null, list: null }
  /** Whether the folder named was refused for having no git, so the next press gives it one. */
  let init = false

  const on = h('div', { class: 'repo-fetches', 'aria-live': 'polite' })
  const list = h('div', { class: 'repos' })
  const search = h('input', {
    type: 'search',
    class: 'repo-find',
    placeholder: 'Search your repositories',
    'aria-label': 'Search your repositories',
    autocomplete: 'off',
    spellcheck: 'false',
    oninput: (event) => {
      find = event.target.value
      clearTimeout(typing)
      typing = setTimeout(() => void look(), TYPED_MS)
    },
  })
  const github = h('div', { class: 'repo-part' })
  const where = h('input', {
    name: 'folder',
    autocomplete: 'off',
    spellcheck: 'false',
    placeholder: '/srv/code/shop',
    oninput: () => {
      if (!init) return
      init = false
      came.folder = null
      fillFolder()
    },
  })
  const folder = h('div', { class: 'repo-part' })
  const called = h('input', {
    name: 'empty',
    autocomplete: 'off',
    spellcheck: 'false',
    placeholder: 'shop',
  })
  const empty = h('div', { class: 'repo-part' })
  const root = h('div', { class: 'repo-step' }, on, github, folder, empty)

  const put = (element, ...children) =>
    element.replaceChildren(...children.flat().filter((one) => one))

  const told = (one) =>
    one === null
      ? null
      : h(
          'div',
          {
            class: `told ${one.busy ? 'is-busy' : one.ok ? 'is-good' : 'is-bad'}`,
            role: one.why ? 'alert' : 'status',
          },
          h('span', {}, one.busy ?? one.ok ?? one.why),
        )

  async function ask(what, body) {
    const got = await post(`${AT}${what}`, body, SLOW_MS)
    if (got.status < 300) return got.json
    const refused = new Error(got.json?.why ?? `The server answered ${got.status}.`)
    refused.taken = got.json?.taken === true
    refused.init = got.json?.init === true
    throw refused
  }

  // --- the repositories ---

  async function look(again = false) {
    const mine = ++asked
    listWhy = null
    if (found === null || again) came.list = { busy: 'Asking GitHub…' }
    fillList()
    try {
      const got = await ask('repositories', again ? { find, again: true } : { find })
      // An answer to what was typed before is no answer to what is typed now.
      if (mine !== asked) return
      found = got
    } catch (error) {
      if (mine !== asked) return
      found = null
      listWhy = error.message
    }
    came.list = null
    fillList()
  }

  function fillList() {
    const under = new Set(
      fetches.filter((one) => one.state === 'fetching').map((one) => one.repo.toLowerCase()),
    )
    const said = found === null ? '' : listSaid(found, find)
    put(
      list,
      told(came.list),
      listWhy === null ? null : told({ why: listWhy }),
      listWhy === null ? null : acts(button('Try again', () => void look(true), 'quiet')),
      ...(found?.shown ?? []).map((one) => {
        const notes = [one.private ? 'Private' : '', weighs(one.kilobytes)].filter(Boolean)
        const going = under.has(one.repo.toLowerCase())
        return h(
          'div',
          { class: 'repo-row', 'data-repo': one.repo },
          h(
            'span',
            { class: 'repo-name' },
            h('b', {}, one.repo),
            notes.length > 0 ? h('small', {}, notes.join(' · ')) : null,
          ),
          button(going ? 'Fetching…' : 'Open', () => void fetchIt(one.repo), 'quiet', {
            'aria-label': going ? `${one.repo} is being fetched` : `Open ${one.repo}`,
            disabled: going,
          }),
        )
      }),
      said === '' ? null : h('p', { class: 'muted' }, said),
    )
  }

  function fillGithub() {
    if (!connected)
      return put(
        github,
        h('h3', {}, 'From GitHub'),
        h(
          'p',
          { class: 'muted' },
          'Connect GitHub to choose from your repositories. The server fetches the one you pick, and your agents can push their work back.',
        ),
        acts(button('Connect GitHub', () => to('github'))),
      )
    put(
      github,
      h('h3', {}, 'From GitHub'),
      search,
      list,
      acts(
        install ? away('Give it more repositories ↗', install, 'bare', true) : null,
        button('Look again', () => void look(true), 'bare'),
      ),
    )
  }

  // --- what is on its way ---

  async function fetchIt(repo, name = '') {
    const key = repo.toLowerCase()
    const put1 = (one) => {
      fetches = [one, ...fetches.filter((each) => each.repo.toLowerCase() !== key)]
      fillFetches()
      fillList()
    }
    put1({ repo, name, state: 'fetching', why: null, details: null, taken: false })
    try {
      put1(await ask('fetch', name === '' ? { repo } : { repo, name }))
      names.delete(key)
      changed()
      watch()
    } catch (error) {
      put1({
        repo,
        name,
        state: 'failed',
        why: error.message,
        details: null,
        taken: error.taken === true,
        refused: true,
      })
    }
  }

  function fillFetches() {
    put(
      on,
      unread === null ? null : told({ why: `How the fetches stand could not be read: ${unread}` }),
      // One on its way is asked after again by itself.
      unread === null || fetches.some((one) => one.state === 'fetching')
        ? null
        : acts(button('Look again', () => void stand(), 'quiet')),
      ...fetches.map((one) => {
        const key = one.repo.toLowerCase()
        if (one.state === 'fetching')
          return h(
            'div',
            { class: 'told is-busy', 'data-fetch': one.repo },
            h('span', {}, `Fetching ${one.repo}…`),
            h(
              'span',
              { class: 'muted' },
              'A large one takes a few minutes. You can leave this page: it goes on.',
            ),
          )
        if (one.state === 'open')
          return h(
            'div',
            { class: 'told is-good', 'data-fetch': one.repo },
            h('span', { class: 'ok' }, `✓ ${one.repo} is open`),
          )
        const name = one.taken
          ? h('input', {
              name: 'name',
              autocomplete: 'off',
              spellcheck: 'false',
              value: names.get(key) ?? one.name,
              oninput: () => names.set(key, name.value),
            })
          : null
        return h(
          'div',
          { class: 'told is-bad', role: 'alert', 'data-fetch': one.repo },
          h('span', {}, `${one.repo} was not opened.`),
          h('span', {}, one.why ?? ''),
          one.details
            ? h(
                'details',
                {},
                h('summary', {}, 'Details'),
                h('code', { class: 'raw' }, one.details),
              )
            : null,
          name ? h('label', { class: 'field' }, h('span', {}, 'Call the project'), name) : null,
          acts(
            button(
              'Try again',
              () => void fetchIt(one.repo, name ? name.value.trim() : ''),
              'quiet',
            ),
          ),
        )
      }),
    )
  }

  /** How the fetches stand, every two seconds while one is going. */
  function watch() {
    clearTimeout(watching)
    if (!fetches.some((one) => one.state === 'fetching')) return
    watching = setTimeout(() => void stand(), STATE_MS)
  }

  async function stand() {
    const before = JSON.stringify([fetches, unread])
    const going = fetches.filter((one) => one.state === 'fetching').length
    try {
      const got = await ask('state', {})
      // One refused before it began is this page's alone: the server holds nothing of it.
      const mine = fetches.filter((one) => one.refused)
      const kept = new Set(mine.map((one) => one.repo.toLowerCase()))
      fetches = [...mine, ...got.fetches.filter((one) => !kept.has(one.repo.toLowerCase()))]
      unread = null
    } catch (error) {
      // A look that failed is no news of the fetch: what was last said stays, and this is said over it.
      unread = error.message
    }
    // Filled only where something moved, so a name being typed is not taken away.
    if (JSON.stringify([fetches, unread]) !== before) {
      fillFetches()
      fillList()
      if (fetches.filter((one) => one.state === 'fetching').length < going) changed()
    }
    watch()
  }

  // --- a folder, or nothing yet ---

  async function press(what, busy, body, fill) {
    came[what] = { busy }
    fill()
    try {
      const got = await ask(what, body)
      came[what] = { ok: got.said }
      init = false
      changed()
    } catch (error) {
      came[what] = { why: error.message }
      init = what === 'folder' && error.init === true
    }
    fill()
  }

  function fillFolder() {
    put(
      folder,
      h('h3', {}, 'From a folder on the server'),
      h('label', { class: 'field' }, h('span', {}, 'Where it is'), where),
      acts(
        button(
          init ? 'Add git and open it' : 'Open the folder',
          () =>
            void press(
              'folder',
              'Opening it…',
              init ? { path: where.value, init: true } : { path: where.value },
              fillFolder,
            ),
          'quiet',
          { disabled: came.folder?.busy !== undefined },
        ),
      ),
      told(came.folder),
    )
  }

  function fillEmpty() {
    put(
      empty,
      h('h3', {}, 'Empty'),
      h('label', { class: 'field' }, h('span', {}, 'Call the project'), called),
      acts(
        button(
          'Make an empty project',
          () => void press('empty', 'Making it…', { name: called.value }, fillEmpty),
          'quiet',
          { disabled: came.empty?.busy !== undefined },
        ),
      ),
      told(came.empty),
    )
  }

  return {
    /** The step's element, for what the server says now: `github` its App or null, `install` where to give it more. */
    node(now) {
      // Drawn at the first look and not before: Setup's own pieces are made after this step is.
      if (folder.firstChild === null) {
        fillFolder()
        fillEmpty()
      }
      const was = connected
      connected = now.github !== null
      install = now.install
      if (!was || !connected || github.firstChild === null) fillGithub()
      if (!read) {
        read = true
        void stand()
      }
      if (connected && found === null && listWhy === null && came.list === null) void look()
      return root
    },
    /** Opened: how the fetches stand and the list are both read again once the step is drawn. */
    open() {
      found = null
      listWhy = null
      came.list = null
      fetches = fetches.filter((one) => !one.refused)
      read = false
    },
    /** The page left Setup: nothing is asked after any more. */
    stop() {
      asked++
      came.list = null
      clearTimeout(typing)
      clearTimeout(watching)
    },
  }
}
