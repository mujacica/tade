// Share: one press makes a link to a task's document or change and copies it
// (`make.js`'s `shareButton`); what came of it is drawn where the press was —
// the link, how long it lasts, read-only one toggle, and Revoke — and, where
// a linked Tade Server hands this machine's shares to its people, a person
// there to hand it to, its people asked for once the sheet is up. Every press
// is the machine's own (`/api/shares`, `shared.ts`). Read when Share is first
// pressed, never on a first visit.

import { classOn, el, into, textIn } from '../dom.js'
import { button } from './make.js'
import { leftSaid } from './plain-own.js'

/** A look or a press at `/api/shares`: the machine's answer, or null where none came. */
export async function sharesAsk(ctx, body) {
  const answer = await ctx.ask('POST', '/api/shares', body)
  return answer.status === 200 && answer.body !== null ? answer.body : null
}

/** A link as the machine made it, at the public name, or at this page's own origin. */
export const linkHere = (link, origin = location.origin) =>
  link.startsWith('/') ? `${origin}${link}` : link

/** Share: one press makes a link to `what()` and copies it, drawn in `holder`. */
export const shareButton = (ctx, what, holder) =>
  button('Share', { does: () => what() && share(ctx, what(), holder) })

/** Share's press: a link made, copied, and drawn in `holder`. */
export async function share(ctx, what, holder) {
  const made = await shareMade(ctx, what, holder)
  if (made !== null) await made.copied(navigator.clipboard.writeText(made.link))
}

/**
 * A reader's comments sent to the task's agent (its card's first answer) or
 * dismissed (its second), up to the newest the card was drawn with (`rev`).
 */
export async function guestPress(ctx, row, at) {
  const press = at === 0 ? 'send' : 'dismiss'
  const one = row.waiting
  const got = await sharesAsk(ctx, { press, id: one.key.slice('guest:'.length), upTo: one.rev })
  if (got === null) return { ok: false, said: 'Tade did not answer: nothing was done.' }
  if (got.cannot !== null) return { ok: false, said: got.cannot }
  return { ok: true, said: press === 'send' ? 'Sent to its agent.' : 'Dismissed.' }
}

/**
 * One share made of `what` (`{ task, document, changes }`, changes off unless said), drawn in
 * `holder`: `{ link, copied }`, where `copied` is told how copying went; null
 * where no link was made, which `holder` says.
 */
export async function shareMade(ctx, what, holder) {
  // Its sheet, linked once: read with this file and never with the page.
  if (globalThis.document?.querySelector('.shares-sheet') === null) {
    const sheet = el('link', {
      class: 'shares-sheet',
      attrs: { rel: 'stylesheet', href: '/assets/next/shares.css' },
    })
    into(globalThis.document.head, sheet)
  }
  holder.hidden = false
  holder.replaceChildren(el('p', { class: 'quiet', text: 'Making a link…' }))
  const project = what.task.slice(0, what.task.indexOf('/'))
  const changes = what.changes === true
  const got = await sharesAsk(ctx, { press: 'make', project, ...what, changes })
  if (got === null || got.made === null) {
    holder.replaceChildren(
      el('p', { text: got?.cannot ?? 'Tade did not answer, so no link was made.' }),
      putAway(holder),
    )
    return null
  }
  const link = linkHere(got.made.link)
  let share = got.shares.find((one) => one.id === got.made.id) ?? null
  const said = el('p', { class: 'share-said', attrs: { role: 'status' }, text: 'Copying…' })
  const field = el('input', {
    class: 'share-link',
    attrs: { readonly: '', 'aria-label': 'The link', spellcheck: 'false' },
  })
  field.value = link
  field.addEventListener('focus', () => field.select())
  const toggle = el('input', { attrs: { type: 'checkbox' } })
  toggle.checked = share?.comments ?? true
  const label = into(el('label', { class: 'share-toggle' }), toggle, ' Readers may comment')
  toggle.addEventListener('change', async () => {
    toggle.disabled = true
    const set = await sharesAsk(ctx, { press: 'set', id: got.made.id, comments: toggle.checked })
    toggle.disabled = false
    if (set === null || set.cannot !== null) {
      toggle.checked = !toggle.checked
      textIn(said, set?.cannot ?? 'Tade did not answer: nothing changed.')
      return
    }
    share = set.shares.find((one) => one.id === got.made.id) ?? share
    textIn(said, toggle.checked ? 'Readers may comment.' : 'Read-only now.')
  })
  const revoke = button('Revoke', {
    does: async () => {
      const gone = await sharesAsk(ctx, { press: 'revoke', id: got.made.id })
      if (gone === null || gone.cannot !== null) {
        textIn(said, gone?.cannot ?? 'Tade did not answer: it may still open.')
        return
      }
      holder.replaceChildren(
        el('p', { text: 'Revoked: the link opens nothing now.' }),
        putAway(holder),
      )
    },
  })
  const lasts = () => (share === null ? '' : ` · ${leftSaid(share.until, ctx.now())}`)
  holder.replaceChildren(
    into(el('div', { class: 'share-top' }), said, putAway(holder)),
    field,
    into(el('div', { class: 'share-acts' }), label, revoke),
  )
  classOn(holder, 'is-made', true)
  if (got.picks) people(ctx, got.made.id, holder)
  return {
    link,
    copied: (going) =>
      going.then(
        () => textIn(said, `Link copied${lasts()}`),
        (refused) => {
          // Copied by a press of its own, where the browser copies only inside one (Safari).
          textIn(said, `Made${lasts()}: ${refused?.message ?? 'not copied yet'}`)
          const copy = button('Copy link', {
            kind: 'main',
            does: () =>
              navigator.clipboard.writeText(link).then(
                () => textIn(said, `Link copied${lasts()}`),
                (again) => {
                  textIn(
                    said,
                    `This browser did not let it be copied (${again?.message}): copy it from here.`,
                  )
                  field.focus()
                },
              ),
          })
          said.after(copy)
        },
      ),
  }
}

/** The linked server's people for share `id`, drawn under it; `to` handed it first. */
async function people(ctx, id, holder, to = null) {
  const row =
    holder.querySelector('.share-people') ??
    into(holder, el('div', { class: 'share-acts share-people' })).lastChild
  const got = await sharesAsk(ctx, { press: 'people', id, to })
  const there = got?.there
  if (!there) return textIn(row, got?.cannot ?? 'Tade did not answer.')
  const pick = el('select', { attrs: { 'aria-label': `Share with somebody on ${there.server}` } })
  for (const one of there.people)
    if (!there.given.some((given) => given.to === one.id))
      into(pick, el('option', { attrs: { value: one.id }, text: one.name }))
  const holders = there.given.map((one) => one.name).join(', ')
  const more = there.more ? ` · ${there.more} more on its desk` : ''
  row.replaceChildren(
    el('p', {
      class: 'share-said',
      text: `${there.said ?? (holders ? `With ${holders}` : `On ${there.server}`)}${more}`,
    }),
    ...(pick.firstChild
      ? [pick, button('Share', { does: () => people(ctx, id, holder, pick.value) })]
      : []),
  )
}

const putAway = (holder) =>
  button('', {
    kind: 'bare',
    icon: 'close',
    label: 'Put this away',
    does: () => {
      holder.hidden = true
      holder.closest('dialog')?.close()
    },
  })
