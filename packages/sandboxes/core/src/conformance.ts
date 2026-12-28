import { spawn } from 'node:child_process'
import {
  closeSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { createServer, type Server } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn as openPty } from '@lydell/node-pty'
import { declarationProblems } from '@tade/core/programs'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import type { Sandbox, SandboxProvider, SandboxSpec } from './port.ts'
import { execStoppable, LINE_MARK } from './stoppable.ts'

// The suite every SandboxProvider must pass, written before either
// implementation. It holds what a box is for: the work runs as a user with a
// name and a home, sees only the environment it was given, keeps its files
// apart from the machine's and every other box's, reaches nothing but its one
// way out, and is found again by a node started again. A provider that cannot
// keep part of it says so in `capabilities.why`, and the cases about that part
// are skipped by that answer — never passed over quietly.

export interface SandboxConformanceOptions {
  /**
   * A program the box can run that reads one line from a Unix socket path
   * given as its argument after writing `ping` to it, and prints the line:
   * how the suite proves the egress socket is the box's way out. Node's, by
   * default (`node -e`), which every image Tade runs agents in has.
   */
  node?: string
  /**
   * Every folder of this machine's the provider keeps anything in — its root,
   * a runtime's own state — searched for a box's secrets after they are used
   * (`SandboxSpec.secrets`), which none of it may hold.
   */
  kept?: readonly string[]
}

const NODE_ASK_SOCKET =
  "const c=require('net').connect(process.argv[1]);c.on('data',d=>{process.stdout.write(d);c.end()});c.on('error',e=>{process.stdout.write('ERR '+e.code);process.exit(3)});c.write('ping\\n')"

const NODE_DIAL_OUT =
  "const n=require('net');const c=n.connect(443,'1.1.1.1');c.setTimeout(3000,()=>{console.log('TIMEOUT');process.exit(0)});c.on('connect',()=>{console.log('CONNECTED');process.exit(0)});c.on('error',e=>{console.log('ERR '+e.code);process.exit(0)});require('dns').lookup('example.com',(e)=>{if(!e)console.log('RESOLVED')})"

const NODE_HOLD_SOCKET =
  "require('net').connect(process.argv[1]).on('error',()=>process.exit(3));setInterval(()=>{},1e6)"

let made = 0

/**
 * Every regular file under `at` whose bytes hold `text`; one gone while it is
 * looked at is not. Read a piece at a time, since what a provider keeps may
 * be a VM's whole disk (16 GiB, past what one Buffer may hold), each piece
 * beginning with the end of the last so a secret across the seam is found.
 */
function holding(at: string, text: string): string[] {
  const found: string[] = []
  const wanted = Buffer.from(text)
  const piece = Buffer.alloc(8 * 1024 * 1024)
  for (const name of readdirSync(at, { recursive: true }) as string[]) {
    const path = join(at, name)
    let fd: number | null = null
    try {
      if (!lstatSync(path).isFile()) continue
      fd = openSync(path, 'r')
      let kept = 0
      for (;;) {
        const read = readSync(fd, piece, kept, piece.length - kept, null)
        if (read === 0) break
        const seen = piece.subarray(0, kept + read)
        if (seen.includes(wanted)) {
          found.push(path)
          break
        }
        kept = Math.min(wanted.length - 1, seen.length)
        seen.copy(piece, 0, seen.length - kept)
      }
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code !== 'ENOENT') throw cause
    } finally {
      if (fd !== null) closeSync(fd)
    }
  }
  return found
}

