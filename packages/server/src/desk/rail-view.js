// The machine rail on the server's own page, drawn (`rail.js` has the words):
// a 64 px column of tiles at the far left on a wide screen, and on a phone a
// machine pill that opens a sheet of the same list. Both appear only where
// there is more than one place, so a server nobody's laptop is linked to is
// drawn as it always was.
//
// Choosing a laptop's tile hides this server's sidebar and views and shows
// that laptop's screen: its projects and the agents it listed, what needs you
// first, its newest conversation lines, and Start, Set aside and Stop where it
// said they may be asked. A press goes over the page's own `tade/1` link with
// `place` in its body; the server relays it down, and that laptop runs it.
// Choosing this server's tile puts its own views back.

import {
  answerOf,
  bodyOf,
  elsewhere,
  HERE,
  markOf,
  pressesOf,
  projectsOf,
  standingOf,
  tilesOf,
} from '/desk/rail.js'

/** Put children in an element, leaving out what is not there (`replaceChildren` would write "null"). */
const fill = (element, ...children) =>
  element.replaceChildren(
    ...children.flat().filter((one) => one !== null && one !== undefined && one !== false),
  )

/** How often the rail is read again: a laptop reports as it moves, at most every few seconds. */
const EVERY_MS = 10_000

/**
 * Mount the rail. `get` reads a desk route with the session, `act` sends one
 * verb over the page's link, `confirm` is the confirm sheet, `back` draws this
 * server's current view again. What it hands back takes the page's own Inbox
 * count (`here`) for this server's badge.
 */
