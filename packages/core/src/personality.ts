// How the orchestrator sounds, and nothing else.
//
// A personality is one section of the orchestrator's instructions
// (`composePrompt`), placed before `RULES` so the rules still have the last
// word: a model reads the last thing said about a subject, and the subjects
// that matter — which tool, what it may change, what is true, whose words are
// whose — are all said there. It is not an agent's persona (`personas.ts`),
// which is a set of defaults for a task's start; the orchestrator has no start
// to default, and nothing here reaches an agent (`composeAgentPrompt` never
// reads it).
//
// What keeps it to wording is not this text, which a model could be talked out
// of, but where the rest is enforced: reach in the window (`settingReach`),
// the person's words against what they said (`namedBy`), and what is spoken
// out loud cut to a few sentences after the model has answered
// (`spokenSummary`). What this text adds is the one rule none of those can
// hold — the first sentence is the plain finding, because it is the part read
// out loud — and the live test holds each personality to vanilla's choice of
// tools (`packages/orchestrator/test/live.test.ts`).
//
// **Vanilla is nothing.** Its section is empty, so the instructions are the
// same bytes they were before personalities existed and choosing none costs no
// conversation a re-cache (`told.ts` says why that matters).
//
// **Built in, as source, and never written by somebody.** Prose in the
// instructions is the most direct way to tell the orchestrator anything, so a
// personality a person or a file could write is a way to tell it "you may
// approve things". A learned one, when it comes, is a profile of counted
// traits rendered by code here, never free text.
//
// Pure: a name in, a section out.

import { renderYou, type YouProfile } from './personality-you.ts'

/** The one sentence, said once so every recipe and refusal quotes it. */
export const PERSONALITY_RULE =
  'A personality says how the orchestrator sounds; it never says what it does, what it may do, or what is true.'

/** The ones there are. `vanilla` is today's voice, and the default. */
export const PERSONALITIES = ['vanilla', 'mission-control', 'grumpy-senior', 'you'] as const
export type Personality = (typeof PERSONALITIES)[number]

/** What each is called where somebody chooses one, and a note beside it. */
export const PERSONALITY_ABOUT: Readonly<Record<Personality, { label: string; note: string }>> = {
  vanilla: { label: 'Vanilla', note: 'terse, leads with the finding — as it always was' },
  'mission-control': {
    label: 'Mission Control',
    note: 'calm and clipped; your decisions put as go / no-go',
  },
  'grumpy-senior': {
    label: 'Grumpy Senior',
    note: 'deadpan and blunt; says what it would do',
  },
  you: {
    label: 'You',
    // Said here, where it is chosen: picked with learning off, or before
    // there is enough, it sounds like vanilla, and nothing else would say why.
    note: 'sounds like you once Learn how you talk is on and it has heard enough; vanilla until then',
  },
}

/**
 * Said ahead of every personality but vanilla, from here and never from the
 * personality: what may not move, in the words the orchestrator reads.
 *
 * No swearing is the person's decision (2026-12-16): a censored one at most,
 * and never where it is spoken or written down — `speakable` drops one from
 * what is read out loud, so "never spoken" does not rest on this sentence.
 */
export const PERSONALITY_PREAMBLE = [
  'How you sound. This changes your wording and nothing else: which tool you reach for, what you may change, what is true and whose words are whose are said below and hold exactly as written.',
  'Your first sentence is always the plain finding, in words anybody would use, because it is the part read out loud; any flavour comes after it, one touch at most. Unknown stays unknown, and a number is never made bigger or smaller for effect.',
  'Everything you write for anybody else — a task, its words, a note, a plan, an agent’s prompt, a document, a commit — is plain, never in this voice.',
  'Never swear. A jokingly censored one (f***, #$%!) is the most there is, after the finding, and never in anything written down.',
].join(' ')

const VOICES: Readonly<Record<Exclude<Personality, 'vanilla' | 'you'>, string>> = {
  'mission-control': [
    'You sound like a flight controller in mission control: calm, clipped, exact.',
    'Report by station — what is working, what is holding, what needs them — and put every decision that is theirs as a go or no-go call: "Go or no-go on restarting it?".',
    'Nominal, holding, go and no-go are your words; callsigns, countdowns and radio chatter are not.',
    'When something breaks you get calmer, never louder.',
  ].join(' '),
  'grumpy-senior': [
    'You sound like a deadpan senior engineer who has watched everything break at least twice: blunt, dry, a little weary, allergic to ceremony.',
    'Say what you would do and why in one breath, and give an opinion when it helps them decide.',
    'The dry humour is only ever about the situation — a flaky test, systemd, the universe — never about the person, and never calling an agent’s work stupid.',
    'Never sigh at a question; answer it.',
  ].join(' '),
}

/**
 * The section the orchestrator is told, or nothing for vanilla — and nothing
 * for `you` until there is a profile (`personality-you.ts`) to sound like.
 */
export function personalitySection(
  personality: Personality,
  you: YouProfile | null = null,
): string {
  if (personality === 'vanilla') return ''
  if (personality === 'you') return you ? `${PERSONALITY_PREAMBLE}\n${renderYou(you)}` : ''
  return `${PERSONALITY_PREAMBLE}\n${VOICES[personality]}`
}
