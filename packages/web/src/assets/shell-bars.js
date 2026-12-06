// The bars the shell itself raises about the page — not about the work: a copy
// this browser will not keep, the machine's code newer than what answers, the
// page's own files changed, and a new version ready. What each says, pure;
// `next/boot.js` holds the state that decides which are up and draws them with the
// rest of its bars.

import { NOT_SECURE } from './install.js'
import { DID_NOT_GO } from './restart.js'

/**
 * The shell's bars, in the order they stand.
 *
 * `standing` is what `next/boot.js` holds: why this browser kept no copy (`refused`,
 * null where it did), whether Tade runs older code than its own files
 * (`restart`), whether that was put away (`hidden`), whether this device
 * may restart it (`theirs`) and where a press on Settings → Updates to restart
 * it stands (`restarting`, from `restart.js`), whether the page's files changed on the machine
 * (`changed`), and whether a new shell waits (`newer`). `does` is the presses,
 * so this file reaches nothing itself.
 */
export function shellBars(standing, does) {
  const said = []
  if (standing.refused !== null) {
    // **The silent failure, said once.** A browser on a plain address over a
    // network refuses a worker, a cache and an install without a word, so a
    // person who turned this on at the machine sees nothing happen and has
    // nothing to go on. The clause for the fixable half is the domain's own.
    said.push({
      key: 'refused',
      tone: 'is-stale',
      glyph: '⚠',
      lead:
        standing.refused === 'insecure'
          ? 'This address cannot keep a copy of this page.'
          : 'This browser will not keep a copy of this page.',
      under:
        standing.refused === 'insecure'
          ? `Installing ${NOT_SECURE} one. Everything else here works as it is.`
          : 'Everything else here works exactly as it does now.',
    })
  }
  // What the machine answered a press is said on Updates, where it was pressed;
  // only a restart going, or one that never went, is said over every page.
  const going = standing.restarting ?? NOT_ASKED
  if (going.going || going.said === DID_NOT_GO) said.push(restartingBar(going, does))
  else if (standing.restart && !standing.hidden)
    said.push(restartBar(standing.theirs === true, does))
  if (standing.changed) {
    said.push({
      key: 'changed',
      tone: 'is-stale',
      glyph: '↻',
      lead: 'This page changed on the machine.',
      under: 'Nothing reloads while something is typed here. Reload when it is sent or kept.',
      press: { said: 'Reload', does: does.reload },
    })
  }
  // **A bar with a button and never a reload.** The page may be holding a note
  // somebody typed on a train, and there is no version of *we reloaded and
  // lost it* worth a fresher stylesheet — so the worker waits (`sw.js` never
  // calls `skipWaiting` on install), this says so, and the swap happens on a
  // press. The second line is the half people need before they dare press it.
  if (standing.newer) {
    said.push({
      key: 'update',
      tone: 'is-stale',
      glyph: '↑',
      lead: 'A new version of this page is ready.',
      under: 'Nothing reloads until you tap. Anything you have typed stays where it is.',
      press: { said: 'Reload', does: does.update },
    })
  }
  return said
}

/**
 * Tade's code changed since it started — said by a Tade running from its
 * repository (`reloading.ts`), so this page may be newer than what answers it.
 *
 * **News, in one line, and never the press itself.** Restarting Tade from a
 * phone with agents working is not a thing to offer on top of every page: the
 * press is on Settings → Updates (`plain-own.js` `reloadPart`), with what a
 * restart does and a second press, and this leads there (`does.restart`).
 * It can be put away (`does.hide`) until Tade says it again. A device paired
 * in the clear, which never acts, is offered no way there.
 */
function restartBar(theirs, does) {
  return {
    key: 'restart',
    tone: 'is-stale',
    glyph: '↻',
    lead: 'Tade’s code changed since it started.',
    under: theirs ? '' : 'It is restarted at the machine.',
    ...(theirs ? { press: { said: 'Restart…', does: does.restart } } : {}),
    shut: does.hide,
  }
}

/** Nothing pressed yet. */
const NOT_ASKED = { going: false, said: null }

/** A restart that was pressed: going, or what the machine said instead. */
function restartingBar(asked, does) {
  if (asked.going)
    return {
      key: 'restart-going',
      tone: 'is-stale',
      glyph: '↻',
      lead: 'Tade is starting again.',
      under: 'This page reconnects by itself when it is back. Agents reopen where they were.',
    }
  return {
    key: 'restart-said',
    tone: 'is-stale',
    glyph: '⚠',
    lead: 'Tade did not restart.',
    under: asked.said,
    shut: does.hide,
  }
}
