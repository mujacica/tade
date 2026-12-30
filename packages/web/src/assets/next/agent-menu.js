// The machine's own actions, asked for at the press. The row shortcuts and
// dropdown share `run` and the Remove panel, and echo the revision shown.

import { el, into, textIn } from '../dom.js'
import { press, standing, sureOf } from './acts.js'
import { actionList } from './agent-action-list.js'
import { handedFrom, handing, handSaid, handTo, wantSaid } from './hand.js'
import { askInTime, readSaid } from './in-time.js'
import { copyLink } from './link-copy.js'
import { button, confirmAct } from './make.js'
import { dialogOf } from './over.js'
import { HOME, pathOf, treePlace } from './place.js'
import { SEND_NOW } from './said-keys.js'
import { undoable } from './undo.js'

// The groups, ordered inside each as the machine gave them. An unknown item
// stays in Settings (or last if it is destructive), never disappears.
const STYLE = {
  open: [1, 'forward'],
  start: [0, 'play'],
  stop: [0, 'stop'],
  done: [0, 'check'],
  park: [0, 'pause'],
  queue: [0, 'queue'],
  changes: [1, 'diff'],
  share: [1, 'send'],
  files: [1, 'file'],
  'copy-branch': [1, 'copy'],
  'copy-link': [1, 'copy'],
  preview: [1, 'forward'],
  rename: [2, 'edit'],
  model: [2, 'settings'],
  thinking: [2, 'thought'],
  account: [2, 'person'],
  remove: [3, 'close'],
}

/** Where a task's dev server on `port` opens: `/p/<project>/<task>/<port>/`. */
export const previewOf = (task, port) =>
  `/p/${task.split('/').map(encodeURIComponent).join('/')}/${port}/`

