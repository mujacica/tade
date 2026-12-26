import { spawn } from 'node:child_process'
import {
  chmodSync,
  existsSync,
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
import { narrowKept, Unsupported } from '@tade/sandboxes-core'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { endStartedIn, NoneProvider } from '../src/index.ts'

const removal = vi.hoisted(() => ({ at: '', refuse: false, refusals: 0 }))
vi.mock('node:fs/promises', async (original) => {
  const fs = await original<typeof import('node:fs/promises')>()
  const rm = async (...args: Parameters<typeof fs.rm>) => {
    if (removal.refuse && String(args[0]) === removal.at) {
      removal.refuse = false
      removal.refusals += 1
      throw Object.assign(new Error('a final write raced removal'), { code: 'ENOTEMPTY' })
    }
    return fs.rm(...args)
  }
  return { ...fs, rm, default: { ...fs, rm } }
})

// What the shared suite does not ask of a provider with no boundary: where its
// folder is not there yet, cannot be read, or is asked about a box it never made.
const base = mkdtempSync(join(tmpdir(), 'tade-sandboxes-none-own-'))
afterAll(() => {
  chmodSync(base, 0o700)
  rmSync(base, { recursive: true, force: true })
})

describe('boxes that contain nothing', () => {
  it('make their folder on the first box, and list none before it', async () => {
    const provider = new NoneProvider({ root: join(base, 'later', 'boxes') })
    expect(await provider.list()).toEqual([])
    const box = await provider.create({ id: 'first', task: 'suite/none', env: {}, egress: null })
    expect((await provider.list()).map((one) => one.id)).toEqual(['first'])
    await box.destroy()
  })

  it('find no box they never made', async () => {
    const provider = new NoneProvider({ root: join(base, 'empty') })
    expect(await provider.reopen('never-made')).toBeNull()
  })

  it('say a folder they cannot read, rather than listing no boxes', async (ctx) => {
    if (process.getuid?.() === 0) ctx.skip('root reads every folder, so there is nothing to refuse')
    const root = join(base, 'unreadable')
    const provider = new NoneProvider({ root })
    const box = await provider.create({ id: 'hidden', task: 'suite/none', env: {}, egress: null })
    chmodSync(root, 0o000)
    try {
      await expect(provider.list()).rejects.toThrow(/EACCES/)
    } finally {
      chmodSync(root, 0o700)
    }
    await box.destroy()
  })

  it('refuse a box.json that is not one, rather than reading it as no box', async () => {
    const root = join(base, 'broken')
    const provider = new NoneProvider({ root })
    const box = await provider.create({ id: 'broken', task: 'suite/none', env: {}, egress: null })
    writeFileSync(join(root, 'broken', 'box.json'), '{not json')
    await expect(provider.reopen('broken')).rejects.toThrow(SyntaxError)
    await box.destroy()
  })

  it('refuse a box.json that will not read, rather than reading it as no box', async () => {
    const root = join(base, 'unread')
    const provider = new NoneProvider({ root })
    const box = await provider.create({ id: 'unread', task: 'suite/none', env: {}, egress: null })
    const file = join(root, 'unread', 'box.json')
    rmSync(file)
    mkdirSync(file)
    await expect(provider.reopen('unread')).rejects.toThrow(/EISDIR/)
    await expect(provider.list()).rejects.toThrow(/EISDIR/)
    rmSync(file, { recursive: true })
    await box.destroy()
  })

  // Its environment may hold a subscription's token, so its file is kept as a key is.
  it('keep a box’s environment for the node’s user alone, and narrow one written wider when it is taken back', async () => {
    const root = join(base, 'kept')
    const provider = new NoneProvider({ root })
    const box = await provider.create({ id: 'kept', task: 'suite/none', env: {}, egress: null })
    const file = join(root, 'kept', 'box.json')
    expect(statSync(file).mode & 0o777).toBe(0o600)
    chmodSync(file, 0o664)
    expect(await provider.reopen('kept')).not.toBeNull()
    expect(statSync(file).mode & 0o777).toBe(0o600)
    await box.destroy()
    await expect(narrowKept(file)).resolves.toBeUndefined()
  })

  // A node before secrets were held apart wrote a box's token into box.json with the rest.
  it('take a token an older node kept in box.json out of it when the box is taken back with it', async () => {
    const root = join(base, 'older')
    const provider = new NoneProvider({ root })
    await provider.create({ id: 'older', task: 'suite/none', env: { KEPT: 'yes' }, egress: null })
    const file = join(root, 'older', 'box.json')
    const token = 'sk-ant-oat01-older-node-kept-this'
    const saved = JSON.parse(readFileSync(file, 'utf8'))
    saved.env.CLAUDE_CODE_OAUTH_TOKEN = token
    writeFileSync(file, JSON.stringify(saved))

    const again = await provider.reopen('older', { CLAUDE_CODE_OAUTH_TOKEN: token })
    expect(readFileSync(file, 'utf8')).not.toContain(token)
    expect(JSON.parse(readFileSync(file, 'utf8')).env).toEqual({ KEPT: 'yes' })
    // Still handed to its programs, from memory rather than the file.
    const said = await again?.exec(['/bin/sh', '-c', 'echo "$CLAUDE_CODE_OAUTH_TOKEN:$KEPT"'])
    expect(said?.stdout).toBe(`${token}:yes\n`)
    await again?.destroy()
  })

  it('write only inside the box’s own folder', async () => {
    const provider = new NoneProvider({ root: join(base, 'writes') })
    const box = await provider.create({ id: 'w', task: 'suite/none', env: {}, egress: null })
    await expect(box.write('../../escaped.txt', 'x')).rejects.toThrow(/outside the box’s folder/)
    await box.destroy()
  })

  it('waits for a writer to end before taking its folder away', async () => {
    const root = join(base, 'destroy-writer')
    mkdirSync(root, { recursive: true })
    const provider = new NoneProvider({ root: join(root, 'boxes') })
    const box = await provider.create({ id: 'writer', task: 'suite/none', env: {}, egress: null })
    const mark = join(root, 'sigterm')
    const program = box.program([
      process.execPath,
      '-e',
      `const fs = require('node:fs')
       const path = require('node:path')
       const [dir, mark] = process.argv.slice(1)
       let n = 0
       process.on('SIGTERM', () => fs.writeFileSync(mark, 'yes'))
       const writing = setInterval(() => {
         if (n === 100) { clearInterval(writing); return }
         fs.mkdirSync(dir, { recursive: true })
         fs.writeFileSync(path.join(dir, String(n++)), 'x')
       }, 5)
       process.stdout.write('ready')
       setInterval(() => {}, 1000)`,
      box.info.workdir,
      mark,
    ])
    const writer = spawn(program.command, program.args, {
      cwd: program.cwd,
      env: program.env,
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    const exited = new Promise<void>((resolve) => writer.once('exit', () => resolve()))
    try {
      await new Promise<void>((resolve) => writer.stdout?.once('data', () => resolve()))
      await box.destroy()
      await exited
      // It ignored SIGTERM and kept writing, so destroy had to wait, then kill it.
      expect(existsSync(mark)).toBe(true)
      expect(writer.signalCode).toBe('SIGKILL')
      expect(await provider.list()).toEqual([])
    } finally {
      writer.kill('SIGKILL')
      await exited
      await box.destroy().catch(() => {})
    }
  })

  it('retries a removal that raced a final write', async () => {
    const root = join(base, 'remove-retry')
    const provider = new NoneProvider({ root: join(root, 'boxes') })
    const box = await provider.create({ id: 'retry', task: 'suite/none', env: {}, egress: null })
    removal.at = join(root, 'boxes', 'retry')
    removal.refusals = 0
    removal.refuse = true
    try {
      // The first removal sees the ENOTEMPTY a final write can cause; the next must finish.
      await box.destroy()
      expect(removal.refusals).toBe(1)
      expect(await provider.list()).toEqual([])
    } finally {
      removal.refuse = false
      removal.at = ''
      await box.destroy().catch(() => {})
    }
  })

  it('cannot pause or resume, and say why', async () => {
    const provider = new NoneProvider({ root: join(base, 'pauses') })
    const box = await provider.create({ id: 'p', task: 'suite/none', env: {}, egress: null })
    await expect(box.pause()).rejects.toThrow(Unsupported)
    await expect(box.resume()).rejects.toThrow(/none cannot resume a box: /)
    await box.destroy()
  })

  it('refuse a box, or a snapshot to make one from, named as no box can be, and make nothing', async () => {
    const root = join(base, 'names')
    const provider = new NoneProvider({ root })
    await expect(
      provider.create({ id: 'Not_A_Box', task: 'suite/none', env: {}, egress: null }),
    ).rejects.toThrow('a box may be called lower case letters, digits and dashes, not "Not_A_Box"')
    await expect(
      provider.create({ id: 'named', task: 'suite/none', env: {}, egress: null, from: '../up' }),
    ).rejects.toThrow('there is no snapshot called "../up": a snapshot is named as a box is')
    expect(await provider.list()).toEqual([])
    // Forgetting such a name is forgetting nothing, and touches nothing beside it.
    await expect(provider.forget('../up')).resolves.toBeUndefined()
    expect(await provider.snapshots()).toEqual([])
  })

  it('say a snapshot that could not be taken, in tar’s words, and keep nothing of it half written', async (ctx) => {
    if (process.getuid?.() === 0) ctx.skip('root reads every file, so tar refuses nothing')
    const root = join(base, 'untaken')
    const provider = new NoneProvider({ root })
    const box = await provider.create({ id: 'shut', task: 'suite/none', env: {}, egress: null })
    // A file in its workdir the box's own user may not read.
    const shut = join(box.info.workdir, 'shut.txt')
    writeFileSync(shut, 'nobody reads this\n', { mode: 0o000 })
    try {
      await expect(box.snapshot('base')).rejects.toThrow(
        /^a snapshot of shut could not be taken: .*shut\.txt/,
      )
    } finally {
      chmodSync(shut, 0o600)
    }
    expect(await provider.snapshots()).toEqual([])
    expect(readdirSync(join(root, '.snapshots'))).toEqual([])
    await box.destroy()
  })

  it('take a box made from a snapshot down again where the snapshot will not go back in, in tar’s words', async () => {
    const root = join(base, 'restore')
    const provider = new NoneProvider({ root })
    const box = await provider.create({ id: 'from', task: 'suite/none', env: {}, egress: null })
    await box.write(join(box.info.workdir, 'kept.txt'), 'kept\n')
    await box.snapshot('base')
    await box.destroy()
    // What a disk that lost the snapshot's bytes leaves behind.
    writeFileSync(join(root, '.snapshots', 'base', 'work.tar'), 'not a tar at all\n')
    await expect(
      provider.create({ id: 'again', task: 'suite/none', env: {}, egress: null, from: 'base' }),
    ).rejects.toThrow(/^the snapshot base could not be put back: \S/)
    expect((await provider.list()).map((one) => one.id)).not.toContain('again')
    // Taken down whole, so the name is free for the next try.
    const fresh = await provider.create({ id: 'again', task: 'suite/none', env: {}, egress: null })
    expect((await provider.list()).map((one) => one.id)).toEqual(['again'])
    await fresh.destroy()
  })
})

/**
 * What `endStartedIn` comes to where every pid it signals stays listed: its
 * signals answered by nobody (and written down in `signals`), its clock the
 * test's. The clock moves only while the call is still out, a poll at a time,
 * and never past it: each poll reads the folder for real, which no fake clock
 * moves, so a fixed run of the clock outran a slow machine's reads and left
 * the next poll's sleep set past the last tick, never to fire.
 */
async function endsOnAFakeClock(
  ending: () => Promise<void>,
  signals: string[] = [],
): Promise<void> {
  const kill = vi.spyOn(process, 'kill').mockImplementation((_pid, signal) => {
    if (signal !== 0) signals.push(String(signal))
    return true
  })
  vi.useFakeTimers({ toFake: ['setTimeout', 'Date'] })
  try {
    let out = true
    const settled = ending().finally(() => {
      out = false
    })
    settled.catch(() => {})
    while (out) {
      await vi.advanceTimersByTimeAsync(20)
      // A turn of real time for the folder's reads, the only thing the clock cannot move.
      await new Promise((resolve) => setImmediate(resolve))
    }
    return await settled
  } finally {
    vi.useRealTimers()
    kill.mockRestore()
  }
}

describe('ending what a box left running', () => {
  const proc = join(base, 'proc')
  const home = '/boxes/one/home'
  const started = (pid: string, environ: string) => {
    mkdirSync(join(proc, pid), { recursive: true })
    writeFileSync(join(proc, pid, 'environ'), environ)
  }

  it('says it cannot look where there is neither /proc nor a ps, rather than ending nothing quietly', async () => {
    await expect(endStartedIn(home, join(base, 'no-proc'), [join(base, 'no-ps')])).rejects.toThrow(
      /there is no .*no-proc here, and .*no-ps -wwx could not list processes either \(.*ENOENT.*\), so what the box at \/boxes\/one\/home left running may still be running/,
    )
    const failing = join(base, 'ps-fails')
    writeFileSync(failing, '#!/bin/sh\necho "ps: no such flag" >&2\nexit 1\n', { mode: 0o755 })
    await expect(endStartedIn(home, join(base, 'no-proc'), [failing])).rejects.toThrow(
      /could not list processes either \(ps: no such flag\)/,
    )
  })

  it('ends, where there is no /proc, what ps says started with the box’s home, and not what only names it', async () => {
    const hold = () =>
      spawn(process.execPath, ['-e', 'setInterval(()=>{},1e6)'], { stdio: 'ignore' })
    const box = hold()
    const other = hold()
    const ended = new Promise((resolve) => box.on('exit', (_code, signal) => resolve(signal)))
    try {
      // BSD ps: without -E the arguments, with it the environment after them.
      const ps = join(base, 'ps-bsd')
      writeFileSync(
        ps,
        [
          '#!/bin/sh',
          'if [ "$1" = -wwxE ]; then',
          `  echo "  ${box.pid} node -e hold PATH=/bin HOME=${home} LANG=C"`,
          `  echo "${other.pid} node HOME=${home} PATH=/bin"`,
          `  echo "${process.pid} vitest HOME=${home}"`,
          `  echo "4194305 started since HOME=${home}"`,
          'else',
          `  echo "  ${box.pid} node -e hold"`,
          `  echo "${other.pid} node HOME=${home}"`,
          `  echo "${process.pid} vitest"`,
          'fi',
          '',
        ].join('\n'),
        { mode: 0o755 },
      )
      await endStartedIn(home, join(base, 'no-proc'), [ps])
      expect(await ended).toBe('SIGTERM')
      // Its arguments name the home; its environment does not.
      expect(other.exitCode).toBeNull()
      expect(() => process.kill(other.pid as number, 0)).not.toThrow()
    } finally {
      box.kill('SIGKILL')
      other.kill('SIGKILL')
    }
  })

  it('passes over a process that ended or started with another home', async () => {
    // 4194305 is past the largest pid Linux hands out, so nothing has it.
    started('4194305', `PATH=/usr/bin\0HOME=${home}\0`)
    started('4194306', `HOME=${home}-not\0`)
    await expect(endStartedIn(home, proc)).resolves.toBeUndefined()
  })

  it('says when a process does not end after SIGKILL', async () => {
    const own = join(base, 'proc-stuck')
    mkdirSync(join(own, '4194305'), { recursive: true })
    writeFileSync(join(own, '4194305', 'environ'), `HOME=${home}\0`)
    // A listing that never loses its pid, with signals and the clock controlled,
    // makes the bounded failure deterministic without a process that cannot die.
    await expect(endsOnAFakeClock(() => endStartedIn(home, own))).rejects.toThrow(
      /did not end after SIGKILL: 4194305$/,
    )
  })

  it('gives up on a process in uninterruptible sleep at the same bound, and says its state', async () => {
    const own = join(base, 'proc-d')
    mkdirSync(join(own, '4194305'), { recursive: true })
    writeFileSync(join(own, '4194305', 'environ'), `HOME=${home}\0`)
    // A command may hold a parenthesis of its own: the state is after the last.
    writeFileSync(join(own, '4194305', 'stat'), '4194305 (node (relay)) D 1 1 1 0 -1\n')
    await expect(endsOnAFakeClock(() => endStartedIn(home, own))).rejects.toThrow(
      /did not end after SIGKILL: 4194305 \(in uninterruptible sleep, D\)$/,
    )
  })

  it('waits for no zombie: it has ended, and is its parent’s to reap', async () => {
    const own = join(base, 'proc-z')
    mkdirSync(join(own, '4194305'), { recursive: true })
    writeFileSync(join(own, '4194305', 'environ'), `HOME=${home}\0`)
    writeFileSync(join(own, '4194305', 'stat'), '4194305 (node) Z 1 1 1 0 -1\n')
    const signals: string[] = []
    await expect(endsOnAFakeClock(() => endStartedIn(home, own), signals)).resolves.toBeUndefined()
    expect(signals).toEqual([])
  })

  it('says a process of the box’s it could not end', async (ctx) => {
    if (process.getuid?.() === 0) ctx.skip('root may signal pid 1, so nothing refuses')
    const own = join(base, 'proc-init')
    mkdirSync(join(own, '1'), { recursive: true })
    writeFileSync(join(own, '1', 'environ'), `HOME=${home}\0`)
    await expect(endStartedIn(home, own)).rejects.toThrow(/EPERM/)
  })

  it('says an environment it could not read for a reason other than the process being gone', async () => {
    const own = join(base, 'proc-odd')
    mkdirSync(join(own, '7', 'environ'), { recursive: true })
    await expect(endStartedIn(home, own)).rejects.toThrow(/EISDIR/)
  })
})
