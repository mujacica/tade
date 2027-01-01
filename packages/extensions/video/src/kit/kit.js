// What a film's page is written with: cues by spoken word, scenes, a camera,
// captions. Loaded after `gsap.min.js` and `words.js`, which the voice wrote.
//
// Every frame is drawn by going to its second, in any order, so what moves is
// a tween at a second on `tl` and never a timer, a transition or a random
// number. `finish()` is the page's last line.
;(() => {
  const { WORDS, PHRASES, LONG, CAPTIONS } = window
  const tl = window.gsap.timeline({ paused: true })
  const $ = (q) => document.querySelector(q)
  const $$ = (q) => [...document.querySelectorAll(q)]
  const norm = (w) => w.toLowerCase().replace(/[^\p{L}\p{N}']/gu, '')

  /** Where a phrase starts among a scene's words; throws where it is not said. */
  function spot(id, phrase) {
    const words = WORDS[id]
    if (!words) throw new Error(`no scene is called "${id}"`)
    const want = phrase.split(/\s+/).map(norm)
    for (let i = 0; i <= words.length - want.length; i++)
      if (want.every((w, j) => norm(words[i + j][0]) === w)) return i
    throw new Error(`scene ${id} never says "${phrase}"`)
  }
  /** The second a phrase begins being said. */
  const cue = (id, phrase) => WORDS[id][spot(id, phrase)][1]
  /** The second its last word ends. */
  const ends = (id, phrase) => WORDS[id][spot(id, phrase) + phrase.split(/\s+/).length - 1][2]
  const first = (id) => WORDS[id][0][1]
  const last = (id) => WORDS[id].at(-1)[2]
  const on = (q, at) => tl.set(q, { visibility: 'visible' }, at)
  const off = (q, at) => tl.set(q, { visibility: 'hidden' }, at)

  const WHOLE = 'inset(0% 0% 0% 0%)'
  const FROM = {
    left: 'inset(0% 100% 0% 0%)',
    right: 'inset(0% 0% 0% 100%)',
    top: 'inset(0% 0% 100% 0%)',
    bottom: 'inset(100% 0% 0% 0%)',
  }
  /**
   * Every scene, in order, with where it comes in from: `{ open: 'cut', cost: 'left' }`.
   * Each wipes over the one before half a second ahead of its first word.
   */
  function scenes(how) {
    let before = null
    for (const [id, way] of Object.entries(how)) {
      if (way !== 'cut' && !FROM[way])
        throw new Error(`a scene comes in by cut, ${Object.keys(FROM).join(', ')}`)
      const at = before === null ? 0 : first(id) - 0.5
      on(`#${id}`, at)
      if (before !== null) {
        if (way !== 'cut')
          tl.fromTo(
            `#${id}`,
            { clipPath: FROM[way] },
            { clipPath: WHOLE, duration: 0.45, ease: 'power3.inOut' },
            at,
          )
        off(`#${before}`, at + (way === 'cut' ? 0 : 0.5))
      }
      before = id
    }
  }

  /** Something that comes up into its place at a second. */
  const rise = (q, at, by = 80) =>
    tl.fromTo(
      q,
      { autoAlpha: 0, y: by },
      { autoAlpha: 1, y: 0, duration: 0.35, ease: 'power3.out' },
      at,
    )
  /** Something that goes at a second. */
  const go = (q, at) => tl.to(q, { autoAlpha: 0, duration: 0.15 }, at)
  /** A bar that grows from `bottom`, or a line from `left`. */
  const grow = (q, at, from = 'bottom', duration = 0.7) =>
    tl.fromTo(q, { clipPath: FROM[from] }, { clipPath: WHOLE, duration, ease: 'power3.out' }, at)

  /**
   * A camera over a capture. Each move is `{ at, box: [x, y, w, h], over }`: the box, in pixels of
   * what is inside `q`, is whole in view at second `at`, and the move begins `over` (0.9 s) before.
   * `view` is the room it has: the frame above the captions' band.
   */
  function camera(q, moves, view = [1920, 890]) {
    const to = ([x, y, w, h]) => {
      const scale = Math.min(view[0] / w, view[1] / h)
      return {
        scale,
        x: (view[0] - w * scale) / 2 - x * scale,
        y: (view[1] - h * scale) / 2 - y * scale,
      }
    }
    moves.forEach(({ at, box, over = 0.9 }, n) => {
      if (n === 0) tl.set(q, to(box), 0)
      else
        tl.fromTo(
          q,
          to(moves[n - 1].box),
          { ...to(box), duration: over, ease: 'power2.inOut', immediateRender: false },
          Math.max(0, at - over),
        )
    })
  }

  /** Big type that arrives as it is said: each word of `q` at the second of the same word of `phrase`. */
  function wordby(q, id, phrase) {
    const words = WORDS[id]
    let n = spot(id, phrase)
    for (const node of [...$(q).childNodes]) {
      if (node.nodeType !== 3) continue
      const put = document.createDocumentFragment()
      for (const part of node.textContent.split(/(\s+)/)) {
        if (!part.trim()) {
          put.append(part)
          continue
        }
        const said = words[n++]
        if (!said) throw new Error(`${q} holds more words than scene ${id} says`)
        const word = document.createElement('span')
        word.style.display = 'inline-block'
        word.textContent = part
        put.append(word)
        tl.fromTo(
          word,
          { autoAlpha: 0, y: 70 },
          { autoAlpha: 1, y: 0, duration: 0.28, ease: 'power3.out' },
          Math.max(0, said[1] - 0.08),
        )
      }
      node.replaceWith(put)
    }
  }

  /** Captions, lit as they are said. `tone` is their colour in each scene; null where the picture is the words. */
  function captions(tone) {
    for (const id of Object.keys(WORDS))
      if (tone[id] === undefined) throw new Error(`captions: no colour for scene ${id}`)
    if (CAPTIONS === false) return
    PHRASES.forEach(([id, words], n) => {
      if (!tone[id]) return
      const line = document.createElement('div')
      line.className = 'ph'
      line.style.color = tone[id]
      $('#cap').append(line)
      const next = PHRASES[n + 1]
      on(line, n === 0 ? 0 : words[0][1] - 0.12)
      off(line, Math.min(words.at(-1)[2] + 0.6, next ? next[1][0][1] - 0.12 : LONG))
      for (const [said, at] of words) {
        const word = document.createElement('span')
        word.textContent = said
        line.append(word)
        tl.to(word, { opacity: 1, duration: 0.1, ease: 'none' }, Math.max(0, at - 0.05))
      }
    })
  }

  /** The page's last line: as long as the voice, and handed over to be drawn. */
  function finish() {
    tl.to({}, { duration: 0.01 }, LONG - 0.01)
    window.__timelines = { root: tl }
  }

  Object.assign(window, {
    ...{ tl, $, $$, cue, ends, first, last, on, off, scenes, rise, go, grow },
    ...{ camera, wordby, captions, finish },
  })
})()
