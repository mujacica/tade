import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { createServer, type Server } from 'node:net'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Sandbox } from '@tade/sandboxes-core'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { FirecrackerProvider } from '../src/index.ts'

// The provider end to end against a Firecracker with no VM in it
// (`fixtures/fake-firecracker.mjs`): the API calls it makes, the vsock
// handshake, the guest agent it ships, the client every process goes through,
// its egress, pause, memory snapshots and restart — everything but a guest
// kernel, which needs KVM this machine may not have.

const FAKE = fileURLToPath(new URL('./fixtures/fake-firecracker.mjs', import.meta.url))
chmodSync(FAKE, 0o755)

const ASK_SOCKET =
  "const c=require('net').connect(process.argv[1]);c.on('data',d=>{process.stdout.write(d);c.end()});c.on('error',e=>{process.stdout.write('ERR '+e.code);process.exit(3)});c.write('ping\\n')"

let base: string
let egress: Server
let socket: string
const boxes: Sandbox[] = []

function provider(over: Partial<ConstructorParameters<typeof FirecrackerProvider>[0]> = {}) {
  return new FirecrackerProvider({
    root: join(base, 'node'),
    firecracker: FAKE,
    kernel: join(base, 'vmlinux'),
    rootfs: join(base, 'rootfs.ext4'),
    kvm: join(base, 'kvm'),
    layout: {
      workdir: join(base, 'guest', 'work'),
      home: join(base, 'guest', 'root'),
      egress: join(base, 'guest', 'run', 'egress.sock'),
    },
    startMs: 10_000,
    ...over,
  })
}

