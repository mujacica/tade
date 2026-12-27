import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, posix, relative } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'
import { parse } from 'yaml'
import { parsePersona } from '../packages/core/src/personas.ts'
import { BUILT_IN_PERSONAS, BUILT_IN_TEMPLATES } from '../packages/core/src/templates-builtin.ts'
import { parseTemplate } from '../packages/core/src/templates-store.ts'
// What the desk serves its protocol client as, pointed at the staged file.
import { deskClient } from '../packages/server/src/desk.ts'
// The server's own reader of the browser's files, pointed at the staged tree
// rather than at the checkout — which is the whole of what these two assert.
import { assetFor, readAssets, WORKER_FILE } from '../packages/web/src/assets.ts'
import { shellOf } from '../packages/web/src/installable.ts'
import { changelogFor, NOTES_LIMIT, notesFor } from '../scripts/release/changelog.ts'
import { releaseCommitMessage } from '../scripts/release/release.ts'
import {
  dirtyTrouble,
  LIVE_RUN,
  liveTrouble,
  manifests,
  PUBLISHED,
} from '../scripts/release/repo.ts'
import { exportsFor, notShipped, rewrite, stage } from '../scripts/release/stage.ts'

// What has to be true of the thing a stranger installs.
//
// Everything here is a way the published package could be wrong in a manner
// that shows up only on somebody else's machine — which is the one place
// nobody can debug it, and the one place `pnpm check` never runs. The staging
// asserts most of it itself and throws; this is what makes that run, and holds
// the handful of rules that are about the repository rather than the tarball.

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const where = mkdtempSync(join(tmpdir(), 'tade-stage-'))

afterAll(() => rmSync(where, { recursive: true, force: true }))

// Unsampled is local to Amir's config, never a shipped extension or server.
// These existing lines only explain past bugs; any new mention fails the
// staged-package check below, including one in documentation or the changelog.
const HISTORICAL_UNSAMPLED_LINES = new Set([
  "// format, and Unsampled's deliberate fallback when the error names a method",
  '* `did_what_was_asked` confirmed 0 of 7 in Unsampled and 0 of 6 here, and 0',
  "* And it puts a brokered server's prefix in front of another tool (`mcp_unsampled_jev_review` for",
  '* `jev_review`, beside the offered `mcp_unsampled_meter_get`): the prefix comes off only where some',
  "- A Pi Durable agent's tool called under another offered server's prefix (mcp_unsampled_jev_review) runs the offered tool it names rather than failing tool_unavailable ([`6519590`](https://github.com/mujacica/tade/commit/6519590db22c3a4dfb40b4bb8c4f1adbf670643b))",
])

/** Repo-relative paths of every `.ts` file git tracks under `packages/`. */
function sources(): string[] {
  return execFileSync('git', ['ls-files', '-z', '--', 'packages'], { cwd: ROOT, encoding: 'utf8' })
    .split('\0')
    .filter((path) => path.endsWith('.ts'))
}