export function mountRail({ h, get, act, confirm, newKey, main, back, ago }) {
  let places = []
  let chosen = HERE
  let hereCount = null
  let busy = false

  const tiles = h('div', { class: 'rail-tiles' })
  const rail = h('nav', { class: 'rail places', 'aria-label': 'Machines' }, tiles)
  document.body.prepend(rail)
  const sheetRows = h('div', { class: 'm-rows' })
  const sheet = h(
    'dialog',
    { class: 'sheet', 'aria-label': 'Machines' },
    h(
      'form',
      { method: 'dialog' },
      h('span', { class: 'grab', 'aria-hidden': 'true' }),
      h('h3', {}, 'Machines'),
      sheetRows,
    ),
  )
  sheet.addEventListener('click', (event) => {
    if (event.target === sheet) sheet.close('')
  })
  document.body.append(sheet)
  const pill = () => {
    const button = h('button', { type: 'button', class: 'machine-pill' })
    button.addEventListener('click', () => sheet.showModal())
    return button
  }
  const sidePill = pill()
  document.querySelector('.side-head')?.append(sidePill)
  const screen = h('section', { class: 'place-screen', 'aria-live': 'polite' })

  const drawPill = (button) => {
    const now = places.find((one) => one.id === chosen)
    const more = elsewhere(places, chosen, hereCount)
    fill(
      button,
      h(
        'span',
        { class: 'mono-tile', 'aria-hidden': 'true' },
        tilesOf(now ? [now] : [], chosen, hereCount)[0]?.mono ?? '',
      ),
      h('span', { class: 'pill-name' }, now?.name ?? ''),
      more > 0
        ? h('span', { class: 'else', 'aria-label': `${more} waiting elsewhere` }, String(more))
        : null,
    )
    button.setAttribute('aria-label', `Machine: ${now?.name ?? ''}. Choose another`)
  }

  const tileOf = (one, big = false) => {
    const tile = h(
      'button',
      {
        type: 'button',
        class: `rail-tile ${one.state}${one.on ? ' on' : ''}`,
        'aria-label': one.label,
        title: one.label,
        ...(one.on ? { 'aria-current': 'page' } : {}),
      },
      one.mono,
      one.badge
        ? h(
            'span',
            { class: `rail-badge${one.badge.dot ? ' is-dot' : ''}`, 'aria-hidden': 'true' },
            one.badge.text,
          )
        : null,
    )
    if (big) tile.tabIndex = -1
    return tile
  }

  function drawRail() {
    const many = places.length > 1
    document.body.classList.toggle('has-rail', many)
    sidePill.hidden = !many
    if (!many) {
      if (chosen !== HERE) choose(HERE)
      return
    }
    const now = Date.now()
    const shown = tilesOf(places, chosen, hereCount, now)
    tiles.replaceChildren(
      ...shown.map((one) => {
        const tile = tileOf(one)
        tile.addEventListener('click', () => choose(one.id))
        return tile
      }),
    )
    sheetRows.replaceChildren(
      ...shown.map((one) => {
        const row = h(
          'button',
          { type: 'submit', value: one.id, class: `m-row${one.on ? ' on' : ''}` },
          tileOf(one, true),
          h(
            'span',
            { class: 'm-words' },
            h('b', {}, one.name),
            h('span', { class: 'sub' }, one.label.slice(one.name.length + 2)),
          ),
        )
        return row
      }),
    )
    drawPill(sidePill)
  }
  sheet.addEventListener('close', () => {
    const next = sheet.returnValue
    sheet.returnValue = ''
    if (next) choose(next)
  })

  function choose(id) {
    if (id === chosen && id !== HERE) return drawScreen()
    const was = chosen
    chosen = places.some((one) => one.id === id) ? id : HERE
    document.body.classList.toggle('elsewhere', chosen !== HERE)
    drawRail()
    if (chosen === HERE) {
      if (was !== HERE) back()
      return
    }
    drawScreen()
  }

  function drawScreen() {
    const place = places.find((one) => one.id === chosen)
    if (!place || chosen === HERE) return
    const live = place.state === 'live'
    const head = h(
      'header',
      { class: 'place-head' },
      (() => {
        const button = pill()
        drawPill(button)
        return button
      })(),
      h('h1', {}, place.name),
      h(
        'span',
        { class: `pill ${live ? 'work' : place.state === 'stale' ? 'quiet' : 'fail'}` },
        live ? 'Linked' : place.state === 'stale' ? 'Asleep' : 'Not linked',
      ),
      h('p', { class: 'quiet dim' }, standingOf(place)),
    )
    const groups = projectsOf(place)
    const rows = groups.map((project) =>
      h(
        'section',
        { class: 'place-project' },
        h('h2', {}, project.name),
        h('ol', {}, ...project.agents.map((agent) => rowOf(place, agent, live))),
      ),
    )
    const talk =
      place.talk && place.talk.length > 0
        ? h(
            'section',
            { class: 'place-talk' },
            h('h2', {}, `Tade on ${place.name}`),
            ...place.talk.map((line) =>
              h('p', { class: `chat-line ${line.who === 'person' ? 'own' : 'tade'}` }, line.text),
            ),
          )
        : null
    fill(
      screen,
      head,
      ...(rows.length > 0
        ? rows
        : [h('p', { class: 'empty dim' }, 'Nothing is working or waiting there.')]),
      talk,
    )
    if (main.firstChild !== screen) main.replaceChildren(screen)
  }

  function rowOf(place, agent, live) {
    const mark = markOf(agent.queued ? 'idle' : agent.mark)
    const said = h('p', { class: 'said dim', role: 'status' })
    const presses = pressesOf(agent).map((press) => {
      const button = h(
        'button',
        { type: 'button', class: press.sure ? 'danger' : 'bare' },
        press.word,
      )
      if (!live) {
        button.disabled = true
        button.title = `${place.name} is not linked now`
      }
      button.addEventListener('click', async () => {
        const title = agent.title ?? agent.task
        if (press.sure) {
          const yes = await confirm({
            title: `Stop ${title}?`,
            note: `On ${place.name}`,
            bullets: ['Its agent stops where it is. Its work and its branch stay.'],
            yes: 'Stop it',
          })
          if (!yes) return
        }
        const body = bodyOf(press.verb, place, agent, newKey())
        if (body === null) {
          said.textContent = `${place.name} has not said enough about this yet to act on it.`
          return
        }
        busy = true
        button.disabled = true
        said.textContent = 'Asking…'
        try {
          const answer = answerOf(await act(press.verb, body))
          said.textContent = answer.said
        } catch (error) {
          said.textContent = error instanceof Error ? error.message : String(error)
        } finally {
          busy = false
          button.disabled = false
        }
        // What it reports next says where it stands now.
        setTimeout(() => void read(), 2_000)
      })
      return button
    })
    return h(
      'li',
      { class: 'row flat' },
      h('span', { class: `g ${mark.tone}`, 'aria-hidden': 'true' }, mark.glyph),
      h('span', { class: 'title' }, agent.title ?? agent.task),
      h('span', { class: 'age' }, ago(agent.movedAt)),
      h('span', { class: 'line' }, `${agent.queued ? 'queued' : mark.words} · ${agent.reason}`),
      presses.length > 0 ? h('div', { class: 'acts' }, ...presses) : null,
      said,
    )
  }

  async function read() {
    const got = await get('/v1/places').catch((error) => {
      // The rail keeps what it last drew, and says on itself why it is not newer.
      rail.title = `The machines could not be read just now: ${error instanceof Error ? error.message : String(error)}`
      return null
    })
    if (!got || !Array.isArray(got.places)) return
    rail.removeAttribute('title')
    places = got.places
    drawRail()
    // A row being pressed keeps its words until its answer is said.
    if (chosen !== HERE && !busy) drawScreen()
  }

  // A view chosen from this server's sidebar, tabs or More is this server's.
  for (const at of ['#nav', '#tabs', '#more'])
    document.querySelector(at)?.addEventListener(
      'click',
      () => {
        if (chosen === HERE) return
        chosen = HERE
        document.body.classList.remove('elsewhere')
        drawRail()
      },
      true,
    )
  // ⌘1…⌘9 choose a tile, as the away view's rail does.
  document.addEventListener('keydown', (event) => {
    if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return
    const n = Number(event.key)
    if (!Number.isInteger(n) || n < 1 || n > 9 || places.length < 2) return
    const one = places[n - 1]
    if (!one) return
    event.preventDefault()
    choose(one.id)
  })

  void read()
  const every = setInterval(() => void read(), EVERY_MS)
  return {
    /** This server's own Inbox count, for its tile's badge. */
    here(n) {
      hereCount = n
      drawRail()
    },
    stop() {
      clearInterval(every)
    },
  }
}
