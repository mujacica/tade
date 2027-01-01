import type { Finding } from './rules.ts'

// What a machine can say of a video: its captions, out of the file beside it,
// and its loudness, out of what ffmpeg measured. Its picture is kept as still
// frames and judged by nobody here: words burnt into one cannot be measured.

export interface Cue {
  from: number
  to: number
  words: string
  settings: string
}

const secondsOf = (said: string): number =>
  said
    .replace(',', '.')
    .split(':')
    .reduce((all, part) => all * 60 + Number(part), 0)

/** The captions of a WebVTT or SubRip file, in order; what is no cue is passed over. */
export function cuesIn(text: string): Cue[] {
  const out: Cue[] = []
  for (const block of text.replace(/\r\n?/g, '\n').split(/\n{2,}/)) {
    const rows = block.split('\n')
    const at = rows.findIndex((row) => row.includes('-->'))
    const timed = /^\s*([\d:.,]+)\s*-->\s*([\d:.,]+)(.*)$/.exec(rows[at] ?? '')
    if (timed === null) continue
    const [, from = '', to = '', settings = ''] = timed
    const words = rows
      .slice(at + 1)
      .join(' ')
      .replace(/<[^>]*>/g, '')
      .replace(/\s+/g, ' ')
      .trim()
    const cue = { from: secondsOf(from), to: secondsOf(to), words, settings: settings.trim() }
    if (words !== '' && Number.isFinite(cue.from) && Number.isFinite(cue.to)) out.push(cue)
  }
  return out
}

/** How fast captions are read, in letters a second, and the least any is up: subtitling's own figures. */
const LETTERS = 20
const LEAST = 0.8

export const clock = (at: number): string =>
  `${Math.floor(at / 60)}:${String(Math.floor(at % 60)).padStart(2, '0')}`

export function judgeCaptions(cues: readonly Cue[]): Finding[] {
  const out: Finding[] = []
  const few = (said: readonly string[]) =>
    `${said.slice(0, 3).join('; ')}${said.length > 3 ? `; and ${said.length - 3} more` : ''}`
  const brief = cues.flatMap((cue) => {
    const needs = Math.max(LEAST, cue.words.length / LETTERS)
    const up = cue.to - cue.from
    return up < needs - 0.05
      ? [
          `“${cue.words.slice(0, 50)}” at ${clock(cue.from)} is up ${up.toFixed(1)} s and needs ${needs.toFixed(1)} s`,
        ]
      : []
  })
  if (brief.length > 0)
    out.push({ rule: 'caption-time', what: `captions too brief to read: ${few(brief)}` })
  const off = cues.filter((cue) =>
    [...cue.settings.matchAll(/\b(?:line|position|size):(-?[\d.]+)%/g)].some(
      ([, said]) => Number(said) < 0 || Number(said) > 100,
    ),
  )
  if (off.length > 0)
    out.push({
      rule: 'caption-place',
      what: `captions placed off the screen: ${few(off.map((cue) => `“${cue.words.slice(0, 50)}” at ${clock(cue.from)}`))}`,
    })
  return out
}

/** How far over the usual a moment is sudden, in LU. Speech stays within about six. */
const SUDDEN = 10
/** Quieter than this is silence, which says nothing of how loud the rest is. */
const SILENT = -50

/**
 * What ffmpeg's `ebur128` said, judged; null where there is no sound in it. Held
 * to the median moment and not the whole's loudness, which a burst drags up with it.
 */
export function judgeLoudness(said: string): Finding[] | null {
  const moments = [...said.matchAll(/\bt:\s*([\d.]+)\s.*?\bM:\s*(-?[\d.]+)/g)]
    .map((one) => ({ at: Number(one[1]), loud: Number(one[2]) }))
    .filter((one) => one.loud > SILENT)
  const usual = moments.map((one) => one.loud).sort((x, y) => x - y)[moments.length >> 1]
  if (usual === undefined) return null
  const sudden: { at: number; over: number }[] = []
  for (const { at, loud } of moments) {
    const over = loud - usual
    if (over < SUDDEN) continue
    const last = sudden.at(-1)
    // One burst is said once, at its start.
    if (last && at - last.at < 3) last.over = Math.max(last.over, over)
    else sudden.push({ at, over })
  }
  if (sudden.length === 0) return []
  return [
    {
      rule: 'loudness',
      what: `suddenly louder than the rest: ${sudden
        .slice(0, 3)
        .map((one) => `by ${Math.round(one.over)} LU at ${clock(one.at)}`)
        .join('; ')}`,
    },
  ]
}
