import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

// A harness's own record of one agent's work, put where that harness would
// have written it, in two goes: what a harness's conformance hands over
// (`HarnessConformanceOptions.worked`).

/** A fixture transcript, as its lines. */
export function transcript(name: string): string[] {
  const file = join(import.meta.dirname, 'transcripts', name)
  return readFileSync(file, 'utf8').trimEnd().split('\n')
}

/** Write all but the last `later` lines, and the rest when asked for more. */
export function worked(
  file: string,
  lines: readonly string[],
  later: number,
): { grow(): Promise<void> } {
  mkdirSync(dirname(file), { recursive: true })
  const held = lines.length - later
  writeFileSync(
    file,
    lines
      .slice(0, held)
      .map((line) => `${line}\n`)
      .join(''),
  )
  return {
    async grow() {
      appendFileSync(
        file,
        lines
          .slice(held)
          .map((line) => `${line}\n`)
          .join(''),
      )
    },
  }
}
