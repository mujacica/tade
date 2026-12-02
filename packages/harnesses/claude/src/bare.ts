import { open } from 'node:fs/promises'
import { isBehind } from '@tade/core'
import { READ_CHUNK } from '@tade/core/file-lines'

// A Claude Code whose `-p` runs bare: it never reads the plan sign-in, and
// loads no hooks, no CLAUDE.md and none of the person's own tool servers.
//
// Claude Code's page (https://code.claude.com/docs/en/headless, read 2
// December 2026) says `--bare` "will become the default for `-p` in a future
// release", gives no date, and names nothing that turns it off. 2.1.326 has no
// such option either. So nothing here goes by a version: an option is passed
// only where `--help` lists it, and a bare run is known by how it starts.

const BARE = '--bare'

/**
 * What turns bare off on this Claude Code's line: `--no-bare`, or a `--bare`
 * that takes `off` or `false`. Empty where it offers neither, because Claude
 * Code refuses an option it does not know and never starts.
 */
export function notBare(options: ReadonlyMap<string, string> | null): string[] {
  if (!options) return []
  if (options.has('--no-bare')) return ['--no-bare']
  const about = options.get(BARE) ?? ''
  if (!/^--bare[ =]?[<[]/.test(about)) return []
  // One of the values it lists, never a word of its description.
  const off = /[<[|"](off|false)[\]>|"]/.exec(about)?.[1]
  return off ? [`${BARE}=${off}`] : []
}

/** Whether somebody asked for a bare run themselves, on the line or in the environment. */
export function askedBare(args: readonly string[], env: NodeJS.ProcessEnv): boolean {
  return args.includes(BARE) || /^(1|true|yes|on)$/i.test(env.CLAUDE_CODE_SIMPLE ?? '')
}

/** Tools every ordinary run has, and no bare one. `Task` is what `Agent` was called. */
const NEVER_BARE = ['Task', 'Agent', 'Skill', 'Write', 'WebSearch', 'TaskStop']

/**
 * Whether a `system/init` line is a bare run's. It has no word for it: 2.1.326
 * lists `Bash`, `Edit` and `Read` as a bare run's own tools, and over twenty
 * as any other's, `--safe-mode` included. A line with no list says nothing.
 */
export function isBare(init: Record<string, unknown>): boolean {
  const tools = init.tools
  if (!Array.isArray(tools) || !tools.includes('Bash')) return false
  return !NEVER_BARE.some((tool) => tools.includes(tool))
}

/**
 * The newest version older than `version` that answered in this conversation,
 * out of Claude Code's own record, which writes its version on every line. An
 * answer it made up itself — a sign-in error — is not one. Read from the end,
 * because a record is hundreds of megabytes. Null where none did.
 */
export async function lastThatAnswered(file: string, version: string): Promise<string | null> {
  const handle = await open(file, 'r')
  try {
    let end = (await handle.stat()).size
    // What is left of a line cut by the read before this one.
    let rest = Buffer.alloc(0)
    while (end > 0) {
      const from = Math.max(0, end - READ_CHUNK)
      const read = Buffer.alloc(end - from)
      const { bytesRead } = await handle.read(read, 0, read.length, from)
      // It was cut shorter under us: what is there is no longer what was asked for.
      if (bytesRead < read.length) return null
      const bytes = Buffer.concat([read, rest])
      const first = from === 0 ? 0 : bytes.indexOf(10) + 1
      end = from
      if (from > 0 && first === 0) {
        rest = bytes
        continue
      }
      const lines = bytes.toString('utf8', first).split('\n')
      for (let n = lines.length - 1; n >= 0; n--) {
        const said = answeredBy(lines[n] ?? '')
        if (said && isBehind(said, version)) return said
      }
      rest = bytes.subarray(0, first)
    }
    return null
  } finally {
    await handle.close()
  }
}

/** The version that wrote a line, where the line is a model's answer. */
function answeredBy(line: string): string | null {
  if (!line.includes('"assistant"')) return null
  try {
    const entry = JSON.parse(line) as {
      type?: unknown
      version?: unknown
      message?: { model?: unknown }
    } | null
    if (entry?.type !== 'assistant' || typeof entry.version !== 'string') return null
    const model = entry.message?.model
    return typeof model === 'string' && model !== '<synthetic>' ? entry.version : null
  } catch (err) {
    // A half-written last line is what a live record looks like.
    if (err instanceof SyntaxError) return null
    throw err
  }
}

/** What a turn that failed for want of a sign-in ended for, in a bare run. */
export const BARE_NOT_SIGNED_IN =
  'Claude Code ran in bare mode, which does not use your plan sign-in. Signing in again will not help.'

/** What a bare run means and what to do about it, once, where the person reads it. */
export function bareSays(version: string | null, last: string | null, tried: boolean): string {
  return [
    `${version ? `Claude Code ${version}` : 'This Claude Code'} runs \`claude -p\` in bare mode: it does not use your plan sign-in, and it loads no hooks, no CLAUDE.md and none of your own tool servers.`,
    tried
      ? 'Tade asked it to turn bare mode off, and it still ran bare.'
      : 'Tade found no option that turns bare mode off.',
    last
      ? `The last older version that answered in this conversation is ${last}: go back to it.`
      : 'Go back to the version you had before; Tade could not tell which one that was.',
  ].join(' ')
}