describe('the publish directory', () => {
  // `stage` checks itself — no TypeScript left, no second package.json, every
  // `exports` target on disk, every relative path and every `tade-sh/…`
  // specifier answered — and throws a list of what is wrong. Calling it is the
  // test; a green here is every one of those.
  const staged = stage({ out: join(where, 'package'), version: '9.9.9' })
  const manifest = JSON.parse(readFileSync(join(staged.out, 'package.json'), 'utf8')) as {
    name: string
    version: string
    bin: Record<string, string>
    engines: Record<string, string>
    dependencies: Record<string, string>
    scripts?: Record<string, string>
    homepage: string
    repository: { url: string }
    bugs: { url: string }
  }

  it('is one package, under the name that was free on npm', () => {
    expect(manifest.name).toBe('tade-sh')
    expect(manifest.version).toBe('9.9.9')
  })

  it('installs the command people type, which is not that name', () => {
    expect(Object.keys(manifest.bin)).toEqual(['tade'])
  })

  it('says which Node it needs, because it is the Node that strips no types', () => {
    expect(manifest.engines.node).toBe('>=22.19')
  })

  // The three links npm draws are three different claims, and only one of them
  // is about where somebody should be sent to read about Tade. `homepage` was
  // the README's own anchor, so every Homepage click on the npm page landed on
  // the forge; the site is the answer to that, and the forge keeps the two
  // fields that really are about the forge.
  it('sends its homepage to the site and keeps the forge links on the forge', () => {
    expect(manifest.homepage).toBe('https://tade.sh')
    expect(manifest.repository.url).toBe('git+https://github.com/mujacica/tade.git')
    expect(manifest.bugs.url).toBe('https://github.com/mujacica/tade/issues')
  })

  // npm 12, pnpm and bun all hold a dependency's install scripts until
  // somebody approves them, so a script here is a step `npx tade-sh` cannot
  // take. There is none: the two native modules arrive ready-built (`@lydell/
  // node-pty`'s per-platform packages, better-sqlite3's `prebuilds/`).
  // `install-hooks` is `prepare`, which points git at this repository's
  // hooks and which a user's install never runs.
  it('runs nothing on install, so nothing is held and nothing needs approving', () => {
    expect(manifest.scripts).toBeUndefined()
    expect(existsSync(join(staged.out, 'scripts'))).toBe(false)
  })

  it('asks for vitest nowhere: the suites that import it do not ship', () => {
    expect(manifest.dependencies.vitest).toBeUndefined()
    expect(staged.left.some((one) => one.startsWith('vitest'))).toBe(true)
    // A suite's parts stay out with it, by their name and nothing else.
    expect(existsSync(join(staged.out, 'packages/drivers/core/src/conformance-attaching.js'))).toBe(
      false,
    )
    expect(notShipped('conformance-attaching.ts')).toBe(true)
    expect(notShipped('attaching.ts')).toBe(false)
  })

  it('keeps the local-only Unsampled extension and MCP server out of the package', () => {
    const paths = execFileSync('find', [staged.out, '-type', 'f'], { encoding: 'utf8' })
      .split('\n')
      .filter((path) => path !== '')
    expect(paths.filter((path) => /unsampled/i.test(path))).toEqual([])

    const mentioned = paths.flatMap((path) => {
      if (!/\.(?:[cm]?js|json|md|css|html|svg|txt|ya?ml)$/.test(path)) return []
      return readFileSync(path, 'utf8')
        .split('\n')
        .flatMap((line, index) => {
          const said = line.trim()
          return /unsampled/i.test(said) && !HISTORICAL_UNSAMPLED_LINES.has(said)
            ? [`${relative(staged.out, path)}:${index + 1}`]
            : []
        })
    })
    expect(mentioned).toEqual([])
  })

  it('ships the away view’s own files, under the names the page asks for', async () => {
    // `stage` copies what `git ls-files` prints and rewrites `.ts` to `.js`.
    // The away view's files are neither TypeScript nor imported by anything, so
    // nothing else in the staging would notice them going missing — and a
    // tarball whose stylesheet is absent is a page with no styles **everywhere
    // but here**. So this reads the staged tree the way the server does.
    const where = join(staged.out, 'packages/web/src/assets')
    const assets = await readAssets(where)
    expect(assets.size).toBeGreaterThan(5)
    const shell = assetFor('/', assets)
    expect(shell?.path).toBe('next/index.html')

    // Every `src=` and `href=` the shell names, resolved against the **staged**
    // files rather than the checkout's.
    const html = shell?.bytes.toString('utf8') ?? ''
    const named = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((one) => one[1] ?? '')
    expect(named.length).toBeGreaterThanOrEqual(3)
    for (const url of named) expect(assetFor(url, assets), url).not.toBeNull()

    // And every module one of those pulls in through another module, which is
    // in no HTML attribute at all.
    for (const [name, asset] of assets) {
      if (!name.endsWith('.js')) continue
      const text = asset.bytes.toString('utf8')
      for (const found of text.matchAll(/\bfrom\s*['"](\.[^'"]+)['"]/g)) {
        // Resolved against the importing module's own folder, as a browser
        // resolves it: `../dom.js` from `next/boot.js` is `dom.js`.
        const spec = posix.join(posix.dirname(name), found[1] ?? '')
        expect(assetFor(`/assets/${spec}`, assets), `${name} imports ${spec}`).not.toBeNull()
      }
    }
  })

  it('ships the installed shell at the same version this machine serves', async () => {
    // **The drift this is against is invisible on the machine that staged
    // it.** The shell's version is a hash of every file's path and etag, and
    // `/sw.js` carries it; if staging changed one byte of one asset — a
    // rewritten specifier, a text copy of a PNG — the tarball would serve a
    // shell under a version this checkout never had, and the only symptom
    // would be somebody's phone refusing to update or updating for ever.
    const where = join(staged.out, 'packages/web/src/assets')
    const mine = await readAssets()
    const theirs = await readAssets(where)
    expect(shellOf(theirs, { serving: true }).version).toBe(
      shellOf(mine, { serving: true }).version,
    )
    // The worker itself, which nothing imports and no `href` names — so
    // nothing else in this file would notice it going missing.
    expect(theirs.get(WORKER_FILE)?.bytes).toEqual(mine.get(WORKER_FILE)?.bytes)
    // And the icons, byte for byte: a PNG copied as text is a file that is
    // still there, still the right size on a listing, and not an image.
    for (const name of theirs.keys()) {
      if (!name.endsWith('.png')) continue
      expect(theirs.get(name)?.bytes, name).toEqual(mine.get(name)?.bytes)
    }
    expect([...theirs.keys()].filter((name) => name.endsWith('.png')).length).toBeGreaterThan(0)
  })

  it('ships the desk’s protocol client stripped, so an installed server serves it as it is', async () => {
    // The desk serves `@tade/protocol/client` to a browser. From a checkout it
    // strips the `.ts` as it serves it, which prints Node's ExperimentalWarning;
    // an installed server resolves the staged `.js`, stripped here with the
    // same call, and hands it over byte for byte.
    const staged = join(where, 'package/packages/protocol/src/client.js')
    const text = readFileSync(staged, 'utf8')
    expect(text).toContain('export class LinkClient')
    expect(text).not.toMatch(/^import type/m)
    const warned: string[] = []
    const onWarning = (warning: Error) => warned.push(warning.message)
    process.on('warning', onWarning)
    try {
      expect(await deskClient(staged)).toBe(text)
    } finally {
      process.off('warning', onWarning)
    }
    expect(warned.filter((one) => /stripTypeScriptTypes/.test(one))).toEqual([])
    const loaded = await import(`data:text/javascript,${encodeURIComponent(text)}`)
    expect(typeof loaded.LinkClient).toBe('function')
  })

  it('leaves no TypeScript among the files a browser is served', async () => {
    // `stage` renames `.ts` to `.js`, so a `.ts` asset would be served under
    // one name here and another on somebody else's machine — a bug that
    // appears only after publishing.
    const assets = await readAssets(join(staged.out, 'packages/web/src/assets'))
    for (const name of assets.keys()) expect(name.endsWith('.ts'), name).toBe(false)
  })

  it('ships every workflow and persona Tade ships, as source and not as files', async () => {
    // **No `.yaml` of Tade's is read at run time**: the shipped ones are
    // constants in `templates-builtin.ts`, because staging copies only tracked
    // files and renames nothing but `.ts`. So what a stranger's install must
    // find is that module, stripped, holding the same bytes — imported here
    // from the staged tree, which it can be because it imports nothing.
    const at = join(staged.out, 'packages/core/src/templates-builtin.js')
    const theirs = (await import(pathToFileURL(at).href)) as {
      BUILT_IN_TEMPLATES: Record<string, string>
      BUILT_IN_PERSONAS: Record<string, string>
    }
    expect(theirs.BUILT_IN_TEMPLATES).toEqual(BUILT_IN_TEMPLATES)
    expect(theirs.BUILT_IN_PERSONAS).toEqual(BUILT_IN_PERSONAS)
    for (const [name, text] of Object.entries(theirs.BUILT_IN_TEMPLATES)) {
      const read = parseTemplate(name, text)
      expect(read.ok ? [] : read.problems, name).toEqual([])
    }
    for (const [name, text] of Object.entries(theirs.BUILT_IN_PERSONAS)) {
      const read = parsePersona(name, text)
      expect(read.ok ? [] : read.problems, name).toEqual([])
    }
  })

  it('brings the native modules it cannot work without', () => {
    // A beta of a third party's republish of microsoft/node-pty, so pinned
    // to the exact version that was read and passed the drivers' conformance
    // suite on macOS and Linux: a range would be a version nobody read.
    expect(manifest.dependencies['@lydell/node-pty']).toMatch(/^\d+\.\d+\.\d+(-[\w.]+)?$/)
    expect(manifest.dependencies['node-pty']).toBeUndefined()
    expect(manifest.dependencies['better-sqlite3']).toBeDefined()
  })

  // `pnpm release` writes CHANGELOG.md *after* staging, so a tarball built out
  // of the checkout carries the previous release's notes — the dry run's
  // included, and that tarball is the one thing that proves what would go out.
  // Given the text, staging ships it; given nothing, the file on disk stands,
  // which is what the workflow wants, staging from the release commit itself.
  it('ships the changelog the release is generating, not the one still on disk', () => {
    const said = '# Changelog\n\nwhat this release says\n'
    const now = stage({ out: join(where, 'told'), version: '9.9.9', changelog: said })
    expect(readFileSync(join(now.out, 'CHANGELOG.md'), 'utf8')).toBe(said)
    expect(readFileSync(join(ROOT, 'CHANGELOG.md'), 'utf8')).not.toBe(said)
  })

  it('falls back to the changelog in the checkout when it is told none', () => {
    expect(readFileSync(join(staged.out, 'CHANGELOG.md'), 'utf8')).toBe(
      readFileSync(join(ROOT, 'CHANGELOG.md'), 'utf8'),
    )
  })
})

