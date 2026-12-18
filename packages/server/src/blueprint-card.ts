import type { Button } from '@tade/integrations-core'

// A blueprint waiting for its owner's Apply, as a card on a platform that
// talks to the owner alone (Slack's DM, `Integration.tell`) — the same card
// the desk's Inbox draws (`for-you-view.js`), with the same two presses (design
// §14.2). Pure: the words, the buttons and what a press's value names.
//
// **A press is a verb, never a message**: Apply and Dismiss go straight to
// the server's environments with no model in between, and Apply carries the
// `was` the card was drawn against, so a card left standing while the
// blueprint changed is refused in words rather than applying something else.
// **Only the owner's press counts**, read from the platform's own identity
// for whoever pressed (`whoIs`), never from anything written on the card.

/** What every blueprint card's buttons' values begin with. */
export const BLUEPRINT_PRESS = 'blueprint|'

/** The key a card is said under, once per proposal: what keeps a restart from saying it twice. */
export const cardKey = (project: string, id: string) => `blueprint:${project}:${id}`

/** A blueprint card's proposal, as the server's environments have it. */
export interface CardProposal {
  project: string
  id: string
  /** The blueprint proposed, written as the server writes one. */
  text: string
  by: string
  why: string
  /** What the applied blueprint was when the card was drawn (`blueprintRev`). */
  was: string
}

/** Where a slice of a press's value stops: none of these is ever in a project, an id or a `was`. */
const SEP = '|'

/** The card: whose environment, who proposed it and why, the blueprint as code, then Apply and Dismiss. */
export function blueprintCard(one: CardProposal): { text: string; buttons: Button[] } {
  // Each button's value names its verb as well: Slack wants values apart, and a press is known by its value.
  const value = (how: 'apply' | 'dismiss') => [how, one.project, one.id, one.was].join(SEP)
  return {
    text: [
      `*${one.project}* environment, proposed by ${one.by}${one.why ? `: ${one.why}` : ''}`,
      // The blueprint is an agent's words, drawn as code and never read as instruction.
      `\`\`\`\n${one.text.replace(/```/g, "'''").trimEnd()}\n\`\`\``,
      'Applied, it is built once and its tests run; every agent on the project then starts from it.',
    ].join('\n'),
    buttons: [
      {
        action: 'apply',
        label: 'Apply',
        value: `${BLUEPRINT_PRESS}${value('apply')}`,
        style: 'primary',
      },
      { action: 'dismiss', label: 'Dismiss', value: `${BLUEPRINT_PRESS}${value('dismiss')}` },
    ],
  }
}

/** A blueprint card once it is settled, wherever that was: the same message, without its buttons. */
export function settledCard(
  project: string,
  how: 'applied' | 'dismissed',
  by: string | null,
): string {
  return `*${project}* environment: ${how}${by ? ` by ${by}` : ''}.`
}

/** What a press on a blueprint card names; null where its value is not one of the card's. */
export function pressOf(
  action: string,
  value: string,
): { how: 'apply' | 'dismiss'; project: string; id: string; was: string } | null {
  if (!value.startsWith(BLUEPRINT_PRESS)) return null
  const [how, project, id, was, ...more] = value.slice(BLUEPRINT_PRESS.length).split(SEP)
  // The verb is the value's and the button's both: one that disagrees is no press of the card's.
  if ((how !== 'apply' && how !== 'dismiss') || how !== action) return null
  if (!project || !id || was === undefined || more.length > 0) return null
  return { how, project, id, was }
}
