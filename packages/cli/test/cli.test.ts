import { spawnSync } from 'node:child_process'
import { constants } from 'node:fs'
import { access, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { lockHome } from '@tade/workbench'
import { describe, expect, it } from 'vitest'

const bin = fileURLToPath(new URL('../src/bin.ts', import.meta.url))

/**
 * How long a test that starts the real binary several times may take: each
 * start is a node that loads the whole CLI, about a second here and over ten
 * on a machine running suites and agents beside it, which ran a five-start
 * test past its old thirty seconds while nothing was wrong. The suite's own
 * ceiling (`vitest.config.ts`), where a test is stuck rather than slow.
 */
const SPAWNS_MS = 180_000

// Runs the real binary under plain node (native type stripping), so this also
// proves the no-build-step setup works end to end.
function tade(args: string[], env: Record<string, string> = {}) {
  const r = spawnSync(process.execPath, [bin, ...args], {
    encoding: 'utf8',
    env: { ...process.env, ...env },
  })
  return { code: r.status, stdout: r.stdout, stderr: r.stderr }
}

describe('tade CLI', () => {
  it('prints its version', () => {
    const r = tade(['--version'])
    expect(r.code).toBe(0)
    expect(r.stdout.trim()).toMatch(/^\d+\.\d+\.\d+$/)
  })

  it('config lists the five groups and marks every changed row', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'tade-cli-'))
    const path = join(dir, 'config.yaml')
    await writeFile(
      path,
      `agents:
  commit: when-done
  keep_awake: true
orchestrator:
  thinking: medium
surfaces:
  web:
    enabled: true
projects:
  app:
    root: /src/app
`,
    )

    const r = tade(['config', '--config', path], { TADE_HOME: dir, HOME: dir })
    expect(r.code).toBe(0)
    const lines = r.stdout.split('\n')
    expect(lines.filter((line) => line && !line.startsWith(' '))).toEqual([
      'Agents',
      'Talking to Tade',
      'Away & notifications',
      'Projects',
      'Project groups',
      'This machine',
      'Tade itself',
    ])
    expect(r.stdout).toMatch(/^ {2}● When agents commit\s+when-done {2}\(default: [^)]+\)$/m)
    expect(r.stdout).toMatch(/^ {2}● Thinking\s+medium {2}\(default: [^)]+\)$/m)
    expect(r.stdout).toMatch(/^ {2}● Serve the away view\s+true {2}\(default: false\)$/m)
    expect(r.stdout).toMatch(/^ {2}● app — Where the repository is\s+\/src\/app\b/m)
    expect(r.stdout).toMatch(/^ {2}● Keep the machine awake\s+true {2}\(default: false\)$/m)
    expect(r.stdout).toMatch(/^ {4}Where agents work\s+checkout$/m)
    expect(r.stdout.match(/●/g)).toHaveLength(5)
  })

  it('config --check on a broken YAML names the bad key and exits 2', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'tade-cli-'))
    const path = join(dir, 'config.yaml')
    await writeFile(path, 'workspace:\n  driver: screen\n')
    const r = tade(['config', '--check', '--config', path])
    expect(r.code).toBe(2)
    expect(r.stderr).toContain('workspace.driver')
  })

  it('config --check passes on a valid file', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'tade-cli-'))
    const path = join(dir, 'config.yaml')
    await writeFile(path, 'workspace:\n  driver: pty\n')
    const r = tade(['config', '--check', '--config', path])
    expect(r.code).toBe(0)
    expect(r.stdout).toContain(': ok')
  })

  it('config --check says a setting Tade no longer has, and still passes the file', async () => {
    // The point of ignoring rather than refusing is that the person is told:
    // a key that quietly does nothing is a key somebody goes on believing in.
    const dir = await mkdtemp(join(tmpdir(), 'tade-cli-'))
    const path = join(dir, 'config.yaml')
    await writeFile(
      path,
      'workers:\n  routes:\n    default: { model: claude-opus-5, sandbox: seatbelt }\n',
    )
    const r = tade(['config', '--check', '--config', path])
    expect(r.code).toBe(0)
    expect(r.stdout).toContain(': ok')
    expect(r.stderr).toContain('workers.routes.default.sandbox is ignored')
    expect(r.stderr).toContain('sandboxes are gone from Tade')
  })

  it('config --check fails on a key this Tade has no setting for, which a window takes without', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'tade-cli-'))
    const path = join(dir, 'config.yaml')
    await writeFile(path, 'workspace:\n  drivr: pty\n')
    const r = tade(['config', '--check', '--config', path])
    expect(r.code).toBe(2)
    expect(r.stderr).toContain('workspace.drivr: not a setting this Tade has')
  })

  it('config --check defaults to $TADE_HOME/config.yaml', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'tade-cli-'))
    const r = tade(['config', '--check'], { TADE_HOME: dir })
    expect(r.code).toBe(0)
    expect(r.stdout).toContain('not found, using defaults')
  })

  it('an unknown command exits 2', () => {
    expect(tade(['frobnicate']).code).toBe(2)
  })

  // One folder, and being in it is not being on. This is the whole of the
  // safety around what Tade writes for itself, so it is exercised through the
  // real binary: the move out of the old places, what is listed, and that
  // turning one on is a setting rather than a file being moved somewhere.
  it(
    'lists extensions off until they are turned on, and enable writes it down',
    async () => {
      const home = await mkdtemp(join(tmpdir(), 'tade-ext-'))
      const root = join(home, 'extensions')
      await mkdir(join(root, 'proposed'), { recursive: true })
      await writeFile(
        join(root, 'proposed', 'standup.ts'),
        '// Reads out what each agent did yesterday.\nexport default function () {}\n',
      )
      const path = join(home, 'config.yaml')
      await writeFile(path, `orchestrator:\n  extensions: ${root}\n`)

      const listed = tade(['extensions', 'list', '--config', path], { TADE_HOME: home })
      expect(listed.code).toBe(0)
      expect(listed.stdout).toContain('standup: off — Reads out what each agent did yesterday.')
      expect(listed.stdout).toContain('tade extensions enable <name>')
      // Moved out of `proposed/` into the one folder, and nothing was run.
      await expect(access(join(root, 'standup.ts'))).resolves.toBeUndefined()

      // `activate` is the old name for it, and still works.
      const on = tade(['extensions', 'activate', 'standup', '--config', path], { TADE_HOME: home })
      expect(on.code).toBe(0)
      expect(on.stdout).toContain('the next time Tade starts')
      expect(await readFile(path, 'utf8')).toContain('enabled: true')
      expect(tade(['extensions', 'list', '--config', path], { TADE_HOME: home }).stdout).toContain(
        'standup: on',
      )

      // A name nothing answers to is refused rather than written down.
      const missing = tade(['extensions', 'enable', 'nothing-here', '--config', path], {
        TADE_HOME: home,
      })
      expect(missing.code).toBe(2)
      expect(missing.stderr).toContain('no extension called nothing-here')
    },
    SPAWNS_MS,
  )

  // A window or `tade serve` holding the home takes a terminal's change to its
  // config on its next look and turns the extension off then
  // (`Settings.taken`). With nothing holding it, a config it never reads, or a
  // tool Tade wrote for itself — in the orchestrator from its start — it is
  // the next start.
  it(
    'disable says an extension is off at once where Tade holds the home',
    async () => {
      const home = await mkdtemp(join(tmpdir(), 'tade-ext-'))
      const root = join(home, 'extensions')
      await mkdir(root, { recursive: true })
      await writeFile(
        join(root, 'standup.ts'),
        '// Reads out the day.\nexport default function () {}\n',
      )
      const path = join(home, 'config.yaml')
      const elsewhere = join(home, 'elsewhere.yaml')
      for (const one of [path, elsewhere]) {
        await writeFile(one, `orchestrator:\n  extensions: ${root}\n`)
      }
      const off = (name: string, config = path) => {
        const r = tade(['extensions', 'disable', name, '--config', config], { TADE_HOME: home })
        expect(r.code).toBe(0)
        return r.stdout.trim()
      }
      const later = 'sentry is off — it does not load the next time Tade starts'

      expect(off('sentry')).toBe(later)
      const held = await lockHome(home)
      try {
        expect(off('sentry')).toBe(
          'sentry is off — a window or `tade serve` has this home open, and turns it off at once',
        )
        expect(off('sentry', elsewhere)).toBe(later)
        expect(off('standup')).toBe('standup is off — it stops loading the next time Tade starts')
      } finally {
        await held.release()
      }
    },
    SPAWNS_MS,
  )

  // `pnpm link --global` puts a `tade` shim on PATH that execs whatever `bin.tade`
  // names. If the entry goes missing or stops pointing at a runnable file, the
  // install path in the README silently stops working.
  it('ships a `tade` bin entry pointing at a runnable bin.ts', async () => {
    const manifest = fileURLToPath(new URL('../package.json', import.meta.url))
    const pkg = JSON.parse(await readFile(manifest, 'utf8')) as {
      bin?: Record<string, string>
    }
    expect(pkg.bin?.tade).toBe('./src/bin.ts')

    const entry = resolve(manifest, '..', pkg.bin?.tade ?? '')
    expect(entry).toBe(bin)
    await expect(access(entry, constants.X_OK)).resolves.toBeUndefined()
    expect(await readFile(entry, 'utf8')).toMatch(/^#!\/usr\/bin\/env node\n/)
  })
})
