// The model chip in an orchestrator's box (`composer.js`): what it runs on and
// how hard it thinks, changed where you type to it. Read the first time it is
// pressed, never with the page.
//
// **Its two Settings rows, and nothing of its own.** The choices are those rows'
// own controls as the machine made them — the models of the account that
// orchestrator runs on (`web-plain-settings.ts`), and the levels it can think
// at — and a pick is the `set` verb those rows send, so the gate, the
// revision and what is written down are Settings' own. Tade's rows are
// `orchestrator.*`; a company's are `groups.<id>.orchestrator.*`.

import { keyOf } from '../controls.js'
import { textIn } from '../dom.js'
import { deliver } from './acts.js'
import { actionList } from './agent-action-list.js'
import { askInTime, readSaid } from './in-time.js'
import { button } from './make.js'
import { sheetRead } from './pane-later.js'
import { HOME, pathOf } from './place.js'
import { bodyOf, plainPath } from './plain.js'

/** Where one of an orchestrator's own settings is: Tade's (`null`), or a company's. */
export const talkSettingAt = (id, key) =>
  id === null || id === undefined ? `orchestrator.${key}` : `groups.${id}.orchestrator.${key}`

/** A row's own control, out of its page (`settingsPage`'s `row/<path>`): null where it has none. */
export function editOf(page) {
  const row = page?.parts?.[0]?.rows?.[0]
  return row?.edit?.kind === 'pick' ? row.edit : null
}

/**
 * The menu's groups out of the two rows' controls: the models, then the
 * levels, then the way to the row where its list is not read yet. `send(edit,
 * value)` is what a pick does.
 */
export function groupsOf(model, thinking, id, send) {
  const picks = (edit, said) =>
    (edit?.options ?? []).map((one) => ({
      label: said(one.words),
      glyph: 'thought',
      on: one.value === edit.value,
      pick: () => send(edit, one.value),
    }))
  const settings = {
    label: model === null ? 'Choose its model in Settings' : 'Its settings',
    glyph: 'settings',
    href: pathOf({ ...HOME, view: 'settings', at: `row/${talkSettingAt(id, 'model')}` }),
  }
  return [
    picks(model, (words) => words),
    picks(thinking, (words) => `Thinking: ${words}`),
    [settings],
  ].filter((group) => group.length > 0)
}

/** `of()` is whose box it is: `{ id }`, null for Tade's. */
export function talkModelMenu(ctx, of) {
  const menu = actionList('What it runs on')
  const read = (key) =>
    askInTime(ctx.ask, plainPath('settings', { at: `row/${talkSettingAt(of().id, key)}` }))

  async function send(edit, value) {
    if (value === edit.value) return
    const came = await deliver(
      ctx,
      edit.press.verb,
      bodyOf(edit.press, { value }, keyOf(), ctx.revOf()),
    )
    ctx.announce(came.said)
  }

  return {
    async open(chip) {
      try {
        await sheetRead('agent-pane-sheet', 'agent.css')
      } catch (err) {
        ctx.announce(`The menu could not open (${err?.message ?? err}).`)
        return
      }
      if (!menu.open(chip, 'What it runs on')) return
      const id = of().id
      const [model, thinking] = await Promise.all([read('model'), read('thinking')])
      if (model.status !== 200) {
        menu.draw([], readSaid(model, ctx.sentence))
        return
      }
      const models = editOf(model.body)
      const levels = thinking.status === 200 ? editOf(thinking.body) : null
      menu.draw(
        groupsOf(models, levels, id, (edit, value) => void send(edit, value)),
        models === null ? 'Its account has not said which models it has yet.' : '',
      )
    },
  }
}

/**
 * The chip in an orchestrator's box, before `beside` (its microphone, else Stop): `update(talk, id,
 * mine)` says what it runs on, whose box it is (`id`, null for Tade's), and hides it where
 * this device may not send.
 */
export function chipOf(ctx, beside) {
  let whose = null
  const menu = talkModelMenu(ctx, () => ({ id: whose }))
  const chip = button('', { kind: 'quiet', does: () => menu.open(chip) })
  chip.hidden = true
  beside.before(chip)
  return {
    update(talk, id, mine) {
      whose = id ?? null
      chip.hidden = !mine
      const model = (talk?.model ?? '').split('/').pop() || 'Model'
      textIn(chip.querySelector('.btn-words'), `${model} ▾`)
      // Spoken as it is shown, so it can be asked for by the words on it.
      chip.setAttribute('aria-label', `${model} ▾ · what it runs on`)
    },
  }
}
