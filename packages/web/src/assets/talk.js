// What the Desk says about the conversation with Tade: what Tade is doing now,
// why there is no box to write in where there is none, and what was typed kept
// while somebody looks at another screen.
//
// - **The box is absent where it could not be used**, with its reason. Three
//   different absences and three different sentences: this surface is not
//   turned on, this device was paired in the clear, or Tade is answering
//   somebody else. A disabled box invites a paragraph and then refuses it.
// - **Tade's own words, never this page's.** What came of a press is the
//   answer's `said`; what the conversation says is the projection's.

import { BRIEF_FOLDS } from './conversation.js'
import { toolNamed } from './glyphs.js'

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
 * What Tade is doing now, in words: the call in flight — *Reading
 * ~/.tade/…/NAMES.md*, *Creating a task* — or its answer being written, or
 * thinking.
 *
 * Out of the conversation's own last lines, so it is nothing the page guessed: a tool line still going is the call in flight, and
 * its `brief` (the arguments the window draws beside it) says which — whole,
 * because the status line wraps. A command of many lines is the verb alone
 * here, and the command whole under it (`doingBlock`).
 */
export function doingOf(lines, talk = null) {
  const last = lines.at(-1)
  const whose = talk?.whose === 'you' ? ' for you, at the machine' : ''
  if (last?.kind === 'tool' && last.outcome === 'running') {
    const brief = doingBlock(lines) === '' ? (last.call?.brief ?? null) : null
    return `${callDoing(last.tool, brief)}…${whose}`
  }
  if ((last?.kind === 'reply' || last?.kind === 'own') && last.streaming === true) {
    return `Writing its answer…${whose}`
  }
  return `Thinking…${whose}`
}

/**
 * Everything the call in flight was handed, where it is too much for a status
 * line — an argument of many lines (a script, a heredoc, a file's contents) or
 * a brief longer than a call's row folds at — or empty: what the box under the
 * spinner shows, whole, as the machine wrote it (`inputText`: a line per
 * argument, one of many lines as its name on a line of its own, then them).
 */
export function doingBlock(lines) {
  const last = lines.at(-1)
  if (last?.kind !== 'tool' || last.outcome !== 'running') return ''
  const input = last.call?.input?.words
  if (typeof input !== 'string' || input === '') return ''
  const many = input.split('\n').some((line) => /^[\w.-]+:$/.test(line))
  return many || (last.call?.brief ?? '').length > BRIEF_FOLDS ? input : ''
}

/**
 * A call in flight as what it is doing: a verb for the kinds of tool every
 * harness has, and Tade's own in its own words, with what it was handed —
 * whole. Where nothing is known of it, its name: *Using deps check*.
 */
export function callDoing(tool, brief) {
  const name = toolNamed(tool)
  const what = briefSaid(brief)
  for (const [shape, verb, names] of DOING) {
    if (!shape.test(name)) continue
    return names && what !== '' ? `${verb} ${what}` : verb
  }
  return `Using ${name}`
}

/** The verbs, by the name a tool reads as: what it does, and whether its brief says on what. */
const DOING = [
  [/^(read|view|cat|open)\b/i, 'Reading', true],
  [/^(write|create file)\b/i, 'Writing', true],
  [/^(edit|multi ?edit|apply ?patch|str replace)/i, 'Editing', true],
  [/^(bash|shell|exec|run|command|terminal run)\b/i, 'Running', true],
  [/^(grep|glob|search|find|ls|list)\b/i, 'Searching', true],
  [/^web ?fetch|^fetch\b/i, 'Fetching', true],
  [/^web ?search/i, 'Searching the web for', true],
  [/^task create\b|^run start\b|^start\b/i, 'Creating a task', false],
  [/^steer\b/i, 'Steering', true],
  [/^plan\b/i, 'Planning', false],
  [/^proposal decide\b/i, 'Deciding a proposal', false],
  [/^(status|logs|summary|spend)\b/i, 'Looking at the work', false],
  [/^(note|memory remember|remember)\b/i, 'Writing a note', false],
  [/^(approve|deny)\b/i, 'Answering an approval', false],
  [/^(checks run|check)\b/i, 'Running the checks', false],
  [/^agent\b|^task\b/i, 'Starting an agent', false],
]

/** A brief as words: every one of its parts, whole, each with its quotes off. */
function briefSaid(brief) {
  if (typeof brief !== 'string' || brief === '') return ''
  return brief
    .split(' · ')
    .map((part) => part.replace(/^"|"$/g, '').trim())
    .filter((part) => part !== '')
    .join(' · ')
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