describe('the exports map', () => {
  // The whole of how thirty-eight packages resolve as one. A subpath somebody
  // adds tomorrow is answered because the map is generated from each package's
  // own `exports` — and this is what says so when it is not.
  it('answers every @tade specifier this repository actually writes', () => {
    const map = exportsFor(manifests())
    const keys = Object.keys(map)
    const answered = (subpath: string): boolean =>
      keys.some((key) => {
        if (!key.includes('*')) return key === subpath
        const [before = '', after = ''] = key.split('*')
        return subpath.startsWith(before) && subpath.endsWith(after)
      })
    const missing = new Set<string>()
    for (const path of sources()) {
      const text = readFileSync(join(ROOT, path), 'utf8')
      for (const match of text.matchAll(/['"]@tade\/([^'"]+)['"]/g)) {
        const subpath = `./${match[1]}`
        // The conformance suites are the one thing that does not ship, so the
        // map does not answer for them and must not.
        if (subpath.endsWith('/conformance')) continue
        if (!answered(subpath)) missing.add(`@tade/${match[1]}`)
      }
    }
    expect([...missing]).toEqual([])
  })
})

describe('rewriting a specifier', () => {
  it('sends a sibling package through the published name', () => {
    expect(rewrite("import { x } from '@tade/core'")).toBe(`import { x } from '${PUBLISHED}/core'`)
    expect(rewrite("from '@tade/workbench/events'")).toBe(`from '${PUBLISHED}/workbench/events'`)
  })

  it('takes the extension off a relative path, imports and file names alike', () => {
    expect(rewrite("from './helper.ts'")).toBe("from './helper.js'")
    // Not an import: this is how a harness is told which file to run.
    expect(rewrite("new URL('./hook.ts', import.meta.url)")).toBe(
      "new URL('./hook.js', import.meta.url)",
    )
  })

  it("leaves somebody else's extension.ts alone", () => {
    // `~/.tade/extensions/<one>/extension.ts` is a file a person wrote, is not
    // in this tarball, and is not under node_modules — so Node strips its
    // types the ordinary way and renaming it here would break every one.
    expect(rewrite("join(folder, 'extension.ts')")).toBe("join(folder, 'extension.ts')")
  })

  it('is not fooled by a lane option that only looks like a package', () => {
    expect(rewrite("const LANE_OPTION = '@tade-lane'")).toBe("const LANE_OPTION = '@tade-lane'")
  })
})

