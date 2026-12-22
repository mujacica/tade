// Profiling Tade is never profiling what it starts.
//
// `NODE_OPTIONS='--inspect=127.0.0.1:9339' pnpm run tade` is how the window is
// profiled, and every Node process Tade starts — agents, lanes, terminals, a
// project's checks and their test workers — inherits the environment. Each then
// tried to open an inspector on the same port, and test runs failed on
// "address already in use" and timed out. Node reads `NODE_OPTIONS` once, at
// startup, so by the time `bin.ts` runs the window's own inspector or profile
// is already set up, and taking the flags out of `process.env` there takes them
// out of everything started after it, and nothing else. No dependency of its
// own, as `bin.ts` asks of what it imports first.

/** A flag that profiles or debugs the one process it is given to. */
const PROFILING =
  /^--(inspect|inspect-brk|inspect-port|inspect-wait|debug-port|cpu-prof|heap-prof)(-|=|$)/

/** Of those, the ones whose value may be the next word. */
const TAKES_VALUE =
  /^--(inspect-port|debug-port|cpu-prof-(dir|name|interval)|heap-prof-(dir|name|interval))$/

/**
 * `NODE_OPTIONS` less every flag that profiles or opens an inspector, or null
 * where nothing is left. A flag's value written apart (`--inspect-port 9339`,
 * `--cpu-prof-dir d`) goes with it.
 */
export function withoutProfiling(options: string): string | null {
  const words = options.split(/\s+/).filter((word) => word !== '')
  const kept: string[] = []
  for (let at = 0; at < words.length; at++) {
    const word = words[at]!
    if (!PROFILING.test(word)) {
      kept.push(word)
      continue
    }
    // `--x value`: a flag that takes a value and was not given one with `=`.
    const next = words[at + 1]
    if (TAKES_VALUE.test(word) && next !== undefined && !next.startsWith('-')) at++
  }
  return kept.length === 0 ? null : kept.join(' ')
}

/** Take them out of this process's environment, which every child inherits. */
export function stopProfilingLeaking(env: NodeJS.ProcessEnv = process.env): void {
  const options = env.NODE_OPTIONS
  if (options === undefined) return
  const kept = withoutProfiling(options)
  if (kept === null) delete env.NODE_OPTIONS
  else env.NODE_OPTIONS = kept
}
