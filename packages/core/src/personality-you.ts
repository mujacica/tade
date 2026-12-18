import { z } from 'zod'

// The "you" personality: how the person talks, counted out of what they said.
//
// **What it reads** is the journal's `said` lines and nothing else — what the
// person typed to the orchestrator here or said from a device of their own,
// the same lines `namedBy` trusts. Never an agent's terminal, a note (those
// are mostly the orchestrator's own wording), a ticket or anything an agent
// read: the person decided on 2026-12-16 that it learns only from what they
// say to the orchestrator.
//
// **What it keeps is counts, never text.** A profile is a handful of traits —
// how long they write, how directly, in which languages, whether they answer a
// list with a numbered one — and at most a few short phrases. A phrase is the
// only text that survives, and only one that every word of is a common word
// (`COMMON`) and that they used on `PHRASE_MIN_DAYS` different days: names,
// projects, paths and numbers are never common words, and anything specific
// does not recur across days the way a habit does. So the profile is smaller
// and blander than what it was counted from, and could be rebuilt from it at
// any time.
//
// **What it never does**: quote them, speak *as* them, or swear — swearing is
// not even counted, because the person decided no personality swears. And it
// is rendered by code into fixed sentences (`renderYou`), never pasted in as
// prose, because whatever reaches the instructions is the most direct way to
// tell the orchestrator anything.
//
// Pure: lines in, a profile (or how far from one) out.

/** Lines said before there is enough of them to sound like anybody. */
export const YOU_MIN_LINES = 100
/** ...on this many different days, so one long evening is not a person. */
export const YOU_MIN_DAYS = 14
/** How far back it reads, so the profile follows the person as they change. */
export const YOU_WINDOW_DAYS = 90
/** Different days a phrase must be used on to be a habit rather than a subject. */
export const PHRASE_MIN_DAYS = 5
/** At most this many phrases, of at most this many words. */
export const MOST_PHRASES = 8
const PHRASE_WORDS = { least: 2, most: 4 } as const

/** What they dislike in how they are answered, as fixed labels: never their words. */
export const DISLIKES = ['long-answers', 'asking-first', 'repeating'] as const
export type Dislike = (typeof DISLIKES)[number]

/** The languages it can tell apart, by their commonest small words. */
export const YOU_LANGUAGES = ['en', 'bs', 'de'] as const
export type YouLanguage = (typeof YOU_LANGUAGES)[number]

/** A learned profile, as it is kept in the home and shown to the person. */
export const YouProfile = z.strictObject({
  /** When it was counted, ISO. */
  built: z.string(),
  /** How many lines it was counted from, on how many days. */
  lines: z.int().nonnegative(),
  days: z.int().nonnegative(),
  /** How much they write in a line: tight ≤ 12 words, chatty > 40, at the median. */
  length: z.enum(['tight', 'normal', 'chatty']),
  /** 0–3: how seldom they soften what they ask for. */
  directness: z.int().min(0).max(3),
  formality: z.enum(['casual', 'plain']),
  /** The languages they write in, the commonest first. */
  languages: z.array(z.enum(YOU_LANGUAGES)),
  /** Answers several questions at once as "1. … 2. …". */
  numbered: z.boolean(),
  /** How often they hand a decision back: "you decide". */
  delegates: z.enum(['rarely', 'sometimes', 'often']),
  /** Common words they put together, often. */
  phrases: z.array(z.string().regex(/^[a-z']+(?: [a-z']+){1,3}$/)).max(MOST_PHRASES),
  dislikes: z.array(z.enum(DISLIKES)),
})
export type YouProfile = z.infer<typeof YouProfile>

/** Not enough said yet: how much there is, and how much it needs. */
export interface YouShort {
  short: { lines: number; days: number; needs: { lines: number; days: number } }
}

/** One thing the person said, as the journal keeps it. */
export interface SaidLine {
  text: string
  /** ISO. */
  at: string
}

/**
 * The profile those lines make, or how far they are from making one.
 *
 * `now` is taken rather than read, like everything pure here.
 */