/** Open the box's skills list from its More menu, without sending the words. */
export function openSkills(input, put, slash) {
  if (!/^\s*\//.test(input.value)) put(`/${input.value}`)
  slash.close()
  input.focus()
  const at = input.value.indexOf('/') + 1
  input.setSelectionRange?.(at, at)
  slash.typed()
}

/** The composer-only actions, kept out of its writing row and in this existing menu. */
export function composerActs(dock) {
  const mark = (word) => el('span', { class: 'ic', text: word, attrs: { 'aria-hidden': 'true' } })
  return [
    {
      word: 'Skills and commands',
      face: mark('❯'),
      title: 'List what this agent can invoke with /',
      does: () => dock.skills(),
    },
    ...(dock.sendNowShown()
      ? [{ word: 'Send now', face: mark('→'), title: SEND_NOW, does: () => dock.sendNow() }]
      : []),
  ]
}

/**
 * Who the box is to, in its placeholder: by name where the name fits a
 * phone's box whole, and `this agent` where it would be cut mid-word — its
 * name is over the box already.
 */
export const toWhom = (row, then) => {
  const name = row?.name ?? ''
  const whom = name !== '' && name.length + then.length <= PLACEHOLDER_ROOM ? name : 'this agent'
  return `${whom}${then}`
}
/** What fits after `Message ` in a phone's box at its width. */
const PLACEHOLDER_ROOM = 22

/** `on`: `report(said, verb, row, ok)` once the machine answers. */
export function agentMenuOf(ctx, on) {
  const dropdown = actionList()
  const node = dialogOf('wmenu', 'Agent action')
  const head = el('div', { class: 'over-head' })
  const title = el('h2')
  const close = button('Close', { does: () => node.close() })
  into(head, title, close)
  const body = el('div', { class: 'over-body' })
  const came = el('p', { class: 'came wmenu-came', attrs: { role: 'status' } })
  into(node, head, body, came)
  let reading = null
  let detail = null
  const sending = new Set()

  const say = (words, bad = false) => {
    textIn(came, words)
    came.hidden = words === ''
    came.classList.toggle('is-bad', bad)
  }

  async function send(row, verb, typed, where = []) {
    const key = `${row.key}:${verb}`
    if (sending.has(key)) return
    sending.add(key)
    try {
      const own = detail
      if (where.length > 0) say('Sending…')
      for (const one of where) one.disabled = true
      const got = await press(ctx, row, verb, typed)
      if (got.handed !== undefined) handedFrom(row.key, got.handed)
      if (where.length > 0 && detail === own && node.open) {
        say(got.said, !got.ok)
        if (got.ok) node.close()
        else return
      }
      if (got.said) on.report(got.said, verb, row, got.ok)
    } finally {
      sending.delete(key)
      for (const one of where) one.disabled = false
    }
  }

  function run(row, verb, word, typed = {}, sure = verb === 'remove') {
    const go = () => void send(row, verb, typed)
    if (sure) confirmAct(word, go, { sure: sureOf(verb, word, row.task) })
    else go()
  }

  function read(row) {
    const path = row.id.split('/').map(encodeURIComponent).join('/')
    return askInTime(ctx.ask, `/api/agent/${path}/menu`)
  }

  /** Not one of those already: each queue change is a different press. */
  const repeats = ({ act }, one) =>
    (act.does === 'changes' && one.word === 'Changes') ||
    (one.verb !== undefined &&
      one.verb === act.verb &&
      (act.verb !== 'queue' || one.typed?.change === act.with?.change))

  async function list(opened) {
    const { row, own, href, at, from } = opened
    const got = await read(row)
    if (reading !== opened || dropdown.anchor !== from) return
    const groups = [[], [], [], []]
    const ok = got.status === 200 && got.body !== null
    // The header is already on its page; the sidebar row isn't.
    const items = ok
      ? got.body.items.filter(
          ({ act }) => href !== null || act.kind !== 'page' || act.does !== 'open',
        )
      : []
    const wanted = items.find(
      (one) => one.id === at && one.act.kind === 'choose' && one.off === null,
    )
    if (wanted) {
      dropdown.close()
      choosing(row, wanted)
      return
    }
    for (const item of items) {
      const { act } = item
      const [group, glyph] = STYLE[act.verb ?? act.does] ?? [2, 'settings']
      groups[item.danger ? 3 : group].push(itemOf(row, item, href, glyph))
    }
    for (const one of own) {
      if (items.some((item) => repeats(item, one))) continue
      const [group, glyph] = STYLE[one.verb] ?? [1, one.href ? 'forward' : 'search']
      groups[group].push({
        label: one.word,
        glyph,
        face: one.face,
        title: one.title,
        href: one.href,
        pick:
          one.does ??
          (one.href ? undefined : () => run(row, one.verb, one.word, one.typed, one.sure)),
      })
    }
    const why = ok
      ? items.length === 0
        ? (got.body.why ?? 'There is nothing more to do here.')
        : ''
      : readSaid(got, ctx.sentence)
    if (!ok)
      groups[1].push({ label: 'Try again', glyph: 'forward', pick: () => open(row, from, opened) })
    dropdown.draw(
      groups.filter((group) => group.length > 0),
      why,
    )
  }

  function itemOf(row, item, href, glyph) {
    const { act, label, danger } = item
    const shortModel = (row.task?.vitals?.model || row.task?.model)?.split('/').at(-1)
    const value =
      (act.verb === 'model' ? shortModel : null) ||
      (act.kind === 'choose' ? act.choices.find((one) => one.current)?.label : null) ||
      item.note
    const line = { label, glyph, danger, value, off: item.off }
    switch (act.kind) {
      case 'verb':
        return {
          ...line,
          pick: () =>
            act.verb === 'remove' ? removing(row, item) : run(row, act.verb, label, act.with),
        }
      case 'type':
        return { ...line, pick: () => typing(row, item) }
      case 'choose':
        return { ...line, pick: () => choosing(row, item) }
      case 'page':
        // Its dev server, in a tab of its own (`previews.ts`): the Desk stays where it was.
        if (act.does === 'preview') return { ...line, href: previewOf(row.id, act.port), out: true }
        if (act.does === 'share') return { ...line, pick: () => void sharing(row, label) }
        if (act.does === 'copy-link')
          return { ...line, pick: () => void copyLink(ctx, { kind: 'task', task: row.id }) }
        return act.does === 'copy-branch'
          ? { ...line, pick: () => void copied(row.task?.branch ?? '') }
          : {
              ...line,
              href:
                act.does === 'open'
                  ? href
                  : pathOf(
                      treePlace(
                        HOME,
                        { project: row.project, of: row.id },
                        act.does === 'files' ? 'files' : 'changes',
                      ),
                    ),
            }
      default:
        if (act.asks !== true || !handing())
          return { ...line, off: item.off ?? 'only at the machine' }
        return {
          ...line,
          label: `Ask Tade: ${label}`,
          glyph: 'talk',
          off: null,
          pick() {
            const want = wantSaid('item', { label }, { task: row.id })
            const got = handTo(handSaid({ project: row.project, want }), row.project)
            handedFrom(row.key, got.key)
            on.report(got.said, 'item', row, got.ok)
          },
        }
    }
  }

  function openedFor(row, words) {
    detail = { row }
    textIn(title, words)
    node.setAttribute('aria-label', words)
    say('')
    if (!node.isConnected) document.body.append(node)
    if (!node.open) node.showModal()
  }

  /**
   * Remove, by the window's own rule (`removeAsks`, carried as `anyway`): a
   * finished agent with nothing to lose goes in one press, with a moment to
   * undo it, as `×` closes one there; one that would lose something asks, with
   * what it would lose and what it probably meant instead.
   */
  function removing(row, item) {
    const how = item.remove
    if (how === undefined && !row.queued) {
      // Older machines do not send the terminal's Remove panel yet.
      run(row, 'remove', item.label)
      return
    }
    const waiters = (ctx.rows?.() ?? [])
      .filter((one) => one.queued?.waitsOn?.some((wait) => wait.task === row.id))
      .map((one) => one.name)
    const holds = waiters.length ? ` Holds ${waiters.join(', ')}.` : ''
    const go = async () => {
      const got = await press(ctx, row, 'remove')
      on.report(got.said, 'remove', row, got.ok)
      return got
    }
    if (how?.anyway !== true) {
      void undoable(ctx, row.key, `Removed ${row.name}.${holds}`, go)
      return
    }
    const also = []
    const may = (verb) => standing(row, verb, ctx.session()).kind === 'yes'
    if (how.resume && may('start'))
      also.push({ words: 'Resume', does: () => void send(row, 'start', {}) })
    if (how.finish && may('done'))
      also.push({ words: 'Mark finished', does: () => void send(row, 'done', {}) })
    confirmAct(`Remove ${row.name}`, () => void go(), {
      yes: 'Remove anyway',
      what: `${how.lines.join(' ')}${holds}`,
      also,
    })
  }

  /** Share: one press makes a link to its changes and copies it, drawn here (`shares.js`). */
  async function sharing(row, label) {
    const made = el('div', { class: 'share-made' })
    body.replaceChildren(made)
    openedFor(row, label)
    const { share } = await import('./shares.js')
    await share(ctx, { task: row.id, document: null, changes: true }, made)
  }

  /** A page that is not over https has no clipboard at all. */
  async function copied(branch) {
    try {
      await navigator.clipboard.writeText(branch)
      ctx.announce('Copied.')
    } catch (refused) {
      ctx.announce(`This browser did not let it be copied: ${refused.message}. It is ${branch}.`)
    }
  }

  function typing(row, item) {
    const { act } = item
    const form = el('form', { class: act.lines ? 'wmenu-type is-lines' : 'wmenu-type' })
    const input = act.lines
      ? el('textarea', { class: 'find-in', attrs: { rows: '5', 'aria-label': item.label } })
      : el('input', {
          class: 'find-in',
          attrs: { type: 'text', 'aria-label': item.label, autocomplete: 'off' },
        })
    input.value = act.value
    const save = button('Save', { kind: 'main' })
    save.setAttribute('type', 'submit')
    form.addEventListener('submit', (event) => {
      event.preventDefault()
      const text = act.lines ? input.value : input.value.trim()
      if (text.trim() === '' && act.empty !== true) return
      const typed = act.lines ? { words: text } : { title: text }
      void send(row, act.verb, { ...(act.with ?? {}), ...typed }, [save])
    })
    body.replaceChildren(into(form, input, save))
    openedFor(row, item.label)
    input.focus()
    input.select()
  }

  function choosing(row, item) {
    const { choices, why } = item.act
    if (choices.length === 0) {
      body.replaceChildren(
        el('p', { class: 'quiet wmenu-line', text: `${why ?? 'Its harness offers none'}.` }),
      )
    } else {
      // What pays for each provider's models is said once, above its choices.
      let group = null
      body.replaceChildren(
        ...(why ? [el('p', { class: 'quiet wmenu-line', text: `${why}.` })] : []),
        ...choices.flatMap((one) => {
          const heading =
            one.group !== undefined && one.group !== group
              ? [el('h3', { class: 'wmenu-group', text: one.group })]
              : []
          if (one.group !== undefined) group = one.group
          const line = el('div', { class: 'wmenu-item' })
          const made = button(one.label, {
            kind: one.current ? 'wide is-on' : 'wide',
            icon: one.current ? 'check' : undefined,
            does: () => void send(row, item.act.verb, { choice: one.id, label: one.label }, [made]),
          })
          if (one.current) made.setAttribute('aria-current', 'true')
          made.disabled = one.off !== null
          const said = [one.current ? 'The one it is on' : null, one.off, one.note]
            .filter(Boolean)
            .join('. ')
          into(line, made)
          if (said !== '') into(line, el('p', { class: 'quiet', text: said }))
          return [...heading, line]
        }),
      )
    }
    openedFor(row, item.label)
  }

  function open(row, from, { own = [], at = null, href = null, edge } = {}) {
    if (row && dropdown.open(from, row.name, edge)) {
      reading = { row, own, at, href, from, edge }
      void list(reading)
    }
  }

  return {
    open,
    async quick(row, action, from) {
      dropdown.close(false)
      if (standing(row, action.verb, ctx.session()).kind !== 'yes') return
      if (action.verb !== 'remove') {
        run(row, action.verb, action.word, action.with)
        return
      }
      const got = await read(row)
      if (!from.isConnected) return
      if (got.status !== 200 || got.body === null) {
        ctx.announce(readSaid(got, ctx.sentence))
        return
      }
      const item = got.body.items.find(
        (one) => one.act.kind === 'verb' && one.act.verb === 'remove',
      )
      if (item?.off === null && !dropdown.anchor && !node.open) removing(row, item)
      else if (!item || item.off)
        ctx.announce(item?.off ?? got.body.why ?? 'It cannot be removed here.')
    },
    update(next) {
      if (
        dropdown.anchor &&
        (!dropdown.anchor.isConnected || (reading.href === null && next?.key !== reading.row.key))
      )
        dropdown.close(false)
    },
  }
}
