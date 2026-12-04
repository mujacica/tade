import type { Intent } from '../keymap.ts'
import type { PanelOutcome } from '../panels/outcome.ts'

/** When ctrl+k in a shell's lane is Search, and the keys it is for the lane otherwise. */
export type SearchOr = NonNullable<Extract<Intent, { kind: 'search' }>['or']>

// Where an intent is carried out (`keymap.ts`): the one path from what a key
// asks for to what the window does. Nothing here decides anything: each intent is
// handed to the door that has always done it.

/** The doors an intent reaches: the window's own, which the keyboard has always held. */
export interface IntentTargets {
  /** A named action, as a button would run it. */
  run(action: string): void
  /** Answering the agent in front, allowed or not — or the device asking at the away door. */
  decide(allow: boolean): void
  /** Escape with a turn in flight: stop it, and nothing else. */
  interrupt(): void
  /**
   * ctrl+k: the box that finds anything — or, with `or`, only where the lane
   * with the keyboard's program is `or.when`, and `or.keys` into it otherwise.
   */
  openSearch(or?: SearchOr): void
  /** Push-to-talk, held or toggled. */
  talkStart(): void
  talkStop(): void
  /** Close the window, asking first. */
  quit(): void
  /** Keys into the lane with the keyboard, typed or pasted. */
  typeInto(data: string, pasted: boolean): void
  /** A slash command, carried out. */
  act(said: string): void
  /** Anything else: a sentence for Tade. */
  say(said: string): void
  /** What a panel's answer changes. */
  applyPanel(outcome: PanelOutcome): void
}

/** Carry one intent out through the door that does it. */
export function doIntent(intent: Intent, to: IntentTargets): void {
  switch (intent.kind) {
    case 'run':
      to.run(intent.action)
      break
    case 'decide':
      to.decide(intent.allow)
      break
    case 'interrupt':
      to.interrupt()
      break
    case 'search':
      to.openSearch(intent.or)
      break
    case 'talk':
      if (intent.down) to.talkStart()
      else to.talkStop()
      break
    case 'quit':
      to.quit()
      break
    case 'type':
      to.typeInto(intent.data, intent.pasted)
      break
    case 'say': {
      // A command is carried out here; anything else is a sentence for Tade —
      // the rule `Keyboard.submit` has always had.
      const said = intent.said.trim()
      if (said === '') break
      if (said.startsWith('/')) to.act(said)
      else to.say(said)
      break
    }
    case 'panel':
      to.applyPanel(intent.outcome)
      break
  }
}
