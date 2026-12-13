import { spawn } from 'node:child_process'
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { GvisorProvider } from '../src/index.ts'

// A line's arguments are anybody's to read in `ps` on the machine a box runs
// on, and anything in a bundle's spec runsc writes into its own state file, so
// a box's secrets — a subscription's token — are in neither, nor in any file
// the provider keeps: each process is handed its whole spec on a pipe
// (`--process /dev/fd/3`). Against a runsc that writes down the line it was
// given and the spec it read, and answers yes, so it runs anywhere bash does;
// that a real one runs what it read is the conformance suite's to show.

const dir = mkdtempSync(join(tmpdir(), 'tade-gv-argv-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const asked = join(dir, 'asked')
const read = join(dir, 'read')
const runsc = join(dir, 'runsc')
writeFileSync(
  runsc,
  [
    '#!/bin/sh',
    `printf '%s\\n' "$*" >> '${asked}'`,
    '[ -n "$TADE_BOX_PROCESS" ] && echo "runsc was left the spec in its environment" >&2 && exit 9',
    'prev=',
    'for a in "$@"; do',
    `  if [ "$prev" = --process ]; then cat "$a" >> '${read}'; echo >> '${read}'; fi`,
    '  prev=$a',
    'done',
    `case " $* " in *" list "*) echo '[]' ;; esac`,
    'exit 0',
    '',
  ].join('\n'),
)
chmodSync(runsc, 0o755)
mkdirSync(join(dir, 'image'))

const TOKEN = 'sk-ant-oat01-FAKE-never-on-a-line'
const root = join(dir, 'gv')
const make = () =>
  new GvisorProvider({
    root,
    runsc,
    cgroup: 'off',
    platform: 'systrap',
    image: { root: join(dir, 'image'), binds: [] },
  })
const provider = make()

/** The specs the fake runsc has read, in order. */
function specs(): { env: string[]; args: string[]; terminal: boolean }[] {
  return readFileSync(read, 'utf8')
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line))
}

/** Every file under `at` that holds `text`. */
function holding(at: string, text: string): string[] {
  const found: string[] = []
  for (const name of readdirSync(at, { recursive: true }) as string[]) {
    const path = join(at, name)
    if (!statSync(path).isFile()) continue
    if (readFileSync(path, 'utf8').includes(text)) found.push(path)
  }
  return found
}

function run(program: { command: string; args: string[]; env: Record<string, string> }) {
  return new Promise<number | null>((resolve, reject) => {
    const child = spawn(program.command, program.args, { env: program.env, stdio: 'ignore' })
    child.on('error', reject)
    child.on('exit', resolve)
  })
}

describe('a gVisor box’s secrets', () => {
  it('reach each process on a pipe, and are on no runsc line and in no file it keeps', async () => {
    const box = await provider.create({
      id: 'argv-1',
      task: 'suite/argv',
      env: { SAID: 'in-the-open' },
      secrets: { CLAUDE_CODE_OAUTH_TOKEN: TOKEN },
      egress: null,
    })
    expect((await box.exec(['true'], { env: { ADDED: 'by-the-call' } })).code).toBe(0)
    const program = box.program(['claude'], { env: { ALSO: 'by-the-program' } })
    expect([program.command, ...program.args].join(' ')).not.toContain(TOKEN)
    expect(await run(program)).toBe(0)
    const line = box.program(['tmux', 'attach'], { terminal: true })

    const execs = specs()
    // `ready`, the call and the program, each with the box's environment, its secret and what it added.
    expect(execs).toHaveLength(3)
    for (const one of execs) {
      expect(one.env).toContain(`CLAUDE_CODE_OAUTH_TOKEN=${TOKEN}`)
      expect(one.env).toContain('SAID=in-the-open')
    }
    expect(execs[1]?.env).toContain('ADDED=by-the-call')
    expect(execs[2]).toMatchObject({ args: ['claude'], terminal: false })
    expect(execs[2]?.env).toContain('ALSO=by-the-program')
    // A person's terminal is started by a line anybody may read, and is given no secret.
    expect(JSON.stringify(line)).not.toContain(TOKEN)
    expect(readFileSync(asked, 'utf8')).not.toContain(TOKEN)
    expect(holding(root, TOKEN)).toEqual([])
    // runsc writes its logs 0644 whatever it is told, so their folder is the node's alone.
    expect(statSync(join(root, 'boxes', 'argv-1', 'runsc')).mode & 0o777).toBe(0o700)
  })

  it('are handed again when a box is taken back, and taken out of what an older node kept', async () => {
    await provider.create({ id: 'argv-2', task: 'suite/argv', env: {}, egress: null })
    // As a node before this change kept it: the token in the open, in both files.
    const at = join(root, 'boxes', 'argv-2')
    const saved = JSON.parse(readFileSync(join(at, 'box.json'), 'utf8'))
    saved.env.CLAUDE_CODE_OAUTH_TOKEN = TOKEN
    writeFileSync(join(at, 'box.json'), JSON.stringify(saved))
    const bundle = JSON.parse(readFileSync(join(at, 'config.json'), 'utf8'))
    bundle.process.env.push(`CLAUDE_CODE_OAUTH_TOKEN=${TOKEN}`)
    writeFileSync(join(at, 'config.json'), JSON.stringify(bundle))
    expect(holding(at, TOKEN)).toHaveLength(2)

    const again = await make().reopen('argv-2', { CLAUDE_CODE_OAUTH_TOKEN: TOKEN })
    expect(holding(root, TOKEN)).toEqual([])
    await again?.exec(['true'])
    expect(specs().at(-1)?.env).toContain(`CLAUDE_CODE_OAUTH_TOKEN=${TOKEN}`)
    // The rest of what it was started with is as it was.
    expect(JSON.parse(readFileSync(join(at, 'config.json'), 'utf8')).process.env).toEqual(
      bundle.process.env.filter((one: string) => !one.includes(TOKEN)),
    )
    // Taken back without them, its programs run without them.
    await (await make().reopen('argv-2'))?.exec(['true'])
    expect(specs().at(-1)?.env.join('\n')).not.toContain(TOKEN)
  })
})

describe('a gVisor box’s PATH', () => {
  // ipax's /usr/bin/node is Ubuntu's 22.22.1, built without type stripping,
  // and /usr is every box's: the Node Tade runs on has to come first, or a
  // project's checks run their `.ts` on the one that cannot.
  const shown = () =>
    new GvisorProvider({
      root,
      runsc,
      cgroup: 'off',
      platform: 'systrap',
      image: {
        root: join(dir, 'image'),
        binds: [{ source: '/usr' }, { source: '/opt/tade/node' }],
      },
    })
  const pathOf = () =>
    specs()
      .at(-1)
      ?.env.find((one) => one.startsWith('PATH='))

  it('puts the Node the box is shown before the host’s /usr', async () => {
    const box = await shown().create({ id: 'path-1', task: 'suite/path', env: {}, egress: null })
    await box.exec(['node', '--version'])
    expect(pathOf()).toBe(
      'PATH=/opt/tade/node/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin',
    )
  })

  it('puts it first for a box an older node made with it last', async () => {
    await shown().create({ id: 'path-2', task: 'suite/path', env: {}, egress: null })
    const at = join(root, 'boxes', 'path-2', 'box.json')
    const saved = JSON.parse(readFileSync(at, 'utf8'))
    saved.env.PATH =
      '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:/opt/tade/node/bin'
    writeFileSync(at, JSON.stringify(saved))
    await (await shown().reopen('path-2'))?.exec(['node', '--version'])
    expect(pathOf()).toBe(
      'PATH=/opt/tade/node/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin',
    )
  })
})
