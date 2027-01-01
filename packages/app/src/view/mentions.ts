import { type Askable, mentionsIn, printable, TADE_SAYS } from '@tade/core/pure'
import { isAction } from '../commands.ts'
import type { Frame, MentionShown } from '../frame.ts'
import type { AppState } from '../model.ts'
import type { Skin } from '../skin.ts'
import { widthOf } from '../width.ts'
import type { MenuRow } from './slash-menu.ts'
import { shortened } from './text.ts'

// The `@` picker on the line: who can be asked in the thread or the channel the line goes to,
// those in the thread first, then orchestrators, then agents at work. Drawn and stepped through
// as the `/` menu is. Somebody who may not answer there is listed with why, and cannot be picked.
//
// It is about the name being typed at the end of the line: an `@` further back is a name already.
//
// Pure, like every region.

/** The `@name` being typed at the end of the line, or null where there is none. */
export function mentionTyped(
  state: Pick<AppState, 'dictation' | 'typingIn' | 'historySearch'>,
): { q: string; from: number } | null {
  const said = state.dictation
  if (said === null || state.historySearch || isAction(said)) return null
  // Only a thread's box, or a channel's, asks anybody by name.
  if (state.typingIn === null) return null
  const found = /(?:^|\s)@([\w./-]*)$/.exec(said)
  if (found === null) return null
  const q = found[1] ?? ''
  const from = said.length - q.length - 1
  // One in code is no mention, wherever it ends.
  if (q !== '' && !mentionsIn(said).some((one) => one.from === from)) return null
  return { q, from }
}

/** The line with the name being typed made the one picked, and room to go on. */
export function withMention(said: string, from: number, one: Pick<Askable, 'says'>): string {
  return `${said.slice(0, from)}@${one.says} `
}

/** Whether the picker has anything to offer the arrows, enter and tab. */
export function picking(mention: MentionShown | undefined): readonly Askable[] {
  return mention?.who ?? []
}

const STATE_WORDS: Readonly<Record<string, string>> = {
  'needs-you': 'asks you',
  gone: 'gone',
  unknown: '',
}

/** The picker's rows, and what to say where it has none. */
export function mentionRows(frame: Pick<Frame, 'mention'>, skin: Skin): MenuRow[] {
  const names = Math.min(
    32,
    Math.max(10, ...picking(frame.mention).map((one) => widthOf(printable(one.says)) + 2)),
  )
  return picking(frame.mention).map((one) => {
    const name = `@${shortened(printable(one.says), names - 1)}`
    const about =
      one.why ??
      (one.kind === 'orchestrator'
        ? [
            'orchestrator',
            // `@tade` is whoever's the channel is, whatever that one is called.
            one.says === TADE_SAYS ? null : `@${TADE_SAYS} too`,
            one.inThread ? 'in this thread' : null,
          ]
            .filter(Boolean)
            .join(' · ')
        : [
            // A thread's own agent is of no project: what it is stands there.
            printable(one.project ?? one.name),
            one.state === null ? null : (STATE_WORDS[one.state] ?? one.state),
            one.inThread && one.project !== null ? 'in this thread' : null,
          ]
            .filter(Boolean)
            .join(' · '))
    const text = `${name}${' '.repeat(Math.max(1, names + 1 - widthOf(name)))}${printable(about)}`
    return { text: one.why === null ? text : skin.hint(text), kind: 'name' }
  })
}

/** What the picker says with nobody in it: still reading, or that nobody here has that name. */
export const mentionEmpty = (mention: MentionShown): string =>
  mention.who === null ? '  reading who is here…' : `  nobody here is called @${mention.q}`
