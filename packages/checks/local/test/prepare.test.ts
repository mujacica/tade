import { chmodSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { type CheckLog, planFor, readChecks } from '@tade/checks-core'
import { describe, expect, it } from 'vitest'
import { mkrepo, tmp } from '../../../../test/fixtures/mkrepo.ts'
import { CI_WORKFLOW } from '../../../../test/fixtures/workflow.ts'
import { makeLocalRunner } from '../src/index.ts'

// What CI does before a check, done here first.
//
// sentry-blood's shape: a step says where the toolchain goes (`$GITHUB_ENV`),
// `actions/cache` keeps it per pinned commit, a build fills it only when the
// cache missed, and a step puts it on the path for every later one — and
// `blood check` runs `"${BLOOD:-blood}"`. Run without those, every check was
// red with `blood: command not found`, which says nothing about the code.

// The workflow and the build it calls, as files: `fixtures/sentry-blood/`.
const FIXTURE = (name: string): string =>
  readFileSync(new URL(`./fixtures/sentry-blood/${name}`, import.meta.url), 'utf8')

function sentryBlood() {
  const repo = mkrepo()
  repo.commit('ci', {
    [CI_WORKFLOW]: FIXTURE('ci.yml'),
    'vendor.env': 'BLOOD_COMMIT=a7c81d5\n',
    'tools/vendor.sh': FIXTURE('vendor.sh'),
    '.gitignore': 'built.log\n',
  })
  chmodSync(join(repo.root, 'tools/vendor.sh'), 0o755)
  return repo
}

async function runAll(root: string, keep: string): Promise<CheckLog[]> {
  const read = await readChecks({ name: 'sentry-blood', root })
  const plan = planFor(read.checks, {}).filter((check) => !check.skip)
  return [
    ...(await makeLocalRunner({ keep }).run({ name: 'sentry-blood', root }, plan, {
      commit: 'a1b2c3d4',
      by: 'the test',
      signal: new AbortController().signal,
      onRun: () => {},
      onOutput: () => {},
    })),
  ]
}

describe('what CI does before a check', () => {
  it('is read as what the checks need, not as checks of their own', async () => {
    const repo = sentryBlood()
    const read = await readChecks({ name: 'sentry-blood', root: repo.root })
    expect(read.checks.map((check) => check.id)).toEqual(['blood-check', 'blood-test'])
    const steps = read.checks[0]?.prepare ?? []
    expect(steps.map((step) => step.name)).toEqual([
      'actions/checkout@v5',
      'actions/setup-python@v6',
      'Toolchain (Windows)',
      'Pins',
      'Where Blood goes',
      'Signing key',
      'Cache Blood',
      'Build Blood at the pinned fork commit',
      'Put Blood on PATH',
    ])
    const byName = new Map(steps.map((step) => [step.name, step]))
    expect(byName.get('Signing key')?.skip).toBe('it needs a secret, which Tade never holds')
    expect(byName.get('actions/checkout@v5')?.skip).toBe(
      'it is the action actions/checkout@v5, which only the runner can run',
    )
    expect(byName.get('Cache Blood')?.keep).toEqual({
      paths: `\${{ runner.temp }}/blood`,
      key: `blood-\${{ runner.os }}-\${{ steps.pins.outputs.blood }}-v2`,
    })
    // An install that leaves nothing for a later step is still not a check.
    expect(read.problems.join('\n')).toContain('prepares the machine rather than checking the code')
  })

  it('runs them first, hands on their env and PATH, and keeps the cache between runs', async () => {
    const repo = sentryBlood()
    const keep = tmp('tade-prepared-')
    const first = await runAll(repo.root, keep)
    expect(first.map((run) => [run.check, run.state])).toEqual([
      ['blood-check', 'passed'],
      ['blood-test', 'passed'],
    ])
    const check = first[0]?.tail ?? ''
    expect(check).toContain('blood check: ok')
    // Through `$GITHUB_PATH`, not only `$BLOOD`.
    expect(first[1]?.tail).toContain('blood test: ok')
    // What was not done is said, with why.
    expect(check).toContain('Signing key — not run here: it needs a secret, which Tade never holds')
    expect(check).toContain(
      'actions/checkout@v5 — not run here: it is the action actions/checkout@v5, which only the runner can run',
    )
    expect(check).toContain("Toolchain (Windows) — not run: `runner.os == 'Windows'` does not hold")
    expect(check).toContain('nothing kept under blood-')
    // Once a run, not once a check.
    expect(first[1]?.tail).toContain('done earlier in this run')
    expect(readFileSync(join(repo.root, 'built.log'), 'utf8')).toBe('built\n')

    const second = await runAll(repo.root, keep)
    expect(second.map((run) => run.state)).toEqual(['passed', 'passed'])
    expect(second[0]?.tail).toContain('restoring what was kept under blood-')
    expect(second[0]?.tail).toContain('Build Blood at the pinned fork commit — not run')
    expect(readFileSync(join(repo.root, 'built.log'), 'utf8')).toBe('built\n')
  })

  it('fails the check, saying which step, when one of them fails', async () => {
    const repo = sentryBlood()
    repo.commit('broken', { 'tools/vendor.sh': '#!/bin/sh\necho "no cmake" >&2\nexit 3\n' })
    chmodSync(join(repo.root, 'tools/vendor.sh'), 0o755)
    const runs = await runAll(repo.root, tmp('tade-prepared-'))
    expect(runs.map((run) => run.state)).toEqual(['failed', 'failed'])
    expect(runs[0]?.summary).toBe(
      'Build Blood at the pinned fork commit, which CI runs before it, failed here',
    )
    expect(runs[0]?.tail).toContain('no cmake')
  })
})
