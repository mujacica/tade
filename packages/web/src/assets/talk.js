// What the Desk says about the conversation with Tade: why there is no box to
// write in where there is none, and what was typed kept while somebody looks at
// another screen.
//
// - **The box is absent where it could not be used**, with its reason. Three
//   different absences and three different sentences: this surface is not
//   turned on, this device was paired in the clear, or Tade is answering
//   somebody else. A disabled box invites a paragraph and then refuses it.
// - **Tade's own words, never this page's.** What came of a press is the
//   answer's `said`; what the conversation says is the projection's.

/**
 * What somebody has typed and not sent, kept across a navigation.
 *
 * **A navigation is the one moment the page replaces a region** — that is the
 * rule, and it is right: it is what the person asked for, and focus moving to
 * the new screen is correct. What is wrong is losing a half-typed message to
 * it: tapping Now to check what an agent is doing and coming back to an empty
 * box is the same failure as a refusal clearing it, and the person cannot undo
 * either.
 *
 * **In this module and nowhere on the device.** It is this tab's half-finished
 * sentence: worth keeping while the page is open, and not worth writing into
 * the browser's own storage — which this page may never touch at all, and
 * which `test/assets.test.ts` holds it to by name. Exported so that what
 * survives a rebuild is a thing a test can hold rather than a listener nothing
 * offline can reach.
 */
export function draftStore() {
  let held = ''
  return {
    get: () => held,
    set: (said) => {
      held = typeof said === 'string' ? said : ''
    },
  }
}

/**
 * Why there is no box, in words — or empty where there is one.
 *
 * **Three absences and three sentences**, because the thing to do about each is
 * different: turn a setting on at the machine, pair again over https, or wait. A page that said *you cannot do that* to all three would send somebody
 * to the wrong place twice out of three times.
 */
export function reasonFor(talk) {
  // Nothing read yet: the freshness line says why, and there is no setting to name.
  if (talk === undefined) return ''
  if (talk === null) {
    return 'Talking to Tade is not turned on for this machine. It is a setting in the window, beside the one that let this device in.'
  }
  if (talk.mine !== true) {
    return 'This device was paired over a connection that is not encrypted, so it reads and never sends. Pair it again by an https name to talk to Tade.'
  }
  if (talk.busy === true) {
    return talk.whose === 'you'
      ? 'Tade is answering the person at the machine.'
      : `Tade is answering ${talk.whose ?? 'something'}.`
  }
  return ''
}
