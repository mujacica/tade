// The machine rail on the server's own page, drawn (`rail.js` has the words):
// a 64 px column of tiles at the far left on a wide screen, and on a phone a
// machine pill that opens a sheet of the same list. Both appear only where
// there is more than one place, so a server nobody's laptop is linked to is
// drawn as it always was.
//
// Choosing a laptop's tile hides this server's sidebar and views and shows
// that laptop's screen: its projects and the agents it listed, what needs you
// first, its newest conversation lines, and every press it said may be asked —
// Allow (a command shown whole) and Deny, an option its agent put up, words for
// its agent, Start, Set aside and Stop. A press goes over the page's own
// `tade/1` link with `place` in its body; the server relays it down, and that
// laptop runs it. Under its conversation is a box for words to its Tade, said
// as you (`tell`). Choosing this server's tile puts its own views back. Which
// one is chosen is in the address (`?m=`, `moved`), so a reload keeps it.
//
// What is typed and not sent is kept while the page is open (`drafts`), and
// the screen is not drawn again under a box somebody is typing in.
//
// Open on an agent's row opens it there: its screen and conversation as that
// laptop's own away view answered a look (`view`), cleaned there and drawn
// here as text — never as markup — and asked again while it is open, its turns
// only when they moved. Its presses and its box stay above it. Several
// questions, or one that takes several picks, are picked in a sheet and sent
// together as one `reply`. What a report did not carry is said, counted.

import {
  agentsMoreOf,
  answerOf,
  bodyOf,
  choicesOf,
  choicesWhy,
  elsewhere,
  HERE,
  heldLook,
  leftOutOf,
  markOf,
  pickedWith,
  picksReady,
  pressesOf,
  projectsOf,
  STEER_MOST,
  screenOf,
  seenOf,
  sheetOf,
  standingOf,
  steerable,
  TELL_MOST,
  talkMoreOf,
  tilesOf,
  turnsOf,
  waitsOn,
  wordsRefusal,
} from '/desk/rail.js'

/** Put children in an element, leaving out what is not there (`replaceChildren` would write "null"). */
const fill = (element, ...children) =>
  element.replaceChildren(
    ...children.flat().filter((one) => one !== null && one !== undefined && one !== false),
  )

/** How often the rail is read again: a laptop reports as it moves, at most every few seconds. */
const EVERY_MS = 10_000

/** How often an agent opened there is looked at again, while it is open. */
const LOOK_MS = 3_000

/**
 * Mount the rail. `get` reads a desk route with the session, `act` sends one
 * verb over the page's link, `tell` the person's words for a laptop's Tade,
 * `confirm` is the confirm sheet, `back` draws this server's current view
 * again, `moved` is told the place chosen so the address says it, and
 * `initial` is the one the address named. What it hands back takes the page's
 * own Inbox count (`here`) for this server's badge, and chooses a place the
 * address moved to (`choose`).
 */
