/**
 * One of Claude Code's JSON lines, read by its top-level `type`, whatever order its keys are in.
 * The type-name check is only a cheap filter, so a megabyte picture line is not parsed; the
 * parsed object decides. A line cut by something printed on the other stream is not a step.
 */
export function typedLineIn(
  line: string,
  types: readonly string[],
): Record<string, unknown> | null {
  if (!types.some((type) => line.includes(`"${type}"`))) return null
  let read: unknown
  try {
    read = JSON.parse(line)
  } catch (err) {
    if (err instanceof SyntaxError) return null
    throw err
  }
  if (read === null || typeof read !== 'object' || Array.isArray(read)) return null
  const said = read as Record<string, unknown>
  return typeof said.type === 'string' && types.includes(said.type) ? said : null
}
