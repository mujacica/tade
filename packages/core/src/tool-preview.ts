import { printable } from './printable.ts'
import { errorSaid, parsedJson, tableIn, tableSaid, toolCalled } from './tool-said.ts'

// A tool's answer as the one line under its call in the conversation with the orchestrator: the
// window draws it under the call (`transcript-view.ts` in `@tade/app`), and the away view's page
// is sent the same line with the call's row (`@tade/web`'s `callOf`), so the two read alike.
//
// Pure: text in, text out. No clock, no `node:`.

/** The longest a tool's one-line preview runs before it is cut with `…`. */
export const PREVIEW_MAX = 100

/** The fields that say which thing a result is about, in the order they are shown. */
const IDENTIFYING = ['id', 'task', 'name', 'harness', 'account', 'status'] as const

/**
 * A result as a table, where it is one. Tade's own tools answer lists of
 * records whose shape this file knows, and says by what identifies them
 * (`jsonPreview`); only columns and rows are a table there. Any other tool's
 * list of flat records is a table too.
 */
export function resultTable(text: string, tool: string): ReturnType<typeof tableIn> {
  const found = tableIn(text)
  if (!found || !tool.startsWith('tade_')) return found
  const parsed = parsedJson(text)?.value
  return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? found : null
}

/** A failed call's answer as its one line: the sentence in it a person can act on (`errorSaid`). */
export function failurePreview(result: string): string {
  return printable(errorSaid(result))
}

/**
 * A tool's result as one line under its call. Prose is its first line; JSON is
 * summarised — its first line is a lone `[` or `{` (2026-12-18), which says
 * nothing. A table — columns and rows, or a list of flat records — is how many
 * rows and which columns (`tableSaid`); another array, a count and what its
 * first item is; an object, the fields that identify it; anything else, itself
 * compacted onto one line.
 */
export function resultPreview(result: string, tool: string): string {
  return clippedPreview(resultLine(result, tool))
}

/**
 * `resultPreview` before it is cut to `PREVIEW_MAX`: what somebody who cleans
 * the line first (the away view's `callOf`) reads, so a cut never lands in the
 * middle of something cleaning would have taken out whole.
 */
export function resultLine(result: string, tool: string): string {
  // Split and parsed as it came, then made text: `printable` makes a newline a space.
  const text = result.trim()
  if (text.startsWith('[') || text.startsWith('{')) {
    // Read even where it was cut short: a table's columns are at its start.
    const found = resultTable(text, tool)
    if (found) return printable(tableSaid(found.table, found.cut))
    const parsed = parsedJson(text)
    // Not JSON after all, or cut where nothing reads: the whole of it on one line, never a bracket alone.
    if (!parsed || parsed.cut) return printable(text.replace(/\s+/g, ' '))
    return printable(jsonPreview(parsed.value, tool))
  }
  return printable(text.split('\n').find((line) => line.trim() !== '') ?? '').trim()
}

function jsonPreview(value: unknown, tool: string): string {
  if (Array.isArray(value)) {
    // `run list` counts runs; any other list counts items.
    const words = toolCalled(tool).name.split(' ')
    const noun = words.length > 1 && words.at(-1) === 'list' ? (words[0] ?? 'item') : 'item'
    const count = `${value.length} ${noun}${value.length === 1 ? '' : 's'}`
    if (value.length === 0) return count
    const first = value[0]
    const which =
      typeof first === 'string' || typeof first === 'number'
        ? String(first)
        : (identified(first)[0] ?? '')
    return which ? `${count} · ${which}` : count
  }
  const fields = identified(value)
  return fields.length > 0 ? fields.join(' · ') : JSON.stringify(value)
}

/** The identifying fields' values, leaving out one an earlier one already says. */
function identified(value: unknown): string[] {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return []
  const record = value as Record<string, unknown>
  const out: string[] = []
  for (const key of IDENTIFYING) {
    const field = record[key]
    if (typeof field !== 'string' && typeof field !== 'number') continue
    const shown = String(field).replace(/\s+/g, ' ').trim()
    if (shown && !out.some((said) => said.includes(shown))) out.push(shown)
  }
  return out
}

/** A line cut to `PREVIEW_MAX`, with `…` where it was. */
export function clippedPreview(text: string): string {
  return text.length > PREVIEW_MAX ? `${text.slice(0, PREVIEW_MAX - 1)}…` : text
}
