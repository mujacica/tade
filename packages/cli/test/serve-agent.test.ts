import { type ChildProcess, execFile, spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { join, win32 } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { alive } from '@tade/harnesses-durable/calls'
import { afterEach, expect, it } from 'vitest'
import { endDurableHost } from '../../../test/fixtures/durable.ts'
import { startFakeModel } from '../../../test/fixtures/fake-model.ts'
import { gitEnv, mkrepo, tmp } from '../../../test/fixtures/mkrepo.ts'

// One agent's whole life under `tade serve`, as an app runs it: the real binary, a real repository
// and a scripted model. The Windows check runs it too, so it asks for nothing only Unix has.

const bin = fileURLToPath(new URL('../src/bin.ts', import.meta.url))
/**
 * Tade in one folder (`scripts/release/bundle.ts`), run instead of this checkout's where the Windows
 * workflow has made one: with Windows' own programs on its PATH and nothing else of the machine's.
 */
const folder = process.env.TADE_FOLDER
const [program, ...before] = folder ? inFolder(folder) : [process.execPath, bin]
const TASK = 'app/one'
const WAIT_MS = 90_000

interface Serving {
  child: ChildProcess
  exited: Promise<number | null>
  err: () => string
  lines: Record<string, unknown>[]
}

const started: Serving[] = []
const closing: Array<() => unknown> = []

afterEach(async () => {
  for (const { child, exited } of started.splice(0)) {
    if (child.exitCode === null) child.kill('SIGKILL')
    await exited
  }
  for (const close of closing.splice(0).reverse()) await close()
})

function inFolder(at: string): [string, ...string[]] {
  const made = JSON.parse(readFileSync(join(at, 'bundle.json'), 'utf8')) as {
    command: string
    args: string[]
  }
  return [join(at, made.command), ...made.args.map((one) => (one[0] === '-' ? one : join(at, one)))]
}

/** An environment on a Windows whose PATH has nothing installed: Git is found where it is. */
function bare(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const gone = /^(path|exepath|msystem|shell)$/i
  const kept = Object.entries(env).filter(([name]) => !gone.test(name))
  const windows = process.env.SystemRoot ?? 'C:\\Windows'
  return { ...Object.fromEntries(kept), PATH: `${win32.join(windows, 'System32')};${windows}` }
}

function serve(env: NodeJS.ProcessEnv): Serving {
  const child = spawn(program, [...before, 'serve', '--parent'], {
    env,
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  const lines: Record<string, unknown>[] = []
  let rest = ''
  let err = ''
  child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
    const all = (rest + chunk).split('\n')
    rest = all.pop() ?? ''
    for (const line of all) lines.push(JSON.parse(line) as Record<string, unknown>)
  })
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
    err += chunk
  })
  const exited = new Promise<number | null>((done) => child.on('close', (code) => done(code)))
  const serving = { child, exited, err: () => err, lines }
  started.push(serving)
  return serving
}

async function until(
  what: string,
  ok: () => boolean | Promise<boolean>,
  last: () => string = () => '',
): Promise<void> {
  const by = Date.now() + WAIT_MS
  while (!(await ok())) {
    if (Date.now() > by) {
      const said = started.map((one) => `${JSON.stringify(one.lines)}\n${one.err().slice(-4_000)}`)
      throw new Error(`timed out waiting for ${what}: ${last()}\n${said.join('\n\n')}`)
    }
    await new Promise((done) => setTimeout(done, 50))
  }
}

const ready = (serving: Serving) =>
  until('Tade to be ready', () => serving.lines.some((line) => line.type === 'ready'))

async function freePort(): Promise<number> {
  const server = createServer()
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', () => done()))
  const address = server.address()
  await new Promise<void>((done) => server.close(() => done()))
  return typeof address === 'object' && address !== null ? address.port : 0
}

