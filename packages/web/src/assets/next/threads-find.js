// The Threads place's read-later half (`threads-screen.js`), read the first
// time it is wanted so the first visit and the place's own opening carry none
// of it: search over what was said — titles and lines, in the open channel or
// all, archived threads too, what was found marked — the sort menu kept per
// channel on this device, the model chip's menu, and a channel's Archived
// section, folded at its foot (design addendum, §5.3).

import { el, into, keyed, textIn } from '../dom.js'
import { actionList } from './agent-action-list.js'
import { askInTime, readSaid } from './in-time.js'
import { sheetRead } from './pane-later.js'
import { ageSaid, factsOf, knowsOf, SORTS, spanned, threadsPath, whoOf } from './threads.js'

/** The bell's three answers (`ThreadSaid.notify`). */
const BELL = { all: 'All replies', asks: 'Only when it asks', none: 'Off' }

/** How long typing rests before it is a search: every letter would be one. */
const REST_MS = 250

/** `parts`: the screen's own nodes and what it keeps (`threadsScreen`). */
export function threadsFind(ctx, parts) {
  const menu = actionList('Threads')
  const sheet = () =>
    sheetRead('agent-pane-sheet', 'agent.css').then(
      () => true,
      (err) => {
        ctx.announce(`The menu could not open (${err?.message ?? err}).`)
        return false
      },
    )
  /** Whether a search looks in every channel, or the open one. */
  let everywhere = true
  let due = 0
  let asked = 0

  const scope = el('button', { class: 'btn bare th-scope', attrs: { type: 'button' } })
  scope.addEventListener('click', () => {
    everywhere = !everywhere
    void search(parts.find.value)
  })

  /** What was found, each a row: its title, its channel and when, then the words with what was found marked. */
  function drawHits(answer, q) {
    const shown = answer?.hits ?? []
    parts.hits.hidden = q === ''
    keyed(
      parts.hits,
      [{ key: 'scope' }, ...shown.map((hit) => ({ ...hit, key: `${hit.thread}:${hit.n ?? 't'}` }))],
      (one) => one.key,
      (one) => {
        if (one.key === 'scope')
          return into(el('li', { class: 'th-hits-hd' }), scope, el('span', { class: 'quiet' }))
        const link = into(
          el('a', { class: 'th-row' }),
          into(el('span', { class: 'th-r1' }), el('b'), el('span', { class: 'th-age' })),
          el('span', { class: 'th-r2' }),
        )
        link.addEventListener('click', (event) => {
          event.preventDefault()
          parts.go(one.thread, one.channel)
        })
        return into(el('li'), link)
      },
      (item, one) => {
        if (one.key === 'scope') {
          const channel = parts.places()?.channels?.find((each) => each.key === parts.open())
          textIn(scope, everywhere || !channel ? 'In every channel ▾' : `In # ${channel.name} ▾`)
          const n = shown.length + (answer?.left ?? 0)
          const said = answer === null ? 'Looking…' : answer.why ? answer.why : `${n} found`
          textIn(item.lastChild, said)
          return
        }
        const link = item.firstChild
        const [title, age] = link.firstChild.children
        textIn(title, `${one.archived ? '▣ ' : ''}${one.title}`)
        textIn(age, ageSaid(one.at, Date.now()))
        link.setAttribute('href', `/?v=threads&w=${one.channel ?? ''}&at=${one.thread}`)
        const [before, found, after] = spanned(one.snippet, one.span)
        const words = link.lastChild
        const said = `${one.who ? `${one.who}: ` : ''}${before}\u0000${found}\u0000${after}`
        if (words.dataset.said === said) return
        words.dataset.said = said
        words.replaceChildren(
          ...(one.who ? [el('span', { class: 'th-who', text: `${one.who}:` }), ' '] : []),
          before,
          el('mark', { text: found }),
          after,
        )
      },
    )
  }

  /** Search what was said: titles and lines, archived threads too. */
  function search(typed) {
    clearTimeout(due)
    const q = typed.trim()
    if (q === '') {
      asked++
      drawHits(null, '')
      return
    }
    drawHits(null, q)
    due = setTimeout(async () => {
      const mine = ++asked
      const channel = everywhere ? null : parts.open() || null
      const answer = await askInTime(ctx.ask, threadsPath('thread search', { q, channel }))
      if (mine !== asked) return
      drawHits(
        answer.status === 200
          ? answer.body
          : { hits: [], left: 0, why: readSaid(answer, ctx.sentence) },
        q,
      )
    }, REST_MS)
  }

  /** A channel's ⋯: how it is read, who answers in it, what a new agent runs on, its bell. */
  async function channelMenu(from, channel, { answers, mute, model }) {
    if (!channel || !(await sheet()) || !menu.open(from, `# ${channel.name}`)) return
    const now = parts.kept.sort[channel.key] ?? 'sent'
    const places = parts.places()
    const runs = channel.model?.label ?? places?.model?.label
    menu.draw(
      [
        SORTS.map((one) => ({
          label: one.said,
          glyph: one.key === 'sent' ? 'talk' : 'filter',
          value: one.key === now ? '✓' : '',
          on: one.key === now,
          pick() {
            if (one.key === 'sent') delete parts.kept.sort[channel.key]
            else parts.kept.sort[channel.key] = one.key
            parts.keep()
            parts.paint()
          },
        })),
        answers,
        runs
          ? [{ label: 'New agents here run on', glyph: 'thought', value: runs, pick: model }]
          : [],
        [{ label: channel.muted ? 'Unmute' : 'Mute', glyph: 'inbox', pick: mute }],
      ].filter((group) => group.length > 0),
      now === 'sent' ? '' : 'Its archived threads and automations are at the foot of the list.',
    )
  }

  /** Who answers, chosen from `rows` at the press that says it. */
  async function answersMenu(from, title, rows) {
    if (!(await sheet()) || !menu.open(from, title)) return
    menu.draw([rows])
  }

  /** What a thread runs on: as its channel, a size, a model, then thinking and the account (§5.3). */
  async function modelMenu(chip, { thread, chosen = null, channel: of = '', pick }) {
    if (!(await sheet())) return
    if (!menu.open(chip, 'What it runs on')) return
    const places = parts.places()
    const channel = places?.channels?.find((each) => each.key === (thread?.home ?? of))
    const mine = chosen ?? thread?.model
    const told = mine?.from === 'thread'
    const choice = (over) => ({
      model: mine?.asked ?? '',
      account: mine?.account ?? '',
      thinking: mine?.thinking ?? '',
      ...over,
    })
    const choices = places?.models ?? []
    // Its own model's levels; where it names none, those of what it runs on now, else every thread's size.
    const levelsOf = (value) => choices.find((one) => one.value === value)?.thinking ?? []
    const levels =
      [mine?.asked, mine?.model, 'medium']
        .map((value) => (value ? levelsOf(value) : []))
        .find((one) => one.length > 0) ?? []
    menu.draw(
      [
        [
          {
            label: channel ? `As # ${channel.name}` : 'As its channel',
            glyph: 'hash',
            value: channel?.model?.label ?? places?.model?.label ?? '',
            on: !told,
            pick: () => pick({ model: '', account: '', thinking: '' }),
          },
        ],
        choices.map((one) => ({
          label: one.label,
          glyph: 'thought',
          on: told && mine?.asked === one.value,
          pick: () => pick(choice({ model: one.value, label: one.label })),
        })),
        levels.map((level) => ({
          label: `Thinking: ${level}`,
          glyph: 'thought',
          on: mine?.thinking === level,
          pick: () => pick(choice({ thinking: level })),
        })),
        // Where there are several orchestrators, those that may carry its owner's threads.
        (parts.ownerOf(thread?.owner ?? channel?.owner)?.accounts ?? places?.accounts ?? []).map(
          (account) => ({
            label: `Account: ${account}`,
            glyph: 'person',
            on: mine?.account === account,
            pick: () => pick(choice({ account })),
          }),
        ),
      ].filter((group) => group.length > 0),
      mine?.pending ? 'Switches after this turn' : '',
    )
  }

  /** Whose a channel is, changed: each orchestrator there is, by its mark. */
  async function ownerMenu(anchor, now, owners, pick) {
    if (!(await sheet()) || !menu.open(anchor, 'Belongs to')) return
    menu.draw([
      owners.map((one) => ({
        label: one.name,
        face: el('span', { class: `th-own tone-${one.tone}`, text: one.letter }),
        value: one.id === now ? '✓' : '',
        on: one.id === now,
        pick: () => pick(one.id),
      })),
    ])
  }

  /** Who answers and which agents were called, as rows in a thread's menu (`whoOf`). */
  function whoGroups(view, owners, open) {
    const who = whoOf(view, owners)
    if (who === null) return { groups: [], note: '' }
    return {
      groups: [
        [{ label: `Answers here: ${who.answers}`, glyph: 'talk', off: ' ' }],
        who.agents.map((one) => ({
          label: one.name,
          glyph: 'person',
          value: `${one.kind} · ${one.said}`,
          pick: () => open(one.task),
        })),
      ].filter((group) => group.length > 0),
      note: who.none,
    }
  }

  /**
   * A thread's ⋯, as an agent's head has one: pin, who answers, the bell (§7.3), another channel,
   * its task's agent, then Start fresh and what its agent knows (§9.2) — in away's line icons.
   */
  async function threadMenu(from, view, does) {
    const { act, agentAct, pin, link, agent, owners, open, runs, model, about = '' } = does
    const thread = view?.thread
    const notify = async (notify) =>
      ctx.announce((await act(thread, 'notify', '', { notify })).said)
    const fresh = () => agentAct(thread, 'fresh')
    if (!thread || !(await sheet()) || !menu.open(from, thread.title || 'This thread')) return
    const now = thread.muted ? 'none' : (thread.notify ?? 'all')
    const knows = view.knows
    const who = whoGroups(view, owners, open)
    menu.draw(
      [
        [
          { label: thread.pinned ? 'Unpin' : 'Pin', glyph: 'check', on: thread.pinned, pick: pin },
          ...(agent ? [{ label: 'Open agent', glyph: 'forward', href: agent }] : []),
          ...(runs
            ? [{ label: 'What it runs on', glyph: 'thought', value: runs.said, pick: model }]
            : []),
        ],
        ...who.groups,
        Object.entries(BELL).map(([value, label]) => ({
          label: `Notify: ${label}`,
          glyph: 'inbox',
          on: now === value,
          pick: () => notify(value),
        })),
        link.map((one) => ({
          label: `Also in #${one.name}`,
          glyph: 'hash',
          pick: async () => ctx.announce((await act(thread, 'link', one.key)).said),
        })),
        knows && thread.agent
          ? [{ label: 'Start fresh', glyph: 'forward', off: knows.fresh ?? '', pick: fresh }]
          : [],
        knowsOf(knows).map((one) => ({
          label: one.head ?? one.row,
          glyph: one.head ? 'thought' : 'file',
          off: ' ',
        })),
      ].filter((group) => group.length > 0),
      [who.note, about].filter(Boolean).join(' · '),
    )
  }

  /** A channel's Archived: folded at its foot, each a row; a new message brings one back. */
  function archived(answer, href, now) {
    const node = parts.archived
    if (node.firstChild === null) {
      const fold = el('button', {
        class: 'btn bare th-archived-hd',
        attrs: { type: 'button', 'aria-expanded': 'false' },
      })
      fold.addEventListener('click', () => {
        const open = fold.getAttribute('aria-expanded') !== 'true'
        fold.setAttribute('aria-expanded', String(open))
        node.lastChild.hidden = !open
      })
      const list = el('ol', { class: 'th-rows' })
      list.hidden = true
      into(node, fold, list)
    }
    const [fold, list] = node.children
    const threads = answer?.archived ?? []
    const n = threads.length + (answer?.archivedLeft ?? 0)
    textIn(fold, `Archived · ${n}`)
    keyed(
      list,
      threads,
      (one) => one.key,
      () =>
        into(
          el('li'),
          into(
            el('a', { class: 'th-row' }),
            into(el('span', { class: 'th-r1' }), el('b'), el('span', { class: 'th-age' })),
            el('span', { class: 'th-r2' }),
          ),
        ),
      (item, one) => {
        const facts = factsOf(one, now)
        const link = item.firstChild
        textIn(link.firstChild.firstChild, facts.title)
        textIn(link.firstChild.lastChild, facts.age)
        textIn(
          link.lastChild,
          one.autoArchived ? 'Went quiet: a new message brings it back' : 'Archived',
        )
        link.setAttribute('href', href(one.key))
      },
    )
  }

  return { search, channelMenu, answersMenu, modelMenu, threadMenu, ownerMenu, archived }
}
