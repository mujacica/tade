// Files dropped anywhere on what a box belongs to: its own file, since Tade's box comes with the page
// and the clip beside the others is read later (`box-clip.js`).

import { el, into } from '../dom.js'

/**
 * Files dropped anywhere on `node`, a positioned part of the page, are its box's: `take(files)`.
 * While some are held over it, it says so.
 */
export function dropOn(node, take) {
  const drop = el('p', { class: 'drop-here', text: 'Drop it to add it to your message' })
  drop.hidden = true
  into(node, drop)
  let over = 0
  const carries = (event) => [...(event.dataTransfer?.types ?? [])].includes('Files')
  node.addEventListener('dragenter', (event) => {
    if (!carries(event)) return
    over += 1
    drop.hidden = false
  })
  node.addEventListener('dragover', (event) => {
    if (carries(event)) event.preventDefault()
  })
  node.addEventListener('dragleave', (event) => {
    if (!carries(event)) return
    over = Math.max(0, over - 1)
    drop.hidden = over === 0
  })
  node.addEventListener('drop', (event) => {
    over = 0
    drop.hidden = true
    if (!carries(event)) return
    event.preventDefault()
    take([...event.dataTransfer.files])
  })
}
