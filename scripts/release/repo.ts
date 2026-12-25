import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

// What the release scripts all need to know: where this checkout is, what it
// is called on npm, and what each package in it declares.
//
// Nothing here imports `@tade/*`. The root of the workspace has no links to
// its own packages, and a release script that cannot run until `pnpm install`
// has succeeded is a release script that cannot tell you why it failed.

export const ROOT = fileURLToPath(new URL('../../', import.meta.url))

/**
 * The name on npm.
 *
 * Not `tade`, which belongs to somebody else. It is in exactly two places —
 * here, and `tadeRoot` in `packages/workbench/src/programs.ts`, which
 * recognises Tade's own tree by the CLI under it rather than by this name for
 * that reason.
 */
export const PUBLISHED = 'tade-sh'

/** The command the published package installs. Never `tade-sh`. */
export const COMMAND = 'tade'

export interface RootManifest {
  name: string
  version: string
  description: string
  license: string
  engines: Record<string, string>
  repository: { type: string; url: string }
  homepage: string
  bugs: { url: string }
  devDependencies: Record<string, string>
}

/** One workspace package, as it describes itself. */
export interface Manifest {
  /** `packages/mcp/core`, repo-relative and posix. */
  dir: string
  /** `@tade/mcp-core`. */
  name: string
  /** `mcp-core` — what it is called inside the published package. */
  short: string
  exports: Record<string, string>
  dependencies: Record<string, string>
}

export function git(args: string[], opts: { cwd?: string } = {}): string {
  return execFileSync('git', args, {
    cwd: opts.cwd ?? ROOT,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  }).trimEnd()
}

export function rootManifest(): RootManifest {
  return JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as RootManifest
}

/** `https://github.com/owner/repo`, out of the manifest so nothing depends on a remote's name. */
export function repoUrl(root: RootManifest = rootManifest()): string {
  return root.repository.url.replace(/^git\+/, '').replace(/\.git$/, '')
}

/**
 * Every package in the workspace, in a fixed order, read off disk.
 *
 * `pnpm-workspace.yaml` takes a package one deep and two deep, and so does
 * this: a package added tomorrow is in the tarball tomorrow, with no list
 * anywhere to update. `test/` is workspace-linked too and is left out — it is
 * the fixtures the suite builds repositories with, and it ships to nobody.
 */
export function manifests(): Manifest[] {
  const out: Manifest[] = []
  const packages = join(ROOT, 'packages')
  for (const entry of readdirSync(packages, { withFileTypes: true }).sort(byName)) {
    if (!entry.isDirectory()) continue
    const dir = join(packages, entry.name)
    const found = read(`packages/${entry.name}`, dir)
    if (found) {
      out.push(found)
      continue
    }
    for (const nested of readdirSync(dir, { withFileTypes: true }).sort(byName)) {
      if (!nested.isDirectory()) continue
      const deeper = read(`packages/${entry.name}/${nested.name}`, join(dir, nested.name))
      if (deeper) out.push(deeper)
    }
  }
  return out
}

const byName = (a: { name: string }, b: { name: string }): number => (a.name < b.name ? -1 : 1)

function read(dir: string, at: string): Manifest | null {
  let text: string
  try {
    text = readFileSync(join(at, 'package.json'), 'utf8')
  } catch {
    return null
  }
  const parsed = JSON.parse(text) as {
    name: string
    exports?: Record<string, string>
    dependencies?: Record<string, string>
  }
  if (!parsed.name.startsWith('@tade/')) return null
  return {
    dir,
    name: parsed.name,
    short: parsed.name.slice('@tade/'.length),
    exports: parsed.exports ?? {},
    dependencies: parsed.dependencies ?? {},
  }
}

/**
 * Where a green run of the live test left its evidence: in Tade's home, under
 * this project, like every other run record. Not in the checkout — nothing Tade
 * writes is — and the home is worked out here rather than read from
 * `@tade/core` for the reason at the top of this file: a release script that
 * cannot run until `pnpm install` has succeeded cannot tell you why it failed.
 * `TADE_LIVE_HOME` is that home as it was before a test worker moved it
 * (`test/own-home.ts`), so the test writes where the release reads.
 */
export const LIVE = join(
  process.env.TADE_LIVE_HOME ?? process.env.TADE_HOME ?? join(homedir(), '.tade'),
  'projects',
  'tade',
  'live.json',
)

/** The one command that asks a real model to choose from our descriptions. */
export const LIVE_RUN = 'TADE_LIVE=1 pnpm vitest run packages/orchestrator/test/live.test.ts'

/**
 * What is wrong with the live test's evidence for this tree, or `null`.
 *
 * `pnpm check` says nothing about whether a model can pick the right tool from
 * the descriptions we wrote: every other test in the repository tells a fake
 * model which tool to call, so all sixty descriptions could say the same thing
 * and the suite would still be green. The live test is the only one that asks,
 * it costs money, and it is skipped unless somebody asks for it — which is how
 * it came never to have been run at all, over three rewrites of those
 * descriptions.
 *
 * So it is held to what every other run is held to: a run is about a named
 * commit, a run against another commit is not a run against this one, and a
 * check nobody ran is not a check that passed. Pure, and given both the
 * receipt and the commit, because a refusal nobody can test is a refusal
 * nobody finds out is broken.
 */
