// The files answers keeps are JSON lines, append-only, and a write torn by a
// crash leaves one line that does not parse. That line is skipped — the rest
// still reads — and counted, so a reader can say how many it could not; any
// error that is not a line failing to parse is thrown.

/** Each line that parses, and how many did not. */
export function jsonLines(text: string): { values: unknown[]; torn: number } {
  const values: unknown[] = []
  let torn = 0
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue
    try {
      values.push(JSON.parse(line))
    } catch (err) {
      if (!(err instanceof SyntaxError)) throw err
      torn++
    }
  }
  return { values, torn }
}
