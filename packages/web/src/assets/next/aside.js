// A strip down the right the screen links may stand in (`asideOf`), from what
// the browser says — its safe-area insets and its viewport segments — never
// which device it is.

import { asideOf } from './frame.js'

/** The insets as the page's own CSS has them (`--sal`, `--sar`), in pixels. */
function insetsOf(probe) {
  const style = getComputedStyle(probe)
  return {
    left: Number.parseFloat(style.paddingLeft) || 0,
    right: Number.parseFloat(style.paddingRight) || 0,
  }
}

/** `has-aside` and `--aside` on the root, now and whenever the screen changes. */
export function asideOn(root = document.documentElement) {
  if (typeof getComputedStyle !== 'function') return
  const probe = document.createElement('div')
  probe.className = 'aside-probe'
  probe.setAttribute('aria-hidden', 'true')
  document.body.append(probe)
  let was = -1
  const fit = () => {
    const segments = globalThis.visualViewport?.segments ?? globalThis.getWindowSegments?.() ?? []
    const width = asideOf({ ...insetsOf(probe), segments: [...segments] })
    if (width === was) return
    was = width
    root.classList.toggle('has-aside', width > 0)
    if (width > 0) root.style.setProperty('--aside', `${width}px`)
    else root.style.removeProperty('--aside')
  }
  globalThis.addEventListener('resize', fit, { passive: true })
  globalThis.addEventListener('orientationchange', fit, { passive: true })
  fit()
}
