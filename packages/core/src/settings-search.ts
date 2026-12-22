import type { Setting, SettingGroup } from './settings.ts'
import { findableBy } from './settings-shown.ts'

// The Settings search: every row scored by how many of the typed words it
// answers, best first, rather than all-or-nothing (`settings-redesign.md` §4,
// rule 1). All-or-nothing was why "how long are conversations kept" found
// nothing — no row says "how", "are" or "kept" — and why "opus" could not say
// which rows were set to it: a value was never read.
//
// `settingFound` (`settings-shown.ts`) stays what it was, every word or
// nothing, for a caller that wants an exact answer rather than a ranking.
//
// Pure: no `node:` import, because the away view's page reads it in a browser.

/**
 * Words that say nothing about which setting is meant: a question's grammar
 * and the words every request to a settings page has in it. Dropped before
 * scoring, unless they are all there is.
 */
export const STOP_WORDS: ReadonlySet<string> = new Set([
  'a',
  'about',
  'an',
  'and',
  'any',
  'are',
  'at',
  'be',
  'by',
  'can',
  'change',
  'could',
  'did',
  'do',
  'does',
  'for',
  'from',
  'get',
  'has',
  'have',
  'how',
  'i',
  'in',
  'is',
  'it',
  'its',
  'me',
  'my',
  'of',
  'on',
  'or',
  'our',
  'set',
  'setting',
  'settings',
  'should',
  'so',
  'that',
  'the',
  'there',
  'these',
  'this',
  'those',
  'to',
  'use',
  'want',
  'was',
  'we',
  'were',
  'what',
  'when',
  'where',
  'which',
  'who',
  'why',
  'will',
  'with',
  'would',
  'you',
  'your',
])

/**
 * Phrases that ask about a kind of value no row's words say: "how long" is a
 * row counted in days. Read before the stop words are dropped, since "how" is
 * one. Each becomes the word a row of that kind does say.
 */
const PHRASES: readonly { said: RegExp; means: string }[] = [
  { said: /\bhow long\b/g, means: 'days' },
]

/** Words whose stem is not their prefix, as a settings page would say them. */
const IRREGULAR: Readonly<Record<string, string>> = {
  kept: 'keep',
  ran: 'run',
  sent: 'send',
  spent: 'spend',
  told: 'tell',
}

/** One word as it is looked for: its stem, so "conversations" finds "conversation" and "pushing" "push". */
function stemOf(word: string): string {
  const irregular = IRREGULAR[word]
  if (irregular) return irregular
  // "pushes", "matches", "boxes": the e is the plural's, not the word's.
  if (/(?:sh|ch|x|ss)es$/.test(word)) return word.slice(0, -2)
  // What is left must still be a word: "pushing" is "push", "string" is itself.
  for (const [suffix, least] of [
    ['ing', 4],
    ['ed', 4],
    ['s', 3],
  ] as const) {
    if (suffix === 's' && word.endsWith('ss')) continue
    if (word.endsWith(suffix) && word.length - suffix.length >= least) {
      return word.slice(0, -suffix.length)
    }
  }
  return word
}

/** A word of a search, as typed and as it is looked for. */
export interface SearchWord {
  /** As it was typed, or the word a phrase was read as: what a page says was matched. */
  said: string
  /** What is looked for in a row: its stem, lowercase. */
  stem: string
}

/**
 * What a search looks for: its words, lowercase, phrases read, stop words
 * dropped — unless every word was one, when they are all there is to go on.
 */
export function searchWords(text: string): SearchWord[] {
  let rest = text.toLowerCase()
  const meant: string[] = []
  for (const { said, means } of PHRASES) {
    if (rest.match(said)) meant.push(means)
    rest = rest.replace(said, ' ')
  }
  const typed = rest.split(/[\s,;:!?"“”()]+/).filter(Boolean)
  const kept = typed.filter((word) => !STOP_WORDS.has(word))
  const words = [...(kept.length > 0 || meant.length > 0 ? kept : typed), ...meant]
  const seen = new Set<string>()
  const out: SearchWord[] = []
  for (const said of words) {
    const stem = stemOf(said)
    if (seen.has(stem)) continue
    seen.add(stem)
    out.push({ said, stem })
  }
  return out
}

/**
 * Whether a row's value may be searched. A credential's never is — a search
 * for a few characters of a key would say which row holds it. The same rule
 * as `isCredential` (`@tade/web`), which core cannot import.
 */
function valueSearchable(group: Pick<SettingGroup, 'id'>, setting: Setting): boolean {
  if (group.id === 'credentials') return false
  if (setting.type.kind === 'key') return true
  const leaf = setting.path.split('.').at(-1) ?? ''
  return !/(?:^|_)(?:key|token|secret|password)$/.test(leaf)
}

/**
 * Everything the search reads of a row: what finds it on the page
 * (`findableBy`), what a person says it as (`saidAs`, `saidTogether`), and
 * what it is now — its value, or what happens with none set, and the unit a
 * number is counted in.
 */
export function searchedText(group: SettingGroup, setting: Setting): string {
  const now = valueSearchable(group, setting) ? setting.value || setting.fallback : ''
  const unit = setting.type.kind === 'number' ? (setting.type.unit ?? '') : ''
  return [
    findableBy(group, setting),
    ...(setting.saidAs ?? []),
    ...(setting.saidTogether ?? []).map((all) => all.join(' ')),
    now,
    unit,
  ]
    .join(' ')
    .toLowerCase()
}

/** One row a search found, and why. */
export interface SettingMatch {
  group: SettingGroup
  setting: Setting
  /** How many of the search's words it matched: what it is ranked by. */
  score: number
  /** Those words, as `SearchWord.said`, for a page to say why the row is here. */
  matched: string[]
}

/** How many of `words` a row matches, and which. */
export function settingScore(
  group: SettingGroup,
  setting: Setting,
  words: readonly SearchWord[],
): { score: number; matched: string[] } {
  const text = searchedText(group, setting)
  const matched = words.filter((word) => text.includes(word.stem)).map((word) => word.said)
  return { score: matched.length, matched }
}

/**
 * The rows a search finds, best first; a row in two groups once.
 *
 * Ranked by how many words each matched, ties in the order the groups draw
 * them. What counts as found: with one or two words, a row matching all of
 * them — and where none does, the rows matching most; with more, a row
 * matching at least half, because a question has words no row says. Never
 * nothing while some row matched a word.
 */
export function settingsSearched(groups: readonly SettingGroup[], text: string): SettingMatch[] {
  const words = searchWords(text)
  if (words.length === 0) return []
  const scored: SettingMatch[] = []
  const seen = new Set<string>()
  for (const group of groups) {
    for (const setting of group.settings) {
      if (seen.has(setting.path)) continue
      const { score, matched } = settingScore(group, setting, words)
      if (score === 0) continue
      seen.add(setting.path)
      scored.push({ group, setting, score, matched })
    }
  }
  const best = Math.max(0, ...scored.map((one) => one.score))
  const wanted = words.length <= 2 ? words.length : Math.ceil(words.length / 2)
  const least = Math.max(1, Math.min(best, wanted))
  // A stable sort, so equal scores keep the order the groups draw them in.
  return scored.filter((one) => one.score >= least).sort((a, b) => b.score - a.score)
}
