// What may never be over what, in a plan as a browser has laid it out: words over words, words past
// the card they are in or the screen's edge, a line through words or through a mark it does not
// lead to. Evaluated in the page (`browser-plan-page.ts`), and answered with each fault by name.

/** Every fault in the plans drawn now, as sentences; none is an empty list. */
export const OVERLAPS = `(() => {
  const bad = []
  const seen = (one) => one.checkVisibility({ checkVisibilityCSS: true })
  const say = (one) => '"' + one.textContent.trim().slice(0, 30) + '"'
  const over = (a, b, by = 0.5) =>
    Math.min(a.right, b.right) - Math.max(a.left, b.left) > by &&
    Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > by
  for (const card of document.querySelectorAll('.pl-card')) {
    if (!seen(card)) continue
    const room = card.getBoundingClientRect()
    if (room.left < -0.5 || room.right > innerWidth + 0.5) bad.push('a card runs off the screen')
    const words = [...card.querySelectorAll('.pl-t, .pl-o, .pl-st, .pl-d :is(p, a, button)')].filter(
      (one) => seen(one) && one.textContent.trim() !== '',
    )
    // The lines of words, not their boxes: a fixed box is exactly what hides an overlap.
    const boxes = words.map((one) => {
      const range = document.createRange()
      range.selectNodeContents(one)
      const held = one.getBoundingClientRect()
      // Past a name's second line nothing is painted, so nothing there can be over anything.
      const clamped = getComputedStyle(one).webkitLineClamp !== 'none'
      return [...range.getClientRects()]
        .filter((r) => r.width > 1 && (!clamped || r.top < held.bottom - 3))
        .map((r) => ({ left: r.left, right: r.right, top: r.top + 2, bottom: r.bottom - 2 }))
    })
    words.forEach((one, i) => {
      for (const r of boxes[i])
        if (r.left < room.left + 4 || r.right > room.right - 4 || r.top < room.top + 2 || r.bottom > room.bottom - 2)
          bad.push(say(one) + ' touches the edge of its card')
      const row = one.closest('.pl-p')?.getBoundingClientRect()
      if (row !== undefined && boxes[i].some((r) => r.top < row.top + 2 || r.bottom > row.bottom - 2))
        bad.push(say(one) + ' touches the edge of its row')
      words.slice(i + 1).forEach((other, j) => {
        if (one.contains(other) || other.contains(one)) return
        if (boxes[i].some((a) => boxes[i + 1 + j].some((b) => over(a, b))))
          bad.push(say(one) + ' is over ' + say(other))
      })
    })
    const marks = [...card.querySelectorAll('.pl-row')].map((row) => ({
      key: row.getAttribute('data-key'),
      box: row.querySelector('.mk').getBoundingClientRect(),
    }))
    for (const line of card.querySelectorAll('.pl-lines path')) {
      const all = line.getTotalLength()
      const at = line.ownerSVGElement.getBoundingClientRect()
      const ends = [line.dataset.from, line.dataset.to]
      const through = new Set()
      for (let n = 0; n <= all; n += 2) {
        const p = line.getPointAtLength(n)
        const dot = { left: at.left + p.x - 1, right: at.left + p.x + 1, top: at.top + p.y - 1, bottom: at.top + p.y + 1 }
        boxes.forEach((list, i) => { if (list.some((r) => over(dot, r))) through.add(say(words[i])) })
        for (const mark of marks) if (!ends.includes(mark.key) && over(dot, mark.box)) through.add('the mark of ' + mark.key)
      }
      for (const one of through) bad.push('the line ' + ends.join(' > ') + ' goes through ' + one)
    }
  }
  // The rest of a project's page: its head, and each line under the plan, opened or not.
  for (const part of document.querySelectorAll('.project-screen > .mh, .project-screen .pf, .project-screen .band')) {
    if (!seen(part)) continue
    const room = part.getBoundingClientRect()
    const words = [...part.querySelectorAll('h2, .sub, summary b, .pf-s, .pf-b :is(b, .q2, .ck-when, dt, dd > span, .quiet), .band p, .btn')].filter(
      (one) => seen(one) && one.textContent.trim() !== '',
    )
    const boxes = words.map((one) => {
      const range = document.createRange()
      range.selectNodeContents(one)
      return [...range.getClientRects()]
        .filter((r) => r.width > 1)
        .map((r) => ({ left: r.left, right: r.right, top: r.top + 2, bottom: r.bottom - 2 }))
    })
    words.forEach((one, i) => {
      for (const r of boxes[i])
        if (r.left < room.left - 0.5 || r.right > room.right + 0.5 || r.top < room.top || r.bottom > room.bottom)
          bad.push(say(one) + ' runs out of its line')
      words.slice(i + 1).forEach((other, j) => {
        if (one.contains(other) || other.contains(one)) return
        if (boxes[i].some((a) => boxes[i + 1 + j].some((b) => over(a, b))))
          bad.push(say(one) + ' is over ' + say(other))
      })
    })
  }
  return [...new Set(bad)]
})()`
