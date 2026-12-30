// A conversation with Tade for the Desk's hand-overs (`hand.js`): it takes every
// message, keeps them in order, and answers what the test tells it to.

import { handsTo } from '../src/assets/next/hand.js'

export function fakeTade() {
  const tade = {
    sent: [] as string[],
    answer: '',
    drafted: [] as string[],
    inbox: [] as Array<readonly string[]>,
    opened: [] as boolean[],
  }
  handsTo({
    on: () => true,
    send(words: string, inbox: readonly string[] = [], open = false) {
      tade.sent.push(words)
      tade.inbox.push(inbox)
      tade.opened.push(open)
      return `k${tade.sent.length}`
    },
    state: () => ({ state: 'sent', said: '', answer: tade.answer, busy: false }),
    draft(words: string) {
      tade.drafted.push(words)
    },
  })
  return tade
}

/** No conversation: what a page has before one, or with talking to Tade off. */
export const noTade = () => handsTo(null)