export function distilYou(lines: readonly SaidLine[], now: number): YouProfile | YouShort {
  const since = now - YOU_WINDOW_DAYS * 86_400_000
  const kept = lines
    .map((line) => ({ text: line.text.trim(), at: Date.parse(line.at) }))
    .filter((line) => line.text !== '' && Number.isFinite(line.at) && line.at >= since)
  const days = new Set(kept.map((line) => dayOf(line.at)))
  if (kept.length < YOU_MIN_LINES || days.size < YOU_MIN_DAYS) {
    return {
      short: {
        lines: kept.length,
        days: days.size,
        needs: { lines: YOU_MIN_LINES, days: YOU_MIN_DAYS },
      },
    }
  }

  const texts = kept.map((line) => line.text)
  const share = (test: (text: string) => boolean) => texts.filter(test).length / texts.length
  const words = texts.map((text) => wordsOf(text).length).sort((a, b) => a - b)
  const median = words[Math.floor(words.length / 2)] ?? 0
  const hedged = share((text) => HEDGES.test(text))
  const casual = share((text) => /^[a-z]/.test(text) || CONTRACTIONS.test(text))
  const delegated = share((text) => DELEGATING.test(text))

  return {
    built: new Date(now).toISOString(),
    lines: kept.length,
    days: days.size,
    length: median <= 12 ? 'tight' : median <= 40 ? 'normal' : 'chatty',
    directness: hedged < 0.1 ? 3 : hedged < 0.25 ? 2 : hedged < 0.5 ? 1 : 0,
    formality: casual >= 0.3 ? 'casual' : 'plain',
    languages: languagesOf(texts),
    numbered: share((text) => /^\s*1[.)]\s/.test(text) && /\s2[.)]\s/.test(text)) >= 0.03,
    delegates: delegated >= 0.05 ? 'often' : delegated >= 0.01 ? 'sometimes' : 'rarely',
    phrases: phrasesOf(kept),
    dislikes: dislikesOf(kept),
  }
}

/** Whether what was read is a profile rather than a count of how far from one. */
export function isProfile(read: YouProfile | YouShort): read is YouProfile {
  return !('short' in read)
}

/**
 * The profile as the orchestrator is told it: fixed sentences, chosen by the
 * counts, and the phrases inside one of them. Nothing of the person's is
 * pasted in but the phrases, which `YouProfile` holds to common words.
 */
export function renderYou(profile: YouProfile): string {
  const lines = [
    'You sound like the person you talk to, as Tade counted it from what they have said to you. This is how they talk: sound like this. Never quote them, never bring up something they said before as if you remembered it, and never put words in their mouth.',
  ]
  lines.push(
    {
      3: 'They say what they want bare, without softening it, and expect the same back.',
      2: 'They are direct, with the odd softener; be direct back.',
      1: 'They ask politely and often hedge; be plain but not curt.',
      0: 'They are careful and polite in how they ask; match that warmth without padding.',
    }[profile.directness as 0 | 1 | 2 | 3],
  )
  lines.push(
    profile.formality === 'casual'
      ? 'Their register is casual: contractions, no ceremony.'
      : 'Their register is plain and complete sentences.',
  )
  if (profile.length === 'tight') lines.push('They write very little, so say even less than usual.')
  if (profile.length === 'chatty')
    lines.push(
      'They explain themselves fully, so after the finding one line of why is welcome — and no more.',
    )
  const others = profile.languages.filter((one) => one !== 'en')
  if (others.length > 0) {
    const names = others.map((one) => LANGUAGE_NAMES[one]).join(' and ')
    lines.push(
      `They write in English and ${names}: answer in the language they just used, and never switch on your own.`,
    )
  }
  if (profile.numbered)
    lines.push(
      'They answer several questions at once with a numbered list, so number what you ask them when there is more than one thing.',
    )
  if (profile.delegates === 'often')
    lines.push(
      'They often hand a decision back to you: when you ask one, say which you would pick so "you decide" has an answer.',
    )
  if (profile.phrases.length > 0)
    lines.push(
      `Phrases they use that you may use too, sparingly: ${profile.phrases.map((one) => `"${one}"`).join(', ')}.`,
    )
  for (const dislike of profile.dislikes) lines.push(DISLIKE_SAID[dislike])
  return lines.join(' ')
}

const DISLIKE_SAID: Readonly<Record<Dislike, string>> = {
  'long-answers': 'They have asked for shorter answers: keep the screen part short too.',
  'asking-first':
    'They have told you to stop asking and act: where it is yours to decide, decide and say so.',
  repeating: 'They have objected to being told the same thing twice: say a thing once.',
}

