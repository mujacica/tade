import type { Press } from './still.ts'
import { type StillDocument, StillElement, StillEvent } from './still-dom.ts'

// What a person does on a page before it is taken, and what a picture has
// instead of the browser's top layer: shared by every page a still visits —
// the away view's (`still-visit.ts`) and Tade Server's desk
// (`packages/server/scripts/desk-still-visit.ts`) — so a press means the same
// on both.

/** What a button is called, as a person or a screen reader hears it: its label, else its words. */
export function nameOf(node: StillElement): string {
  const label = node.getAttribute('aria-label')
  if (label !== null && label.trim() !== '') return label.trim()
  // A key drawn beside the words (`kbd`) is a hint, not the name.
  const words = (one: StillElement): string =>
    one.childNodes
      .map((child) =>
        child instanceof StillElement
          ? child.localName === 'kbd'
            ? ''
            : words(child)
          : child.textContent,
      )
      .join('')
  return words(node).replace(/\s+/g, ' ').trim()
}

/** Whether a person could see a node to press it: neither it nor anything round it hidden. */
export function shown(node: StillElement): boolean {
  for (let at: StillElement | null = node; at !== null; at = at.parentElement) {
    if (at.hidden) return false
    if (at.localName === 'dialog' && !at.open) return false
  }
  return true
}

/**
 * One thing a person does: the first button shown that is called the name, pressed —
 * inside an open dialog where one is up, as a modal leaves nothing under it to press —
 * the first link shown whose name starts so, or the words typed into what has focus.
 */
export function pressed(doc: StillDocument, press: Press, path: string): void {
  if (typeof press !== 'string' && 'link' in press) {
    const link = doc
      .querySelectorAll('a')
      .find((one) => shown(one) && nameOf(one).startsWith(press.link))
    if (link === undefined)
      throw new Error(`the page at ${path} has no link called “${press.link}”`)
    link.click()
    return
  }
  if (typeof press !== 'string') {
    const field = doc.activeElement
    if (!(field instanceof StillElement) || !['input', 'textarea'].includes(field.localName))
      throw new Error(`nothing at ${path} has focus to type “${press.type}” into`)
    field.value = `${field.value}${press.type}`
    field.dispatchEvent(new StillEvent('input'))
    return
  }
  const up = doc.querySelectorAll('dialog[open]').filter(shown)
  const within = up.length > 0 ? up[up.length - 1] : doc.body
  const found = within
    ?.querySelectorAll('button')
    .find((one) => shown(one) && nameOf(one) === press)
  if (found === undefined) throw new Error(`the page at ${path} has no button called “${press}”`)
  found.click()
}

/**
 * A dialog opened as a modal is over everything, wherever its node is: the
 * browser's top layer, which a picture has not got. So it is drawn last in the
 * body (`data-still-modal`, which `page-svg.ts` lays over the whole page).
 */
export function onTop(doc: StillDocument): void {
  for (const one of doc.querySelectorAll('dialog[open][data-still-modal]')) doc.body.append(one)
}
