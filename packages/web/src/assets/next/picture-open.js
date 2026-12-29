// A link to a picture that opens it whole over the page (`picture-view.js`, read
// on the first press), unless a new tab was asked for with a key held: the
// address stays on the link, so a new tab or a long press still has the
// picture itself. **Never the page going to the picture's own address**, which
// in a home-screen app is a white page with no way back.

/** Make `link` open its picture over the page; `name` says what it is. */
export function opensPicture(link, name = () => '', all = () => []) {
  link.addEventListener('click', (event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    const src = link.getAttribute('href')
    if (src === null || src === '') return
    event.preventDefault()
    void import('./picture-view.js').then((made) => made.showPicture(src, name(), link, all()))
  })
}