const REPO = 'https://github.com/owner/repo'

describe('the changelog', () => {
  const release = {
    version: '0.2.0',
    date: '2026-01-02',
    since: '0.1.0',
    entries: [
      { sha: 'a'.repeat(40), subject: 'A pane that scrolls itself is marked, not barred' },
      { sha: 'b'.repeat(40), subject: 'Fix the thing' },
    ],
  }

  it('says each subject in the words it was written in', () => {
    const text = changelogFor([release], REPO)
    expect(text).toContain('- A pane that scrolls itself is marked, not barred (')
    expect(text).toContain('- Fix the thing (')
  })

  it('invents no conventional-commit prefix for a history that has none', () => {
    expect(changelogFor([release], REPO)).not.toMatch(/^[-*]?\s*(feat|fix|chore|refactor):/m)
  })

  it('links every commit, and the release to the one before it', () => {
    const text = changelogFor([release], REPO)
    expect(text).toContain(`[\`${'a'.repeat(7)}\`](${REPO}/commit/${'a'.repeat(40)})`)
    expect(text).toContain(`## [0.2.0](${REPO}/compare/v0.1.0...v0.2.0) — 2026-01-02`)
  })

  it('links the first release to itself, having nothing to compare it with', () => {
    const first = { ...release, version: '0.1.0', since: null }
    expect(changelogFor([first], REPO)).toContain(`## [0.1.0](${REPO}/releases/tag/v0.1.0)`)
  })

  it('says a first release is everything, instead of listing everything', () => {
    // 0.1.0 went out with 398 bullets on its page, back through the week this
    // was choosing its own name. There is no previous version anybody could
    // be coming from, so there is no difference to describe — and every
    // release after it is a difference and still lists itself.
    const first = { ...release, version: '0.1.0', since: null }
    const notes = notesFor(first, REPO)
    expect(notes).toContain('The first release')
    expect(notes).not.toContain('A pane that scrolls itself')
    expect(notes).not.toContain('/commit/')
    expect(notesFor(release, REPO)).toContain('A pane that scrolls itself')
  })

  it("makes a release's notes out of that release's own section", () => {
    const notes = notesFor(release, REPO)
    expect(notes.startsWith('- A pane that scrolls itself')).toBe(true)
    expect(notes).not.toContain('## ')
    expect(notes).not.toContain('more, every one in')
  })

  it('cuts notes GitHub would refuse, and says how many more and where they are', () => {
    // 0.3.0: 406 commits came to 194,996 characters, and the last step of the
    // release failed with the package already on npm.
    const subject = 'A sentence about a change, as long as the ones this repository writes'.repeat(
      5,
    )
    const entries = Array.from({ length: 406 }, (_, index) => ({
      sha: index.toString(16).padStart(40, '0'),
      subject: `${subject} ${index}`,
    }))
    const big = { ...release, version: '0.3.0', since: '0.2.3', entries }
    expect(changelogFor([big], REPO).length).toBeGreaterThan(NOTES_LIMIT)

    const notes = notesFor(big, REPO)
    expect(notes.length).toBeLessThanOrEqual(NOTES_LIMIT)
    const kept = notes.split('\n').filter((line) => line.startsWith('- ')).length
    expect(kept).toBeGreaterThan(0)
    expect(kept).toBeLessThan(406)
    // Newest first, so what is cut is the oldest.
    expect(notes).toContain(`${subject} 0 (`)
    expect(notes).not.toContain(`${subject} 405 (`)
    expect(notes).toContain(
      `…and ${406 - kept} more, every one in [CHANGELOG.md](${REPO}/blob/v0.3.0/CHANGELOG.md).`,
    )
    expect(notes).toContain(`(${REPO}/compare/v0.2.3...v0.3.0)`)
  })
})

