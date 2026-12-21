import { el, into } from '../dom.js'
import { askInTime, readSaid } from './in-time.js'
import { button } from './make.js'
import { dialogOf } from './over.js'

export async function sizeForStart(ctx, row, queued) {
  const path = row.id.split('/').map(encodeURIComponent).join('/')
  const got = await askInTime(ctx.ask, `/api/agent/${path}/menu`)
  if (got.status !== 200 || !Array.isArray(got.body?.items)) {
    return { why: readSaid(got, ctx.sentence) || 'The machine did not offer a Start menu.' }
  }
  const item = got.body.items.find((one) => one.id === (queued ? 'queue-start' : 'start'))
  const why = got.body.why ?? item?.off
  if (why) return { why }
  if (!item?.startSizes?.length) return {}
  return pick(item.startSizes)
}

/** No choices from a linked server means Start as before, without a dialog. */
export function sizeForThere(offer) {
  if (!offer?.choices.length) return {}
  return pick(
    offer.choices.map(({ size, model }) => ({
      id: size,
      label: size[0].toUpperCase() + size.slice(1),
      note: model,
      current: size === offer.current,
    })),
  )
}

function pick(choices) {
  const title = 'Start on which size?'
  const node = dialogOf('wmenu', title)
  const cancel = button('Cancel', { kind: 'sheet-close', does: () => node.close() })
  let picked = { cancelled: true }
  let current = cancel
  const rows = choices.map((one) => {
    const made = button(`${one.label} · ${one.note}`, {
      kind: one.current ? 'wide is-on' : 'wide',
      does: () => {
        picked = { size: one.id }
        node.close()
      },
    })
    if (one.current) {
      made.setAttribute('aria-current', 'true')
      current = made
    }
    return into(el('div', { class: 'wmenu-item' }), made)
  })
  into(
    node,
    into(el('div', { class: 'over-head' }), el('h2', { text: title }), cancel),
    into(el('div', { class: 'over-body' }), ...rows),
  )
  document.body.append(node)
  return new Promise((resolve) => {
    node.addEventListener(
      'close',
      () => {
        node.remove()
        resolve(picked)
      },
      { once: true },
    )
    node.showModal()
    current.focus()
  })
}
