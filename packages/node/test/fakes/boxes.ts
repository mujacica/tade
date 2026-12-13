import type {
  BoxProgram,
  ExecOptions,
  Executed,
  ProgramOptions,
  Sandbox,
  SandboxCapabilities,
  SandboxInfo,
  SandboxProvider,
  SandboxSpec,
  SandboxTerminal,
  SnapshotInfo,
  TerminalOptions,
} from '@tade/sandboxes-core'
import { NoneProvider } from '@tade/sandboxes-none'

/**
 * A sandbox provider a test can hurt: boxes that contain nothing (`none`'s),
 * which the test can stop, wedge, lose or make unstartable — what a reboot,
 * a hung runtime or somebody's `rm` does to real boxes — so a node's recovery
 * is proved without a container. A stopped box refuses to run anything in the
 * words runsc uses; a wedged one never answers.
 */
export class HurtBoxes implements SandboxProvider {
  readonly name = 'hurt'
  readonly capabilities: SandboxCapabilities
  readonly inner: NoneProvider
  /** Boxes stopped, as a reboot leaves them. */
  readonly stopped = new Set<string>()
  /** Boxes running that never answer. */
  readonly wedged = new Set<string>()
  /** Boxes whose start again is refused, as a runtime that lost its bundle refuses it. */
  readonly unstartable = new Set<string>()
  /** Boxes gone from under their node (`lose`). */
  readonly gone = new Set<string>()
  /** Whether making a box is refused, as a machine with no room for one refuses it. */
  refuseMaking = false
  /** Every box started again, in order. */
  readonly restarts: string[] = []
  /** Every box made, in order. */
  readonly made: string[] = []

  constructor(root: string, opts: { restart?: boolean } = {}) {
    this.inner = new NoneProvider({ root })
    const restart = opts.restart ?? true
    this.capabilities = {
      ...this.inner.capabilities,
      restart,
      why: {
        ...this.inner.capabilities.why,
        ...(restart ? {} : { restart: 'this test’s boxes cannot be started again' }),
      },
    }
  }

  probe() {
    return this.inner.probe()
  }

  async create(spec: SandboxSpec): Promise<Sandbox> {
    if (this.refuseMaking) throw new Error(`there is no room for ${spec.id} on this machine`)
    const box = await this.inner.create(spec)
    this.gone.delete(spec.id)
    this.made.push(spec.id)
    this.stopped.delete(spec.id)
    this.wedged.delete(spec.id)
    this.unstartable.delete(spec.id)
    return new HurtBox(this, box)
  }

  async list(): Promise<SandboxInfo[]> {
    return (await this.inner.list()).map((info) => ({ ...info, state: this.stateOf(info.id) }))
  }

  async reopen(id: string, secrets?: Readonly<Record<string, string>>): Promise<Sandbox | null> {
    const box = await this.inner.reopen(id, secrets)
    return box ? new HurtBox(this, box) : null
  }

  snapshots(): Promise<SnapshotInfo[]> {
    return this.inner.snapshots()
  }

  forget(snapshot: string): Promise<void> {
    return this.inner.forget(snapshot)
  }

  stateOf(id: string): SandboxInfo['state'] {
    return this.stopped.has(id) ? 'stopped' : 'running'
  }

  /** A box gone from under its node, as somebody removing it would leave it: its node's folders stay. */
  async lose(id: string): Promise<void> {
    await (await this.inner.reopen(id))?.destroy()
    this.gone.add(id)
  }
}

class HurtBox implements Sandbox {
  private readonly fake: HurtBoxes
  private readonly box: Sandbox

  constructor(fake: HurtBoxes, box: Sandbox) {
    this.fake = fake
    this.box = box
  }

  get info(): SandboxInfo {
    return { ...this.box.info, state: this.fake.stateOf(this.box.info.id) }
  }

  exec(argv: readonly string[], options?: ExecOptions): Promise<Executed> {
    const id = this.box.info.id
    if (this.fake.wedged.has(id)) return new Promise(() => {})
    if (this.fake.gone.has(id))
      return Promise.resolve({
        code: 1,
        stdout: '',
        stderr: `loading container ${id}: file does not exist`,
        timedOut: false,
      })
    if (this.fake.stopped.has(id))
      return Promise.resolve({
        code: 128,
        stdout: '',
        stderr: `cannot execute in container ${id} in state stopped`,
        timedOut: false,
      })
    return this.box.exec(argv, options)
  }

  terminal(argv: readonly string[], options: TerminalOptions): SandboxTerminal {
    return this.box.terminal(argv, options)
  }

  program(argv: readonly string[], options?: ProgramOptions): BoxProgram {
    return this.box.program(argv, options)
  }

  read(path: string): Promise<Uint8Array> {
    return this.box.read(path)
  }

  write(path: string, bytes: Uint8Array | string, mode?: number): Promise<void> {
    return this.box.write(path, bytes, mode)
  }

  snapshot(id: string): Promise<SnapshotInfo> {
    return this.box.snapshot(id)
  }

  pause(): Promise<void> {
    return this.box.pause()
  }

  resume(): Promise<void> {
    return this.box.resume()
  }

  async restart(): Promise<void> {
    const id = this.box.info.id
    if (!this.fake.capabilities.restart) throw new Error(this.fake.capabilities.why.restart)
    if (this.fake.unstartable.has(id))
      throw new Error(`the runtime refused to start ${id}: its bundle is gone`)
    await this.box.restart()
    this.fake.stopped.delete(id)
    this.fake.wedged.delete(id)
    this.fake.restarts.push(id)
  }

  destroy(): Promise<void> {
    return this.box.destroy()
  }
}