describe('what a contributor gets and a user does not', () => {
  it('keeps the git hooks out of postinstall', () => {
    const root = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as {
      scripts: Record<string, string>
    }
    // `prepare` runs for this repository and for a git install, and never for
    // somebody installing the published package.
    expect(root.scripts.postinstall ?? '').not.toContain('install-hooks')
    expect(root.scripts.prepare).toContain('install-hooks')
  })
})

// The release workflow is YAML and cannot be run here, so what is held is the
// handful of things about it that would be wrong quietly: a gate it no longer
// shares with CI, a script it names that nobody has, a trigger that turns a
// push into a publish, and a token where there should be none.

const RELEASE_PATH = '.github/workflows/release.yml'
const CI_PATH = '.github/workflows/ci.yml'

interface Workflow {
  name: string
  on: Record<string, unknown>
  concurrency: { group: string; 'cancel-in-progress': boolean }
  jobs: Record<
    string,
    {
      uses?: string
      if?: string
      permissions?: Record<string, string>
      steps?: {
        uses?: string
        run?: string
        with?: Record<string, unknown>
        env?: Record<string, string>
      }[]
    }
  >
}

const release = parse(readFileSync(join(ROOT, RELEASE_PATH), 'utf8')) as Workflow

describe('the release workflow', () => {
  it('runs the gate by calling CI, rather than keeping a copy of it', () => {
    // A second description of what this project checks is a second thing to
    // drift. `ci.yml` is the one list — Tade reads it rather than generating
    // it — and this calls that file.
    expect(release.jobs.gate?.uses).toBe('./.github/workflows/ci.yml')
  })

  it('is calling a workflow that can be called', () => {
    // Without `workflow_call` in its triggers, `uses:` above fails at the
    // moment of a release and at no earlier moment.
    const ci = parse(readFileSync(join(ROOT, CI_PATH), 'utf8')) as Workflow
    expect(Object.keys(ci.on)).toContain('workflow_call')
  })

  it('does not queue its own gate behind itself', () => {
    // The gate is `ci.yml` called as a reusable workflow, and a called
    // workflow computes `github.workflow` as the *caller's* name — so ci.yml's
    // own `${{ github.workflow }}-${{ github.ref }}` comes out as
    // `<this workflow's name>-<ref>`. Equal to the caller's group, the gate
    // queues behind the run that is waiting for it: the whole thing fails in
    // two seconds, with no gate job in it and everything after it skipped, and
    // nothing says why. It cost a rehearsal to find and costs a compare to
    // keep — and a rehearsal is the only thing that finds it, because no
    // release has ever been cut when it breaks.
    const ci = parse(readFileSync(join(ROOT, CI_PATH), 'utf8')) as Workflow
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a GitHub Actions expression, matched as the literal text the workflow file holds
    const asCalled = ci.concurrency.group.replaceAll('${{ github.workflow }}', release.name)
    expect(release.concurrency.group).not.toBe(asCalled)
  })

  it('needs no package manager in any job but the gate', () => {
    // Staging reads the workspace off disk and runs `git ls-files`; packing
    // and smoking need nothing installed at all. That is the property that
    // says this repository still has no build step, and `setup-node@v5` broke
    // it by turning its cache on by default: it found the `pnpm-lock.yaml`
    // that `pack`'s checkout brings and failed the release with `Unable to
    // locate executable file: pnpm`. Nothing asked for pnpm there, so nothing
    // may quietly reintroduce it.
    for (const [name, job] of Object.entries(release.jobs)) {
      for (const step of job.steps ?? []) {
        if (!(step.uses ?? '').startsWith('actions/setup-node')) continue
        expect(step.with?.['package-manager-cache'], `${name} setup-node`).toBe(false)
      }
    }
  })

  it('publishes nothing until the gate and the smoke have both passed', () => {
    const publish = release.jobs.publish
    expect(publish?.if).toContain("github.event_name == 'push'")
    const steps = (publish?.steps ?? []).map((step) => step.run ?? '').join('\n')
    expect(steps).toContain('npm publish')
  })

  it('is started by a tag and never by a push to main', () => {
    // The whole of "deliberate": `on.push` names tags and no branches.
    const push = release.on.push as { tags?: string[]; branches?: string[] }
    expect(push.tags).toEqual(['v*'])
    expect(push.branches).toBeUndefined()
  })

  it('runs only code pinned to one commit, in the job that may publish and the gate before it', () => {
    // A tag can be moved by whoever holds the action's repository, and
    // `npm@latest` is whatever was published that morning — each would run
    // beside `id-token: write`, able to publish as this package. A full commit
    // id cannot be moved, and npm is named by its exact version.
    for (const path of [RELEASE_PATH, CI_PATH]) {
      const flow = parse(readFileSync(join(ROOT, path), 'utf8')) as Workflow
      for (const step of Object.values(flow.jobs).flatMap((job) => job.steps ?? [])) {
        if (step.uses && !step.uses.startsWith('./')) {
          expect(step.uses, path).toMatch(/^[\w.-]+\/[\w.-]+@[0-9a-f]{40}$/)
        }
        for (const npm of (step.run ?? '').matchAll(/npm install -g (\S+)/g)) {
          expect(npm[1], path).toMatch(/^npm@\d+\.\d+\.\d+$/)
        }
      }
    }
  })

  it('takes a short-lived token from GitHub and reads no secret of its own', () => {
    // Trusted publishing: npm exchanges this for a token good for one publish
    // of this package from this workflow. A secret read here would be a
    // long-lived credential in a repository that needs none — so the rule is
    // that the file reads no secret at all, rather than not that one.
    expect(release.jobs.publish?.permissions?.['id-token']).toBe('write')
    expect(readFileSync(join(ROOT, RELEASE_PATH), 'utf8')).not.toMatch(/secrets\./)
  })

  it('writes nothing from the event into a shell line', () => {
    // A `run:` block with an expression in it is somebody's text becoming the
    // script. Through the environment it stays an argument.
    const runs = Object.values(release.jobs)
      .flatMap((job) => job.steps ?? [])
      .map((step) => step.run ?? '')
    for (const run of runs) expect(run).not.toMatch(/\$\{\{/)
  })

  it('names only scripts this repository has', () => {
    const runs = Object.values(release.jobs)
      .flatMap((job) => job.steps ?? [])
      .map((step) => step.run ?? '')
      .join('\n')
    const named = [...runs.matchAll(/\bnode (scripts\/[\w/.-]+)/g)].map((match) => match[1] ?? '')
    expect(named.length).toBeGreaterThan(0)
    for (const script of named) expect(existsSync(join(ROOT, script)), script).toBe(true)
  })
})

describe('the release commit message', () => {
  it('names the task running the release', () => {
    expect(releaseCommitMessage('0.6.5', { TADE_TASK_ID: 'tade/release-0-6-5' })).toBe(
      'Release 0.6.5\n\nTade-Task: tade/release-0-6-5',
    )
  })

  it('leaves the trailer off when a person releases by hand', () => {
    expect(releaseCommitMessage('0.6.5', {})).toBe('Release 0.6.5')
  })
})

describe('a release in a checkout agents share', () => {
  const writes = ['CHANGELOG.md', 'package.json']

  it("goes out beside somebody else's uncommitted work, and says what it left out", () => {
    // 0.6.0 had to be cut by hand: another agent had a file changed, and any
    // change at all refused the release, though its commit names its paths.
    const dirty = dirtyTrouble(' M packages/app/package.json\nM  packages/core/src/x.ts', writes)
    expect(dirty.refuse).toBeNull()
    expect(dirty.told).toContain('packages/app/package.json')
    expect(dirty.told).toContain('packages/core/src/x.ts')
  })

  it('refuses when a file it writes over has changes of somebody else', () => {
    const dirty = dirtyTrouble(' M package.json\n M packages/app/package.json', writes)
    expect(dirty.refuse).toContain('package.json')
    expect(dirty.refuse).not.toContain('packages/app')
    expect(dirty.told).toContain('packages/app/package.json')
    expect(dirtyTrouble('R  CHANGELOG.md -> OLD.md', writes).refuse).toContain('CHANGELOG.md')
  })

  it('says nothing about a clean checkout', () => {
    expect(dirtyTrouble('', writes)).toEqual({ refuse: null, told: null })
  })
})

describe('the live test, which a release may not go out without', () => {
  const receipt = join(where, 'live.json')

  it('refuses a release that has no evidence at all', () => {
    // The state this repository was actually in: a test skipped by default,
    // never once run, and nothing anywhere that would have said so.
    const trouble = liveTrouble(join(where, 'nothing.json'), 'a'.repeat(40))
    expect(trouble).toContain('has not been run')
    expect(trouble).toContain(LIVE_RUN)
  })

  it('refuses evidence from another commit, and says which', () => {
    writeFileSync(receipt, JSON.stringify({ commit: 'b'.repeat(40), cases: 13 }))
    const trouble = liveTrouble(receipt, 'a'.repeat(40))
    expect(trouble).toContain('bbbbbbbb')
    expect(trouble).toContain('aaaaaaaa')
    expect(trouble).toContain(LIVE_RUN)
  })

  it('refuses a receipt that will not parse, rather than reading a value out of it', () => {
    writeFileSync(receipt, 'half a file')
    expect(liveTrouble(receipt, 'a'.repeat(40))).toContain('has not been run')
  })

  it('is satisfied only by a green run against this very commit', () => {
    writeFileSync(receipt, JSON.stringify({ commit: 'a'.repeat(40), cases: 13 }))
    expect(liveTrouble(receipt, 'a'.repeat(40))).toBeNull()
  })

  it('names a command that runs the test this repository has', () => {
    const file = LIVE_RUN.split(' ').at(-1) ?? ''
    expect(existsSync(join(ROOT, file))).toBe(true)
    // Gated, so a release is the only thing that pays for it and `pnpm check`
    // never does.
    expect(LIVE_RUN).toContain('TADE_LIVE=1')
    expect(readFileSync(join(ROOT, file), 'utf8')).toContain("process.env.TADE_LIVE === '1'")
  })
})
