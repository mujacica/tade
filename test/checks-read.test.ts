import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { planFor, readChecks } from '@tade/checks-core'
import { describe, expect, it } from 'vitest'

// Tade's own checks, and the two things that would make them a lie.
//
// One: what `pnpm check` runs is what CI runs, but for the suite, where it runs
// the tests the branch touches: all of it is CI's (`test/one-suite.ts`). The
// workflow is the only list and Tade reads it, so the thing left to hold is the
// shell line — `pnpm check` stays a plain one, because a Tade that is broken
// must still be able to tell you it is broken and a gate that imports the thing
// under test cannot.
//
// Two: the ids are `format`, `types` and `tests`. They are the step names in
// the workflow, they are what `checks_run format` takes, and every run in this
// repository's record is filed under them. A step renamed here is a check
// renamed everywhere, so this test is what makes that a decision rather than an
// accident.

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

describe("Tade's own checks", () => {
  it('are read out of the workflow and the hook, with nothing of Tade’s own', async () => {
    const read = await readChecks({ name: 'tade', root })
    expect(read.source).toBe('CI and hook')
    expect(read.from).toBe('.githooks/pre-commit and .github/workflows/ci.yml')
    // The file that used to define them. Its absence is the change: a project
    // whose CI is readable keeps nothing of Tade's in its repository.
    await expect(readFile(join(root, '.tade/checks.yaml'), 'utf8')).rejects.toThrow()
  })

  it('are called what every run of them is recorded under', async () => {
    const read = await readChecks({ name: 'tade', root })
    expect(read.checks.map((check) => check.id)).toEqual([
      'pre-commit',
      'format',
      'types',
      'tests',
      'coverage',
      'related',
    ])
  })

  it('run the whole suite here though CI splits it into shards', async () => {
    // The trap sharding sets: written into the step's `run:`, the shard would
    // make `tests` a step only the runner can run, and the gate on every
    // laptop a skip. It is in the job's `env:`, as a row of the job's own
    // matrix, so the step reads as the whole suite — and the job that merges
    // the shards reads what another job made, so it is never run here.
    const read = await readChecks({ name: 'tade', root })
    const byId = new Map(read.checks.map((check) => [check.id, check]))
    expect(byId.get('tests')).toMatchObject({
      run: 'pnpm exec node scripts/coverage.ts',
      required: true,
      minutes: 40,
    })
    expect(byId.get('tests')?.skip).toBeUndefined()
    expect(byId.get('coverage')?.required).toBe(false)
    expect(byId.get('coverage')?.skip).toMatch(
      /^it reads what the action actions\/download-artifact@[0-9a-f]{40} brought from another job$/,
    )
  })

  it('have a related run that is the quick look and never the full one', async () => {
    // `pnpm test:related` is what an agent runs before it commits where the
    // full checks are batched. It is read out of package.json like everything
    // else here, never required, and never in the full run — so no rollup can
    // read it passing as the suite passing.
    const read = await readChecks({ name: 'tade', root })
    const related = read.checks.find((check) => check.related)
    expect(related).toMatchObject({ id: 'related', run: 'pnpm run test:related', required: false })
    expect(planFor(read.checks).map((check) => check.id)).toEqual([
      'pre-commit',
      'format',
      'types',
      'tests',
      'coverage',
    ])
    expect(planFor(read.checks, { related: true }).map((check) => check.id)).toEqual([
      'pre-commit',
      'related',
    ])
  })

  it('are what `pnpm check` runs, in that order, with the suite’s place taken by what the branch touches', async () => {
    const read = await readChecks({ name: 'tade', root })
    const scripts = JSON.parse(await readFile(join(root, 'package.json'), 'utf8')) as {
      scripts: Record<string, string>
    }
    // Inside a package script `node_modules/.bin` is on PATH and a bare
    // `biome` works; a check read from a workflow is run through a plain shell
    // and has to say `pnpm exec`. That is the one normalisation allowed.
    const gate = (scripts.scripts.check ?? '')
      .split('&&')
      .map((one) => one.trim())
      .map((one) => (one.startsWith('pnpm exec ') ? one : `pnpm exec ${one}`))
    // What runs here, that is: CI's merge of its shards is drawn and never run.
    const fromCi = read.checks.filter(
      (check) => check.from?.startsWith('.github') && check.skip === undefined,
    )
    expect(fromCi.map((check) => check.run)).toEqual([
      ...gate.slice(0, -1),
      'pnpm exec node scripts/coverage.ts',
    ])
    expect(gate.at(-1)).toBe('pnpm exec node scripts/related.ts --before-push')
  })

  it('give the suite the machine to itself', async () => {
    const read = await readChecks({ name: 'tade', root })
    // Every step of a CI job has the runner to itself, so every check read from
    // one does here too. The suite is why that matters: it spawns real git and
    // PTY processes with short timeouts, and anything beside it starves them.
    expect(read.checks.find((check) => check.id === 'tests')?.alone).toBe(true)
  })

  it('leave the release workflow alone, and say that they did', async () => {
    const read = await readChecks({ name: 'tade', root })
    // The whole of why reading CI is safe enough to be the definition: a
    // release is told from a gate by its trigger, which the file states, and
    // what was not read is named rather than dropped.
    expect(read.problems).toContain(
      '.github/workflows/release.yml was not read: it runs on a tag, which is a release and not a gate',
    )
    expect(read.checks.map((check) => check.from ?? '').join(' ')).not.toContain('release.yml')
  })

  it('do not read what only the runner can do', async () => {
    const read = await readChecks({ name: 'tade', root })
    const said = read.problems.join('\n')
    // Pinned by commit (`release.test.ts`), so named by it.
    expect(said).toMatch(/actions\/checkout@[0-9a-f]{40}/)
    expect(said).toContain('prepares the machine rather than checking the code')
    expect(read.checks.map((check) => check.id)).not.toContain('tmux')
    expect(read.checks.map((check) => check.id)).not.toContain('restic')
  })
})