export function liveTrouble(receipt: string, head: string): string | null {
  let ran: { commit?: unknown }
  try {
    ran = JSON.parse(readFileSync(receipt, 'utf8')) as { commit?: unknown }
  } catch {
    return (
      'the live test has not been run here. It is the only evidence that a model can pick the\n' +
      '  right tool from the descriptions we wrote, and nothing in `pnpm check` asks:\n' +
      `    ${LIVE_RUN}`
    )
  }
  if (ran.commit === head) return null
  return (
    `the live test last passed against ${String(ran.commit).slice(0, 8)}, and HEAD is ${head.slice(0, 8)}.\n` +
    '  The descriptions may have moved under it since:\n' +
    `    ${LIVE_RUN}`
  )
}

/**
 * What uncommitted changes in the checkout mean for a release, out of
 * `git status --porcelain=v1 --untracked-files=no`: `refuse` when one of the
 * files the release itself writes (`writes`) has changes of somebody's, and
 * `told` for the rest, which a release goes out beside.
 *
 * It used to refuse any of them, to keep a release commit from sweeping up
 * somebody else's work — which in a checkout agents share meant a release
 * could not be cut while any agent was mid-change, and 0.6.0 was cut by hand.
 * The commit names its paths (`git commit --only -- CHANGELOG.md package.json`),
 * so nothing else can go in with it, and what publishes is the tag's own tree
 * packed again by the workflow. What still cannot be shared is the two files
 * it overwrites: stamping a version over somebody's half-done package.json
 * would commit their half. Pure, given the porcelain, so the refusal is tested.
 */
export function dirtyTrouble(
  porcelain: string,
  writes: readonly string[],
): { refuse: string | null; told: string | null } {
  const lines = porcelain.split('\n').filter((line) => line !== '')
  const paths = (line: string): string[] =>
    line
      .slice(3)
      .split(' -> ')
      .map((path) => path.replace(/^"(.*)"$/, '$1'))
  const mine = lines.filter((line) => paths(line).some((path) => writes.includes(path)))
  const theirs = lines.filter((line) => !mine.includes(line))
  const listed = (some: string[]): string => some.map((line) => `    ${line}`).join('\n')
  return {
    refuse:
      mine.length === 0
        ? null
        : `${writes.join(' and ')} have changes that are not committed, and a release\n` +
          '  writes over them and commits them:\n' +
          listed(mine),
    told:
      theirs.length === 0
        ? null
        : 'left out of the release commit, which names its paths; the tarball staged here has\n' +
          `  them, and the one published is packed again from the tag:\n${listed(theirs)}`,
  }
}

/**
 * Where a green run of the cloud install test left its evidence (design
 * §10.3, §10.6): beside the live test's, in Tade's home, never the checkout.
 */
export const CLOUD = join(
  process.env.TADE_LIVE_HOME ?? process.env.TADE_HOME ?? join(homedir(), '.tade'),
  'projects',
  'tade',
  'cloud.json',
)

/**
 * Where a release that went out without it says so: one line per release,
 * with the reason a person gave, appended and never rewritten.
 */
export const CLOUD_SKIPPED = join(CLOUD, '..', 'cloud-skipped.jsonl')

/** The one command that borrows a machine and installs Tade Server on it. */
export const CLOUD_RUN = 'pnpm release X.Y.Z --dry-run && HCLOUD_TOKEN=… pnpm cloud-test'

/**
 * What is wrong with the cloud install test's evidence for this tree, or
 * `null`: held to the same rule as the live test's (`liveTrouble`) — a run is
 * about a named commit, and a run that failed is not a receipt. Pure, given
 * the receipt and the commit, so the refusal is tested.
 */
export function cloudTrouble(receipt: string, head: string): string | null {
  let ran: { commit?: unknown; ok?: unknown }
  try {
    ran = JSON.parse(readFileSync(receipt, 'utf8')) as { commit?: unknown; ok?: unknown }
  } catch {
    return (
      'the cloud install test has not been run here. It is the only evidence that the one-line\n' +
      '  install works on a machine nobody has touched, and nothing in `pnpm check` asks:\n' +
      `    ${CLOUD_RUN}`
    )
  }
  if (ran.ok !== true)
    return (
      `the cloud install test last failed (against ${String(ran.commit).slice(0, 8)}); its steps are in ${receipt}:\n` +
      `    ${CLOUD_RUN}`
    )
  if (ran.commit === head) return null
  return (
    `the cloud install test last passed against ${String(ran.commit).slice(0, 8)}, and HEAD is ${head.slice(0, 8)}.\n` +
    '  The install may have moved under it since:\n' +
    `    ${CLOUD_RUN}`
  )
}