const LANGUAGE_NAMES: Readonly<Record<YouLanguage, string>> = {
  en: 'English',
  bs: 'Bosnian',
  de: 'German',
}

const HEDGES =
  /\b(maybe|perhaps|possibly|might|could you|would you|please|i think|i guess|if possible|not sure)\b/i
const CONTRACTIONS = /\b\w+'(s|t|re|ll|ve|d|m)\b/i
const DELEGATING =
  /\b(you decide|your call|up to you|decide (it )?yourself|whatever you think|you choose|your choice)\b/i

/** What a correction about how it answers looks like, and the label it is kept as. */
const CORRECTIONS: readonly (readonly [Dislike, RegExp])[] = [
  ['long-answers', /\b(too long|shorter|tl;?dr|fewer words|less text|too much text)\b/i],
  ['asking-first', /\b(just do it|stop asking|don'?t ask( me)?|no need to ask)\b/i],
  ['repeating', /\b(stop repeating|you already said|you said that already|said that before)\b/i],
]

/** A label is kept only when it was said on this many days: one bad afternoon is not a dislike. */
const DISLIKE_MIN_DAYS = 3

function dislikesOf(lines: readonly { text: string; at: number }[]): Dislike[] {
  return CORRECTIONS.filter(([, test]) => {
    const days = new Set(lines.filter((line) => test.test(line.text)).map((line) => dayOf(line.at)))
    return days.size >= DISLIKE_MIN_DAYS
  }).map(([label]) => label)
}

/** Small words only a line in that language is full of. Two of them make a line that language's. */
const STOP_WORDS: Readonly<Record<YouLanguage, ReadonlySet<string>>> = {
  en: new Set(['the', 'and', 'is', 'it', 'to', 'of', 'that', 'this', 'what', 'with', 'for', 'not']),
  // Not "i", "to" or "sam": English has them too, and a line of English
  // would count twice for Bosnian.
  bs: new Set([
    'je',
    'da',
    'se',
    'na',
    'ne',
    'što',
    'šta',
    'sta',
    'ovo',
    'samo',
    'nije',
    'kako',
    'treba',
    'može',
    'moze',
    'ali',
    'su',
    'jer',
    'ima',
  ]),
  de: new Set([
    'der',
    'die',
    'das',
    'und',
    'ist',
    'nicht',
    'ich',
    'ein',
    'eine',
    'mit',
    'auf',
    'auch',
    'aber',
    'noch',
  ]),
}

/** Lines in a language beyond English needed for it to count as theirs. */
const LANGUAGE_SHARE = 0.05

function languagesOf(texts: readonly string[]): YouLanguage[] {
  const counted = YOU_LANGUAGES.map((language) => {
    const stop = STOP_WORDS[language]
    const lines = texts.filter((text) => {
      // A word shared by two languages ("to") is a vote for neither.
      const own = wordsOf(text).filter(
        (word) =>
          stop.has(word) &&
          YOU_LANGUAGES.every((other) => other === language || !STOP_WORDS[other].has(word)),
      )
      return own.length >= 2
    }).length
    return { language, share: lines / texts.length }
  })
  const kept = counted
    .filter((one) => one.language === 'en' || one.share >= LANGUAGE_SHARE)
    .sort((a, b) => b.share - a.share)
  return kept.map((one) => one.language)
}

/**
 * The phrases that are habits: n-grams of common words used on enough
 * different days. Longest first, and one inside a longer one already kept is
 * the same habit said twice.
 */
function phrasesOf(lines: readonly { text: string; at: number }[]): string[] {
  const daysOf = new Map<string, Set<number>>()
  for (const line of lines) {
    const words = wordsOf(line.text)
    const day = dayOf(line.at)
    for (let size = PHRASE_WORDS.least; size <= PHRASE_WORDS.most; size++) {
      for (let at = 0; at + size <= words.length; at++) {
        const gram = words.slice(at, at + size)
        if (!gram.every((word) => COMMON.has(word))) continue
        // A phrase made only of the smallest words says nothing about anybody.
        if (gram.every((word) => FILLER.has(word))) continue
        const phrase = gram.join(' ')
        const seen = daysOf.get(phrase) ?? new Set<number>()
        seen.add(day)
        daysOf.set(phrase, seen)
      }
    }
  }
  const ranked = [...daysOf.entries()]
    .filter(([, days]) => days.size >= PHRASE_MIN_DAYS)
    .sort(
      ([a, aDays], [b, bDays]) =>
        bDays.size - aDays.size || b.split(' ').length - a.split(' ').length || a.localeCompare(b),
    )
  const kept: string[] = []
  for (const [phrase] of ranked) {
    if (kept.length >= MOST_PHRASES) break
    if (
      kept.some((one) => ` ${one} `.includes(` ${phrase} `) || ` ${phrase} `.includes(` ${one} `))
    )
      continue
    kept.push(phrase)
  }
  return kept
}

function wordsOf(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .split(/[^\p{L}']+/u)
    .map((word) => word.replace(/^'+|'+$/g, ''))
    .filter((word) => word !== '')
}

function dayOf(at: number): number {
  return Math.floor(at / 86_400_000)
}

/** The smallest words: a phrase of only these is no habit of anybody's. */
const FILLER = new Set([
  'a',
  'an',
  'the',
  'and',
  'or',
  'of',
  'to',
  'in',
  'on',
  'at',
  'for',
  'is',
  'it',
  'be',
  'that',
  'this',
  'with',
  'as',
  'by',
  'from',
  'are',
  'was',
  'i',
  'we',
  'you',
  'they',
  'he',
  'she',
  'its',
  'if',
  'so',
  'but',
  'then',
  'there',
  'their',
  'our',
  'my',
  'your',
  'me',
  'us',
  'them',
])

/**
 * The words a phrase may be made of: the commonest of conversation, and no
 * name, number, path or project can be one. A phrase with any other word in it
 * is not kept, which is what holds the profile to habits rather than subjects.
 */
const COMMON = new Set([
  ...FILLER,
  "it's",
  "i'm",
  "don't",
  "doesn't",
  "didn't",
  "can't",
  "won't",
  "isn't",
  "aren't",
  "let's",
  "that's",
  "what's",
  "you're",
  "we're",
  "they're",
  "i've",
  "we've",
  "you've",
  "i'll",
  "we'll",
  'all',
  'also',
  'always',
  'any',
  'anything',
  'again',
  'already',
  'ahead',
  'actually',
  'after',
  'about',
  'ask',
  'away',
  'back',
  'bad',
  'because',
  'been',
  'before',
  'best',
  'better',
  'both',
  'call',
  'can',
  'check',
  'choose',
  'come',
  'could',
  'cool',
  'decide',
  'did',
  'do',
  'does',
  'done',
  'down',
  'each',
  'else',
  'enough',
  'even',
  'every',
  'everything',
  'exactly',
  'fine',
  'first',
  'fix',
  'for',
  'get',
  'give',
  'go',
  'going',
  'good',
  'got',
  'great',
  'had',
  'has',
  'have',
  'here',
  'how',
  'idea',
  'just',
  'keep',
  'know',
  'last',
  'later',
  'leave',
  'less',
  'let',
  'like',
  'look',
  'looks',
  'lot',
  'make',
  'makes',
  'many',
  'maybe',
  'mean',
  'more',
  'most',
  'much',
  'must',
  'need',
  'never',
  'new',
  'next',
  'nice',
  'no',
  'not',
  'nothing',
  'now',
  'ok',
  'okay',
  'once',
  'one',
  'only',
  'other',
  'out',
  'over',
  'perfect',
  'please',
  'pretty',
  'probably',
  'put',
  'quite',
  'really',
  'right',
  'run',
  'same',
  'say',
  'see',
  'seems',
  'sense',
  'should',
  'some',
  'something',
  'sounds',
  'start',
  'still',
  'stop',
  'sure',
  'take',
  'thanks',
  'thank',
  'than',
  'thing',
  'things',
  'think',
  'time',
  'too',
  'try',
  'two',
  'up',
  'use',
  'very',
  'want',
  'way',
  'well',
  'were',
  'what',
  'when',
  'where',
  'which',
  'while',
  'who',
  'why',
  'will',
  'work',
  'works',
  'would',
  'yeah',
  'yes',
  'yet',
  'yourself',
  'whatever',
  'great',
  'still',
  'needs',
  'gonna',
  'wanna',
  'kinda',
  'super',
])
