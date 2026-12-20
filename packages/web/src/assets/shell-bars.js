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
 * null where it did) and whether that bar was put away for that reason
 * (`copyHidden`), whether Tade runs older code than its own files
 * (`restart`), whether that was put away (`hidden`), whether this device
 * may restart it (`theirs`) and where a press on Settings → Updates to restart
 * it stands (`restarting`, from `restart.js`), whether the page's files changed on the machine
 * (`changed`), and whether a new shell waits (`newer`). `does` is the presses,
 * so this file reaches nothing itself.
 */
export function shellBars(standing, does) {
  const said = []
  const copy = copyBar(standing.refused, standing.copyHidden ?? null, does)
  if (copy !== null) said.push(copy)
  // What the machine answered a press is said on Updates, where it was pressed;
  // only a restart going, or one that never went, is said over every page.
  const going = standing.restarting ?? NOT_ASKED
  if (going.returned) said.push(restartBackBar(does))
  else if (going.going || going.said === DID_NOT_GO) said.push(restartingBar(going, does))
  else if (standing.restart && !standing.hidden)
    said.push(restartBar((standing.restarting?.theirs ?? standing.theirs) === true, does))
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
 * **News, in one line, with the press's warning behind it.** The bar's Reload
 * asks what would close and opens one confirmation (`does.restart`), with the
 * same warning as Settings → Updates (`plain-own.js` `reloadPart`). It can be
 * put away (`does.hide`) until Tade says it again. A device paired
 * in the clear, which never acts, is offered no way there.
 */
function restartBar(theirs, does) {
  return {
    key: 'restart',
    tone: 'is-stale',
    glyph: '↻',
    lead: 'Tade’s code changed since it started.',
    under: theirs ? '' : 'It is reloaded at the machine.',
    ...(theirs ? { press: { said: 'Reload', does: does.restart } } : {}),
    shut: does.hide,
  }
}

/**
 * **The silent failure, said once, and only where somebody can do something.**
 * A browser refuses a worker, a cache and an install without a word, so a
 * person who turned this on at the machine would see nothing happen. Two of
 * the three reasons are fixed once: an https name for a plain address
 * (`insecure`, the domain's own clause), and this machine's certificate
 * authority on a device that opened the home network's https past its warning
 * (`untrusted`) — its page is the same name and port over plain http
 * (`network-listener.ts`'s `CA_PAGE`). The third, a browser that keeps no
 * copy by its own choice (`cannot`), nobody here can change, so it is no bar
 * at all: a yellow line over every page for something you cannot act on is
 * noise. Put away, it stays away on this device for that reason.
 */
function copyBar(refused, hiddenFor, does) {
  if (refused === null || refused === hiddenFor) return null
  if (refused === 'untrusted')
    return {
      key: 'refused',
      tone: 'is-stale',
      glyph: '⚠',
      lead: 'This device does not trust this machine’s certificate yet.',
      under:
        'Install it once and the page can be kept and added to the home screen. Everything else works as it is.',
      ...(does.trust ? { press: { said: 'Install the certificate', does: does.trust } } : {}),
      shut: () => does.hideCopy?.(refused),
    }
  if (refused !== 'insecure') return null
  return {
    key: 'refused',
    tone: 'is-stale',
    glyph: '⚠',
    lead: 'This address cannot keep a copy of this page.',
    under: `Installing ${NOT_SECURE} one. Everything else here works as it is.`,
    shut: () => does.hideCopy?.(refused),
  }
}

/** Nothing pressed yet. */
const NOT_ASKED = { going: false, said: null }

/** The stream is back after a reload: say so, rather than leaving *Reloading…* up. */
function restartBackBar(does) {
  return {
    key: 'restart-back',
    tone: 'is-stale',
    glyph: '✓',
    lead: 'Tade is back.',
    under: 'Agents kept working, and this page is connected again.',
    shut: does.hide,
  }
}

/** A reload that was pressed: going, or what the machine said instead. */
function restartingBar(asked, does) {
  if (asked.going)
    return {
      key: 'restart-going',
      tone: 'is-stale',
      glyph: '↻',
      lead: 'Reloading…',
      under: 'Agents keep working. This page reconnects by itself when Tade is back.',
    }
  return {
    key: 'restart-said',
    tone: 'is-stale',
    glyph: '⚠',
    lead: 'Tade did not reload.',
    under: asked.said,
    shut: does.hide,
  }
}
