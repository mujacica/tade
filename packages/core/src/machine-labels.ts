import { stat } from 'node:fs/promises'
import { LABEL, LABELS_MOST } from './needs.ts'
import { type RunOptions, type RunResult, runProgram } from './run.ts'

export { LABEL, LABELS_MOST }

// What a machine is labelled with, worked out on the machine and never typed:
// its OS, its architecture, and the tools work may need that it has — Xcode,
// Docker, an Android SDK, an NVIDIA GPU. Beside the labels a person sets by
// hand (`tade node --label`), and what the router places work by
// (`router.ts`'s `Want.labels`), so "needs Xcode" can only go to a Mac that
// has it.
//
// **A label is a claim, so only a look that answered yes makes one.** A tool
// that is not there, says no, or could not be asked in time is no label — and
// the last is said (`unsaid`), because "could not look" is not "has not got".
//
// **Spelled so every Tade reads it**: `os-macos`, `arch-arm64`, never
// `os:macos`. A node's report has always refused a label with a colon, and a
// server that refuses one ends the link as malformed.

// `LABEL` and `LABELS_MOST` are `needs.ts`', which is pure, so the queue's
// rule holds a task's needs to the same spelling a machine says its labels in.

/** How long one tool is given to answer. */
export const LABEL_LOOK_MS = 5_000

/** A tool a machine may have, the label having it gives, and how it is asked. */
export interface ToolLabel {
  label: string
  /** What having it means, as a clause. */
  means: string
  /** Only looked for on these platforms, as `process.platform` names them. */
  on?: readonly string[]
  /** What to run; having it is exiting 0, and — where `says` — printing that. */
  command: string
  args: readonly string[]
  says?: RegExp
  /** Environment variables naming a folder that, where it exists, is having it too. */
  dirs?: readonly string[]
}

/** Every tool a machine is labelled by: declared here, so nothing else knows one by name. */
export const TOOL_LABELS: readonly ToolLabel[] = [
  {
    label: 'xcode',
    means: 'Xcode itself, not only the command line tools: what builds and signs an Apple app',
    on: ['darwin'],
    // The command line tools alone answer `xcodebuild` with an error and exit 1.
    command: 'xcodebuild',
    args: ['-version'],
  },
  {
    label: 'docker',
    means: 'the Docker command, whether or not its daemon is up now',
    command: 'docker',
    args: ['--version'],
  },
  {
    label: 'android-sdk',
    means: 'an Android SDK: one ANDROID_HOME or ANDROID_SDK_ROOT names that exists, or adb',
    command: 'adb',
    args: ['version'],
    dirs: ['ANDROID_HOME', 'ANDROID_SDK_ROOT'],
  },
  {
    label: 'gpu',
    // An Apple GPU is every Mac's, and not what work asking for a GPU means.
    means: 'an NVIDIA GPU its driver lists',
    command: 'nvidia-smi',
    args: ['-L'],
    says: /^GPU \d+:/m,
  },
]

/** A platform's label: `os-macos`, `os-linux`. */
export function osLabel(platform: string): string | null {
  const name = platform === 'darwin' ? 'macos' : platform === 'win32' ? 'windows' : platform
  const label = `os-${name}`
  return LABEL.test(label) ? label : null
}

/** An architecture's label: `arch-arm64`, `arch-x64`. */
export function archLabel(arch: string): string | null {
  const label = `arch-${arch}`
  return LABEL.test(label) ? label : null
}

/**
 * The labels a machine says: the ones set by hand first, then the ones worked
 * out on it, each once, only those a report can carry, at most `LABELS_MOST`.
 */
export function labelsTogether(...lists: readonly (readonly string[])[]): string[] {
  const out: string[] = []
  for (const list of lists)
    for (const label of list) if (LABEL.test(label) && !out.includes(label)) out.push(label)
  return out.slice(0, LABELS_MOST)
}

/** How a tool is asked: `runProgram`, unless a test hands its own. */
export type LabelLook = (
  command: string,
  args: readonly string[],
  opts: Pick<RunOptions, 'timeoutMs' | 'env'>,
) => Promise<RunResult>

