import { execFileSync, spawnSync } from 'node:child_process'
import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { CHANGELOG, changelogFor, notesFor, releases, tags, today } from './changelog.ts'
import {
  CLOUD,
  CLOUD_SKIPPED,
  cloudTrouble,
  dirtyTrouble,
  git,
  LIVE,
  liveTrouble,
  PUBLISHED,
  ROOT,
  repoUrl,
  rootManifest,
} from './repo.ts'
import { stage } from './stage.ts'

// Cutting a release.
//
//   pnpm release 0.2.0 --dry-run    everything but the writing
//   pnpm release 0.2.0              the changelog, the version, the commit, the tag
//   git push origin main --follow-tags
//
// The last line is the deliberate one and is a person's: pushing the tag is
// what starts `.github/workflows/release.yml`, and that is what publishes.
// Nothing here reaches npm, and nothing here pushes.
//
// The dry run is the whole of this except the four writes at the end, and it
// exists because the first publish cannot be taken back. It produces the file
// the changelog would be, the notes the release would carry, the tarball that
// would go up, and — this is the part worth the wait — it installs that
// tarball into a directory of its own and runs the `tade` inside it. A package
// whose `exports` do not answer, or whose stripped JavaScript reaches for a
// file that is not in it, fails there rather than on somebody else's machine.
//
// One thing here is not run but read: the live test. `pnpm check` cannot ask
// whether a model can choose the right tool from our descriptions — every
// other test tells a fake model what to call — and the one test that can costs
// money and needs credentials, so it is a person's to run and this refuses to
// go out without the commit it went green against (`liveTrouble`). The dry run
// says so instead of refusing, because a rehearsal that costs a model call is
// a rehearsal nobody does.
//
// The cloud install test is read the same way (`cloudTrouble`): a machine
// borrowed for half an hour, the one-line install on it, and the receipt of
// the commit it went green against (`scripts/cloud-test/`). Going out without
// it is an act with a reason — `--no-cloud=<why>` — which is written down
// (`CLOUD_SKIPPED`) and said, never a flag that leaves no trace.

const OUT = 'dist'
const SEMVER = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/

interface Options {
  version: string
  dry: boolean
  smoke: boolean
  live: boolean
  /** Why this release goes out without the cloud install test, where it does. */
  noCloud: string | null
}

function parse(argv: readonly string[]): Options | string {
  const args = argv.filter((arg) => arg !== '')
  const version = args.find((arg) => !arg.startsWith('-'))
  if (version === undefined)
    return 'usage: pnpm release <version> [--dry-run] [--no-smoke] [--no-live] [--no-cloud=<why>]'
  if (!SEMVER.test(version)) return `${version} is not a version: 0.2.0, or 0.2.0-rc.1`
  const unknown = args.find(
    (arg) =>
      arg.startsWith('-') &&
      !['--dry-run', '--no-smoke', '--no-live'].includes(arg) &&
      !arg.startsWith('--no-cloud'),
  )
  if (unknown !== undefined) return `unknown option ${unknown}`
  const skip = args.find((arg) => arg.startsWith('--no-cloud'))
  const noCloud = skip === undefined ? null : skip.slice('--no-cloud='.length).trim()
  if (skip !== undefined && (!skip.startsWith('--no-cloud=') || noCloud === ''))
    return '--no-cloud says why: --no-cloud="the cloud account is down", and that is written down'
  return {
    version,
    dry: args.includes('--dry-run'),
    smoke: !args.includes('--no-smoke'),
    live: !args.includes('--no-live'),
    noCloud,
  }
}

