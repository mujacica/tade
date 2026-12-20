import { execFileSync } from 'node:child_process'
import { globSync, readFileSync } from 'node:fs'
import { type FileCoverage, FLOOR, measure, readCoverage, said } from './coverage-floors.ts'

export const REPORT_NAME = 'coverage-final.json'

export const packageSources = (pkg: string): string => `${pkg}/src/**/*.ts`

/** Read the JSON Vitest writes, and print the same floor failures in CI and related runs. */
export function gate(
  root: string,
  reportPath: string,
  showTable: boolean,
  packages?: ReadonlySet<string>,
): number {
  let raw: string
  try {
    raw = readFileSync(reportPath, 'utf8')
  } catch {
    const hint = packages
      ? ''
      : 'The suite has to run with coverage for there to be one: `pnpm coverage`.\n'
    process.stdout.write(`\nNo coverage report at ${reportPath}.\n${hint}\n`)
    return 1
  }
  const report = JSON.parse(raw) as Record<string, FileCoverage>
  const sources = packages
    ? globSync([...packages].map(packageSources), {
        cwd: root,
        exclude: ['**/*.d.ts', '**/node_modules/**'],
      })
    : execFileSync('git', ['ls-files', '-z', '--', 'packages'], {
        cwd: root,
        encoding: 'utf8',
      })
        .split('\0')
        .filter((path) => path.endsWith('.ts'))
  const read = readCoverage(measure(report, root), new Set(sources), packages)

  if (showTable) {
    const width = Math.max('package'.length, ...read.rows.map((row) => row.pkg.length))
    process.stdout.write(`\n${'package'.padEnd(width)}   lines   floor    files\n`)
    for (const row of read.rows)
      process.stdout.write(
        `${row.pkg.padEnd(width)}  ${said(row.coverage).padStart(6)}  ` +
          `${String(FLOOR[row.pkg] ?? '—').padStart(6)}  ${String(row.files).padStart(7)}\n`,
      )
  }

  if (read.problems.length > 0) {
    process.stdout.write(`\n${read.problems.join('\n\n')}\n\n`)
    return 1
  }
  process.stdout.write(
    `\ncoverage: ${said(read.coverage)}% of ${read.lines.toLocaleString('en-US')} lines, ` +
      (read.rows.length === 1
        ? 'the floor met in 1 package\n'
        : `every floor met in ${read.rows.length} packages\n`),
  )
  return 0
}