export function mountRail({
  h,
  get,
  act,
  tell,
  view,
  confirm,
  newKey,
  main,
  back,
  ago,
  moved = () => {},
  initial = null,
}) {
  let places = []
  let chosen = HERE
  let hereCount = null
  let busy = false
  /** The place the address named, chosen once the rail lists it. */
  let wanted = initial
  /** What is typed and not sent, by box: kept while the page is open. */
  const drafts = new Map()
  /** The key of each message while it is here: one key for as long as its words are (`outbox.js`'s rule). */
  const keys = new Map()
  /** The agent opened on the chosen laptop, by its task there; null for its list. */
  let opened = null
  /** The newest look at the opened agent, its turns kept where the next sent none; and why there is none. */
  let look = null
  let lookSaid = null
  let looking = null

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

  function choose(id, remember = true) {
    if (id === chosen && id !== HERE) return drawScreen()
    shut()
    const was = chosen
    chosen = places.some((one) => one.id === id) ? id : HERE
    document.body.classList.toggle('elsewhere', chosen !== HERE)
    if (remember && chosen !== was) moved(chosen)
    drawRail()
    if (chosen === HERE) {
      if (was !== HERE) back()
      return
    }
    drawScreen()
  }

  /** A box for words, which keeps what is typed in it by `name` until it is sent. */
  function wordsBox(name, label, most) {
    const box = h('textarea', { rows: '2', 'aria-label': label, placeholder: label })
    box.value = drafts.get(name) ?? ''
    box.maxLength = most
    box.addEventListener('input', () => {
      if (box.value === '') drafts.delete(name)
      else drafts.set(name, box.value)
      // Other words are another message, with a key of its own.
      keys.delete(name)
    })
    return box
  }

  /**
   * Send what is in a box once: its key kept while its words are here, so a
   * press again after no answer is the same message, and the box cleared only
   * where it was done (`answerOf`'s ok).
   */
  async function sendWords(name, box, button, said, most, send) {
    const text = box.value
    const why = wordsRefusal(text, most)
    if (why !== null) {
      said.textContent = why
      return
    }
    if (!keys.has(name)) keys.set(name, newKey())
    busy = true
    button.disabled = true
    said.textContent = 'Sending…'
    try {
      const answer = answerOf(await send(text, keys.get(name)))
      said.textContent = answer.said
      if (answer.ok) {
        drafts.delete(name)
        keys.delete(name)
        box.value = ''
      }
    } catch (error) {
      // Not known whether it went: the words and their key stay, so sending again is the same message.
      said.textContent = error instanceof Error ? error.message : String(error)
    } finally {
      busy = false
      button.disabled = false
    }
    setTimeout(() => void read(), 2_000)
  }

  /** Open an agent on the chosen laptop: looked at now, and again every `LOOK_MS` while it is open. */
  function openAgent(task) {
    shut()
    opened = task
    drawScreen()
    void lookAgain()
    looking = setInterval(() => void lookAgain(), LOOK_MS)
  }

  /** Back to the laptop's list: nothing is looked at any more. */
  function shut() {
    if (looking !== null) clearInterval(looking)
    looking = null
    opened = null
    look = null
    lookSaid = null
  }

  /** Look at the opened agent again, sending the turns' revision already held. */
  async function lookAgain() {
    const task = opened
    const at = chosen
    if (task === null || at === HERE || document.hidden) return
    let answer = null
    let why = null
    try {
      const got = await view(at, task, seenOf(look))
      if (got.agent) answer = got.agent
      else why = got.refused ?? 'Nothing was said of it.'
    } catch (error) {
      why = error instanceof Error ? error.message : String(error)
    }
    // Moved on while it was asked: what came is about something no longer open.
    if (opened !== task || chosen !== at) return
    if (answer !== null) {
      look = heldLook(look, answer)
      lookSaid = null
    } else lookSaid = why
    if (!busy && !typing()) drawScreen()
  }

  function drawScreen() {
    const place = places.find((one) => one.id === chosen)
    if (!place || chosen === HERE) return
    if (opened !== null) return drawAgent(place)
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
        agentsMoreOf(project) ? h('p', { class: 'more dim' }, agentsMoreOf(project)) : null,
      ),
    )
    // Its projects past what one report holds, counted: the list is never all of it unsaid.
    const left = leftOutOf(place)
    if (left.length > 0)
      rows.push(
        h('p', { class: 'more dim' }, `${left.join(', ')} not sent: the rest is on that machine`),
      )
    const older = talkMoreOf(place)
    const talk = h(
      'section',
      { class: 'place-talk' },
      h('h2', {}, `Tade on ${place.name}`),
      older ? h('p', { class: 'more dim' }, older) : null,
      ...(place.talk ?? []).map((line) =>
        h('p', { class: `chat-line ${line.who === 'person' ? 'own' : 'tade'}` }, line.text),
      ),
      composerOf(place, live),
    )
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

  /**
   * One agent opened on the chosen laptop: its row (what it waits on, its
   * presses, its box) as on the list, then its screen and its conversation as
   * that laptop's look answered — text, never markup — and what was left out.
   */
  function drawAgent(place) {
    const live = place.state === 'live'
    const agent = place.projects.flatMap((one) => one.agents).find((one) => one.task === opened)
    const backTo = h('button', { type: 'button', class: 'bare' }, `← ${place.name}`)
    backTo.addEventListener('click', () => {
      shut()
      drawScreen()
    })
    const title = agent?.title ?? look?.task ?? opened
    const head = h(
      'header',
      { class: 'place-head' },
      backTo,
      h('h1', {}, title),
      h('p', { class: 'quiet dim' }, `On ${place.name}. ${standingOf(place)}`),
    )
    const parts = []
    if (agent) parts.push(h('ol', { class: 'place-project' }, rowOf(place, agent, live, false)))
    if (lookSaid !== null) parts.push(h('p', { class: 'said dim', role: 'status' }, lookSaid))
    if (look === null && lookSaid === null)
      parts.push(h('p', { class: 'dim' }, live ? 'Looking…' : `${place.name} is not linked now.`))
    if (look !== null) {
      const screenNow = screenOf(look)
      parts.push(
        h(
          'section',
          { class: 'place-look' },
          h('h2', {}, 'Screen'),
          screenNow.lines !== null
            ? h(
                'pre',
                { class: 'mono look-screen', tabindex: '0', 'aria-label': `${title}'s screen` },
                screenNow.lines.join('\n'),
              )
            : null,
          ...screenNow.notes.map((note) => h('p', { class: 'dim' }, note)),
        ),
      )
      const talkNow = turnsOf(look)
      parts.push(
        h(
          'section',
          { class: 'place-look' },
          h('h2', {}, 'Conversation'),
          ...talkNow.notes.map((note) => h('p', { class: 'more dim' }, note)),
          h(
            'ol',
            { class: 'look-turns' },
            ...talkNow.turns.map((turn) =>
              h(
                'li',
                { class: `look-turn ${turn.kind}` },
                h('b', {}, turn.how ? `${turn.head} · ${turn.how}` : turn.head),
                turn.text !== null ? h('p', { class: 'look-text' }, turn.text) : null,
                turn.more
                  ? h('p', { class: 'dim' }, 'It goes on: the whole is on that machine.')
                  : null,
              ),
            ),
          ),
        ),
      )
    }
    fill(screen, head, ...parts)
    if (main.firstChild !== screen) main.replaceChildren(screen)
  }

  /** The box for words to that laptop's Tade, said as you; off while it is not linked. */
  function composerOf(place, live) {
    const name = `tell:${place.id}`
    const said = h('p', { class: 'said dim', role: 'status' })
    const box = wordsBox(name, `Say something to Tade on ${place.name}`, TELL_MOST)
    const send = h('button', { type: 'submit', class: 'primary' }, 'Send')
    if (!live) {
      box.disabled = true
      send.disabled = true
      said.textContent = `${place.name} is not linked now: what you say waits until it is.`
    }
    const form = h('form', { class: 'place-say' }, box, send, said)
    form.addEventListener('submit', (event) => {
      event.preventDefault()
      void sendWords(name, box, send, said, TELL_MOST, (text, key) => tell(place.id, text, key))
    })
    // Enter sends, as the conversation's own box does; shift+Enter is a new line.
    box.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return
      event.preventDefault()
      form.requestSubmit()
    })
    return form
  }

  /** One press on an agent there: its body, the confirm where it asks one, and its answer said under it. */
  async function pressOn(place, agent, press, button, said) {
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
    const body = bodyOf(press.verb, place, agent, newKey(), press)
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
  }

  /** What an agent there waits on: the command it would run, or what it put up and its options. */
  function waitingOf(place, agent, live, said) {
    const parts = []
    const waits = waitsOn(agent)
    if (waits !== null) {
      parts.push(h('p', { class: 'why' }, `Waits on your yes to run ${waits.tool}.`))
      if (waits.command !== null) parts.push(h('pre', { class: 'mono cmd' }, waits.command))
      if (!waits.whole)
        parts.push(
          h(
            'p',
            { class: 'dim' },
            'Not all of it was sent here, so it is allowed only on that machine. Deny is here.',
          ),
        )
    }
    const asked = agent.asked ?? null
    if (asked !== null) {
      parts.push(h('p', { class: 'why' }, asked.says))
      const choices = choicesOf(agent).map((choice) => {
        const button = h(
          'button',
          { type: 'button', class: 'quiet', ...(choice.detail ? { title: choice.detail } : {}) },
          choice.word,
        )
        if (!live) button.disabled = true
        button.addEventListener('click', () => void pressOn(place, agent, choice, button, said))
        return button
      })
      if (choices.length > 0) parts.push(h('div', { class: 'acts choices' }, ...choices))
      // Several questions, or one taking several picks: picked in a sheet, sent together.
      const many = sheetOf(agent)
      if (many !== null) {
        const button = h('button', { type: 'button', class: 'quiet' }, 'Answer…')
        if (!live) button.disabled = true
        button.addEventListener('click', () => pickSheet(place, agent, many))
        parts.push(h('div', { class: 'acts choices' }, button))
      }
      const why = choicesWhy(agent)
      if (why !== null)
        parts.push(h('p', { class: 'dim' }, `Not answered by a press here: ${why}.`))
    }
    return parts
  }

  /** The box for words to an agent there (`steer`), where it said it takes them. */
  function steerOf(place, agent, live) {
    if (!steerable(agent)) return null
    const name = `steer:${place.id}:${agent.task}`
    const said = h('p', { class: 'said dim', role: 'status' })
    const box = wordsBox(name, 'Tell its agent something', STEER_MOST)
    const send = h('button', { type: 'submit', class: 'bare' }, 'Tell it')
    if (!live) {
      box.disabled = true
      send.disabled = true
    }
    const form = h('form', { class: 'place-steer' }, box, send, said)
    form.addEventListener('submit', (event) => {
      event.preventDefault()
      void sendWords(name, box, send, said, STEER_MOST, (text, key) => {
        const body = bodyOf('steer', place, agent, key, { said: text })
        if (body === null)
          return Promise.resolve({
            outcome: null,
            refused: `${place.name} has not said enough about this yet to act on it.`,
          })
        return act('steer', body)
      })
    })
    return form
  }

  /**
   * The sheet for what an agent put up that takes several picks: each
   * question with its options as toggles (one of one, or any of many), and
   * Send once every question has one — one `reply`, its picks by their place.
   * It is the page's, not the screen's, so a redraw under it changes nothing.
   */
  function pickSheet(place, agent, asked) {
    let picks = asked.questions.map(() => [])
    const said = h('p', { class: 'said dim', role: 'status' })
    const send = h('button', { type: 'button', class: 'primary' }, 'Send')
    const cancel = h('button', { type: 'button', class: 'bare' }, 'Cancel')
    const presses = []
    const draw = () => {
      for (const [at, row] of presses.entries())
        for (const [n, press] of row.entries()) {
          const on = (picks[at] ?? []).includes(n)
          press.setAttribute('aria-pressed', on ? 'true' : 'false')
          press.classList.toggle('on', on)
        }
      send.disabled = !picksReady(asked, picks)
    }
    const questions = asked.questions.map((question, at) => {
      const row = question.options.map((option, n) => {
        const press = h(
          'button',
          { type: 'button', class: 'quiet', ...(option.detail ? { title: option.detail } : {}) },
          option.label,
        )
        press.addEventListener('click', () => {
          picks = pickedWith(picks, asked, at, n)
          draw()
        })
        return press
      })
      presses.push(row)
      return h(
        'fieldset',
        { class: 'pick-q' },
        h('legend', {}, question.header ? `${question.header}: ${question.ask}` : question.ask),
        question.many ? h('p', { class: 'dim' }, 'Pick any that apply.') : null,
        h('div', { class: 'acts choices', role: 'group' }, ...row),
      )
    })
    const sheet = h(
      'dialog',
      { class: 'sheet pick-sheet', 'aria-label': `Answer ${agent.title ?? agent.task}` },
      h(
        'form',
        { method: 'dialog' },
        h('span', { class: 'grab', 'aria-hidden': 'true' }),
        h('h3', {}, agent.title ?? agent.task),
        h('p', { class: 'why' }, asked.says),
        ...questions,
        h('div', { class: 'presses' }, send, cancel),
        said,
      ),
    )
    const close = () => {
      sheet.close()
      sheet.remove()
    }
    cancel.addEventListener('click', close)
    sheet.addEventListener('click', (event) => {
      if (event.target === sheet) close()
    })
    sheet.addEventListener('cancel', () => sheet.remove())
    send.addEventListener('click', async () => {
      if (!picksReady(asked, picks)) return
      const body = bodyOf('reply', place, agent, newKey(), { picks })
      if (body === null) {
        said.textContent = `${place.name} has not said enough about this yet to act on it.`
        return
      }
      busy = true
      send.disabled = true
      said.textContent = 'Sending…'
      try {
        const answer = answerOf(await act('reply', body))
        said.textContent = answer.said
        if (answer.ok) close()
      } catch (error) {
        said.textContent = error instanceof Error ? error.message : String(error)
      } finally {
        busy = false
        send.disabled = !picksReady(asked, picks)
      }
      setTimeout(() => void read(), 2_000)
    })
    draw()
    document.body.append(sheet)
    sheet.showModal()
  }

  function rowOf(place, agent, live, opens = true) {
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
      button.addEventListener('click', () => void pressOn(place, agent, press, button, said))
      return button
    })
    // Open it there: its screen and conversation, as that laptop shows them. A read, so asleep it says why.
    if (opens) {
      const open = h(
        'button',
        { type: 'button', class: 'bare', 'aria-label': `Open ${agent.title ?? agent.task}` },
        'Open',
      )
      open.addEventListener('click', () => openAgent(agent.task))
      presses.unshift(open)
    }
    return h(
      'li',
      { class: 'row flat' },
      h('span', { class: `g ${mark.tone}`, 'aria-hidden': 'true' }, mark.glyph),
      h('span', { class: 'title' }, agent.title ?? agent.task),
      h('span', { class: 'age' }, ago(agent.movedAt)),
      h('span', { class: 'line' }, `${agent.queued ? 'queued' : mark.words} · ${agent.reason}`),
      ...waitingOf(place, agent, live, said),
      presses.length > 0 ? h('div', { class: 'acts' }, ...presses) : null,
      steerOf(place, agent, live),
      said,
    )
  }

  /** Whether somebody is typing in a box on the screen: it is not drawn again under them. */
  const typing = () => {
    const at = document.activeElement
    return at instanceof HTMLTextAreaElement && screen.contains(at)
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
    // The place the address named, once the rail lists it: chosen, not remembered again.
    if (wanted !== null && places.some((one) => one.id === wanted)) {
      const one = wanted
      wanted = null
      choose(one, false)
      return
    }
    // A row being pressed keeps its words until its answer is said, and a box being typed in its place.
    if (chosen !== HERE && !busy && !typing()) drawScreen()
  }

  // A view chosen from this server's sidebar, tabs or More is this server's.
  for (const at of ['#nav', '#tabs', '#more'])
    document.querySelector(at)?.addEventListener(
      'click',
      () => {
        if (chosen === HERE) return
        shut()
        chosen = HERE
        wanted = null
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
    /** The place the address moved to (Back, Forward): chosen, and not written in it again. */
    choose(id) {
      const next = id ?? HERE
      if (next !== HERE && !places.some((one) => one.id === next)) {
        // Not on the rail yet: chosen when it is.
        wanted = next
        return
      }
      wanted = null
      choose(next, false)
    },
    stop() {
      clearInterval(every)
      shut()
    },
  }
}