/** What the fake was asked by box `dir`, in order. */
function calls(
  dir: string,
): Array<{ method: string; path: string; body: Record<string, unknown> }> {
  return readFileSync(join(dir, 'fake-calls.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
}

let made = 0
async function box(fc: FirecrackerProvider, over: Record<string, unknown> = {}) {
  const one = await fc.create({
    id: `fake-${process.pid}-${++made}`,
    task: 'suite/box',
    env: { SAID: 'from the spec' },
    secrets: { HELD: 'in memory' },
    egress: { socket },
    ...over,
  })
  boxes.push(one)
  return one
}

beforeAll(async () => {
  base = tmp('tade-fc-')
  writeFileSync(join(base, 'vmlinux'), 'kernel')
  writeFileSync(join(base, 'rootfs.ext4'), 'disk')
  writeFileSync(join(base, 'kvm'), '')
  for (const dir of ['work', 'root']) mkdirSync(join(base, 'guest', dir), { recursive: true })
  mkdirSync(join(base, 'way'))
  socket = join(base, 'way', 'egress.sock')
  egress = createServer((c) =>
    c.once('data', (d) => c.end(`egress heard ${d.toString().trim()}\n`)),
  )
  await new Promise<void>((resolve) => egress.listen(socket, resolve))
})

afterEach(async () => {
  for (const one of boxes.splice(0)) await one.destroy()
})

afterAll(async () => {
  await new Promise<void>((resolve) => egress.close(() => resolve()))
  rmSync(base, { recursive: true, force: true })
})

// The guest agent is the VM's own program, run on the host here, so what it
// asks of the guest's userland is the host's. Two things are Linux's alone,
// as the guest always is: a terminal from util-linux's `script -qefc` (a
// Mac's BSD `script` refuses those options) and a deadline kept by GNU
// `timeout`. Those cases are proved only where the host is Linux; everything
// else runs on a Mac too.
const onLinux = it.skipIf(process.platform !== 'linux')

describe('the firecracker provider, against a fake firecracker', () => {
  it('says why it cannot make boxes, in which of three ways', async () => {
    expect(await provider().probe()).toEqual({ ok: true, detail: 'Firecracker v1.99.0-fake' })
    expect(await provider({ kvm: join(base, 'no-kvm') }).probe()).toMatchObject({
      ok: false,
      why: 'not installed',
      reason: expect.stringContaining('needs KVM'),
    })
    expect(await provider({ kernel: join(base, 'none') }).probe()).toMatchObject({
      why: 'not installed',
      reason: expect.stringContaining('the guest kernel'),
    })
    expect(await provider({ firecracker: join(base, 'nothing') }).probe()).toMatchObject({
      why: 'not installed',
    })
  })

  it('boots a box with no network, its limits, its own disk and its way out', async () => {
    const fc = provider({ limits: { cpus: 1.5, memoryBytes: 2 * 1024 ** 3, pids: 99 } })
    const b = await box(fc)
    const dir = fc.folderOf(b.info.id)
    const asked = calls(dir)
    expect(asked.map((one) => `${one.method} ${one.path}`)).toEqual(
      expect.arrayContaining([
        'PUT /machine-config',
        'PUT /boot-source',
        'PUT /drives/rootfs',
        'PUT /vsock',
        'PUT /actions',
      ]),
    )
    const by = (path: string) => asked.find((one) => one.path === path)?.body
    expect(by('/machine-config')).toMatchObject({ vcpu_count: 2, mem_size_mib: 2048 })
    expect(String(by('/boot-source')?.boot_args)).toContain('tade.pids=99')
    expect(String(by('/boot-source')?.boot_args)).toContain(`tade.egress=${b.info.egress}`)
    // Relative, so a snapshot loaded in another box's folder finds that box's own.
    expect(by('/drives/rootfs')).toMatchObject({
      path_on_host: 'rootfs.ext4',
      is_root_device: true,
    })
    expect(by('/vsock')).toMatchObject({ uds_path: 'v.sock' })
    expect(asked.some((one) => one.path.startsWith('/network-interfaces'))).toBe(false)
    expect(statSync(join(dir, 'rootfs.ext4')).mode & 0o777).toBe(0o600)
    expect(statSync(join(dir, 'box.json')).mode & 0o777).toBe(0o600)
    expect(readFileSync(join(dir, 'box.json'), 'utf8')).not.toContain('in memory')

    // The host's own Node: the fake's guest is this machine, whose `node` may be nowhere on a box's PATH.
    const out = await b.exec([process.execPath, '-e', ASK_SOCKET, b.info.egress as string])
    expect(out.stdout).toBe('egress heard ping\n')
  })

  it('runs a program with the spec’s environment, its secrets, stdin and bytes in and out', async () => {
    const b = await box(provider())
    const said = await b.exec(['sh', '-c', 'echo "$SAID|$HELD|$ADDED|$(pwd)"; cat'], {
      env: { ADDED: 'by the call' },
      stdin: 'fed\n',
    })
    expect(said).toEqual({
      code: 0,
      stdout: `from the spec|in memory|by the call|${b.info.workdir}\nfed\n`,
      stderr: '',
      timedOut: false,
    })
    expect((await b.exec(['sh', '-c', 'echo out; echo err >&2; exit 7'])).code).toBe(7)
    const bytes = new Uint8Array([0, 255, 10, 13, 128, 7])
    await b.write(join(b.info.workdir, 'deep', 'bin'), bytes, 0o640)
    expect(await b.read(join(b.info.workdir, 'deep', 'bin'))).toEqual(bytes)
    expect(statSync(join(b.info.workdir, 'deep', 'bin')).mode & 0o777).toBe(0o640)
    await expect(b.read(join(b.info.workdir, 'nothing'))).rejects.toThrow(/cannot be read/)
  })

  onLinux('ends a program that runs past its deadline, and says so', async () => {
    const b = await box(provider())
    const late = await b.exec(['sleep', '5'], { timeoutMs: 300 })
    expect(late).toMatchObject({ code: null, timedOut: true })
  })

  it('hands over the line that runs a program, without its secrets for a terminal', async () => {
    const b = await box(provider())
    const piped = b.program(['sh', '-c', 'echo "$HELD"'])
    expect(JSON.stringify(piped.env)).toContain('in memory')
    expect(piped.args.join(' ')).not.toContain('in memory')
    const typed = b.program(['sh'], { terminal: true })
    expect(JSON.stringify(typed.env)).not.toContain('in memory')
  })

  onLinux('runs a program on a terminal that follows its size', async () => {
    const b = await box(provider())
    const term = b.terminal(['sh'], { cols: 91, rows: 27 })
    let shown = ''
    term.onData((chunk) => {
      shown += chunk
    })
    const until = async (want: RegExp) => {
      for (let n = 0; n < 100 && !want.test(shown); n++)
        await new Promise((r) => setTimeout(r, 100))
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

  it('refuses to show a box a folder of this machine, and says why', async () => {
    await expect(box(provider(), { shared: [{ path: base }] })).rejects.toThrow(
      /no virtio-fs or 9p/,
    )
  })

  it('pauses and resumes, and is listed and found again as it is', async () => {
    const fc = provider()
    const b = await box(fc)
    await b.pause()
    expect((await fc.list()).find((one) => one.id === b.info.id)?.state).toBe('paused')
    await b.resume()
    expect((await provider().list()).find((one) => one.id === b.info.id)?.state).toBe('running')
    const again = (await provider().reopen(b.info.id, { HELD: 'given again' })) as Sandbox
    expect((await again.exec(['sh', '-c', 'echo $HELD'])).stdout).toBe('given again\n')
    expect(await provider().reopen('nobody-here')).toBeNull()
    // Paused and then started again: it is resumed to write its disk out first, and comes back running.
    await again.pause()
    await again.restart()
    expect((await again.exec(['echo', 'back'])).stdout).toBe('back\n')
  })

  it('says in words what went wrong, rather than a box that is not there', async () => {
    const script = (name: string, body: string) => {
      const path = join(base, name)
      writeFileSync(path, `#!/bin/sh\n${body}\n`)
      chmodSync(path, 0o755)
      return path
    }
    expect(
      await provider({
        firecracker: script('fc-broken', 'echo "no such CPU" >&2; exit 3'),
      }).probe(),
    ).toEqual({ ok: false, why: 'failed', reason: 'no such CPU' })
    if (process.getuid?.() !== 0) {
      const locked = join(base, 'kvm-locked')
      writeFileSync(locked, '')
      chmodSync(locked, 0o000)
      expect(await provider({ kvm: locked }).probe()).toMatchObject({
        why: 'failed',
        reason: expect.stringContaining('group kvm'),
      })
    }
    // A Firecracker that ends as it starts: its log's last line is the reason, and nothing is left behind.
    const dies = provider({ firecracker: script('fc-dies', 'echo "cannot open /dev/kvm"; exit 1') })
    await expect(box(dies)).rejects.toThrow(
      /firecracker ended as it started \(1\): cannot open \/dev\/kvm/,
    )
    expect(await dies.list()).toEqual([])

    const fresh = provider({ root: join(base, 'nothing-yet') })
    expect(await fresh.list()).toEqual([])
    expect(await fresh.snapshots()).toEqual([])
    expect(await fresh.readSnapshot('../escape')).toBeNull()
    await fresh.forget('../escape')

    const fc = provider()
    const b = await box(fc)
    await expect(box(fc, { id: b.info.id })).rejects.toThrow(/already a box called/)
    rmSync(join(fc.folderOf(b.info.id), 'rootfs.ext4'))
    await expect(b.restart()).rejects.toThrow(/its disk .* is gone/)
  })

  it('keeps a memory snapshot of a box, and makes another from it', async () => {
    const fc = provider()
    const b = await box(fc)
    const snap = await b.snapshot('fake-snap')
    expect(snap).toMatchObject({
      id: 'fake-snap',
      kind: 'memory',
      provider: 'firecracker',
      box: b.info.id,
    })
    const asked = calls(fc.folderOf(b.info.id)).map(
      (one) => `${one.method} ${one.path} ${JSON.stringify(one.body?.state ?? '')}`,
    )
    expect(asked.slice(-3)).toEqual([
      'PATCH /vm "Paused"',
      'PUT /snapshot/create ""',
      'PATCH /vm "Resumed"',
    ])
    const kept = fc.snapshotFolder('fake-snap')
    for (const name of ['state', 'memory', 'rootfs.ext4'])
      expect(statSync(join(kept, name)).mode & 0o777).toBe(0o600)
    await expect(b.snapshot('fake-snap')).rejects.toThrow(/already/)
    expect((await provider().snapshots()).map((one) => one.id)).toEqual(['fake-snap'])

    const c = await box(fc, { from: 'fake-snap' })
    const loaded = calls(fc.folderOf(c.info.id))
    expect(loaded.some((one) => one.path === '/boot-source')).toBe(false)
    expect(loaded.find((one) => one.path === '/snapshot/load')?.body).toMatchObject({
      snapshot_path: join(kept, 'state'),
      mem_backend: { backend_type: 'File', backend_path: join(kept, 'memory') },
      resume_vm: true,
    })
    expect((await c.exec(['echo', 'loaded'])).stdout).toBe('loaded\n')
    await fc.forget('fake-snap')
    expect(await fc.snapshots()).toEqual([])
    await expect(box(fc, { from: 'fake-snap' })).rejects.toThrow(/no snapshot/)
  })

  it('starts a box again from its disk, and is gone once destroyed', async () => {
    const fc = provider()
    const b = await box(fc)
    const dir = fc.folderOf(b.info.id)
    const before = JSON.parse(readFileSync(join(dir, 'box.json'), 'utf8')).pid
    await b.restart()
    const after = JSON.parse(readFileSync(join(dir, 'box.json'), 'utf8')).pid
    expect(after).not.toBe(before)
    expect(() => process.kill(before, 0)).toThrow()
    expect((await b.exec(['echo', 'back'])).stdout).toBe('back\n')
    await b.destroy()
    await b.destroy()
    expect(existsSync(dir)).toBe(false)
    expect(() => process.kill(after, 0)).toThrow()
    expect(await fc.reopen(b.info.id)).toBeNull()
    expect((await fc.list()).map((one) => one.id)).not.toContain(b.info.id)
  })

  // The real-VM suite's leak: started again through a handle a provider made
  // afresh reopened, then destroyed through the first, which remembered only
  // the Firecracker it had started — the new one ran on, its folder gone.
  it('ends its Firecracker whichever handle on the box started it', async () => {
    const fc = provider()
    const b = await box(fc)
    const again = (await provider().reopen(b.info.id)) as Sandbox
    await again.restart()
    const dir = fc.folderOf(b.info.id)
    const now = JSON.parse(readFileSync(join(dir, 'box.json'), 'utf8')).pid
    await b.destroy()
    expect(existsSync(dir)).toBe(false)
    expect(() => process.kill(now, 0)).toThrow()
  })
})
