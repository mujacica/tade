// What a task's box showed, under its agent's conversation on the desk (design
// §14.3 #9, §14.2): its previews, each opened in a tab of its own at its own
// origin, and its recordings, played here.
//
// A preview opens by a one-time entry the server hands this page for its
// session (`/v1/previews/enter`), because the desk's session is in this page,
// never a cookie a preview's origin could be signed in by. The tab is opened
// at once, on the press, and sent to the entry once it comes — a tab opened
// after an await is one a browser blocks as a pop-up.
//
// A recording's file is fetched with the session and played from a `blob:`
// address: a link to it would carry no session. A Playwright trace is handed
// over as a download, for its own viewer.

/** Whether a recording's file plays in the page, shows in it, or is saved. */
function kindOf(name) {
  if (/\.(webm|mp4)$/i.test(name)) return 'video'
  if (/\.(png|jpe?g|gif)$/i.test(name)) return 'image'
  return 'file'
}

/** A size in the words somebody reads it in. */
function sizeOf(bytes) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 ** 2) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / 1024 ** 2).toFixed(1)} MB`
}

/**
 * The card for one task: empty, and hidden, where its box showed nothing.
 * `authed` is the desk's: `get` and `post` with its session, and `blob` for a
 * file fetched with it.
 */
export function shownCard({ h, authed, task }) {
  const said = h('p', { class: 'said' })
  const body = h('div')
  const card = h('div', { class: 'card shown', hidden: true }, h('h2', {}, 'Shown'), body, said)

  async function draw() {
    const got = await authed.get(`/v1/shown?task=${encodeURIComponent(task)}`)
    const previews = got?.previews ?? []
    const recordings = got?.recordings ?? []
    card.hidden = previews.length === 0 && recordings.length === 0
    body.replaceChildren(
      ...previews.map((one) =>
        h(
          'div',
          { class: 'row' },
          h('span', {}, `${one.label ?? 'Preview'} · port ${one.port}`),
          h('button', { class: 'primary', onclick: () => enter(one) }, 'Open'),
          h('button', { class: 'quiet', onclick: () => close(one) }, 'Close'),
        ),
      ),
      ...recordings.map((one) =>
        h(
          'div',
          { class: 'recording', id: `recording-${one.id}` },
          h('h3', {}, one.label ?? 'Recording'),
          ...one.files.map((file) => fileRow(one, file)),
        ),
      ),
    )
    // Sent here from a review's link: the recording it names, in view.
    const at = location.hash.slice(1)
    if (at.startsWith('recording-')) document.getElementById(at)?.scrollIntoView()
  }

  function fileRow(recording, file) {
    const shown = h('div', { class: 'played' })
    const kind = kindOf(file.name)
    const press = async () => {
      said.textContent = ''
      const url = await authed.blob(
        `/v1/recordings/${recording.id}/${encodeURIComponent(file.name)}?task=${encodeURIComponent(task)}`,
      )
      if (!url) {
        said.textContent = `${file.name} could not be fetched.`
        return
      }
      if (kind === 'video')
        shown.replaceChildren(h('video', { src: url, controls: true, autoplay: true }))
      else if (kind === 'image') shown.replaceChildren(h('img', { src: url, alt: file.name }))
      else {
        const save = h('a', { href: url, download: file.name }, file.name)
        save.click()
      }
    }
    return h(
      'div',
      { class: 'row' },
      h('span', {}, `${file.name} · ${sizeOf(file.bytes)}`),
      h(
        'button',
        { class: 'quiet', onclick: press },
        kind === 'video' ? 'Play' : kind === 'image' ? 'Show' : 'Download',
      ),
      shown,
    )
  }

  async function enter(one) {
    said.textContent = ''
    const tab = window.open('about:blank', '_blank')
    const got = await authed.post('/v1/previews/enter', { preview: one.id })
    if (got.status === 200 && got.json?.at) {
      // The preview is the box's page: it is given no hold on this one.
      if (tab) {
        tab.opener = null
        tab.location.href = got.json.at
      } else said.textContent = 'This browser blocked the new tab: allow pop-ups for the desk.'
      return
    }
    tab?.close()
    said.textContent = got.json?.why ?? 'The preview could not be opened.'
  }

  async function close(one) {
    said.textContent = ''
    const got = await authed.post('/v1/previews/close', { preview: one.id })
    if (got.status !== 200) said.textContent = got.json?.why ?? 'The preview could not be closed.'
    await draw()
  }

  void draw()
  return { card, draw }
}