it('has an agent edit, run and commit, keeps it through a restart, and stops it when told', async () => {
  const repo = mkrepo()
  const { home } = repo
  const dir = tmp('tade-serve-agent-')
  const at = (name: string) => join(dir, name)
  const slashed = (path: string) => path.replaceAll('\\', '/')
  // A command that says it is there, and runs until it is let go.
  writeFileSync(
    at('hold.cjs'),
    `const fs = require('node:fs')
const at = require('node:path').join(__dirname, process.argv[2])
fs.writeFileSync(at + '.pid', process.pid + '.')
setInterval(() => { if (fs.existsSync(at + '.go')) { console.log('let go'); process.exit(0) } }, 50)
`,
  )
  const letGo = (name: string) => writeFileSync(at(`${name}.go`), '')
  const pidOf = (name: string) => {
    const said = existsSync(at(`${name}.pid`)) ? readFileSync(at(`${name}.pid`), 'utf8') : ''
    return said.endsWith('.') ? Number.parseInt(said, 10) : null
  }
  const bash = (command: string) => ({ name: 'bash', arguments: { command } })
  const hold = (name: string) =>
    bash(`'${slashed(process.execPath)}' '${slashed(at('hold.cjs'))}' ${name}`)
  const model = await startFakeModel({
    tools: [
      {
        name: 'edit',
        arguments: {
          path: 'README.md',
          edits: [{ oldText: '# fixture', newText: '# edited by the agent' }],
        },
      },
      bash('echo "the heading is: $(head -n 1 README.md)"'),
      ...(folder
        ? [
            bash(
              // The file itself: a search is a function of Tade's own in an agent's shell (`search-fence.ts`).
              'for one in git rg bash; do echo "$one is $(cygpath -m "$(type -P $one)")"; done; rg -c edited README.md; cat <(echo named pipe | tr a-z A-Z)',
            ),
          ]
        : []),
      bash('git commit -q -m "Edit the heading" -- README.md'),
      hold('first'),
      hold('second'),
    ],
  })
  closing.push(() => model.close())
  closing.push(() => endDurableHost(home))
  closing.push(() => ['first', 'second'].forEach(letGo))

  const pi = join(home, 'pi')
  mkdirSync(pi, { recursive: true })
  writeFileSync(
    join(pi, 'models.json'),
    JSON.stringify({
      providers: {
        'tade-test': {
          baseUrl: model.url,
          api: 'openai-completions',
          apiKey: 'test-key',
          models: [{ id: 'fake', name: 'Fake', contextWindow: 128000, maxTokens: 4096 }],
        },
      },
    }),
  )
  // JSON is YAML too, and a Windows path in it needs no thought.
  writeFileSync(
    join(home, 'config.yaml'),
    JSON.stringify({
      projects: { app: { root: repo.root } },
      orchestrator: { start: false },
      workers: { routes: { default: { model: 'tade-test/fake' } } },
      surfaces: { web: { enabled: true, network: false, port: await freePort() } },
    }),
  )
  const all = gitEnv({ TADE_HOME: home, PI_CODING_AGENT_DIR: pi })
  const env = folder ? bare(all) : all
  // A command of its own has the folder's programs as `bin/tade.cmd` has it do.
  const typed = folder ? { ...env, PATH: [env.PATH, join(folder, 'bin')].join(';') } : env
  const tade = async (...args: string[]) =>
    (await promisify(execFile)(program, [...before, ...args], { env: typed })).stdout

  const first = serve(env)
  await ready(first)
  await tade('task', 'create', TASK, '--intent', 'edit the heading', '--start')

  await until('the agent to be in its first long command', () => pidOf('first') !== null)
  expect(readFileSync(join(repo.root, 'README.md'), 'utf8')).toBe('# edited by the agent\n')
  expect(repo.git('log', '-1', '--format=%s').trim()).toBe('Edit the heading')
  expect(repo.git('status', '--porcelain')).toBe('')
  // What the command printed reached the model.
  expect(JSON.stringify(model.requests)).toContain('the heading is: # edited by the agent')
  if (folder) {
    const said = JSON.stringify(model.requests).toLowerCase()
    const at = slashed(folder).toLowerCase()
    const git = slashed(join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Git')).toLowerCase()
    for (const one of ['git is', 'bash is']) expect(said).toContain(`${one} ${git}/`)
    expect(said).toContain(`rg is ${at}/bin/rg`)
    expect(JSON.stringify(model.requests)).toContain('NAMED PIPE')
  }

  // Tade goes, and the agent and its command do not.
  const host = readFileSync(join(home, 'runs', 'durable', 'host.lock'), 'utf8')
  first.child.stdin?.write(`${JSON.stringify({ id: 'stop', do: 'stop' })}\n`)
  expect(await first.exited).toBe(0)
  expect(alive(pidOf('first') ?? 0)).toBe(true)

  const second = serve(env)
  await ready(second)
  expect(readFileSync(join(home, 'runs', 'durable', 'host.lock'), 'utf8')).toBe(host)
  letGo('first')
  await until('the agent to go on to its next command', () => pidOf('second') !== null)
  const running = pidOf('second') ?? 0
  expect(alive(running)).toBe(true)

  // Told to stop from the away view, as the app's own page does it.
  const code = JSON.parse(await tade('web', 'pair', '--json', '--label', 'app')) as {
    url: string
    host: string
  }
  const origin = `http://${code.host}`
  const claimed = await fetch(`${origin}/api/pair`, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify({ ticket: new URL(code.url).hash.slice(3), label: 'app' }),
  })
  expect(claimed.status).toBe(201)
  const cookie = (claimed.headers.get('set-cookie') ?? '').split(';')[0] ?? ''
  const { csrf } = (await claimed.json()) as { csrf: string }
  let tries = 0
  let answer = ''
  // Asked of the screen as it is now: what moved since it was drawn is refused, and drawn again.
  await until(
    'the agent to be stopped',
    async () => {
      const screen = (await (
        await fetch(`${origin}/api/snapshot`, { headers: { cookie } })
      ).json()) as {
        fresh: { rev: number }
        tasks: { id: string; rev: string }[]
      }
      const task = screen.tasks.find((one) => one.id === TASK)
      if (!task) return false
      const res = await fetch(`${origin}/api/act/stop`, {
        method: 'POST',
        headers: { cookie, origin, 'content-type': 'application/json', 'x-tade-csrf': csrf },
        body: JSON.stringify({
          task: TASK,
          was: task.rev,
          rev: screen.fresh.rev,
          key: `stop-agent-${++tries}`,
          confirm: true,
        }),
      })
      answer = await res.text()
      return res.ok
    },
    () => answer,
  )
  expect(JSON.parse(answer)).toMatchObject({ did: true })
  await until('its command to end with it', () => !alive(running))
  expect(existsSync(at('second.go'))).toBe(false)

  second.child.stdin?.write(`${JSON.stringify({ id: 'stop', do: 'stop' })}\n`)
  expect(await second.exited).toBe(0)
}, 300_000)
