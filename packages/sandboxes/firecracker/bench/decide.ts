import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

// The verdict of the Firecracker bench, against the rule the gVisor spike
// wrote before any number came in (decision 3): **Firecracker becomes the
// default sandbox on KVM nodes only if Tade's suite runs at most 1.5× runc and
// the six tests that fail only under gVisor pass.** Otherwise gVisor stays the
// default and Firecracker stays an option.
//
// runc is the one measured in the same window, held to the VM's shape
// (`runc-4cpu`), so the ratio is of two runs on the same day with the same
// CPUs. "Pass" for the six is read from vitest's own report: no failure under
// Firecracker in the three files they are in, beyond what failed under that
// runc too. A run whose report is missing is not a pass: the verdict is then
// that it cannot tell.
//
//   node decide.ts /var/tmp/tade-firecracker-bench

/** The most the suite may take under Firecracker, as a multiple of runc's. */
export const MOST = 1.5

/** The files the six tests that fail only under gVisor are in (the spike's results). */
export const SIX_IN = [
  'packages/workbench/test/priority.test.ts',
  'packages/drivers/tmux/test/conformance.test.ts',
  'packages/app/test/wire/keyboard.test.ts',
] as const

/**
 * The exit codes of a suite that ran to its end: vitest's 0, and its 1 where
 * a test failed. Which tests failed is the six's question, read from the
 * report; the time is the time. In containers some always fail (`own-home`,
 * the wire tests at four CPUs), so every suite of the spike's and of this
 * bench's first run exited 1, and counting only 0 left nothing to compare.
 * `timeout`'s 124 and a kill's 137 are a suite that did not finish.
 */
export const FINISHED: readonly number[] = [0, 1]

export interface Row {
  runtime: string
  rep: number
  step: string
  seconds: number
  rc: number
}

/** The tests that failed in one run, as `file > name`, from its vitest.json; null where it has none. */
export type Failed = ReadonlySet<string> | null

export interface Verdict {
  /** Median suite seconds by runtime. */
  suite: Record<string, number>
  ratio: number | null
  /** Tests in `SIX_IN` failing under Firecracker and not under the reference. */
  six: string[] | null
  default: 'firecracker' | 'gvisor' | 'cannot tell'
  why: string[]
}

const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2
    ? (sorted[mid] as number)
    : ((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2
}

/** Pure: the rows of results.jsonl and each run's failures, by runtime. */
export function decide(
  rows: readonly Row[],
  failures: Readonly<Record<string, readonly Failed[]>>,
  reference = 'runc-4cpu',
): Verdict {
  const suite: Record<string, number> = {}
  for (const runtime of new Set(rows.map((row) => row.runtime))) {
    const runs = rows.filter(
      (row) => row.runtime === runtime && row.step === 'suite' && FINISHED.includes(row.rc),
    )
    if (runs.length > 0) suite[runtime] = median(runs.map((row) => row.seconds))
  }
  const why: string[] = []
  const fc = suite.firecracker
  const ref = suite[reference]
  const ratio = fc !== undefined && ref !== undefined ? fc / ref : null
  if (ratio === null)
    why.push(`there is no finished suite under ${fc === undefined ? 'firecracker' : reference}`)
  else
    why.push(
      `the suite took ${fc?.toFixed(1)} s under Firecracker and ${ref?.toFixed(1)} s under ${reference}: ${ratio.toFixed(2)}×, ${ratio <= MOST ? 'within' : 'past'} ${MOST}×`,
    )
  const fcRuns = failures.firecracker ?? []
  const refRuns = failures[reference] ?? []
  let six: string[] | null = null
  if (
    fcRuns.length === 0 ||
    fcRuns.some((one) => one === null) ||
    refRuns.every((one) => one === null)
  ) {
    why.push('a run has no vitest report, so whether the six pass cannot be read')
  } else {
    const alsoRef = new Set(refRuns.flatMap((one) => [...(one ?? [])]))
    six = [
      ...new Set(
        fcRuns.flatMap((one) =>
          [...(one ?? [])].filter(
            (test) => SIX_IN.some((file) => test.startsWith(`${file} > `)) && !alsoRef.has(test),
          ),
        ),
      ),
    ].sort()
    why.push(
      six.length === 0
        ? 'the six tests that fail under gVisor pass'
        : `these fail under Firecracker: ${six.join('; ')}`,
    )
  }
  const verdict =
    ratio === null || six === null
      ? 'cannot tell'
      : ratio <= MOST && six.length === 0
        ? 'firecracker'
        : 'gvisor'
  return { suite, ratio, six, default: verdict, why }
}

interface VitestReport {
  testResults?: Array<{
    name: string
    assertionResults?: Array<{ fullName: string; status: string }>
  }>
}

/** A run's failures out of its vitest.json, its file names made relative to the repository. */
export function failedIn(report: VitestReport): Set<string> {
  const failed = new Set<string>()
  for (const file of report.testResults ?? []) {
    const at = file.name.indexOf('packages/')
    const name = at >= 0 ? file.name.slice(at) : file.name
    for (const test of file.assertionResults ?? []) {
      if (test.status === 'failed') failed.add(`${name} > ${test.fullName}`)
    }
  }
  return failed
}

function read(out: string): Verdict {
  const rows = readFileSync(join(out, 'results.jsonl'), 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line) as Row)
  const failures: Record<string, Failed[]> = {}
  for (const run of readdirSync(join(out, 'runs'))) {
    const runtime = run.replace(/-rootfs-\d+$/, '')
    const report = join(out, 'runs', run, 'vitest.json')
    failures[runtime] ??= []
    failures[runtime].push(
      existsSync(report)
        ? failedIn(JSON.parse(readFileSync(report, 'utf8')) as VitestReport)
        : null,
    )
  }
  return decide(rows, failures)
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop() ?? '\0')) {
  const verdict = read(process.argv[2] ?? '/var/tmp/tade-firecracker-bench')
  for (const [runtime, seconds] of Object.entries(verdict.suite))
    console.log(`suite under ${runtime}: ${seconds.toFixed(1)} s`)
  for (const line of verdict.why) console.log(`- ${line}`)
  console.log(
    verdict.default === 'firecracker'
      ? 'Firecracker becomes the default sandbox on KVM nodes.'
      : verdict.default === 'gvisor'
        ? 'gVisor stays the default; Firecracker stays an option.'
        : 'The bench cannot say yet: see above.',
  )
  process.exitCode = verdict.default === 'cannot tell' ? 2 : 0
}