export interface LabelsOpts {
  platform?: string
  arch?: string
  env?: Readonly<Record<string, string | undefined>>
  look?: LabelLook
  /** Whether a folder is there; a test hands its own. */
  isDir?: (path: string) => Promise<boolean>
  tools?: readonly ToolLabel[]
}

/** What this machine is labelled, and each tool that could not be asked, as a clause. */
export interface LabelsHere {
  labels: string[]
  unsaid: string[]
}

/** Whether a folder is there. Only its absence is no; any other failed look throws, to be said. */
async function isDirHere(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory()
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    if (code === 'ENOENT' || code === 'ENOTDIR') return false
    throw err
  }
}

/** This machine's labels, now. Never throws: every look has a deadline, and one that ran out is said. */
export async function machineLabelsHere(opts: LabelsOpts = {}): Promise<LabelsHere> {
  const platform = opts.platform ?? process.platform
  const env = opts.env ?? process.env
  const look: LabelLook =
    opts.look ?? ((command, args, o) => runProgram(command, args, { ...o, maxBuffer: 64 * 1024 }))
  const isDir = opts.isDir ?? isDirHere
  const unsaid: string[] = []
  const found = await Promise.all(
    (opts.tools ?? TOOL_LABELS).map(async (tool): Promise<string | null> => {
      if (tool.on && !tool.on.includes(platform)) return null
      for (const name of tool.dirs ?? []) {
        const dir = env[name]
        if (!dir) continue
        try {
          if (await isDir(dir)) return tool.label
        } catch (cause) {
          unsaid.push(
            `${tool.label}: the folder $${name} names could not be looked at (${String(cause)})`,
          )
        }
      }
      const ran = await look(tool.command, tool.args, { timeoutMs: LABEL_LOOK_MS, env }).catch(
        (cause: unknown) => {
          unsaid.push(`${tool.label}: ${tool.command} could not be asked (${String(cause)})`)
          return null
        },
      )
      if (ran === null || ran.missing) return null
      if (ran.timedOut) {
        unsaid.push(`${tool.label}: ${tool.command} did not answer in time`)
        return null
      }
      if (ran.code !== 0) return null
      return tool.says && !tool.says.test(ran.stdout) ? null : tool.label
    }),
  )
  const own = [osLabel(platform), archLabel(opts.arch ?? process.arch)]
  return {
    labels: labelsTogether(
      own.filter((one) => one !== null),
      found.filter((one) => one !== null),
    ),
    unsaid,
  }
}

/** How often the labels worked out on a machine are worked out again: tools come and go, slowly. */
export const LABELS_AGAIN_MS = 10 * 60_000

/**
 * The labels worked out on this machine, looked at once and again every
 * `LABELS_AGAIN_MS`, never on every report: a node reports every 10 s, and
 * asking `xcodebuild` that often is a machine kept busy saying it has Xcode.
 * A look already going is shared, and `latest` never waits.
 */
export class OwnLabels {
  private readonly opts: LabelsOpts
  private readonly clock: () => number
  private kept: { at: number; here: LabelsHere } | null = null
  private looking: Promise<LabelsHere> | null = null

  constructor(opts: LabelsOpts = {}, clock: () => number = Date.now) {
    this.opts = opts
    this.clock = clock
  }

  /** The last look, or null before the first has finished; starts one where it is due. Never waits. */
  latest(): LabelsHere | null {
    void this.now()
    return this.kept?.here ?? null
  }

  /** The labels, looked at again where they are due. Never throws. */
  async now(): Promise<LabelsHere> {
    const kept = this.kept
    if (kept !== null && this.clock() - kept.at < LABELS_AGAIN_MS) return kept.here
    this.looking ??= machineLabelsHere(this.opts)
      .then((here) => {
        this.kept = { at: this.clock(), here }
        return here
      })
      .finally(() => {
        this.looking = null
      })
    return this.looking
  }
}
