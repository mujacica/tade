// The plain screens: settings, usage, notes and the rest, drawn one way. Each
// is read when it is opened and after each press, and drawn as it came: parts,
// rows, facts, and the presses the machine said may be pressed.

import { reloadAllowed } from '../acts.js'
import { keyOf } from '../controls.js'
import { classOn, el, into, keyed, textIn } from '../dom.js'
import { momentsIn } from '../figures.js'
import { icon } from '../icons.js'
import { OFF, ON, PUSH_SAID, pushState, showTest, subscribe, unsubscribe } from '../push.js'
import { unheard } from '../trouble.js'
import { listsIn, markNode } from './account-marks.js'
import { deliver, maybeSaid } from './acts.js'
import { groupsPage } from './groups-page.js'
import { handing, handSaid } from './hand.js'
import { handButtonOf } from './hand-line.js'
import { askInTime, readSaid } from './in-time.js'
import { button, foldable, sureButton } from './make.js'
import { HOME, pathOf, treePlace } from './place.js'
import { bodyOf, filledIn, PLAIN_WORDS, plainPath, plainWhy } from './plain.js'
import {
  ACCOUNTS_ASKED,
  accountsPage,
  devicesPage,
  partInLocalTime,
  reloadPart,
  reloadWarning,
  sharesPage,
  toldOf,
} from './plain-own.js'
import { PROJECTS_ASKED } from './plain-parts.js'
import { pickerNode } from './plain-picker.js'
import { projectCardsPage } from './project-cards.js'
import { PROJECT_STEP } from './server-screen.js'
import { editNode } from './settings-edit.js'
import { listIcon } from './settings-groups.js'
import {
  APPEARANCE,
  appearancePage,
  rowIn as listRowIn,
  rowNode as listRowNode,
  settingsHome,
} from './settings-home.js'
import { setupBoard } from './setup-board.js'
import { usageBoard } from './usage-board.js'

/** The screens with something to look for in them. */
const FINDS = ['settings', 'notes', 'search']
/** Those drawn as cards: their doors answer what a press did as `said`, and whether it went wrong. */
const CARDS = ['accounts', 'links', 'groups']

const fileOf = ({ project, path }) => pathOf(treePlace(HOME, { project, of: '' }, 'files', path))