/** What would stop this release, each said in full rather than one at a time. */
function refusals(opts: Options): string[] {
  const wrong: string[] = []
  if (tags().includes(`v${opts.version}`)) wrong.push(`v${opts.version} is already a tag here`)
  // The dry run is told rather than refused, and the release is refused: a
  // rehearsal that costs a model call is a rehearsal nobody does, and the dry
  // run is the one part of this that is not optional.
  if (opts.dry) return wrong
  if (opts.live) {
    const trouble = liveTrouble(LIVE, git(['rev-parse', 'HEAD']))
    if (trouble !== null) wrong.push(trouble)
  }
  if (opts.noCloud === null) {
    const trouble = cloudTrouble(CLOUD, git(['rev-parse', 'HEAD']))
    if (trouble !== null) wrong.push(trouble)
  }
  const branch = git(['rev-parse', '--abbrev-ref', 'HEAD'])
  if (branch !== 'main') wrong.push(`on ${branch}, and a release is cut from main`)
  // v1 rather than v2: this is read by somebody, and `1 .M N... 100644 …` is
  // a line nobody can see a path in. Only the two files the release writes
  // refuse it; the rest is somebody else's and is said (`dirtyTrouble`).
  const dirty = dirtyTrouble(git(['status', '--porcelain=v1', '--untracked-files=no']), [
    CHANGELOG,
    'package.json',
  ])
  if (dirty.refuse !== null) wrong.push(dirty.refuse)
  if (dirty.told !== null) say(`Not committed here, and not in the release:\n${dirty.told}\n`)
  // Best effort: a machine with no network still gets to cut a release, it
  // just does not get told that it is behind.
  const fetched = spawnSync('git', ['fetch', '--quiet', 'origin', 'main'], { cwd: ROOT })
  if (fetched.status === 0) {
    const behind = git(['rev-list', '--count', 'HEAD..origin/main'])
    if (behind !== '0') wrong.push(`${behind} commits on origin/main are not here yet`)
  }
  return wrong
}

function say(text: string): void {
  process.stdout.write(`${text}\n`)
}

/**
 * Install the tarball somewhere that has never seen this repository, and run it.
 *
 * `--version` is not a trivial thing to ask of it: the CLI builds its whole
 * command tree at load, so answering at all means every one of the packages
 * resolved through the generated `exports` map. `--help` then draws every
 * command, and `status` is the one that reads git, the journal and the
 * process table.
 */
function smoke(tarball: string, version: string): void {
  const where = mkdtempSync(join(tmpdir(), 'tade-smoke-'))
  try {
    const npm = spawnSync(
      'npm',
      ['install', '--no-audit', '--no-fund', '--silent', '--prefix', where, tarball],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    )
    if (npm.status !== 0) throw new Error(`installing the tarball failed:\n${npm.stderr}`)
    const tade = join(where, 'node_modules', '.bin', 'tade')
    const env = { ...process.env, TADE_HOME: join(where, 'home'), TADE_NO_GH: '1' }
    const ran = (args: string[]): string => {
      const out = spawnSync(tade, args, { encoding: 'utf8', env })
      if (out.status !== 0)
        throw new Error(
          `\`tade ${args.join(' ')}\` from the tarball exited ${out.status}:\n${out.stderr}`,
        )
      return out.stdout
    }
    const said = ran(['--version']).trim()
    if (said !== version) throw new Error(`the installed tade says ${said}, not ${version}`)
    ran(['--help'])
    JSON.parse(ran(['status', '--json']))
    say(`  installed and ran: tade ${said}`)
  } finally {
    rmSync(where, { recursive: true, force: true })
  }
}

export function releaseCommitMessage(
  version: string,
  env: NodeJS.ProcessEnv = process.env,
): string {
  const subject = `Release ${version}`
  const task = env.TADE_TASK_ID
  return task ? `${subject}\n\nTade-Task: ${task}` : subject
}