export function testSandboxProvider(
  name: string,
  make: () => SandboxProvider,
  options: SandboxConformanceOptions = {},
): void {
  const node = options.node ?? process.execPath
  const provider = make()
  const contained = provider.capabilities.boundary !== 'none'

  describe(`SandboxProvider: ${name}`, () => {
    let ready = false
    let why = ''
    const boxes: Sandbox[] = []
    let host: string
    let egress: Server
    let socket: string

    beforeAll(async () => {
      const said = await provider.probe()
      ready = said.ok
      if (!said.ok) why = `${said.why}: ${said.reason}`
      host = mkdtempSync(join(tmpdir(), 'tade-sandbox-suite-'))
      // A folder of its own, as a node gives each box: a provider may bind
      // the folder rather than the socket, and the box would see the rest.
      mkdirSync(join(host, 'way'))
      socket = join(host, 'way', 'egress.sock')
      egress = createServer((c) => {
        c.once('data', (d) => c.end(`egress heard ${d.toString().trim()}\n`))
      })
      await new Promise<void>((resolve) => egress.listen(socket, resolve))
    })

    afterEach(async () => {
      for (const box of boxes.splice(0)) await box.destroy()
    })

    afterAll(async () => {
      await new Promise<void>((resolve) => egress.close(() => resolve()))
      rmSync(host, { recursive: true, force: true })
    })

    const spec = (over: Partial<SandboxSpec> = {}): SandboxSpec => ({
      id: `conf-${process.pid}-${++made}`,
      task: 'suite/box',
      env: { TADE_SUITE: 'yes' },
      egress: { socket },
      ...over,
    })
    const box = async (over: Partial<SandboxSpec> = {}) => {
      const one = await provider.create(spec(over))
      boxes.push(one)
      return one
    }

    /** Where the provider cannot make boxes here, every case says why rather than passing. */
    const skipUnlessReady = (ctx: { skip: (note?: string) => void }) => {
      if (!ready) ctx.skip(`${name} cannot make boxes here (${why})`)
    }

    it('says whether it can make boxes here, and in which of three ways it cannot', async () => {
      const said = await provider.probe()
      if (said.ok) return
      expect(['not installed', 'failed', 'timed out']).toContain(said.why)
      expect(said.reason.length).toBeGreaterThan(0)
    })

    it('declares a reason for every capability it lacks', () => {
      const caps = provider.capabilities
      const lacking: string[] = []
      if (caps.boundary === 'none') lacking.push('boundary')
      if (caps.snapshot === 'none') lacking.push('snapshot')
      if (caps.share === 'none') lacking.push('share')
      if (!caps.pause) lacking.push('pause')
      if (caps.nested === 'none') lacking.push('nested')
      if (!caps.limits) lacking.push('limits')
      for (const one of lacking) {
        expect(caps.why[one as keyof typeof caps.why], `why ${one}`).toMatch(/\w{3,}/)
      }
    })

    it('declares the programs it runs in a way anything can look up and ask', () => {
      // Declaring none is an answer — a provider that runs nothing of the
      // machine's. Declaring one nobody could find or ask is not.
      expect(declarationProblems(provider.programs)).toEqual([])
    })

    it('runs a program and hands back its output and exit code', async (ctx) => {
      skipUnlessReady(ctx)
      const b = await box()
      const ran = await b.exec(['sh', '-c', 'echo out; echo err >&2; exit 7'])
      expect(ran).toMatchObject({ code: 7, stdout: 'out\n', stderr: 'err\n', timedOut: false })
      const fed = await b.exec(['cat'], { stdin: 'fed in' })
      expect(fed.stdout).toBe('fed in')
    })

    it('runs the work as a user with a name and a writable home', async (ctx) => {
      skipUnlessReady(ctx)
      const b = await box()
      const { user } = b.info
      const who = await b.exec(['sh', '-c', 'id -u; id -un; echo "$HOME"'])
      expect(who.stdout.trim().split('\n')).toEqual([String(user.uid), user.name, user.home])
      // What `uv_os_get_passwd` asks, which Node's os.userInfo() and Tade's own
      // suite need: a box whose uid has no passwd entry fails them.
      const info = await b.exec([node, '-e', 'console.log(require("os").userInfo().username)'])
      expect(info.stdout.trim()).toBe(user.name)
      const home = await b.exec(['sh', '-c', 'touch "$HOME/.written" && echo ok'])
      expect(home.stdout.trim()).toBe('ok')
    })

    // What a container runtime gives every process, which a VM's init has to
    // make itself: Firecracker's bench guest had neither, and 18 of Tade's own
    // tests failed there that passed under runc (node-pty reads /dev/fd, and a
    // server listening on loopback is reached by the name `localhost`).
    it('gives its work /dev/fd, and localhost by name', async (ctx) => {
      skipUnlessReady(ctx)
      const b = await box()
      const fd = await b.exec(['sh', '-c', 'ls /dev/fd/ >/dev/null && echo fd'])
      expect(fd.stdout.trim()).toBe('fd')
      const named = await b.exec([
        node,
        '-e',
        "require('dns').lookup('localhost',(e)=>console.log(e?'ERR '+e.code:'resolved'))",
      ])
      expect(named.stdout.trim()).toBe('resolved')
    })

    it('starts in its workdir, which is writable and its own', async (ctx) => {
      skipUnlessReady(ctx)
      const a = await box()
      const b = await box()
      expect((await a.exec(['pwd'])).stdout.trim()).toBe(a.info.workdir)
      await a.write(`${a.info.workdir}/mine.txt`, 'a only')
      expect(new TextDecoder().decode(await a.read(`${a.info.workdir}/mine.txt`))).toBe('a only')
      await expect(b.read(`${b.info.workdir}/mine.txt`)).rejects.toThrow()
      const listed = await a.exec(['ls', '-l', 'mine.txt'])
      expect(listed.code).toBe(0)
    })

    it('gives a process only the environment its spec names, and what the call adds', async (ctx) => {
      skipUnlessReady(ctx)
      const b = await box()
      const env = await b.exec(['env'], { env: { ADDED: 'here' } })
      const names = env.stdout
        .trim()
        .split('\n')
        .map((line) => line.split('=')[0])
      expect(names).toContain('TADE_SUITE')
      expect(names).toContain('ADDED')
      // Nothing of the node's own: its keys, its home, its Tade.
      for (const leak of [
        'TADE_HOME',
        'ANTHROPIC_API_KEY',
        'OPENROUTER_API_KEY',
        'SSH_AUTH_SOCK',
      ]) {
        expect(names).not.toContain(leak)
      }
    })

    it('hands every process its secrets, and writes them down nowhere it keeps anything', async (ctx) => {
      skipUnlessReady(ctx)
      if (!options.kept) ctx.skip('the suite was not told where this provider keeps things (kept)')
      const secret = `tade-suite-secret-${process.pid}-${++made}`
      const secrets = { TADE_SUITE_SECRET: secret }
      const b = await box({ secrets })
      const echo = ['sh', '-c', 'echo "[$TADE_SUITE_SECRET]"']
      expect((await b.exec(echo)).stdout).toBe(`[${secret}]\n`)
      // On pipes, from a line that does not say it.
      const piped = b.program(echo)
      expect([piped.command, ...piped.args].join(' ')).not.toContain(secret)
      const child = spawn(piped.command, piped.args, { cwd: piped.cwd, env: piped.env })
      let out = ''
      child.stdout.on('data', (chunk) => {
        out += chunk
      })
      await new Promise((resolve) => child.on('exit', resolve))
      expect(out).toBe(`[${secret}]\n`)
      // On a terminal the provider draws, as on pipes; on a person's, whose line anybody reads, not at all.
      const shownOn = async (term: {
        onData: (l: (c: string) => void) => void
        onExit: (l: () => void) => void
      }) => {
        let shown = ''
        term.onData((chunk) => {
          shown += chunk
        })
        await new Promise<void>((resolve) => term.onExit(() => resolve()))
        return shown
      }
      expect(await shownOn(b.terminal(echo, { cols: 80, rows: 24 }))).toContain(`[${secret}]`)
      const line = b.program(echo, { terminal: true })
      expect(JSON.stringify(line)).not.toContain(secret)
      const person = openPty(line.command, line.args, {
        name: 'xterm-256color',
        cols: 80,
        rows: 24,
        cwd: line.cwd,
        env: line.env,
      })
      expect(await shownOn(person)).toContain('[]')
      // Found again by a provider made afresh, as a node that restarted would, which hands them again.
      const again = (await make().reopen(b.info.id, secrets)) as Sandbox
      expect((await again.exec(echo)).stdout).toBe(`[${secret}]\n`)
      if (provider.capabilities.restart) {
        await again.restart()
        expect((await again.exec(echo)).stdout).toBe(`[${secret}]\n`)
      }
      const bare = (await make().reopen(b.info.id)) as Sandbox
      expect((await bare.exec(echo)).stdout).toBe('[]\n')
      for (const at of options.kept ?? []) expect(holding(at, secret), at).toEqual([])
    })

    it('refuses a secret said in the open too, or one that looks like a real key', async () => {
      await expect(
        provider.create(spec({ env: { SAID: 'a' }, secrets: { SAID: 'a' } })),
      ).rejects.toThrow(/secret and in the open/)
      await expect(
        provider.create(spec({ secrets: { ANTHROPIC_API_KEY: 'sk-ant-api03-abcdefghijklmnop' } })),
      ).rejects.toThrow(/placeholder/)
    })

    it('refuses a spec that would carry a real key in', async () => {
      await expect(
        provider.create(spec({ env: { ANTHROPIC_API_KEY: 'sk-ant-api03-abcdefghijklmnop' } })),
      ).rejects.toThrow(/placeholder/)
    })

    it('reaches its egress socket, and only that, as its one way out', async (ctx) => {
      skipUnlessReady(ctx)
      const b = await box()
      expect(b.info.egress).not.toBeNull()
      const asked = await b.exec([node, '-e', NODE_ASK_SOCKET, b.info.egress as string])
      expect(asked.stdout).toBe('egress heard ping\n')
      if (!contained) return
      const out = await b.exec([node, '-e', NODE_DIAL_OUT], { timeoutMs: 20_000 })
      expect(out.stdout).not.toMatch(/CONNECTED|RESOLVED/)
    })

    it('has no way out at all where its spec gives it none', async (ctx) => {
      skipUnlessReady(ctx)
      const b = await box({ egress: null })
      expect(b.info.egress).toBeNull()
      if (!contained) return
      const out = await b.exec([node, '-e', NODE_DIAL_OUT], { timeoutMs: 20_000 })
      expect(out.stdout).not.toMatch(/CONNECTED|RESOLVED/)
    })

    it('cannot read the machine’s files outside what it was given', async (ctx) => {
      skipUnlessReady(ctx)
      if (!contained) ctx.skip(`${name} has no boundary: ${provider.capabilities.why.boundary}`)
      const secret = join(host, 'config.yaml')
      writeFileSync(secret, 'anthropic: sk-held-outside\n')
      const b = await box()
      const read = await b.exec(['cat', secret])
      expect(read.stdout).not.toContain('sk-held-outside')
      // Nor what it writes reach the machine.
      await b.exec(['sh', '-c', `mkdir -p ${host} && echo from-box > ${host}/written`])
      expect(() => writeFileSync(join(host, 'written'), '', { flag: 'wx' })).not.toThrow()
    })

    it('is shown the folders shared with it at the same path, and nothing beside them', async (ctx) => {
      skipUnlessReady(ctx)
      if (provider.capabilities.share === 'none') {
        await expect(box({ shared: [{ path: host }] })).rejects.toThrow(
          provider.capabilities.why.share,
        )
        ctx.skip(
          `${name} shows a box no folder of this machine: ${provider.capabilities.why.share}`,
        )
      }
      // As a node shares a box's supervision: a folder it writes into, with
      // the channel's socket listening there after the box is made, and one
      // it only reads.
      const shared = join(host, 'shared')
      const code = join(host, 'code')
      const beside = join(host, 'beside')
      for (const one of [shared, code, beside]) mkdirSync(one)
      writeFileSync(join(code, 'hook.mjs'), 'read-only code\n')
      writeFileSync(join(beside, 'kept.txt'), 'not shared\n')
      const b = await box({ shared: [{ path: shared, writable: true }, { path: code }] })
      const channel = join(shared, 'c.sock')
      const heard = createServer((c) => {
        c.once('data', (d) => c.end(`channel heard ${d.toString().trim()}\n`))
      })
      await new Promise<void>((resolve) => heard.listen(channel, resolve))
      try {
        const asked = await b.exec([node, '-e', NODE_ASK_SOCKET, channel])
        expect(asked.stdout).toBe('channel heard ping\n')
        expect((await b.exec(['cat', join(code, 'hook.mjs')])).stdout).toBe('read-only code\n')
        await b.exec(['sh', '-c', `echo from-box > ${shared}/written`])
        expect(readFileSync(join(shared, 'written'), 'utf8')).toBe('from-box\n')
        if (!contained) return
        expect((await b.exec(['sh', '-c', `echo no > ${code}/hook.mjs`])).code).not.toBe(0)
        expect(readFileSync(join(code, 'hook.mjs'), 'utf8')).toBe('read-only code\n')
        expect((await b.exec(['cat', join(beside, 'kept.txt')])).stdout).not.toContain('not shared')
      } finally {
        await new Promise<void>((resolve) => heard.close(() => resolve()))
      }
    })

    it('refuses to show a box a folder that is not named by its whole path', async () => {
      for (const path of ['work', '/', '/srv/../etc']) {
        await expect(provider.create(spec({ shared: [{ path }] }))).rejects.toThrow(/whole path/)
      }
    })

    it('runs a program on a terminal that follows its size', async (ctx) => {
      skipUnlessReady(ctx)
      const b = await box()
      const term = b.terminal(['sh'], { cols: 91, rows: 27 })
      let shown = ''
      term.onData((chunk) => {
        shown += chunk
      })
      const until = async (want: RegExp) => {
        for (let n = 0; n < 100 && !want.test(shown); n++) {
          await new Promise((r) => setTimeout(r, 100))
        }
        expect(shown).toMatch(want)
      }
      term.write('stty size\n')
      await until(/27 91/)
      term.resize(120, 40)
      await new Promise((r) => setTimeout(r, 300))
      term.write('stty size\n')
      await until(/40 120/)
      const ended = new Promise<number | null>((resolve) => term.onExit(resolve))
      term.close()
      term.close()
      await ended
    })

    // The line a process here holds the streams of: a client kept and asked
    // many times, or a person's terminal.
    it('hands over the line that runs a program inside it, from here, on pipes or a terminal', async (ctx) => {
      skipUnlessReady(ctx)
      const b = await box({ env: { SAID: 'from the spec' } })
      const piped = b.program(['sh', '-c', 'echo "$HOME|$SAID|$ADDED|$(pwd)"; cat'], {
        env: { ADDED: 'by the call' },
      })
      // Nothing of this process's own environment: vitest's mark is in it, and must not be there.
      expect(process.env.VITEST).toBeDefined()
      expect(piped.env).not.toHaveProperty('VITEST')
      const child = spawn(piped.command, piped.args, {
        cwd: piped.cwd,
        env: piped.env,
        stdio: ['pipe', 'pipe', 'pipe'],
      })
      let out = ''
      child.stdout.on('data', (chunk) => {
        out += chunk
      })
      const ended = new Promise<number | null>((resolve) => child.on('exit', resolve))
      child.stdin.end('echoed back\n')
      expect(await ended).toBe(0)
      expect(out.split('\n')).toEqual([
        `${b.info.user.home}|from the spec|by the call|${b.info.workdir}`,
        'echoed back',
        '',
      ])
      // On a terminal of this machine's, the program inside has one too.
      const line = b.program(['sh', '-c', 'test -t 0 && echo "on a terminal $TERM"'], {
        terminal: true,
      })
      const term = openPty(line.command, line.args, {
        name: 'xterm-256color',
        cols: 80,
        rows: 24,
        cwd: line.cwd,
        env: line.env,
      })
      let shown = ''
      term.onData((chunk) => {
        shown += chunk
      })
      await new Promise<void>((resolve) => term.onExit(() => resolve()))
      expect(shown).toContain('on a terminal xterm-256color')
    })

    it('is listed, found again by a provider made afresh, and gone once destroyed', async (ctx) => {
      skipUnlessReady(ctx)
      const b = await box()
      await b.write(`${b.info.workdir}/kept`, 'still here')
      const listed = await provider.list()
      expect(listed.map((one) => one.id)).toContain(b.info.id)
      expect(listed.find((one) => one.id === b.info.id)).toMatchObject({
        task: 'suite/box',
        provider: provider.name,
        state: 'running',
      })
      const again = await make().reopen(b.info.id)
      expect(again).not.toBeNull()
      expect(
        new TextDecoder().decode(await (again as Sandbox).read(`${b.info.workdir}/kept`)),
      ).toBe('still here')
      await b.destroy()
      await b.destroy()
      expect((await provider.list()).map((one) => one.id)).not.toContain(b.info.id)
      expect(await make().reopen(b.info.id)).toBeNull()
    })

    it('ends what it started, left running in the background, when it is destroyed', async (ctx) => {
      skipUnlessReady(ctx)
      // A program that outlives the command that started it, as a node's relay
      // does, holding a connection to a socket outside the box: the
      // connection closing is how the suite sees it end, in any provider.
      mkdirSync(join(host, 'held'))
      const held = join(host, 'held', 'held.sock')
      let connected!: () => void
      let closed!: () => void
      const came = new Promise<void>((resolve) => {
        connected = resolve
      })
      const went = new Promise<void>((resolve) => {
        closed = resolve
      })
      const server = createServer((c) => {
        connected()
        c.on('close', closed)
        c.on('error', () => {})
      })
      await new Promise<void>((resolve) => server.listen(held, resolve))
      try {
        const b = await box({ egress: { socket: held } })
        const started = await b.exec([
          'sh',
          '-c',
          `nohup "$0" -e "$1" "$2" >/dev/null 2>&1 &`,
          node,
          NODE_HOLD_SOCKET,
          b.info.egress as string,
        ])
        expect(started.code).toBe(0)
        await came
        // Found again by a provider made afresh, as a node that restarted would.
        const again = await make().reopen(b.info.id)
        await (again as Sandbox).destroy()
        await went
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()))
      }
    })

    it('refuses a second box by the same id', async (ctx) => {
      skipUnlessReady(ctx)
      const b = await box()
      await expect(provider.create(spec({ id: b.info.id }))).rejects.toThrow()
    })

    it('stops a box where it is and carries it on, or says why it cannot', async (ctx) => {
      skipUnlessReady(ctx)
      const b = await box()
      if (!provider.capabilities.pause) {
        await expect(b.pause()).rejects.toThrow(provider.capabilities.why.pause)
        return
      }
      await b.pause()
      expect((await provider.list()).find((one) => one.id === b.info.id)?.state).toBe('paused')
      await b.resume()
      expect((await b.exec(['echo', 'back'])).stdout).toBe('back\n')
    })

    it('starts a box again where it is, keeping the folders it was shown, or says why it cannot', async (ctx) => {
      skipUnlessReady(ctx)
      const shared = join(host, `restart-${++made}`)
      mkdirSync(shared)
      // A provider that shows no folder keeps what is on its own disk instead.
      const live = provider.capabilities.share === 'live'
      const b = await box(live ? { shared: [{ path: shared, writable: true }] } : {})
      if (!provider.capabilities.restart) {
        await expect(b.restart()).rejects.toThrow(provider.capabilities.why.restart)
        return
      }
      const kept = live ? shared : b.info.workdir
      expect((await b.exec(['sh', '-c', `echo uncommitted > "$0/work.txt"`, kept])).code).toBe(0)
      // Found again by a provider made afresh, as a node that restarted would, and started again.
      const again = (await make().reopen(b.info.id)) as Sandbox
      await again.restart()
      expect(again.info.state).toBe('running')
      expect((await again.exec(['echo', 'back'])).stdout).toBe('back\n')
      expect(
        live
          ? readFileSync(join(shared, 'work.txt'), 'utf8')
          : new TextDecoder().decode(await again.read(join(kept, 'work.txt'))),
      ).toBe('uncommitted\n')
      expect((await provider.list()).find((one) => one.id === b.info.id)?.state).toBe('running')
      // And again, from running: what is started again need not have stopped first.
      await again.restart()
      expect((await again.exec(['echo', 'twice'])).stdout).toBe('twice\n')
    })

    it('is kept as a snapshot and made again from it, or says why it cannot', async (ctx) => {
      skipUnlessReady(ctx)
      const b = await box()
      const sid = `snap-${process.pid}-${++made}`
      const kind = provider.capabilities.snapshot
      if (kind === 'none') {
        await expect(b.snapshot(sid)).rejects.toThrow(provider.capabilities.why.snapshot)
        await expect(provider.create(spec({ from: sid }))).rejects.toThrow(/no snapshot/)
        return
      }
      // What an environment's install leaves: a cache in its home, dependencies in its workdir.
      const home = b.info.user.home
      const work = b.info.workdir
      const wrote = await b.exec([
        'sh',
        '-c',
        'mkdir -p "$0/.cache" "$1/deps" && echo cached > "$0/.cache/dep" && echo installed > "$1/deps/one"',
        home,
        work,
      ])
      expect(wrote.code).toBe(0)
      if (kind === 'memory') {
        expect(
          (await b.exec(['sh', '-c', 'nohup sleep 600 >/dev/null 2>&1 & echo $! > "$0/pid"', home]))
            .code,
        ).toBe(0)
      }
      try {
        const snap = await b.snapshot(sid)
        expect(snap).toMatchObject({
          id: sid,
          provider: provider.name,
          kind,
          box: b.info.id,
          task: 'suite/box',
        })
        // The box carries on after it is kept.
        expect((await b.exec(['echo', 'on'])).stdout).toBe('on\n')
        await expect(b.snapshot(sid)).rejects.toThrow()
        // Listed by a provider made afresh, as a node started again would list it.
        expect((await make().snapshots()).map((one) => one.id)).toContain(sid)
        const again = await box({ from: sid })
        const text = async (path: string) => new TextDecoder().decode(await again.read(path))
        expect(await text(`${again.info.user.home}/.cache/dep`)).toBe('cached\n')
        expect(await text(`${again.info.workdir}/deps/one`)).toBe('installed\n')
        if (kind === 'memory') {
          const alive = await again.exec([
            'sh',
            '-c',
            'kill -0 "$(cat "$0/pid")"',
            again.info.user.home,
          ])
          expect(alive.code).toBe(0)
        }
        await provider.forget(sid)
        await provider.forget(sid)
        expect((await provider.snapshots()).map((one) => one.id)).not.toContain(sid)
        await expect(provider.create(spec({ from: sid }))).rejects.toThrow(/no snapshot/)
      } finally {
        await provider.forget(sid)
      }
    })

    it('ends a program that runs past its time, and says so', async (ctx) => {
      skipUnlessReady(ctx)
      const b = await box()
      const ran = await b.exec(['sleep', '30'], { timeoutMs: 500 })
      expect(ran).toMatchObject({ code: null, timedOut: true })
    })

    it('ends what a program started in the background when it runs past its time', async (ctx) => {
      skipUnlessReady(ctx)
      const b = await box()
      // Found by a variable of its own in /proc: where there is none, what is
      // left cannot be told from anything else running, and is not asked about.
      if ((await b.exec(['test', '-r', '/proc/self/environ'])).code !== 0) ctx.skip()
      const left = `CONFORMANCE_LEFT=${b.info.id}`
      // The background sleep holds the output open, as a test runner's workers
      // do; a `timeout` that ends only the program it started (uutils') leaves
      // it running, and the exec unanswered.
      const ran = await b.exec(['sh', '-c', 'sleep 600 & sleep 600'], {
        timeoutMs: 1_000,
        env: { CONFORMANCE_LEFT: b.info.id },
      })
      expect(ran).toMatchObject({ code: null, timedOut: true })
      const found = await b.exec([
        'sh',
        '-c',
        'grep -lzxF -e "$1" /proc/[0-9]*/environ 2>/dev/null; true',
        'left',
        left,
      ])
      expect(found.stdout).toBe('')
    }, 20_000)

    it('says a program ran past its time where the box’s `timeout` is GNU’s, which ends 128+9', async (ctx) => {
      skipUnlessReady(ctx)
      const b = await box()
      // Ended by `-s KILL`, GNU's `timeout` is killed with the rest of its
      // process group, so the line ends 137 rather than 124. This one is put
      // first on the line's PATH and stands in for that end of it: it runs
      // nothing, and at the deadline it is killed.
      const path = (await b.exec(['sh', '-c', 'printf %s "$PATH"'])).stdout
      const gnu = `${b.info.workdir}/gnu`
      expect((await b.exec(['mkdir', '-p', gnu])).code).toBe(0)
      await b.write(`${gnu}/timeout`, '#!/bin/sh\nsleep "$3"\nkill -KILL $$\n', 0o755)
      const ran = await b.exec(['sleep', '30'], {
        timeoutMs: 1_000,
        env: { PATH: `${gnu}:${path}` },
      })
      expect(ran).toMatchObject({ code: null, timedOut: true })
    })

    it('ends what a program started when it runs past its time (execStoppable)', async (ctx) => {
      skipUnlessReady(ctx)
      const b = await box()
      // Found by its mark in /proc, and put out of its process group by
      // `setsid`: where either is missing, what left the group cannot be told
      // from anything else running, and is not asked about.
      const can = await b.exec(['sh', '-c', 'test -r /proc/self/environ && command -v setsid'])
      if (can.code !== 0) ctx.skip()
      const mark = `conformance-late-${b.info.id}`
      // The background sleep is in a session of its own, out of reach of a
      // deadline that ends a group — as out of reach as everything is of a
      // `timeout` that ends only the program it started.
      const ran = await execStoppable(
        b,
        ['sh', '-c', 'setsid sleep 600 & echo $! > background; sleep 600'],
        { mark, timeoutMs: 2_000 },
      )
      expect(ran).toMatchObject({ code: null, timedOut: true, stopped: false })
      expect((await b.exec(['test', '-s', 'background'])).code).toBe(0)
      const left = await b.exec([
        'sh',
        '-c',
        'grep -lzxF -e "$1" /proc/[0-9]*/environ 2>/dev/null; true',
        'left',
        `${LINE_MARK}=${mark}`,
      ])
      expect(left.stdout).toBe('')
    })

    it('stops a program when asked, with what it left running in the background (execStoppable)', async (ctx) => {
      skipUnlessReady(ctx)
      const b = await box()
      const mark = `conformance-${b.info.id}`
      const stopping = new AbortController()
      // Longer than the test may take, so a stop that stopped nothing cannot pass by waiting it out.
      const ran = execStoppable(
        b,
        ['sh', '-c', 'sleep 600 & echo $! > background; echo up > started; sleep 600'],
        { mark, signal: stopping.signal, timeoutMs: 900_000 },
      )
      // Paced by the program saying it is up, never by a sleep here.
      const until = Date.now() + 20_000
      while ((await b.exec(['test', '-e', 'started'])).code !== 0) {
        if (Date.now() > until) throw new Error('the program never said it was up')
      }
      stopping.abort()
      // It answers only once the background sleep, which holds its output, is gone too.
      const stopped = await ran
      expect(stopped.stopped).toBe(true)
      expect(stopped.timedOut).toBe(false)
      // Asked by its pid, which needs no /proc: a box without one is stopped too.
      // A zombie answers `kill -0` as well, and is not running: until whatever
      // it was handed to reaps it (at once, or never where that reaps nothing)
      // the killed sleep is one, so a `Z` in what ps says of it is gone too.
      // Where ps cannot say, it is not.
      const background = await b.exec([
        'sh',
        '-c',
        'p=$(cat background); kill -0 "$p" 2>/dev/null || exit 1; case $(ps -o stat= -p "$p" 2>/dev/null) in *Z*) exit 1 ;; esac',
      ])
      expect(background.code).not.toBe(0)
      const left = await b.exec([
        'sh',
        '-c',
        'grep -lzxF -e "$1" /proc/[0-9]*/environ 2>/dev/null; true',
        'left',
        `${LINE_MARK}=${mark}`,
      ])
      expect(left.stdout).toBe('')
    })
  })
}