export function plainScreen(ctx, shell) {
  const tabs = el('nav', { class: 'tree-nav', attrs: { 'aria-label': 'Which part' } })
  const by = el('nav', { class: 'tree-nav plain-by', attrs: { 'aria-label': 'Split by' } })
  // Settings' groups are its home (`settings-home.js`): the page on a phone, beside
  // what is open on a wide screen, as the window keeps its list. Never a wall of tabs.
  const home = settingsHome()
  shell.head.after(tabs, by)
  /** Where an open setting or group is inside of: `‹ How agents work`. */
  const up = el('a', { class: 'set-up quiet' })
  /** One project's or group's picker on its page (`plain-picker.js`), kept in view. */
  const picker = pickerNode(ctx)
  /** A group's own name over its page: a phone has no list of them beside it. */
  const named = el('h3', { class: 'set-named' })
  const findBox = el('div', { class: 'plain-find' })
  const find = el('input', {
    class: 'find-in',
    attrs: {
      type: 'search',
      'aria-label': 'Find here',
      placeholder: 'Find here',
      autocomplete: 'off',
    },
  })
  into(findBox, find)
  // Open a project, on a server: GitHub's repositories are Setup's project step.
  const repos = el('a', {
    class: 'plain-to-repos',
    text: 'Choose a repository from GitHub',
    attrs: { href: pathOf({ ...HOME, view: 'server', at: PROJECT_STEP }) },
  })
  repos.hidden = true
  /** Whether this person may set the server up, as it said when last asked: nobody else is offered it. */
  async function offerRepos() {
    repos.hidden = true
    if (ctx.session()?.server !== true) return
    const got = await ctx.ask('GET', '/v1/setup')
    repos.hidden = place?.view !== 'folders' || got.status !== 200 || !got.body?.wizard
  }
  const said = el('p', { class: 'quiet', attrs: { role: 'status' } })
  const why = el('div', { class: 'piece-foot' })
  const whySaid = el('p', { class: 'quiet' })
  const again = button('Try again', { does: () => void read() })
  into(why, whySaid, again)
  const parts = el('div', { class: 'parts' })
  // How this page looks on this device: Settings' one page that is not the machine's.
  const looks = appearancePage(() => draw())
  // Usage and money's figures, over its parts; its range is a switch in the head.
  const board = usageBoard()
  shell.acts.append(board.range)
  const more = button('Show more', { does: () => void readOn() })
  const came = el('p', { class: 'came', attrs: { role: 'status' } })
  came.hidden = true
  // Under a search: the words, handed to Tade, which reads every setting.
  const ask = handButtonOf(ctx, 'Ask Tade', { kind: 'bare' })
  const asking = into(el('div', { class: 'set-ask' }), el('p', { class: 'quiet' }), ask.node)
  // Extensions' list, beside the one that is open as Settings' groups are beside theirs.
  const listing = el('nav', { class: 'set-listing', attrs: { 'aria-label': 'Extensions' } })
  // Settings is drawn in two columns where there is room: its groups, and what is open.
  const side = into(el('div', { class: 'set-side' }), findBox, home.node, listing)
  const main = into(
    el('div', { class: 'set-main' }),
    picker.node,
    up,
    named,
    said,
    repos,
    came,
    why,
    board.node,
    looks,
    parts,
    more,
    asking,
  )
  into(shell.col, side, main)
  stylesOnce()

  let place = null
  let page = null
  let shown = []
  let asked = 0
  let wanted = ''
  let open = null
  let lost = null
  /**
   * The presses sent and not yet answered, by what they send: drawn off until
   * they are. Removing an account takes seconds while it says Sending…, and a
   * press meanwhile sent a second removal.
   */
  const sending = new Set()
  /** What came of a row's in-place change, by its key, kept while its page is open. */
  const noted = new Map()

  const where = () => ({ at: place?.at ?? '', find: wanted })

  /**
   * What Settings' home says of Devices, Accounts and Set up, out of the doors
   * those pages read (`OWN`): asked when the home opens, never at every paint,
   * and each left out where its door did not answer. Shares is said from the
   * last time its own page was read: not every machine has that door.
   */
  let facts = {}
  /** Extensions' list as it was last read: kept beside each one opened from it. */
  let listed = []
  /** Which first page stands beside the list while the address names none, where there is room for both. */
  let first = ''
  let filling = false
  const roomy = () => (shell.node.clientWidth ?? 0) >= TWO_COLUMNS
  let roomed = roomy()
  async function readFacts() {
    const [away, accounts] = await Promise.all([
      ctx.ask('POST', '/api/away', {}),
      ctx.ask('POST', '/api/accounts', ACCOUNTS_ASKED),
    ])
    const got = (answer) => (answer.status === 200 ? answer.body : undefined)
    facts = { ...facts, away: got(away), accounts: got(accounts) }
    if (place?.view === 'settings') draw()
  }

  async function read() {
    if (place === null) return
    const mine = ++asked
    const name = place.view
    // A group's settings are on its own page now, and an older link to them leads there.
    const [old, of = ''] = place.at.split('/')
    if (name === 'settings' && old === 'project-groups')
      return ctx.go({ ...HOME, view: 'groups', at: of }, 'replace')
    const got = await (OWN[name] ?? machine)(name)
    if (mine !== asked || place?.view !== name) return
    page = got
    shown = page.parts
    draw()
  }

  /** How many terminals the machine said a reload would end: nothing is ended on another number. */
  let stops = 0
  /** Whether the machine has answered the warning and the next press confirms it. */
  let armed = false
  /** The minute the moments on the screen were last said in. */
  let drawnAt = -1
  /** Whether this visit's one box to type in was opened already (`typeAtOnce`). */
  let typed = false

  /**
   * Starting an agent where there is one project to start it in is one press
   * to typing, not two: its box is open, with the keys up, the first time the
   * screen is drawn with it.
   */
  function typeAtOnce() {
    // A tool server of your own is a page that is its form.
    if (place.view === 'extensions' && place.at === 'add' && !typed && shown.length > 0) {
      typed = true
      open = parts.firstElementChild
      open.tadePress = shown[0].presses[0]
      draw()
      return
    }
    if (place.view !== 'start' || typed || open !== null) return
    const found = []
    for (const [at, part] of shown.entries())
      for (const [n, row] of part.rows.entries()) {
        const press = row.presses.find((one) => one.asks.length > 0 && one.off === '')
        if (press !== undefined) found.push({ at, n, press })
      }
    if (found.length !== 1) return
    typed = true
    const [{ at, n, press }] = found
    const item = parts.children[at]?.lastElementChild?.children[n]
    if (item === undefined) return
    open = item
    item.tadePress = press
    draw()
  }
  /** Whether what is open is Extensions, drawn as its list and the one that is open. */
  const isListed = () => place?.view === 'extensions' && listed.length > 0
  const failed = (answer) => say(unheard(answer) ? maybeSaid() : ctx.sentence(answer), false)
  const bad = (answer) => ({ ...EMPTY, why: readSaid(answer, ctx.sentence) })
  async function machine(name) {
    const answer = await askInTime(ctx.ask, plainPath(name, where()))
    return answer.status === 200 ? answer.body : bad(answer)
  }
  /** The screens other doors answer, by their word. */
  /** What a change would do, as the machine said it, while the person reads it before doing it. */
  let weighed = null
  /** The groups there were as they were last read, so one just made is opened. */
  let grouped = null
  const OWN = {
    // The list, and the one that is open: a machine whose list is not one yet is drawn as it came.
    async extensions(name) {
      const open = place?.at ?? ''
      const [list, one] = await Promise.all([
        askInTime(ctx.ask, plainPath(name)),
        open === '' ? null : machine(name),
      ])
      if (list.status !== 200) return one ?? bad(list)
      const isList = list.body.parts.some((part) => part.list === true)
      listed = isList ? list.body.parts : []
      if (one !== null && !(isList && one.parts.some((part) => part.list === true))) return one
      if (!isList) return list.body
      const all = listed.flatMap((part) => part.rows).map((row) => row.to.at)
      if (!all.includes(first)) first = all[0] ?? ''
      const beside =
        roomy() && first !== '' ? await askInTime(ctx.ask, plainPath(name, { at: first })) : null
      return beside?.status === 200 ? beside.body : { ...list.body, parts: [] }
    },
    async settings(name) {
      // Appearance is this device's: the machine is asked only for the list beside it.
      if (place?.at === APPEARANCE) {
        const answer = await askInTime(ctx.ask, plainPath(name))
        const { tabs = [], chips, screens } = answer.status === 200 ? answer.body : {}
        return { ...EMPTY, tabs, chips, screens }
      }
      if (place?.at !== '' || wanted !== '' || !roomy()) return machine(name)
      // With room for both, the home opens its first group beside the list.
      const list = await askInTime(ctx.ask, plainPath(name))
      if (list.status !== 200) return bad(list)
      first = list.body.tabs[0]?.at ?? ''
      const beside = first === '' ? null : await askInTime(ctx.ask, plainPath(name, { at: first }))
      return beside?.status === 200
        ? { ...beside.body, screens: list.body.screens }
        : { ...list.body, parts: [] }
    },
    async links() {
      const answer = await ctx.ask('POST', '/api/projects', PROJECTS_ASKED)
      return answer.status === 200 ? projectCardsPage(answer.body, place.at, weighed) : bad(answer)
    },
    // A group's projects and accounts from one door, its settings from Settings' own page of it.
    async groups() {
      const [answer, settings] = await Promise.all([
        ctx.ask('POST', '/api/projects', PROJECTS_ASKED),
        askInTime(ctx.ask, plainPath('settings', { at: `project-groups/${place?.at ?? ''}` })),
      ])
      if (answer.status !== 200) return bad(answer)
      if (settings.status !== 200) return bad(settings)
      const ids = answer.body.groups.map((one) => one.id)
      const made = ids.filter((id) => grouped !== null && !grouped.includes(id))
      grouped = ids
      if (made.length === 1 && place?.at === '')
        ctx.go({ ...HOME, view: 'groups', at: made[0] }, 'push')
      return groupsPage(answer.body, settings.body, place?.at ?? '', weighed)
    },
    async updates() {
      const got = await machine('updates')
      if (got.why !== null || !reloadAllowed(ctx.session())) return got
      // Beside the update controls, not below a long list of programs.
      const [first, ...rest] = got.parts
      return {
        ...got,
        parts: [...(first === undefined ? [] : [first]), reloadPart(stops, armed), ...rest],
      }
    },
    async accounts() {
      const answer = await ctx.ask('POST', '/api/accounts', ACCOUNTS_ASKED)
      return answer.status === 200 ? accountsPage(answer.body) : bad(answer)
    },
    // Set up: this machine, its Servers, its Models and its Apps, as one board (`setup-board.js`).
    async setup() {
      const [away, accounts] = await Promise.all([
        ctx.ask('POST', '/api/away', {}),
        ctx.ask('POST', '/api/accounts', ACCOUNTS_ASKED),
      ])
      if (away.status !== 200) return bad(away)
      return setupBoard(
        away.body,
        accounts.status === 200 ? accounts.body : null,
        ctx.store?.()?.places ?? [],
      )
    },
    async shares() {
      const answer = await ctx.ask('POST', '/api/shares', {})
      if (answer.status === 200) facts = { ...facts, shares: answer.body }
      return answer.status === 200 ? sharesPage(answer.body, ctx.now()) : bad(answer)
    },
    async devices() {
      const [answer, state] = await Promise.all([
        ctx.ask('POST', '/api/away', {}),
        pushState(ctx.shell()),
      ])
      return answer.status === 200 ? ownDevices(answer.body, state) : bad(answer)
    },
  }
  const ownDevices = (body, state) =>
    devicesPage(body, ctx.session()?.device ?? '', toldOf(state, { ON, OFF, PUSH_SAID }), ctx.now())

  /** A press whose door is its own: what it answers is the screen as it is now. */
  async function sendOwn(press, filled) {
    // An address is copied here, never sent: a pairing link stays in this page's memory.
    if (press.post.does === 'copy') {
      const words = press.post.text ?? ''
      try {
        await navigator.clipboard.writeText(words)
        say('Copied.', true)
      } catch (refused) {
        say(`This browser did not let it be copied: ${refused.message}. It is ${words}.`, false)
      }
      return
    }
    // Cancel, of what a change would do: it is put away, nothing sent.
    if (press.post.does === 'unasked') {
      weighed = null
      return read()
    }
    if (press.post.does === 'talk') return ctx.talkWith(press.post.id)
    // Shown by this page's own worker: the machine is asked to send nothing.
    if (press.post.does === 'notify-test') {
      const { shown, why } = await showTest()
      say(
        shown
          ? 'Shown. If nothing appeared, this device keeps notifications from this page in its own settings.'
          : `This browser would not show one here (${why}). Its own settings decide that.`,
        shown,
      )
      return
    }
    if (press.post.does === 'notify') {
      const state = await pushState(ctx.shell())
      if (state === ON) await unsubscribe(ctx.ask)
      else if (state === OFF) await subscribe(ctx.shell(), ctx.ask)
      return read()
    }
    // The page's one restarter (`restart.js`): the stream ending next reads as Tade going.
    if (press.post.does === 'reload') {
      say(armed ? 'Sending…' : 'Checking what would close…', true)
      const got = await ctx.restart()
      stops = got.armed ? got.stops : 0
      armed = got.armed === true
      if (got.going) say(got.said ?? 'Reloading…', true)
      else if (got.said !== null) say(got.said, got.failed !== true && got.cannot !== true)
      else say(reloadWarning(stops), true)
      return read()
    }
    if (press.post.does === 'sign-out') {
      const id = ctx.session()?.device ?? ''
      // With a body, as the machine takes nothing that changes anything but as JSON.
      const answer = await ctx.ask('DELETE', `/api/devices/${encodeURIComponent(id)}`, {})
      if (answer.status === 200 || answer.status === 204) return ctx.signedOut()
      return failed(answer)
    }
    const { path, body } = press.post
    say('Sending…', true)
    const mine = ++asked
    // A kind of work is a list on the wire; one chosen, or none for every kind.
    const sent = { ...body, ...filled }
    if (typeof sent.for === 'string') {
      if (sent.for === '') delete sent.for
      else sent.for = [sent.for]
    }
    if (sent.model === '') delete sent.model
    if (sent.thinking === '') delete sent.thinking
    if (sent.when === '') delete sent.when
    const answer = await ctx.ask('POST', path, sent)
    if (mine !== asked) return
    if (answer.status !== 200 || unheard(answer)) return failed(answer)
    const accounts = CARDS.includes(place.view)
    const words = accounts ? answer.body.said : (answer.body.cannot ?? answer.body.problem)
    const wrong = accounts ? answer.body.trouble === true : words !== null
    // What a change would do is read first, then done only while it is still true.
    const says = String(body.do).startsWith('says') && !wrong
    weighed = says
      ? {
          account: body.account,
          change: body.change,
          row: body.row,
          was: body.was,
          model: filled.model || undefined,
          thinking: filled.thinking || undefined,
          when: filled.when || undefined,
          for: filled.for ? [filled.for] : undefined,
          said: words,
          seen: answer.body.seen,
        }
      : null
    say(says ? '' : (words ?? 'Done.'), !wrong)
    if (!wrong) open = null
    if (place.view === 'groups') return read()
    page =
      place.view === 'links'
        ? projectCardsPage(answer.body, place.at, weighed)
        : accounts
          ? accountsPage(answer.body)
          : place.view === 'shares'
            ? sharesPage(answer.body, ctx.now())
            : ownDevices(answer.body, await pushState(ctx.shell()))
    shown = page.parts
    draw()
  }

  async function readOn() {
    if (page?.next === null || page?.next === undefined) return
    const mine = ++asked
    const answer = await ctx.ask('GET', plainPath(place.view, { ...where(), from: page.next }))
    if (mine !== asked || answer.status !== 200) return
    shown = joined(shown, answer.body.parts)
    page = { ...answer.body, parts: shown }
    draw()
  }

  let typing = null
  find.addEventListener('input', () => {
    clearTimeout(typing)
    typing = setTimeout(() => {
      wanted = find.value.trim()
      void read()
    }, 250)
  })

  const isOf = (press, filled) =>
    JSON.stringify([press.verb, press.about, press.was, press.typed, filled])
  /** A press by everything it sends: own presses differ only in their `post`. */
  const sentOf = (press) => JSON.stringify([isOf(press, {}), press.post ?? null])
  const keyFor = (is) => (lost !== null && lost.is === is ? lost.key : keyOf())

  async function send(press, filled, node) {
    if (press.post !== undefined) return sendOwn(press, filled)
    const is = isOf(press, filled)
    const key = keyFor(is)
    await sendBody(press, is, key, bodyOf(press, filled, key, ctx.revOf()), node)
  }

  async function sendBody(press, is, key, body, node) {
    say('Sending…', true)
    const got = await deliver(ctx, press.verb, body)
    lost = got.lost === true ? { is, key } : null
    say(got.said, got.ok)
    if (got.ok) {
      open = null
      node?.blur()
    }
    // Turned on: back on its own page, which says how it stands now.
    if (got.ok && press.verb === 'enable' && place?.view === 'extensions') {
      const { kind, name } = press.typed
      ctx.go({ ...HOME, view: 'extensions', at: `one/${kind}/${name}` }, 'replace')
      say(got.said, true)
      return
    }
    await read()
  }

  function say(words, ok) {
    came.hidden = words === ''
    textIn(came, words)
    came.classList.toggle('is-bad', !ok)
  }

  /** The presses that ask Tade, by what they ask: drawn again on each paint. */
  const handed = new Map()

  function pressNode(press, holder) {
    if (press.to !== null && press.to !== undefined) {
      const link = el('a', { class: 'btn', text: press.words })
      link.setAttribute('href', pathOf({ ...HOME, view: press.to.page, at: press.to.at }))
      return link
    }
    if (press.off !== '' && press.tade !== '' && press.tade !== undefined && handing()) {
      // Off here, and Tade can do it: the press asks Tade, and what came of it follows.
      const ask = handButtonOf(ctx, `Ask Tade: ${press.words}`)
      const at = `plain:${press.verb}:${press.about}:${press.tade}`
      const words = () => handSaid({ project: press.about || null, want: press.tade })
      const about = press.about || null
      ask.update(at, words, about)
      handed.set(at, () => ask.update(at, words, about))
      return into(
        el('span', { class: 'plain-off' }),
        ask.node,
        el('span', { class: 'quiet', text: `${press.off.replace(/\.$/, '')}, so this asks Tade.` }),
      )
    }
    if (press.off !== '') {
      const off = button(press.words)
      off.disabled = true
      off.title = press.off
      return into(
        el('span', { class: 'plain-off' }),
        off,
        el('span', { class: 'quiet', text: press.off }),
      )
    }
    if (press.asks.length > 0) {
      const made = button(press.words, {
        ...(press.main === true ? { kind: 'main' } : {}),
        does: () => {
          open = open === holder ? null : holder
          holder.tadePress = press
          draw()
        },
      })
      made.setAttribute(
        'aria-expanded',
        open === holder && holder.tadePress === press ? 'true' : 'false',
      )
      return made
    }
    const is = sentOf(press)
    if (sending.has(is)) {
      const busy = button(press.words)
      busy.disabled = true
      return busy
    }
    const does = () => {
      if (sending.has(is)) return
      sending.add(is)
      draw()
      void send(press, {}, null).finally(() => {
        sending.delete(is)
        draw()
      })
    }
    return press.sure === ''
      ? button(press.words, { does, ...(press.main === true ? { kind: 'main' } : {}) })
      : sureButton(press.words, does, { sure: press.sure, what: press.what })
  }

  function formNode(press) {
    const form = el('form', { class: 'plain-form' })
    // A field or an option shown only while another field says one of `is` (`when`):
    // Add an account asks the provider first, then only what that provider has.
    const shows = (when) =>
      when === undefined ||
      when.is.includes(form.querySelector(`[name="${when.ask}"]`)?.value ?? '')
    const follow = () => {
      for (const label of form.querySelectorAll('.plain-field')) {
        const ask = label.tadeAsk
        label.hidden = !shows(ask.when)
        const pick = label.querySelector('select')
        if (pick === null) continue
        for (const option of pick.options) option.hidden = !shows(option.tadeWhen)
        if (pick.selectedOptions[0]?.hidden) {
          const first = [...pick.options].find((one) => !one.hidden)
          if (first) pick.value = first.value
        }
      }
      for (const label of form.querySelectorAll('.plain-field')) label.tadeNote?.()
    }
    const fields = press.asks.map((ask) => {
      const label = el('label', { class: 'plain-field' })
      label.tadeAsk = ask
      const name = el('span', { text: ask.label })
      if (ask.kind === 'pick') {
        const pick = el('select', { attrs: { name: ask.name } })
        for (const option of ask.options) {
          const made = el('option', { text: option.words, attrs: { value: option.value } })
          made.tadeWhen = option.when
          if (option.value === ask.value) made.setAttribute('selected', '')
          pick.append(made)
        }
        const note = el('span', { class: 'quiet' })
        const noteIn = () => {
          textIn(note, ask.options.find((one) => one.value === pick.value)?.note ?? '')
        }
        label.tadeNote = noteIn
        pick.addEventListener('change', () => {
          noteIn()
          follow()
        })
        noteIn()
        return into(label, name, pick, note)
      }
      const input =
        ask.kind === 'text'
          ? el('textarea', { attrs: { name: ask.name, rows: '5' } })
          : el('input', {
              attrs: {
                name: ask.name,
                type: ask.kind === 'secret' ? 'password' : 'text',
                autocomplete: 'off',
                autocapitalize: 'off',
                spellcheck: 'false',
              },
            })
      input.value = ask.value
      return into(label, name, input)
    })
    const problem = el('p', { class: 'is-bad', attrs: { role: 'alert' } })
    problem.hidden = true
    const save = button(press.save ?? (press.verb === 'run' ? press.words : 'Save'), {
      kind: 'main',
    })
    save.setAttribute('type', 'submit')
    const cancel = button('Cancel', {
      does: () => {
        open = null
        draw()
      },
    })
    form.addEventListener('submit', (event) => {
      event.preventDefault()
      const values = Object.fromEntries(new FormData(form).entries())
      // What is hidden is not asked: it is neither missing nor sent.
      const asked = press.asks.filter((ask) => shows(ask.when))
      const { filled, missing } = filledIn(asked, values)
      problem.hidden = missing.length === 0
      textIn(problem, missing.length === 0 ? '' : `Fill in ${missing.join(', ')}.`)
      if (missing.length > 0) return
      save.disabled = true
      void send(press, filled, save).finally(() => {
        save.disabled = false
      })
    })
    into(form, ...fields, problem, into(el('div', { class: 'plain-presses' }), save, cancel))
    follow()
    return form
  }

  function rowNode() {
    const item = el('li', { class: 'plain-row' })
    const over = el('p', { class: 'set-over quiet' })
    item.tadeOver = over
    const head = el('p', { class: 'plain-head' })
    into(head, el('a', { class: 'plain-name' }), el('span', { class: 'plain-said' }))
    const facts = el('dl', { class: 'plain-facts' })
    const long = foldable('plain-long')
    const out = el('a', { class: 'review-out', attrs: { rel: 'noreferrer', target: '_blank' } })
    const presses = el('div', { class: 'plain-presses' })
    item.tadeLong = long
    item.tadeEdit = el('div', { class: 'set-edit-at' })
    item.tadeLists = el('div', { class: 'acct-lists' })
    head.after(item.tadeEdit)
    return into(item, over, head, item.tadeEdit, facts, long.node, out, presses, item.tadeLists)
  }

  /** A row's value changed where it stands: sent as a press is, and the page read again. */
  async function saveEdit(row, edit, value) {
    const is = isOf(edit.press, { value })
    const key = keyFor(is)
    const got = await deliver(ctx, edit.press.verb, bodyOf(edit.press, { value }, key, ctx.revOf()))
    lost = got.lost === true ? { is, key } : null
    if (got.ok) noted.set(row.key, '✓ Saved')
    else noted.delete(row.key)
    if (got.ok) void read()
    return got
  }

  /** A row that is a switch: flipping it is its first press, or opens what that press opens. */
  function switchIn(item, row) {
    const slot = item.tadeEdit
    const [press] = row.presses
    const busy = press !== undefined && sending.has(sentOf(press))
    const is = JSON.stringify([row.switch, press, busy])
    slot.hidden = false
    if (slot.tadeIs === is) return
    slot.tadeIs = is
    const flip = el('button', {
      class: 'set-switch',
      attrs: { type: 'button', role: 'switch', 'aria-label': press.words },
    })
    flip.append(el('i'))
    // Which way it goes shows at once; what came of it is read again.
    flip.setAttribute('aria-checked', String(busy ? !row.switch : row.switch))
    flip.disabled = busy || press.off !== ''
    flip.addEventListener('click', () => {
      if (press.to !== null)
        return ctx.go({ ...HOME, view: press.to.page, at: press.to.at }, 'push')
      if (sending.has(sentOf(press))) return
      const key = sentOf(press)
      sending.add(key)
      draw()
      void send(press, {}, null).finally(() => {
        sending.delete(key)
        draw()
      })
    })
    slot.replaceChildren(
      into(
        el('div', { class: 'set-edit' }),
        ...(press.off === '' ? [] : [el('span', { class: 'quiet', text: press.off })]),
        flip,
      ),
    )
  }

  function editIn(item, row) {
    const slot = item.tadeEdit
    const edit = row.edit ?? null
    const is = JSON.stringify(edit)
    slot.hidden = edit === null
    if (slot.tadeIs === is) return
    slot.tadeIs = is
    slot.replaceChildren(
      ...(edit === null
        ? []
        : [editNode(edit, (value) => saveEdit(row, edit, value), noted.get(row.key) ?? '')]),
    )
  }

  function rowIn(item, row) {
    const [, head, , facts, , out, presses] = item.children
    textIn(item.tadeOver, row.over ?? '')
    item.tadeOver.hidden = (row.over ?? '') === ''
    classOn(item, 'is-changed', row.changed === true)
    const [name, word] = head.children
    // Changed only at the machine: a mark here, and the reason once above the group.
    const locked = heldAt(row) !== ''
    item.classList.toggle('is-locked', locked)
    textIn(name, row.name)
    if (row.mark) name.prepend(markNode(row.mark))
    head.hidden = row.name === '' && row.said === ''
    listsIn(item.tadeLists, row.lists ?? [])
    if (row.changed === true)
      name.prepend(
        el('span', { class: 'set-dot', attrs: { 'aria-hidden': 'true' } }),
        el('span', { class: 'sr-only', text: 'Changed: ' }),
      )
    if (locked)
      name.append(
        ' ',
        icon('lock'),
        el('span', { class: 'sr-only', text: '(changed at the machine)' }),
      )
    if (row.file !== null && row.file !== undefined) name.setAttribute('href', fileOf(row.file))
    else if (row.to === null) name.removeAttribute('href')
    else name.setAttribute('href', pathOf({ ...HOME, view: row.to.page, at: row.to.at }))
    textIn(word, row.said)
    // Its value is the control under it, where it has one.
    word.hidden = row.edit !== undefined
    classOn(item, 'is-edit', row.edit !== undefined)
    const flips = row.switch !== undefined && row.presses.length > 0
    classOn(item, 'is-switch', flips)
    if (flips) switchIn(item, row)
    else editIn(item, row)
    word.className = `plain-said ${row.tone === '' ? '' : `is-${row.tone}`}`.trim()
    facts.replaceChildren(
      ...row.facts
        .filter((one) => !isHeld(row, one))
        .flatMap((one) => [
          el('dt', { text: one.name }),
          el('dd', { class: one.tone === '' ? '' : `is-${one.tone}`, text: one.words }),
        ]),
    )
    facts.hidden = facts.children.length === 0
    item.tadeLong.say(row.long)
    item.tadeLong.node.hidden = row.long === ''
    out.hidden = row.url === ''
    if (row.url !== '') out.setAttribute('href', row.url)
    textIn(out, row.url)
    pressesIn(presses, flips ? row.presses.slice(1) : row.presses, item)
  }

  function pressesIn(box, presses, holder) {
    const is = JSON.stringify([
      presses,
      open === holder ? holder.tadePress : null,
      presses.map((press) => sending.has(sentOf(press))),
    ])
    if (box.tadeIs === is) return
    box.tadeIs = is
    const form =
      open === holder && holder.tadePress !== undefined ? formNode(holder.tadePress) : null
    // What is done less often waits behind ⋯ (`menu`), the one main act beside it.
    const menu = presses.filter((press) => press.menu === true)
    const more =
      menu.length === 0
        ? []
        : [
            into(
              el('details', {
                class: 'plain-menu',
                attrs: menu.some((press) => holder.tadePress === press && open === holder)
                  ? { open: '' }
                  : {},
              }),
              el('summary', { class: 'btn quiet', text: '⋯', attrs: { 'aria-label': 'More' } }),
              into(
                el('div', { class: 'plain-menu-list' }),
                ...menu.map((press) => pressNode(press, holder)),
              ),
            ),
          ]
    box.replaceChildren(
      ...presses.filter((press) => press.menu !== true).map((press) => pressNode(press, holder)),
      ...more,
      ...(form === null ? [] : [form]),
    )
    box.hidden = presses.length === 0
    classOn(holder, 'is-open', form !== null)
    if (form !== null) form.querySelector('input, textarea, select')?.focus()
  }

  function partNode() {
    const node = el('section', { class: 'sec plain-part' })
    const head = el('header')
    into(head, el('h3'), el('span', { class: 'set-marks' }))
    const lead = el('p', { class: 'quiet lead' })
    const held = el('ul', { class: 'plain-held' })
    const rows = el('ul', { class: 'plain-rows' })
    const blocks = el('div', { class: 'plain-blocks' })
    node.tadeList = el('div', { class: 'set-groups' })
    return into(
      node,
      head,
      lead,
      held,
      blocks,
      el('div', { class: 'plain-presses' }),
      rows,
      node.tadeList,
    )
  }

  function partIn(node, part) {
    const [head, lead, held, blocks, presses, rows] = node.children
    node.classList.toggle('is-half', part.half === true)
    node.dataset.key = part.key
    const why = [...new Set(part.rows.map(heldAt).filter((one) => one !== ''))]
    keyed(
      held,
      why.map((words) => ({ words })),
      (one) => one.words,
      () => {
        const item = el('li')
        into(item, icon('lock'), el('span'))
        return item
      },
      (item, one) => textIn(item.lastChild, one.words),
    )
    held.hidden = why.length === 0
    // A card is one link to its own page, by its title.
    if (part.to)
      head.firstChild.replaceChildren(
        el('a', {
          class: 'card-link',
          text: part.title,
          attrs: { href: pathOf({ ...HOME, view: part.to.page, at: part.to.at }) },
        }),
      )
    else textIn(head.firstChild, part.title)
    if (part.mark) head.firstChild.prepend(markNode(part.mark))
    classOn(node, 'is-asking', part.asking === true)
    const marks = part.marks ?? []
    keyed(
      head.lastChild,
      marks.map((words) => ({ words })),
      (one) => one.words,
      () => el('span', { class: 'set-mark' }),
      (mark, one) => textIn(mark, one.words),
    )
    head.hidden = part.title === '' && marks.length === 0
    // The rarely changed, behind their title: opened by pressing it, and kept open.
    classOn(node, 'is-folded', part.folded === true && node.tadeOpen !== true)
    if (part.folded === true && head.tadeFold !== true) {
      head.tadeFold = true
      head.setAttribute('role', 'button')
      head.setAttribute('tabindex', '0')
      const flip = () => {
        node.tadeOpen = node.tadeOpen !== true
        classOn(node, 'is-folded', node.tadeOpen !== true)
        head.setAttribute('aria-expanded', node.tadeOpen ? 'true' : 'false')
      }
      head.addEventListener('click', flip)
      head.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return
        event.preventDefault()
        flip()
      })
    }
    if (part.folded === true) head.setAttribute('aria-expanded', node.tadeOpen ? 'true' : 'false')
    textIn(lead, part.said)
    lead.hidden = part.said === ''
    blocksIn(blocks, part.blocks ?? [])
    pressesIn(presses, part.presses, node)
    const isList = part.list === true
    classOn(node, 'is-list', isList)
    node.tadeList.hidden = !isList
    rows.hidden = isList
    keyed(rows, isList ? [] : part.rows, (one) => one.key, rowNode, rowIn)
    keyed(
      node.tadeList,
      isList ? part.rows : [],
      (one) => one.key,
      listRowNode,
      (link, row) =>
        listRowIn(link, {
          key: row.key,
          icon: listIcon(row.icon),
          title: row.name,
          said: row.said,
          n: '',
          state: row.state ?? '',
          href: pathOf({ ...HOME, view: row.to.page, at: row.to.at }),
          on:
            row.to.at === (place.at === '' && roomy() ? first : place.at.replace(/^on\//, 'one/')),
          warn: row.tone === 'warn',
          bad: row.tone === 'bad',
        }),
    )
  }

  /** Words shown whole, each under its name: never folded and never cut. */
  function blocksIn(box, list) {
    const is = JSON.stringify(list)
    box.hidden = list.length === 0
    if (box.tadeIs === is) return
    box.tadeIs = is
    box.replaceChildren(
      ...list.map((one) =>
        into(
          el('div', { class: 'plain-block' }),
          el('h4', { text: one.name }),
          el('pre', {
            class: one.qr === true ? 'is-code is-qr' : one.code === true ? 'is-code' : '',
            text: one.words,
            attrs: one.qr === true ? { role: 'img', 'aria-label': one.name } : {},
          }),
        ),
      ),
    )
  }

  function navIn(node, list) {
    node.hidden = list.length < 2
    keyed(
      node,
      list,
      (one) => one.at,
      () => el('a', { class: 'tree-tab' }),
      (link, one) => {
        textIn(link, one.words)
        link.setAttribute('href', pathOf({ ...HOME, view: place.view, at: one.at }))
        link.classList.toggle('on', one.on)
        if (one.on) link.setAttribute('aria-current', 'page')
        else link.removeAttribute('aria-current')
      },
    )
  }

  function draw() {
    if (page === null || place === null) return
    parts.classList.toggle('away-devices', place.view === 'devices')
    parts.classList.toggle('account-cards', CARDS.includes(place.view))
    const settings = place.view === 'settings'
    // Extensions is laid out as Settings is: its list, and the one that is open.
    const lists = isListed()
    const onHome = (settings || lists) && place.at === '' && wanted === ''
    const firstBeside = settings && onHome && first !== '' && roomy() && shown.length > 0
    classOn(shell.col, 'is-cards', lists)
    classOn(shell.node, 'has-cards', lists)
    classOn(shell.col, 'is-settings', settings || lists)
    classOn(shell.col, 'is-home', onHome)
    classOn(shell.col, 'is-found', settings && wanted !== '')
    // Its head names the group or the filter that is open, where the head is what is seen.
    const inside = settings && !onHome && wanted === ''
    const openIn = inside ? [...page.tabs, ...(page.chips ?? [])].find((one) => one.on) : undefined
    const onLooks = settings && place.at === APPEARANCE && wanted === ''
    looks.hidden = !onLooks
    const openName = onLooks ? 'Appearance' : ((onHome ? undefined : page.name) ?? openIn?.words)
    textIn(shell.title, openName ?? PLAIN_WORDS[place.view].name)
    home.update({
      tabs: page.tabs,
      chips: page.chips,
      screens: page.screens ?? [],
      facts: { ...facts, places: ctx.store?.()?.places ?? [] },
      typed: wanted,
      on: settings,
      home: onHome,
      isServer: ctx.session()?.server === true,
      at: place.at,
    })
    board.update(page, place)
    listing.hidden = !lists
    keyed(listing, lists ? listed : [], (one) => one.key, partNode, partIn)
    navIn(tabs, settings || page.usage !== undefined ? [] : page.tabs)
    navIn(by, page.usage === undefined ? page.by : [])
    picker.update(page.up?.picker ?? null)
    // Groups, Projects and Accounts lead back to Settings (`PLACES`).
    const inSettings = CARDS.includes(place.view) && (page.up?.picker ?? null) === null
    // The list is beside it, so only what is inside one of them says the way back.
    const inOne = lists && (page.up?.at ?? '') !== ''
    up.hidden = !inSettings && !inOne && (!settings || (page.up ?? null) === null)
    const group = settings && up.hidden ? page.tabs.find((one) => one.on) : undefined
    const called = onLooks ? 'Appearance' : (page.name ?? group?.words ?? '')
    named.hidden = called === '' || (onHome && !lists && !firstBeside)
    textIn(named, called)
    // On a phone the head's ‹ is the way to Settings already (`pane.css`'s `is-top`).
    classOn(up, 'is-head', inSettings)
    if (inSettings) {
      textIn(up, '‹ Settings')
      up.setAttribute('href', pathOf({ ...HOME, view: 'settings' }))
    } else if (!up.hidden) {
      textIn(up, `‹ ${page.up.words}`)
      up.setAttribute('href', pathOf({ ...HOME, view: place.view, at: page.up.at }))
    }
    const searched = settings && wanted !== ''
    asking.hidden = !searched || !handing()
    if (searched) {
      textIn(
        asking.firstChild,
        `Not what you meant? Tade reads every setting, and changes one only on your words.`,
      )
      const at = `plain:settings:${wanted}`
      ask.update(at, () => `About my settings: ${wanted}`)
      handed.set(at, () => ask.update(at, () => `About my settings: ${wanted}`))
    }
    said.hidden = page.said === '' || onLooks
    why.hidden = page.why === null || onLooks
    textIn(whySaid, page.why === null ? '' : plainWhy(page.why, place.view))
    // A door this machine has not got stays shut however often it is asked.
    again.hidden = page.why === 'off'
    // Moments in the machine's words are said for this device, and again as minutes pass.
    const now = ctx.now()
    drawnAt = Math.floor(now / 60_000)
    textIn(said, momentsIn(page.said, now))
    // Read and not answered: Tade's mark in the middle of the screen (`desk.css`'s `.ld`).
    classOn(said, 'ld', page.said === LOADING)
    keyed(
      parts,
      shown.map((one) => partInLocalTime(one, now)),
      (one) => one.key,
      partNode,
      partIn,
    )
    more.hidden = page.next === null
    // Settings' home is its groups until its first group is read beside them.
    parts.hidden = onHome && settings && !firstBeside
    if (onHome) {
      more.hidden = true
      // Its groups are the page's own, and only Tade's mark says the rest is being read.
      said.hidden = page.said !== LOADING
    }
    typeAtOnce()
  }

  return {
    node: shell.node,
    title: shell.title,
    close() {
      asked++
      place = null
    },
    update({ place: next }) {
      const moved =
        place === null ||
        place.view !== next.view ||
        place.at !== next.at ||
        (place.machine ?? 'here') !== (next.machine ?? 'here')
      // What was asked of Tade from here says what came of it, as it comes.
      for (const one of handed.values()) if (!moved) one()
      if (moved) handed.clear()
      const was = place?.view ?? null
      const same = (place?.machine ?? 'here') === (next.machine ?? 'here')
      place = next
      const room = roomy()
      const resized = room !== roomed
      roomed = room
      findBox.hidden = !FINDS.includes(next.view)
      if (next.view !== 'folders') repos.hidden = true
      else if (was !== 'folders') void offerRepos()
      find.setAttribute(
        'placeholder',
        next.view === 'settings' ? 'Find a setting, or say what you want' : 'Find here',
      )
      if (!moved) {
        // Opened out, a Duo has room for the first page beside the list.
        const listHome =
          (isListed() || place.view === 'settings') && place.at === '' && wanted === ''
        if (listHome && page.parts.length === 0 && roomy() && !filling) {
          filling = true
          void read().finally(() => {
            filling = false
          })
        } else if (resized || Math.floor(ctx.now() / 60_000) !== drawnAt) draw()
        return
      }
      open = null
      weighed = null
      grouped = null
      noted.clear()
      typed = false
      wanted = ''
      find.value = ''
      say('', true)
      // Settings' groups stay beside it while the next of its pages is read.
      const kept = same && page !== null && next.view === 'settings' && was === 'settings'
      // Settings opened from elsewhere: what its home says of the doors is asked again, once.
      if (next.view === 'settings' && was !== 'settings') void readFacts()
      // And Usage's board, while another range of it is read: the switch stays under the thumb.
      const usage =
        same && page !== null && next.view === 'usage' && was === 'usage' ? page.usage : undefined
      page = {
        ...EMPTY,
        said: LOADING,
        ...(kept ? { tabs: page.tabs, chips: page.chips, screens: page.screens } : {}),
        ...(usage === undefined ? {} : { tabs: page.tabs, by: page.by, usage, said: '' }),
      }
      shown = []
      first = ''
      shell.scroll.scrollTop = 0
      main.scrollTop = 0
      draw()
      void read()
    },
  }
}

