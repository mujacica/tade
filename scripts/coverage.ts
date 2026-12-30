import { spawn } from 'node:child_process'
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gate, REPORT_NAME } from './coverage-report.ts'
import { gently } from './gently.ts'
import { TOOK_RECORD, tookRecord } from './related-aside.ts'
import {
  BLOBS,
  blobName,
  blobSetProblem,
  durationLines,
  type JsonReport,
  SHARD_ENV,
  shardOf,
} from './shards.ts'

// The suite, and then what it left uncovered.
//
//   pnpm coverage            the suite with coverage, then the floors
//   pnpm coverage --table    …and print every package, not just what is wrong
//   pnpm coverage --took     …and, when it passed, write what each test file
//                            took to `scripts/related-took.json`, which is what
//                            a related run weighs by where vitest has no record
//                            of its own (`related-aside.ts`): commit it
//
// And in CI, split (`scripts/shards.ts` says how and why):
//
//   VITEST_SHARD=2/4 node scripts/coverage.ts
//                            one shard, written as a blob; no floors, since a
//                            quarter of the suite measured against whole-repo
//                            floors is red for reasons that are not a change
//   node scripts/coverage.ts --merge <dir>
//                            the shards' blobs merged, every file's duration,
//                            then the floors on the merged coverage (and
//                            `--took` writes the record from the merge)
//
// This is what the `tests` check runs, so coverage is measured wherever the
// gate is: in CI, and here in a run Tade starts or one a person asks for
// (`FULL_ENV`, `test/one-suite.ts`; typed bare it is refused). It costs nothing —
// 111.6s with coverage against 111.8s without, which is noise — so there is no
// version of the suite that is "the one where we also look".
//
// Everything that decides anything is in `coverage-floors.ts`, which has no
// machine under it and is held to its cases by `test/coverage-floors.test.ts`. What is
// here is the running and the printing.

const ROOT = fileURLToPath(new URL('..', import.meta.url))

/** Where the report lands. `coverage/` is already ignored. */
const REPORT = `coverage/${REPORT_NAME}`

const args = process.argv.slice(2)
const showTable = args.includes('--table')
const writeTook = args.includes('--took')
const vitest = fileURLToPath(new URL('../node_modules/vitest/vitest.mjs', import.meta.url))
// `fileURLToPath` and not `.pathname`, which percent-encodes: a checkout in a
// folder with a space in it would look for a report nothing wrote.
const report = fileURLToPath(new URL(`../${REPORT}`, import.meta.url))

/** Run vitest with these arguments, then this with its exit code (1 where a signal ended it). */
function suite(vitestArgs: string[], then: (code: number) => void): void {
  const run = gently({ command: process.execPath, args: [vitest, ...vitestArgs] })
  const child = spawn(run.command, run.args, { cwd: ROOT, stdio: 'inherit' })
  child.on('exit', (code, signal) => then(signal === null ? (code ?? 1) : 1))
}

// Beside the blobs and not in `coverage/`, which a run with coverage empties first.
const durations = join(ROOT, `${BLOBS}-durations.json`)

/**
 * Write the record of what each file took, from a whole suite that passed:
 * a failed run's times are its timeouts. Asked for by `--took` only, because a
 * run that rewrote a committed file would change the tree it was a run about.
 */
function recordTook(read: JsonReport): void {
  if (!writeTook || read.success === false) return
  writeFileSync(join(ROOT, TOOK_RECORD), tookRecord(read, ROOT))
  process.stdout.write(
    `\nWrote what each of ${read.testResults?.length ?? 0} test files took to ${TOOK_RECORD}: commit it, and a related run where vitest has no record weighs by it.\n`,
  )
}

// `--report <path>` gates an existing report instead of running the suite,
// which is how anybody working on these files gets an answer in a second
// rather than in two minutes.
const given = args.indexOf('--report')
const merging = args.indexOf('--merge')
const shard = shardOf(process.env[SHARD_ENV])
if (given >= 0) {
  process.exitCode = gate(ROOT, args[given + 1] ?? REPORT, showTable)
} else if (merging >= 0) {
  const dir = resolve(ROOT, args[merging + 1] ?? BLOBS)
  let problem: string | null
  try {
    problem = blobSetProblem(readdirSync(dir))
  } catch (err) {
    problem = `it could not be read (${(err as NodeJS.ErrnoException).code ?? String(err)}).`
  }
  if (problem) {
    process.stdout.write(`\nNothing merged from ${dir}: ${problem}\n\n`)
    process.exit(1)
  }
  // An earlier merge's report read as this one's would name the wrong times.
  rmSync(durations, { force: true })
  suite(
    [
      `--merge-reports=${dir}`,
      '--coverage.enabled',
      '--reporter=default',
      '--reporter=json',
      `--outputFile.json=${durations}`,
    ],
    (code) => {
      let read: JsonReport | null = null
      try {
        read = JSON.parse(readFileSync(durations, 'utf8')) as JsonReport
      } catch {
        process.stdout.write(`\nNo per-file durations: vitest wrote no report at ${durations}.\n`)
      }
      if (read) process.stdout.write(`\n${durationLines(read, ROOT).join('\n')}\n`)
      // Either saying a test failed is enough: the merge's exit, or its report.
      if (code !== 0 || read?.success === false) process.exit(code || 1)
      if (read) recordTook(read)
      process.exitCode = gate(ROOT, report, showTable)
    },
  )
} else if (typeof shard === 'string') {
  process.stdout.write(`\n${shard}\n\n`)
  process.exit(1)
} else if (shard) {
  if (writeTook)
    process.stdout.write('\nA shard times a quarter of the suite, so --took waits for --merge.\n')
  mkdirSync(join(ROOT, BLOBS), { recursive: true })
  suite(
    [
      'run',
      '--coverage.enabled',
      `--shard=${shard.index}/${shard.total}`,
      '--reporter=default',
      '--reporter=blob',
      `--outputFile.blob=${join(BLOBS, blobName(shard))}`,
    ],
    (code) => process.exit(code),
  )
} else {
  if (writeTook) rmSync(durations, { force: true })
  const timed = writeTook
    ? ['--reporter=default', '--reporter=json', `--outputFile.json=${durations}`]
    : []
  suite(['run', '--coverage.enabled', ...timed], (code) => {
    // A coverage number off a suite that did not pass is a number about which
    // tests ran, so it is not reported at all: the failures above are the news.
    if (code !== 0) process.exit(code)
    if (writeTook) {
      let read: JsonReport | null = null
      try {
        read = JSON.parse(readFileSync(durations, 'utf8')) as JsonReport
      } catch {
        process.stdout.write(
          `\nNo record of what each file took: vitest wrote no report at ${durations}.\n`,
        )
      }
      if (read) recordTook(read)
    }
    process.exitCode = gate(ROOT, report, showTable)
  })
}