function main(): number {
  const opts = parse(process.argv.slice(2))
  if (typeof opts === 'string') {
    process.stderr.write(`${opts}\n`)
    return 2
  }
  const wrong = refusals(opts)
  if (wrong.length > 0) {
    process.stderr.write(
      `Not releasing ${opts.version}:\n${wrong.map((one) => `- ${one}`).join('\n')}\n`,
    )
    return 2
  }

  const out = join(ROOT, OUT)
  rmSync(out, { recursive: true, force: true })
  mkdirSync(out, { recursive: true })

  const repo = repoUrl()
  const all = releases({ pending: opts.version, today: today(new Date()) })
  const text = changelogFor(all, repo)
  const notes = notesFor(
    all[0] ?? { version: opts.version, date: '', since: null, entries: [] },
    repo,
  )
  writeFileSync(join(out, 'notes.md'), notes)
  writeFileSync(join(out, opts.dry ? 'CHANGELOG.md' : 'seen.md'), text)
  const entries = (all[0]?.entries ?? []).length
  say(`${PUBLISHED} ${opts.version} — ${entries} commits since ${all[0]?.since ?? 'the beginning'}`)

  const staged = stage({ out: join(OUT, 'package'), version: opts.version, changelog: text })
  for (const one of staged.left) say(`  left out: ${one}`)
  execFileSync('npm', ['pack', '--silent', '--pack-destination', out], {
    cwd: staged.out,
    encoding: 'utf8',
  })
  const tarball = join(out, `${PUBLISHED}-${opts.version}.tgz`)
  say(`  ${staged.files} files, ${Object.keys(staged.dependencies).length} dependencies`)
  say(`  ${relative(ROOT, tarball)}`)

  if (opts.smoke) smoke(tarball, opts.version)

  if (opts.dry) {
    const trouble = liveTrouble(LIVE, git(['rev-parse', 'HEAD']))
    say('')
    if (trouble === null) say('  the live test has passed against this commit')
    else say(`  ${trouble}`)
    const cloud = cloudTrouble(CLOUD, git(['rev-parse', 'HEAD']))
    if (cloud === null) say('  the cloud install test has passed against this commit')
    else say(`  ${cloud}`)
    say('')
    say('Nothing was written outside dist/ and nothing was published. What a release would do:')
    say(`  ${CHANGELOG}   ${text.split('\n').length - 1} lines, in dist/CHANGELOG.md`)
    say(`  package.json   version ${rootManifest().version} -> ${opts.version}`)
    say(`  commit         Release ${opts.version}`)
    say(`  tag            v${opts.version}`)
    return 0
  }

  if (opts.noCloud !== null) {
    mkdirSync(dirname(CLOUD_SKIPPED), { recursive: true })
    appendFileSync(
      CLOUD_SKIPPED,
      `${JSON.stringify({ version: opts.version, commit: git(['rev-parse', 'HEAD']), at: new Date().toISOString(), why: opts.noCloud })}\n`,
    )
    say(`  without the cloud install test, because: ${opts.noCloud} (kept in ${CLOUD_SKIPPED})`)
  }
  rmSync(join(out, 'seen.md'), { force: true })
  writeFileSync(join(ROOT, CHANGELOG), text)
  const manifest = readFileSync(join(ROOT, 'package.json'), 'utf8')
  writeFileSync(
    join(ROOT, 'package.json'),
    manifest.replace(/^(\s*"version":\s*")[^"]*(",)$/m, `$1${opts.version}$2`),
  )
  if (!/"version": "\d/.test(readFileSync(join(ROOT, 'package.json'), 'utf8')))
    throw new Error('package.json has no version field to stamp')
  // By path, never `-a`: four agents can be working in this checkout, and a
  // release must carry the changelog and the version and nothing else. Named in
  // the commit too, or what somebody stages while its hook runs goes in with it.
  git(['add', '--', CHANGELOG, 'package.json'])
  git([
    'commit',
    '--only',
    '-m',
    releaseCommitMessage(opts.version),
    '--',
    CHANGELOG,
    'package.json',
  ])
  git(['tag', '-a', `v${opts.version}`, '-m', `${PUBLISHED} ${opts.version}`])
  say('')
  say(`Committed and tagged v${opts.version}. Nothing has left this machine.`)
  say('')
  say('  git push origin main --follow-tags')
  say('')
  say('is what publishes: the tag starts .github/workflows/release.yml, which runs the gate')
  say('on both systems, packs this same tree again, and only then publishes to npm and opens')
  say('the GitHub release.')
  return 0
}

if (import.meta.url === `file://${process.argv[1]}`) {
  process.exitCode = main()
}