/** How wide the screen is before its list stands beside what is open (`settings.css`'s `plain`). */
const TWO_COLUMNS = 820

/** What a screen says while it is read, under Tade's mark. */
const LOADING = 'Loading…'
const EMPTY = { tabs: [], by: [], said: '', parts: [], next: null, why: null }

/**
 * Settings' own sheet, linked the first time a plain screen opens: a first
 * visit never pays for it (`test/installable.test.ts`), and a screen drawn
 * before it arrives is only plainer for a moment.
 */
function stylesOnce() {
  if (document.querySelector?.('.settings-sheet')) return
  const link = el('link', {
    class: 'settings-sheet',
    attrs: { rel: 'stylesheet', href: '/assets/next/settings.css' },
  })
  document.head?.append(link)
}

/**
 * Whether a fact is the machine saying a row is changed only there: the row
 * has no press, and its `Change` fact is why. None does today: every setting
 * has its press (two doors), so this only reads a machine that still sends one.
 */
const isHeld = (row, fact) => fact.name === 'Change' && row.presses.length === 0
/** Why a row is changed only at the machine, or the empty string. */
const heldAt = (row) => row.facts.find((one) => isHeld(row, one))?.words ?? ''

/** The rows of two pages of the same parts, in order. */
function joined(one, two) {
  const out = one.map((part) => ({ ...part }))
  for (const part of two) {
    const held = out.find((each) => each.key === part.key)
    if (held === undefined) out.push(part)
    else held.rows = [...held.rows, ...part.rows]
  }
  return out
}
